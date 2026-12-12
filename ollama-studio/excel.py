"""
Create and edit Excel files for the assistant (and the grid editor), with openpyxl.

The model never writes file bytes: it sends a JSON spec / list of operations, and this module builds a valid .xlsx.
  * Formulas stay live Excel formulas ("=SUM(B2:B13)"). Simple ones are also calculated here and stored as the
    cell's cached value, so previews (and the assistant reading the file later) see numbers; Excel recalculates
    everything when the file is opened (fullCalcOnLoad).
  * Edits never touch the original: the caller gets a NEW file back.
  * openpyxl does not keep charts, images or pivot tables of an edited file: inspect() reports them so the app can warn.

Optional add-on:  pip install -r requirements-excel.txt   (openpyxl)

Endpoints (signed in, POST needs the app header):
  GET  /integrations/excel/status
  POST /integrations/excel/create   {spec, name}                    -> {b64, name, summary}
  POST /integrations/excel/edit     {b64, filename, ops}            -> {b64, name, summary, warnings, format}
  POST /integrations/excel/read     {b64, filename, sheet?, range?, maxRows?, maxCols?} -> {sheets, text}
  POST /integrations/excel/inspect  {b64, filename}                 -> {sheets, warnings}
"""
import base64
import csv
import io
import math
import re
import zipfile
from datetime import date, datetime

try:
    import openpyxl
    from openpyxl.formatting.rule import CellIsRule
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import column_index_from_string, get_column_letter, range_boundaries
    HAS_OPENPYXL = True
except Exception:  # optional add-on not installed
    HAS_OPENPYXL = False

MISSING = ("The Excel add-on isn't installed. Close Ollama Studio, run install.bat and answer Y to \"Excel tools\" "
           "(or: .venv\\Scripts\\python -m pip install -r requirements-excel.txt), then start it again.")
FORMATS = {"currency": '"$"#,##0.00', "money": '"$"#,##0.00', "euro": '#,##0.00 "€"', "percent": "0.0%", "percentage": "0.0%",
           "date": "yyyy-mm-dd", "datetime": "yyyy-mm-dd hh:mm", "integer": "#,##0", "number": "#,##0.00", "decimal": "#,##0.00", "text": "@"}
COLORS = {"red": "FFC7CE", "green": "C6EFCE", "yellow": "FFEB9C", "blue": "DDEBF7", "grey": "EDEDED", "gray": "EDEDED",
          "orange": "FCE4D6", "purple": "E4DFEC", "header": "D9E1F2"}


def _fmt(f):
    return FORMATS.get(str(f).lower(), f) if f else None


def _color(c):
    c = str(c or "").strip()
    if not c:
        return None
    c = COLORS.get(c.lower(), c).lstrip("#")
    return c.upper() if re.fullmatch(r"[0-9A-Fa-f]{6}", c) else None


def _value(v):
    """JSON value -> cell value (formulas stay strings starting with '=', ISO dates become dates)."""
    if isinstance(v, str):
        s = v.strip()
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
            try:
                return date.fromisoformat(s)
            except ValueError:
                return v
        return v
    return v


