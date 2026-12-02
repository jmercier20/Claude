// Whiteboards: Excalidraw (vendored, works offline), organized like everything else, with "Draw with AI".
import { icon } from './icons.js';
import { $, $$, esc, toast, openMenu, modal, download, confirmModal, timeAgo } from './ui.js';
import { S, A, save, create, getRec, live } from './state.js';
import { rowHTML, bindRows, filterBarHTML, bindFilterBar, filterToQuery, matches, organizeItems, tagChip, folderPath, chooseFolder, editTags } from './org.js';

const loaded = {};
const loadScript = (src) => (loaded[src] ||= new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src)); document.head.appendChild(s); }));
async function lib() {
  window.EXCALIDRAW_ASSET_PATH = new URL('vendor/excalidraw/', location.href).href;
  window.process ||= { env: { NODE_ENV: 'production' } };
  await loadScript('vendor/excalidraw/react.production.min.js');
  await loadScript('vendor/excalidraw/react-dom.production.min.js');
  await loadScript('vendor/excalidraw/excalidraw.production.min.js');
  return window.ExcalidrawLib;
}
const isDark = () => document.documentElement.style.colorScheme === 'dark';
const sceneVersion = (els) => (els || []).reduce((n, e) => n + (e.version || 0), 0);

export async function newBoard(fields = {}) {
  const b = await create('canvases', { title: 'Untitled board', elements: [], files: {}, folderId: S.draftFolderId || null, ...fields });
  A.navigate('#/board/' + b.id);
  return b;
}

