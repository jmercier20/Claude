import { db, uid, getFileBlob, readLegacy } from './db.js';
import { Ollama } from './ollama.js';
import { icon } from './icons.js';
import { processFile, renderPreview, kindIcon, esc, fmtSize } from './files.js';
import { TTS, STT } from './speech.js';
import { APPEARANCE_DEFAULTS, applyAppearance, appearanceHTML, getLogo, setLogoFromFile, resetLogo, THEMES } from './appearance.js';
import { getPluginsState, setPluginsState, PLUGINS, pState, setEnabled, setConfig, initPlugins, activeTools, enabledPlugins, getPlugin } from './plugins.js';

/* ============================================================== settings & state */
const DEFAULTS = {
  baseUrl: 'ollama', model: '', userName: '', systemPrompt: '',
  temperature: 0.7, topP: 0.9, topK: 40, numCtx: 8192, repeatPenalty: 1.1, numPredict: -1, seed: '', keepAlive: '5m',
  think: true, autoTitle: true, maxFileChars: 80000, sendDate: true,
  ttsVoice: '', ttsRate: 1, ttsPitch: 1, ttsAuto: false, sttEngine: 'auto', sttLang: navigator.language || 'en-US',
  ...APPEARANCE_DEFAULTS,
};
const settings = { ...DEFAULTS, ...safeJSON(localStorage.getItem('os.settings')) };
function safeJSON(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }
const saveSettings = () => { localStorage.setItem('os.settings', JSON.stringify(settings)); pushMeta('settings'); };

const api = new Ollama(() => settings.baseUrl);
const tts = new TTS(() => settings);
const stt = new STT(() => settings);

const S = {
  chats: [], projects: [], files: [], models: [], caps: {}, running: [],
  view: 'chat', chatId: null, projectId: null, draftProjectId: null,
  pending: [], draft: '', gen: null, editingId: null,
  panelTab: 'files', previewId: null, previewCustom: null,
  voiceMode: false, voiceStatus: '', dictating: false, speakingId: null,
  thinkOpen: new Map(),
  fileFilter: 'all', fileSearch: '', chatSearch: '', connected: null, pulls: {},
};

const logoImg = (size) => `<img src="${esc(getLogo())}" width="${size}" height="${size}" alt="" style="display:block;border-radius:50%">`;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const app = $('#app');
const getChat = (id = S.chatId) => S.chats.find(c => c.id === id);
const getProject = (id) => S.projects.find(p => p.id === id);
const getFile = (id) => S.files.find(f => f.id === id) || S.pending.find(f => f.id === id);
const projectFiles = (pid) => S.files.filter(f => f.projectId === pid && !f.chatId);
const chatFiles = (chat) => (chat?.messages || []).flatMap(m => m.fileIds || []).map(getFile).filter(Boolean);
const caps = (m) => S.caps[m] || {};
const tokens = (n) => Math.ceil(n / 4);
const keepAlive = () => (settings.keepAlive === '-1' ? -1 : settings.keepAlive === '0' ? 0 : settings.keepAlive || '5m');

