// Projects, Files, Models and Connectors pages, plus the right-hand files/preview panel.
import { uid, getFileBlob } from './db.js';
import { icon } from './icons.js';
import { renderPreview, kindIcon, esc, fmtSize } from './files.js';
import { $, $$, toast, timeAgo, download, fmtBytes, openMenu, modal, promptModal, confirmModal, sanitize, highlight } from './ui.js';
import { S, A, settings, saveSettings, save, remove, getChat, getProject, getFile, getSpace, caps, inSpace, live } from './state.js';
import { PLUGINS, pState, isEnabled, setEnabled, setConfig, getPlugin } from './plugins.js';
import { rowHTML, bindRows, filterBarHTML, bindFilterBar, filterToQuery, matches, organizeItems, tagChip, editTags, chooseFolder } from './org.js';
import { composerHTML, bindComposer, projectFiles, tokens, chatFiles, ingest, attachFiles, selectModel } from './chat.js';
import { templateMenu } from './templates.js';
import { today } from './tasks.js';

const app = document.getElementById('app');

/* ============================================================== projects */
export async function createProject() {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title: `New project in ${getSpace().name}`,
      body: `<div class="field"><label>What are you working on?</label><input type="text" id="pn" placeholder="Name your project"></div>
        <div class="field"><label>What are you trying to achieve?</label><textarea id="pd" placeholder="Describe your project, goals, subject, etc. (optional)"></textarea></div>`,
      actions: [{ label: 'Cancel' }, {
        label: 'Create project', primary: true, onClick: async (el) => {
          const name = $('#pn', el).value.trim();
          if (!name) { toast('Give your project a name'); return false; }
          const p = await save('projects', { id: uid(), name, description: $('#pd', el).value.trim(), instructions: '', tags: [], folderId: S.draftFolderId || null });
          done = true; resolve(p);
        },
      }],
    });
    m.onClose = () => { if (!done) resolve(null); };
  });
}
export async function createProjectFlow() { const p = await createProject(); if (p) A.navigate('#/project/' + p.id); }

export function renderProjects(v) {
  const key = 'projects';
  v.innerHTML = `<div class="page"><div class="page-inner" style="max-width:900px">
    <div class="page-head"><h1>Projects</h1><div style="display:flex;gap:8px"><button class="btn" data-tpl>${icon('layout', 15)}From template</button><button class="btn primary" data-new>${icon('plus', 16)}New project</button></div></div>
    ${filterBarHTML(key, 'Search projects…')}<div class="list"></div></div></div>`;
  const list = $('.list', v);
  const draw = () => {
    const q = filterToQuery(key);
    const rows = S.projects.filter(p => matches('projects', p, q)).sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.updatedAt - a.updatedAt);
    list.innerHTML = rows.map(p => {
      const n = S.chats.filter(c => c.projectId === p.id).length, t = S.tasks.filter(t => t.projectId === p.id && !t.done).length;
      return rowHTML('projects', p).replace('<div class="sub">', `<div class="sub">${n} chat${n === 1 ? '' : 's'} · ${t} open task${t === 1 ? '' : 's'} · `);
    }).join('') || `<div class="empty">Projects keep chats, notes, tasks, instructions and knowledge files together.<br><br><button class="btn primary" data-new2>${icon('plus', 16)}Create your first project</button></div>`;
    bindRows(list);
    $('[data-new2]', list)?.addEventListener('click', createProjectFlow);
  };
  bindFilterBar(v, key, draw, { types: ['projects'] });
  $('[data-new]', v).onclick = createProjectFlow;
  $('[data-tpl]', v).onclick = (e) => templateMenu(e.currentTarget, 'project');
  draw();
}