# =================================================================== a small formula calculator (for cached values)
class _Calc:
    """Evaluates common formulas so previews show numbers. Anything unknown -> None (Excel calculates it on open)."""
    FUNCS = {"SUM", "AVERAGE", "MIN", "MAX", "COUNT", "COUNTA", "ROUND", "ABS", "IF", "PRODUCT", "AVG"}

    def __init__(self, wb):
        self.wb, self.memo, self.stack = wb, {}, set()

    def cell(self, ws, coord):
        key = (ws.title, coord)
        if key in self.memo:
            return self.memo[key]
        if key in self.stack:
            return None  # circular reference
        v = ws[coord].value
        if isinstance(v, str) and v.startswith("="):
            self.stack.add(key)
            try:
                v = self.formula(ws, v[1:])
            except Exception:
                v = None
            self.stack.discard(key)
        self.memo[key] = v
        return v

    def formula(self, ws, src):
        self.toks = re.findall(r"\s*(\d+\.?\d*(?:[eE][+-]?\d+)?%?|'[^']+'!\$?[A-Z]+\$?\d+(?::\$?[A-Z]+\$?\d+)?|[A-Za-z_][\w.]*!\$?[A-Z]+\$?\d+(?::\$?[A-Z]+\$?\d+)?|\$?[A-Z]{1,3}\$?\d+:\$?[A-Z]{1,3}\$?\d+|\$?[A-Z]{1,3}\$?\d+|[A-Za-z_]+(?=\()|\"[^\"]*\"|<=|>=|<>|[-+*/^(),=<>&])", src)
        if re.sub(r"\s+", "", "".join(self.toks)) != re.sub(r"\s+", "", src):
            raise ValueError("unsupported formula")
        self.i, self.ws = 0, ws
        v = self.compare()
        if self.i != len(self.toks):
            raise ValueError("trailing tokens")
        return v

    def peek(self):
        return self.toks[self.i].strip() if self.i < len(self.toks) else None

    def take(self):
        t = self.peek()
        self.i += 1
        return t

    def compare(self):
        a = self.concat()
        while self.peek() in ("=", "<", ">", "<=", ">=", "<>"):
            op = self.take()
            b = self.concat()
            a = {"=": a == b, "<": a < b, ">": a > b, "<=": a <= b, ">=": a >= b, "<>": a != b}[op]
        return a

    def concat(self):
        a = self.add()
        while self.peek() == "&":
            self.take()
            a = f"{'' if a is None else a}{'' if (b := self.add()) is None else b}"
        return a

    def add(self):
        a = self.mul()
        while self.peek() in ("+", "-"):
            op = self.take()
            b = self.mul()
            a = (a or 0) + (b or 0) if op == "+" else (a or 0) - (b or 0)
        return a

    def mul(self):
        a = self.power()
        while self.peek() in ("*", "/"):
            op = self.take()
            b = self.power()
            a = (a or 0) * (b or 0) if op == "*" else (a or 0) / b
        return a

    def power(self):
        a = self.unary()
        while self.peek() == "^":
            self.take()
            a = (a or 0) ** (self.unary() or 0)
        return a

    def unary(self):
        if self.peek() == "-":
            self.take()
            return -(self.unary() or 0)
        if self.peek() == "+":
            self.take()
        return self.atom()

    def _sheet_ref(self, t):
        if "!" in t:
            name, ref = t.rsplit("!", 1)
            return self.wb[name.strip("'")], ref.replace("$", "")
        return self.ws, t.replace("$", "")

    def _range_vals(self, t):
        ws, ref = self._sheet_ref(t)
        if ":" not in ref:
            return [self.cell(ws, ref)]
        c1, r1, c2, r2 = range_boundaries(ref)
        return [self.cell(ws, f"{get_column_letter(c)}{r}") for r in range(r1, r2 + 1) for c in range(c1, c2 + 1)]

    def atom(self):
        t = self.take()
        if t is None:
            raise ValueError("unexpected end")
        if t == "(":
            v = self.compare()
            self.take()
            return v
        if t.startswith('"'):
            return t[1:-1]
        if re.fullmatch(r"\d+\.?\d*(?:[eE][+-]?\d+)?%?", t):
            return float(t[:-1]) / 100 if t.endswith("%") else (float(t) if "." in t or "e" in t.lower() else int(t))
        if self.peek() == "(" and t.upper() in self.FUNCS:
            self.take()
            args = []
            while self.peek() != ")":
                if re.fullmatch(r"('[^']+'|[A-Za-z_][\w.]*)?!?\$?[A-Z]{1,3}\$?\d+(:\$?[A-Z]{1,3}\$?\d+)?", self.peek() or "") and self.toks[self.i + 1:self.i + 2] in ([","], [")"], [" ,"], [" )"]):
                    args.append(self._range_vals(self.take()))
                else:
                    args.append([self.compare()])
                if self.peek() == ",":
                    self.take()
            self.take()
            return self.call(t.upper(), args)
        if re.fullmatch(r"(?:'[^']+'|[A-Za-z_][\w.]*)?!?\$?[A-Z]{1,3}\$?\d+", t):
            ws, ref = self._sheet_ref(t)
            return self.cell(ws, ref)
        raise ValueError(f"unsupported {t}")

    @staticmethod
    def call(fn, args):
        flat = [v for a in args for v in a]
        nums = [v for v in flat if isinstance(v, (int, float)) and not isinstance(v, bool)]
        if fn == "SUM":
            return sum(nums)
        if fn in ("AVERAGE", "AVG"):
            return sum(nums) / len(nums) if nums else None
        if fn == "MIN":
            return min(nums) if nums else 0
        if fn == "MAX":
            return max(nums) if nums else 0
        if fn == "COUNT":
            return len(nums)
        if fn == "COUNTA":
            return len([v for v in flat if v not in (None, "")])
        if fn == "PRODUCT":
            return math.prod(nums) if nums else 0
        if fn == "ABS":
            return abs(args[0][0] or 0)
        if fn == "ROUND":
            v, d = args[0][0] or 0, int(args[1][0] if len(args) > 1 else 0)
            return round(v, d)
        if fn == "IF":
            cond = args[0][0]
            return (args[1][0] if len(args) > 1 else True) if cond else (args[2][0] if len(args) > 2 else False)
        raise ValueError(fn)