/* ============================================================== utilities */
function toast(msg, type = '') {
  const t = document.createElement('div');
  t.className = 'toast ' + type; t.textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), type === 'err' ? 5000 : 2600);
}
function timeAgo(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  if (s < 86400 * 7) return Math.floor(s / 86400) + 'd ago';
  return new Date(ts).toLocaleDateString();
}
function download(name, content, type = 'text/plain') {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function copyText(text, btn) {
  try { await navigator.clipboard.writeText(text); }
  catch { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
  if (btn) { const old = btn.innerHTML; btn.innerHTML = icon('check', 16); setTimeout(() => (btn.innerHTML = old), 1200); }
}
function greeting() {
  const h = new Date().getHours();
  const g = h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  if (settings.greetingText) return esc(settings.greetingText.replace(/\{name\}/g, settings.userName || '').replace(/,\s*$/, ''));
  return settings.userName ? `${g}, ${esc(settings.userName)}` : g;
}
const fmtBytes = (b) => b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : (b / 1e6).toFixed(0) + ' MB';

/* ============================================================== markdown */
marked.setOptions({ gfm: true, breaks: false });
const sanitize = (html) => DOMPurify.sanitize(html, { ADD_ATTR: ['target'] });
const renderMD = (md) => sanitize(marked.parse(md || ''));
function highlight(code, lang) {
  try { if (lang && hljs.getLanguage(lang)) code.innerHTML = hljs.highlight(code.textContent, { language: lang }).value; else hljs.highlightElement(code); code.classList.add('hljs'); } catch {}
}
const EXT_FOR = { javascript: 'js', js: 'js', typescript: 'ts', python: 'py', py: 'py', html: 'html', css: 'css', json: 'json', bash: 'sh', sh: 'sh', shell: 'sh', java: 'java', c: 'c', cpp: 'cpp', csharp: 'cs', go: 'go', rust: 'rs', ruby: 'rb', php: 'php', sql: 'sql', yaml: 'yml', xml: 'xml', svg: 'svg', markdown: 'md', csv: 'csv' };
function enhanceCode(root, final) {
  for (const pre of $$('pre', root)) {
    if (pre.parentElement.classList.contains('cb-body')) continue;
    const code = $('code', pre); if (!code) continue;
    const lang = ((code.className.match(/language-([\w+#-]+)/) || [])[1] || '').toLowerCase();
    const box = document.createElement('div'); box.className = 'codeblock';
    const previewable = ['html', 'svg', 'xml'].includes(lang) || /^\s*<(!doctype|html|svg)/i.test(code.textContent);
    box.innerHTML = `<div class="cb-head"><span>${esc(lang || 'code')}</span><div>
      ${previewable ? `<button class="cb-btn" data-cb="preview">${icon('eye', 14)}Preview</button>` : ''}
      <button class="cb-btn" data-cb="download">${icon('download', 14)}</button>
      <button class="cb-btn" data-cb="copy">${icon('copy', 14)}Copy</button></div></div><div class="cb-body"></div>`;
    pre.replaceWith(box); $('.cb-body', box).appendChild(pre);
    if (final !== false) highlight(code, lang);
    box.querySelector('[data-cb=copy]').onclick = (e) => copyText(code.textContent, e.currentTarget);
    box.querySelector('[data-cb=download]').onclick = () => download(`snippet.${EXT_FOR[lang] || lang || 'txt'}`, code.textContent);
    const pv = box.querySelector('[data-cb=preview]');
    if (pv) pv.onclick = () => openCustomPreview(lang === 'svg' ? 'SVG preview' : 'HTML preview', code.textContent);
  }
  for (const a of $$('a', root)) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
}
/** Separate reasoning from the answer: Ollama's `thinking` field or inline <think> tags. */
function splitThink(m) {
  let thinking = m.thinking || '', content = m.content || '', open = false;
  const r = content.match(/^\s*<think>([\s\S]*?)(<\/think>|$)/);
  if (r) { thinking += r[1]; content = content.slice(r[0].length); open = !r[2]; }
  return { thinking: thinking.trim(), content: content.replace(/^\s+/, ''), open };
}

/* ============================================================== menus & modals */
let menuCleanup = null;
function openMenu(anchor, items, { align = 'left', above = false } = {}) {
  closeMenu();
  const m = $('#menu');
  m.innerHTML = '';
  for (const it of items) {
    if (it === 'sep') { m.insertAdjacentHTML('beforeend', '<div class="sep"></div>'); continue; }
    if (it.header) { m.insertAdjacentHTML('beforeend', `<div class="mlabel">${esc(it.header)}</div>`); continue; }
    const b = document.createElement('button');
    if (it.danger) b.classList.add('danger'); if (it.sel) b.classList.add('sel');
    b.innerHTML = `${it.icon ? icon(it.icon, 16) : ''}<div class="mi-main"><div>${it.html || esc(it.label)}</div>${it.sub ? `<div class="sub">${it.sub}</div>` : ''}</div>${it.sel ? icon('check', 16) : ''}`;
    b.onclick = (e) => { e.stopPropagation(); closeMenu(); it.onClick?.(); };
    m.appendChild(b);
  }
  m.hidden = false;
  const r = anchor.getBoundingClientRect(); const mr = m.getBoundingClientRect();
  let left = align === 'right' ? r.right - mr.width : r.left;
  let top = above || r.bottom + mr.height > innerHeight - 8 ? r.top - mr.height - 6 : r.bottom + 6;
  m.style.left = Math.max(8, Math.min(left, innerWidth - mr.width - 8)) + 'px';
  m.style.top = Math.max(8, top) + 'px';
  const off = (e) => { if (!m.contains(e.target)) closeMenu(); };
  setTimeout(() => document.addEventListener('mousedown', off), 0);
  menuCleanup = () => document.removeEventListener('mousedown', off);
}
function closeMenu() { $('#menu').hidden = true; menuCleanup?.(); menuCleanup = null; }

function modal({ title, body, actions = [], wide = false, onMount }) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal ${wide ? 'wide' : ''}"><div class="modal-head"><h2>${esc(title)}</h2><button class="icon-btn" data-x>${icon('x')}</button></div>
    <div class="modal-body">${body}</div>${actions.length ? '<div class="modal-foot"></div>' : ''}</div>`;
  const close = () => { back.remove(); document.removeEventListener('keydown', key); };
  const key = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', key);
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  $('[data-x]', back).onclick = close;
  const foot = $('.modal-foot', back);
  for (const a of actions) {
    const b = document.createElement('button');
    b.className = 'btn ' + (a.primary ? 'primary' : '') + (a.danger ? ' danger' : '');
    b.textContent = a.label;
    b.onclick = async () => { const r = await a.onClick?.(back); if (r !== false) close(); };
    foot.appendChild(b);
  }
  $('#modal-root').appendChild(back);
  onMount?.(back, close);
  setTimeout(() => $('input,textarea', back)?.focus(), 30);
  return { el: back, close };
}
function promptModal(title, label, value = '', { multiline = false, placeholder = '' } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const field = multiline ? `<textarea id="pm" placeholder="${esc(placeholder)}" style="min-height:200px">${esc(value)}</textarea>` : `<input type="text" id="pm" value="${esc(value)}" placeholder="${esc(placeholder)}">`;
    const m = modal({
      title, body: `<div class="field"><label>${esc(label)}</label>${field}</div>`,
      actions: [{ label: 'Cancel' }, { label: 'Save', primary: true, onClick: (el) => { done = true; resolve($('#pm', el).value); } }],
      onMount: (el) => { if (!multiline) $('#pm', el).addEventListener('keydown', (e) => { if (e.key === 'Enter') { done = true; resolve(e.target.value); m.close(); } }); },
    });
    const obs = new MutationObserver(() => { if (!m.el.isConnected) { obs.disconnect(); if (!done) resolve(null); } });
    obs.observe($('#modal-root'), { childList: true });
  });
}
function confirmModal(title, text, ok = 'Delete') {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({ title, body: `<p style="margin:4px 0 8px;color:var(--text-2)">${text}</p>`, actions: [{ label: 'Cancel' }, { label: ok, primary: true, onClick: () => { done = true; resolve(true); } }] });
    const obs = new MutationObserver(() => { if (!m.el.isConnected) { obs.disconnect(); if (!done) resolve(false); } });
    obs.observe($('#modal-root'), { childList: true });
  });
}

/* ============================================================== persistence */
const stripFile = (f) => { const { processing, ...rest } = f; return rest; };
async function saveChat(chat) { chat.updatedAt = Date.now(); await db.put('chats', JSON.parse(JSON.stringify(chat))); }
async function saveProject(p) { p.updatedAt = Date.now(); await db.put('projects', { ...p }); }
async function saveFile(f) { await db.put('files', stripFile(f)); }
function newChat(projectId = null) {
  return { id: uid(), title: 'New chat', projectId, model: settings.model, messages: [], starred: false, createdAt: Date.now(), updatedAt: Date.now() };
}

/* ============================================================== routing */
function navigate(hash) { if (location.hash !== hash) location.hash = hash; else route(); }
function route() {
  const [, view = 'new', id] = location.hash.split('/');
  closeMenu();
  if (view === 'chat' && getChat(id)) { S.view = 'chat'; S.chatId = id; S.draftProjectId = null; }
  else if (view === 'project' && getProject(id)) { S.view = 'project'; S.projectId = id; S.chatId = null; S.draftProjectId = id; }
  else if (['projects', 'files', 'models', 'chats', 'connectors'].includes(view)) { S.view = view; S.chatId = null; }
  else { S.view = 'chat'; S.chatId = null; S.draftProjectId = view === 'new' && id && getProject(id) ? id : null; }
  if (innerWidth < 760) app.classList.add('sb-collapsed');
  render();
}

/* ============================================================== render: sidebar */
function renderSidebar() {
  $('#sb-toggle').innerHTML = icon('sidebar');
  $('#sb-open').innerHTML = icon('sidebar');
  $('.brand .logo').innerHTML = logoImg(22);
  $('.brand-name').textContent = settings.appName || 'Ollama Studio';
  $('#new-chat').innerHTML = `<span class="plus">${icon('plus', 16)}</span>New chat`;
  const nav = { chats: ['chat', 'Chats'], projects: ['folder', 'Projects'], files: ['files', 'Files'], models: ['cpu', 'Models'], connectors: ['plug', 'Connectors'] };
  for (const b of $$('.sb-nav .nav-item')) {
    const [ic, label] = nav[b.dataset.view];
    b.innerHTML = icon(ic) + label;
    b.classList.toggle('active', S.view === b.dataset.view || (b.dataset.view === 'projects' && S.view === 'project'));
  }
  $('#open-settings').innerHTML = icon('settings') + 'Settings';
  const sorted = [...S.chats].sort((a, b) => b.updatedAt - a.updatedAt);
  const item = (c) => `<div class="chat-item ${c.id === S.chatId ? 'active' : ''}" data-id="${c.id}">
      ${c.projectId ? '<span class="proj-dot" title="In a project"></span>' : ''}<span class="t">${esc(c.title)}</span>
      ${S.gen?.chatId === c.id ? '<span class="spinner"></span>' : ''}
      <button class="more" data-more="${c.id}">${icon('dots', 16)}</button></div>`;
  const starred = sorted.filter(c => c.starred);
  $('#sb-starred-wrap').hidden = !starred.length;
  $('#sb-starred').innerHTML = starred.map(item).join('');
  $('#sb-recents').innerHTML = sorted.filter(c => !c.starred).slice(0, 60).map(item).join('') || '<div class="muted" style="padding:6px 10px;font-size:13px">No chats yet</div>';
  for (const el of $$('#sidebar .chat-item')) {
    el.onclick = () => navigate('#/chat/' + el.dataset.id);
    $('.more', el).onclick = (e) => { e.stopPropagation(); chatMenu(e.currentTarget, getChat(el.dataset.id)); };
  }
}

function chatMenu(anchor, chat) {
  const items = [
    { icon: 'pin', label: chat.starred ? 'Unstar' : 'Star', onClick: async () => { chat.starred = !chat.starred; await saveChat(chat); render(); } },
    { icon: 'edit', label: 'Rename', onClick: () => renameChat(chat) },
    { icon: 'move', label: 'Move to project…', onClick: () => moveChat(chat, anchor) },
    { icon: 'export', label: 'Export as Markdown', onClick: () => exportChat(chat, 'md') },
    { icon: 'download', label: 'Export as JSON', onClick: () => exportChat(chat, 'json') },
    'sep',
    { icon: 'trash', label: 'Delete', danger: true, onClick: () => deleteChat(chat) },
  ];
  openMenu(anchor, items, { align: anchor.closest('#topbar') ? 'right' : 'left' });
}
async function renameChat(chat) {
  const t = await promptModal('Rename chat', 'Title', chat.title);
  if (t?.trim()) { chat.title = t.trim(); chat.autoTitled = true; await saveChat(chat); render(); }
}
function moveChat(chat, anchor) {
  const items = [{ header: 'Move to' }, { label: 'No project', sel: !chat.projectId, onClick: async () => { chat.projectId = null; await saveChat(chat); render(); } }];
  for (const p of S.projects) items.push({ icon: 'folder', label: p.name, sel: chat.projectId === p.id, onClick: async () => { chat.projectId = p.id; await saveChat(chat); toast(`Moved to ${p.name}`); render(); } });
  items.push('sep', { icon: 'plus', label: 'New project…', onClick: async () => { const p = await createProject(); if (p) { chat.projectId = p.id; await saveChat(chat); render(); } } });
  openMenu(anchor, items, { align: anchor.closest('#topbar') ? 'right' : 'left' });
}
async function deleteChat(chat) {
  if (!(await confirmModal('Delete chat?', `“${esc(chat.title)}” and its attached files will be permanently deleted.`))) return;
  if (S.gen?.chatId === chat.id) S.gen.ctrl.abort();
  for (const f of S.files.filter(f => f.chatId === chat.id)) await db.del('files', f.id);
  S.files = S.files.filter(f => f.chatId !== chat.id);
  S.chats = S.chats.filter(c => c.id !== chat.id);
  await db.del('chats', chat.id);
  if (S.chatId === chat.id) navigate(chat.projectId ? '#/project/' + chat.projectId : '#/new'); else render();
}
function exportChat(chat, fmt) {
  const safe = chat.title.replace(/[^\w\- ]+/g, '').trim() || 'chat';
  if (fmt === 'json') return download(safe + '.json', JSON.stringify(chat, null, 2), 'application/json');
  const md = [`# ${chat.title}`, `_Model: ${chat.model} · ${new Date(chat.createdAt).toLocaleString()}_`, ''];
  for (const m of chat.messages) {
    const files = (m.fileIds || []).map(getFile).filter(Boolean).map(f => f.name);
    md.push(`## ${m.role === 'user' ? (settings.userName || 'You') : 'Assistant'}`, files.length ? `_Attachments: ${files.join(', ')}_\n` : '', splitThink(m).content, '');
  }
  download(safe + '.md', md.join('\n'), 'text/markdown');
}

/* ============================================================== render: topbar */
function renderTopbar() {
  const t = $('#top-title');
  const chat = getChat();
  $('#chat-menu-btn').innerHTML = icon('dots');
  $('#panel-toggle').innerHTML = icon('panel');
  $('#panel-toggle').classList.toggle('on', app.classList.contains('panel-open'));
  $('#chat-menu-btn').hidden = !(S.view === 'chat' && chat);
  if (S.view === 'chat' && chat) {
    const p = getProject(chat.projectId);
    t.innerHTML = `${p ? `<button class="proj-chip" data-proj>${icon('folder', 14)}${esc(p.name)}</button><span class="muted">/</span>` : ''}<button class="title-btn">${esc(chat.title)}</button>`;
    $('.title-btn', t).onclick = () => renameChat(chat);
    if (p) $('[data-proj]', t).onclick = () => navigate('#/project/' + p.id);
  } else if (S.view === 'chat' && S.draftProjectId) {
    const p = getProject(S.draftProjectId);
    t.innerHTML = `<button class="proj-chip" data-proj>${icon('folder', 14)}${esc(p.name)}</button>`;
    $('[data-proj]', t).onclick = () => navigate('#/project/' + p.id);
  } else t.innerHTML = '';
}

/* ============================================================== render: main views */
function render() {
  renderSidebar();
  renderTopbar();
  const v = $('#view');
  if (S.view === 'chat') renderChat(v);
  else if (S.view === 'chats') renderChatsPage(v);
  else if (S.view === 'projects') renderProjects(v);
  else if (S.view === 'project') renderProject(v);
  else if (S.view === 'files') renderFilesPage(v);
  else if (S.view === 'models') renderModels(v);
  else if (S.view === 'connectors') renderConnectors(v);
  renderPanel();
}

/* ------------------------------------------------ composer component */
function composerHTML(placeholder = 'How can I help you today?') {
  return `<div class="composer-wrap"><div class="voice-bar" hidden></div>
    <div class="composer"><div class="att-list"></div>
      <textarea rows="1" placeholder="${esc(placeholder)}"></textarea>
      <div class="row">
        <button class="tool" data-act="attach" title="Attach files (PDF, Word, Excel, CSV, CAD, images, code…)">${icon('plus', 17)}</button>
        <button class="tool" data-act="think" title="Extended thinking (for reasoning models)">${icon('bulb', 16)}<span>Think</span></button>
        <button class="tool" data-act="voice" title="Voice conversation mode (speak & listen)">${icon('headphones', 16)}</button>
        <button class="tool" data-act="tools" title="Connectors (tools the model can use)">${icon('plug', 16)}<span class="tools-count"></span></button>
        <div class="spacer"></div>
        <button class="model-btn" data-act="model" title="Choose model"><span></span>${icon('down', 14)}</button>
        <button class="tool" data-act="mic" title="Dictate (speech-to-text)">${icon('mic', 16)}</button>
        <button class="send-btn" data-act="send"></button>
      </div>
    </div>
    <div class="hint"><kbd>Enter</kbd> to send · <kbd>Shift</kbd>+<kbd>Enter</kbd> new line · drop or paste files to attach</div></div>`;
}
function bindComposer(root, onSend = sendMessage) {
  const ta = $('textarea', root);
  ta.value = S.draft;
  const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 320) + 'px'; };
  ta.oninput = () => { S.draft = ta.value; grow(); updateComposer(); };
  ta.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!S.gen) onSend(); }
  };
  ta.onpaste = (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); attachFiles(files); }
  };
  $('[data-act=attach]', root).onclick = () => pickFiles((files) => attachFiles(files));
  $('[data-act=think]', root).onclick = () => { settings.think = !settings.think; saveSettings(); updateComposer(); };
  $('[data-act=voice]', root).onclick = toggleVoiceMode;
  $('[data-act=tools]', root).onclick = (e) => toolsMenu(e.currentTarget);
  $('[data-act=mic]', root).onclick = toggleDictation;
  $('[data-act=model]', root).onclick = (e) => modelMenu(e.currentTarget);
  $('[data-act=send]', root).onclick = () => (S.gen ? stopGeneration() : onSend());
  S.composer = root;
  grow(); updateComposer(); renderVoiceBar();
  setTimeout(() => { if (!('ontouchstart' in window)) ta.focus(); }, 0);
}
function currentModel() { return getChat()?.model || settings.model; }
function updateComposer() {
  const root = S.composer; if (!root?.isConnected) return;
  const m = currentModel();
  $('.model-btn span', root).textContent = m || 'Select a model';
  const think = $('[data-act=think]', root);
  think.hidden = !caps(m).thinking;
  think.classList.toggle('on', !!settings.think);
  const nTools = enabledPlugins().length;
  const tb = $('[data-act=tools]', root);
  tb.classList.toggle('on', nTools > 0 && caps(m).tools !== false);
  $('.tools-count', tb).textContent = nTools || '';
  $('.tools-count', tb).hidden = !nTools;
  tb.title = nTools ? `${nTools} connector${nTools > 1 ? 's' : ''} on${m && !caps(m).tools ? ` — ${m} can't use tools` : ''}` : 'Connectors (tools the model can use)';
  $('[data-act=voice]', root).classList.toggle('on', S.voiceMode);
  const mic = $('[data-act=mic]', root);
  mic.classList.toggle('listening', S.dictating);
  mic.hidden = !stt.supported && !S.dictating;
  const send = $('[data-act=send]', root);
  send.innerHTML = icon(S.gen ? 'stop' : 'send', 18);
  send.title = S.gen ? 'Stop (Esc)' : 'Send';
  send.disabled = !S.gen && !S.draft.trim() && !S.pending.length;
  const list = $('.att-list', root);
  list.hidden = !S.pending.length;
  list.innerHTML = S.pending.map(f => attChip(f, true)).join('');
  for (const el of $$('.att', list)) {
    el.onclick = () => openPreview(el.dataset.id);
    const rm = $('.rm', el);
    if (rm) rm.onclick = (e) => { e.stopPropagation(); S.pending = S.pending.filter(f => f.id !== el.dataset.id); updateComposer(); renderPanel(); };
  }
}
function attChip(f, removable = false) {
  const ext = (f.name.match(/\.([^.]+)$/) || [, f.kind])[1];
  const thumb = f.kind === 'image' && f.images?.[0] ? `<img src="data:image/jpeg;base64,${f.images[0]}">` : f.processing ? '<span class="spinner"></span>' : icon(kindIcon[f.kind] || 'file', 18);
  return `<div class="att" data-id="${f.id}" title="${esc(f.name)}${f.note ? '\n' + esc(f.note) : ''}"><div class="thumb">${thumb}</div>
    <div class="meta"><div class="name">${esc(f.name)}</div><div class="sub">${esc(ext)} · ${f.processing ? 'reading…' : fmtSize(f.size)}</div></div>
    ${removable ? `<button class="rm" title="Remove">${icon('x', 12)}</button>` : ''}</div>`;
}