export function renderProject(v) {
  const p = getProject(S.projectId);
  if (!p) return A.navigate('#/projects');
  A.ensureSpace(p);
  const chats = S.chats.filter(c => c.projectId === p.id && !c.archived).sort((a, b) => b.updatedAt - a.updatedAt);
  const notes = S.notes.filter(n => n.projectId === p.id && !n.archived).sort((a, b) => b.updatedAt - a.updatedAt);
  const tasks = S.tasks.filter(t => t.projectId === p.id && !t.archived).sort((a, b) => (a.done - b.done) || (a.due || '9').localeCompare(b.due || '9'));
  const kf = projectFiles(p.id);
  const used = tokens(kf.reduce((n, f) => n + Math.min(f.text?.length || 0, settings.maxFileChars), 0) + (p.instructions || '').length);
  const pct = Math.min(100, Math.round((used / settings.numCtx) * 100));
  const tab = S.filters['ptab_' + p.id] || 'chats';
  v.innerHTML = `<div class="page"><div class="page-inner">
    <button class="back" data-back>${icon('right', 15)}All projects</button>
    <div class="page-head"><div><h1>${p.color ? `<span style="color:${esc(p.color)}">●</span> ` : ''}${esc(p.name)}</h1>${p.description ? `<div class="muted" style="margin-top:6px">${esc(p.description)}</div>` : ''}
      <div style="margin-top:6px">${(p.tags || []).map(t => tagChip(t)).join('')}</div></div>
      <button class="icon-btn" data-pmenu>${icon('dots')}</button></div>
    <div class="project-layout"><div>
      ${composerHTML(`Start a chat in ${p.name}…`)}
      <div class="filters" style="margin-top:14px">${[['chats', 'Chats', chats.length], ['notes', 'Notes', notes.length], ['tasks', 'Tasks', tasks.filter(t => !t.done).length]].map(([k, l, n]) => `<button class="chip ${tab === k ? 'active' : ''}" data-ptab="${k}">${l} (${n})</button>`).join('')}
        <span style="flex:1"></span>${tab === 'notes' ? `<button class="btn sm" data-addnote>${icon('plus', 13)}Note</button>` : tab === 'tasks' ? `<button class="btn sm" data-addtask>${icon('plus', 13)}Task</button>` : ''}</div>
      <div class="list">${(tab === 'chats' ? chats.map(c => rowHTML('chats', c)) : tab === 'notes' ? notes.map(n => rowHTML('notes', n)) : tasks.map(t => rowHTML('tasks', t))).join('')
        || `<div class="empty">${tab === 'chats' ? 'No chats in this project yet. Start one above.' : tab === 'notes' ? 'No notes linked to this project.' : 'No tasks for this project.'}</div>`}</div>
    </div><div>
      <div class="side-card"><h4>Instructions <button class="btn sm" data-instr>${icon('edit', 14)}${p.instructions ? 'Edit' : 'Set'}</button></h4>
        <div class="instr ${p.instructions ? '' : 'muted'}">${esc(p.instructions || 'Add instructions to tailor the model\'s responses in every chat of this project (tone, role, format, rules…).')}</div></div>
      <div class="side-card"><h4>Project knowledge <button class="btn sm" data-upload>${icon('upload', 14)}Add files</button></h4>
        <div class="capacity"><i style="width:${pct}%;${pct > 90 ? 'background:#a33' : ''}"></i></div>
        <div class="muted" style="font-size:12px;margin-bottom:8px">≈ ${used.toLocaleString()} tokens · ${pct}% of context window (${settings.numCtx.toLocaleString()})</div>
        ${kf.map(f => `<div class="kfile" data-id="${f.id}">${f.processing ? '<span class="spinner"></span>' : icon(kindIcon[f.kind] || 'file', 16)}<span class="n">${esc(f.name)}</span><span class="muted" style="font-size:12px">${fmtSize(f.size)}</span><button class="icon-btn x" style="width:26px;height:26px" data-del="${f.id}">${icon('x', 14)}</button></div>`).join('') || '<div class="muted" style="font-size:13px">Files added here are available to every chat in this project. Drop files anywhere on this page.</div>'}
      </div></div></div></div></div>`;
  bindComposer($('.composer-wrap', v));
  bindRows(v);
  for (const b of $$('[data-ptab]', v)) b.onclick = () => { S.filters['ptab_' + p.id] = b.dataset.ptab; A.render(); };
  $('[data-addnote]', v)?.addEventListener('click', () => A.newNote({ projectId: p.id, tags: [...(p.tags || [])] }));
  $('[data-addtask]', v)?.addEventListener('click', () => A.newTask({ projectId: p.id }));
  $('[data-back]', v).onclick = () => A.navigate('#/projects');
  $('[data-instr]', v).onclick = async () => {
    const t = await promptModal('Project instructions', 'How should the assistant behave in this project?', p.instructions, { multiline: true, placeholder: 'e.g. This project is for client Acme Inc. Use a formal tone and refer to the contract in the knowledge files…' });
    if (t !== null) { p.instructions = t.trim(); await save('projects', p); A.render(); }
  };
  $('[data-upload]', v).onclick = () => A.pickFiles((files) => addFilesTo(files, { projectId: p.id, chatId: null }));
  for (const k of $$('.kfile', v)) k.onclick = () => A.openPreview(k.dataset.id);
  for (const d of $$('[data-del]', v)) d.onclick = (e) => { e.stopPropagation(); deleteFiles([getFile(d.dataset.del)]); };
  $('[data-pmenu]', v).onclick = (e) => openMenu(e.currentTarget, [
    { icon: 'edit', label: 'Rename', onClick: async () => { const t = await promptModal('Rename project', 'Name', p.name); if (t?.trim()) { p.name = t.trim(); await save('projects', p); A.render(); } } },
    { icon: 'edit', label: 'Edit description', onClick: async () => { const t = await promptModal('Project description', 'Description', p.description, { multiline: true }); if (t !== null) { p.description = t.trim(); await save('projects', p); A.render(); } } },
    'sep', ...organizeItems('projects', [p], e.currentTarget), 'sep',
    { icon: 'trash', label: 'Delete project', danger: true, onClick: () => deleteProjects([p]) },
  ], { align: 'right' });
}
export async function deleteProjects(items) {
  const one = items.length === 1;
  if (!(await confirmModal(one ? 'Delete project?' : `Delete ${items.length} projects?`, `${one ? `“${esc(items[0].name)}” and its` : 'These projects and their'} knowledge files will be deleted. Chats, notes and tasks are kept and unlinked from the project.`))) return false;
  for (const p of items) {
    for (const c of S.chats.filter(c => c.projectId === p.id)) { c.projectId = null; await save('chats', c); }
    for (const n of S.notes.filter(n => n.projectId === p.id)) { n.projectId = null; await save('notes', n); }
    for (const t of S.tasks.filter(t => t.projectId === p.id)) { t.projectId = null; await save('tasks', t); }
    for (const f of projectFiles(p.id)) await remove('files', f.id);
    await remove('projects', p.id);
  }
  if (S.view === 'project') A.navigate('#/projects'); else A.render();
  return true;
}

