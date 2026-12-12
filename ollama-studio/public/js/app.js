// Ollama Studio — main: routing, sidebar, sync with the server, starter content, keyboard shortcuts.
import { db, uid } from './db.js';
import { Ollama } from './ollama.js';
import { icon } from './icons.js';
import { processFile, esc } from './files.js';
import { TTS, STT } from './speech.js';
import { applyAppearance, getLogo, resetLogo } from './appearance.js';
import { getPluginsState, setPluginsState, initPlugins } from './plugins.js';
import { $, $$, toast, closeMenu, openMenu } from './ui.js';
import { S, A, settings, saveSettings, COLLECTIONS, DEFAULT_SPACES, save, remove, getChat, getProject, getSpace, setSpace, spaces, spaceOf, inSpace, getRec, caps } from './state.js';
import * as org from './org.js';
import * as chat from './chat.js';
import * as pages from './pages.js';
import * as notes from './notes.js';
import * as tasks from './tasks.js';
import * as prompts from './prompts.js';
import * as assistants from './assistants.js';
import * as templates from './templates.js';
import { openPalette } from './palette.js';
import * as meetings from './meetings.js';
import * as boards from './boards.js';
import * as memory from './memory.js';
import { renderCompare } from './compare.js';
import * as security from './security.js';
import * as sheets from './spreadsheets.js';
import { openSettings, backupNow } from './settings.js';

const app = $('#app');
const APP_VERSION = '2.5.0'; // must match VERSION in config.py
const api = new Ollama(() => settings.baseUrl);
const tts = new TTS(() => settings);
const stt = new STT(() => settings);
tts.onstate = (on) => chat.onSpeakingChange(on);

/* ============================================================== hooks shared with every module */
Object.assign(A, {
  api, tts, stt, settings, caps, getLogo, keepAlive: chat.keepAlive,
  render, renderSidebar, renderTopbar, navigate, pushMeta, pickFiles, ensureSpace,
  renderPanel: pages.renderPanel, openPreview: pages.openPreview, openCustomPreview: pages.openCustomPreview,
  updateComposer: chat.updateComposer, currentModel: chat.currentModel, toggleVoiceMode: chat.toggleVoiceMode,
  createProject: pages.createProject, createProjectFlow: pages.createProjectFlow, uploadTo: (target) => pickFiles((f) => pages.addFilesTo(f, { projectId: null, chatId: null, ...target })),
  newNote: notes.newNote, newTask: tasks.newTask, openTask: tasks.openTask, toggleTask: tasks.toggleTask, tasksFromChecklist: tasks.tasksFromChecklist,
  quickTask: async (text) => { if (!text) return tasks.newTask(); const t = tasks.parseQuick(text); await save('tasks', { id: uid(), ...t, done: false, notes: '' }); toast(`Task added: ${t.title}${t.due ? ' · due ' + t.due : ''}`, '', { label: 'Open tasks', onClick: () => navigate('#/tasks') }); render(); },
  extractTasksCurrent: () => (getChat() ? tasks.extractTasks(getChat()) : toast('Open a chat first')),
  templateMenu: templates.templateMenu, saveAsTemplate: templates.saveAsTemplate,
  createFolder: org.createFolder, editSmartFolder: org.editSmartFolder, editAssistant: assistants.editAssistant, editPrompt: prompts.editPrompt,
  openSettings, backupNow, checkConnection, loadModels,
  removeRec: remove, deleteItems, askAbout, startWithAssistant,
  onSpaceChange: () => chat.updateComposer(),
  syncPull: () => syncPull(), attachFiles: (f) => chat.attachFiles(f), memoryContext: memory.memoryContext,
  securitySettings: security.securitySettings,
  newBoard: boards.newBoard, importMeeting: meetings.importMeeting, readaiSetup: meetings.readaiSetup,
});

