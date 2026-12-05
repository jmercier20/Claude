// PDF → DXF converter window: pick a page, set the real scale with two clicks, convert, open the DXF in LibreCAD.
// Vector PDFs: lines and text are read here with pdf.js (exact). Scanned PDFs: the page image is traced on the server.
import { icon } from './icons.js';
import { $, $$, esc, toast, modal, download } from './ui.js';
import { getFileBlob } from './db.js';

let lib = null;
async function pdfjs() {
  if (lib) return lib;
  if (!window.pdfjsLib) await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'vendor/pdf.min.js'; s.onload = res; s.onerror = () => rej(new Error('Could not load the PDF reader')); document.head.appendChild(s); });
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
  return (lib = window.pdfjsLib);
}
async function unzipEntry(blob, entry) {
  if (!window.JSZip) await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'vendor/jszip.min.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
  const e = (await window.JSZip.loadAsync(blob)).file(entry);
  return e ? e.async('blob') : null;
}
const UNIT_LABEL = { m: 'metres', cm: 'centimetres', mm: 'millimetres', in: 'inches', ft: 'feet' };
const baseName = (n) => n.replace(/\.pdf$/i, '').replace(/[^\p{L}\p{N} _().-]+/gu, '').trim() || 'drawing';

/* ---------------------------------------------------------------- page analysis */
async function analyse(page) {
  const OPS = (await pdfjs()).OPS;
  const ol = await page.getOperatorList();
  let paths = 0, imgW = 0;
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i];
    if (fn === OPS.constructPath) paths++;
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintJpegXObject) imgW = Math.max(imgW, ol.argsArray[i]?.[1] || 0);
  }
  // a scan is a page-sized picture with (almost) no drawn lines; anything else has real vectors to copy
  return { ol, kind: imgW > 0 && paths < 30 ? 'scan' : 'vector', paths, imgW };
}

/** Lines, curves and text of a vector page, in viewport points (y down), honouring transforms and rotation. */
async function extractVector(page, viewport, ol) {
  const { OPS, Util } = await pdfjs();
  const VT = viewport.transform;
  let ctm = [1, 0, 0, 1, 0, 0], color = '#000000', lw = 1;
  const stack = [], out = [];
  let subs = [], cur = null, last = [0, 0];
  const pt = (x, y) => { const p = Util.applyTransform(Util.applyTransform([x, y], ctm), VT); return [Math.round(p[0] * 1000) / 1000, Math.round(p[1] * 1000) / 1000]; };
  const move = (x, y) => { cur = { pts: [pt(x, y)], closed: false }; subs.push(cur); last = [x, y]; };
  const line = (x, y) => { if (!cur) move(last[0], last[1]); cur.pts.push(pt(x, y)); last = [x, y]; };
  const bez = (x1, y1, x2, y2, x3, y3) => {
    const [x0, y0] = last;
    for (let k = 1; k <= 8; k++) {
      const t = k / 8, u = 1 - t;
      line(u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3);
    }
  };
  const hex = (a) => '#' + Array.from(a).slice(0, 3).map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  const emit = () => { for (const s of subs) if (s.pts.length > 1) out.push({ pts: s.pts, closed: s.closed, color, lw }); subs = []; cur = null; };
  const STROKE = new Set([OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i], a = ol.argsArray[i];
    if (fn === OPS.save) stack.push([ctm, color, lw]);
    else if (fn === OPS.restore) { const s = stack.pop(); if (s) [ctm, color, lw] = s; }
    else if (fn === OPS.transform) ctm = Util.transform(ctm, a);
    else if (fn === OPS.paintFormXObjectBegin) { stack.push([ctm, color, lw]); if (a?.[0]) ctm = Util.transform(ctm, a[0]); }
    else if (fn === OPS.paintFormXObjectEnd) { const s = stack.pop(); if (s) [ctm, color, lw] = s; }
    else if (fn === OPS.setStrokeRGBColor) color = typeof a[0] === 'string' ? a[0] : hex(a);
    else if (fn === OPS.setLineWidth) lw = a[0];
    else if (fn === OPS.constructPath) {
      const [ops, c] = a; let j = 0;
      for (const op of ops) {
        if (op === OPS.moveTo) { move(c[j], c[j + 1]); j += 2; }
        else if (op === OPS.lineTo) { line(c[j], c[j + 1]); j += 2; }
        else if (op === OPS.curveTo) { bez(c[j], c[j + 1], c[j + 2], c[j + 3], c[j + 4], c[j + 5]); j += 6; }
        else if (op === OPS.curveTo2) { bez(last[0], last[1], c[j], c[j + 1], c[j + 2], c[j + 3]); j += 4; }
        else if (op === OPS.curveTo3) { bez(c[j], c[j + 1], c[j + 2], c[j + 3], c[j + 2], c[j + 3]); j += 4; }
        else if (op === OPS.closePath) { if (cur) { cur.closed = true; last = [...last]; } }
        else if (op === OPS.rectangle) { const [x, y, w, h] = c.slice(j, j + 4); move(x, y); line(x + w, y); line(x + w, y + h); line(x, y + h); cur.closed = true; j += 4; }
      }
    } else if (STROKE.has(fn)) emit();
    else if (fn === OPS.endPath) { subs = []; cur = null; } // clipping path: not drawn
  }
  const tc = await page.getTextContent();
  const texts = tc.items.filter(t => t.str?.trim()).map(t => {
    const m = Util.transform(VT, t.transform);
    return { str: t.str, x: m[4], y: m[5], h: Math.hypot(m[2], m[3]) * 0.72, rot: -Math.atan2(m[1], m[0]) * 180 / Math.PI };
  });
  return { width: viewport.width, height: viewport.height, paths: out, texts };
}