TYPE_ATTR = re.compile(r' t="\w+"')


def _save(wb, fmt="xlsx"):
    """Save; for xlsx also store calculated values of formulas so viewers that don't calculate still show numbers."""
    if fmt == "csv":
        ws = wb.worksheets[0]
        calc = _Calc(wb)
        out = io.StringIO()
        w = csv.writer(out)
        for row in ws.iter_rows():
            w.writerow(["" if (v := calc.cell(ws, c.coordinate)) is None else (v.isoformat() if isinstance(v, (date, datetime)) else v) for c in row])
        return out.getvalue().encode("utf-8-sig")
    try:
        wb.calculation.fullCalcOnLoad = True
    except Exception:
        pass
    calc = _Calc(wb)
    cached = {}
    for idx, ws in enumerate(wb.worksheets):
        for row in ws.iter_rows():
            for c in row:
                if isinstance(c.value, str) and c.value.startswith("="):
                    v = calc.cell(ws, c.coordinate)
                    if isinstance(v, bool) or isinstance(v, (int, float)) and math.isfinite(v):
                        cached[(idx, c.coordinate)] = v
    buf = io.BytesIO()
    wb.save(buf)
    if not cached:
        return buf.getvalue()
    # write <v> cached values into the sheet XML (openpyxl can't)
    src = zipfile.ZipFile(io.BytesIO(buf.getvalue()))
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for item in src.infolist():
            data = src.read(item.filename)
            m = re.fullmatch(r"xl/worksheets/sheet(\d+)\.xml", item.filename)
            if m:
                idx = int(m.group(1)) - 1
                xml = data.decode("utf-8")

                def put(mm):
                    coord, attrs, f = mm.group(1), mm.group(2), mm.group(3)
                    v = cached.get((idx, coord))
                    if v is None:
                        return mm.group(0)
                    attrs = TYPE_ATTR.sub("", attrs)
                    if isinstance(v, bool):
                        return '<c r="%s"%s t="b"><f>%s</f><v>%d</v></c>' % (coord, attrs, f, int(v))
                    return '<c r="%s"%s><f>%s</f><v>%s</v></c>' % (coord, attrs, f, repr(float(v)) if isinstance(v, float) else v)
                xml = re.sub(r'<c r="([A-Z]+\d+)"([^>]*)><f>(.*?)</f>(?:<v\s*/>|<v>.*?</v>)?</c>', put, xml)
                data = xml.encode("utf-8")
            z.writestr(item, data)
    return out.getvalue()


# =================================================================== loading / inspecting
def _load(data, filename):
    name = (filename or "").lower()
    if name.endswith((".csv", ".tsv", ".txt")):
        text = data.decode("utf-8-sig", errors="replace")
        dialect = csv.Sniffer().sniff(text[:4000], delimiters=",;\t") if text.strip() else csv.excel
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "Sheet1"
        for row in csv.reader(io.StringIO(text), dialect):
            ws.append([_num(v) for v in row])
        return wb, "csv"
    keep_vba = name.endswith(".xlsm")
    return openpyxl.load_workbook(io.BytesIO(data), keep_vba=keep_vba), "xlsx"


def _num(v):
    s = v.strip()
    if re.fullmatch(r"-?\d+", s) and len(s) < 16:
        return int(s)
    if re.fullmatch(r"-?\d*\.\d+", s):
        return float(s)
    return v