/* ============================================================== routing */
const PAGES = ['projects', 'files', 'models', 'chats', 'connectors', 'notes', 'tasks', 'prompts', 'assistants', 'templates', 'meetings', 'boards', 'memory', 'compare', 'security'];
export function navigate(hash) { if (location.hash !== hash) location.hash = hash; else route(); }
function route() {
  const [, view = 'new', id] = location.hash.split('/');
  closeMenu();
  S.selected.clear();
  if (!(view === 'board' && id === S.itemId)) boards.cleanupBoard();
  const ensure = (store, x) => { if (x) ensureSpace(x); return x; };
  if (view === 'chat' && ensure('chats', getChat(id))) { S.view = 'chat'; S.chatId = id; S.draftProjectId = null; }
  else if (view === 'project' && ensure('projects', getProject(id))) { S.view = 'project'; S.projectId = id; S.chatId = null; S.draftProjectId = id; }
  else if (['note', 'folder', 'smart', 'search', 'meeting', 'board'].includes(view) && id) { S.view = view; S.itemId = id; S.chatId = null; }
  else if (PAGES.includes(view)) { S.view = view; S.chatId = null; }
  else { S.view = 'chat'; S.chatId = null; S.draftProjectId = view === 'new' && id && getProject(id) ? id : null; }
  if (S.view !== 'folder' && S.view !== 'chat') S.draftFolderId = null;
  if (S.view === 'folder') S.draftFolderId = S.itemId;
  if (innerWidth < 760) app.classList.add('sb-collapsed');
  render();
  $('#view').scrollTop = 0;
}
/** Opening something from another space switches to that space (so nothing ever shows mixed). */
function ensureSpace(x) {
  if (x && x.spaceId !== 'all' && spaceOf(x) !== S.spaceId) { setSpace(spaceOf(x)); toast(`Switched to ${getSpace().name}`); }
}