/* ---------------------------------------------------------------- list */
export function renderBoards(v) {
  const key = 'canvases';
  v.innerHTML = `<div class="page"><div class="page-inner">
    <div class="page-head"><div><h1>Whiteboards</h1><div class="muted" style="margin-top:6px">Sketch, plan and diagram with a hand-drawn whiteboard (Excalidraw). Ask the AI to draw a diagram for you, or send a board to a chat.</div></div>
      <div style="display:flex;gap:8px"><button class="btn" data-ai>${icon('sparkle', 15)}Draw with AI</button><button class="btn primary" data-new>${icon('plus', 16)}New board</button></div></div>
    ${filterBarHTML(key, 'Search boards and the text on them…')}
    <div class="board-grid"></div></div></div>`;
  const grid = $('.board-grid', v);
  const draw = () => {
    const q = filterToQuery(key);
    const rows = live('canvases').concat(q.archived === 'only' ? S.canvases.filter(n => n.archived) : []).filter(b => matches('canvases', b, q))
      .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.updatedAt - a.updatedAt);
    grid.innerHTML = rows.map(b => `<div class="board-card org-row" data-key="canvases:${b.id}">
        <label class="sel-box" title="Select"><input type="checkbox" ${S.selected.has('canvases:' + b.id) ? 'checked' : ''}></label>
        <div class="thumb fi">${b.thumb ? `<img alt="" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(b.thumb)}">` : `<span class="muted">${icon('board', 28)}</span>`}</div>
        <div class="main"><div class="title">${b.pinned ? icon('pin', 12) : ''}${esc(b.title || 'Untitled board')}</div>
          <div class="sub">${(b.elements || []).filter(e => !e.isDeleted).length} shapes · ${timeAgo(b.updatedAt)}${(b.tags || []).length ? ' ' + b.tags.map(t => tagChip(t)).join('') : ''}</div></div>
        <button class="icon-btn" data-more title="More">${icon('dots', 16)}</button></div>`).join('') || `<div class="empty" style="grid-column:1/-1">${S.canvases.length ? 'No boards match.' : 'No whiteboards yet. Create one, or let the AI draw a diagram (process, org chart, mind map, timeline…).'}</div>`;
    bindRows(grid);
  };
  bindFilterBar(v, key, draw, { types: ['canvases'] });
  $('[data-new]', v).onclick = () => newBoard();
  $('[data-ai]', v).onclick = () => aiDraw(null);
  draw();
}

/* ---------------------------------------------------------------- editor */
let cur = null; // { id, root, api, holder, timer, thumbTimer, version }
export function cleanupBoard() {
  if (!cur) return;
  flush();
  try { cur.root.unmount(); } catch {}
  cur = null;
}
function flush() {
  if (!cur?.api || !cur.dirty) return;
  clearTimeout(cur.timer);
  persist();
}
async function persist() {
  if (!cur?.api) return;
  const b = getRec('canvases', cur.id); if (!b) return;
  const els = cur.api.getSceneElements();
  const st = cur.api.getAppState();
  b.elements = JSON.parse(JSON.stringify(els));
  b.files = cur.api.getFiles() || {};
  b.background = st.viewBackgroundColor;
  b.text = boardLabels(els).join('\n'); // makes the board searchable
  cur.dirty = false;
  await save('canvases', b);
  const s = $('[data-saved]'); if (s && !cur?.dirty) s.textContent = 'Saved';
  clearTimeout(cur.thumbTimer);
  cur.thumbTimer = setTimeout(() => makeThumb(b), 1500);
}
async function makeThumb(b) {
  try {
    const X = window.ExcalidrawLib; if (!X || !(b.elements || []).length) return;
    const svg = await X.exportToSvg({ elements: b.elements.filter(e => !e.isDeleted), appState: { exportBackground: true, viewBackgroundColor: '#ffffff', exportWithDarkMode: false }, files: b.files || {}, exportPadding: 12 });
    const s = new XMLSerializer().serializeToString(svg).replace(/<style[\s\S]*?<\/style>/g, ''); // drop embedded fonts: keeps thumbnails small
    b.thumb = s.length < 120000 ? s : '';
    await save('canvases', b, { touch: false });
  } catch (e) { console.warn('thumb', e); }
}

export async function renderBoard(v) {
  const b = getRec('canvases', S.itemId);
  if (!b) return A.navigate('#/boards');
  A.ensureSpace(b);
  if (cur?.id === b.id && cur.holder?.isConnected) { drawHead(v, b); return; } // keep the live canvas when the app re-renders
  cleanupBoard();
  v.innerHTML = `<div class="board-page"><div class="board-head"></div><div class="board-holder"><div class="board-loading"><span class="spinner"></span>Loading whiteboard…</div></div></div>`;
  drawHead(v, b);
  const holder = $('.board-holder', v);
  let X;
  try { X = await lib(); } catch (e) { holder.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  if (S.view !== 'board' || S.itemId !== b.id) return;
  holder.innerHTML = '';
  const mount = document.createElement('div'); mount.className = 'board-mount'; holder.appendChild(mount);
  const root = window.ReactDOM.createRoot(mount);
  cur = { id: b.id, root, holder, api: null, version: sceneVersion(b.elements), dirty: false };
  const me = cur;
  root.render(window.React.createElement(X.Excalidraw, {
    initialData: { elements: b.elements || [], files: b.files || {}, appState: { viewBackgroundColor: b.background || '#ffffff', currentItemFontFamily: 1 }, scrollToContent: true },
    excalidrawAPI: (api) => { me.api = api; },
    theme: isDark() ? 'dark' : 'light',
    name: b.title,
    UIOptions: { canvasActions: { loadScene: true, saveToActiveFile: false, toggleTheme: true, export: { saveFileToDisk: true } } },
    onChange: (els) => {
      const ver = sceneVersion(els);
      if (ver === me.version) return;
      me.version = ver; me.dirty = true;
      clearTimeout(me.timer);
      me.timer = setTimeout(persist, 800);
      const s = $('[data-saved]'); if (s) s.textContent = 'Saving…';
    },
  }));
}
function drawHead(v, b) {
  const path = b.folderId ? folderPath(b.folderId) : [];
  const head = $('.board-head', v); if (!head) return;
  head.innerHTML = `<button class="icon-btn" data-back title="All boards">${icon('right', 16)}</button>
    <input class="board-title" value="${esc(b.title || '')}" placeholder="Untitled board">
    <button class="chip" data-folder>${icon('folder', 13)}${path.length ? esc(path.map(f => f.name).join(' / ')) : 'No folder'}</button>
    <button class="chip" data-tags>${icon('tag', 13)}${(b.tags || []).length ? b.tags.map(t => tagChip(t)).join('') : 'Tags'}</button>
    <span class="muted" data-saved style="font-size:12px;margin-left:auto">Saved</span>
    <button class="btn sm" data-ai>${icon('sparkle', 14)}<span>Draw with AI</span></button>
    <button class="btn sm" data-chat>${icon('chat', 14)}<span>Send to chat</span></button>
    <button class="icon-btn" data-menu title="More">${icon('dots')}</button>`;
  $('[data-back] .ic', head).style.transform = 'rotate(180deg)';
  $('[data-back]', head).onclick = () => A.navigate('#/boards');
  let t;
  $('.board-title', head).oninput = (e) => { clearTimeout(t); t = setTimeout(async () => { b.title = e.target.value.trim() || 'Untitled board'; await save('canvases', b); A.renderSidebar(); }, 500); };
  $('[data-folder]', head).onclick = async () => { const fid = await chooseFolder(); if (fid !== null) { b.folderId = fid || null; await save('canvases', b); drawHead(v, b); } };
  $('[data-tags]', head).onclick = async () => { await editTags('canvases', [b]); drawHead(v, b); };
  $('[data-ai]', head).onclick = () => aiDraw(b);
  $('[data-chat]', head).onclick = () => sendToChat(b);
  $('[data-menu]', head).onclick = (e) => openMenu(e.currentTarget, [
    { icon: 'image', label: 'Download PNG', onClick: () => exportBoard(b, 'png') },
    { icon: 'download', label: 'Download SVG', onClick: () => exportBoard(b, 'svg') },
    { icon: 'export', label: 'Download .excalidraw file', onClick: () => { flush(); download((b.title || 'board') + '.excalidraw', JSON.stringify({ type: 'excalidraw', version: 2, source: 'ollama-studio', elements: b.elements, appState: { viewBackgroundColor: b.background || '#ffffff' }, files: b.files || {} }), 'application/json'); } },
    { icon: 'copy', label: 'Duplicate board', onClick: async () => { flush(); const c = await create('canvases', { title: b.title + ' (copy)', elements: b.elements, files: b.files, background: b.background, tags: [...(b.tags || [])], folderId: b.folderId || null }); A.navigate('#/board/' + c.id); } },
    'sep', ...organizeItems('canvases', [b], e.currentTarget), 'sep',
    { icon: 'trash', label: 'Delete board', danger: true, onClick: () => A.deleteItems('canvases', [b]) },
  ], { align: 'right' });
}

async function boardBlob(b, type = 'png') {
  flush();
  const X = await lib();
  const elements = (cur?.id === b.id && cur.api ? cur.api.getSceneElements() : b.elements || []).filter(e => !e.isDeleted);
  if (!elements.length) throw new Error('The board is empty');
  const appState = { exportBackground: true, viewBackgroundColor: b.background || '#ffffff', exportWithDarkMode: false };
  if (type === 'svg') return new Blob([new XMLSerializer().serializeToString(await X.exportToSvg({ elements, appState, files: b.files || {}, exportPadding: 20 }))], { type: 'image/svg+xml' });
  return X.exportToBlob({ elements, appState, files: b.files || {}, mimeType: 'image/png', exportPadding: 20 });
}
async function exportBoard(b, type) {
  try { download(`${(b.title || 'board').replace(/[^\w\- ]+/g, '')}.${type}`, await boardBlob(b, type)); } catch (e) { toast(e.message, 'err'); }
}
/** Label text without Excalidraw's automatic line wrapping. */
const plain = (e) => String(e.originalText ?? e.text ?? '').replace(/\s*\n\s*/g, ' ').trim();
const boardLabels = (els) => (els || []).filter(e => e.type === 'text' && !e.isDeleted).map(plain).filter(Boolean);
/** Text the model can read even without vision: labels and connections. */
export function boardText(b) {
  const els = (b.elements || []).filter(e => !e.isDeleted);
  const byId = Object.fromEntries(els.map(e => [e.id, e]));
  const label = (id) => { const e = byId[id]; if (!e) return '?'; const t = els.find(x => x.type === 'text' && x.containerId === id); return t ? plain(t) : plain(e) || e.type; };
  const texts = els.filter(e => e.type === 'text' && !e.containerId).map(e => `- ${plain(e)}`);
  const boxes = els.filter(e => ['rectangle', 'ellipse', 'diamond'].includes(e.type)).map(e => `- [${e.type}] ${label(e.id)}`);
  const links = els.filter(e => e.type === 'arrow' && (e.startBinding || e.endBinding)).map(e => `- ${label(e.startBinding?.elementId)} → ${label(e.endBinding?.elementId)}${els.find(x => x.containerId === e.id) ? ` (${plain(els.find(x => x.containerId === e.id))})` : ''}`);
  return [boxes.length && `Shapes:\n${boxes.join('\n')}`, links.length && `Connections:\n${links.join('\n')}`, texts.length && `Free text:\n${texts.join('\n')}`].filter(Boolean).join('\n\n');
}
async function sendToChat(b) {
  let file;
  try { file = new File([await boardBlob(b, 'png')], `${(b.title || 'board').replace(/[^\w\- ]+/g, '')}.png`, { type: 'image/png' }); }
  catch (e) { return toast(e.message, 'err'); }
  const desc = boardText(b);
  S.draft = `Here is my whiteboard “${b.title}”.${desc ? `\n\n${desc}\n\n` : ' '}Please explain it and suggest improvements.`;
  S.draftFolderId = b.folderId || null;
  A.navigate('#/new');
  A.attachFiles([file]);
}

/* ---------------------------------------------------------------- AI drawing */
const COLORS = { blue: '#a5d8ff', green: '#b2f2bb', yellow: '#ffec99', red: '#ffc9c9', purple: '#d0bfff', orange: '#ffd8a8', grey: '#e9ecef', gray: '#e9ecef', teal: '#96f2d7', pink: '#fcc2d7' };
/** Arrows between laid-out shapes, attached (bound) at both ends so they follow when boxes move. */
function connect(X, shapes, edges) {
  const byId = Object.fromEntries(shapes.map(e => [e.id, e]));
  const out = [];
  const edge = (b, dx, dy) => { const t = Math.min((b.width / 2) / (Math.abs(dx) || 1e-9), (b.height / 2) / (Math.abs(dy) || 1e-9)); return [b.x + b.width / 2 + dx * t, b.y + b.height / 2 + dy * t]; };
  for (const e of edges || []) {
    const a = byId[e.from], b = byId[e.to];
    if (!a || !b || a === b) continue;
    const dx = (b.x + b.width / 2) - (a.x + a.width / 2), dy = (b.y + b.height / 2) - (a.y + a.height / 2);
    const [sx, sy] = edge(a, dx, dy), [ex, ey] = edge(b, -dx, -dy);
    const gap = 6, len = Math.hypot(ex - sx, ey - sy) || 1, ux = (ex - sx) / len, uy = (ey - sy) / len;
    const x0 = sx + ux * gap, y0 = sy + uy * gap, x1 = ex - ux * gap, y1 = ey - uy * gap;
    const [arrow, ...label] = X.convertToExcalidrawElements([{ type: 'arrow', x: x0, y: y0, width: x1 - x0, height: y1 - y0, ...(e.label ? { label: { text: e.label, fontSize: 14, fontFamily: 1 } } : {}) }], { regenerateIds: true });
    arrow.points = [[0, 0], [x1 - x0, y1 - y0]];
    arrow.width = Math.abs(x1 - x0); arrow.height = Math.abs(y1 - y0);
    arrow.startBinding = { elementId: a.id, focus: 0, gap };
    arrow.endBinding = { elementId: b.id, focus: 0, gap };
    for (const box of [a, b]) box.boundElements = [...(box.boundElements || []), { id: arrow.id, type: 'arrow' }];
    for (const t of label) { t.x = x0 + (x1 - x0) / 2 - t.width / 2; t.y = y0 + (y1 - y0) / 2 - t.height / 2; }
    out.push(arrow, ...label);
  }
  return out;
}
/** nodes/edges -> layered layout -> Excalidraw element skeletons. */
export function layoutDiagram(d, origin = { x: 0, y: 0 }, pfx = 'ai' + Math.random().toString(36).slice(2, 7) + '-') {
  const nodes = (d.nodes || []).filter(n => n && n.id != null).slice(0, 60).map(n => ({ ...n, id: String(n.id) }));
  const ids = new Set(nodes.map(n => n.id));
  const edges = (d.edges || []).filter(e => ids.has(String(e.from)) && ids.has(String(e.to))).map(e => ({ ...e, from: String(e.from), to: String(e.to) }));
  const lr = /^(lr|rl|left|horizontal)/i.test(d.direction || '') || d.type === 'timeline';
  // longest-path layering (cycles are cut by visiting order)
  const level = Object.fromEntries(nodes.map(n => [n.id, 0]));
  for (let pass = 0; pass < nodes.length; pass++) { let changed = false; for (const e of edges) { if (e.from !== e.to && level[e.to] < level[e.from] + 1 && level[e.from] + 1 < nodes.length) { level[e.to] = level[e.from] + 1; changed = true; } } if (!changed) break; }
  const layers = {};
  for (const n of nodes) (layers[level[n.id]] ||= []).push(n);
  const W = 190, H = 80, GX = 90, GY = 90;
  const out = [];
  for (const [li, list] of Object.entries(layers)) {
    list.forEach((n, i) => {
      const off = (i - (list.length - 1) / 2);
      const x = origin.x + (lr ? li * (W + GX) : off * (W + GX / 2));
      const y = origin.y + (lr ? off * (H + GY / 2) : li * (H + GY));
      const shape = ['ellipse', 'diamond', 'rectangle'].includes(n.shape) ? n.shape : 'rectangle';
      out.push({ type: shape, id: pfx + n.id, x, y, width: W, height: shape === 'diamond' ? H + 30 : H, backgroundColor: COLORS[String(n.color || '').toLowerCase()] || n.color || '#a5d8ff', fillStyle: 'solid', roundness: shape === 'rectangle' ? { type: 3 } : null, label: { text: String(n.label ?? n.id).slice(0, 80), fontSize: 18, fontFamily: 1 } });
    });
  }
  out.edges = edges.map(e => ({ from: pfx + e.from, to: pfx + e.to, label: e.label ? String(e.label).slice(0, 40) : '' }));
  if (d.title) out.unshift({ type: 'text', x: origin.x - (lr ? 0 : W / 2), y: origin.y - 70, text: String(d.title).slice(0, 80), fontSize: 28 });
  return out;
}
export async function aiDraw(b) {
  const model = A.currentModel();
  if (!model) return toast('Pick a model first.', 'err');
  modal({
    title: 'Draw with AI', wide: true,
    body: `<p class="muted" style="margin-top:0">Describe the diagram. The assistant plans the boxes and arrows, and the board lays them out neatly. You can edit everything afterwards.</p>
      <div class="field"><textarea id="ai-desc" style="min-height:120px" placeholder="e.g. Our customer onboarding process: sign-up → welcome email → kickoff call → setup → first invoice, with a 'needs help?' branch to support"></textarea></div>
      <div class="chips">${['Flowchart of my morning routine', 'Org chart: CEO, CFO, CTO, 2 teams each', 'Mind map: planning a trip to Japan', 'Timeline: Q1 to Q4 product launch'].map(s => `<button class="chip" data-ex>${esc(s)}</button>`).join('')}</div>`,
    onMount: (el) => { for (const c of $$('[data-ex]', el)) c.onclick = () => { $('#ai-desc', el).value = c.textContent; }; },
    actions: [{ label: 'Cancel' }, { label: 'Draw it', primary: true, onClick: async (el) => {
      const desc = $('#ai-desc', el).value.trim();
      if (!desc) { toast('Describe what to draw'); return false; }
      const btn = $('.modal-foot .btn.primary', el); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Drawing…';
      try {
        const r = await A.api.chatOnce({
          model, format: 'json', keep_alive: A.keepAlive(), options: { temperature: 0.3, num_ctx: 8192 }, think: A.caps(model).thinking ? false : undefined,
          messages: [{ role: 'system', content: 'You design clear diagrams. Reply ONLY with JSON: {"title":"short title","direction":"TB or LR","nodes":[{"id":"n1","label":"short text","shape":"rectangle|ellipse|diamond","color":"blue|green|yellow|red|purple|orange|grey|teal|pink"}],"edges":[{"from":"n1","to":"n2","label":"optional"}]}. Use diamond for decisions, ellipse for start/end, at most 30 nodes, labels under 6 words. For mind maps put the central idea first and link it to each branch.' },
            { role: 'user', content: desc }],
        });
        let d; try { d = JSON.parse(r.message?.content || '{}'); } catch { d = {}; }
        if (!(d.nodes || []).length) throw new Error('the model did not return a diagram — try again or another model');
        await placeDiagram(b, d, desc);
      } catch (e) { toast('Could not draw: ' + e.message, 'err'); btn.disabled = false; btn.textContent = 'Draw it'; return false; }
    } }],
  });
}
async function placeDiagram(b, d, desc) {
  const X = await lib();
  if (!b) { b = await create('canvases', { title: d.title || desc.slice(0, 60), elements: [], files: {}, folderId: S.draftFolderId || null }); }
  const existing = (cur?.id === b.id && cur.api ? cur.api.getSceneElements() : b.elements || []).filter(e => !e.isDeleted);
  const maxX = existing.length ? Math.max(...existing.map(e => e.x + (e.width || 0))) + 200 : 0;
  const sk = layoutDiagram(d, { x: maxX + 100, y: 100 });
  const shapes = X.convertToExcalidrawElements(sk, { regenerateIds: false });
  const els = [...shapes, ...connect(X, shapes, sk.edges)];
  if (cur?.id === b.id && cur.api) {
    cur.api.updateScene({ elements: [...cur.api.getSceneElements(), ...els] });
    setTimeout(() => cur?.api?.scrollToContent(els, { fitToContent: true, animate: true }), 50);
  } else {
    b.elements = [...(b.elements || []), ...els];
    b.text = boardLabels(b.elements).join('\n');
    await save('canvases', b);
    A.navigate('#/board/' + b.id);
  }
  toast(`Drew ${d.nodes.length} boxes and ${(d.edges || []).length} links`);
}

export async function deleteBoards(items) {
  if (!(await confirmModal(items.length > 1 ? `Delete ${items.length} boards?` : 'Delete board?', items.length > 1 ? 'These whiteboards will be permanently deleted.' : `“${esc(items[0].title || 'Untitled board')}” will be permanently deleted.`))) return false;
  for (const b of items) { if (cur?.id === b.id) { try { cur.root.unmount(); } catch {} cur = null; } S.canvases = S.canvases.filter(x => x !== b); await A.removeRec('canvases', b.id); }
  return true;
}