function pickFiles(cb) {
  const inp = $('#file-input');
  inp.value = '';
  inp.onchange = () => { const files = [...inp.files]; if (files.length) cb(files); };
  inp.click();
}
async function ingest(file, target) {
  const ph = { id: uid(), name: file.name, size: file.size, kind: 'text', processing: true, createdAt: Date.now(), ...target };
  return { ph, done: (async () => {
    const rec = await processFile(file, { sttUrl: stt.whisper ? 'stt' : null });
    Object.assign(ph, rec, { id: ph.id, processing: false, ...target });
    return ph;
  })() };
}
async function attachFiles(files) {
  for (const file of files) {
    const { ph, done } = await ingest(file, {});
    S.pending.push(ph);
    updateComposer();
    done.then((f) => {
      if (f.note) toast(`${f.name}: ${f.note}`);
      if (f.images?.length && !caps(currentModel()).vision) toast(`${f.name} contains images — pick a vision model (e.g. llava, gemma3, qwen2.5vl) to let the model see them.`);
      updateComposer(); renderPanel();
    }).catch((e) => { S.pending = S.pending.filter(p => p !== ph); toast(`Couldn't read ${file.name}: ${e.message}`, 'err'); updateComposer(); });
  }
  renderPanel();
}
async function addFilesTo(files, target) {
  const jobs = [];
  for (const file of files) {
    const { ph, done } = await ingest(file, target);
    S.files.push(ph); jobs.push(done.then(saveFile).catch(e => { S.files = S.files.filter(x => x !== ph); toast(`Couldn't read ${file.name}: ${e.message}`, 'err'); }));
  }
  render();
  await Promise.all(jobs);
  toast(`${files.length} file${files.length > 1 ? 's' : ''} added`);
  render();
}

function modelMenu(anchor) {
  const cur = currentModel();
  const items = [{ header: 'Models' }];
  const chatModels = S.models.filter(m => !caps(m.name).embeddingOnly);
  for (const m of chatModels) {
    const c = caps(m.name);
    const badges = [c.vision && 'vision', c.thinking && 'thinking', c.tools && 'tools'].filter(Boolean).map(b => `<span class="badge ${b === 'vision' ? 'red' : ''}">${b}</span>`).join('');
    items.push({ html: `${esc(m.name)}${badges}`, sub: `${m.details?.parameter_size || ''} · ${fmtBytes(m.size)}`, sel: m.name === cur, onClick: () => selectModel(m.name) });
  }
  if (!chatModels.length) items.push({ label: 'No models installed', sub: 'Pull one from the Models page' });
  items.push('sep', { icon: 'cpu', label: 'Manage models…', onClick: () => navigate('#/models') });
  openMenu(anchor, items, { align: 'right', above: true });
}
async function selectModel(name) {
  settings.model = name; saveSettings();
  const chat = getChat();
  if (chat) { chat.model = name; await saveChat(chat); }
  updateComposer();
}

/* ------------------------------------------------ chat view */
function renderChat(v) {
  const chat = getChat();
  if (!chat || !chat.messages.length) {
    const p = getProject(S.draftProjectId);
    v.innerHTML = `<div class="welcome"><h1><span class="logo">${logoImg(44)}</span>${p ? esc(p.name) : greeting()}</h1>
      ${composerHTML(p ? `Start a chat in ${p.name}…` : 'How can I help you today?')}
      <div class="suggestions">
        <button data-s="Summarize the attached document and list its key points.">${icon('file', 15)}Summarize a document</button>
        <button data-s="Analyze the attached spreadsheet: describe the columns, spot trends and outliers.">${icon('table', 15)}Analyze a spreadsheet</button>
        <button data-s="Describe the attached CAD drawing: dimensions, layers, parts and anything notable.">${icon('cube', 15)}Review a CAD file</button>
        <button data-s="Write a Python script that ">${icon('code', 15)}Write code</button>
        <button data-s="Help me brainstorm ideas for ">${icon('bulb', 15)}Brainstorm</button>
      </div></div>`;
    bindComposer($('.composer-wrap', v));
    for (const b of $$('[data-s]', v)) b.onclick = () => {
      S.draft = b.dataset.s; const ta = $('textarea', v); ta.value = S.draft; ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); updateComposer();
      if (/attached/.test(S.draft) && !S.pending.length) pickFiles(attachFiles);
    };
    return;
  }
  const keepBottom = !S._msgsEl || S._msgsEl.scrollHeight - S._msgsEl.scrollTop - S._msgsEl.clientHeight < 120 || S._lastChat !== chat.id;
  const prevScroll = S._msgsEl?.scrollTop;
  v.innerHTML = `<div class="chat"><div class="messages"><div class="messages-inner"></div></div>${composerHTML('Reply…')}</div>`;
  const inner = $('.messages-inner', v);
  chat.messages.forEach((m, i) => inner.appendChild(messageEl(chat, m, i === chat.messages.length - 1)));
  S._msgsEl = $('.messages', v); S._lastChat = chat.id;
  S._msgsEl.scrollTop = keepBottom ? S._msgsEl.scrollHeight : prevScroll;
  bindComposer($('.composer-wrap', v));
}

function messageEl(chat, m, last) {
  const el = document.createElement('div');
  el.className = `msg ${m.role}${last ? ' last' : ''}`;
  el.dataset.id = m.id;
  if (m.role === 'user') {
    const files = (m.fileIds || []).map(getFile).filter(Boolean);
    if (S.editingId === m.id) {
      el.innerHTML = `<div class="bubble editing"><textarea>${esc(m.content)}</textarea>
        <div style="display:flex;justify-content:flex-end;gap:6px"><button class="btn sm" data-a="cancel">Cancel</button><button class="btn sm primary" data-a="save">Save & submit</button></div></div>`;
      const ta = $('textarea', el); setTimeout(() => { ta.focus(); ta.style.height = ta.scrollHeight + 'px'; });
      $('[data-a=cancel]', el).onclick = () => { S.editingId = null; render(); };
      $('[data-a=save]', el).onclick = () => editAndResend(chat, m, ta.value);
      return el;
    }
    el.innerHTML = `${files.length ? `<div class="atts">${files.map(f => attChip(f)).join('')}</div>` : ''}
      ${m.content ? `<div class="bubble">${esc(m.content)}</div>` : ''}
      <div class="actions">
        <button class="icon-btn" data-a="copy" title="Copy">${icon('copy', 16)}</button>
        <button class="icon-btn" data-a="edit" title="Edit" ${S.gen ? 'disabled' : ''}>${icon('edit', 16)}</button></div>`;
    for (const a of $$('.att', el)) a.onclick = () => openPreview(a.dataset.id);
    $('[data-a=copy]', el).onclick = (e) => copyText(m.content, e.currentTarget);
    $('[data-a=edit]', el).onclick = () => { S.editingId = m.id; render(); };
    return el;
  }
  el.innerHTML = `<div class="avatar-line">${settings.showAvatar ? `<span class="logo">${logoImg(20)}</span>` : ''}<span>${esc(settings.assistantName || m.model || '')}</span>${settings.assistantName && m.model ? `<span style="opacity:.7">· ${esc(m.model)}</span>` : ''}</div><div class="content"></div><div class="actions"></div>`;
  fillAssistant(el, m, S.gen?.msg === m);
  return el;
}

function fillAssistant(el, m, streaming) {
  const { thinking, content, open } = splitThink(m);
  const c = $('.content', el);
  let html = '';
  if (thinking) {
    const live = streaming && (open || (!content && !m.content.includes('</think>')));
    const pref = S.thinkOpen.get(m.id);
    html += `<details class="thinking" ${(pref ?? live) ? 'open' : ''}><summary>${icon('right', 14)}${live ? 'Thinking…' : 'Thought process'}${m.stats?.thinkSecs ? ` · ${m.stats.thinkSecs}s` : ''}</summary><div class="tbody">${esc(thinking)}</div></details>`;
  }
  if (m.toolRuns?.length) html += `<div class="toolruns">${m.toolRuns.map(r => `<details class="toolrun ${r.status}"><summary>${r.status === 'running' ? '<span class="spinner"></span>' : icon(r.status === 'done' ? 'wrench' : 'x', 14)}<span><b>${esc(r.plugin)}</b> · ${esc(r.name)}</span><span class="muted">${r.status === 'running' ? 'running…' : r.status === 'denied' ? 'declined' : r.status === 'error' ? 'failed' : ''}</span></summary>
    <div class="tr-body"><div class="tr-label">Input</div><pre>${esc(JSON.stringify(r.args, null, 2))}</pre>${r.result != null ? `<div class="tr-label">Result</div><pre>${esc(String(r.result).slice(0, 6000))}</pre>` : ''}</div></details>`).join('')}</div>`;
  html += `<div class="md ${streaming && !content && !thinking && !m.toolRuns?.some(r => r.status === 'running') ? 'cursor' : ''}">${renderMD(content)}</div>`;
  if (m.error) html += `<div class="err">${esc(m.error)}</div>`;
  if (m.stopped) html += `<div class="muted" style="font-size:13px;margin-top:4px">Stopped</div>`;
  c.innerHTML = html;
  const det = $('details.thinking', c);
  if (det) $('summary', det).onclick = () => S.thinkOpen.set(m.id, !det.open);
  if (streaming && content) { const md = $('.md', c); const lastEl = md.lastElementChild || md; lastEl.classList.add('cursor'); }
  enhanceCode(c, !streaming);
  const tb = $('.tbody', c); if (tb && streaming) tb.scrollTop = tb.scrollHeight;
  const acts = $('.actions', el);
  if (streaming) { acts.innerHTML = ''; return; }
  const st = m.stats;
  const statTxt = st?.eval_count ? `${st.eval_count} tokens · ${(st.eval_count / (st.eval_duration / 1e9)).toFixed(1)} tok/s · ${(st.total_duration / 1e9).toFixed(1)}s` : '';
  acts.innerHTML = `<button class="icon-btn" data-a="copy" title="Copy">${icon('copy', 16)}</button>
    ${tts.supported ? `<button class="icon-btn ${S.speakingId === m.id ? 'on' : ''}" data-a="speak" title="Read aloud">${icon('speaker', 16)}</button>` : ''}
    ${el.classList.contains('last') ? `<button class="icon-btn" data-a="regen" title="Regenerate">${icon('refresh', 16)}</button>` : ''}
    <span class="stats">${statTxt}</span>`;
  $('[data-a=copy]', acts).onclick = (e) => copyText(content, e.currentTarget);
  const sp = $('[data-a=speak]', acts);
  if (sp) sp.onclick = () => {
    if (S.speakingId === m.id) { tts.stop(); return; }
    tts.speak(content, () => { S.speakingId = null; refreshSpeakButtons(); }); S.speakingId = m.id; refreshSpeakButtons();
  };
  const rg = $('[data-a=regen]', acts);
  if (rg) rg.onclick = () => regenerate(getChat());
}
function refreshSpeakButtons() { for (const el of $$('.msg.assistant')) $('[data-a=speak]', el)?.classList.toggle('on', el.dataset.id === S.speakingId); }
tts.onstate = (on) => { if (!on) { S.speakingId = null; refreshSpeakButtons(); } renderVoiceBar(); };

/* ------------------------------------------------ sending & generation */
async function sendMessage(text = S.draft) {
  text = (text || '').trim();
  if (S.gen) return;
  if (!text && !S.pending.length) return;
  if (!currentModel()) { toast('Select a model first (Models page or the model picker).', 'err'); return; }
  if (S.pending.some(f => f.processing)) { toast('Still reading files… one moment.'); return; }
  let chat = getChat();
  if (!chat) {
    chat = newChat(S.draftProjectId);
    chat.title = (text || S.pending[0]?.name || 'New chat').slice(0, 60);
    S.chats.push(chat); S.chatId = chat.id;
    history.replaceState(null, '', '#/chat/' + chat.id);
    S.view = 'chat';
  }
  const files = S.pending.splice(0);
  for (const f of files) { f.chatId = chat.id; f.projectId = chat.projectId || null; S.files.push(f); await saveFile(f); }
  chat.messages.push({ id: uid(), role: 'user', content: text, fileIds: files.map(f => f.id), createdAt: Date.now() });
  S.draft = '';
  await saveChat(chat);
  render();
  generate(chat);
}