/* ============================================================== sidebar & topbar */
function renderSidebar() {
  $('#sb-toggle').innerHTML = icon('sidebar');
  $('#sb-open').innerHTML = icon('sidebar');
  $('.brand .logo').innerHTML = `<img src="${esc(getLogo())}" width="22" height="22" alt="" style="display:block;border-radius:50%">`;
  $('.brand-name').textContent = settings.appName || 'Ollama Studio';
  $('#sb-space').innerHTML = org.spaceSwitcherHTML();
  $('#space-switch').onclick = (e) => org.openSpaceMenu(e.currentTarget);
  $('#sb-search').innerHTML = `${icon('search', 15)}<span>Search</span><kbd>Ctrl K</kbd>`;
  $('#new-chat').innerHTML = `<span class="plus">${icon('plus', 16)}</span>New chat`;
  const due = tasks.dueSoonCount();
  const nav = [['chats', 'chat', 'Chats'], ['projects', 'folder', 'Projects'], ['notes', 'note', 'Notes'], ['tasks', 'task', 'Tasks', due], ['meetings', 'meeting', 'Meetings'], ['boards', 'board', 'Whiteboards'], ['files', 'files', 'Files']];
  const more = [['assistants', 'bot', 'Assistants'], ['prompts', 'slash', 'Prompts'], ['templates', 'layout', 'Templates'], ['memory', 'brain', 'Memory'], ['compare', 'columns', 'Compare models'], ['security', 'shield', 'Security', S.securityRisks], ['models', 'cpu', 'Models'], ['connectors', 'plug', 'Connectors']];
  const btn = ([v, ic, label, badge]) => `<button data-view="${v}" class="nav-item ${S.view === v || (v === 'projects' && S.view === 'project') || (v === 'notes' && S.view === 'note') || (v === 'meetings' && S.view === 'meeting') || (v === 'boards' && S.view === 'board') ? 'active' : ''}">${icon(ic)}${label}${badge ? `<span class="nav-badge" title="${v === 'security' ? 'Security risks found' : 'Due today or overdue'}">${badge}</span>` : ''}</button>`;
  const moreOpen = localStorage.getItem('fs.moreNav') === '1' || ['memory', 'compare', 'security', 'models', 'connectors', 'assistants', 'prompts', 'templates'].includes(S.view);
  $('#sb-nav').innerHTML = nav.map(btn).join('') + `<button class="sb-more" data-more-toggle>${icon(moreOpen ? 'down' : 'right', 12)}More</button>${moreOpen ? `<div class="nav-more">${more.map(btn).join('')}</div>` : ''}`;
  for (const b of $$('#sb-nav [data-view]')) b.onclick = () => navigate('#/' + b.dataset.view);
  $('[data-more-toggle]').onclick = () => { localStorage.setItem('fs.moreNav', moreOpen ? '0' : '1'); renderSidebar(); };
  $('#open-settings').innerHTML = icon('settings') + 'Settings';
  const recents = S.chats.filter(c => inSpace(c) && !c.archived && !c.pinned).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 40);
  $('#sb-scroll').innerHTML = org.sidebarOrgHTML() + `<div class="sb-section"><div class="sb-label">Recent chats</div>${recents.map(c => `<div class="chat-item ${c.id === S.chatId ? 'active' : ''}" data-id="${c.id}">
      ${c.projectId ? '<span class="proj-dot" title="In a project"></span>' : ''}${c.color ? `<span class="cdot" style="background:${esc(c.color)}"></span>` : ''}<span class="t">${esc(c.title)}</span>
      ${S.gen?.chatId === c.id ? '<span class="spinner"></span>' : ''}
      <button class="more" data-more="${c.id}">${icon('dots', 16)}</button></div>`).join('') || '<div class="sb-empty">No chats yet</div>'}</div>`;
  org.bindSidebarOrg($('#sb-scroll'));
  for (const el of $$('#sb-scroll .chat-item[data-id]')) {
    el.onclick = () => navigate('#/chat/' + el.dataset.id);
    $('.more', el).onclick = (e) => { e.stopPropagation(); chat.chatMenu(e.currentTarget, getChat(el.dataset.id)); };
  }
  document.documentElement.style.setProperty('--space', getSpace().color);
}
function renderTopbar() {
  const t = $('#top-title');
  const c = getChat();
  $('#chat-menu-btn').innerHTML = icon('dots');
  $('#panel-toggle').innerHTML = icon('panel');
  $('#panel-toggle').classList.toggle('on', app.classList.contains('panel-open'));
  $('#chat-menu-btn').hidden = !(S.view === 'chat' && c);
  const sp = getSpace();
  const spaceChip = `<button class="space-chip top" style="--sc:${esc(sp.color)}" data-sp title="Switch space">${esc(sp.name)}</button>`;
  if (S.view === 'chat' && c) {
    const p = getProject(c.projectId);
    const f = getRec('folders', c.folderId);
    t.innerHTML = `${spaceChip}${p ? `<button class="proj-chip" data-proj>${icon('folder', 14)}${esc(p.name)}</button><span class="muted">/</span>` : f ? `<button class="proj-chip" data-folder>${icon('folder', 14)}${esc(f.name)}</button><span class="muted">/</span>` : ''}<button class="title-btn">${esc(c.title)}</button>${(c.tags || []).map(x => org.tagChip(x)).join('')}`;
    $('.title-btn', t).onclick = () => chat.renameChat(c);
    $('[data-proj]', t)?.addEventListener('click', () => navigate('#/project/' + p.id));
    $('[data-folder]', t)?.addEventListener('click', () => navigate('#/folder/' + f.id));
  } else if (S.view === 'chat' && S.draftProjectId) {
    const p = getProject(S.draftProjectId);
    t.innerHTML = `${spaceChip}<button class="proj-chip" data-proj>${icon('folder', 14)}${esc(p.name)}</button>`;
    $('[data-proj]', t).onclick = () => navigate('#/project/' + p.id);
  } else t.innerHTML = spaceChip;
  $('[data-sp]', t).onclick = (e) => org.openSpaceMenu(e.currentTarget);
}

