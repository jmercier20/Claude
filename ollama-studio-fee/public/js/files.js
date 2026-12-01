// File import: turns almost any file into text (and images) an LLM can use, plus a preview.
import { uid } from './db.js';

const loaded = {};
function loadScript(src) {
  if (!loaded[src]) loaded[src] = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => rej(new Error('Failed to load ' + src));
    document.head.appendChild(s);
  });
  return loaded[src];
}
async function pdfjs() {
  await loadScript('vendor/pdf.min.js');
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
  return window.pdfjsLib;
}
const mammoth = () => loadScript('vendor/mammoth.browser.min.js').then(() => window.mammoth);
const XLSXlib = () => loadScript('vendor/xlsx.full.min.js').then(() => window.XLSX);
const JSZipLib = () => loadScript('vendor/jszip.min.js').then(() => window.JSZip);

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmtSize = (b) => b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(1) + ' KB' : (b / 1048576).toFixed(1) + ' MB';
const ext = (name) => (name.match(/\.([^.]+)$/) || [, ''])[1].toLowerCase();

const CODE_EXT = 'js mjs cjs ts tsx jsx py rb go rs java kt kts c h cpp cc hpp cs php swift m scala sh bash zsh ps1 bat cmd sql r lua pl dart vue svelte css scss less html htm xml json jsonc yaml yml toml ini cfg conf env dockerfile makefile gradle tf hcl graphql proto vb vbs asm f90 jl ex exs erl hs clj lisp scm ml fs nim zig v sol'.split(' ');
const TEXT_EXT = 'txt md markdown rst log csv tsv text adoc tex bib srt vtt nfo eml ics vcf rtf gcode nc ngc tap'.split(' ');
const CAD_EXT = { dxf: 'DXF drawing', dwg: 'AutoCAD DWG', stl: 'STL mesh', obj: 'OBJ mesh', step: 'STEP model', stp: 'STEP model', iges: 'IGES model', igs: 'IGES model', ifc: 'IFC BIM model', '3mf': '3MF model', ply: 'PLY mesh', gcode: 'G-code', nc: 'CNC program' };

/** Kind of a file, used for icons / previews. */
export function kindOf(name, mime = '') {
  const e = ext(name);
  if (e in CAD_EXT) return 'cad'; // before MIME checks: browsers report e.g. image/vnd.dxf
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif'].includes(e) || (mime.startsWith('image/') && !e)) return 'image';
  if (e === 'svg') return 'svg';
  if (e === 'pdf' || mime === 'application/pdf') return 'pdf';
  if (['docx', 'docm', 'dotx', 'odt', 'doc', 'rtf', 'pages'].includes(e)) return 'doc';
  if (['xlsx', 'xlsm', 'xlsb', 'xls', 'ods', 'numbers', 'csv', 'tsv'].includes(e)) return 'sheet';
  if (['pptx', 'ppsx', 'odp', 'ppt', 'key'].includes(e)) return 'slides';
  if (['zip', 'jar', 'epub'].includes(e)) return 'archive';
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'webm', 'opus', 'aac'].includes(e)) return 'audio';
  if (mime.startsWith('video/') || ['mp4', 'mov', 'mkv', 'avi'].includes(e)) return 'video';
  if (CODE_EXT.includes(e) || ['dockerfile', 'makefile'].includes(name.toLowerCase())) return 'code';
  return 'text';
}
export const kindIcon = { image: 'image', svg: 'image', pdf: 'file', doc: 'file', sheet: 'table', slides: 'file', cad: 'cube', archive: 'archive', audio: 'music', video: 'music', code: 'code', text: 'file' };
export const ACCEPT = '*/*';

