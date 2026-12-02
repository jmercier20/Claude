// Organization: spaces, folders (nested), tags, colors, pins, favorites, archive, bulk actions, smart folders, filtering.
import { icon } from './icons.js';
import { uid } from './db.js';
import { $, $$, esc, toast, timeAgo, openMenu, modal, promptModal, confirmModal, formModal, slug } from './ui.js';
import { S, A, save, remove, spaces, getSpace, setSpace, spaceOf, inSpace, getRec } from './state.js';

/* ================================================================ item types */
const firstUser = (c) => c.messages?.find(m => m.role === 'user')?.content || '';
export const TYPES = {
  chats: { label: 'Chat', plural: 'Chats', icon: 'chat', title: x => x.title, text: x => (x.messages || []).map(m => m.content).join('\n'), sub: x => `${x.messages?.length || 0} messages`, open: x => A.navigate('#/chat/' + x.id) },
  projects: { label: 'Project', plural: 'Projects', icon: 'folder', title: x => x.name, text: x => `${x.description || ''}\n${x.instructions || ''}`, sub: x => x.description || '', open: x => A.navigate('#/project/' + x.id) },
  notes: { label: 'Note', plural: 'Notes', icon: 'note', title: x => x.title || 'Untitled note', text: x => x.body || '', sub: x => (x.body || '').replace(/[#*_>`-]/g, '').slice(0, 90), open: x => A.navigate('#/note/' + x.id) },
  tasks: { label: 'Task', plural: 'Tasks', icon: 'task', title: x => x.title, text: x => x.notes || '', sub: x => [x.done ? 'done' : '', x.due ? 'due ' + x.due : '', x.priority && x.priority !== 'none' ? x.priority + ' priority' : ''].filter(Boolean).join(' · '), open: x => A.openTask(x) },
  meetings: { label: 'Meeting', plural: 'Meetings', icon: 'meeting', title: x => x.title, text: x => [x.summary, (x.participants || []).map(p => p.name + ' ' + p.email).join(' '), (x.actionItems || []).map(a => a.text).join('\n'), (x.transcript || []).map(b => b.text).join(' ')].join('\n'), sub: x => [x.start ? new Date(x.start).toLocaleDateString() : '', x.durationMin ? x.durationMin + ' min' : '', (x.participants || []).length ? x.participants.length + ' people' : '', x.source === 'readai' ? 'read.ai' : ''].filter(Boolean).join(' · '), open: x => A.navigate('#/meeting/' + x.id) },
  canvases: { label: 'Whiteboard', plural: 'Whiteboards', icon: 'board', title: x => x.title || 'Untitled board', text: x => x.text || '', sub: x => `${(x.elements || []).filter(e => !e.isDeleted).length} shapes`, open: x => A.navigate('#/board/' + x.id) },
  files: { label: 'File', plural: 'Files', icon: 'file', title: x => x.name, text: x => x.text || '', sub: x => (x.kind || '').toUpperCase(), open: x => A.openPreview(x.id) },
};
export const ORGANIZABLE = Object.keys(TYPES);
export const keyOf = (store, x) => `${store}:${x.id}`;
export const isFav = (x) => !!(x.favorite ?? x.starred);
export const titleOf = (store, x) => TYPES[store]?.title(x) || x.title || x.name || '';
export { firstUser };

export const COLORS = ['#c0504d', '#d9822b', '#c9a227', '#5b8a72', '#3b8e8e', '#3b6a9c', '#6d5ba8', '#a8578a', '#7a7a7a'];
export function tagColor(name) {
  const t = S.tags.find(x => x.id === slug(name));
  if (t?.color) return t.color;
  let h = 0; for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length];
}
export const tagChip = (t, extra = '') => `<span class="tagchip" style="--tc:${esc(tagColor(t))}" ${extra}>#${esc(t)}</span>`;
export const allTags = (scopeAll = false) => {
  const set = new Map();
  for (const store of ORGANIZABLE) for (const x of S[store]) if (scopeAll || inSpace(x)) for (const t of x.tags || []) set.set(t, (set.get(t) || 0) + 1);
  for (const t of S.tags) if (!set.has(t.id)) set.set(t.id, 0);
  return [...set.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t);
};

/* ================================================================ folders */
export const folders = (sid = S.spaceId) => S.folders.filter(f => spaceOf(f) === sid);
export const childFolders = (parentId, sid) => folders(sid).filter(f => (f.parentId || null) === (parentId || null)).sort((a, b) => a.name.localeCompare(b.name));
export function folderPath(id) {
  const out = []; let f = getRec('folders', id); let guard = 0;
  while (f && guard++ < 30) { out.unshift(f); f = getRec('folders', f.parentId); }
  return out;
}
export function descendants(id) {
  const out = new Set([id]); let added = true;
  while (added) { added = false; for (const f of S.folders) if (f.parentId && out.has(f.parentId) && !out.has(f.id)) { out.add(f.id); added = true; } }
  return out;
}
export async function createFolder(parentId = null, name) {
  name ??= await promptModal(parentId ? 'New subfolder' : 'New folder', 'Folder name', '', { placeholder: 'e.g. Clients, Taxes 2026, Trips…', ok: 'Create' });
  if (!name?.trim()) return null;
  const f = await save('folders', { id: uid(), name: name.trim(), parentId: parentId || null, spaceId: S.spaceId, color: '' });
  A.render();
  return f;
}
export function folderMenu(anchor, f) {
  openMenu(anchor, [
    { icon: 'folderplus', label: 'New subfolder', onClick: () => createFolder(f.id) },
    { icon: 'edit', label: 'Rename', onClick: async () => { const n = await promptModal('Rename folder', 'Name', f.name); if (n?.trim()) { f.name = n.trim(); await save('folders', f); A.render(); } } },
    { icon: 'palette', label: 'Color…', onClick: () => colorMenu(anchor, async (c) => { f.color = c; await save('folders', f); A.render(); }) },
    { icon: 'move', label: 'Move into…', onClick: async () => {
      const target = await chooseFolder('Move folder into', { exclude: descendants(f.id), allowRoot: true });
      if (target === null) return; f.parentId = target || null; await save('folders', f); A.render();
    } },
    'sep',
    { icon: 'trash', label: 'Delete folder', danger: true, onClick: async () => {
      const ids = descendants(f.id);
      const n = ORGANIZABLE.reduce((k, s) => k + S[s].filter(x => ids.has(x.folderId)).length, 0);
      if (!(await confirmModal('Delete folder?', `“${esc(f.name)}”${ids.size > 1 ? ` and its ${ids.size - 1} subfolder(s)` : ''} will be deleted. ${n ? `The ${n} item(s) inside are <b>not</b> deleted: they move to “${esc(getRec('folders', f.parentId)?.name || 'Unfiled')}”.` : ''}`))) return;
      for (const s of ORGANIZABLE) for (const x of S[s].filter(x => ids.has(x.folderId))) { x.folderId = f.parentId || null; await save(s, x, { touch: false }); }
      for (const id of ids) await remove('folders', id);
      if (S.view === 'folder' && ids.has(S.itemId)) A.navigate('#/new'); else A.render();
    } },
  ]);
}
/** Folder picker dialog. Resolves folderId, '' for "no folder", or null when cancelled. */
export function chooseFolder(title = 'Move to folder', { exclude = new Set(), allowRoot = true, sid = S.spaceId } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const tree = (parentId, depth) => childFolders(parentId, sid).filter(f => !exclude.has(f.id)).map(f =>
      `<button class="pick-row" data-fid="${f.id}" style="padding-left:${10 + depth * 18}px">${icon('folder', 16)}<span style="color:${esc(f.color || 'inherit')}">${esc(f.name)}</span></button>${tree(f.id, depth + 1)}`).join('');
    const m = modal({
      title,
      body: `<div class="pick-list">${allowRoot ? `<button class="pick-row" data-fid="">${icon('inbox', 16)}<span>No folder (unfiled)</span></button>` : ''}${tree(null, 0) || '<div class="muted" style="padding:8px">No folders yet.</div>'}</div>
        <button class="btn sm" data-newf style="margin-top:10px">${icon('folderplus', 14)}New folder</button>`,
      onMount: (el, close) => {
        for (const b of $$('[data-fid]', el)) b.onclick = () => { done = true; resolve(b.dataset.fid); close(); };
        $('[data-newf]', el).onclick = async () => { const f = await createFolder(null); if (f) { done = true; resolve(f.id); close(); } };
      },
    });
    m.onClose = () => { if (!done) resolve(null); };
  });
}