/* ============================================================== render */
function render() {
  renderSidebar();
  renderTopbar();
  const v = $('#view');
  const views = {
    chat: chat.renderChat, chats: chat.renderChatsPage, projects: pages.renderProjects, project: pages.renderProject, files: pages.renderFilesPage,
    models: pages.renderModels, connectors: pages.renderConnectors, notes: notes.renderNotes, note: notes.renderNote, tasks: tasks.renderTasks,
    prompts: prompts.renderPrompts, assistants: assistants.renderAssistants, templates: templates.renderTemplates,
    folder: org.renderFolder, smart: org.renderSmart, search: org.renderSearch,
    meetings: meetings.renderMeetings, meeting: meetings.renderMeeting, boards: boards.renderBoards, board: boards.renderBoard, memory: memory.renderMemory, compare: renderCompare, security: security.renderSecurity,
  };
  (views[S.view] || chat.renderChat)(v);
  org.renderBulkBar();
  pages.renderPanel();
}

/* ============================================================== cross-module actions */
async function deleteItems(store, items) {
  const fn = { chats: chat.deleteChats, projects: pages.deleteProjects, notes: notes.deleteNotes, tasks: tasks.deleteTasks, files: pages.deleteFiles, meetings: meetings.deleteMeetings, canvases: boards.deleteBoards }[store];
  if (!fn) return;
  const ok = await fn(items);
  if (ok) { for (const x of items) S.selected.delete(store + ':' + x.id); if (store === 'notes' && S.view === 'note') navigate('#/notes'); else if (store === 'meetings' && S.view === 'meeting') navigate('#/meetings'); else if (store === 'canvases' && S.view === 'board') navigate('#/boards'); else render(); }
}
function askAbout(kind, x) {
  S.draftContext = kind === 'note' ? `The user is asking about their note "${x.title}":\n\n<note>\n${x.body}\n</note>` : kind === 'meeting' ? meetings.meetingContext(x) : '';
  S.draft = ''; S.draftFolderId = x.folderId || null;
  navigate('#/new');
  toast(`Ask anything about “${x.title || 'this note'}”`);
  if (kind === 'meeting') S.draft = 'Summarize the decisions and next steps from this meeting.';
}
function startWithAssistant(id) {
  const a = assistants.getAssistant(id);
  S.draftAssistantId = id; S.draftModel = a?.model || null;
  navigate('#/new');
}

/** Functions the built-in "Tasks & notes" connector calls. */
const orgTools = {
  listTasks({ status = 'open', due_before, query } = {}) {
    const list = S.tasks.filter(t => inSpace(t) && !t.archived && (status === 'all' || (status === 'done' ? t.done : !t.done)) && (!due_before || (t.due && t.due <= due_before)) && (!query || (t.title + ' ' + (t.notes || '')).toLowerCase().includes(String(query).toLowerCase())));
    return list.slice(0, 60).map(t => `- [${t.done ? 'x' : ' '}] ${t.title}${t.due ? ` (due ${t.due})` : ''}${t.priority && t.priority !== 'none' ? ` !${t.priority}` : ''}${getProject(t.projectId) ? ` [project: ${getProject(t.projectId).name}]` : ''}`).join('\n') || 'No matching tasks.';
  },
  async createTask(a, o = {}) {
    const c = o.chat;
    const t = await save('tasks', { id: uid(), title: String(a.title).slice(0, 200), due: a.due || '', priority: a.priority || 'none', notes: a.notes || '', done: false, tags: [...(c?.tags || [])], projectId: c?.projectId || null, source: c ? { type: 'chat', id: c.id } : null });
    renderSidebar();
    return `Task created: "${t.title}"${t.due ? ` due ${t.due}` : ''}.`;
  },
  searchNotes({ query }) {
    const q = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
    const hits = S.notes.filter(n => inSpace(n) && q.every(w => (n.title + '\n' + n.body).toLowerCase().includes(w))).slice(0, 12);
    return hits.map(n => { const i = n.body.toLowerCase().indexOf(q[0] || ''); return `- "${n.title || 'Untitled'}" (id ${n.id}): ${n.body.slice(Math.max(0, i - 60), i + 160).replace(/\s+/g, ' ')}`; }).join('\n') || 'No notes matched.';
  },
  readNote({ id }) {
    const n = S.notes.find(n => inSpace(n) && (n.id === id || n.title.toLowerCase() === String(id).toLowerCase()));
    return n ? `# ${n.title}\n\n${n.body}`.slice(0, 40000) : 'Note not found.';
  },
  async createNote(a, o = {}) {
    const c = o.chat;
    const n = await save('notes', { id: uid(), title: String(a.title).slice(0, 200), body: a.body || '', tags: [...(c?.tags || [])], projectId: c?.projectId || null, folderId: c?.folderId || null, source: c ? { type: 'chat', id: c.id } : null });
    return `Note saved: "${n.title}".`;
  },
};