function looksBinary(bytes) {
  const n = Math.min(bytes.length, 8000);
  let bad = 0;
  for (let i = 0; i < n; i++) { const b = bytes[i]; if (b === 0) return true; if (b < 7 || (b > 14 && b < 32)) bad++; }
  return n > 0 && bad / n > 0.1;
}
function decodeText(buf) {
  const u8 = new Uint8Array(buf);
  if (u8[0] === 0xff && u8[1] === 0xfe) return new TextDecoder('utf-16le').decode(u8);
  if (u8[0] === 0xfe && u8[1] === 0xff) return new TextDecoder('utf-16be').decode(u8);
  const t = new TextDecoder('utf-8', { fatal: false }).decode(u8);
  return t.includes('�') && !/[^\x00-\xff]/.test(t.replace(/�/g, '')) ? new TextDecoder('windows-1252').decode(u8) : t;
}
/** Printable strings from a binary file (fallback for unknown/legacy formats). */
function binaryStrings(buf, min = 5, limit = 40000) {
  const u8 = new Uint8Array(buf); const out = []; let cur = ''; let total = 0;
  for (let i = 0; i < u8.length && total < limit; i++) {
    const c = u8[i];
    if (c >= 32 && c < 127) cur += String.fromCharCode(c);
    else { if (cur.length >= min) { out.push(cur); total += cur.length; } cur = ''; }
  }
  if (cur.length >= min) out.push(cur);
  return out.join('\n');
}
const blobToDataURL = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
const xmlText = (xml) => xml.replace(/<\/(a:p|text:p|w:p|p|h\d|li|div|br)>/g, '\n').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim();

async function downscale(dataURL, max = 1536) {
  const img = new Image(); img.src = dataURL; await img.decode();
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return { data: c.toDataURL('image/jpeg', 0.9), w: img.width, h: img.height };
}

// ---------------------------------------------------------------------------------- parsers
async function parsePDF(buf, rec) {
  const lib = await pdfjs();
  const doc = await lib.getDocument({ data: new Uint8Array(buf.slice(0)) }).promise;
  const pages = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    pages.push(tc.items.map(i => i.str + (i.hasEOL ? '\n' : ' ')).join('').replace(/[ \t]+\n/g, '\n').trim());
  }
  const meta = await doc.getMetadata().catch(() => ({}));
  rec.meta = { pages: doc.numPages, title: meta?.info?.Title || '' };
  const chars = pages.join('').length;
  rec.text = pages.map((t, i) => `--- Page ${i + 1} ---\n${t}`).join('\n\n');
  // Scanned PDF (no text layer): render first pages to images so vision models can read them.
  if (chars < 10 * doc.numPages) {
    rec.images = [];
    for (let p = 1; p <= Math.min(doc.numPages, 4); p++) {
      const page = await doc.getPage(p);
      const vp = page.getViewport({ scale: 1.6 });
      const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      rec.images.push(c.toDataURL('image/jpeg', 0.85).split(',')[1]);
    }
    rec.note = 'Scanned PDF: little text found, first pages attached as images (use a vision model).';
  }
}

async function parseDocx(buf, rec) {
  const m = await mammoth();
  const [raw, html] = await Promise.all([m.extractRawText({ arrayBuffer: buf }), m.convertToHtml({ arrayBuffer: buf.slice(0) })]);
  rec.text = raw.value.trim();
  rec.previewHtml = html.value;
}

async function parseODF(buf, rec) {
  const zip = await (await JSZipLib()).loadAsync(buf);
  const xml = await zip.file('content.xml')?.async('string');
  rec.text = xml ? xmlText(xml) : '';
}

async function parsePptx(buf, rec) {
  const zip = await (await JSZipLib()).loadAsync(buf);
  const num = (n) => +n.match(/(\d+)\.xml$/)[1];
  const slides = Object.keys(zip.files).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => num(a) - num(b));
  const out = [];
  for (const s of slides) {
    const xml = await zip.file(s).async('string');
    const texts = [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => m[1]);
    const notesFile = zip.file(`ppt/notesSlides/notesSlide${num(s)}.xml`);
    let notes = '';
    if (notesFile) notes = [...(await notesFile.async('string')).matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => m[1]).join(' ');
    out.push(`--- Slide ${num(s)} ---\n${xmlText(texts.join('\n'))}${notes ? `\n[Notes] ${xmlText(notes)}` : ''}`);
  }
  rec.meta = { slides: slides.length };
  rec.text = out.join('\n\n');
}

