"""
PDF → DXF converter (for editing PDF drawings in LibreCAD, QCAD, AutoCAD…).

Two kinds of PDF:
  * Vector PDF (exported from a CAD program): the browser extracts the real lines and text with pdf.js and sends
    them here; this module only writes them to DXF at the chosen scale.
  * Scanned PDF (a picture of a drawing): the browser renders the page to an image and sends it here; this module
    TRACES it with OpenCV:
        LINES    long straight lines (walls, outlines, dimension lines), snapped square and joined at corners
        DETAILS  everything else (doors, furniture, symbols, text shapes) as polylines
        NOTES    coloured (red / blue / green pen) handwriting, kept apart so it never pollutes the drawing
        SCAN     the original page as a faint background image at the right scale, to check or trace over

Real-world scale comes from calibration: in the app you click both ends of a known dimension and type its length.

Optional add-on (not needed by the rest of the app):  pip install -r requirements-cad.txt
  opencv-python-headless, numpy, ezdxf

Endpoints (signed in):
  GET  /integrations/pdf2dxf/status
  POST /integrations/pdf2dxf/trace    raw PNG body; options in the X-Options header (JSON)  -> ZIP or DXF
  POST /integrations/pdf2dxf/vector   JSON {width,height,paths,texts,options}               -> DXF
"""
import io
import json
import math
import time
import urllib.parse
import zipfile

try:
    import cv2
    import numpy as np
    HAS_CV = True
except Exception:  # optional add-on not installed
    HAS_CV = False
try:
    import ezdxf
    from ezdxf.enums import TextEntityAlignment  # noqa: F401
    HAS_EZDXF = True
except Exception:
    HAS_EZDXF = False

UNITS = {"mm": 4, "cm": 5, "m": 6, "in": 1, "ft": 2}
LAYERS = {"LINES": 7, "DETAILS": 8, "NOTES": 1, "SCAN": 9, "TEXT": 3}  # AutoCAD colour numbers (7 = black/white)


def available():
    return {"opencv": HAS_CV, "ezdxf": HAS_EZDXF, "scan": HAS_CV and HAS_EZDXF, "vector": HAS_EZDXF}


# =================================================================== image helpers
def _zhang_suen(b):
    """Thin a 0/1 image to 1-pixel-wide strokes (Zhang-Suen), vectorised with numpy."""
    img = (b > 0).astype(np.uint8)
    img = np.pad(img, 1)
    for _ in range(60):
        changed = False
        for step in (0, 1):
            p2, p3, p4 = img[:-2, 1:-1], img[:-2, 2:], img[1:-1, 2:]
            p5, p6, p7 = img[2:, 2:], img[2:, 1:-1], img[2:, :-2]
            p8, p9 = img[1:-1, :-2], img[:-2, :-2]
            c = img[1:-1, 1:-1]
            nb = p2.astype(np.int8) + p3 + p4 + p5 + p6 + p7 + p8 + p9
            seq = [p2, p3, p4, p5, p6, p7, p8, p9, p2]
            trans = sum(((seq[i] == 0) & (seq[i + 1] == 1)).astype(np.int8) for i in range(8))
            if step == 0:
                cond = (p2 * p4 * p6 == 0) & (p4 * p6 * p8 == 0)
            else:
                cond = (p2 * p4 * p8 == 0) & (p2 * p6 * p8 == 0)
            rm = (c == 1) & (nb >= 2) & (nb <= 6) & (trans == 1) & cond
            if rm.any():
                c[rm] = 0
                changed = True
        if not changed:
            break
    return img[1:-1, 1:-1]


_NB = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]


