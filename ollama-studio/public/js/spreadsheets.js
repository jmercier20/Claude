// Excel: assistant tools (create / edit / read / list), saving new versions next to the original, and the grid editor.
// The server (excel.py, openpyxl) builds the real files; the original file is never changed.
import { icon } from './icons.js';
import { $, $$, esc, toast, modal, confirmModal, download } from './ui.js';
import { S, A, save, getRec, inSpace, getProject } from './state.js';
import { getFileBlob } from './db.js';
import { ingest } from './chat.js';

const SHEET_RE = /\.(xlsx|xlsm|xls|ods|csv|tsv)$/i;
export const isSheet = (f) => !!f && SHEET_RE.test(f.name || '');

async function post(path, body) {
  const r = await fetch(`integrations/excel/${path}`, { method: 'POST', headers: { 'X-OS-Client': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ error: `The server answered ${r.status}. Restart Ollama Studio if you just updated it.` }));
  if (!r.ok || j.error) throw new Error(j.error || r.statusText);
  return j;
}
const toB64 = async (blob) => { const b = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
const fromB64 = (b64, type) => { const s = atob(b64); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return new Blob([u], { type }); };
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** .xls / .ods can't be edited by openpyxl: convert them (values + formulas) to .xlsx in the browser first. */
async function editableBytes(f) {
  const blob = await getFileBlob(f);
  if (!blob) throw new Error(`The original of “${f.name}” isn't available (it was imported from a backup), so it can't be edited.`);
  if (/\.(xls|ods)$/i.test(f.name)) {
    if (!window.XLSX) await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'vendor/xlsx.full.min.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
    const wb = window.XLSX.read(new Uint8Array(await blob.arrayBuffer()), { type: 'array', cellFormula: true });
    const out = window.XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    return { b64: await toB64(new Blob([out])), filename: f.name.replace(/\.(xls|ods)$/i, '.xlsx'), converted: true };
  }
  return { b64: await toB64(blob), filename: f.name, converted: false };
}

/** "sales.xlsx" -> "sales (edited).xlsx", then "(edited 2)"… unique within the library. */
function versionName(name, ext) {
  const base = name.replace(/\.[^.]+$/, '').replace(/ \(edited(?: \d+)?\)$/, '');
  const taken = new Set(S.files.map(f => f.name.toLowerCase()));
  for (let n = 1; n < 500; n++) {
    const cand = `${base} (edited${n > 1 ? ' ' + n : ''}).${ext}`;
    if (!taken.has(cand.toLowerCase())) return cand;
  }
  return `${base} (edited ${Date.now()}).${ext}`;
}

/** "Budget.xlsx" -> "Budget (2).xlsx" if the name is already used. */
function uniqueName(name) {
  const taken = new Set(S.files.map(f => f.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  const base = name.replace(/\.xlsx$/i, '');
  for (let n = 2; n < 500; n++) if (!taken.has(`${base} (${n}).xlsx`.toLowerCase())) return `${base} (${n}).xlsx`;
  return `${base} (${Date.now()}).xlsx`;
}
/** Save a new file into Files (same space / project / folder / chat as given) and return its record. */
async function saveToFiles(blob, name, target) {
  const file = new File([blob], name, { type: blob.type });
  const { ph, done } = await ingest(file, target);
  S.files.push(ph);
  A.render();
  const rec = await done;
  await save('files', rec);
  A.render();
  return rec;
}
function announce(rec, verb) {
  toast(`${verb} “${rec.name}”`, '', { label: 'Preview', onClick: () => A.openPreview(rec.id) });
}

export function findSheet(nameOrId) {
  const files = S.files.filter(f => isSheet(f) && inSpace(f) && !f.archived);
  const q = String(nameOrId || '').trim().toLowerCase();
  return files.find(f => f.id === nameOrId) || files.find(f => f.name.toLowerCase() === q)
    || files.filter(f => f.name.toLowerCase().includes(q)).sort((a, b) => b.createdAt - a.createdAt)[0];
}

/* ---------------------------------------------------------------- assistant tools */
export const sheetTools = {
  async list() {
    const files = S.files.filter(f => isSheet(f) && inSpace(f) && !f.archived).sort((a, b) => b.createdAt - a.createdAt).slice(0, 40);
    return files.map(f => `- ${f.name} (id ${f.id})${getProject(f.projectId) ? ` [project: ${getProject(f.projectId).name}]` : ''}`).join('\n') || 'No spreadsheets in this space yet.';
  },
  async create(args, o = {}) {
    const r = await post('create', { spec: args.spec || { sheets: args.sheets }, name: args.name || 'Spreadsheet' });
    const c = o.chat;
    const name = uniqueName(r.name);
    const rec = await saveToFiles(fromB64(r.b64, XLSX_MIME), name, { projectId: c?.projectId || null, folderId: c?.folderId || null, chatId: c?.id || null });
    announce(rec, 'Created');
    return `${r.summary}. Saved as “${rec.name}” in Files (id ${rec.id}). The user can preview it there, download it, or open it in Excel.`;
  },
  async read(args) {
    const f = findSheet(args.file);
    if (!f) return `No spreadsheet named “${args.file}” in this space. Use list_spreadsheets to see them.`;
    const src = await editableBytes(f);
    const r = await post('read', { b64: src.b64, filename: src.filename, sheet: args.sheet || null, range: args.range || null, maxRows: 300 });
    return `File: ${f.name}\n${r.text}`.slice(0, 40000);
  },
  async edit(args, o = {}) {
    const f = findSheet(args.file);
    if (!f) return `No spreadsheet named “${args.file}” in this space. Use list_spreadsheets to see them.`;
    const src = await editableBytes(f);
    const info = await post('inspect', { b64: src.b64, filename: src.filename });
    if (info.warnings?.length && !(await confirmModal('Edit this workbook anyway?', `${info.warnings.map(esc).join('<br>')}<br><br>The original <b>${esc(f.name)}</b> stays as it is; the changes go into a new copy.`, 'Make the edited copy'))) {
      return 'The user chose not to edit this workbook (it contains content that would not be kept).';
    }
    const r = await post('edit', { b64: src.b64, filename: src.filename, ops: args.operations || args.ops || [] });
    const ext = r.format === 'csv' ? 'csv' : 'xlsx';
    const rec = await saveToFiles(fromB64(r.b64, ext === 'csv' ? 'text/csv' : XLSX_MIME), versionName(f.name, ext), { projectId: f.projectId || null, folderId: f.folderId || null, chatId: f.chatId || null });
    announce(rec, 'Saved');
    return `Edited copy saved as “${rec.name}” (id ${rec.id}); the original “${f.name}” is unchanged.${src.converted ? ' (Converted to .xlsx.)' : ''}\nChanges:\n${r.summary.map(s => '- ' + s).join('\n')}`;
  },
};

const OP_HELP = 'Operations (each an object with "op"): add_sheet{name,columns,rows}, rename_sheet{sheet,new_name}, delete_sheet{sheet}, set_cells{sheet,cells:{"B2":value or "=formula"}}, set_range{sheet,start:"A1",values:[[...]]}, append_rows{sheet,rows:[[...]]}, insert_rows{sheet,at,count}, delete_rows{sheet,at,count}, insert_columns{sheet,at:"C",count}, delete_columns{sheet,at,count}, add_column{sheet,header,formula:"B{r}*0.15" ({r}=row number) or values:[...],format}, sort{sheet,column(header or letter),descending}, filter_to_sheet{sheet,column,operator(=,!=,>,<,>=,<=,contains),value,new_sheet}, find_replace{sheet,find,replace,all_sheets}, format_range{sheet,range:"A1:D1",bold,italic,fill,font_color,number_format,border,align,width}, add_totals{sheet,columns:[headers],func:SUM|AVERAGE|MIN|MAX|COUNT,label}, freeze_header{sheet}, conditional_format{sheet,range,rule:negative|>|<|=,value,color}, set_width{sheet,widths:{"A":20}}. Number formats: currency, percent, date, integer, number, text, or an Excel format code.';
export const SHEET_TOOL_DEFS = [
  { name: 'list_spreadsheets', description: 'List the Excel / CSV files in this space (names and ids).', parameters: { type: 'object', properties: {} }, run: () => sheetTools.list() },
  { name: 'read_spreadsheet', description: 'Read a spreadsheet from the Files library: cell values and formulas, optionally one sheet or a range like "A1:F40".',
    parameters: { type: 'object', properties: { file: { type: 'string', description: 'File name or id' }, sheet: { type: 'string' }, range: { type: 'string' } }, required: ['file'] }, run: (a) => sheetTools.read(a) },
  { name: 'create_spreadsheet', description: 'Create a new Excel file (.xlsx) and save it in Files. Use real Excel formulas (strings starting with "=") for anything calculated so it stays live in Excel.',
    parameters: { type: 'object', properties: {
      name: { type: 'string', description: 'File name, e.g. "Budget 2027"' },
      sheets: { type: 'array', description: 'Sheets: [{name, title?, columns:[{header,width?,format?}], rows:[[values or "=formulas"]], totals?:{columns:[headers],func:"SUM",label:"Total"}, freeze?:true, filter?:true, conditional?:[{range,rule:"negative"}], formats?:[{range,bold,fill,number_format}]}]',
        items: { type: 'object' } } }, required: ['name', 'sheets'] }, run: (a, o) => sheetTools.create(a, o) },
  { name: 'edit_spreadsheet', write: true, verb: 'edit a spreadsheet (as a new copy)', description: `Edit an existing spreadsheet from Files. The original is never changed: the result is saved as a new copy "(edited)". ${OP_HELP}`,
    parameters: { type: 'object', properties: { file: { type: 'string', description: 'File name or id' }, operations: { type: 'array', items: { type: 'object' } } }, required: ['file', 'operations'] },
    confirm: (a) => `<div class="approve-card"><b>${esc(findSheet(a.file)?.name || a.file)}</b> → new copy “… (edited).xlsx” (the original is not changed)<ol style="margin:6px 0 0;padding-left:20px">${(a.operations || []).map(op => `<li>${esc(describeOp(op))}</li>`).join('')}</ol></div>`,
    run: (a, o) => sheetTools.edit(a, o) },
];
function describeOp(op) {
  const k = op.op || op.type || '?';
  const sh = op.sheet ? ` in “${op.sheet}”` : '';
  switch (k) {
    case 'set_cells': return `Change ${Object.keys(op.cells || {}).length} cell(s)${sh}: ${Object.entries(op.cells || {}).slice(0, 4).map(([c, v]) => `${c} → ${v}`).join(', ')}`;
    case 'add_column': return `Add column “${op.header}”${op.formula ? ` = ${op.formula}` : ''}${sh}`;
    case 'append_rows': return `Add ${(op.rows || []).length} row(s)${sh}`;
    case 'sort': return `Sort by ${op.column}${op.descending ? ' (descending)' : ''}${sh}`;
    case 'filter_to_sheet': return `Copy rows where ${op.column} ${op.operator || '='} ${op.value} to “${op.new_sheet || 'new sheet'}”`;
    case 'add_totals': return `Add ${op.func || 'SUM'} totals for ${(op.columns || []).join(', ')}${sh}`;
    case 'find_replace': return `Replace “${op.find}” with “${op.replace}”`;
    default: return `${k.replace(/_/g, ' ')}${sh}${op.range ? ' ' + op.range : ''}${op.name ? ' “' + op.name + '”' : ''}`;
  }
}

/* ---------------------------------------------------------------- grid editor (Files preview → Edit) */
const colName = (i) => { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };

export async function openGrid(f) {
  let status = {};
  try { status = await (await fetch('integrations/excel/status')).json(); } catch {}
  if (!status.available) {
    return modal({ title: 'Edit spreadsheet', body: '<div class="pv-note err">The Excel add-on isn\'t installed yet. Close Ollama Studio, run <b>install.bat</b> and answer <b>Y</b> to "Excel tools", then start it again.</div>', actions: [{ label: 'OK' }] });
  }
  let src, data, info;
  try {
    src = await editableBytes(f);
    [data, info] = await Promise.all([post('read', { b64: src.b64, filename: src.filename, maxRows: 2000, maxCols: 60 }), post('inspect', { b64: src.b64, filename: src.filename })]);
  } catch (e) { return toast(e.message, 'err'); }
  const st = { sheet: 0, changes: {}, ops: [] }; // changes[sheetName][A1] = value
  const m = modal({
    title: `Edit — ${f.name}`, wide: true, cls: 'grid-modal',
    body: `<div class="grid-bar"><div class="grid-tabs"></div><span class="muted grid-info"></span></div>
      <div class="grid-tools"><button class="btn sm" data-g="row">${icon('plus', 13)}Row</button><button class="btn sm" data-g="col">${icon('plus', 13)}Column</button>
        <button class="btn sm" data-g="delrow">${icon('x', 13)}Delete row</button><button class="btn sm" data-g="delcol">${icon('x', 13)}Delete column</button>
        <span class="muted" style="font-size:12px">Type a value or a formula like <code>=SUM(B2:B10)</code>. Enter moves down, Tab moves right.</span></div>
      ${info.warnings?.length ? `<div class="pv-note err" style="margin-bottom:8px">${info.warnings.map(esc).join('<br>')}</div>` : ''}
      <div class="grid-wrap"><table class="grid"></table></div>
      <div class="muted" style="font-size:12.5px;margin-top:6px">Saving creates a new copy (“… (edited)”) next to the original. The original is not changed.${src.converted ? ' The copy is saved as .xlsx.' : ''}</div>`,
    actions: [{ label: 'Cancel' }, { label: 'Save as new version', primary: true, onClick: () => { saveGrid(); return false; } }],
  });
  const el = m.el;
  let sel = { r: 1, c: 0 };
  function sheet() { return data.sheets[st.sheet]; }
  function draw() {
    const s = sheet();
    $('.grid-tabs', el).innerHTML = data.sheets.map((x, i) => `<button class="${i === st.sheet ? 'active' : ''}" data-tab="${i}">${esc(x.name)}${st.changes[x.name] && Object.keys(st.changes[x.name]).length ? ' •' : ''}</button>`).join('');
    for (const b of $$('[data-tab]', el)) b.onclick = () => { st.sheet = +b.dataset.tab; draw(); };
    const nCols = Math.max(s.rows.reduce((n, r) => Math.max(n, r.length), 0), 6);
    const nRows = Math.max(s.rows.length + 3, 12);
    $('.grid-info', el).textContent = s.total_rows > s.rows.length ? `Showing the first ${s.rows.length} of ${s.total_rows} rows` : `${s.total_rows} rows`;
    let html = '<thead><tr><th></th>' + Array.from({ length: nCols }, (_, c) => `<th>${colName(c)}</th>`).join('') + '</tr></thead><tbody>';
    for (let r = 0; r < nRows; r++) {
      html += `<tr><th>${r + 1}</th>`;
      for (let c = 0; c < nCols; c++) {
        const coord = colName(c) + (r + 1);
        const changed = st.changes[s.name]?.[coord];
        const cell = s.rows[r]?.[c];
        const shown = changed !== undefined ? changed : cell ? (cell.v ?? '') : '';
        html += `<td data-c="${coord}" data-f="${esc(cell?.f || '')}" class="${changed !== undefined ? 'chg' : ''} ${cell?.f ? 'fx' : ''}" contenteditable="true" spellcheck="false">${esc(shown)}</td>`;
      }
      html += '</tr>';
    }
    $('.grid', el).innerHTML = html + '</tbody>';
    for (const td of $$('td', el)) {
      td.onfocus = () => { const [, L, n] = td.dataset.c.match(/([A-Z]+)(\d+)/); sel = { r: +n, c: L }; if (td.dataset.f && !td.classList.contains('chg')) td.textContent = td.dataset.f; };
      td.onblur = () => {
        const s2 = sheet(); const coord = td.dataset.c;
        const orig = s2.rows[+coord.match(/\d+/)[0] - 1]?.[colIndex(coord.match(/[A-Z]+/)[0])];
        const before = orig ? (orig.f || (orig.v ?? '')) : '';
        const now = td.textContent;
        if (String(now) !== String(before)) { (st.changes[s2.name] ||= {})[coord] = now; td.classList.add('chg'); }
        else if (td.dataset.f) td.textContent = orig?.v ?? '';
      };
      td.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === 'Tab') {
          e.preventDefault();
          const [, L, n] = td.dataset.c.match(/([A-Z]+)(\d+)/);
          const next = e.key === 'Enter' ? L + (+n + 1) : colName(colIndex(L) + 1) + n;
          $(`td[data-c="${next}"]`, el)?.focus();
        }
        if (e.key === 'Escape') { e.stopPropagation(); td.blur(); }
      };
    }
  }
  const colIndex = (L) => [...L].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  $('[data-g=row]', el).onclick = () => { sheet().rows.push([]); draw(); };
  $('[data-g=col]', el).onclick = () => { for (const r of sheet().rows) r.push({ v: null }); if (!sheet().rows.length) sheet().rows.push([{ v: null }]); draw(); };
  $('[data-g=delrow]', el).onclick = async () => {
    if (!(await confirmModal(`Delete row ${sel.r}?`, 'The row is removed in the new copy.', 'Delete row'))) return;
    st.ops.push({ op: 'delete_rows', sheet: sheet().name, at: sel.r, count: 1 }); await saveGrid();
  };
  $('[data-g=delcol]', el).onclick = async () => {
    const L = typeof sel.c === 'string' ? sel.c : colName(sel.c);
    if (!(await confirmModal(`Delete column ${L}?`, 'The column is removed in the new copy.', 'Delete column'))) return;
    st.ops.push({ op: 'delete_columns', sheet: sheet().name, at: L, count: 1 }); await saveGrid();
  };
  async function saveGrid() {
    document.activeElement?.blur?.();
    const ops = Object.entries(st.changes).filter(([, c]) => Object.keys(c).length).map(([sheetName, cells]) => ({ op: 'set_cells', sheet: sheetName, cells: Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, toValue(v)])) })).concat(st.ops);
    if (!ops.length) return toast('Nothing changed yet.');
    const btn = $('.modal-foot .btn.primary', el); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Saving…';
    try {
      const r = await post('edit', { b64: src.b64, filename: src.filename, ops });
      const ext = r.format === 'csv' ? 'csv' : 'xlsx';
      const rec = await saveToFiles(fromB64(r.b64, ext === 'csv' ? 'text/csv' : XLSX_MIME), versionName(f.name, ext), { projectId: f.projectId || null, folderId: f.folderId || null, chatId: f.chatId || null });
      m.close();
      announce(rec, 'Saved');
      A.openPreview(rec.id);
    } catch (e) { toast(e.message, 'err'); btn.disabled = false; btn.textContent = 'Save as new version'; }
  }
  draw();
  setTimeout(() => $('td[data-c="A1"]', el)?.focus(), 50);
}
/** Grid text -> number when it looks like one (formulas and text stay as typed). */
function toValue(v) {
  const s = String(v).trim();
  if (s.startsWith('=') || s === '') return s;
  if (/^-?\d+(\.\d+)?$/.test(s.replace(/,/g, ''))) return Number(s.replace(/,/g, ''));
  return s;
}

/* ---------------------------------------------------------------- Spreadsheet assistant */
export const ASSISTANT = {
  id: 'as-sheets', name: 'Spreadsheet assistant', avatar: '📊', color: '#e3f0e6', spaceId: 'all', model: '', knowledge: [], connectors: ['excel', 'utilities'],
  description: 'Creates and edits Excel files: budgets, trackers, lists, reports',
  instructions: 'You build and edit Excel spreadsheets for the user with the spreadsheet tools. Plan the layout first (sheets, columns, formats). Always use real Excel formulas (=SUM, =B2*C2 …) for anything calculated, so the file stays live in Excel. Use clear headers, sensible number formats (currency, percent, date), a totals row where useful, and freeze the header. To change an existing file, read it first, then call edit_spreadsheet with precise operations. Never invent data the user did not give you: leave cells empty or ask. After saving, tell the user the file name and what you did, in a few lines.',
};
export async function ensureAssistant(db) {
  if (getRec('assistants', ASSISTANT.id) || S.metaSeen?.sheetsSeed) return;
  await save('assistants', { ...ASSISTANT, tags: [] });
  await db.put('meta', { id: 'sheetsSeed', at: Date.now() });
}