function docBlock(f) {
  const max = +settings.maxFileChars || 80000;
  const text = f.text || '';
  const t = text.length > max ? text.slice(0, max) + `\n…[truncated ${text.length - max} characters]` : text;
  return `<document name="${f.name}" type="${f.kind}" size="${fmtSize(f.size)}">\n${t}\n</document>`;
}
function buildMessages(chat, model) {
  const vision = caps(model).vision;
  const sys = [];
  if (settings.systemPrompt) sys.push(settings.systemPrompt);
  if (settings.sendDate) sys.push(`Current date and time: ${new Date().toLocaleString()}.`);
  const p = getProject(chat.projectId);
  if (p) {
    sys.push(`You are assisting within the project "${p.name}".${p.description ? ` Project description: ${p.description}` : ''}`);
    if (p.instructions) sys.push(`Project instructions:\n${p.instructions}`);
    const kf = projectFiles(p.id);
    if (kf.length) sys.push(`The project knowledge base contains these files. Use them to answer when relevant:\n\n${kf.map(docBlock).join('\n\n')}`);
  }
  const msgs = sys.length ? [{ role: 'system', content: sys.join('\n\n') }] : [];
  for (const m of chat.messages) {
    if (m === S.gen?.msg) continue;
    if (m.role === 'assistant') {
      if (m.toolRuns?.length) {
        msgs.push({ role: 'assistant', content: '', tool_calls: m.toolRuns.map(r => ({ function: { name: r.name, arguments: r.args } })) });
        for (const r of m.toolRuns) msgs.push({ role: 'tool', content: String(r.result || '').slice(0, 8000), tool_name: r.name });
      }
      const c = splitThink(m).content; if (c) msgs.push({ role: 'assistant', content: c }); continue;
    }
    const files = (m.fileIds || []).map(getFile).filter(Boolean);
    let content = m.content;
    const docs = files.filter(f => f.kind !== 'image').map(docBlock);
    if (docs.length) content = `${docs.join('\n\n')}\n\n${content}`;
    const images = vision ? files.flatMap(f => f.images || []) : [];
    if (!vision && files.some(f => f.kind === 'image')) content += `\n\n[Note: ${files.filter(f => f.kind === 'image').length} image(s) attached, but the current model cannot see images.]`;
    const out = { role: 'user', content: content || '(see attachments)' };
    if (images.length) out.images = images;
    msgs.push(out);
  }
  return msgs;
}

let rafPending = false;
function scheduleStreamUpdate(chat, msg) {
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => {
    rafPending = false;
    if (S.view !== 'chat' || S.chatId !== chat.id || S.gen?.msg !== msg) return;
    const el = $(`.msg[data-id="${msg.id}"]`);
    if (!el) return;
    const box = S._msgsEl;
    const atBottom = box && box.scrollHeight - box.scrollTop - box.clientHeight < 140;
    fillAssistant(el, msg, true);
    if (atBottom) box.scrollTop = box.scrollHeight;
  });
}

async function generate(chat) {
  const model = chat.model || settings.model;
  chat.model = model;
  const msg = { id: uid(), role: 'assistant', content: '', thinking: '', model, createdAt: Date.now() };
  const messages = buildMessages(chat, model);
  chat.messages.push(msg);
  const ctrl = new AbortController();
  S.gen = { chatId: chat.id, ctrl, msg };
  render();

  const est = tokens(messages.reduce((n, m) => n + m.content.length, 0));
  if (est > settings.numCtx * 0.9) toast(`Context ≈ ${est.toLocaleString()} tokens exceeds the context window (${settings.numCtx}). Increase it in Settings → Model, or the model will miss content.`, 'err');

  const speakOut = S.voiceMode || settings.ttsAuto;
  if (speakOut) { tts.beginStream(); S.speakingId = msg.id; }
  const options = { temperature: +settings.temperature, top_p: +settings.topP, top_k: +settings.topK, num_ctx: +settings.numCtx, repeat_penalty: +settings.repeatPenalty, num_predict: +settings.numPredict };
  if (settings.seed !== '' && settings.seed != null) options.seed = +settings.seed;
  const body = { model, messages, options, keep_alive: keepAlive() };
  if (caps(model).thinking) body.think = !!settings.think;
  const tools = activeTools();
  if (tools.length && caps(model).tools) body.tools = tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
  else if (tools.length && !S.warnedTools?.[model]) { (S.warnedTools ||= {})[model] = true; toast(`${model} doesn't support tools, so connectors are off for this model. Try qwen3, llama3.1, mistral or gpt-oss.`); }
  const t0 = performance.now(); let tThinkEnd = 0;
  try {
    for (let round = 0; round < 8; round++) {
      const calls = []; let roundText = '';
      for await (const part of api.chat(body, ctrl.signal)) {
        const d = part.message || {};
        if (d.thinking) msg.thinking += d.thinking;
        if (d.content) { if (!tThinkEnd && msg.thinking) tThinkEnd = performance.now(); msg.content += d.content; roundText += d.content; }
        if (d.tool_calls) calls.push(...d.tool_calls);
        if (part.done) msg.stats = { eval_count: (msg.stats?.eval_count || 0) + (part.eval_count || 0), eval_duration: (msg.stats?.eval_duration || 0) + (part.eval_duration || 0), total_duration: performance.now() * 1e6 - t0 * 1e6, prompt_eval_count: part.prompt_eval_count, thinkSecs: tThinkEnd ? Math.round((tThinkEnd - t0) / 1000) : undefined };
        scheduleStreamUpdate(chat, msg);
        if (speakOut) tts.feed(splitThink(msg).content);
      }
      if (!calls.length) break;
      // Run the requested tools, then let the model continue with the results.
      body.messages.push({ role: 'assistant', content: roundText, tool_calls: calls });
      if (roundText && !/\n$/.test(msg.content)) msg.content += '\n\n';
      for (const c of calls) {
        const name = c.function?.name; let args = c.function?.arguments || {};
        if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = { input: args }; } }
        const tool = tools.find(t => t.name === name);
        const run = { id: uid(), name, plugin: tool?.plugin.name || '?', args, status: 'running' };
        (msg.toolRuns ||= []).push(run); scheduleStreamUpdate(chat, msg);
        try {
          if (!tool) throw new Error(`Unknown tool ${name}`);
          if (tool.write && !(await confirmModal(`Allow ${tool.plugin.name} action?`, `The model wants to run <b>${esc(name)}</b>:<div style="margin-top:8px">${tool.confirm ? tool.confirm(args) : `<pre class="pv-text">${esc(JSON.stringify(args, null, 2))}</pre>`}</div>`, 'Allow'))) {
            run.status = 'denied'; run.result = 'The user declined this action.';
          } else { run.result = String(await tool.run(args)).slice(0, 40000); run.status = 'done'; }
        } catch (e) { run.status = 'error'; run.result = 'Error: ' + e.message; }
        body.messages.push({ role: 'tool', content: run.result, tool_name: name });
        scheduleStreamUpdate(chat, msg);
      }
    }
  } catch (e) {
    if (e.name === 'AbortError') msg.stopped = true;
    else msg.error = /does not support thinking/i.test(e.message) ? e.message + ' — turn off Think.' : /does not support tools/i.test(e.message) ? e.message + ' — disable connectors or choose a tool-capable model.' : e.message;
  }
  S.gen = null;
  if (!msg.content && !msg.thinking && !msg.error && !msg.stopped) msg.error = 'The model returned an empty response.';
  await saveChat(chat);
  if (S.view === 'chat' && S.chatId === chat.id) render(); else renderSidebar();
  if (speakOut) {
    if (msg.error || msg.stopped) { tts.stop(); if (S.voiceMode) startVoiceListen(); }
    else tts.endStream(splitThink(msg).content, () => { S.speakingId = null; refreshSpeakButtons(); if (S.voiceMode) startVoiceListen(); });
  }
  if (settings.autoTitle && !chat.autoTitled && !msg.error && chat.messages.length <= 2) autoTitle(chat);
}

function stopGeneration() { S.gen?.ctrl.abort(); }