async function parseSheet(buf, rec, e) {
  const X = await XLSXlib();
  const wb = ['csv', 'tsv'].includes(e) ? X.read(decodeText(buf), { type: 'string', FS: e === 'tsv' ? '\t' : undefined }) : X.read(new Uint8Array(buf), { type: 'array' });
  const parts = []; const html = [];
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    const ref = ws['!ref'] ? X.utils.decode_range(ws['!ref']) : null;
    const rows = ref ? ref.e.r - ref.s.r + 1 : 0;
    parts.push(`### Sheet: ${name} (${rows} rows)\n` + X.utils.sheet_to_csv(ws, { blankrows: false }));
    // Limit the preview to keep the DOM light.
    const lim = { ...ws }; if (ref && rows > 500) lim['!ref'] = X.utils.encode_range({ s: ref.s, e: { r: ref.s.r + 499, c: ref.e.c } });
    html.push({ name, html: X.utils.sheet_to_html(lim, { header: '', footer: '' }), rows });
  }
  rec.meta = { sheets: wb.SheetNames.length };
  rec.text = parts.join('\n\n');
  rec.sheets = html;
}

async function parseZip(buf, rec, e) {
  const zip = await (await JSZipLib()).loadAsync(buf);
  const names = Object.keys(zip.files).filter(n => !zip.files[n].dir);
  if (e === 'epub') {
    const chapters = names.filter(n => /\.x?html?$/.test(n)).sort();
    const out = [];
    for (const c of chapters) out.push(xmlText((await zip.file(c).async('string')).replace(/<head[\s\S]*?<\/head>/i, '')));
    rec.text = out.filter(Boolean).join('\n\n');
    return;
  }
  let text = `Archive with ${names.length} files:\n` + names.map(n => `- ${n} (${fmtSize(zip.files[n]._data?.uncompressedSize || 0)})`).join('\n');
  let budget = 120000;
  for (const n of names) {
    if (budget <= 0) break;
    const k = kindOf(n);
    if (!['code', 'text'].includes(k)) continue;
    const content = await zip.file(n).async('string');
    if (looksBinary(new TextEncoder().encode(content.slice(0, 4000)))) continue;
    const c = content.slice(0, Math.min(budget, 30000));
    text += `\n\n--- ${n} ---\n${c}`; budget -= c.length;
  }
  rec.text = text;
}