/* ============================================================== files */
export async function addFilesTo(files, target) {
  const jobs = [];
  for (const file of files) {
    const { ph, done } = await ingest(file, target);
    S.files.push(ph); jobs.push(done.then(f => save('files', f)).catch(e => { S.files = S.files.filter(x => x !== ph); toast(`Couldn't read ${file.name}: ${e.message}`, 'err'); }));
  }
  A.render();
  await Promise.all(jobs);
  toast(`${files.length} file${files.length > 1 ? 's' : ''} added`);
  A.render();
}
const FILE_FILTERS = [['all', 'All'], ['pdf', 'PDF'], ['doc', 'Documents'], ['sheet', 'Spreadsheets'], ['slides', 'Slides'], ['cad', 'CAD'], ['image', 'Images'], ['audio', 'Audio'], ['code', 'Code'], ['text', 'Text'], ['other', 'Other']];
function fileLocation(f) {
  if (f.chatId) { const c = getChat(f.chatId); return c ? `Chat: ${c.title}` : 'Chat'; }
  if (f.projectId) { const p = getProject(f.projectId); return p ? `Project: ${p.name}` : 'Project'; }
  return 'Library';
}
export function renderFilesPage(v) {
  const mine = S.files.filter(f => inSpace(f));
  const totalSize = mine.reduce((n, f) => n + (f.size || 0), 0);
  const key = 'files';
  v.innerHTML = `<div class="page"><div class="page-inner" style="max-width:900px">
    <div class="page-head"><div><h1>Files</h1><div class="muted" style="margin-top:6px">${mine.length} files · ${fmtSize(totalSize)} in ${esc(getSpace().name)}</div></div>
      <button class="btn primary" data-up>${icon('upload', 16)}Upload</button></div>
    ${filterBarHTML(key, 'Search file names and contents…')}
    <div class="filters">${FILE_FILTERS.map(([k, l]) => `<button class="chip ${S.fileFilter === k ? 'active' : ''}" data-f="${k}">${l}</button>`).join('')}</div>
    <div class="list"></div></div></div>`;
  const list = $('.list', v);
  const draw = () => {
    const q = filterToQuery(key);
    const known = ['pdf', 'doc', 'sheet', 'slides', 'cad', 'image', 'audio', 'code', 'text'];
    const rows = S.files.filter(f => matches('files', f, q)).sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.createdAt - a.createdAt)
      .filter(f => S.fileFilter === 'all' || f.kind === S.fileFilter || (S.fileFilter === 'other' && !known.includes(f.kind)) || (S.fileFilter === 'image' && f.kind === 'svg'));
    list.innerHTML = rows.map(f => rowHTML('files', f).replace('<div class="sub">', `<div class="sub">${fmtSize(f.size)} · ≈${tokens(f.text?.length || 0).toLocaleString()} tokens · ${esc(fileLocation(f))} · `)
      .replace(`<div class="fi ${f.color ? 'colored' : ''}">${icon('file', 18)}`, `<div class="fi ${f.color ? 'colored' : ''}">${f.processing ? '<span class="spinner"></span>' : icon(kindIcon[f.kind] || 'file', 18)}`)).join('')
      || `<div class="empty">${mine.length ? 'No files match.' : 'Upload files here, attach them in chats, or add them to project knowledge.<br>Supported: PDF, Word, Excel, CSV, PowerPoint, OpenDocument, CAD (DXF, DWG, STL, OBJ, STEP, IGES), images, audio, code, text, ZIP, EPUB…'}</div>`;
    bindRows(list, { menuFor: (store, f) => fileMenuItems(f) });
  };
  bindFilterBar(v, key, draw, { types: ['files'] });
  for (const c of $$('[data-f]', v)) c.onclick = () => { S.fileFilter = c.dataset.f; $$('[data-f]', v).forEach(x => x.classList.toggle('active', x === c)); draw(); };
  $('[data-up]', v).onclick = () => A.pickFiles((files) => addFilesTo(files, { projectId: null, chatId: null, folderId: S.draftFolderId || null }));
  draw();
}
export function fileMenuItems(f) {
  return [
    { icon: 'paperclip', label: 'Attach to new message', onClick: () => attachExisting(f) },
    ...(/\.(xlsx|xlsm|xls|ods|csv|tsv)$/i.test(f.name) ? [{ icon: 'edit', label: 'Edit cells…', onClick: () => import('./spreadsheets.js').then(m => m.openGrid(f)).catch(e => toast(e.message, 'err')) }] : []),
    ...(f.kind === 'pdf' ? [{ icon: 'cube', label: 'Convert to DXF (for LibreCAD)…', onClick: () => import('./pdf2dxf.js').then(m => m.openConverter(f)).catch(e => toast(e.message, 'err')) }] : []),
    { icon: 'download', label: 'Download original', onClick: async () => { const b = await getFileBlob(f); b ? download(f.name, b) : toast('Original file not available', 'err'); } },
    { icon: 'file', label: 'Download extracted text', onClick: () => download(f.name.replace(/\.[^.]+$/, '') + '.txt', f.text) },
    { icon: 'folder', label: 'Add to project knowledge…', onClick: () => projectPicker(f) },
  ];
}
function projectPicker(f) {
  const anchor = document.activeElement || document.body;
  openMenu(anchor, [{ header: 'Add to project knowledge' }, ...live('projects').map(p => ({ icon: 'folder', label: p.name, sel: f.projectId === p.id && !f.chatId, onClick: () => copyToProject(f, p) })), ...(live('projects').length ? [] : [{ label: 'No projects in this space' }])]);
}
export function attachExisting(f) {
  const copy = { ...f, id: uid(), chatId: null, projectId: null, createdAt: Date.now() };
  S.pending.push(copy);
  if (S.view !== 'chat') A.navigate(S.chatId ? '#/chat/' + S.chatId : '#/new'); else A.updateComposer();
  toast(`${f.name} attached to your next message`);
}
async function copyToProject(f, p) {
  if (!f.chatId && !f.projectId) { f.projectId = p.id; await save('files', f); }
  else await save('files', { ...f, id: uid(), chatId: null, projectId: p.id, createdAt: Date.now() });
  toast(`Added to ${p.name}`); A.render();
}
export async function deleteFiles(items) {
  items = items.filter(Boolean);
  if (!items.length) return false;
  const one = items.length === 1;
  if (!(await confirmModal(one ? 'Delete file?' : `Delete ${items.length} files?`, one ? `“${esc(items[0].name)}” will be removed${items[0].chatId ? ' from its chat' : ''}.` : 'These files will be removed.'))) return false;
  for (const f of items) { await remove('files', f.id); if (S.previewId === f.id) S.previewId = null; }
  A.render();
  return true;
}