/* ================================================================ field updates (single or bulk) */
async function patchAll(store, items, fn) {
  for (const x of items) { fn(x); await save(store, x); }
  A.render();
}
export function colorMenu(anchor, cb) {
  openMenu(anchor, [{ header: 'Color' }, { label: 'None', onClick: () => cb('') }, ...COLORS.map(c => ({ dot: c, label: c, html: `<span style="color:${c}">●</span> ${c}`, onClick: () => cb(c) }))]);
}
export async function editTags(store, items) {
  const current = new Set(items.flatMap(x => x.tags || []));
  const add = new Set(), del = new Set();
  const suggestions = allTags().filter(t => !current.has(t)).slice(0, 30);
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title: items.length > 1 ? `Tags for ${items.length} items` : 'Tags',
      body: `<div class="field"><label>Current tags ${items.length > 1 ? '(click to remove from all)' : '(click to remove)'}</label><div class="tag-edit" data-cur></div></div>
        <div class="field"><label>Add a tag</label><input type="text" data-in placeholder="e.g. client-x, urgent, taxes — press Enter"></div>
        <div class="field"><label>Suggestions</label><div class="tag-edit">${suggestions.map(t => tagChip(t, `data-sug="${esc(t)}"`)).join('') || '<span class="muted">None yet</span>'}</div></div>`,
      actions: [{ label: 'Cancel' }, { label: 'Save tags', primary: true, onClick: async () => {
        done = true;
        await patchAll(store, items, x => { const s = new Set(x.tags || []); for (const t of del) s.delete(t); for (const t of add) s.add(t); x.tags = [...s]; });
        for (const t of add) if (!S.tags.find(x => x.id === t)) await save('tags', { id: t, name: t, color: '' });
        resolve(true);
      } }],
      onMount: (el) => {
        const draw = () => {
          const cur = [...new Set([...current, ...add])].filter(t => !del.has(t));
          $('[data-cur]', el).innerHTML = cur.map(t => tagChip(t, `data-rm="${esc(t)}"`)).join('') || '<span class="muted">No tags</span>';
          for (const c of $$('[data-rm]', el)) c.onclick = () => { add.delete(c.dataset.rm); del.add(c.dataset.rm); draw(); };
        };
        const addTag = (t) => { t = slug(t); if (!t) return; del.delete(t); add.add(t); draw(); };
        $('[data-in]', el).onkeydown = (e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); for (const t of e.target.value.split(',')) addTag(t); e.target.value = ''; } };
        for (const c of $$('[data-sug]', el)) c.onclick = () => { addTag(c.dataset.sug); c.remove(); };
        draw();
      },
    });
    m.onClose = () => { if (!done) resolve(false); };
  });
}
/** Move items (and what belongs to them) to another space. */
export async function moveToSpace(store, items, targetId) {
  const target = getSpace(targetId);
  const move = async (s, x) => { x.spaceId = target.id; x.folderId = null; await save(s, x); };
  for (const x of items) {
    await move(store, x);
    if (store === 'chats') for (const f of S.files.filter(f => f.chatId === x.id)) await move('files', f);
    if (store === 'projects') {
      for (const c of S.chats.filter(c => c.projectId === x.id)) { await move('chats', c); for (const f of S.files.filter(f => f.chatId === c.id)) await move('files', f); }
      for (const f of S.files.filter(f => f.projectId === x.id && !f.chatId)) await move('files', f);
      for (const n of S.notes.filter(n => n.projectId === x.id)) await move('notes', n);
      for (const t of S.tasks.filter(t => t.projectId === x.id)) await move('tasks', t);
    }
  }
  toast(`Moved ${items.length} item${items.length > 1 ? 's' : ''} to ${target.name}`);
  A.render();
}
export function spaceMenu(anchor, cb, { exclude } = {}) {
  openMenu(anchor, [{ header: 'Move to space' }, ...spaces().filter(s => s.id !== exclude).map(s => ({ dot: s.color, label: s.name, onClick: () => cb(s.id) }))]);
}