/* ============================================================== helpers */
function pickFiles(cb) {
  const inp = $('#file-input');
  inp.value = '';
  inp.onchange = () => { const files = [...inp.files]; if (files.length) cb(files); };
  inp.click();
}

/* ============================================================== data sync */
const DEVICE_KEYS = ['baseUrl', 'ttsVoice', 'sttEngine'];
async function loadData() {
  const snap = await db.changes(0);
  S.seq = snap.seq; S.epoch = snap.epoch;
  for (const c of COLLECTIONS) S[c] = [];
  for (const c of snap.changes) applyChange(c);
}
function applyChange(c) {
  if (c.store === 'meta') {
    if (c.deleted) return false;
    (S.metaSeen ||= {})[c.id] = true;
    if (c.id === 'settings') { for (const [k, v] of Object.entries(c.doc.values || {})) if (!DEVICE_KEYS.includes(k)) settings[k] = v; localStorage.setItem('fs.settings', JSON.stringify(settings)); applyAppearance(settings); }
    if (c.id === 'logo') { if (c.doc.data) localStorage.setItem('fs.logo', c.doc.data); else resetLogo(); applyAppearance(settings); }
    if (c.id === 'plugins') setPluginsState(c.doc.state || {});
    return true;
  }
  const list = S[c.store]; if (!list) return false;
  if (c.store === 'chats' && S.gen?.chatId === c.id) return false; // never clobber a reply being written here
  const i = list.findIndex(x => x.id === c.id);
  if (c.deleted) { if (i >= 0) list.splice(i, 1); }
  else if (i >= 0) { const keep = list[i].data; list[i] = c.doc; if (keep && c.doc.blobId) list[i].data = keep; }
  else list.push(c.doc);
  return true;
}
let syncing = false;
async function syncPull() {
  if (syncing) return;
  syncing = true;
  try {
    const r = await db.changes(S.seq || 0);
    if (S.epoch && r.epoch !== S.epoch) { toast('Data was restored from a backup — reloading…'); setTimeout(() => location.reload(), 800); return; }
    let any = false;
    for (const c of r.changes) { if (db.isOwn(c.seq)) continue; any = true; applyChange(c); }
    S.seq = Math.max(S.seq || 0, r.seq);
    if (any) {
      const busy = S.gen || S.editingId || S.view === 'board' || $('.modal-back') || document.activeElement?.closest?.('.note-page, .page .searchbox, .quick-add, .composer');
      if (!busy) render(); else { renderSidebar(); renderTopbar(); }
      if (S.chatId && !getChat()) navigate('#/new');
    }
    S.syncError = false;
  } catch (e) { if (!S.syncError) console.warn('sync', e); S.syncError = true; }
  syncing = false;
}
const metaTimers = {};
function pushMeta(id) {
  clearTimeout(metaTimers[id]);
  metaTimers[id] = setTimeout(() => {
    let doc;
    if (id === 'settings') doc = { id, values: Object.fromEntries(Object.entries(settings).filter(([k]) => !DEVICE_KEYS.includes(k))) };
    if (id === 'logo') doc = { id, data: localStorage.getItem('fs.logo') || null };
    if (id === 'plugins') doc = { id, state: getPluginsState() };
    db.put('meta', doc).catch(e => toast('Could not save to the server: ' + e.message, 'err'));
  }, 400);
}
/** Starter content, created once: Personal & Business spaces, templates, prompts, assistants. */
async function seed() {
  if (S.metaSeen?.seeded) return;
  if (!S.spaces.length) for (const sp of DEFAULT_SPACES) await save('spaces', { ...sp });
  for (const [store, list] of Object.entries(templates.SEED)) for (const rec of list) if (!getRec(store, rec.id)) await save(store, { tags: [], ...rec });
  await db.put('meta', { id: 'seeded', at: Date.now() });
}