def inspect(data, filename=""):
    warnings = []
    if not (filename or "").lower().endswith((".csv", ".tsv", ".txt")):
        try:
            names = zipfile.ZipFile(io.BytesIO(data)).namelist()
            found = [label for prefix, label in (("xl/charts/", "charts"), ("xl/media/", "images"), ("xl/pivotTables/", "pivot tables"), ("xl/drawings/vmlDrawing", "comments/shapes")) if any(n.startswith(prefix) for n in names)]
            if found:
                warnings.append(f"This workbook contains {', '.join(found)}, which won't be kept in the edited copy (the original file is not changed).")
            if (filename or "").lower().endswith(".xlsm"):
                warnings.append("Macros are kept, but review the edited copy before running them.")
        except zipfile.BadZipFile:
            raise ValueError("This isn't a valid .xlsx file.")
    wb, _ = _load(data, filename)
    return {"sheets": [{"name": ws.title, "rows": ws.max_row, "cols": ws.max_column} for ws in wb.worksheets], "warnings": warnings}


# =================================================================== create
def _apply_columns(ws, columns, header_row=1):
    for i, col in enumerate(columns or [], start=1):
        if isinstance(col, str):
            col = {"header": col}
        letter = get_column_letter(i)
        if col.get("header") is not None:
            ws.cell(row=header_row, column=i, value=col["header"])
        ws.column_dimensions[letter].width = col.get("width") or max(10, min(45, len(str(col.get("header", ""))) + 4))
        f = _fmt(col.get("format"))
        if f:
            for r in range(header_row + 1, max(ws.max_row, header_row + 1) + 1):
                ws.cell(row=r, column=i).number_format = f


def _style_header(ws, row=1, fill="header"):
    for c in ws[row]:
        if c.value is not None:
            c.font = Font(bold=True)
            if _color(fill):
                c.fill = PatternFill("solid", fgColor=_color(fill))
            c.alignment = Alignment(vertical="center")


def _totals(ws, columns, func="SUM", label="Total", first=2, last=None):
    last = last or ws.max_row
    r = last + 1
    func = (func or "SUM").upper()
    ws.cell(row=r, column=1, value=label).font = Font(bold=True)
    for col in columns:
        idx = col if isinstance(col, int) else (column_index_from_string(col) if re.fullmatch(r"[A-Z]{1,3}", str(col)) else _col_by_header(ws, col))
        if not idx or idx == 1:
            continue
        L = get_column_letter(idx)
        c = ws.cell(row=r, column=idx, value=f"={func}({L}{first}:{L}{last})")
        c.font = Font(bold=True)
        above = ws.cell(row=last, column=idx).number_format
        if above and above != "General":
            c.number_format = above
        c.border = Border(top=Side(style="thin"))
    return r


def _col_by_header(ws, name, header_row=1):
    want = str(name).strip().lower()
    for c in ws[header_row]:
        if str(c.value or "").strip().lower() == want:
            return c.column
    if re.fullmatch(r"[A-Za-z]{1,3}", str(name).strip()):
        return column_index_from_string(str(name).strip().upper())
    raise ValueError(f"No column named “{name}”")


def build(spec):
    """spec = {sheets:[{name, columns:[{header,width,format}], rows:[[...]], freeze, filter, totals:{columns,func,label},
    header_fill, conditional:[{range, rule:'negative'|'>'|'<'..., value, color}], col_formats:{B:'currency'}}]}"""
    if not HAS_OPENPYXL:
        raise RuntimeError(MISSING)
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    sheets = spec.get("sheets") or [spec]
    summary = []
    for s in sheets:
        ws = wb.create_sheet(str(s.get("name") or f"Sheet{len(wb.worksheets) + 1}")[:31])
        cols = s.get("columns") or []
        start = 1
        if s.get("title"):
            ws.cell(row=1, column=1, value=s["title"]).font = Font(bold=True, size=14)
            start = 3
        if cols:
            for i, col in enumerate(cols, start=1):
                ws.cell(row=start, column=i, value=col if isinstance(col, str) else col.get("header"))
        for row in s.get("rows") or []:
            ws.append([_value(v) for v in row])
        if cols:
            _apply_columns(ws, cols, header_row=start)
            _style_header(ws, start, s.get("header_fill", "header"))
        for letter, f in (s.get("col_formats") or {}).items():
            for r in range(start + 1, ws.max_row + 1):
                ws[f"{letter}{r}"].number_format = _fmt(f)
        last_data = ws.max_row
        if s.get("totals"):
            t = s["totals"]
            _totals(ws, t.get("columns") or [], t.get("func", "SUM"), t.get("label", "Total"), first=start + 1, last=last_data)
        if s.get("freeze", True) and cols:
            ws.freeze_panes = f"A{start + 1}"
        if s.get("filter") and cols:
            ws.auto_filter.ref = f"A{start}:{get_column_letter(len(cols))}{last_data}"
        for cf in s.get("conditional") or []:
            _conditional(ws, cf)
        for fr in s.get("formats") or []:
            _format_range(ws, fr)
        summary.append(f"sheet “{ws.title}”: {max(0, last_data - start)} rows × {max(len(cols), ws.max_column)} columns{' + totals' if s.get('totals') else ''}")
    return _save(wb), "Created " + "; ".join(summary)