async function regenerate(chat) {
  if (S.gen || !chat) return;
  if (chat.messages.at(-1)?.role === 'assistant') chat.messages.pop();
  await saveChat(chat);
  generate(chat);
}
async function editAndResend(chat, m, text) {
  S.editingId = null;
  const i = chat.messages.indexOf(m);
  chat.messages = chat.messages.slice(0, i + 1);
  m.content = text.trim();
  await saveChat(chat);
  render();
  generate(chat);
}
async function autoTitle(chat) {
  chat.autoTitled = true;
  const first = chat.messages.find(m => m.role === 'user');
  const answer = splitThink(chat.messages.find(m => m.role === 'assistant') || {}).content.slice(0, 600);
  const files = (first.fileIds || []).map(getFile).filter(Boolean).map(f => f.name).join(', ');
  try {
    const body = {
      model: chat.model, keep_alive: keepAlive(),
      messages: [{ role: 'user', content: `Write a short, specific title (3 to 6 words) for this conversation.\n\nUser: ${first.content.slice(0, 1200)}${files ? `\n(Attached: ${files})` : ''}\nAssistant: ${answer}\n\nReply with the title only — no quotes, no punctuation at the end.` }],
      options: { temperature: 0.3, num_ctx: 4096 },
    };
    if (caps(chat.model).thinking) body.think = false;
    const r = await api.chatOnce(body);
    const t = splitThink(r.message || {}).content.split('\n').find(l => l.trim())?.replace(/^[\s"'#*`]+|[\s"'*`.]+$/g, '').replace(/^title:\s*/i, '').slice(0, 70);
    if (t) { chat.title = t; await saveChat(chat); renderSidebar(); renderTopbar(); }
  } catch (e) { console.warn('auto-title failed', e); }
}

/* ------------------------------------------------ voice */
function renderVoiceBar() {
  const bar = S.composer?.isConnected && $('.voice-bar', S.composer);
  if (!bar) return;
  bar.hidden = !S.voiceMode;
  if (!S.voiceMode) return;
  const status = S.gen ? 'Thinking…' : tts.active ? 'Speaking… (tap to interrupt)' : S.voiceStatus || 'Listening…';
  bar.innerHTML = `${icon('headphones', 16)}<span style="white-space:nowrap">${esc(status)}</span><span class="lvl"><i></i></span><span class="muted" style="max-width:40%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(S.voiceText || '')}</span><button class="btn sm" data-v="end">End voice</button>`;
  bar.onclick = (e) => {
    if (e.target.closest('[data-v=end]')) return toggleVoiceMode();
    if (tts.active) { tts.stop(); startVoiceListen(); }
  };
}
function toggleVoiceMode() {
  S.voiceMode = !S.voiceMode;
  if (S.voiceMode) {
    if (!stt.supported) { S.voiceMode = false; toast('Speech recognition is unavailable. Use Chrome/Edge, or install faster-whisper for the local server (see README).', 'err'); return; }
    if (!tts.supported) toast('Text-to-speech is not supported in this browser — replies will not be spoken.');
    if (S.dictating) stt.cancel();
    startVoiceListen();
  } else { stt.cancel(); tts.stop(); S.voiceText = ''; }
  updateComposer(); renderVoiceBar();
}
function startVoiceListen() {
  if (!S.voiceMode || S.gen) return;
  S.voiceStatus = 'Listening…'; S.voiceText = ''; renderVoiceBar();
  stt.start({
    auto: true,
    onInterim: (t) => { S.voiceText = t; const s = S.composer && $('.voice-bar .muted', S.composer); if (s) s.textContent = t; },
    onLevel: (l) => { const i = S.composer && $('.voice-bar .lvl i', S.composer); if (i) i.style.width = Math.min(100, l * 4) + '%'; },
    onFinal: (t) => {
      if (!S.voiceMode) return;
      if (t) { S.voiceText = ''; sendMessage(t); }
      else setTimeout(startVoiceListen, 250);
    },
    onError: (e) => {
      if (/not-allowed|denied|Permission/i.test(e)) { toast('Microphone access denied.', 'err'); S.voiceMode = false; updateComposer(); renderVoiceBar(); }
      else toast('Speech recognition: ' + e, 'err');
    },
  }).catch((e) => { toast(e.message, 'err'); S.voiceMode = false; updateComposer(); renderVoiceBar(); });
}
function toggleDictation() {
  if (S.dictating) { stt.stop(); return; }
  if (S.voiceMode) toggleVoiceMode();
  const base = S.draft ? S.draft.replace(/\s*$/, ' ') : '';
  const setText = (t) => {
    S.draft = base + t;
    const ta = S.composer && $('textarea', S.composer);
    if (ta) { ta.value = S.draft; ta.dispatchEvent(new Event('input')); }
  };
  S.dictating = true; updateComposer();
  stt.start({
    auto: false,
    onInterim: (t) => setText(t),
    onFinal: (t) => { if (t) setText(t); },
    onError: (e) => toast('Speech recognition: ' + e, 'err'),
    onEnd: () => { S.dictating = false; updateComposer(); },
  }).catch((e) => { S.dictating = false; toast(e.message, 'err'); updateComposer(); });
}

/* ------------------------------------------------ chats page */
function renderChatsPage(v) {
  v.innerHTML = `<div class="page"><div class="page-inner" style="max-width:820px">
    <div class="page-head"><h1>Your chat history</h1><button class="btn primary" data-new>${icon('plus', 16)}New chat</button></div>
    <label class="searchbox">${icon('search', 16)}<input type="text" placeholder="Search your chats…" value="${esc(S.chatSearch)}"></label>
    <div class="list"></div></div></div>`;
  const list = $('.list', v);
  const draw = () => {
    const q = S.chatSearch.toLowerCase();
    const rows = [...S.chats].sort((a, b) => b.updatedAt - a.updatedAt).filter(c => !q || c.title.toLowerCase().includes(q) || c.messages.some(m => m.content.toLowerCase().includes(q)));
    list.innerHTML = rows.map(c => {
      const p = getProject(c.projectId);
      let snippet = c.messages.find(m => m.role === 'user')?.content || '';
      if (q) { const hit = c.messages.find(m => m.content.toLowerCase().includes(q)); if (hit) { const i = hit.content.toLowerCase().indexOf(q); snippet = '…' + hit.content.slice(Math.max(0, i - 40), i + 80); } }
      return `<div class="list-row" data-id="${c.id}"><div class="fi">${icon('chat', 18)}</div><div class="main"><div class="title">${esc(c.title)}</div>
        <div class="sub">${p ? esc(p.name) + ' · ' : ''}${c.messages.length} messages · ${timeAgo(c.updatedAt)} — ${esc(snippet.slice(0, 120))}</div></div>
        <button class="icon-btn" data-more>${icon('dots', 16)}</button></div>`;
    }).join('') || `<div class="empty">${q ? 'No chats match your search.' : 'No chats yet. Start one!'}</div>`;
    for (const r of $$('.list-row', list)) {
      r.onclick = () => navigate('#/chat/' + r.dataset.id);
      $('[data-more]', r).onclick = (e) => { e.stopPropagation(); chatMenu(e.currentTarget, getChat(r.dataset.id)); };
    }
  };
  $('input', v).oninput = (e) => { S.chatSearch = e.target.value; draw(); };
  $('[data-new]', v).onclick = () => navigate('#/new');
  draw();
  $('input', v).focus();
}

/* ------------------------------------------------ projects */
async function createProject() {
  return new Promise((resolve) => {
    let created = null;
    modal({
      title: 'Create a project',
      body: `<div class="field"><label>What are you working on?</label><input type="text" id="pn" placeholder="Name your project"></div>
        <div class="field"><label>What are you trying to achieve?</label><textarea id="pd" placeholder="Describe your project, goals, subject, etc. (optional)"></textarea></div>`,
      actions: [{ label: 'Cancel', onClick: () => resolve(null) }, {
        label: 'Create project', primary: true, onClick: async (el) => {
          const name = $('#pn', el).value.trim();
          if (!name) { toast('Give your project a name'); return false; }
          created = { id: uid(), name, description: $('#pd', el).value.trim(), instructions: '', createdAt: Date.now(), updatedAt: Date.now() };
          S.projects.push(created); await saveProject(created); resolve(created);
        },
      }],
    });
  });
}
function renderProjects(v) {
  v.innerHTML = `<div class="page"><div class="page-inner">
    <div class="page-head"><h1>Projects</h1><button class="btn primary" data-new>${icon('plus', 16)}New project</button></div>
    <label class="searchbox">${icon('search', 16)}<input type="text" placeholder="Search projects…"></label>
    <div class="grid"></div></div></div>`;
  const grid = $('.grid', v);
  const draw = (q = '') => {
    const rows = [...S.projects].sort((a, b) => b.updatedAt - a.updatedAt).filter(p => (p.name + p.description).toLowerCase().includes(q.toLowerCase()));
    grid.innerHTML = rows.map(p => {
      const nChats = S.chats.filter(c => c.projectId === p.id).length, nFiles = projectFiles(p.id).length;
      return `<div class="card" data-id="${p.id}"><h3>${esc(p.name)}</h3><p>${esc(p.description || 'No description')}</p>
        <div class="foot">${nChats} chat${nChats === 1 ? '' : 's'} · ${nFiles} file${nFiles === 1 ? '' : 's'} · updated ${timeAgo(p.updatedAt)}</div></div>`;
    }).join('') || `<div class="empty" style="grid-column:1/-1">Projects keep chats, instructions and knowledge files together.<br><br><button class="btn primary" data-new2>${icon('plus', 16)}Create your first project</button></div>`;
    for (const c of $$('.card', grid)) c.onclick = () => navigate('#/project/' + c.dataset.id);
    const n2 = $('[data-new2]', grid); if (n2) n2.onclick = newProj;
  };
  const newProj = async () => { const p = await createProject(); if (p) navigate('#/project/' + p.id); };
  $('[data-new]', v).onclick = newProj;
  $('input', v).oninput = (e) => draw(e.target.value);
  draw();
}
function renderProject(v) {
  const p = getProject(S.projectId);
  if (!p) return navigate('#/projects');
  const chats = S.chats.filter(c => c.projectId === p.id).sort((a, b) => b.updatedAt - a.updatedAt);
  const kf = projectFiles(p.id);
  const used = tokens(kf.reduce((n, f) => n + Math.min(f.text?.length || 0, settings.maxFileChars), 0) + (p.instructions || '').length);
  const pct = Math.min(100, Math.round((used / settings.numCtx) * 100));
  v.innerHTML = `<div class="page"><div class="page-inner">
    <button class="back" data-back>${icon('right', 15)}All projects</button>
    <div class="page-head"><div><h1>${esc(p.name)}</h1>${p.description ? `<div class="muted" style="margin-top:6px">${esc(p.description)}</div>` : ''}</div>
      <button class="icon-btn" data-pmenu>${icon('dots')}</button></div>
    <div class="project-layout"><div>
      ${composerHTML(`Start a chat in ${p.name}…`)}
      <div class="list">${chats.map(c => `<div class="list-row" data-id="${c.id}"><div class="fi">${icon('chat', 18)}</div><div class="main"><div class="title">${esc(c.title)}</div><div class="sub">Last message ${timeAgo(c.updatedAt)} · ${c.messages.length} messages</div></div></div>`).join('') || '<div class="empty">No chats in this project yet. Start one above.</div>'}</div>
    </div><div>
      <div class="side-card"><h4>Instructions <button class="btn sm" data-instr>${icon('edit', 14)}${p.instructions ? 'Edit' : 'Set'}</button></h4>
        <div class="instr ${p.instructions ? '' : 'muted'}">${esc(p.instructions || 'Add instructions to tailor the model\'s responses in every chat of this project (tone, role, format, rules…).')}</div></div>
      <div class="side-card"><h4>Project knowledge <button class="btn sm" data-upload>${icon('upload', 14)}Add files</button></h4>
        <div class="capacity"><i style="width:${pct}%;${pct > 90 ? 'background:#7a1a1a' : ''}"></i></div>
        <div class="muted" style="font-size:12px;margin-bottom:8px">≈ ${used.toLocaleString()} tokens · ${pct}% of context window (${settings.numCtx.toLocaleString()})</div>
        ${kf.map(f => `<div class="kfile" data-id="${f.id}">${f.processing ? '<span class="spinner"></span>' : icon(kindIcon[f.kind] || 'file', 16)}<span class="n">${esc(f.name)}</span><span class="muted" style="font-size:12px">${fmtSize(f.size)}</span><button class="icon-btn x" style="width:26px;height:26px" data-del="${f.id}">${icon('x', 14)}</button></div>`).join('') || '<div class="muted" style="font-size:13px">Files added here are available to every chat in this project. Drop files anywhere on this page.</div>'}
      </div></div></div></div></div>`;
  bindComposer($('.composer-wrap', v));
  $('[data-back]', v).onclick = () => navigate('#/projects');
  for (const r of $$('.list-row', v)) r.onclick = () => navigate('#/chat/' + r.dataset.id);
  $('[data-instr]', v).onclick = async () => {
    const t = await promptModal('Project instructions', 'How should the model behave in this project?', p.instructions, { multiline: true, placeholder: 'e.g. You are a senior mechanical engineer. Answer concisely, cite the drawing numbers from the knowledge files…' });
    if (t !== null) { p.instructions = t.trim(); await saveProject(p); render(); }
  };
  $('[data-upload]', v).onclick = () => pickFiles((files) => addFilesTo(files, { projectId: p.id, chatId: null }));
  for (const k of $$('.kfile', v)) k.onclick = () => openPreview(k.dataset.id);
  for (const d of $$('[data-del]', v)) d.onclick = (e) => { e.stopPropagation(); deleteFile(getFile(d.dataset.del)); };
  $('[data-pmenu]', v).onclick = (e) => openMenu(e.currentTarget, [
    { icon: 'edit', label: 'Rename', onClick: async () => { const t = await promptModal('Rename project', 'Name', p.name); if (t?.trim()) { p.name = t.trim(); await saveProject(p); render(); } } },
    { icon: 'edit', label: 'Edit description', onClick: async () => { const t = await promptModal('Project description', 'Description', p.description, { multiline: true }); if (t !== null) { p.description = t.trim(); await saveProject(p); render(); } } },
    'sep',
    { icon: 'trash', label: 'Delete project', danger: true, onClick: async () => {
      if (!(await confirmModal('Delete project?', `“${esc(p.name)}” and its knowledge files will be deleted. Its chats are kept and moved out of the project.`))) return;
      for (const c of S.chats.filter(c => c.projectId === p.id)) { c.projectId = null; await saveChat(c); }
      for (const f of kf) await db.del('files', f.id);
      S.files = S.files.filter(f => !kf.includes(f));
      S.projects = S.projects.filter(x => x !== p); await db.del('projects', p.id);
      navigate('#/projects');
    } },
  ], { align: 'right' });
}

/* ------------------------------------------------ files page */
const FILE_FILTERS = [['all', 'All'], ['pdf', 'PDF'], ['doc', 'Documents'], ['sheet', 'Spreadsheets'], ['slides', 'Slides'], ['cad', 'CAD'], ['image', 'Images'], ['code', 'Code'], ['text', 'Text'], ['other', 'Other']];
function fileLocation(f) {
  if (f.chatId) { const c = getChat(f.chatId); return c ? `Chat: ${c.title}` : 'Chat'; }
  if (f.projectId) { const p = getProject(f.projectId); return p ? `Project: ${p.name}` : 'Project'; }
  return 'Library';
}
function renderFilesPage(v) {
  const totalSize = S.files.reduce((n, f) => n + (f.size || 0), 0);
  v.innerHTML = `<div class="page"><div class="page-inner">
    <div class="page-head"><div><h1>Files</h1><div class="muted" style="margin-top:6px">${S.files.length} files · ${fmtSize(totalSize)} · synced across all your devices</div></div>
      <button class="btn primary" data-up>${icon('upload', 16)}Upload</button></div>
    <label class="searchbox">${icon('search', 16)}<input type="text" placeholder="Search file names and contents…" value="${esc(S.fileSearch)}"></label>
    <div class="filters">${FILE_FILTERS.map(([k, l]) => `<button class="chip ${S.fileFilter === k ? 'active' : ''}" data-f="${k}">${l}</button>`).join('')}</div>
    <div class="list"></div></div></div>`;
  const list = $('.list', v);
  const draw = () => {
    const q = S.fileSearch.toLowerCase();
    const known = ['pdf', 'doc', 'sheet', 'slides', 'cad', 'image', 'code', 'text'];
    const rows = [...S.files].sort((a, b) => b.createdAt - a.createdAt)
      .filter(f => S.fileFilter === 'all' || f.kind === S.fileFilter || (S.fileFilter === 'other' && !known.includes(f.kind)) || (S.fileFilter === 'image' && f.kind === 'svg'))
      .filter(f => !q || f.name.toLowerCase().includes(q) || (f.text || '').toLowerCase().includes(q));
    list.innerHTML = rows.map(f => `<div class="list-row" data-id="${f.id}"><div class="fi">${f.processing ? '<span class="spinner"></span>' : icon(kindIcon[f.kind] || 'file', 18)}</div>
      <div class="main"><div class="title">${esc(f.name)}</div><div class="sub">${esc(f.kind.toUpperCase())} · ${fmtSize(f.size)} · ≈${tokens(f.text?.length || 0).toLocaleString()} tokens · ${esc(fileLocation(f))} · ${timeAgo(f.createdAt)}</div></div>
      <button class="icon-btn" data-more>${icon('dots', 16)}</button></div>`).join('') || `<div class="empty">${S.files.length ? 'No files match.' : 'Upload files here, attach them in chats, or add them to project knowledge.<br>Supported: PDF, Word, Excel, CSV, PowerPoint, OpenDocument, CAD (DXF, DWG, STL, OBJ, STEP, IGES), images, audio, code, text, ZIP, EPUB…'}</div>`;
    for (const r of $$('.list-row', list)) {
      const f = getFile(r.dataset.id);
      r.onclick = () => openPreview(f.id);
      $('[data-more]', r).onclick = (e) => { e.stopPropagation(); fileMenu(e.currentTarget, f); };
    }
  };
  $('input', v).oninput = (e) => { S.fileSearch = e.target.value; draw(); };
  for (const c of $$('[data-f]', v)) c.onclick = () => { S.fileFilter = c.dataset.f; $$('[data-f]', v).forEach(x => x.classList.toggle('active', x === c)); draw(); };
  $('[data-up]', v).onclick = () => pickFiles((files) => addFilesTo(files, { projectId: null, chatId: null }));
  draw();
}
function fileMenu(anchor, f) {
  const items = [
    { icon: 'eye', label: 'Preview', onClick: () => openPreview(f.id) },
    { icon: 'paperclip', label: 'Attach to new message', onClick: () => attachExisting(f) },
    { icon: 'download', label: 'Download original', onClick: async () => { const b = await getFileBlob(f); b ? download(f.name, b) : toast('Original file not available (imported from a backup)', 'err'); } },
    { icon: 'file', label: 'Download extracted text', onClick: () => download(f.name.replace(/\.[^.]+$/, '') + '.txt', f.text) },
    { header: 'Add to project knowledge' },
    ...S.projects.map(p => ({ icon: 'folder', label: p.name, sel: f.projectId === p.id && !f.chatId, onClick: () => copyToProject(f, p) })),
    'sep',
    { icon: 'trash', label: 'Delete', danger: true, onClick: () => deleteFile(f) },
  ];
  openMenu(anchor, items, { align: 'right' });
}
function attachExisting(f) {
  const copy = { ...f, id: uid(), chatId: null, projectId: null, createdAt: Date.now() };
  S.pending.push(copy);
  if (S.view !== 'chat') navigate(S.chatId ? '#/chat/' + S.chatId : '#/new'); else updateComposer();
  toast(`${f.name} attached to your next message`);
}
async function copyToProject(f, p) {
  if (!f.chatId && !f.projectId) { f.projectId = p.id; await saveFile(f); }
  else { const c = { ...f, id: uid(), chatId: null, projectId: p.id, createdAt: Date.now() }; S.files.push(c); await saveFile(c); }
  toast(`Added to ${p.name}`); render();
}
async function deleteFile(f) {
  if (!f || !(await confirmModal('Delete file?', `“${esc(f.name)}” will be removed${f.chatId ? ' from its chat' : ''}.`))) return;
  S.files = S.files.filter(x => x.id !== f.id);
  await db.del('files', f.id);
  if (S.previewId === f.id) S.previewId = null;
  render();
}

/* ------------------------------------------------ models page */
const POPULAR = ['llama3.2', 'llama3.1:8b', 'qwen3', 'qwen2.5-coder', 'gemma3', 'mistral', 'deepseek-r1', 'phi4', 'llava', 'qwen2.5vl', 'gpt-oss', 'nomic-embed-text'];
function renderModels(v) {
  v.innerHTML = `<div class="page"><div class="page-inner" style="max-width:860px">
    <div class="page-head"><h1>Models</h1><button class="btn" data-refresh>${icon('refresh', 16)}Refresh</button></div>
    <div class="side-card"><h4>Download a model</h4>
      <div class="pull-box"><input type="text" id="pull-name" placeholder="Model name, e.g. llama3.2, qwen3:8b, hf.co/user/repo"><button class="btn primary" data-pull>${icon('download', 16)}Pull</button></div>
      <div class="filters" style="margin:6px 0 0">${POPULAR.map(m => `<button class="chip" data-pop="${m}">${m}</button>`).join('')}</div>
      <div id="pulls"></div>
      <div class="muted" style="font-size:12px;margin-top:6px">Browse all models at ollama.com/library</div></div>
    ${S.running.length ? `<div class="section-title">Running now</div>${S.running.map(r => `<div class="model-row"><div class="main"><div class="name">${esc(r.name)}</div><div class="sub">${fmtBytes(r.size)} total · ${fmtBytes(r.size_vram || 0)} in VRAM · unloads ${r.expires_at ? timeAgo(Date.parse(r.expires_at)).replace(' ago', '').replace('just now', 'soon') : ''}</div></div><button class="btn sm" data-unload="${esc(r.name)}">Unload</button></div>`).join('')}` : ''}
    <div class="section-title">Installed (${S.models.length})</div>
    <div>${S.models.map(m => {
      const c = caps(m.name), d = m.details || {};
      const badges = [c.vision && 'vision', c.thinking && 'thinking', c.tools && 'tools', c.embeddingOnly && 'embedding'].filter(Boolean).map(b => `<span class="badge ${b === 'vision' ? 'red' : ''}">${b}</span>`).join('');
      return `<div class="model-row"><div class="fi" style="width:38px;height:38px;border-radius:10px;background:var(--accent-softer);color:var(--accent);display:grid;place-items:center">${icon('cpu', 18)}</div>
        <div class="main"><div class="name">${esc(m.name)} ${badges}${settings.model === m.name ? '<span class="badge red">default</span>' : ''}</div>
        <div class="sub">${[d.family, d.parameter_size, d.quantization_level, fmtBytes(m.size), c.ctx ? `ctx ${c.ctx.toLocaleString()}` : '', 'modified ' + timeAgo(Date.parse(m.modified_at))].filter(Boolean).map(esc).join(' · ')}</div></div>
        ${c.embeddingOnly ? '' : `<button class="btn sm" data-use="${esc(m.name)}">${settings.model === m.name ? 'Default' : 'Use'}</button>`}
        <button class="icon-btn" data-info="${esc(m.name)}" title="Details">${icon('eye', 16)}</button>
        <button class="icon-btn" data-del="${esc(m.name)}" title="Delete">${icon('trash', 16)}</button></div>`;
    }).join('') || `<div class="empty">${S.connected === false ? 'Ollama is not reachable.' : 'No models installed yet. Pull one above.'}</div>`}</div></div></div>`;
  drawPulls();
  const pull = () => { const n = $('#pull-name', v).value.trim(); if (n) pullModel(n); $('#pull-name', v).value = ''; };
  $('[data-pull]', v).onclick = pull;
  $('#pull-name', v).onkeydown = (e) => { if (e.key === 'Enter') pull(); };
  for (const b of $$('[data-pop]', v)) b.onclick = () => pullModel(b.dataset.pop);
  $('[data-refresh]', v).onclick = () => loadModels(true);
  for (const b of $$('[data-use]', v)) b.onclick = async () => { await selectModel(b.dataset.use); toast(`${b.dataset.use} is now the default model`); render(); };
  for (const b of $$('[data-unload]', v)) b.onclick = async () => { await api.unload(b.dataset.unload).catch(e => toast(e.message, 'err')); loadModels(); };
  for (const b of $$('[data-info]', v)) b.onclick = () => modelInfo(b.dataset.info);
  for (const b of $$('[data-del]', v)) b.onclick = async () => {
    if (!(await confirmModal('Delete model?', `Remove <b>${esc(b.dataset.del)}</b> from disk?`))) return;
    try { await api.remove(b.dataset.del); toast('Model deleted'); if (settings.model === b.dataset.del) { settings.model = ''; saveSettings(); } loadModels(true); } catch (e) { toast(e.message, 'err'); }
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
    for await (const p of api.pull(name)) { S.pulls[name] = { ...S.pulls[name], ...p }; drawPulls(); }
    S.pulls[name].done = true; toast(`${name} downloaded`);
    if (!settings.model) { settings.model = name; saveSettings(); }
  } catch (e) { S.pulls[name] = { status: 'error: ' + e.message, done: true }; drawPulls(); toast(`Pull failed: ${e.message}`, 'err'); }
  await loadModels(true);
  setTimeout(() => { delete S.pulls[name]; drawPulls(); }, 4000);
}
async function modelInfo(name) {
  try {
    const i = await api.show(name);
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

/* ------------------------------------------------ connectors */
function toolsMenu(anchor) {
  const m = currentModel();
  const items = [{ header: 'Connectors' }];
  if (m && !caps(m).tools) items.push({ label: `${m} can't use tools`, sub: 'Pick qwen3, llama3.1, mistral, gpt-oss…' });
  for (const p of PLUGINS) items.push({ icon: p.icon, label: p.name, sel: pState(p.id).enabled, onClick: () => { setEnabled(p.id, !pState(p.id).enabled); updateComposer(); toolsMenu(anchor); } });
  items.push('sep', { icon: 'settings', label: 'Manage connectors…', onClick: () => navigate('#/connectors') });
  openMenu(anchor, items, { align: 'right', above: true });
}

function renderConnectors(v) {
  const m = currentModel();
  v.innerHTML = `<div class="page"><div class="page-inner">
    <div class="page-head"><div><h1>Connectors</h1><div class="muted" style="margin-top:6px;max-width:680px">Give models access to your apps and data. When a connector is on, tool-capable models (qwen3, llama3.1/3.2, mistral, gpt-oss…) can use it in any chat. Anything that sends or changes data always asks for your approval first.</div></div></div>
    ${m && !caps(m).tools ? `<div class="pv-note" style="margin-bottom:14px">Your current model <b>${esc(m)}</b> doesn't support tool calling, so connectors won't be used with it.</div>` : ''}
    <div class="grid">${PLUGINS.map(p => `<div class="conn-card" data-id="${p.id}">
      <div class="top"><div class="ci">${icon(p.icon, 20)}</div><div style="flex:1;min-width:0"><h3>${esc(p.name)}</h3><div class="cat">${esc(p.category)}</div></div>
        <label class="switch" title="Enable"><input type="checkbox" ${pState(p.id).enabled ? 'checked' : ''}><span></span></label></div>
      <p>${esc(p.description)}</p>
      <div class="muted" style="font-size:12px">${(() => { try { const t = p.tools(); return t.length ? 'Tools: ' + t.map(x => esc(x.name)).join(', ') : 'No tools defined yet'; } catch { return ''; } })()}</div>
      <div class="row"><span class="st">…</span>${p.fields || p.custom ? `<button class="btn sm" data-cfg>${icon('settings', 14)}${p.custom ? 'Edit tools' : 'Set up'}</button>` : ''}</div>
    </div>`).join('')}</div></div></div>`;
  for (const card of $$('.conn-card', v)) {
    const p = getPlugin(card.dataset.id);
    $('input', card).onchange = (e) => { setEnabled(p.id, e.target.checked); updateComposer(); };
    const cfg = $('[data-cfg]', card); if (cfg) cfg.onclick = () => (p.custom ? webhookEditor() : connectorSetup(p));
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
  const m = modal({
    title: p.name, wide: true,
    body: `<p class="muted" style="margin-top:0">${esc(p.description)}</p>
      <div class="side-card" style="margin-bottom:14px"><h4>How to set up</h4>${p.setupHelp ? p.setupHelp() : ''}</div>
      ${p.fields.map(f => `<div class="field"><label>${esc(f.label)}</label>${field(f)}</div>`).join('')}
      <div class="pv-note" style="${st.connected ? 'background:#e6f4ea;color:#1e5e2e' : ''}">${st.connected ? `Connected${st.account ? ': ' + esc(st.account) : ''}` : 'Not connected'}</div>`,
    actions: [
      ...(st.connected ? [{ label: 'Disconnect', danger: true, onClick: async () => { await p.disconnect(); toast(`${p.name} disconnected`); render(); } }] : []),
      { label: 'Save', onClick: async (el) => { await saveFields(el); toast('Saved'); render(); } },
      { label: st.connected ? 'Reconnect' : 'Save & connect', primary: true, onClick: async (el) => {
        await saveFields(el);
        toast('Complete the sign-in in the popup window…');
        try { await p.connect(); setEnabled(p.id, true); toast(`${p.name} connected`); } catch (e) { toast(e.message, 'err'); }
        render();
      } },
    ],
  });
  async function saveFields(el) {
    const vals = {};
    for (const f of p.fields) { const v = $(`[name=${f.key}]`, el).value.trim(); if (f.type !== 'password' || v) vals[f.key] = v; }
    if (p.saveConfig) await p.saveConfig(vals).catch(e => toast(e.message, 'err'));
    setConfig(p.id, vals);
  }
  return m;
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
    body: `<p class="muted" style="margin-top:0">Each entry becomes a tool the model can call. Great with Zapier / Make / n8n / Power Automate webhooks or any REST API (e.g. QuickBooks Desktop via a connector, Slack, Trello, Notion, your own server). Calls go through the local server; arguments are sent as JSON (or query string for GET).</p>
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
      toast('Webhook tools saved'); render();
    } }],
  });
}

/* ============================================================== right panel */
function openPreview(id) { S.previewId = id; S.previewCustom = null; S.panelTab = 'preview'; app.classList.add('panel-open'); renderPanel(); renderTopbar(); }
function openCustomPreview(title, html) { S.previewCustom = { title, html }; S.previewId = null; S.panelTab = 'preview'; app.classList.add('panel-open'); renderPanel(); renderTopbar(); }
function renderPanel() {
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
      + group('Recent files', [...S.files].sort((a, b) => b.createdAt - a.createdAt).slice(0, 12));
    for (const k of $$('.kfile', body)) k.onclick = () => openPreview(k.dataset.id);
    $('[data-add]', body).onclick = () => pickFiles(attachFiles);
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
    <button class="icon-btn" data-dl title="Download">${icon('download', 16)}</button></div><div class="pv"></div>`;
  $('[data-attach]', body).onclick = () => { if (S.pending.includes(f)) return toast('Already attached'); attachExisting(f); };
  $('[data-dl]', body).onclick = async () => { const b = await getFileBlob(f); b ? download(f.name, b) : download(f.name + '.txt', f.text); };
  if (f.processing) { $('.pv', body).innerHTML = '<div style="display:flex;gap:8px;align-items:center" class="muted"><span class="spinner"></span>Reading file…</div>'; return; }
  renderPreview(f, $('.pv', body), { sanitize, highlight, getBlob: getFileBlob });
}

/* ============================================================== settings */
function openSettings(tab = 'general') {
  const voices = tts.voices();
  const opt = (v, cur, label = v) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(label)}</option>`;
  const chatModels = S.models.filter(m => !caps(m.name).embeddingOnly);
  const tabs = {
    appearance: appearanceHTML(settings, icon),
    general: `<div class="field"><label>Ollama server URL</label><input type="text" name="baseUrl" value="${esc(settings.baseUrl)}">
        <div class="help">Default <code>ollama</code> uses the built-in proxy (set <code>OLLAMA_HOST</code> when starting server.py). For a direct URL like <code>http://localhost:11434</code>, start Ollama with <code>OLLAMA_ORIGINS=*</code>.</div>
        <button class="btn sm" data-test style="margin-top:6px">Test connection</button> <span id="test-res" class="muted" style="font-size:13px"></span></div>
      <div class="field-row"><div class="field"><label>Default model</label><select name="model">${opt('', settings.model, '— select —')}${chatModels.map(m => opt(m.name, settings.model)).join('')}</select></div>
        <div class="field"><label>Your name</label><input type="text" name="userName" value="${esc(settings.userName)}" placeholder="For the greeting"></div></div>
      <div class="field"><label>System prompt (all chats)</label><textarea name="systemPrompt" placeholder="e.g. You are a helpful assistant. Answer in clear, well-structured Markdown.">${esc(settings.systemPrompt)}</textarea></div>
      <label class="check"><input type="checkbox" name="autoTitle" ${settings.autoTitle ? 'checked' : ''}>Generate chat titles automatically</label>
      <label class="check"><input type="checkbox" name="sendDate" ${settings.sendDate ? 'checked' : ''}>Tell the model the current date & time</label>`,
    model: `<div class="field-row">
        <div class="field"><label>Temperature: <b data-out="temperature">${settings.temperature}</b></label><input type="range" name="temperature" min="0" max="2" step="0.05" value="${settings.temperature}"><div class="help">Lower = focused, higher = creative</div></div>
        <div class="field"><label>Top P: <b data-out="topP">${settings.topP}</b></label><input type="range" name="topP" min="0" max="1" step="0.05" value="${settings.topP}"></div>
        <div class="field"><label>Context window (num_ctx)</label><select name="numCtx">${[2048, 4096, 8192, 16384, 32768, 65536, 131072].map(n => opt(n, settings.numCtx, n.toLocaleString() + ' tokens')).join('')}</select><div class="help">Bigger fits more file content but uses more memory</div></div>
        <div class="field"><label>Max output tokens (num_predict)</label><input type="number" name="numPredict" value="${settings.numPredict}"><div class="help">-1 = unlimited</div></div>
        <div class="field"><label>Top K</label><input type="number" name="topK" value="${settings.topK}"></div>
        <div class="field"><label>Repeat penalty</label><input type="number" step="0.05" name="repeatPenalty" value="${settings.repeatPenalty}"></div>
        <div class="field"><label>Seed (blank = random)</label><input type="text" name="seed" value="${esc(settings.seed)}"></div>
        <div class="field"><label>Keep model loaded</label><select name="keepAlive">${['0', '5m', '30m', '1h', '24h', '-1'].map(k => opt(k, settings.keepAlive, k === '-1' ? 'forever' : k === '0' ? 'unload immediately' : k)).join('')}</select></div>
      </div>
      <div class="field"><label>Max characters per file sent to the model</label><input type="number" name="maxFileChars" value="${settings.maxFileChars}"><div class="help">Longer files are truncated (≈4 characters per token)</div></div>`,
    voice: `<div class="field"><label>Voice (text-to-speech)</label><select name="ttsVoice">${opt('', settings.ttsVoice, 'System default')}${voices.map(v => opt(v.voiceURI, settings.ttsVoice, `${v.name} (${v.lang})${v.localService ? '' : ' · online'}`)).join('')}</select>
        ${tts.supported ? '' : '<div class="help">Not supported in this browser.</div>'}</div>
      <div class="field-row"><div class="field"><label>Speed: <b data-out="ttsRate">${settings.ttsRate}</b></label><input type="range" name="ttsRate" min="0.5" max="2" step="0.05" value="${settings.ttsRate}"></div>
        <div class="field"><label>Pitch: <b data-out="ttsPitch">${settings.ttsPitch}</b></label><input type="range" name="ttsPitch" min="0.5" max="1.5" step="0.05" value="${settings.ttsPitch}"></div></div>
      <button class="btn sm" data-tts-test>${icon('speaker', 14)}Test voice</button>
      <label class="check" style="margin-top:14px"><input type="checkbox" name="ttsAuto" ${settings.ttsAuto ? 'checked' : ''}>Read every response aloud automatically</label>
      <div class="field-row" style="margin-top:8px"><div class="field"><label>Speech-to-text engine</label><select name="sttEngine">
          ${opt('auto', settings.sttEngine, 'Automatic')}${opt('browser', settings.sttEngine, 'Browser (Chrome/Edge/Safari)' + (stt.Rec ? '' : ' — unavailable'))}${opt('whisper', settings.sttEngine, 'Local Whisper (offline)' + (stt.whisper ? '' : ' — not installed'))}</select>
          <div class="help">Local Whisper: <code>pip install faster-whisper</code> then restart server.py</div></div>
        <div class="field"><label>Recognition language</label><input type="text" name="sttLang" value="${esc(settings.sttLang)}" placeholder="en-US, fr-CA, es-ES…"></div></div>`,
    data: `<p class="muted" style="margin-top:0">Chats, projects, files and settings are stored by the Ollama Studio server on your main computer (<code>data/studio.db</code>) and stay in sync on every device and browser you open it from. Nothing is sent anywhere else except to your Ollama server and the connectors you turn on.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-export>${icon('download', 16)}Export backup</button><button class="btn" data-import>${icon('upload', 16)}Import backup</button><button class="btn danger" data-wipe>${icon('trash', 16)}Delete all data</button></div>
      <div class="help" style="margin-top:8px">Backups include chats, projects and extracted file text (original binaries are not included).</div>
      <div class="section-title" style="font-size:15px">Keyboard shortcuts</div>
      <div style="font-size:13.5px;line-height:2"><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>O</kbd> new chat · <kbd>Ctrl</kbd>+<kbd>K</kbd> search chats · <kbd>Ctrl</kbd>+<kbd>B</kbd> toggle sidebar · <kbd>Ctrl</kbd>+<kbd>.</kbd> files panel · <kbd>Ctrl</kbd>+<kbd>U</kbd> attach files · <kbd>Esc</kbd> stop generating</div>`,
  };
  const m = modal({
    title: 'Settings', wide: true,
    body: `<div class="settings-tabs" style="margin:0 -22px 16px">${[['general', 'General'], ['appearance', 'Appearance'], ['model', 'Model'], ['voice', 'Voice'], ['data', 'Data']].map(([k, l]) => `<button data-tab="${k}" class="${k === tab ? 'active' : ''}">${l}</button>`).join('')}</div><div id="st-body">${tabs[tab]}</div>`,
    onMount: (el, close) => {
      for (const b of $$('[data-tab]', el)) b.onclick = () => { close(); openSettings(b.dataset.tab); };
      for (const inp of $$('#st-body [name]', el)) {
        inp.addEventListener(inp.type === 'range' || inp.type === 'text' || inp.tagName === 'TEXTAREA' || inp.type === 'number' ? 'input' : 'change', () => {
          const k = inp.name; let val = inp.type === 'checkbox' ? inp.checked : inp.value;
          if (['temperature', 'topP', 'topK', 'numCtx', 'repeatPenalty', 'numPredict', 'maxFileChars', 'ttsRate', 'ttsPitch', 'chatSize', 'chatWidth'].includes(k)) val = +val;
          settings[k] = val; saveSettings();
          const out = $(`[data-out=${k}]`, el); if (out) out.textContent = val;
          if (k === 'baseUrl') checkConnection();
          if (tab === 'appearance') applyAppearance(settings);
          if (['model', 'userName', 'appName', 'assistantName', 'showAvatar', 'greetingText'].includes(k)) render();
        });
      }
      $('[data-test]', el)?.addEventListener('click', async () => {
        const r = $('#test-res', el); r.textContent = 'Testing…';
        try { const v = await api.version(); r.textContent = `✓ Connected — Ollama ${v.version}`; r.style.color = '#2e7d32'; loadModels(true); } catch (e) { r.textContent = '✗ ' + e.message; r.style.color = 'var(--accent)'; }
      });
      const reopen = () => { applyAppearance(settings); render(); close(); openSettings('appearance'); };
      for (const b of $$('[data-theme]', el)) b.onclick = () => { settings.theme = b.dataset.theme; settings.colors = {}; saveSettings(); reopen(); };
      for (const inp of $$('[data-color]', el)) {
        inp.addEventListener('input', () => { settings.colors = { ...settings.colors, [inp.dataset.color]: inp.value }; saveSettings(); applyAppearance(settings); });
        inp.addEventListener('change', reopen);
      }
      $('[data-reset-colors]', el)?.addEventListener('click', () => { settings.colors = {}; saveSettings(); reopen(); });
      $('[data-logo-up]', el)?.addEventListener('click', () => pickFiles(async ([f]) => {
        try { await setLogoFromFile(f); pushMeta('logo'); toast('Logo updated'); reopen(); } catch (e) { toast('Could not read that image: ' + e.message, 'err'); }
      }));
      $('[data-logo-reset]', el)?.addEventListener('click', () => { resetLogo(); pushMeta('logo'); reopen(); });
      $('[data-tts-test]', el)?.addEventListener('click', () => tts.speak('Hello! This is how I will sound when reading responses aloud.'));
      $('[data-export]', el)?.addEventListener('click', exportAll);
      $('[data-import]', el)?.addEventListener('click', () => { close(); importAll(); });
      $('[data-wipe]', el)?.addEventListener('click', async () => {
        close();
        if (!(await confirmModal('Delete all data?', 'All chats, projects and files will be permanently deleted from this browser.', 'Delete everything'))) return;
        for (const s of ['chats', 'projects', 'files']) await db.clear(s);
        S.chats = []; S.projects = []; S.files = []; S.pending = [];
        navigate('#/new'); toast('All data deleted');
      });
    },
  });
  if (tts.supported && !voices.length) tts.onvoices = () => { if (m.el.isConnected && tab === 'voice') { m.close(); openSettings('voice'); } tts.onvoices = null; };
}
async function exportAll() {
  const data = { app: 'ollama-studio', version: 1, exportedAt: new Date().toISOString(), projects: S.projects, chats: S.chats, files: S.files.map(({ data, ...f }) => f) };
  download(`ollama-studio-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data), 'application/json');
}
function importAll() {
  pickFiles(async ([file]) => {
    try {
      const data = JSON.parse(await file.text());
      if (data.app !== 'ollama-studio') throw new Error('Not an Ollama Studio backup');
      let n = 0;
      for (const p of data.projects || []) { await db.put('projects', p); n++; }
      for (const c of data.chats || []) { await db.put('chats', c); n++; }
      for (const f of data.files || []) { await db.put('files', f); n++; }
      await syncPull(); render(); toast(`Imported ${n} items`);
    } catch (e) { toast('Import failed: ' + e.message, 'err'); }
  });
}

/* ============================================================== Ollama connection & models */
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
    b.innerHTML = `<b>Can't reach Ollama</b> at <code>${esc(settings.baseUrl)}</code>. Make sure Ollama is running (<code>ollama serve</code>) and this page is served by <code>python3 server.py</code>. <a href="#" data-open-settings>Connection settings</a>`;
    $('[data-open-settings]', b).onclick = (ev) => { ev.preventDefault(); openSettings('general'); };
  }
}
async function loadModels(force = false) {
  try {
    const [tags, ps] = await Promise.all([api.tags(), api.ps().catch(() => ({ models: [] }))]);
    S.models = (tags.models || []).sort((a, b) => a.name.localeCompare(b.name));
    S.running = ps.models || [];
    await Promise.all(S.models.map(async (m) => {
      if (S.caps[m.name] && !force) return;
      try {
        const i = await api.show(m.name);
        const cp = i.capabilities || [];
        const fam = [m.details?.family, ...(m.details?.families || [])].join(' ');
        const ctxKey = Object.keys(i.model_info || {}).find(k => k.endsWith('.context_length'));
        S.caps[m.name] = {
          vision: cp.includes('vision') || /clip|mllama/.test(fam),
          thinking: cp.includes('thinking'),
          tools: cp.includes('tools'),
          embeddingOnly: cp.length ? (cp.includes('embedding') && !cp.includes('completion')) : /bert|embed/.test(fam + m.name),
          ctx: ctxKey ? i.model_info[ctxKey] : null,
        };
      } catch { S.caps[m.name] = {}; }
    }));
    const usable = S.models.filter(m => !caps(m.name).embeddingOnly);
    if (!usable.find(m => m.name === settings.model) && usable.length) { settings.model = usable[0].name; saveSettings(); }
  } catch (e) { console.warn(e); }
  if (S.view === 'models') renderModels($('#view'));
  updateComposer();
}