def _trace_paths(skel, min_len=4):
    """1-pixel skeleton -> list of polylines (lists of (x, y)), split at junctions."""
    ys, xs = np.nonzero(skel)
    if not len(xs):
        return []
    pix = set(zip(ys.tolist(), xs.tolist()))
    deg = {}
    for (y, x) in pix:
        deg[(y, x)] = sum((y + dy, x + dx) in pix for dy, dx in _NB)
    visited_edges = set()
    paths = []

    def walk(start, nxt):
        path = [start, nxt]
        visited_edges.add((start, nxt)); visited_edges.add((nxt, start))
        prev, cur = start, nxt
        while deg.get(cur, 0) == 2:
            step = None
            for dy, dx in _NB:
                n = (cur[0] + dy, cur[1] + dx)
                if n in pix and n != prev and (cur, n) not in visited_edges:
                    step = n
                    break
            if step is None:
                break
            visited_edges.add((cur, step)); visited_edges.add((step, cur))
            path.append(step)
            prev, cur = cur, step
        return path

    nodes = [p for p, d in deg.items() if d != 2]
    for p in nodes:
        for dy, dx in _NB:
            n = (p[0] + dy, p[1] + dx)
            if n in pix and (p, n) not in visited_edges:
                paths.append(walk(p, n))
    for p in list(pix):  # closed loops (no endpoints or junctions)
        for dy, dx in _NB:
            n = (p[0] + dy, p[1] + dx)
            if n in pix and (p, n) not in visited_edges:
                paths.append(walk(p, n))
    out = []
    for path in paths:
        if len(path) < min_len:
            continue
        pts = np.array([[x, y] for (y, x) in path], dtype=np.int32).reshape(-1, 1, 2)
        approx = cv2.approxPolyDP(pts, 1.3, False).reshape(-1, 2)
        out.append([(float(x), float(y)) for x, y in approx])
    return out


def _deskew_angle(b, min_len):
    """Small skew of a scan (degrees), from the long near-horizontal/vertical lines."""
    lines = cv2.HoughLinesP(b, 1, np.pi / 720, threshold=120, minLineLength=min_len * 3, maxLineGap=3)
    if lines is None:
        return 0.0
    devs, weights = [], []
    for x1, y1, x2, y2 in lines.reshape(-1, 4):
        a = math.degrees(math.atan2(y2 - y1, x2 - x1))
        d = ((a + 45) % 90) - 45  # deviation from the nearest multiple of 90°
        if abs(d) < 3:
            devs.append(d)
            weights.append(math.hypot(x2 - x1, y2 - y1))
    if not devs:
        return 0.0
    order = np.argsort(devs)
    cum = np.cumsum(np.array(weights)[order])
    return float(np.array(devs)[order][np.searchsorted(cum, cum[-1] / 2)])  # length-weighted median


def _axis_segments(mask, horizontal):
    """Thin straight bars -> centre lines. Returns list of (x1, y1, x2, y2)."""
    n, _, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    segs = []
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        if horizontal:
            cy = y + (h - 1) / 2
            if h > 14:  # a thick filled wall: keep both faces
                segs += [(x, y, x + w - 1, y), (x, y + h - 1, x + w - 1, y + h - 1)]
            else:
                segs.append((x, cy, x + w - 1, cy))
        else:
            cx = x + (w - 1) / 2
            if w > 14:
                segs += [(x, y, x, y + h - 1), (x + w - 1, y, x + w - 1, y + h - 1)]
            else:
                segs.append((cx, y, cx, y + h - 1))
    return segs


def _join_corners(hs, vs, tol):
    """Extend horizontal/vertical lines that almost meet so corners close exactly."""
    hs = [list(s) for s in hs]
    vs = [list(s) for s in vs]
    for h in hs:
        y = h[1]
        for v in vs:
            x = v[0]
            ylo, yhi = min(v[1], v[3]), max(v[1], v[3])
            if not (ylo - tol <= y <= yhi + tol):
                continue
            for end in (0, 2):  # snap H endpoint onto the V line
                if abs(h[end] - x) <= tol:
                    h[end] = x
            if abs(v[1] - y) <= tol:  # snap V endpoint onto the H line
                v[1] = y
            if abs(v[3] - y) <= tol:
                v[3] = y
    return [tuple(s) for s in hs], [tuple(s) for s in vs]