/* ---------------------------------------------------------------- the window */
export async function openConverter(f) {
  let status = {};
  try { status = await (await fetch('integrations/pdf2dxf/status')).json(); } catch {}
  const blob = await getFileBlob(f);
  if (!blob) return toast('The original PDF is not available (it was imported from a backup).', 'err');
  const L = await pdfjs();
  const pdf = await L.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  const st = { page: 1, rot: 0, pts: [], render: null, an: null, busy: false };

  const m = modal({
    title: `Convert to DXF — ${f.name}`, wide: true, cls: 'dxf-modal',
    body: `<div class="dxf-wrap">
      <div class="dxf-left"><div class="dxf-bar">
          <label>Page <select id="dx-page">${Array.from({ length: pdf.numPages }, (_, i) => `<option value="${i + 1}">${i + 1} of ${pdf.numPages}</option>`).join('')}</select></label>
          <button class="btn sm" data-rot="-90" title="Rotate left">↺</button><button class="btn sm" data-rot="90" title="Rotate right">↻</button>
          <span class="dxf-kind muted"></span></div>
        <div class="dxf-canvas"><canvas id="dx-canvas"></canvas><svg id="dx-marks"></svg><div class="dxf-loading"><span class="spinner"></span>Reading page…</div></div>
        <div class="muted" style="font-size:12.5px;margin-top:6px">${icon('right', 12)} Click both ends of a dimension you know (for example a wall marked 14.13 m) to set the real scale.</div></div>
      <div class="dxf-right">
        <div class="side-card"><h4>1 · Real scale</h4>
          <div class="dxf-cal muted">No points yet: click two points on the drawing.</div>
          <div class="field-row" style="margin-top:8px"><div class="field" style="margin:0"><label>Real length</label><input type="number" id="dx-len" min="0" step="any" placeholder="14.13"></div>
            <div class="field" style="margin:0"><label>Units</label><select id="dx-units">${Object.entries(UNIT_LABEL).map(([k, v]) => `<option value="${k}" ${k === 'm' ? 'selected' : ''}>${v}</option>`).join('')}</select></div></div>
          <button class="btn sm" data-clear style="margin-top:8px">Clear points</button>
          <div class="help" style="margin-top:6px">Skip this and the DXF is at paper size, in millimetres.</div></div>
        <div class="side-card dxf-opts"><h4>2 · What to include</h4></div>
        <div class="dxf-result"></div>
      </div></div>`,
    actions: [{ label: 'Close' }, { label: 'Convert', primary: true, onClick: () => { convert(); return false; } }],
  });
  const el = m.el;
  const canvas = $('#dx-canvas', el), marks = $('#dx-marks', el), holder = $('.dxf-canvas', el);

  async function showPage() {
    $('.dxf-loading', el).hidden = false;
    st.pts = []; drawMarks(); updateCal();
    const page = await pdf.getPage(st.page);
    st.an = await analyse(page);
    const rotation = (page.rotate + st.rot + 360) % 360;
    const v1 = page.getViewport({ scale: 1, rotation });
    // scans: render at the scan's own resolution (sharp tracing); vector: a comfortable size for clicking
    let scale = st.an.kind === 'scan' && st.an.imgW ? st.an.imgW / page.getViewport({ scale: 1 }).width : 2;
    scale = Math.max(1.5, Math.min(scale, 6, Math.sqrt(36e6 / (v1.width * v1.height))));
    const vp = page.getViewport({ scale, rotation });
    canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    st.render = { page, scale, rotation, v1 };
    marks.setAttribute('viewBox', `0 0 ${canvas.width} ${canvas.height}`);
    $('.dxf-loading', el).hidden = true;
    $('.dxf-kind', el).innerHTML = st.an.kind === 'vector' ? `${icon('check', 13)} Vector drawing: exact lines and text` : `${icon('image', 13)} Scanned page: will be traced`;
    drawOpts();
  }
  function drawOpts() {
    const box = $('.dxf-opts', el);
    const need = st.an.kind === 'vector' ? status.vector : status.scan;
    box.innerHTML = `<h4>2 · What to include</h4>` + (st.an.kind === 'vector' ? `
      <label class="check"><input type="checkbox" id="dx-text" checked>Text (as editable text)</label>
      <div class="help">Lines are copied exactly. Each line colour gets its own layer; black goes on LINES.</div>` : `
      <label class="check"><input type="checkbox" id="dx-under" checked><span><b>SCAN</b>: the original page as a faint background (to check and trace over)</span></label>
      <label class="check"><input type="checkbox" id="dx-details" checked><span><b>DETAILS</b>: doors, furniture, symbols, text shapes</span></label>
      <label class="check"><input type="checkbox" id="dx-notes" checked><span><b>NOTES</b>: coloured pen (red / blue handwriting), on its own layer</span></label>
      <label class="check"><input type="checkbox" id="dx-square" checked><span>Straighten the scan and join wall corners</span></label>
      <div class="help"><b>LINES</b> (long straight lines: walls, outlines, dimension lines) is always included.</div>`)
      + (need ? '' : `<div class="pv-note err" style="margin-top:8px">The CAD add-on isn't installed yet. Close Ollama Studio, run <b>install.bat</b> and answer <b>Y</b> to "CAD tools", then start it again.</div>`);
  }
  const toImg = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * canvas.width / r.width, (e.clientY - r.top) * canvas.height / r.height]; };
  holder.addEventListener('click', (e) => {
    if (!st.render) return;
    if (st.pts.length >= 2) st.pts = [];
    st.pts.push(toImg(e)); drawMarks(); updateCal();
    if (st.pts.length === 2) $('#dx-len', el).focus();
  });
  function drawMarks() {
    const r = Math.max(6, canvas.width / 220), w = Math.max(2, canvas.width / 700);
    marks.innerHTML = st.pts.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="#c62828" stroke-width="${w}"/><path d="M${x - r * 2} ${y}H${x + r * 2}M${x} ${y - r * 2}V${y + r * 2}" stroke="#c62828" stroke-width="${w / 1.5}"/>`).join('')
      + (st.pts.length === 2 ? `<line x1="${st.pts[0][0]}" y1="${st.pts[0][1]}" x2="${st.pts[1][0]}" y2="${st.pts[1][1]}" stroke="#c62828" stroke-width="${w}" stroke-dasharray="${w * 4}"/>` : '');
  }
  /** drawing units per pixel of the coordinates sent to the server (image pixels for scans, points for vector) */
  function unitsPerPx() {
    const len = parseFloat($('#dx-len', el).value);
    const units = $('#dx-units', el).value;
    const coordPerImgPx = st.an?.kind === 'vector' ? 1 / st.render.scale : 1;
    if (st.pts.length === 2 && len > 0) {
      const d = Math.hypot(st.pts[1][0] - st.pts[0][0], st.pts[1][1] - st.pts[0][1]) * coordPerImgPx;
      if (d > 0) return { s: len / d, units, calibrated: true };
    }
    return { s: (25.4 / 72) / (st.an?.kind === 'vector' ? 1 : st.render.scale), units: 'mm', calibrated: false };
  }
  function updateCal() {
    const c = $('.dxf-cal', el); if (!c || !st.render) return;
    if (st.pts.length < 2) { c.textContent = st.pts.length ? 'One point set: click the other end.' : 'No points yet: click two points on the drawing.'; return; }
    const u = unitsPerPx();
    const W = canvas.width * u.s * (st.an.kind === 'vector' ? 1 / st.render.scale : 1), H = canvas.height * u.s * (st.an.kind === 'vector' ? 1 / st.render.scale : 1);
    c.innerHTML = u.calibrated ? `${icon('check', 13)} Whole page ≈ <b>${W.toFixed(2)} × ${H.toFixed(2)} ${u.units}</b>` : 'Two points set: type the real length.';
  }
  $('#dx-len', el).oninput = updateCal; $('#dx-units', el).onchange = updateCal;
  $('[data-clear]', el).onclick = () => { st.pts = []; drawMarks(); updateCal(); };
  $('#dx-page', el).onchange = (e) => { st.page = +e.target.value; showPage(); };
  for (const b of $$('[data-rot]', el)) b.onclick = () => { st.rot = (st.rot + +b.dataset.rot + 360) % 360; showPage(); };

  async function convert() {
    if (st.busy || !st.render) return;
    const res = $('.dxf-result', el);
    const u = unitsPerPx();
    const name = `${baseName(f.name)}${pdf.numPages > 1 ? `-p${st.page}` : ''}`;
    st.busy = true;
    const btn = $('.modal-foot .btn.primary', el); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Converting…';
    res.innerHTML = `<div class="muted"><span class="spinner"></span> ${st.an.kind === 'vector' ? 'Copying lines and text…' : 'Tracing the scan (a few seconds)…'}</div>`;
    try {
      let r;
      if (st.an.kind === 'vector') {
        const vp = st.render.page.getViewport({ scale: 1, rotation: st.render.rotation });
        const data = await extractVector(st.render.page, vp, st.an.ol);
        data.options = { unitsPerPx: u.s, units: u.units, text: $('#dx-text', el)?.checked !== false };
        r = await fetch('integrations/pdf2dxf/vector', { method: 'POST', headers: { 'X-OS-Client': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      } else {
        const png = await new Promise(ok => canvas.toBlob(ok, 'image/png'));
        const opts = { name, unitsPerPx: u.s, units: u.units, underlay: $('#dx-under', el).checked, details: $('#dx-details', el).checked, notes: $('#dx-notes', el).checked, square: $('#dx-square', el).checked, deskew: $('#dx-square', el).checked };
        r = await fetch('integrations/pdf2dxf/trace', { method: 'POST', headers: { 'X-OS-Client': '1', 'Content-Type': 'image/png', 'X-Options': encodeURIComponent(JSON.stringify(opts)) }, body: png });
      }
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || `HTTP ${r.status}`); }
      const out = await r.blob();
      const stats = JSON.parse(r.headers.get('X-Stats') || '{}');
      const fname = r.headers.get('X-Filename') || `${name}.dxf`;
      // keep the DXF in Files, next to the PDF (the PDF itself is never changed)
      let dxfFile = fname.endsWith('.zip') ? null : new File([out], fname, { type: 'application/dxf' });
      if (!dxfFile) { const z = await unzipEntry(out, name + '.dxf'); if (z) dxfFile = new File([z], name + '.dxf', { type: 'application/dxf' }); }
      if (dxfFile) await (await import('./pages.js')).addFilesTo([dxfFile], { projectId: f.projectId || null, chatId: null, folderId: f.folderId || null });
      const summary = st.an.kind === 'vector' ? `${stats.lines} lines/shapes, ${stats.text} texts` : `${stats.lines} straight lines, ${stats.details} detail strokes, ${stats.notes} note strokes${stats.deskew ? `, straightened by ${stats.deskew}°` : ''}`;
      res.innerHTML = `<div class="side-card dxf-done"><h4>${icon('check', 16)} Done</h4>
        <p style="margin:0 0 8px;font-size:13.5px">${esc(summary)}. ${u.calibrated ? `Real size, in ${UNIT_LABEL[u.units]}.` : 'Paper size, in millimetres (no scale was set).'}</p>
        <button class="btn primary" data-get>${icon('download', 15)}Download ${esc(fname)}</button>
        ${fname.endsWith('.zip') ? '<div class="help" style="margin-top:6px">Unzip it and keep the .dxf and the -scan.png together, then open the .dxf in LibreCAD.</div>' : '<div class="help" style="margin-top:6px">Open it in LibreCAD: File → Open.</div>'}
        ${dxfFile ? '<div class="help">A copy is also saved in Files, next to the PDF.</div>' : ''}</div>`;
      $('[data-get]', res).onclick = () => download(fname, out);
    } catch (e) {
      res.innerHTML = `<div class="pv-note err">${esc(e.message)}</div>`;
    }
    st.busy = false; btn.disabled = false; btn.textContent = 'Convert';
  }
  showPage().catch(e => { $('.dxf-loading', el).innerHTML = esc(e.message); });
}