/* ============================================================== data & boot */
const DEVICE_KEYS = ['baseUrl', 'ttsVoice', 'sttEngine']; // differ per device, never synced
async function loadData() {
  const snap = await db.changes(0);
  S.seq = snap.seq;
  S.chats = []; S.projects = []; S.files = [];
  for (const c of snap.changes) applyChange(c);
}

/** Apply one change from the server feed to local state. Returns true if it touched what's on screen. */
function applyChange(c) {
  if (c.store === 'meta') {
    if (c.deleted) return false;
    (S.metaSeen ||= {})[c.id] = true;
    if (c.id === 'settings') { for (const [k, v] of Object.entries(c.doc.values || {})) if (!DEVICE_KEYS.includes(k)) settings[k] = v; localStorage.setItem('os.settings', JSON.stringify(settings)); applyAppearance(settings); }
    if (c.id === 'logo') { if (c.doc.data) localStorage.setItem('os.logo', c.doc.data); else resetLogo(); applyAppearance(settings); }
    if (c.id === 'plugins') setPluginsState(c.doc.state || {});
    return true;
  }
  const list = S[c.store]; if (!list) return false;
  if (c.store === 'chats' && S.gen?.chatId === c.id) return false; // never clobber a reply being written here
  const i = list.findIndex(x => x.id === c.id);
  if (c.deleted) { if (i >= 0) list.splice(i, 1); }
  else if (i >= 0) { const keep = list[i].data; list[i] = c.doc; if (keep && c.doc.blobId) list[i].data = keep; }
  else list.push(c.doc);
  return (S.view === 'chat' && c.id === S.chatId) || ['projects', 'project', 'files', 'chats'].includes(S.view) || (c.store === 'files' && S.previewId === c.id);
}