/** The "organize" actions shared by every item menu and the bulk bar. */
export function organizeItems(store, items, anchor) {
  const one = items.length === 1 ? items[0] : null;
  const allPinned = items.every(x => x.pinned), allFav = items.every(isFav), allArch = items.every(x => x.archived);
  return [
    { icon: 'pin', label: allPinned ? 'Unpin' : 'Pin to top', onClick: () => patchAll(store, items, x => { x.pinned = !allPinned; }) },
    { icon: allFav ? 'starfill' : 'star', label: allFav ? 'Remove from favorites' : 'Add to favorites', onClick: () => patchAll(store, items, x => { x.favorite = !allFav; if ('starred' in x) x.starred = !allFav; }) },
    { icon: 'folder', label: 'Move to folder…', onClick: async () => { const fid = await chooseFolder(); if (fid !== null) { await patchAll(store, items, x => { x.folderId = fid || null; }); toast(fid ? `Filed in ${getRec('folders', fid)?.name}` : 'Removed from folder'); } } },
    { icon: 'tag', label: 'Tags…', onClick: () => editTags(store, items) },
    { icon: 'palette', label: 'Color…', onClick: () => colorMenu(anchor, (c) => patchAll(store, items, x => { x.color = c; })) },
    { icon: 'move', label: 'Move to space…', onClick: () => spaceMenu(anchor, (sid) => moveToSpace(store, items, sid), { exclude: one ? spaceOf(one) : null }) },
    { icon: 'archive', label: allArch ? 'Unarchive' : 'Archive', onClick: () => patchAll(store, items, x => { x.archived = !allArch; if (!allArch) x.pinned = false; }) },
  ];
}

/* ================================================================ filtering & queries */
/**
 * q = { text, tags:[], folderId, deep, days, fav, pinned, archived:'hide'|'only'|'any', space:'current'|'all'|id, types:[] }
 * Text syntax: words, #tag, in:business|all, type:note, days:30, is:fav|pinned|archived|done|open, folder:name
 */