def trace_image(png, opts):
    """Scanned page image -> dict of layers with geometry in PIXELS (y down), plus the cleaned image."""
    t0 = time.time()
    img = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("Could not read the page image")
    h, w = img.shape[:2]
    unit = max(1, round(min(w, h) / 2550 * 10)) / 10  # ≈ 1.0 at 300 dpi letter/A4 width
    # --- coloured pen (notes) vs black drawing
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    sat, val = hsv[..., 1], hsv[..., 2]
    colour = ((sat > 80) & (val > 60)).astype(np.uint8) * 255
    colour = cv2.dilate(colour, np.ones((3, 3), np.uint8))
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    gray[colour > 0] = 255
    thr = int(opts.get("threshold") or 0)
    if thr:
        _, b = cv2.threshold(gray, thr, 255, cv2.THRESH_BINARY_INV)
    else:
        otsu, b = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
        if otsu > 200:  # mostly blank page: Otsu goes too light
            _, b = cv2.threshold(gray, 160, 255, cv2.THRESH_BINARY_INV)
    # remove scan specks
    n, lab, st, _ = cv2.connectedComponentsWithStats(b, connectivity=8)
    small = st[:, cv2.CC_STAT_AREA] < int(opts.get("speck") or 10)
    small[0] = False
    b[small[lab]] = 0
    # --- straighten a slightly crooked scan
    L = int(max(20, opts.get("minLine") or 35 * unit))
    angle = _deskew_angle(b, L) if opts.get("deskew", True) else 0.0
    if abs(angle) > 0.05:
        M = cv2.getRotationMatrix2D((w / 2, h / 2), angle, 1.0)
        b = cv2.warpAffine(b, M, (w, h), flags=cv2.INTER_NEAREST, borderValue=0)
        colour = cv2.warpAffine(colour, M, (w, h), flags=cv2.INTER_NEAREST, borderValue=0)
        img = cv2.warpAffine(img, M, (w, h), flags=cv2.INTER_LINEAR, borderValue=(255, 255, 255))
    # --- long horizontal / vertical lines
    hor = cv2.morphologyEx(b, cv2.MORPH_OPEN, np.ones((1, L), np.uint8))
    ver = cv2.morphologyEx(b, cv2.MORPH_OPEN, np.ones((L, 1), np.uint8))
    hs, vs = _axis_segments(hor, True), _axis_segments(ver, False)
    if opts.get("square", True):
        hs, vs = _join_corners(hs, vs, tol=max(4, 6 * unit))
    lines = hs + vs
    rest = cv2.subtract(b, cv2.dilate(cv2.bitwise_or(hor, ver), np.ones((5, 5), np.uint8)))
    # --- long slanted lines
    diag = []
    hl = cv2.HoughLinesP(rest, 1, np.pi / 360, threshold=int(L * 1.2), minLineLength=int(L * 1.5), maxLineGap=4)
    if hl is not None:
        dmask = np.zeros_like(rest)
        for x1, y1, x2, y2 in hl.reshape(-1, 4):
            a = abs(math.degrees(math.atan2(y2 - y1, x2 - x1))) % 90
            if 3 < a < 87:
                diag.append((float(x1), float(y1), float(x2), float(y2)))
                cv2.line(dmask, (int(x1), int(y1)), (int(x2), int(y2)), 255, 5)
        rest = cv2.subtract(rest, dmask)
        diag = _merge_collinear(diag, tol=3 * unit)
    lines += diag
    # --- everything else
    details = _trace_paths(_zhang_suen(rest), min_len=int(opts.get("minDetail") or 5)) if opts.get("details", True) else []
    notes = []
    if opts.get("notes", True):
        notes = _trace_paths(_zhang_suen(cv2.morphologyEx(colour, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))), min_len=6)
    # faint background image for the SCAN layer
    under = None
    if opts.get("underlay", True):
        g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        faint = (255 - (255 - g.astype(np.float32)) * 0.45).astype(np.uint8)
        under = cv2.imencode(".png", faint, [cv2.IMWRITE_PNG_COMPRESSION, 9])[1].tobytes()
    return {"size": (w, h), "lines": lines, "details": details, "notes": notes, "underlay": under,
            "stats": {"deskew": round(angle, 2), "lines": len(lines), "details": len(details), "notes": len(notes), "secs": round(time.time() - t0, 1)}}