/** After an update, the browser can have the new app while the old server is still running: say so plainly. */
async function checkServerVersion() {
  let v = null;
  try { const r = await fetch('api/info'); v = (await r.json()).version; } catch {}
  if (v === APP_VERSION) return;
  const b = document.createElement('div');
  b.className = 'pv-note err'; b.style.cssText = 'margin:8px 16px';
  b.innerHTML = `<b>Ollama Studio was updated, but the old version is still running${v ? ` (${esc(v)})` : ''}.</b> Restart it to finish: close its black window and run <code>start.bat</code>, or if it starts automatically, sign out of Windows and back in. Then reload this page (Ctrl+F5).`;
  $('#main').insertBefore(b, $('#view'));
}

/* ============================================================== Ollama connection */
async function checkConnection() {
  const c = $('#conn');
  try {
    const v = await api.version();
    const was = S.connected;
    S.connected = true;
    c.className = 'conn ok'; $('.conn-text', c).textContent = `Ollama ${v.version}`;
    $('#banner').hidden = true;
    if (was !== true) loadModels(true);
  } catch (e) {
    S.connected = false;
    c.className = 'conn err'; $('.conn-text', c).textContent = 'Ollama offline';
    const b = $('#banner');
    b.hidden = false;
    b.innerHTML = `<b>Ollama isn't answering.</b> Your notes, tasks and files still work; chatting needs Ollama. Make sure the Ollama app is running on this computer. <a href="#" data-retry>Try again</a>`;
    $('[data-retry]', b).onclick = (ev) => { ev.preventDefault(); checkConnection(); };
  }
}
async function loadModels(force = false) {
  try {
    const [tagsR, ps] = await Promise.all([api.tags(), api.ps().catch(() => ({ models: [] }))]);
    S.models = (tagsR.models || []).sort((a, b) => a.name.localeCompare(b.name));
    S.running = ps.models || [];
    await Promise.all(S.models.map(async (m) => {
      if (S.caps[m.name] && !force) return;
      try {
        const i = await api.show(m.name);
        const cp = i.capabilities || [];
        const fam = [m.details?.family, ...(m.details?.families || [])].join(' ');
        const ctxKey = Object.keys(i.model_info || {}).find(k => k.endsWith('.context_length'));
        S.caps[m.name] = {
          vision: cp.includes('vision') || /clip|mllama/.test(fam), thinking: cp.includes('thinking'), tools: cp.includes('tools'),
          embeddingOnly: cp.length ? (cp.includes('embedding') && !cp.includes('completion')) : /bert|embed/.test(fam + m.name),
          ctx: ctxKey ? i.model_info[ctxKey] : null,
        };
      } catch { S.caps[m.name] = {}; }
    }));
    const usable = S.models.filter(m => !caps(m.name).embeddingOnly);
    if (!usable.find(m => m.name === settings.model) && usable.length) { settings.model = usable[0].name; saveSettings(); }
  } catch (e) { console.warn(e); }
  if (S.view === 'models') pages.renderModels($('#view'));
  chat.updateComposer();
}