export function parseQuery(str) {
  const q = { text: '', tags: [], types: [], archived: 'hide', space: 'current' };
  const words = [];
  for (const w of String(str || '').split(/\s+/).filter(Boolean)) {
    let m;
    if ((m = w.match(/^#(.+)/))) q.tags.push(slug(m[1]));
    else if ((m = w.match(/^in:(.+)/i))) { const v = m[1].toLowerCase(); q.space = v === 'all' ? 'all' : (spaces().find(s => s.id === v || s.name.toLowerCase() === v)?.id || 'current'); }
    else if ((m = w.match(/^type:(.+)/i))) { const t = m[1].toLowerCase().replace(/s?$/, 's'); if (TYPES[t]) q.types.push(t); }
    else if ((m = w.match(/^(?:days|last):(\d+)d?$/i))) q.days = +m[1];
    else if ((m = w.match(/^is:(fav|favorite|pinned|archived|done|open)$/i))) { const v = m[1].toLowerCase(); if (v.startsWith('fav')) q.fav = true; else if (v === 'pinned') q.pinned = true; else if (v === 'archived') q.archived = 'only'; else q.status = v; }
    else if ((m = w.match(/^folder:(.+)/i))) { const f = S.folders.find(f => f.name.toLowerCase() === m[1].toLowerCase().replace(/_/g, ' ')); if (f) { q.folderId = f.id; q.deep = true; } }
    else words.push(w);
  }
  q.text = words.join(' ');
  return q;
}
export function queryToString(q) {
  const parts = [];
  if (q.text) parts.push(q.text);
  for (const t of q.tags || []) parts.push('#' + t);
  if (q.space && q.space !== 'current') parts.push('in:' + q.space);
  for (const t of q.types || []) parts.push('type:' + t.replace(/s$/, ''));
  if (q.days) parts.push(`days:${q.days}`);
  if (q.fav) parts.push('is:fav');
  if (q.pinned) parts.push('is:pinned');
  if (q.archived === 'only') parts.push('is:archived');
  if (q.status) parts.push('is:' + q.status);
  if (q.folderId) { const f = getRec('folders', q.folderId); if (f) parts.push('folder:' + f.name.replace(/\s+/g, '_')); }
  return parts.join(' ');
}
export function describeQuery(q) {
  const bits = [];
  bits.push(q.space === 'all' ? 'All spaces' : q.space && q.space !== 'current' ? getSpace(q.space).name : 'This space');
  if (q.types?.length) bits.push(q.types.map(t => TYPES[t].plural.toLowerCase()).join(', '));
  if (q.tags?.length) bits.push('tagged ' + q.tags.map(t => '#' + t).join(' '));
  if (q.folderId) bits.push('in ' + (getRec('folders', q.folderId)?.name || 'folder'));
  if (q.text) bits.push(`“${q.text}”`);
  if (q.days) bits.push(`last ${q.days} days`);
  if (q.fav) bits.push('favorites');
  if (q.pinned) bits.push('pinned');
  if (q.archived === 'only') bits.push('archived');
  if (q.status) bits.push(q.status);
  return bits.join(', ');
}
export function matches(store, x, q) {
  const sp = q.space === 'all' ? null : q.space && q.space !== 'current' ? q.space : S.spaceId;
  if (sp && !inSpace(x, sp)) return false;
  if (q.types?.length && !q.types.includes(store)) return false;
  if (q.archived === 'only' ? !x.archived : q.archived !== 'any' && x.archived) return false;
  if (q.fav && !isFav(x)) return false;
  if (q.pinned && !x.pinned) return false;
  if (q.status === 'done' && !(store === 'tasks' && x.done)) return false;
  if (q.status === 'open' && !(store === 'tasks' && !x.done)) return false;
  if (q.tags?.length && !q.tags.every(t => (x.tags || []).includes(t))) return false;
  if (q.folderId) { const ok = q.deep ? descendants(q.folderId) : new Set([q.folderId]); if (!ok.has(x.folderId)) return false; }
  if (q.days && (x.updatedAt || x.createdAt || 0) < Date.now() - q.days * 864e5) return false;
  if (q.text) {
    const hay = (titleOf(store, x) + '\n' + TYPES[store].text(x) + '\n' + (x.tags || []).join(' ')).toLowerCase();
    if (!q.text.toLowerCase().split(/\s+/).every(w => hay.includes(w))) return false;
  }
  return true;
}
export function runQuery(q, stores = ORGANIZABLE) {
  const out = [];
  for (const s of stores) for (const x of S[s]) if (matches(s, x, q)) out.push({ store: s, x });
  return out.sort((a, b) => (b.x.pinned ? 1 : 0) - (a.x.pinned ? 1 : 0) || (b.x.updatedAt || b.x.createdAt || 0) - (a.x.updatedAt || a.x.createdAt || 0));
}

/* ================================================================ list rows + bulk selection */
export function rowHTML(store, x, { showType = false, showSpace = false } = {}) {
  const T = TYPES[store];
  const key = keyOf(store, x);
  const path = x.folderId ? folderPath(x.folderId).map(f => f.name).join(' / ') : '';
  const sp = showSpace || spaceOf(x) !== S.spaceId ? getSpace(spaceOf(x)) : null;
  const sub = [showType ? esc(T.label) : '', esc(String(T.sub(x) || '').slice(0, 120)), path ? `${icon('folder', 12)}${esc(path)}` : '', esc(timeAgo(x.updatedAt || x.createdAt))].filter(Boolean);
  return `<div class="list-row org-row ${S.selected.has(key) ? 'selected' : ''} ${x.archived ? 'archived' : ''}" data-key="${key}" ${x.color ? `style="--ic:${esc(x.color)}"` : ''}>
    <label class="sel-box" title="Select"><input type="checkbox" ${S.selected.has(key) ? 'checked' : ''}></label>
    <div class="fi ${x.color ? 'colored' : ''}">${store === 'tasks' ? icon(x.done ? 'task' : 'circle', 18) : icon(T.icon, 18)}</div>
    <div class="main"><div class="title">${x.pinned ? `<span class="pin-ic" title="Pinned">${icon('pin', 13)}</span>` : ''}${esc(T.title(x))}${isFav(x) ? `<span class="fav-ic">${icon('starfill', 13)}</span>` : ''}${sp ? `<span class="space-chip" style="--sc:${esc(sp.color)}">${esc(sp.name)}</span>` : ''}${x.archived ? '<span class="badge">archived</span>' : ''}</div>
      <div class="sub">${sub.join(' · ')}${(x.tags || []).length ? ' ' + x.tags.map(t => tagChip(t)).join('') : ''}</div></div>
    <button class="icon-btn" data-more title="More">${icon('dots', 16)}</button></div>`;
}
/** Wire up rows rendered with rowHTML inside `root`. menuFor(store, x, anchor) returns extra menu items. */
export function bindRows(root, { menuFor, onSelect } = {}) {
  for (const r of $$('.org-row', root)) {
    const [store, id] = r.dataset.key.split(/:(.+)/);
    const x = getRec(store, id); if (!x) continue;
    r.onclick = (e) => {
      if (e.target.closest('.sel-box, [data-more]')) return;
      if (store === 'tasks' && e.target.closest('.fi') && !S.selected.size) return A.toggleTask(x);
      if (S.selected.size || e.shiftKey || e.ctrlKey || e.metaKey) { toggleSel(r, store, x); return; }
      TYPES[store].open(x);
    };
    $('.sel-box input', r).onchange = () => toggleSel(r, store, x);
    $('[data-more]', r).onclick = (e) => { e.stopPropagation(); itemMenu(e.currentTarget, store, x, menuFor); };
  }
  function toggleSel(r, store, x) {
    const k = keyOf(store, x);
    if (S.selected.has(k)) S.selected.delete(k); else S.selected.add(k);
    r.classList.toggle('selected', S.selected.has(k)); $('.sel-box input', r).checked = S.selected.has(k);
    renderBulkBar(); onSelect?.();
  }
}
export function itemMenu(anchor, store, x, menuFor) {
  const extra = menuFor?.(store, x, anchor) || A.itemMenuExtra?.(store, x, anchor) || [];
  openMenu(anchor, [
    { icon: 'eye', label: 'Open', onClick: () => TYPES[store].open(x) },
    ...extra, 'sep', ...organizeItems(store, [x], anchor), 'sep',
    { icon: 'trash', label: 'Delete', danger: true, onClick: () => A.deleteItems(store, [x]) },
  ], { align: 'right' });
}
export function selectedItems() {
  const by = {};
  for (const k of S.selected) { const [store, id] = k.split(/:(.+)/); const x = getRec(store, id); if (x) (by[store] ||= []).push(x); }
  return by;
}
export function renderBulkBar() {
  let bar = $('#bulkbar');
  if (!S.selected.size) { bar?.remove(); return; }
  if (!bar) { bar = document.createElement('div'); bar.id = 'bulkbar'; $('#main').appendChild(bar); }
  const by = selectedItems();
  const n = Object.values(by).reduce((k, l) => k + l.length, 0);
  bar.innerHTML = `<b>${n} selected</b>
    <button class="btn sm" data-b="folder">${icon('folder', 14)}<span>Folder</span></button>
    <button class="btn sm" data-b="tags">${icon('tag', 14)}<span>Tags</span></button>
    <button class="btn sm" data-b="more">${icon('dots', 14)}<span>More</span></button>
    <button class="btn sm danger" data-b="delete">${icon('trash', 14)}</button>
    <button class="icon-btn" data-b="clear" title="Clear selection">${icon('x', 16)}</button>`;
  const each = async (fn) => { for (const [store, items] of Object.entries(by)) await fn(store, items); };
  $('[data-b=folder]', bar).onclick = async () => { const fid = await chooseFolder(`Move ${n} items to folder`); if (fid === null) return; await each((s, items) => patchAll(s, items, x => { x.folderId = fid || null; })); toast('Moved'); };
  $('[data-b=tags]', bar).onclick = async () => { for (const [s, items] of Object.entries(by)) await editTags(s, items); };
  $('[data-b=more]', bar).onclick = (e) => {
    const anchor = e.currentTarget;
    const first = Object.entries(by);
    openMenu(anchor, [
      ...organizeItems(first[0][0], first[0][1], anchor).filter(it => !/folder|Tags/.test(it.label)).map(it => ({ ...it, onClick: first.length === 1 ? it.onClick : () => toast('Select items of one kind for this action') })),
      'sep', { icon: 'select', label: 'Select all on this page', onClick: () => { for (const r of $$('.org-row')) S.selected.add(r.dataset.key); A.render(); } },
    ], { above: true });
  };
  $('[data-b=delete]', bar).onclick = async () => { for (const [s, items] of Object.entries(by)) await A.deleteItems(s, items, { quiet: false }); S.selected.clear(); renderBulkBar(); A.render(); };
  $('[data-b=clear]', bar).onclick = () => { S.selected.clear(); renderBulkBar(); A.render(); };
}

/* ================================================================ filter bar for list pages */
// filters are remembered per page *and per space*, so a Personal filter never hides Business items
export function filterState(key) { return (S.filters[`${key}@${S.spaceId}`] ||= { text: '', tag: '', folderId: '', fav: false, archived: false }); }
export function filterBarHTML(key, placeholder = 'Search…') {
  const f = filterState(key);
  const folder = getRec('folders', f.folderId);
  return `<div class="filterbar"><label class="searchbox">${icon('search', 16)}<input type="text" data-fb="text" placeholder="${esc(placeholder)}" value="${esc(f.text)}"></label>
    <div class="filters">
      <button class="chip ${f.tag ? 'active' : ''}" data-fb="tag">${icon('tag', 13)}${f.tag ? '#' + esc(f.tag) : 'Tag'}</button>
      <button class="chip ${f.folderId ? 'active' : ''}" data-fb="folder">${icon('folder', 13)}${folder ? esc(folder.name) : 'Folder'}</button>
      <button class="chip ${f.fav ? 'active' : ''}" data-fb="fav">${icon('star', 13)}Favorites</button>
      <button class="chip ${f.archived ? 'active' : ''}" data-fb="archived">${icon('archive', 13)}Archived</button>
      ${f.text || f.tag || f.folderId || f.fav ? `<button class="chip" data-fb="save" title="Save this search as a smart folder">${icon('smart', 13)}Save as smart folder</button>` : ''}
    </div></div>`;
}
export function filterToQuery(key, extra = {}) {
  const f = filterState(key);
  return { text: f.text, tags: f.tag ? [f.tag] : [], folderId: f.folderId || null, deep: true, fav: f.fav, archived: f.archived ? 'only' : 'hide', space: 'current', ...extra };
}
export function bindFilterBar(root, key, redraw, { types } = {}) {
  const f = filterState(key);
  const rerender = () => A.render();
  const inp = $('[data-fb=text]', root);
  inp.oninput = () => { f.text = inp.value; redraw(); };
  $('[data-fb=tag]', root).onclick = (e) => openMenu(e.currentTarget, [{ label: 'Any tag', sel: !f.tag, onClick: () => { f.tag = ''; rerender(); } }, ...allTags().map(t => ({ dot: tagColor(t), label: '#' + t, sel: f.tag === t, onClick: () => { f.tag = t; rerender(); } }))]);
  $('[data-fb=folder]', root).onclick = async () => { const fid = await chooseFolder('Show items in folder', { allowRoot: true }); if (fid !== null) { f.folderId = fid; rerender(); } };
  $('[data-fb=fav]', root).onclick = () => { f.fav = !f.fav; rerender(); };
  $('[data-fb=archived]', root).onclick = () => { f.archived = !f.archived; rerender(); };
  const sv = $('[data-fb=save]', root);
  if (sv) sv.onclick = () => editSmartFolder(null, filterToQuery(key, types ? { types } : {}));
}

/* ================================================================ smart folders */
export const BUILTIN_SMART = [
  { id: 'fav', name: 'Favorites', icon: 'star', query: { fav: true, archived: 'hide', space: 'current' } },
  { id: 'archive', name: 'Archive', icon: 'archive', query: { archived: 'only', space: 'current' } },
];
export const smartFolders = () => S.smartfolders.filter(s => s.spaceId === 'all' || inSpace(s)).sort((a, b) => a.name.localeCompare(b.name));
export const getSmart = (id) => BUILTIN_SMART.find(s => s.id === id) || getRec('smartfolders', id);
export async function editSmartFolder(sf, preset = {}) {
  const q = { archived: 'hide', space: 'current', ...(sf?.query || preset) };
  const typeOpts = ORGANIZABLE.map(t => `<label class="check" style="display:inline-flex;margin-right:12px"><input type="checkbox" name="type_${t}" ${q.types?.includes(t) ? 'checked' : ''}>${TYPES[t].plural}</label>`).join('');
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title: sf ? 'Edit smart folder' : 'New smart folder', wide: true,
      body: `<p class="muted" style="margin-top:0">A smart folder is a saved search. It always shows the items that match right now.</p>
        <div class="field-row"><div class="field"><label>Name</label><input type="text" name="name" value="${esc(sf?.name || '')}" placeholder="e.g. Client X — last 30 days"></div>
          <div class="field"><label>Look in</label><select name="space"><option value="current" ${q.space === 'current' ? 'selected' : ''}>This space (${esc(getSpace().name)})</option>${spaces().map(s => `<option value="${s.id}" ${q.space === s.id ? 'selected' : ''}>${esc(s.name)} only</option>`).join('')}<option value="all" ${q.space === 'all' ? 'selected' : ''}>All spaces</option></select></div></div>
        <div class="field"><label>Contains words</label><input type="text" name="text" value="${esc(q.text || '')}" placeholder="optional"></div>
        <div class="field-row"><div class="field"><label>Tags (comma-separated, all must match)</label><input type="text" name="tags" value="${esc((q.tags || []).join(', '))}" placeholder="client-x"></div>
          <div class="field"><label>Changed in the last … days</label><input type="number" name="days" value="${q.days || ''}" placeholder="any time" min="1"></div></div>
        <div class="field"><label>Kinds of items</label>${typeOpts}<div class="help">None ticked = everything</div></div>
        <label class="check"><input type="checkbox" name="fav" ${q.fav ? 'checked' : ''}>Favorites only</label>
        <label class="check"><input type="checkbox" name="arch" ${q.archived === 'any' ? 'checked' : ''}>Include archived items</label>
        <label class="check"><input type="checkbox" name="global" ${sf?.spaceId === 'all' ? 'checked' : ''}>Show this smart folder in every space's sidebar</label>`,
      actions: [
        ...(sf ? [{ label: 'Delete', danger: true, left: true, onClick: async () => { await remove('smartfolders', sf.id); done = true; resolve(null); A.navigate('#/new'); } }] : []),
        { label: 'Cancel' },
        { label: 'Save', primary: true, onClick: async (el) => {
          const v = (n) => $(`[name=${n}]`, el);
          const name = v('name').value.trim();
          if (!name) { toast('Give the smart folder a name'); return false; }
          const query = { text: v('text').value.trim(), tags: v('tags').value.split(',').map(slug).filter(Boolean), days: +v('days').value || undefined,
            types: ORGANIZABLE.filter(t => v('type_' + t).checked), fav: v('fav').checked, archived: v('arch').checked ? 'any' : 'hide', space: v('space').value,
            folderId: q.folderId, deep: true };
          const rec = sf || { id: uid(), createdAt: Date.now() };
          Object.assign(rec, { name, query, spaceId: v('global').checked ? 'all' : (sf?.spaceId && sf.spaceId !== 'all' ? sf.spaceId : S.spaceId) });
          await save('smartfolders', rec);
          done = true; resolve(rec); A.navigate('#/smart/' + rec.id);
        } },
      ],
    });
    m.onClose = () => { if (!done) resolve(null); };
  });
}