let syncing = false;
async function syncPull() {
  if (syncing) return;
  syncing = true;
  try {
    const r = await db.changes(S.seq || 0);
    let touched = false, any = false;
    for (const c of r.changes) { if (db.isOwn(c.seq)) continue; any = true; touched = applyChange(c) || touched; }
    S.seq = Math.max(S.seq || 0, r.seq);
    if (any) {
      const busy = S.gen || S.editingId || $('.modal-back') || document.activeElement?.closest?.('.project-layout, .page .searchbox');
      if (touched && !busy) render(); else { renderSidebar(); renderTopbar(); }
      if (S.chatId && !getChat()) navigate('#/new');
    }
    S.syncError = false;
  } catch (e) { if (!S.syncError) console.warn('sync', e); S.syncError = true; }
  syncing = false;
}

/** Push device-independent settings, the logo and connector setup to the server (debounced). */
const metaTimers = {};
function pushMeta(id) {
  clearTimeout(metaTimers[id]);
  metaTimers[id] = setTimeout(() => {
    let doc;
    if (id === 'settings') doc = { id, values: Object.fromEntries(Object.entries(settings).filter(([k]) => !DEVICE_KEYS.includes(k))) };
    if (id === 'logo') { const l = localStorage.getItem('os.logo'); doc = { id, data: l || null }; }
    if (id === 'plugins') doc = { id, state: getPluginsState() };
    db.put('meta', doc).catch(e => toast('Could not save to the server: ' + e.message, 'err'));
  }, 400);
}