def _conditional(ws, cf):
    rng = cf.get("range") or ws.dimensions
    color = _color(cf.get("color") or "red")
    rule = str(cf.get("rule") or "negative").lower()
    if rule == "negative":
        r = CellIsRule(operator="lessThan", formula=["0"], font=Font(color="9C0006"), fill=PatternFill("solid", fgColor=color))
    else:
        ops = {">": "greaterThan", "<": "lessThan", ">=": "greaterThanOrEqual", "<=": "lessThanOrEqual", "=": "equal", "!=": "notEqual"}
        r = CellIsRule(operator=ops.get(rule, "greaterThan"), formula=[str(cf.get("value", 0))], fill=PatternFill("solid", fgColor=color))
    ws.conditional_formatting.add(rng, r)


def _format_range(ws, f):
    rng = f.get("range")
    if not rng:
        return
    cells = ws[rng]
    cells = cells if isinstance(cells, tuple) else ((cells,),)
    cells = [c for row in (cells if isinstance(cells[0], tuple) else (cells,)) for c in row]
    for c in cells:
        if f.get("bold") is not None or f.get("italic") is not None or f.get("font_color"):
            c.font = Font(bold=bool(f.get("bold", c.font.b)), italic=bool(f.get("italic", c.font.i)), color=_color(f.get("font_color")) or c.font.color)
        if _color(f.get("fill")):
            c.fill = PatternFill("solid", fgColor=_color(f["fill"]))
        if f.get("number_format"):
            c.number_format = _fmt(f["number_format"])
        if f.get("border"):
            s = Side(style="thin")
            c.border = Border(left=s, right=s, top=s, bottom=s)
        if f.get("align"):
            c.alignment = Alignment(horizontal=f["align"])
        if f.get("wrap"):
            c.alignment = Alignment(wrap_text=True)
    if f.get("width"):
        c1, _, c2, _ = range_boundaries(rng)
        for ci in range(c1, c2 + 1):
            ws.column_dimensions[get_column_letter(ci)].width = f["width"]


# =================================================================== edit
def _ws(wb, name):
    if name in (None, "", 0):
        return wb.worksheets[0]
    if isinstance(name, int):
        return wb.worksheets[name]
    for ws in wb.worksheets:
        if ws.title.lower() == str(name).lower():
            return ws
    raise ValueError(f"No sheet named “{name}” (sheets: {', '.join(w.title for w in wb.worksheets)})")


def _has_formulas(ws, r1, r2):
    return any(isinstance(c.value, str) and c.value.startswith("=") for row in ws.iter_rows(min_row=r1, max_row=r2) for c in row)


def _last_data_row(ws):
    for r in range(ws.max_row, 0, -1):
        if any(c.value not in (None, "") for c in ws[r]):
            return r
    return 0


def edit(data, filename, ops):
    if not HAS_OPENPYXL:
        raise RuntimeError(MISSING)
    info = inspect(data, filename)
    wb, fmt = _load(data, filename)
    done = []
    for n, op in enumerate(ops or [], start=1):
        kind = str(op.get("op") or op.get("type") or "").lower()
        try:
            done.append(_apply_op(wb, kind, op))
        except Exception as e:
            raise ValueError(f"Step {n} ({kind or 'unknown'}) failed: {e}")
    return _save(wb, fmt), done, info["warnings"], fmt