/* ============================================================== models */
const POPULAR = ['llama3.2', 'llama3.1:8b', 'qwen3', 'qwen2.5-coder', 'gemma3', 'mistral', 'deepseek-r1', 'phi4', 'llava', 'qwen2.5vl', 'gpt-oss', 'nomic-embed-text'];
export function renderModels(v) {
  v.innerHTML = `<div class="page"><div class="page-inner" style="max-width:860px">
    <div class="page-head"><div><h1>Models</h1><div class="muted" style="margin-top:6px">Shared with every app that uses this Ollama. Deleting a model here removes it for those apps too.</div></div><button class="btn" data-refresh>${icon('refresh', 16)}Refresh</button></div>
    <div class="side-card"><h4>Download a model</h4>
      <div class="pull-box"><input type="text" id="pull-name" placeholder="Model name, e.g. llama3.2, qwen3:8b, hf.co/user/repo"><button class="btn primary" data-pull>${icon('download', 16)}Pull</button></div>
      <div class="filters" style="margin:6px 0 0">${POPULAR.map(m => `<button class="chip" data-pop="${m}">${m}</button>`).join('')}</div>
      <div id="pulls"></div>
      <div class="muted" style="font-size:12px;margin-top:6px">Browse all models at ollama.com/library</div></div>
    ${S.running.length ? `<div class="section-title">Running now</div>${S.running.map(r => `<div class="model-row"><div class="main"><div class="name">${esc(r.name)}</div><div class="sub">${fmtBytes(r.size)} total · ${fmtBytes(r.size_vram || 0)} in VRAM</div></div><button class="btn sm" data-unload="${esc(r.name)}">Unload</button></div>`).join('')}` : ''}
    <div class="section-title">Installed (${S.models.length})</div>
    <div>${S.models.map(m => {
      const c = caps(m.name), d = m.details || {};
      const badges = [c.vision && 'vision', c.thinking && 'thinking', c.tools && 'tools', c.embeddingOnly && 'embedding'].filter(Boolean).map(b => `<span class="badge ${b === 'vision' ? 'red' : ''}">${b}</span>`).join('');
      return `<div class="model-row"><div class="fi" style="width:38px;height:38px;border-radius:10px;background:var(--accent-softer);color:var(--accent);display:grid;place-items:center">${icon('cpu', 18)}</div>
        <div class="main"><div class="name">${esc(m.name)} ${badges}${settings.model === m.name ? '<span class="badge red">default</span>' : ''}${getSpace().model === m.name ? `<span class="badge">${esc(getSpace().name)} default</span>` : ''}</div>
        <div class="sub">${[d.family, d.parameter_size, d.quantization_level, fmtBytes(m.size), c.ctx ? `ctx ${c.ctx.toLocaleString()}` : '', 'modified ' + timeAgo(Date.parse(m.modified_at))].filter(Boolean).map(esc).join(' · ')}</div></div>
        ${c.embeddingOnly ? '' : `<button class="btn sm" data-use="${esc(m.name)}">${settings.model === m.name ? 'Default' : 'Use'}</button>`}
        <button class="icon-btn" data-info="${esc(m.name)}" title="Details">${icon('eye', 16)}</button>
        <button class="icon-btn" data-del="${esc(m.name)}" title="Delete">${icon('trash', 16)}</button></div>`;
    }).join('') || `<div class="empty">${S.connected === false ? 'Ollama is not reachable. Start Ollama on this computer, then press Refresh.' : 'No models installed yet. Pull one above.'}</div>`}</div></div></div>`;
  drawPulls();
  const pull = () => { const n = $('#pull-name', v).value.trim(); if (n) pullModel(n); $('#pull-name', v).value = ''; };
  $('[data-pull]', v).onclick = pull;
  $('#pull-name', v).onkeydown = (e) => { if (e.key === 'Enter') pull(); };
  for (const b of $$('[data-pop]', v)) b.onclick = () => pullModel(b.dataset.pop);
  $('[data-refresh]', v).onclick = () => A.loadModels(true);
  for (const b of $$('[data-use]', v)) b.onclick = async () => { await selectModel(b.dataset.use, { asDefault: true }); toast(`${b.dataset.use} is now the default model`); A.render(); };
  for (const b of $$('[data-unload]', v)) b.onclick = async () => { await A.api.unload(b.dataset.unload).catch(e => toast(e.message, 'err')); A.loadModels(); };
  for (const b of $$('[data-info]', v)) b.onclick = () => modelInfo(b.dataset.info);
  for (const b of $$('[data-del]', v)) b.onclick = async () => {
    if (!(await confirmModal('Delete model?', `Remove <b>${esc(b.dataset.del)}</b> from disk? Other apps using this Ollama (like your other studio) will lose it too.`))) return;
    try { await A.api.remove(b.dataset.del); toast('Model deleted'); if (settings.model === b.dataset.del) { settings.model = ''; saveSettings(); } A.loadModels(true); } catch (e) { toast(e.message, 'err'); }
  };
}
function drawPulls() {
  const el = $('#pulls'); if (!el) return;
  el.innerHTML = Object.entries(S.pulls).map(([n, p]) => `<div style="margin-top:12px"><div style="display:flex;justify-content:space-between;font-size:13px"><b>${esc(n)}</b><span class="muted">${esc(p.status)}${p.total ? ` · ${fmtBytes(p.completed || 0)} / ${fmtBytes(p.total)}` : ''}</span></div>
    <div class="progress"><i style="width:${p.total ? Math.round((p.completed || 0) / p.total * 100) : p.status === 'success' ? 100 : 3}%"></i></div></div>`).join('');
}
async function pullModel(name) {
  if (S.pulls[name] && !S.pulls[name].done) return;
  S.pulls[name] = { status: 'starting…' }; drawPulls();
  try {
    for await (const p of A.api.pull(name)) { S.pulls[name] = { ...S.pulls[name], ...p }; drawPulls(); }
    S.pulls[name].done = true; toast(`${name} downloaded`);
    if (!settings.model) { settings.model = name; saveSettings(); }
  } catch (e) { S.pulls[name] = { status: 'error: ' + e.message, done: true }; drawPulls(); toast(`Pull failed: ${e.message}`, 'err'); }
  await A.loadModels(true);
  setTimeout(() => { delete S.pulls[name]; drawPulls(); }, 4000);
}
async function modelInfo(name) {
  try {
    const i = await A.api.show(name);
    const mi = i.model_info || {};
    const keys = Object.keys(mi).filter(k => /context_length|embedding_length|block_count|parameter_count|head_count$/.test(k));
    modal({
      title: name, wide: true,
      body: `<div class="field"><label>Capabilities</label>${(i.capabilities || []).map(c => `<span class="badge">${esc(c)}</span>`).join(' ') || '—'}</div>
        ${keys.length ? `<div class="field"><label>Architecture</label><div style="font-size:13px">${keys.map(k => `${esc(k.split('.').pop())}: <b>${Number(mi[k]).toLocaleString()}</b>`).join(' · ')}</div></div>` : ''}
        ${i.parameters ? `<div class="field"><label>Parameters</label><pre class="pv-text">${esc(i.parameters)}</pre></div>` : ''}
        ${i.system ? `<div class="field"><label>System prompt</label><pre class="pv-text">${esc(i.system)}</pre></div>` : ''}
        <div class="field"><label>Template</label><pre class="pv-text" style="max-height:220px">${esc(i.template || '')}</pre></div>
        ${i.license ? `<div class="field"><label>License</label><pre class="pv-text" style="max-height:160px">${esc(i.license.slice(0, 4000))}</pre></div>` : ''}`,
    });
  } catch (e) { toast(e.message, 'err'); }
}