/* ================================================================ result pages: folder, smart folder, search */
function resultsPage(v, { title, subtitle = '', crumbs = '', actions = '', results, empty, showSpace }) {
  const groups = {};
  for (const r of results) (groups[r.store] ||= []).push(r.x);
  const typeKey = 'rp_' + (S.view + S.itemId);
  const active = S.filters[typeKey] || 'all';
  const shown = active === 'all' ? results : results.filter(r => r.store === active);
  v.innerHTML = `<div class="page"><div class="page-inner" style="max-width:900px">
    ${crumbs}<div class="page-head"><div><h1>${title}</h1>${subtitle ? `<div class="muted" style="margin-top:6px">${subtitle}</div>` : ''}</div><div style="display:flex;gap:8px">${actions}</div></div>
    <div class="filters"><button class="chip ${active === 'all' ? 'active' : ''}" data-ty="all">All (${results.length})</button>${Object.entries(groups).map(([s, l]) => `<button class="chip ${active === s ? 'active' : ''}" data-ty="${s}">${icon(TYPES[s].icon, 13)}${TYPES[s].plural} (${l.length})</button>`).join('')}</div>
    <div class="list">${shown.map(r => rowHTML(r.store, r.x, { showType: true, showSpace })).join('') || `<div class="empty">${empty}</div>`}</div></div></div>`;
  for (const b of $$('[data-ty]', v)) b.onclick = () => { S.filters[typeKey] = b.dataset.ty; A.render(); };
  bindRows(v);
}
export function renderFolder(v) {
  const f = getRec('folders', S.itemId);
  if (!f) return A.navigate('#/new');
  if (!inSpace(f)) setSpace(spaceOf(f));
  const path = folderPath(f.id);
  const subs = childFolders(f.id);
  const results = runQuery({ folderId: f.id, deep: false, archived: 'hide', space: 'current' });
  resultsPage(v, {
    title: `<span style="color:${esc(f.color || 'inherit')}">${icon('folder', 26)}</span> ${esc(f.name)}`,
    crumbs: `<div class="crumbs">${icon('folder', 14)}${path.map((p, i) => i < path.length - 1 ? `<a href="#/folder/${p.id}">${esc(p.name)}</a> / ` : '').join('')}</div>`,
    subtitle: subs.length ? `<div class="subfolders">${subs.map(s => `<a class="chip" href="#/folder/${s.id}">${icon('folder', 13)}${esc(s.name)}</a>`).join('')}</div>` : '',
    actions: `<button class="btn" data-new>${icon('plus', 15)}New…</button><button class="icon-btn" data-fmenu>${icon('dots')}</button>`,
    results, empty: 'This folder is empty. Use “Move to folder…” on any chat, note, task, file or project, or the + New button above.',
  });
  $('[data-fmenu]', v).onclick = (e) => folderMenu(e.currentTarget, f);
  $('[data-new]', v).onclick = (e) => openMenu(e.currentTarget, [
    { icon: 'chat', label: 'Chat in this folder', onClick: () => { S.draftFolderId = f.id; A.navigate('#/new'); } },
    { icon: 'note', label: 'Note', onClick: () => A.newNote({ folderId: f.id }) },
    { icon: 'task', label: 'Task', onClick: () => A.newTask({ folderId: f.id }) },
    { icon: 'upload', label: 'Upload files', onClick: () => A.uploadTo({ folderId: f.id }) },
    { icon: 'folderplus', label: 'Subfolder', onClick: () => createFolder(f.id) },
  ], { align: 'right' });
}
export function renderSmart(v) {
  const sf = getSmart(S.itemId);
  if (!sf) return A.navigate('#/new');
  const results = runQuery(sf.query);
  resultsPage(v, {
    title: `${icon(sf.icon || 'smart', 26)} ${esc(sf.name)}`, subtitle: esc(describeQuery(sf.query)), showSpace: sf.query.space === 'all',
    actions: BUILTIN_SMART.includes(sf) ? '' : `<button class="btn" data-edit>${icon('edit', 15)}Edit</button>`,
    results, empty: 'Nothing matches right now.',
  });
  $('[data-edit]', v)?.addEventListener('click', () => editSmartFolder(sf));
}
export function renderSearch(v) {
  const raw = decodeURIComponent(S.itemId || '');
  const q = parseQuery(raw);
  const results = runQuery(q);
  resultsPage(v, {
    title: `${icon('search', 24)} Search`, subtitle: `<span class="muted">${esc(describeQuery(q))}</span>`, showSpace: q.space === 'all',
    actions: `<button class="btn" data-save>${icon('smart', 15)}Save as smart folder</button>`,
    crumbs: `<label class="searchbox" style="margin-bottom:10px">${icon('search', 16)}<input type="text" data-q value="${esc(raw)}" placeholder="Words, #tag, in:business, type:note, days:30, is:fav"></label>`,
    results, empty: 'No matches in titles, contents or tags. Try fewer words, or add in:all to search every space.',
  });
  const inp = $('[data-q]', v);
  inp.onkeydown = (e) => { if (e.key === 'Enter') A.navigate('#/search/' + encodeURIComponent(inp.value)); };
  $('[data-save]', v).onclick = () => editSmartFolder(null, q);
}