def _apply_op(wb, kind, op):
    if kind == "add_sheet":
        ws = wb.create_sheet(str(op["name"])[:31])
        if op.get("columns"):
            ws.append([c if isinstance(c, str) else c.get("header") for c in op["columns"]])
            _apply_columns(ws, op["columns"]); _style_header(ws)
        for row in op.get("rows") or []:
            ws.append([_value(v) for v in row])
        return f"Added sheet “{ws.title}”"
    if kind == "rename_sheet":
        ws = _ws(wb, op.get("sheet")); old = ws.title; ws.title = str(op["new_name"])[:31]
        return f"Renamed sheet “{old}” to “{ws.title}”"
    if kind == "delete_sheet":
        ws = _ws(wb, op.get("sheet"))
        if len(wb.worksheets) == 1:
            raise ValueError("a workbook needs at least one sheet")
        wb.remove(ws)
        return f"Deleted sheet “{ws.title}”"
    ws = _ws(wb, op.get("sheet"))
    if kind == "set_cells":
        cells = op.get("cells") or {}
        for coord, v in cells.items():
            ws[coord.upper()] = _value(v)
        return f"Changed {len(cells)} cell{'s' if len(cells) != 1 else ''} in “{ws.title}”" + (f" ({', '.join(list(cells)[:6])}{'…' if len(cells) > 6 else ''})" if cells else "")
    if kind == "set_range":
        c1, r1, _, _ = range_boundaries(op.get("start", "A1") + ":" + op.get("start", "A1"))
        rows = op.get("values") or []
        for i, row in enumerate(rows):
            for j, v in enumerate(row):
                ws.cell(row=r1 + i, column=c1 + j, value=_value(v))
        return f"Wrote {len(rows)} row(s) starting at {op.get('start', 'A1')} in “{ws.title}”"
    if kind == "append_rows":
        rows = op.get("rows") or []
        last = _last_data_row(ws)
        for i, row in enumerate(rows):
            for j, v in enumerate(row, start=1):
                ws.cell(row=last + 1 + i, column=j, value=_value(v))
        return f"Added {len(rows)} row(s) to “{ws.title}”"
    if kind in ("insert_rows", "delete_rows"):
        at, count = int(op["at"]), int(op.get("count", 1))
        (ws.insert_rows if kind == "insert_rows" else ws.delete_rows)(at, count)
        return f"{'Inserted' if kind == 'insert_rows' else 'Deleted'} {count} row(s) at row {at} in “{ws.title}”"
    if kind in ("insert_columns", "delete_columns"):
        at = op["at"]; at = column_index_from_string(at.upper()) if isinstance(at, str) else int(at)
        count = int(op.get("count", 1))
        (ws.insert_cols if kind == "insert_columns" else ws.delete_cols)(at, count)
        return f"{'Inserted' if kind == 'insert_columns' else 'Deleted'} {count} column(s) at {get_column_letter(at)} in “{ws.title}”"
    if kind == "add_column":
        hr = int(op.get("header_row", 1))
        col = ws.max_column + 1 if not op.get("at") else column_index_from_string(str(op["at"]).upper())
        if op.get("at"):
            ws.insert_cols(col)
        L = get_column_letter(col)
        ws.cell(row=hr, column=col, value=op.get("header", f"Column {L}"))
        src = ws.cell(row=hr, column=max(1, col - 1))
        ws.cell(row=hr, column=col).font = Font(bold=bool(src.font.b)) if src.font else Font(bold=True)
        if src.fill and src.fill.fgColor and src.fill.fill_type:
            ws.cell(row=hr, column=col).fill = PatternFill("solid", fgColor=src.fill.fgColor.rgb)
        last = int(op.get("last_row") or _last_data_row(ws))
        values = op.get("values")
        formula = op.get("formula")
        for i, r in enumerate(range(hr + 1, last + 1)):
            if formula:
                ws.cell(row=r, column=col, value="=" + str(formula).lstrip("=").replace("{r}", str(r)).replace("{row}", str(r)))
            elif values is not None and i < len(values):
                ws.cell(row=r, column=col, value=_value(values[i]))
            if op.get("format"):
                ws.cell(row=r, column=col).number_format = _fmt(op["format"])
        ws.column_dimensions[L].width = max(12, len(str(op.get("header", ""))) + 4)
        how = f" = {formula}" if formula else ""
        return f"Added column {L} “{op.get('header', '')}”{how} (rows {hr + 1}–{last}) in “{ws.title}”"
    if kind == "sort":
        hr = int(op.get("header_row", 1))
        last = _last_data_row(ws)
        if op.get("exclude_last"):
            last -= 1
        if _has_formulas(ws, hr + 1, last):
            raise ValueError("these rows contain formulas, which would point to the wrong rows after sorting. Sort in Excel instead, or ask for a sorted copy on a new sheet")
        ci = _col_by_header(ws, op["column"], hr)
        rows = [[c.value for c in row] for row in ws.iter_rows(min_row=hr + 1, max_row=last)]
        styles = [[(c.number_format, c.font.copy(), c.fill.copy()) for c in row] for row in ws.iter_rows(min_row=hr + 1, max_row=last)]
        desc = bool(op.get("descending"))
        order = sorted(range(len(rows)), key=lambda i: (rows[i][ci - 1] is None, rows[i][ci - 1] if isinstance(rows[i][ci - 1], (int, float)) else str(rows[i][ci - 1] or "").lower()), reverse=False)
        if desc:
            nn = [i for i in order if rows[i][ci - 1] is not None]
            order = list(reversed(nn)) + [i for i in order if rows[i][ci - 1] is None]
        for out_i, src_i in enumerate(order):
            for j, v in enumerate(rows[src_i]):
                c = ws.cell(row=hr + 1 + out_i, column=j + 1, value=v)
                nf, font, fill = styles[src_i][j]
                c.number_format, c.font, c.fill = nf, font, fill
        return f"Sorted “{ws.title}” by {op['column']}, {'descending' if desc else 'ascending'} ({len(rows)} rows)"
    if kind == "filter_to_sheet":
        hr = int(op.get("header_row", 1))
        ci = _col_by_header(ws, op["column"], hr)
        cmp_ = str(op.get("operator", "=")); val = op.get("value")
        def ok(v):
            if cmp_ == "contains":
                return str(val).lower() in str(v or "").lower()
            try:
                a, b = (float(v), float(val)) if cmp_ in (">", "<", ">=", "<=") else (v, val)
            except (TypeError, ValueError):
                return False
            return {"=": str(a).lower() == str(b).lower(), "!=": str(a).lower() != str(b).lower(), ">": a > b, "<": a < b, ">=": a >= b, "<=": a <= b}[cmp_]
        calc = _Calc(wb)
        new = wb.create_sheet(str(op.get("new_sheet") or f"{ws.title} filtered")[:31])
        new.append([c.value for c in ws[hr]]); _style_header(new)
        n = 0
        for row in ws.iter_rows(min_row=hr + 1, max_row=_last_data_row(ws)):
            vals = [calc.cell(ws, c.coordinate) for c in row]
            if ok(vals[ci - 1]):
                new.append(vals); n += 1
        for i in range(1, new.max_column + 1):
            new.column_dimensions[get_column_letter(i)].width = ws.column_dimensions[get_column_letter(i)].width or 12
        return f"Copied {n} row(s) where {op['column']} {cmp_} {val} to new sheet “{new.title}”"
    if kind == "find_replace":
        find, repl = str(op["find"]), str(op.get("replace", ""))
        targets = wb.worksheets if op.get("all_sheets") else [ws]
        n = 0
        for w in targets:
            for row in w.iter_rows():
                for c in row:
                    if isinstance(c.value, str) and find in c.value and not c.value.startswith("="):
                        c.value = c.value.replace(find, repl); n += 1
        return f"Replaced “{find}” with “{repl}” in {n} cell(s)"
    if kind == "format_range":
        _format_range(ws, op)
        return f"Formatted {op.get('range')} in “{ws.title}”"
    if kind == "add_totals":
        hr = int(op.get("header_row", 1))
        r = _totals(ws, op.get("columns") or [], op.get("func", "SUM"), op.get("label", "Total"), first=hr + 1, last=_last_data_row(ws))
        return f"Added a {op.get('func', 'SUM').upper()} totals row (row {r}) in “{ws.title}”"
    if kind == "freeze_header":
        ws.freeze_panes = f"A{int(op.get('header_row', 1)) + 1}"
        return f"Froze the header row in “{ws.title}”"
    if kind == "conditional_format":
        _conditional(ws, op)
        return f"Added conditional formatting to {op.get('range')} in “{ws.title}”"
    if kind == "set_width":
        for col, w in (op.get("widths") or {}).items():
            ws.column_dimensions[str(col).upper()].width = float(w)
        return f"Set column widths in “{ws.title}”"
    raise ValueError(f"unknown operation “{kind}”")