/* ============================================================== connectors */
export function renderConnectors(v) {
  const m = A.currentModel();
  v.innerHTML = `<div class="page"><div class="page-inner">
    <div class="page-head"><div><h1>Connectors <span class="space-chip" style="--sc:${esc(getSpace().color)};font-size:14px;vertical-align:middle">${esc(getSpace().name)}</span></h1><div class="muted" style="margin-top:6px;max-width:700px">Give the assistant access to your apps and data. Switches apply to the <b>${esc(getSpace().name)}</b> space only, so personal and business stay separate. Anything that sends, changes or creates something always asks for your approval first.</div></div></div>
    ${m && !caps(m).tools ? `<div class="pv-note" style="margin-bottom:14px">Your current model <b>${esc(m)}</b> doesn't support tool calling, so connectors won't be used with it.</div>` : ''}
    <div class="grid">${PLUGINS.map(p => `<div class="conn-card" data-id="${p.id}">
      <div class="top"><div class="ci">${icon(p.icon, 20)}</div><div style="flex:1;min-width:0"><h3>${esc(p.name)}</h3><div class="cat">${esc(p.category)}</div></div>
        ${p.noSwitch ? '' : `<label class="switch" title="On in ${esc(getSpace().name)}"><input type="checkbox" ${isEnabled(p.id) ? 'checked' : ''}><span></span></label>`}</div>
      <p>${esc(p.description)}</p>
      <div class="muted" style="font-size:12px">${(() => { try { const t = p.tools(); return t.length ? 'Tools: ' + t.map(x => esc(x.name)).join(', ') : p.noSwitch ? 'Channel: talk to the assistant from another app' : 'No tools defined yet'; } catch { return ''; } })()}</div>
      <div class="row"><span class="st">…</span>${p.fields || p.custom || p.setup ? `<button class="btn sm" data-cfg>${icon('settings', 14)}${p.custom ? 'Edit tools' : 'Set up'}</button>` : ''}</div>
    </div>`).join('')}</div></div></div>`;
  for (const card of $$('.conn-card', v)) {
    const p = getPlugin(card.dataset.id);
    const sw = $('.switch input', card); if (sw) sw.onchange = (e) => { setEnabled(p.id, e.target.checked); A.updateComposer(); };
    const cfg = $('[data-cfg]', card); if (cfg) cfg.onclick = () => (p.setup ? p.setup() : p.custom ? webhookEditor() : connectorSetup(p));
    p.status().then(st => {
      const el = $('.st', card);
      el.className = 'st' + (st.connected ? ' ok' : '');
      el.textContent = st.connected ? `● ${st.account || 'Ready'}` : st.configured ? 'Not connected' : p.fields ? 'Needs setup' : p.custom ? 'No tools yet' : 'Ready';
    }).catch(e => { $('.st', card).textContent = e.message; });
  }
}
async function connectorSetup(p) {
  if (p.load) { try { await p.load(); } catch (e) { toast(e.message, 'err'); } }
  const cfg = pState(p.id).config;
  const st = await p.status().catch(() => ({}));
  const field = (f) => {
    const val = cfg[f.key] ?? '';
    if (f.type === 'select') return `<select name="${f.key}">${f.options.map(([v, l]) => `<option value="${v}" ${v === val ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    return `<input type="${f.type === 'password' ? 'password' : 'text'}" name="${f.key}" value="${f.type === 'password' ? '' : esc(val)}" placeholder="${esc(f.placeholder || '')}" autocomplete="off">`;
  };
  const saveFields = async (el) => {
    const vals = {};
    for (const f of p.fields) { const v = $(`[name=${f.key}]`, el).value.trim(); if (f.type !== 'password' || v) vals[f.key] = v; }
    if (p.saveConfig) await p.saveConfig(vals).catch(e => toast(e.message, 'err'));
    setConfig(p.id, vals);
  };
  modal({
    title: p.name, wide: true,
    body: `<p class="muted" style="margin-top:0">${esc(p.description)}</p>
      <div class="side-card" style="margin-bottom:14px"><h4>How to set up</h4>${p.setupHelp ? p.setupHelp() : ''}</div>
      ${p.fields.map(f => `<div class="field"><label>${esc(f.label)}</label>${field(f)}</div>`).join('')}
      <div class="pv-note" style="${st.connected ? 'background:#e6f4ea;color:#1e5e2e' : ''}">${st.connected ? `Connected${st.account ? ': ' + esc(st.account) : ''}` : 'Not connected'}</div>`,
    actions: [
      ...(st.connected ? [{ label: 'Disconnect', danger: true, onClick: async () => { await p.disconnect(); toast(`${p.name} disconnected`); A.render(); } }] : []),
      { label: 'Save', onClick: async (el) => { await saveFields(el); toast('Saved'); A.render(); } },
      { label: st.connected ? 'Reconnect' : 'Save & connect', primary: true, onClick: async (el) => {
        await saveFields(el);
        toast('Complete the sign-in in the popup window…');
        try { await p.connect(); setEnabled(p.id, true); toast(`${p.name} connected`); } catch (e) { toast(e.message, 'err'); }
        A.render();
      } },
    ],
  });
}
function webhookEditor() {
  const tools = JSON.parse(JSON.stringify(pState('webhooks').config.tools || []));
  const draw = (el) => {
    $('#wh-list', el).innerHTML = tools.map((t, i) => `<div class="webhook-item" data-i="${i}">
      <div class="field-row"><div class="field"><label>Tool name</label><input type="text" data-k="name" value="${esc(t.name)}" placeholder="create_trello_card"></div>
        <div class="field"><label>Method</label><select data-k="method">${['POST', 'GET', 'PUT', 'PATCH', 'DELETE'].map(x => `<option ${x === t.method ? 'selected' : ''}>${x}</option>`).join('')}</select></div></div>
      <div class="field"><label>URL <span class="muted">(use {param} to insert a parameter)</span></label><input type="text" data-k="url" value="${esc(t.url)}" placeholder="https://hooks.zapier.com/hooks/catch/…"></div>
      <div class="field"><label>Description (tells the model when to use it)</label><input type="text" data-k="description" value="${esc(t.description)}" placeholder="Create a Trello card in the Inbox list"></div>
      <div class="field-row"><div class="field"><label>Parameters (JSON schema or {"name": {"type":"string"}})</label><textarea data-k="params" style="min-height:70px;font-family:var(--mono);font-size:12px">${esc(t.params || '')}</textarea></div>
        <div class="field"><label>Headers (JSON)</label><textarea data-k="headers" style="min-height:70px;font-family:var(--mono);font-size:12px" placeholder='{"Authorization": "Bearer …"}'>${esc(t.headers || '')}</textarea></div></div>
      <div style="display:flex;justify-content:space-between;align-items:center"><label class="check" style="margin:0"><input type="checkbox" data-k="confirm" ${t.confirm !== false ? 'checked' : ''}>Ask me before each call</label>
        <button class="btn sm danger" data-rm>${icon('trash', 14)}Remove</button></div></div>`).join('') || '<div class="empty" style="padding:20px">No tools yet.</div>';
    for (const item of $$('.webhook-item', el)) {
      const t = tools[+item.dataset.i];
      for (const inp of $$('[data-k]', item)) inp.oninput = inp.onchange = () => { t[inp.dataset.k] = inp.type === 'checkbox' ? inp.checked : inp.value; };
      $('[data-rm]', item).onclick = () => { tools.splice(+item.dataset.i, 1); draw(el); };
    }
  };
  modal({
    title: 'Custom webhooks & APIs', wide: true,
    body: `<p class="muted" style="margin-top:0">Each entry becomes a tool the assistant can call. Great with Zapier / Make / n8n / Power Automate webhooks or any REST API. Calls go through the local server.</p>
      <div id="wh-list"></div><button class="btn sm" data-add>${icon('plus', 14)}Add a tool</button>`,
    onMount: (el) => { draw(el); $('[data-add]', el).onclick = () => { tools.push({ name: '', method: 'POST', url: '', description: '', confirm: true, params: '{\n  "title": {"type": "string", "description": "Card title"}\n}' }); draw(el); }; },
    actions: [{ label: 'Cancel' }, { label: 'Save', primary: true, onClick: () => {
      for (const t of tools) {
        if (t.params) { try { JSON.parse(t.params); } catch { toast(`Parameters for "${t.name || 'tool'}" are not valid JSON`, 'err'); return false; } }
        if (t.headers) { try { JSON.parse(t.headers); } catch { toast(`Headers for "${t.name || 'tool'}" are not valid JSON`, 'err'); return false; } }
        if (t.confirm === undefined) t.confirm = true;
      }
      setConfig('webhooks', { tools: tools.filter(t => t.name && t.url) });
      if (tools.length) setEnabled('webhooks', true);
      toast('Webhook tools saved'); A.render();
    } }],
  });
}

/* ============================================================== right panel */
export function openPreview(id) { S.previewId = id; S.previewCustom = null; S.panelTab = 'preview'; app.classList.add('panel-open'); renderPanel(); A.renderTopbar(); }
export function openCustomPreview(title, html) { S.previewCustom = { title, html }; S.previewId = null; S.panelTab = 'preview'; app.classList.add('panel-open'); renderPanel(); A.renderTopbar(); }
export function renderPanel() {
  if (!app.classList.contains('panel-open')) return;
  $('#panel-close').innerHTML = icon('x');
  for (const b of $$('.panel-tabs button')) b.classList.toggle('active', b.dataset.tab === S.panelTab);
  const body = $('#panel-body');
  if (S.panelTab === 'files') {
    const chat = getChat();
    const group = (title, files, action = '') => `<div class="panel-group"><h5>${title}${action}</h5>${files.map(f => `<div class="kfile" data-id="${f.id}">${f.processing ? '<span class="spinner"></span>' : icon(kindIcon[f.kind] || 'file', 16)}<span class="n">${esc(f.name)}</span><span class="muted" style="font-size:12px">${fmtSize(f.size)}</span></div>`).join('') || '<div class="muted" style="font-size:13px;padding:4px 6px">None</div>'}</div>`;
    const pid = chat?.projectId || (S.view === 'project' ? S.projectId : S.draftProjectId);
    const p = getProject(pid);
    body.innerHTML = group('Attached to next message', S.pending, `<button class="btn sm" data-add>${icon('plus', 13)}Add</button>`)
      + (chat ? group('In this chat', chatFiles(chat)) : '')
      + (p ? group(`Project knowledge · ${esc(p.name)}`, projectFiles(p.id)) : '')
      + group(`Recent files · ${esc(getSpace().name)}`, S.files.filter(f => inSpace(f)).sort((a, b) => b.createdAt - a.createdAt).slice(0, 12));
    for (const k of $$('.kfile', body)) k.onclick = () => openPreview(k.dataset.id);
    $('[data-add]', body).onclick = () => A.pickFiles(attachFiles);
    return;
  }
  if (S.previewCustom) {
    body.innerHTML = `<div class="pv-title"><h3>${esc(S.previewCustom.title)}</h3><button class="btn sm" data-dl>${icon('download', 14)}</button></div><iframe class="pv-frame" sandbox="allow-scripts allow-modals allow-forms"></iframe>`;
    $('iframe', body).srcdoc = S.previewCustom.html;
    $('[data-dl]', body).onclick = () => download('preview.html', S.previewCustom.html, 'text/html');
    return;
  }
  const f = getFile(S.previewId);
  if (!f) { body.innerHTML = '<div class="empty">Select a file or a code preview to view it here.</div>'; return; }
  body.innerHTML = `<div class="pv-title">${icon(kindIcon[f.kind] || 'file', 18)}<h3 title="${esc(f.name)}">${esc(f.name)}</h3>
    <button class="icon-btn" data-attach title="Attach to next message">${icon('paperclip', 16)}</button>
    ${f.kind === 'pdf' ? `<button class="icon-btn" data-dxf title="Convert to DXF (for LibreCAD)">${icon('cube', 16)}</button>` : ''}
    ${/\.(xlsx|xlsm|xls|ods|csv|tsv)$/i.test(f.name) ? `<button class="icon-btn" data-grid title="Edit cells (saves a new version)">${icon('edit', 16)}</button>` : ''}
    <button class="icon-btn" data-dl title="Download">${icon('download', 16)}</button></div><div class="pv"></div>`;
  $('[data-attach]', body).onclick = () => { if (S.pending.includes(f)) return toast('Already attached'); attachExisting(f); };
  $('[data-grid]', body)?.addEventListener('click', () => import('./spreadsheets.js').then(m => m.openGrid(f)).catch(e => toast(e.message, 'err')));
  $('[data-dxf]', body)?.addEventListener('click', () => import('./pdf2dxf.js').then(m => m.openConverter(f)).catch(e => toast(e.message, 'err')));
  $('[data-dl]', body).onclick = async () => { const b = await getFileBlob(f); b ? download(f.name, b) : download(f.name + '.txt', f.text); };
  if (f.processing) { $('.pv', body).innerHTML = '<div style="display:flex;gap:8px;align-items:center" class="muted"><span class="spinner"></span>Reading file…</div>'; return; }
  renderPreview(f, $('.pv', body), { sanitize, highlight, getBlob: getFileBlob });
}