/** One-time move of data saved by older versions (in this browser only) to the shared server storage. */
async function migrateLegacy() {
  if (localStorage.getItem('os.migrated')) return;
  const old = await readLegacy();
  const total = old ? old.projects.length + old.chats.length + old.files.length : 0;
  if (total) {
    toast(`Moving ${total} saved items from this browser to shared storage…`);
    const have = (store, id) => S[store].some(x => x.id === id);
    for (const store of ['projects', 'files', 'chats']) {
      for (const rec of old[store]) {
        if (have(store, rec.id)) continue;
        try { await db.put(store, rec); S[store].push(rec); } catch (e) { console.warn('migrate', store, rec.id, e); }
      }
    }
    toast('Done — your projects, chats and files are now synced across devices.');
  }
  // Share this browser's look & connectors too, unless the server already has them.
  if (!S.metaSeen?.settings && localStorage.getItem('os.settings')) pushMeta('settings');
  if (!S.metaSeen?.logo && localStorage.getItem('os.logo')) pushMeta('logo');
  if (!S.metaSeen?.plugins && localStorage.getItem('os.plugins')) pushMeta('plugins');
  localStorage.setItem('os.migrated', '1');
}

function bindGlobal() {
  $('#new-chat').onclick = () => { S.draft = ''; navigate('#/new'); };
  for (const b of $$('.sb-nav .nav-item')) b.onclick = () => navigate('#/' + b.dataset.view);
  $('#open-settings').onclick = () => openSettings();
  $('#sb-toggle').onclick = $('#sb-open').onclick = () => app.classList.toggle('sb-collapsed');
  $('#panel-toggle').onclick = () => { app.classList.toggle('panel-open'); renderPanel(); renderTopbar(); };
  $('#panel-close').onclick = () => { app.classList.remove('panel-open'); renderTopbar(); };
  for (const b of $$('.panel-tabs button')) b.onclick = () => { S.panelTab = b.dataset.tab; renderPanel(); };
  $('#chat-menu-btn').onclick = (e) => getChat() && chatMenu(e.currentTarget, getChat());
  window.addEventListener('hashchange', route);

  // drag & drop
  const main = $('#main'); let depth = 0;
  main.addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) { depth++; main.classList.add('dragging'); } });
  main.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; main.classList.remove('dragging'); } });
  main.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
  main.addEventListener('drop', (e) => {
    e.preventDefault(); depth = 0; main.classList.remove('dragging');
    const files = [...(e.dataTransfer?.files || [])]; if (!files.length) return;
    if (S.view === 'project') addFilesTo(files, { projectId: S.projectId, chatId: null });
    else if (S.view === 'files') addFilesTo(files, { projectId: null, chatId: null });
    else { if (S.view !== 'chat') navigate('#/new'); attachFiles(files); }
  });

  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape') { if (!$('#menu').hidden) return closeMenu(); if (S.gen) return stopGeneration(); if (tts.active) return tts.stop(); }
    if (mod && e.shiftKey && e.key.toLowerCase() === 'o') { e.preventDefault(); S.draft = ''; navigate('#/new'); }
    else if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); navigate('#/chats'); }
    else if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); app.classList.toggle('sb-collapsed'); }
    else if (mod && e.key === '.') { e.preventDefault(); $('#panel-toggle').click(); }
    else if (mod && e.key.toLowerCase() === 'u') { e.preventDefault(); pickFiles(attachFiles); }
  });
  window.addEventListener('beforeunload', (e) => { if (S.gen) { e.preventDefault(); e.returnValue = ''; } });
}

async function boot() {
  applyAppearance(settings);
  initPlugins({ getFiles: () => S.files, processFile, toast, onChange: () => pushMeta('plugins') });
  bindGlobal();
  try { await loadData(); } catch (e) {
    $('#view').innerHTML = `<div class="page"><div class="empty">Can't load your data from the Ollama Studio server: ${esc(e.message)}<br>Make sure <code>python3 server.py</code> is running.</div></div>`;
    return;
  }
  if (innerWidth < 760) app.classList.add('sb-collapsed');
  route();
  await migrateLegacy();
  route();
  setInterval(syncPull, 4000);
  window.addEventListener('focus', syncPull);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncPull(); });
  await checkConnection();
  setInterval(checkConnection, 20000);
  setInterval(() => { if (S.connected) api.ps().then(r => { S.running = r.models || []; }).catch(() => {}); }, 30000);
}
boot();