# =================================================================== read
def read(data, filename, sheet=None, rng=None, max_rows=200, max_cols=40):
    if not HAS_OPENPYXL:
        raise RuntimeError(MISSING)
    wb, _ = _load(data, filename)
    vals = None
    if not (filename or "").lower().endswith((".csv", ".tsv", ".txt")):
        vals = openpyxl.load_workbook(io.BytesIO(data), data_only=True)
    calc = _Calc(wb)
    out, text = [], []
    for ws in ([_ws(wb, sheet)] if sheet not in (None, "") else wb.worksheets):
        if rng:
            c1, r1, c2, r2 = range_boundaries(rng)
        else:
            c1, r1, c2, r2 = 1, 1, min(ws.max_column, max_cols), min(ws.max_row, max_rows)
        vws = vals[ws.title] if vals else None
        rows = []
        for r in range(r1, r2 + 1):
            row = []
            for c in range(c1, c2 + 1):
                cell = ws.cell(row=r, column=c)
                f = cell.value if isinstance(cell.value, str) and cell.value.startswith("=") else None
                v = vws.cell(row=r, column=c).value if (vws is not None and f) else cell.value
                if f and v is None:
                    v = calc.cell(ws, cell.coordinate)
                if isinstance(v, (date, datetime)):
                    v = v.isoformat()[:10] if isinstance(v, date) and not isinstance(v, datetime) else v.isoformat(" ")[:16]
                row.append({"v": v, "f": f} if f else {"v": v})
            rows.append(row)
        out.append({"name": ws.title, "rows": rows, "first_row": r1, "first_col": c1, "total_rows": ws.max_row, "total_cols": ws.max_column})
        text.append(f"### Sheet “{ws.title}” ({ws.max_row} rows × {ws.max_column} columns{', showing ' + get_column_letter(c1) + str(r1) + ':' + get_column_letter(c2) + str(r2) if (r2 < ws.max_row or c2 < ws.max_column or rng) else ''})")
        for i, row in enumerate(rows):
            cells = []
            for j, x in enumerate(row):
                if x["v"] is None and not x.get("f"):
                    continue
                coord = f"{get_column_letter(c1 + j)}{r1 + i}"
                cells.append(f"{coord}={x['v']!r}" + (f" [{x['f']}]" if x.get("f") else ""))
            if cells:
                text.append(" | ".join(cells))
    return {"sheets": out, "text": "\n".join(text)}