/* ================================================================ sidebar sections */
const openFolders = new Set(JSON.parse(localStorage.getItem('fs.openFolders') || '[]'));
export function sidebarOrgHTML() {
  const tree = (parentId, depth) => childFolders(parentId).map(f => {
    const kids = childFolders(f.id).length;
    const open = openFolders.has(f.id);
    return `<div class="tree-item ${S.view === 'folder' && S.itemId === f.id ? 'active' : ''}" data-folder="${f.id}" style="padding-left:${6 + depth * 14}px">
      <button class="twist ${kids ? '' : 'none'}" data-twist="${f.id}">${kids ? icon(open ? 'down' : 'right', 12) : ''}</button>
      <span style="color:${esc(f.color || 'inherit')}">${icon('folder', 15)}</span><span class="t">${esc(f.name)}</span>
      <button class="more" data-fmore="${f.id}">${icon('dots', 15)}</button></div>${open ? tree(f.id, depth + 1) : ''}`;
  }).join('');
  const pinned = ORGANIZABLE.flatMap(s => S[s].filter(x => x.pinned && !x.archived && inSpace(x)).map(x => ({ s, x })));
  return `
    ${pinned.length ? `<div class="sb-section"><div class="sb-label">Pinned</div>${pinned.map(({ s, x }) => `<div class="chat-item" data-open="${keyOf(s, x)}">${icon(TYPES[s].icon, 14)}<span class="t">${esc(titleOf(s, x))}</span></div>`).join('')}</div>` : ''}
    <div class="sb-section"><div class="sb-label">Folders <button class="sb-add" data-newfolder title="New folder">${icon('plus', 13)}</button></div>
      ${tree(null, 0) || '<div class="sb-empty">No folders yet</div>'}</div>
    <div class="sb-section"><div class="sb-label">Smart folders <button class="sb-add" data-newsmart title="New smart folder">${icon('plus', 13)}</button></div>
      ${[...BUILTIN_SMART, ...smartFolders()].map(sf => `<div class="tree-item ${S.view === 'smart' && S.itemId === sf.id ? 'active' : ''}" data-smart="${sf.id}" style="padding-left:6px"><span class="twist none"></span>${icon(sf.icon || 'smart', 15)}<span class="t">${esc(sf.name)}</span>${sf.spaceId === 'all' ? '<span class="muted" title="Shown in every space" style="font-size:11px">all</span>' : ''}</div>`).join('')}</div>`;
}
export function bindSidebarOrg(root) {
  for (const el of $$('[data-folder]', root)) el.onclick = (e) => { if (!e.target.closest('[data-twist],[data-fmore]')) A.navigate('#/folder/' + el.dataset.folder); };
  for (const b of $$('[data-twist]', root)) b.onclick = (e) => { e.stopPropagation(); const id = b.dataset.twist; if (openFolders.has(id)) openFolders.delete(id); else openFolders.add(id); localStorage.setItem('fs.openFolders', JSON.stringify([...openFolders])); A.renderSidebar(); };
  for (const b of $$('[data-fmore]', root)) b.onclick = (e) => { e.stopPropagation(); folderMenu(e.currentTarget, getRec('folders', b.dataset.fmore)); };
  for (const el of $$('[data-smart]', root)) el.onclick = () => A.navigate('#/smart/' + el.dataset.smart);
  for (const el of $$('[data-open]', root)) el.onclick = () => { const [s, id] = el.dataset.open.split(/:(.+)/); const x = getRec(s, id); if (x) TYPES[s].open(x); };
  $('[data-newfolder]', root).onclick = () => createFolder(null);
  $('[data-newsmart]', root).onclick = () => editSmartFolder(null);
}