def _merge_collinear(segs, tol):
    """Hough finds the same slanted line several times: keep one per overlapping group."""
    out = []
    for s in sorted(segs, key=lambda s: -math.hypot(s[2] - s[0], s[3] - s[1])):
        x1, y1, x2, y2 = s
        dup = False
        for o in out:
            ox1, oy1, ox2, oy2 = o
            L = math.hypot(ox2 - ox1, oy2 - oy1) or 1
            dist = lambda px, py: abs((oy2 - oy1) * px - (ox2 - ox1) * py + ox2 * oy1 - oy2 * ox1) / L
            if dist(x1, y1) < tol and dist(x2, y2) < tol:
                dup = True
                break
        if not dup:
            out.append(s)
    return out


# =================================================================== DXF writing
def _new_doc(units):
    doc = ezdxf.new("R2010", setup=True)
    doc.header["$INSUNITS"] = UNITS.get(units, 4)
    doc.header["$MEASUREMENT"] = 0 if units in ("in", "ft") else 1
    for name, colour in LAYERS.items():
        if name not in doc.layers:
            doc.layers.add(name, color=colour)
    return doc


def scan_to_dxf(png, opts, base_name="drawing"):
    """-> (bytes, filename, mime, stats). ZIP (DXF + background PNG) when the SCAN layer is on."""
    r = trace_image(png, opts)
    w, h = r["size"]
    s = float(opts.get("unitsPerPx") or 25.4 / 300)  # default: paper millimetres at 300 dpi
    units = opts.get("units") or "mm"
    doc = _new_doc(units)
    msp = doc.modelspace()
    P = lambda x, y: (x * s, (h - y) * s)  # image pixels (y down) -> drawing units (y up)
    for x1, y1, x2, y2 in r["lines"]:
        msp.add_line(P(x1, y1), P(x2, y2), dxfattribs={"layer": "LINES"})
    for layer, polys in (("DETAILS", r["details"]), ("NOTES", r["notes"])):
        for pl in polys:
            pts = [P(x, y) for x, y in pl]
            if len(pts) == 2:
                msp.add_line(pts[0], pts[1], dxfattribs={"layer": layer})
            elif len(pts) > 2:
                msp.add_lwpolyline(pts, dxfattribs={"layer": layer})
    img_name = f"{base_name}-scan.png"
    if r["underlay"] is not None:
        idef = doc.add_image_def(filename=img_name, size_in_pixel=(w, h))
        msp.add_image(insert=(0, 0), size_in_units=(w * s, h * s), image_def=idef, rotation=0, dxfattribs={"layer": "SCAN"})
        doc.layers.get("SCAN").dxf.plot = 0  # background only: not printed
    buf = io.StringIO()
    doc.write(buf)
    dxf = buf.getvalue().encode("utf-8")
    stats = {**r["stats"], "width": round(w * s, 3), "height": round(h * s, 3), "units": units}
    if r["underlay"] is None:
        return dxf, f"{base_name}.dxf", "application/dxf", stats
    z = io.BytesIO()
    with zipfile.ZipFile(z, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(f"{base_name}.dxf", dxf)
        zf.writestr(img_name, r["underlay"])
        zf.writestr("READ ME.txt", f"Open {base_name}.dxf in LibreCAD. Keep {img_name} in the same folder: it is the faint scan on the SCAN layer.\n"
                                   "Layers: LINES (long straight lines, squared), DETAILS (everything else traced), NOTES (coloured pen), SCAN (background image).\n"
                                   "Hide or delete any layer you don't need (Layer list, eye icon).\n")
    return z.getvalue(), f"{base_name}.zip", "application/zip", stats


def vector_to_dxf(data):
    """Paths and text extracted by pdf.js (page units = points, y down) -> DXF bytes."""
    o = data.get("options") or {}
    s = float(o.get("unitsPerPx") or 25.4 / 72)  # default: paper millimetres
    units = o.get("units") or "mm"
    H = float(data.get("height") or 0)
    doc = _new_doc(units)
    msp = doc.modelspace()
    P = lambda x, y: (x * s, (H - y) * s)
    colours = {}
    n_lines = n_text = 0
    for p in data.get("paths") or []:
        pts = [P(x, y) for x, y in p.get("pts") or []]
        if len(pts) < 2:
            continue
        col = (p.get("color") or "#000000").lower()
        layer = "LINES" if col in ("#000000", "#000", "black") else colours.setdefault(col, f"COLOR-{col.lstrip('#').upper()}")
        if layer not in doc.layers:
            rgb = tuple(int(col.lstrip("#")[i:i + 2], 16) for i in (0, 2, 4)) if len(col) == 7 else (0, 0, 0)
            ly = doc.layers.add(layer)
            ly.rgb = rgb
        lw = p.get("lw")
        attrs = {"layer": layer}
        if len(pts) == 2:
            msp.add_line(pts[0], pts[1], dxfattribs=attrs)
        else:
            e = msp.add_lwpolyline(pts, close=bool(p.get("closed")), dxfattribs=attrs)
            if lw and o.get("keepWidths"):
                e.dxf.const_width = float(lw) * s
        n_lines += 1
    if o.get("text", True):
        for t in data.get("texts") or []:
            txt = str(t.get("str") or "").strip()
            if not txt:
                continue
            e = msp.add_text(txt, height=max(0.01, float(t.get("h") or 10) * s), rotation=float(t.get("rot") or 0), dxfattribs={"layer": "TEXT"})
            e.dxf.insert = P(float(t["x"]), float(t["y"]))
            n_text += 1
    buf = io.StringIO()
    doc.write(buf)
    return buf.getvalue().encode("utf-8"), {"lines": n_lines, "text": n_text, "units": units, "layers": len(colours) + 2}


# =================================================================== HTTP
def handle(h):
    path = h.path.split("?", 1)[0]
    if not path.startswith("/integrations/pdf2dxf/"):
        return False
    sub = path[len("/integrations/pdf2dxf/"):]
    if h.command == "POST" and h.headers.get("X-OS-Client") != "1":
        h.send_json({"error": "forbidden"}, 403)
        return True
    if sub == "status":
        h.send_json(available())
        return True
    missing = "The CAD add-on isn't installed. Run install.bat and answer Y to \"CAD tools\" (or: .venv\\Scripts\\python -m pip install -r requirements-cad.txt), then restart Ollama Studio."
    try:
        if sub == "trace" and h.command == "POST":
            if not (HAS_CV and HAS_EZDXF):
                return h.send_json({"error": missing}, 501) or True
            opts = json.loads(urllib.parse.unquote(h.headers.get("X-Options") or "{}"))
            name = "".join(c for c in str(opts.get("name") or "drawing") if c.isalnum() or c in " -_.()")[:80].strip() or "drawing"
            data, fname, mime, stats = scan_to_dxf(h.read_body(), opts, name)
            h.send_response(200)
            h.send_header("Content-Type", mime)
            h.send_header("Content-Length", str(len(data)))
            h.send_header("X-Filename", fname)
            h.send_header("X-Stats", json.dumps(stats))
            h.end_headers()
            h.wfile.write(data)
            return True
        if sub == "vector" and h.command == "POST":
            if not HAS_EZDXF:
                return h.send_json({"error": missing}, 501) or True
            data, stats = vector_to_dxf(h.json_body())
            h.send_response(200)
            h.send_header("Content-Type", "application/dxf")
            h.send_header("Content-Length", str(len(data)))
            h.send_header("X-Stats", json.dumps(stats))
            h.end_headers()
            h.wfile.write(data)
            return True
    except Exception as e:
        h.send_json({"error": f"Conversion failed: {e}"}, 400)
        return True
    h.send_json({"error": "not found"}, 404)
    return True