# =================================================================== HTTP
def handle(h):
    path = h.path.split("?", 1)[0]
    if not path.startswith("/integrations/excel/"):
        return False
    if h.command == "POST" and h.headers.get("X-OS-Client") != "1":
        h.send_json({"error": "forbidden"}, 403)
        return True
    sub = path[len("/integrations/excel/"):]
    if sub == "status":
        h.send_json({"available": HAS_OPENPYXL})
        return True
    if not HAS_OPENPYXL:
        h.send_json({"error": MISSING}, 501)
        return True
    b = h.json_body()
    try:
        if sub == "create":
            data, summary = build(b.get("spec") or {})
            name = re.sub(r"[^\w \-().,&]+", "", str(b.get("name") or "Spreadsheet")).strip() or "Spreadsheet"
            if not name.lower().endswith(".xlsx"):
                name += ".xlsx"
            h.send_json({"b64": base64.b64encode(data).decode(), "name": name, "summary": summary})
        elif sub == "edit":
            data, done, warnings, fmt = edit(base64.b64decode(b["b64"]), b.get("filename", ""), b.get("ops") or [])
            h.send_json({"b64": base64.b64encode(data).decode(), "summary": done, "warnings": warnings, "format": fmt})
        elif sub == "read":
            h.send_json(read(base64.b64decode(b["b64"]), b.get("filename", ""), b.get("sheet"), b.get("range"), int(b.get("maxRows") or 200), int(b.get("maxCols") or 40)))
        elif sub == "inspect":
            h.send_json(inspect(base64.b64decode(b["b64"]), b.get("filename", "")))
        else:
            h.send_json({"error": "not found"}, 404)
    except Exception as e:
        h.send_json({"error": str(e)}, 400)
    return True