/* ============================================================== global UI */
function bindGlobal() {
  $('#new-chat').onclick = () => { S.draft = ''; S.draftAssistantId = null; S.draftModel = null; navigate('#/new'); };
  $('#sb-search').onclick = () => openPalette();
  $('#open-settings').onclick = () => openSettings();
  $('#sb-toggle').onclick = $('#sb-open').onclick = () => app.classList.toggle('sb-collapsed');
  $('#scrim').onclick = () => app.classList.add('sb-collapsed');
  $('#panel-toggle').onclick = () => { app.classList.toggle('panel-open'); pages.renderPanel(); renderTopbar(); };
  $('#panel-close').onclick = () => { app.classList.remove('panel-open'); renderTopbar(); };
  for (const b of $$('.panel-tabs button')) b.onclick = () => { S.panelTab = b.dataset.tab; pages.renderPanel(); };
  $('#chat-menu-btn').onclick = (e) => getChat() && chat.chatMenu(e.currentTarget, getChat());
  window.addEventListener('hashchange', route);

  const main = $('#main'); let depth = 0;
  main.addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) { depth++; main.classList.add('dragging'); } });
  main.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; main.classList.remove('dragging'); } });
  main.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
  main.addEventListener('drop', (e) => {
    e.preventDefault(); depth = 0; main.classList.remove('dragging');
    const files = [...(e.dataTransfer?.files || [])]; if (!files.length) return;
    if (S.view === 'project') pages.addFilesTo(files, { projectId: S.projectId, chatId: null });
    else if (S.view === 'files') pages.addFilesTo(files, { projectId: null, chatId: null });
    else if (S.view === 'folder') pages.addFilesTo(files, { projectId: null, chatId: null, folderId: S.itemId });
    else { if (S.view !== 'chat') navigate('#/new'); chat.attachFiles(files); }
  });

  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape') { if (!$('#menu').hidden) return closeMenu(); if (S.gen) return chat.stopGeneration(); if (tts.active) return tts.stop(); if (S.selected.size && !$('.modal-back')) { S.selected.clear(); render(); } }
    if (mod && e.shiftKey && e.key.toLowerCase() === 'o') { e.preventDefault(); S.draft = ''; navigate('#/new'); }
    else if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
    else if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); app.classList.toggle('sb-collapsed'); }
    else if (mod && e.key === '.') { e.preventDefault(); $('#panel-toggle').click(); }
    else if (mod && e.key.toLowerCase() === 'u') { e.preventDefault(); pickFiles(chat.attachFiles); }
  });
  window.addEventListener('beforeunload', (e) => { if (S.gen) { e.preventDefault(); e.returnValue = ''; } });
}

async function boot() {
  applyAppearance(settings);
  setSpace(S.spaceId);
  initPlugins({ getFiles: () => S.files.filter(f => inSpace(f)), processFile, toast, onChange: () => pushMeta('plugins'), space: () => S.spaceId, org: orgTools,
    meet: meetings.meetingTools, remember: (text, chat) => memory.addMemory(text, chat ? { type: 'chat', id: chat.id } : null).then(() => `Saved to memory: "${text}"`),
    readaiSetup: meetings.readaiSetup, security: security.securityTools, sheetDefs: sheets.SHEET_TOOL_DEFS, securitySettings: security.securitySettings, telegramSetup: () => import('./telegram.js').then(m => m.telegramSetup()) });
  bindGlobal();
  try { await loadData(); } catch (e) {
    $('#view').innerHTML = `<div class="page"><div class="empty">Can't load your data from the Ollama Studio server: ${esc(e.message)}<br>Make sure Ollama Studio is running (start.bat), then reload this page.</div></div>`;
    return;
  }
  await seed().catch(e => console.warn('seed', e));
  await security.ensureAssistant().catch(e => console.warn('security seed', e));
  await sheets.ensureAssistant(db).catch(e => console.warn('sheets seed', e));
  security.loadRiskCount().then(() => renderSidebar());
  if (!spaces().find(s => s.id === S.spaceId)) setSpace(spaces()[0].id); else setSpace(S.spaceId);
  if (!localStorage.getItem('fs.migrated')) {
    if (!S.metaSeen?.settings && localStorage.getItem('fs.settings')) pushMeta('settings');
    localStorage.setItem('fs.migrated', '1');
  }
  if (innerWidth < 760) app.classList.add('sb-collapsed');
  route();
  setInterval(syncPull, 4000);
  window.addEventListener('focus', syncPull);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncPull(); });
  checkServerVersion();
  await checkConnection();
  setInterval(checkConnection, 20000);
  setInterval(() => { if (S.connected) api.ps().then(r => { S.running = r.models || []; }).catch(() => {}); }, 30000);
}
boot();