/* ================================================================ spaces UI */
export function spaceSwitcherHTML() {
  const sp = getSpace();
  return `<button class="space-switch" id="space-switch" style="--sc:${esc(sp.color)}" title="Switch space"><span class="sdot"></span><span class="sname">${esc(sp.name)}</span>${icon('down', 14)}</button>`;
}
export function openSpaceMenu(anchor) {
  openMenu(anchor, [
    { header: 'Spaces' },
    ...spaces().map(s => ({ dot: s.color, label: s.name, sel: s.id === S.spaceId, sub: s.description || '', onClick: () => switchSpace(s.id) })),
    'sep',
    { icon: 'settings', label: `${getSpace().name} settings…`, onClick: () => editSpace(getSpace()) },
    { icon: 'plus', label: 'New space…', onClick: () => editSpace(null) },
  ]);
}
export function switchSpace(id) {
  if (id === S.spaceId) return;
  setSpace(id);
  toast(`Switched to ${getSpace().name}`);
  const keep = ['chats', 'projects', 'notes', 'tasks', 'files', 'prompts', 'assistants', 'templates', 'models', 'connectors'];
  A.navigate(keep.includes(S.view) ? '#/' + S.view : '#/new');
  A.onSpaceChange?.();
}
export async function editSpace(sp) {
  const models = S.models.filter(m => !S.caps[m.name]?.embeddingOnly).map(m => [m.name, m.name]);
  const v = await formModal(sp ? `Space: ${sp.name}` : 'New space', [
    { key: 'name', label: 'Name', value: sp?.name || '', required: true, placeholder: 'e.g. Family, Side business, Volunteering' },
    { key: 'description', label: 'Short description', value: sp?.description || '' },
    { key: 'color', label: 'Color', type: 'color', value: sp?.color || COLORS[(S.spaces.length + 3) % COLORS.length] },
    { key: 'model', label: 'Default model in this space', type: 'select', value: sp?.model || '', options: [['', 'Use the global default'], ...models] },
    { key: 'instructions', label: 'Instructions for every chat in this space', type: 'textarea', value: sp?.instructions || '', placeholder: 'e.g. This is my business space for Acme Inc. Use a professional tone, Canadian English, and amounts in CAD.' },
  ], { wide: true, intro: '<p class="muted" style="margin-top:0">Each space has its own chats, projects, notes, tasks, files, folders, connectors and settings. Nothing is shared between spaces unless you move it.</p>' });
  if (!v) return;
  const rec = sp ? { ...sp, ...v } : { id: slug(v.name) + '-' + uid().slice(0, 4), order: spaces().length, ...v };
  if (!S.spaces.length) for (const d of spaces()) if (d.id !== rec.id) await save('spaces', { ...d });
  await save('spaces', rec);
  if (!sp) switchSpace(rec.id); else { setSpace(S.spaceId); A.render(); }
}