function parseRTF(s) {
  return s.replace(/\\par[d]?/g, '\n').replace(/\{\\\*[^{}]*\}/g, '').replace(/\\'([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\[a-z]+-?\d* ?/gi, '').replace(/[{}]/g, '').replace(/\n{3,}/g, '\n\n').trim();
}

// ---------------------------------------------------------------------------------- CAD
function parseDXF(text, rec) {
  const lines = text.split(/\r?\n/);
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([parseInt(lines[i].trim(), 10), lines[i + 1].trim()]);
  let section = '', version = '', units = '';
  const counts = {}, layers = new Set(), texts = [], blocks = new Set(), ents = [];
  let cur = null;
  const push = () => { if (cur && section === 'ENTITIES') ents.push(cur); cur = null; };
  for (let i = 0; i < pairs.length; i++) {
    const [c, v] = pairs[i];
    if (c === 0) {
      push();
      if (v === 'SECTION') { section = pairs[i + 1]?.[1] || ''; continue; }
      if (v === 'ENDSEC') { section = ''; continue; }
      if (section === 'ENTITIES') { counts[v] = (counts[v] || 0) + 1; cur = { type: v, pts: [] }; }
      if (section === 'BLOCKS' && v === 'BLOCK') cur = { type: 'BLOCKDEF' };
      continue;
    }
    if (section === 'HEADER' && c === 9) {
      if (v === '$ACADVER') version = pairs[i + 1]?.[1];
      if (v === '$INSUNITS') units = { 1: 'inches', 2: 'feet', 4: 'mm', 5: 'cm', 6: 'm' }[pairs[i + 1]?.[1]] || pairs[i + 1]?.[1];
    }
    if (section === 'TABLES' && c === 2 && pairs[i - 1]?.[1] === 'LAYER') layers.add(v);
    if (cur?.type === 'BLOCKDEF' && c === 2) blocks.add(v);
    if (!cur || section !== 'ENTITIES') continue;
    if (c === 8) { cur.layer = v; layers.add(v); }
    if ((c === 1 || c === 3) && ['TEXT', 'MTEXT', 'ATTRIB', 'DIMENSION'].includes(cur.type)) texts.push(v.replace(/\\P/g, ' ').replace(/\\[A-Za-z][^;]*;/g, '').replace(/[{}]/g, ''));
    const n = parseFloat(v);
    if (c === 10) cur.pts.push([n, 0]); if (c === 20 && cur.pts.length) cur.pts[cur.pts.length - 1][1] = n;
    if (c === 11) cur.p2 = [n, 0]; if (c === 21 && cur.p2) cur.p2[1] = n;
    if (c === 40) cur.r = n; if (c === 50) cur.a1 = n; if (c === 51) cur.a2 = n; if (c === 70) cur.flags = parseInt(v, 10);
  }
  push();
  const verName = { AC1009: 'R12', AC1015: '2000', AC1018: '2004', AC1021: '2007', AC1024: '2010', AC1027: '2013', AC1032: '2018' }[version] || version;
  const svg = dxfToSVG(ents);
  rec.meta = { entities: ents.length, layers: layers.size };
  rec.svg = svg.svg;
  rec.text = [
    `DXF drawing (AutoCAD ${verName || 'unknown version'})${units ? `, units: ${units}` : ''}`,
    svg.bbox ? `Extents: X ${svg.bbox[0].toFixed(3)} → ${svg.bbox[2].toFixed(3)}, Y ${svg.bbox[1].toFixed(3)} → ${svg.bbox[3].toFixed(3)} (width ${(svg.bbox[2] - svg.bbox[0]).toFixed(3)}, height ${(svg.bbox[3] - svg.bbox[1]).toFixed(3)})` : '',
    `Entities (${ents.length}): ` + Object.entries(counts).map(([k, v]) => `${k}×${v}`).join(', '),
    `Layers (${layers.size}): ${[...layers].join(', ')}`,
    blocks.size ? `Blocks: ${[...blocks].filter(b => !b.startsWith('*')).join(', ')}` : '',
    texts.length ? `Text / annotations:\n${texts.map(t => '- ' + t).join('\n')}` : '',
    'Geometry sample:\n' + ents.slice(0, 300).map(e => `${e.type}${e.layer ? '@' + e.layer : ''} ${e.pts.map(p => `(${+p[0].toFixed(3)},${+p[1].toFixed(3)})`).join(' ')}${e.p2 ? ` → (${+e.p2[0].toFixed(3)},${+e.p2[1].toFixed(3)})` : ''}${e.r != null ? ` r=${+e.r.toFixed(3)}` : ''}`).join('\n'),
  ].filter(Boolean).join('\n');
}

function dxfToSVG(ents) {
  const paths = []; let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const ext = (x, y) => { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); };
  for (const e of ents.slice(0, 20000)) {
    const p = e.pts;
    if (e.type === 'LINE' && p[0] && e.p2) { paths.push(`M${p[0][0]} ${-p[0][1]}L${e.p2[0]} ${-e.p2[1]}`); ext(...p[0]); ext(...e.p2); }
    else if ((e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') && p.length > 1) { paths.push('M' + p.map(q => `${q[0]} ${-q[1]}`).join('L') + ((e.flags & 1) ? 'Z' : '')); p.forEach(q => ext(...q)); }
    else if (e.type === 'CIRCLE' && p[0] && e.r) { const [x, y] = p[0]; paths.push(`M${x - e.r} ${-y}a${e.r} ${e.r} 0 1 0 ${2 * e.r} 0a${e.r} ${e.r} 0 1 0 ${-2 * e.r} 0`); ext(x - e.r, y - e.r); ext(x + e.r, y + e.r); }
    else if (e.type === 'ARC' && p[0] && e.r) {
      const [x, y] = p[0], a1 = (e.a1 || 0) * Math.PI / 180, a2 = (e.a2 || 0) * Math.PI / 180;
      let sweep = a2 - a1; if (sweep < 0) sweep += 2 * Math.PI;
      const sx = x + e.r * Math.cos(a1), sy = y + e.r * Math.sin(a1), ex = x + e.r * Math.cos(a2), ey = y + e.r * Math.sin(a2);
      paths.push(`M${sx} ${-sy}A${e.r} ${e.r} 0 ${sweep > Math.PI ? 1 : 0} 0 ${ex} ${-ey}`); ext(sx, sy); ext(ex, ey); ext(x, y);
    } else if (p[0]) ext(...p[0]);
  }
  if (!isFinite(minX)) return { svg: '', bbox: null };
  const w = maxX - minX || 1, h = maxY - minY || 1, pad = Math.max(w, h) * 0.03;
  return {
    bbox: [minX, minY, maxX, maxY],
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX - pad} ${-maxY - pad} ${w + 2 * pad} ${h + 2 * pad}" preserveAspectRatio="xMidYMid meet"><path d="${paths.join('')}" fill="none" stroke="currentColor" stroke-width="${Math.max(w, h) / 600}" vector-effect="non-scaling-stroke"/></svg>`,
  };
}

function parseSTL(buf) {
  const u8 = new Uint8Array(buf);
  const head = new TextDecoder().decode(u8.slice(0, 512));
  const tris = [];
  const dv = new DataView(buf);
  const binCount = buf.byteLength >= 84 ? dv.getUint32(80, true) : 0;
  if (buf.byteLength === 84 + binCount * 50 && binCount > 0) {
    for (let i = 0; i < binCount; i++) {
      const o = 84 + i * 50 + 12; const t = [];
      for (let v = 0; v < 3; v++) t.push([dv.getFloat32(o + v * 12, true), dv.getFloat32(o + v * 12 + 4, true), dv.getFloat32(o + v * 12 + 8, true)]);
      tris.push(t);
    }
    return { tris, format: 'binary', name: head.slice(0, 80).replace(/\0/g, '').trim() };
  }
  const txt = new TextDecoder().decode(u8);
  const vs = [...txt.matchAll(/vertex\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)/g)].map(m => [+m[1], +m[2], +m[3]]);
  for (let i = 0; i + 2 < vs.length; i += 3) tris.push([vs[i], vs[i + 1], vs[i + 2]]);
  return { tris, format: 'ASCII', name: (txt.match(/^solid\s+(.*)/) || [, ''])[1].trim() };
}
function parseOBJ(text) {
  const v = [], tris = []; let faces = 0; const groups = new Set();
  for (const line of text.split(/\r?\n/)) {
    const p = line.trim().split(/\s+/);
    if (p[0] === 'v') v.push([+p[1], +p[2], +p[3]]);
    else if (p[0] === 'f') { faces++; const idx = p.slice(1).map(s => { const i = parseInt(s, 10); return i < 0 ? v.length + i : i - 1; }); for (let i = 1; i + 1 < idx.length; i++) tris.push([v[idx[0]], v[idx[i]], v[idx[i + 1]]].filter(Boolean)); }
    else if (p[0] === 'o' || p[0] === 'g') groups.add(p.slice(1).join(' '));
  }
  return { tris: tris.filter(t => t.length === 3), vertices: v.length, faces, groups: [...groups] };
}
function meshStats(tris) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]; let area = 0, vol = 0;
  for (const [a, b, c] of tris) {
    for (const p of [a, b, c]) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); }
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cr = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    area += Math.hypot(...cr) / 2;
    vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return { min, max, area, volume: Math.abs(vol) };
}
function meshSVG(tris) {
  if (!tris.length) return '';
  const step = Math.max(1, Math.floor(tris.length / 6000));
  const cx = Math.cos(Math.PI / 6), sx = Math.sin(Math.PI / 6);
  const proj = (p) => [(p[0] - p[1]) * cx, -((p[0] + p[1]) * sx + p[2])]; // isometric
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity; const d = [];
  for (let i = 0; i < tris.length; i += step) {
    const q = tris[i].map(proj);
    q.forEach(([x, y]) => { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); });
    d.push(`M${q[0][0].toFixed(3)} ${q[0][1].toFixed(3)}L${q[1][0].toFixed(3)} ${q[1][1].toFixed(3)}L${q[2][0].toFixed(3)} ${q[2][1].toFixed(3)}Z`);
  }
  const w = maxX - minX || 1, h = maxY - minY || 1, pad = Math.max(w, h) * 0.04;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX - pad} ${minY - pad} ${w + 2 * pad} ${h + 2 * pad}"><path d="${d.join('')}" fill="rgba(198,40,40,.06)" stroke="currentColor" stroke-width="0.5" stroke-opacity=".55" vector-effect="non-scaling-stroke"/></svg>`;
}
function describeMesh(label, tris, extra = '') {
  const s = meshStats(tris); const f = (n) => +n.toFixed(4);
  return `${label}\nTriangles: ${tris.length}${extra}\nBounding box: X ${f(s.min[0])}→${f(s.max[0])}, Y ${f(s.min[1])}→${f(s.max[1])}, Z ${f(s.min[2])}→${f(s.max[2])}\nSize (W×D×H): ${f(s.max[0] - s.min[0])} × ${f(s.max[1] - s.min[1])} × ${f(s.max[2] - s.min[2])}\nSurface area: ${f(s.area)}\nEnclosed volume (if watertight): ${f(s.volume)}`;
}
function parseSTEP(text, rec, e) {
  const header = (text.match(/HEADER;([\s\S]*?)ENDSEC;/) || [, ''])[1].trim();
  const counts = {};
  for (const m of text.matchAll(/#\d+\s*=\s*([A-Z0-9_]+)\s*\(/g)) counts[m[1]] = (counts[m[1]] || 0) + 1;
  const products = [...new Set([...text.matchAll(/(?:PRODUCT|IFCBUILDING|IFCPROJECT)\s*\(\s*'([^']*)'/g)].map(m => m[1]))].slice(0, 100);
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 40);
  rec.meta = { entities: Object.values(counts).reduce((a, b) => a + b, 0) };
  rec.text = `${CAD_EXT[e]} file\nHeader:\n${header.slice(0, 3000)}\n\nProducts/parts: ${products.join(', ') || 'n/a'}\nEntity counts (top ${top.length}): ${top.map(([k, v]) => `${k}×${v}`).join(', ')}\n\nRaw excerpt:\n${text.slice(0, 20000)}`;
}

function parseDWG(buf, rec) {
  const v = new TextDecoder().decode(new Uint8Array(buf.slice(0, 6)));
  const ver = { AC1012: 'R13', AC1014: 'R14', AC1015: '2000', AC1018: '2004', AC1021: '2007', AC1024: '2010', AC1027: '2013', AC1032: '2018+' }[v] || v;
  const strings = binaryStrings(buf, 6, 15000);
  rec.text = `AutoCAD DWG drawing, format ${v} (AutoCAD ${ver}). DWG is a proprietary binary format; only embedded readable strings could be extracted below. For full geometry, export the drawing as DXF.\n\nExtracted strings:\n${strings}`;
  rec.note = 'DWG: only text strings extracted. Export as DXF for full geometry.';
}

// ---------------------------------------------------------------------------------- main entry
/**
 * Convert a File into a stored record: { id, name, size, mime, kind, text, images[], meta, previewHtml/svg/sheets, data(Blob) }
 */
export async function processFile(file, { sttUrl } = {}) {
  const e = ext(file.name);
  const rec = { id: uid(), name: file.name, size: file.size, mime: file.type, kind: kindOf(file.name, file.type), text: '', images: [], meta: {}, createdAt: Date.now(), data: file };
  const buf = await file.arrayBuffer();
  try {
    switch (rec.kind) {
      case 'image': {
        const { data, w, h } = await downscale(await blobToDataURL(file));
        rec.images = [data.split(',')[1]];
        rec.meta = { width: w, height: h };
        rec.text = `[Image ${file.name}, ${w}×${h}px]`;
        break;
      }
      case 'svg': rec.text = decodeText(buf); break;
      case 'pdf': await parsePDF(buf, rec); break;
      case 'doc':
        if (['docx', 'docm', 'dotx'].includes(e)) await parseDocx(buf, rec);
        else if (e === 'odt') await parseODF(buf, rec);
        else if (e === 'rtf') rec.text = parseRTF(decodeText(buf));
        else { rec.text = binaryStrings(buf); rec.note = 'Legacy binary format: text extracted heuristically. Save as .docx for best results.'; }
        break;
      case 'sheet': await parseSheet(buf, rec, e); break;
      case 'slides':
        if (['pptx', 'ppsx'].includes(e)) await parsePptx(buf, rec);
        else if (e === 'odp') await parseODF(buf, rec);
        else { rec.text = binaryStrings(buf); rec.note = 'Legacy binary format: text extracted heuristically.'; }
        break;
      case 'archive': await parseZip(buf, rec, e); break;
      case 'cad': {
        if (e === 'dxf') { const t = decodeText(buf); if (/^\s*0\s*\r?\n\s*SECTION/.test(t)) parseDXF(t, rec); else { rec.text = 'Binary DXF\n' + binaryStrings(buf); } }
        else if (e === 'dwg') parseDWG(buf, rec);
        else if (e === 'stl') { const m = parseSTL(buf); rec.svg = meshSVG(m.tris); rec.meta = { triangles: m.tris.length }; rec.text = describeMesh(`STL mesh (${m.format})${m.name ? ` "${m.name}"` : ''}`, m.tris); }
        else if (e === 'obj') { const m = parseOBJ(decodeText(buf)); rec.svg = meshSVG(m.tris); rec.meta = { vertices: m.vertices, faces: m.faces }; rec.text = describeMesh('OBJ mesh', m.tris, `\nVertices: ${m.vertices}, faces: ${m.faces}${m.groups.length ? `\nObjects/groups: ${m.groups.join(', ')}` : ''}`); }
        else if (['step', 'stp', 'iges', 'igs', 'ifc'].includes(e)) parseSTEP(decodeText(buf), rec, e);
        else rec.text = looksBinary(new Uint8Array(buf)) ? `${CAD_EXT[e]} (binary)\n` + binaryStrings(buf) : decodeText(buf);
        break;
      }
      case 'audio':
      case 'video': {
        rec.text = `[${rec.kind} file ${file.name}, ${fmtSize(file.size)}]`;
        if (sttUrl && rec.kind === 'audio') {
          const r = await fetch(sttUrl, { method: 'POST', headers: { 'Content-Type': file.type || 'audio/webm' }, body: file });
          const j = await r.json().catch(() => ({}));
          if (j.text) { rec.text = `Transcript of ${file.name}:\n${j.text}`; rec.note = 'Transcribed with Whisper.'; }
        } else rec.note = 'Install faster-whisper on the server to auto-transcribe audio.';
        break;
      }
      default: {
        const u8 = new Uint8Array(buf);
        if (looksBinary(u8)) { rec.text = binaryStrings(buf); rec.note = 'Binary file: printable strings extracted.'; }
        else rec.text = decodeText(buf);
      }
    }
  } catch (err) {
    console.error(err);
    rec.error = err.message;
    rec.text = rec.text || (looksBinary(new Uint8Array(buf)) ? binaryStrings(buf) : decodeText(buf));
  }
  rec.chars = rec.text.length;
  return rec;
}

// ---------------------------------------------------------------------------------- preview
export async function renderPreview(rec, el, { sanitize, highlight, getBlob }) {
  el.innerHTML = '';
  if (!rec.data && getBlob && ['image', 'pdf'].includes(rec.kind)) await getBlob(rec).catch(() => null);
  const info = document.createElement('div');
  info.className = 'pv-info';
  const metaStr = Object.entries(rec.meta || {}).filter(([, v]) => v !== '' && v != null).map(([k, v]) => `${k}: ${v}`).join(' · ');
  info.innerHTML = `<span>${esc(fmtSize(rec.size))}</span>${metaStr ? `<span>${esc(metaStr)}</span>` : ''}<span>≈ ${Math.ceil((rec.chars || 0) / 4).toLocaleString()} tokens</span>${rec.note ? `<div class="pv-note">${esc(rec.note)}</div>` : ''}${rec.error ? `<div class="pv-note err">Parse warning: ${esc(rec.error)}</div>` : ''}`;
  el.appendChild(info);
  const body = document.createElement('div'); body.className = 'pv-body'; el.appendChild(body);

  if (rec.kind === 'image' && rec.data) {
    const img = document.createElement('img'); img.src = URL.createObjectURL(rec.data); img.className = 'pv-img'; body.appendChild(img); return;
  }
  if (rec.kind === 'svg') { const img = document.createElement('img'); img.className = 'pv-img'; img.src = URL.createObjectURL(new Blob([rec.text], { type: 'image/svg+xml' })); body.appendChild(img); }
  if (rec.kind === 'pdf' && rec.data) {
    try {
      const lib = await pdfjs();
      const doc = await lib.getDocument({ data: new Uint8Array(await rec.data.arrayBuffer()) }).promise;
      for (let p = 1; p <= Math.min(doc.numPages, 30); p++) {
        const page = await doc.getPage(p);
        const vp = page.getViewport({ scale: 1.4 });
        const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height; c.className = 'pv-page';
        body.appendChild(c);
        await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      }
      if (doc.numPages > 30) body.insertAdjacentHTML('beforeend', `<p class="muted">Showing first 30 of ${doc.numPages} pages.</p>`);
      return;
    } catch (e) { console.warn(e); }
  }
  if (rec.previewHtml) { body.innerHTML = `<div class="pv-doc">${sanitize(rec.previewHtml)}</div>`; return; }
  if (rec.sheets?.length) {
    const tabs = document.createElement('div'); tabs.className = 'pv-tabs';
    const holder = document.createElement('div'); holder.className = 'pv-sheet';
    const show = (i) => { holder.innerHTML = sanitize(rec.sheets[i].html) + (rec.sheets[i].rows > 500 ? `<p class="muted">Preview limited to 500 of ${rec.sheets[i].rows} rows (the model receives all rows).</p>` : ''); [...tabs.children].forEach((b, j) => b.classList.toggle('active', i === j)); };
    rec.sheets.forEach((s, i) => { const b = document.createElement('button'); b.textContent = s.name; b.onclick = () => show(i); tabs.appendChild(b); });
    if (rec.sheets.length > 1) body.appendChild(tabs);
    body.appendChild(holder); show(0); return;
  }
  if (rec.svg) { const d = document.createElement('div'); d.className = 'pv-cad'; d.innerHTML = rec.svg; body.appendChild(d); }
  const pre = document.createElement('pre'); pre.className = 'pv-text';
  const code = document.createElement('code');
  const shown = rec.text.length > 200000 ? rec.text.slice(0, 200000) + '\n\n… (truncated in preview)' : rec.text;
  code.textContent = shown;
  if ((rec.kind === 'code' || rec.kind === 'svg') && shown.length < 150000) highlight(code, ext(rec.name));
  pre.appendChild(code); body.appendChild(pre);
}
