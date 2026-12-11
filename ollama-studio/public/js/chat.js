// Chat: composer, attachments, messages, streaming generation with tools, voice mode, chat list.
import { BargeIn } from './bargein.js';
import { uid } from './db.js';
import { icon } from './icons.js';
import { processFile, kindIcon, esc, fmtSize } from './files.js';
import { $, $$, toast, timeAgo, download, copyText, fmtBytes, renderMD, highlight, openMenu, promptModal, confirmModal } from './ui.js';
import { S, A, settings, saveSettings, save, remove, getChat, getProject, getFile, getSpace, caps, inSpace, getRec } from './state.js';
import { activeTools, enabledPlugins, PLUGINS, isEnabled, setEnabled } from './plugins.js';
import { rowHTML, bindRows, filterBarHTML, bindFilterBar, filterToQuery, matches, organizeItems, tagChip } from './org.js';
import { getAssistant, avatarHTML, assistantMenu } from './assistants.js';
import { attachSlash, runSlashCommand } from './prompts.js';
import { noteFromAnswer } from './notes.js';
import { extractTasks } from './tasks.js';

export const tokens = (n) => Math.ceil(n / 4);
export const keepAlive = () => (settings.keepAlive === '-1' ? -1 : settings.keepAlive === '0' ? 0 : settings.keepAlive || '5m');
export const projectFiles = (pid) => S.files.filter(f => f.projectId === pid && !f.chatId);
const chatFiles = (chat) => (chat?.messages || []).flatMap(m => m.fileIds || []).map(getFile).filter(Boolean);
const logoImg = (size) => `<img src="${esc(A.getLogo())}" width="${size}" height="${size}" alt="" style="display:block;border-radius:50%">`;

function greeting() {
  const h = new Date().getHours();
  const g = h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  if (settings.greetingText) return esc(settings.greetingText.replace(/\{name\}/g, settings.userName || '').replace(/,\s*$/, ''));
  return settings.userName ? `${g}, ${esc(settings.userName)}` : g;
}

/* ============================================================== code blocks & thinking */
const EXT_FOR = { javascript: 'js', js: 'js', typescript: 'ts', python: 'py', py: 'py', html: 'html', css: 'css', json: 'json', bash: 'sh', sh: 'sh', shell: 'sh', java: 'java', c: 'c', cpp: 'cpp', csharp: 'cs', go: 'go', rust: 'rs', ruby: 'rb', php: 'php', sql: 'sql', yaml: 'yml', xml: 'xml', svg: 'svg', markdown: 'md', csv: 'csv' };
export function enhanceCode(root, final) {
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
    if (pv) pv.onclick = () => A.openCustomPreview(lang === 'svg' ? 'SVG preview' : 'HTML preview', code.textContent);
  }
  for (const a of $$('a', root)) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
}
export function splitThink(m) {
  let thinking = m.thinking || '', content = m.content || '', open = false;
  const r = content.match(/^\s*<think>([\s\S]*?)(<\/think>|$)/);
  if (r) { thinking += r[1]; content = content.slice(r[0].length); open = !r[2]; }
  return { thinking: thinking.trim(), content: content.replace(/^\s+/, ''), open };
}

/* ============================================================== chats: create, menu, delete */
export function defaultModel(assistantId) {
  return getAssistant(assistantId)?.model || getSpace().model || settings.model;
}
export function newChat(projectId = null) {
  const assistantId = S.draftAssistantId || null;
  const context = S.draftContext || null; S.draftContext = null; // e.g. "ask about this note"
  return { id: uid(), context, title: 'New chat', projectId, model: S.draftModel || defaultModel(assistantId), assistantId, folderId: S.draftFolderId || null, spaceId: S.spaceId, tags: [], messages: [], createdAt: Date.now(), updatedAt: Date.now() };
}
export const saveChat = (chat) => save('chats', chat);
export function chatMenu(anchor, chat) {
  openMenu(anchor, [
    { icon: 'edit', label: 'Rename', onClick: () => renameChat(chat) },
    { icon: 'folder', label: 'Move to project…', onClick: () => moveChat(chat, anchor) },
    { icon: 'task', label: 'Find tasks in this chat…', onClick: () => extractTasks(chat) },
    { icon: 'note', label: 'Save whole chat as a note', onClick: () => A.newNote({ title: chat.title, body: chatMarkdown(chat), projectId: chat.projectId, folderId: chat.folderId, tags: [...(chat.tags || [])], source: { type: 'chat', id: chat.id } }) },
    { icon: 'export', label: 'Export as Markdown', onClick: () => exportChat(chat, 'md') },
    { icon: 'download', label: 'Export as JSON', onClick: () => exportChat(chat, 'json') },
    'sep', ...organizeItems('chats', [chat], anchor), 'sep',
    { icon: 'trash', label: 'Delete', danger: true, onClick: () => deleteChats([chat]) },
  ], { align: anchor.closest('#topbar') ? 'right' : 'left' });
}
export async function renameChat(chat) {
  const t = await promptModal('Rename chat', 'Title', chat.title);
  if (t?.trim()) { chat.title = t.trim(); chat.autoTitled = true; await saveChat(chat); A.render(); }
}
function moveChat(chat, anchor) {
  const items = [{ header: 'Move to project' }, { label: 'No project', sel: !chat.projectId, onClick: async () => { chat.projectId = null; await saveChat(chat); A.render(); } }];
  for (const p of S.projects.filter(p => inSpace(p) && !p.archived)) items.push({ icon: 'folder', label: p.name, sel: chat.projectId === p.id, onClick: async () => { chat.projectId = p.id; await saveChat(chat); toast(`Moved to ${p.name}`); A.render(); } });
  items.push('sep', { icon: 'plus', label: 'New project…', onClick: async () => { const p = await A.createProject(); if (p) { chat.projectId = p.id; await saveChat(chat); A.render(); } } });
  openMenu(anchor, items, { align: anchor.closest('#topbar') ? 'right' : 'left' });
}
export async function deleteChats(chats) {
  const one = chats.length === 1;
  if (!(await confirmModal(one ? 'Delete chat?' : `Delete ${chats.length} chats?`, one ? `“${esc(chats[0].title)}” and its attached files will be permanently deleted.` : 'These chats and their attached files will be permanently deleted.'))) return false;
  for (const chat of chats) {
    if (S.gen?.chatId === chat.id) S.gen.ctrl.abort();
    for (const f of S.files.filter(f => f.chatId === chat.id)) await remove('files', f.id);
    await remove('chats', chat.id);
  }
  if (chats.some(c => c.id === S.chatId)) A.navigate(chats[0].projectId ? '#/project/' + chats[0].projectId : '#/new'); else A.render();
  return true;
}
function chatMarkdown(chat) {
  const md = [];
  for (const m of chat.messages) {
    const files = (m.fileIds || []).map(getFile).filter(Boolean).map(f => f.name);
    md.push(`### ${m.role === 'user' ? (settings.userName || 'You') : (getAssistant(chat.assistantId)?.name || 'Assistant')}`, files.length ? `_Attachments: ${files.join(', ')}_\n` : '', splitThink(m).content, '');
  }
  return md.join('\n');
}
function exportChat(chat, fmt) {
  const safe = chat.title.replace(/[^\w\- ]+/g, '').trim() || 'chat';
  if (fmt === 'json') return download(safe + '.json', JSON.stringify(chat, null, 2), 'application/json');
  download(safe + '.md', `# ${chat.title}\n_Model: ${chat.model} · ${new Date(chat.createdAt).toLocaleString()}_\n\n${chatMarkdown(chat)}`, 'text/markdown');
}

/* ============================================================== composer */
export function composerHTML(placeholder = 'How can I help you today?') {
  return `<div class="composer-wrap"><div class="voice-bar" hidden></div>
    <div class="composer"><div class="att-list"></div>
      <textarea rows="1" placeholder="${esc(placeholder)}"></textarea>
      <div class="row">
        <button class="tool" data-act="attach" title="Attach files (PDF, Word, Excel, CSV, CAD, images, code…)">${icon('plus', 17)}</button>
        <button class="tool asst-chip" data-act="assistant" title="Choose an assistant"></button>
        <button class="tool" data-act="think" title="Extended thinking (for reasoning models)">${icon('bulb', 16)}<span>Think</span></button>
        <button class="tool" data-act="voice" title="Voice conversation mode (speak & listen)">${icon('headphones', 16)}</button>
        <button class="tool" data-act="tools" title="Connectors (tools the model can use)">${icon('plug', 16)}<span class="tools-count"></span></button>
        <div class="spacer"></div>
        <button class="model-btn" data-act="model" title="Choose model"><span></span>${icon('down', 14)}</button>
        <button class="tool" data-act="mic" title="Dictate (speech-to-text)">${icon('mic', 16)}</button>
        <button class="send-btn" data-act="send"></button>
      </div>
    </div>
    <div class="hint"><kbd>Enter</kbd> send · <kbd>Shift</kbd>+<kbd>Enter</kbd> new line · <kbd>/</kbd> prompts &amp; commands · <kbd>Ctrl</kbd>+<kbd>K</kbd> search</div></div>`;
}
export function bindComposer(root, onSend = sendMessage) {
  const ta = $('textarea', root);
  ta.value = S.draft;
  const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 320) + 'px'; };
  attachSlash(ta, (v) => { S.draft = v; grow(); updateComposer(); });
  ta.oninput = () => { S.draft = ta.value; grow(); updateComposer(); };
  ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!S.gen) onSend(); } };
  ta.onpaste = (e) => { const files = [...(e.clipboardData?.files || [])]; if (files.length) { e.preventDefault(); attachFiles(files); } };
  $('[data-act=attach]', root).onclick = () => A.pickFiles((files) => attachFiles(files));
  $('[data-act=think]', root).onclick = () => { settings.think = !settings.think; saveSettings(); updateComposer(); };
  $('[data-act=voice]', root).onclick = toggleVoiceMode;
  $('[data-act=tools]', root).onclick = (e) => toolsMenu(e.currentTarget);
  $('[data-act=mic]', root).onclick = toggleDictation;
  $('[data-act=model]', root).onclick = (e) => modelMenu(e.currentTarget);
  $('[data-act=assistant]', root).onclick = (e) => assistantMenu(e.currentTarget, currentAssistantId(), pickAssistant);
  $('[data-act=send]', root).onclick = () => (S.gen ? stopGeneration() : onSend());
  S.composer = root;
  grow(); updateComposer(); renderVoiceBar();
  setTimeout(() => { if (!('ontouchstart' in window)) ta.focus(); }, 0);
}
const currentAssistantId = () => (getChat() ? getChat().assistantId : S.draftAssistantId) || null;
async function pickAssistant(id) {
  const chat = getChat();
  const a = getAssistant(id);
  if (chat) { chat.assistantId = id; if (a?.model) chat.model = a.model; await saveChat(chat); }
  else { S.draftAssistantId = id; S.draftModel = a?.model || null; }
  if (a) toast(`${a.name} will answer${chat ? ' from now on' : ''}`);
  A.render();
}
export function currentModel() { return getChat()?.model || S.draftModel || defaultModel(S.draftAssistantId); }
export function updateComposer() {
  const root = S.composer; if (!root?.isConnected) return;
  const m = currentModel();
  $('.model-btn span', root).textContent = m || 'Select a model';
  const think = $('[data-act=think]', root);
  think.hidden = !caps(m).thinking;
  think.classList.toggle('on', !!settings.think);
  const a = getAssistant(currentAssistantId());
  const ac = $('[data-act=assistant]', root);
  ac.innerHTML = a ? `${avatarHTML(a, 18)}<span>${esc(a.name)}</span>` : `${icon('bot', 16)}`;
  ac.classList.toggle('on', !!a);
  const tools = activeTools(a?.connectors);
  const nTools = new Set(tools.map(t => t.plugin.id)).size;
  const tb = $('[data-act=tools]', root);
  tb.classList.toggle('on', nTools > 0 && caps(m).tools !== false);
  $('.tools-count', tb).textContent = nTools || '';
  $('.tools-count', tb).hidden = !nTools;
  tb.title = nTools ? `${nTools} connector${nTools > 1 ? 's' : ''} on${m && !caps(m).tools ? ` — ${m} can't use tools` : ''}` : 'Connectors (tools the model can use)';
  $('[data-act=voice]', root).classList.toggle('on', S.voiceMode);
  const mic = $('[data-act=mic]', root);
  mic.classList.toggle('listening', S.dictating);
  mic.hidden = !A.stt.supported && !S.dictating;
  const send = $('[data-act=send]', root);
  send.innerHTML = icon(S.gen ? 'stop' : 'send', 18);
  send.title = S.gen ? 'Stop (Esc)' : 'Send';
  send.disabled = !S.gen && !S.draft.trim() && !S.pending.length;
  const list = $('.att-list', root);
  list.hidden = !S.pending.length;
  list.innerHTML = S.pending.map(f => attChip(f, true)).join('');
  for (const el of $$('.att', list)) {
    el.onclick = () => A.openPreview(el.dataset.id);
    const rm = $('.rm', el);
    if (rm) rm.onclick = (e) => { e.stopPropagation(); S.pending = S.pending.filter(f => f.id !== el.dataset.id); updateComposer(); A.renderPanel(); };
  }
}
export function attChip(f, removable = false) {
  const ext = (f.name.match(/\.([^.]+)$/) || [, f.kind])[1];
  const thumb = f.kind === 'image' && f.images?.[0] ? `<img src="data:image/jpeg;base64,${f.images[0]}">` : f.processing ? '<span class="spinner"></span>' : icon(kindIcon[f.kind] || 'file', 18);
  return `<div class="att" data-id="${f.id}" title="${esc(f.name)}${f.note ? '\n' + esc(f.note) : ''}"><div class="thumb">${thumb}</div>
    <div class="meta"><div class="name">${esc(f.name)}</div><div class="sub">${esc(ext)} · ${f.processing ? 'reading…' : fmtSize(f.size)}</div></div>
    ${removable ? `<button class="rm" title="Remove">${icon('x', 12)}</button>` : ''}</div>`;
}

/* ============================================================== files in chats */
export async function ingest(file, target) {
  const ph = { id: uid(), name: file.name, size: file.size, kind: 'text', processing: true, createdAt: Date.now(), spaceId: S.spaceId, tags: [], ...target };
  return { ph, done: (async () => {
    const rec = await processFile(file, { sttUrl: A.stt.whisper ? 'stt' : null });
    Object.assign(ph, rec, { id: ph.id, processing: false, spaceId: S.spaceId, ...target });
    return ph;
  })() };
}
export async function attachFiles(files) {
  for (const file of files) {
    const { ph, done } = await ingest(file, {});
    S.pending.push(ph);
    updateComposer();
    done.then((f) => {
      if (f.note) toast(`${f.name}: ${f.note}`);
      if (f.images?.length && !caps(currentModel()).vision) toast(`${f.name} contains images — pick a vision model (e.g. gemma3, qwen2.5vl, llava) to let the model see them.`);
      updateComposer(); A.renderPanel();
    }).catch((e) => { S.pending = S.pending.filter(p => p !== ph); toast(`Couldn't read ${file.name}: ${e.message}`, 'err'); updateComposer(); });
  }
  A.renderPanel();
}

/* ============================================================== model & tools menus */
function modelMenu(anchor) {
  const cur = currentModel();
  const items = [{ header: 'Models' }];
  const chatModels = S.models.filter(m => !caps(m.name).embeddingOnly);
  for (const m of chatModels) {
    const c = caps(m.name);
    const badges = [c.vision && 'vision', c.thinking && 'thinking', c.tools && 'tools'].filter(Boolean).map(b => `<span class="badge ${b === 'vision' ? 'red' : ''}">${b}</span>`).join('');
    items.push({ html: `${esc(m.name)}${badges}`, sub: `${m.details?.parameter_size || ''} · ${fmtBytes(m.size)}`, sel: m.name === cur, onClick: () => selectModel(m.name) });
  }
  if (!chatModels.length) items.push({ label: S.connected === false ? 'Ollama is offline' : 'No models installed', sub: 'Pull one from the Models page' });
  items.push('sep', { icon: 'cpu', label: 'Manage models…', onClick: () => A.navigate('#/models') });
  openMenu(anchor, items, { align: 'right', above: true });
}
export async function selectModel(name, { asDefault = false } = {}) {
  if (asDefault) { settings.model = name; saveSettings(); }
  const chat = getChat();
  if (chat) { chat.model = name; await saveChat(chat); } else if (!asDefault) S.draftModel = name;
  updateComposer();
}
function toolsMenu(anchor) {
  const m = currentModel();
  const a = getAssistant(currentAssistantId());
  const items = [{ header: `Connectors · ${getSpace().name}` }];
  if (m && !caps(m).tools) items.push({ label: `${m} can't use tools`, sub: 'Pick qwen3, llama3.1, mistral, gpt-oss…' });
  if (a?.connectors) items.push({ label: `${a.name} uses its own connectors`, sub: a.connectors.map(id => PLUGINS.find(p => p.id === id)?.name).filter(Boolean).join(', ') || 'none' });
  for (const p of PLUGINS) items.push({ icon: p.icon, label: p.name, sel: isEnabled(p.id), keepOpen: true, onClick: () => { setEnabled(p.id, !isEnabled(p.id)); updateComposer(); toolsMenu(anchor); } });
  items.push('sep', { icon: 'settings', label: 'Manage connectors…', onClick: () => A.navigate('#/connectors') });
  openMenu(anchor, items, { align: 'right', above: true });
}

/* ============================================================== chat view */
export function renderChat(v) {
  const chat = getChat();
  if (!chat || !chat.messages.length) {
    const p = getProject(S.draftProjectId);
    const a = getAssistant(S.draftAssistantId);
    const folder = getRec('folders', S.draftFolderId);
    v.innerHTML = `<div class="welcome"><h1><span class="logo">${a ? avatarHTML(a, 44) : logoImg(44)}</span>${p ? esc(p.name) : a ? esc(a.name) : greeting()}</h1>
      ${folder ? `<div class="muted" style="margin:-14px 0 14px;text-align:center">${icon('folder', 14)} New chats go into <b>${esc(folder.name)}</b> <button class="link-btn" data-unfolder>change</button></div>` : ''}
      ${composerHTML(p ? `Start a chat in ${p.name}…` : a ? `Ask ${a.name}…` : 'How can I help you today?')}
      <div class="suggestions">
        <button data-s="Summarize the attached document and list its key points.">${icon('file', 15)}Summarize a document</button>
        <button data-s="Help me plan my day. Here is what I need to do: ">${icon('task', 15)}Plan my day</button>
        <button data-s="Draft a short, friendly email to ">${icon('mail', 15)}Draft an email</button>
        <button data-s="Analyze the attached spreadsheet: describe the columns, spot trends and outliers.">${icon('table', 15)}Analyze a spreadsheet</button>
        <button data-s="Help me brainstorm ideas for ">${icon('bulb', 15)}Brainstorm</button>
      </div></div>`;
    bindComposer($('.composer-wrap', v));
    $('[data-unfolder]', v)?.addEventListener('click', () => { S.draftFolderId = null; A.render(); });
    for (const b of $$('[data-s]', v)) b.onclick = () => {
      S.draft = b.dataset.s; const ta = $('textarea', v); ta.value = S.draft; ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); updateComposer();
      if (/attached/.test(S.draft) && !S.pending.length) A.pickFiles(attachFiles);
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
      $('[data-a=cancel]', el).onclick = () => { S.editingId = null; A.render(); };
      $('[data-a=save]', el).onclick = () => editAndResend(chat, m, ta.value);
      return el;
    }
    el.innerHTML = `${files.length ? `<div class="atts">${files.map(f => attChip(f)).join('')}</div>` : ''}
      ${m.content ? `<div class="bubble">${esc(m.content)}</div>` : ''}
      <div class="actions">
        <button class="icon-btn" data-a="copy" title="Copy">${icon('copy', 16)}</button>
        <button class="icon-btn" data-a="edit" title="Edit" ${S.gen ? 'disabled' : ''}>${icon('edit', 16)}</button></div>`;
    for (const a of $$('.att', el)) a.onclick = () => A.openPreview(a.dataset.id);
    $('[data-a=copy]', el).onclick = (e) => copyText(m.content, e.currentTarget);
    $('[data-a=edit]', el).onclick = () => { S.editingId = m.id; A.render(); };
    return el;
  }
  const asst = getAssistant(m.assistantId || chat.assistantId);
  const who = asst ? `${avatarHTML(asst, 20)}<span>${esc(asst.name)}</span>` : `${settings.showAvatar ? `<span class="logo">${logoImg(20)}</span>` : ''}<span>${esc(settings.assistantName || m.model || '')}</span>`;
  el.innerHTML = `<div class="avatar-line">${who}${(asst || settings.assistantName) && m.model ? `<span style="opacity:.7">· ${esc(m.model)}</span>` : ''}</div><div class="content"></div><div class="actions"></div>`;
  fillAssistant(el, m, S.gen?.msg === m);
  return el;
}

function fillAssistant(el, m, streaming) {
  const { thinking, content, open } = splitThink(m);
  const c = $('.content', el);
  let html = '';
  if (thinking) {
    const liveThink = streaming && (open || (!content && !m.content.includes('</think>')));
    const pref = S.thinkOpen.get(m.id);
    html += `<details class="thinking" ${(pref ?? liveThink) ? 'open' : ''}><summary>${icon('right', 14)}${liveThink ? 'Thinking…' : 'Thought process'}${m.stats?.thinkSecs ? ` · ${m.stats.thinkSecs}s` : ''}</summary><div class="tbody">${esc(thinking)}</div></details>`;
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
    ${A.tts.supported ? `<button class="icon-btn ${S.speakingId === m.id ? 'on' : ''}" data-a="speak" title="Read aloud">${icon('speaker', 16)}</button>` : ''}
    ${content ? `<button class="icon-btn" data-a="note" title="Save as note">${icon('note', 16)}</button>` : ''}
    ${el.classList.contains('last') ? `<button class="icon-btn" data-a="regen" title="Regenerate">${icon('refresh', 16)}</button>` : ''}
    <span class="stats">${statTxt}</span>`;
  $('[data-a=copy]', acts).onclick = (e) => copyText(content, e.currentTarget);
  const sp = $('[data-a=speak]', acts);
  if (sp) sp.onclick = () => {
    if (S.speakingId === m.id) { A.tts.stop(); return; }
    A.tts.speak(content, () => { S.speakingId = null; refreshSpeakButtons(); }); S.speakingId = m.id; refreshSpeakButtons();
  };
  const nb = $('[data-a=note]', acts);
  if (nb) nb.onclick = () => noteFromAnswer(getChat(), m, content);
  const rg = $('[data-a=regen]', acts);
  if (rg) rg.onclick = () => regenerate(getChat());
}
export function refreshSpeakButtons() { for (const el of $$('.msg.assistant')) $('[data-a=speak]', el)?.classList.toggle('on', el.dataset.id === S.speakingId); }

/* ============================================================== sending & generation */
export async function sendMessage(text = S.draft) {
  text = (text || '').trim();
  if (S.gen) return;
  if (!text && !S.pending.length) return;
  if (text.startsWith('/') && !S.pending.length && runSlashCommand(text)) { S.draft = ''; A.render(); return; }
  if (!currentModel()) { toast(S.connected === false ? 'Ollama is offline, so no model is available. Start Ollama and try again.' : 'Select a model first (Models page or the model picker).', 'err'); return; }
  if (S.pending.some(f => f.processing)) { toast('Still reading files… one moment.'); return; }
  let chat = getChat();
  if (!chat) {
    chat = newChat(S.draftProjectId);
    chat.title = (text || S.pending[0]?.name || 'New chat').slice(0, 60);
    S.chats.push(chat); S.chatId = chat.id;
    history.replaceState(null, '', '#/chat/' + chat.id);
    S.view = 'chat'; S.draftModel = null; S.draftAssistantId = null; S.draftFolderId = null;
  }
  const files = S.pending.splice(0);
  for (const f of files) { f.chatId = chat.id; f.projectId = chat.projectId || null; f.spaceId = chat.spaceId; S.files.push(f); await save('files', f); }
  chat.messages.push({ id: uid(), role: 'user', content: text, fileIds: files.map(f => f.id), createdAt: Date.now() });
  S.draft = '';
  await saveChat(chat);
  A.render();
  return generate(chat);
}

function docBlock(f) {
  const max = +settings.maxFileChars || 80000;
  const text = f.text || '';
  const t = text.length > max ? text.slice(0, max) + `\n…[truncated ${text.length - max} characters]` : text;
  return `<document name="${f.name}" type="${f.kind}" size="${fmtSize(f.size)}">\n${t}\n</document>`;
}
export function systemContext(chat) {
  const sys = [];
  const mem = A.memoryContext?.(); if (mem) sys.push(mem);
  const sp = getSpace(chat.spaceId || S.spaceId);
  const a = getAssistant(chat.assistantId);
  if (settings.systemPrompt) sys.push(settings.systemPrompt);
  if (settings.sendDate) sys.push(`Current date and time: ${new Date().toLocaleString()} (${new Date().toLocaleDateString(undefined, { weekday: 'long' })}).`);
  sys.push(`You are working in the user's "${sp.name}" space.${settings.userName ? ` The user's name is ${settings.userName}.` : ''}`);
  if (sp.instructions) sys.push(`Instructions for the ${sp.name} space:\n${sp.instructions}`);
  if (a) {
    sys.push(`You are "${a.name}"${a.description ? ` — ${a.description}` : ''}.${a.instructions ? `\n${a.instructions}` : ''}`);
    const kf = (a.knowledge || []).map(getFile).filter(Boolean);
    if (kf.length) sys.push(`Knowledge files for ${a.name}:\n\n${kf.map(docBlock).join('\n\n')}`);
  }
  const p = getProject(chat.projectId);
  if (p) {
    sys.push(`You are assisting within the project "${p.name}".${p.description ? ` Project description: ${p.description}` : ''}`);
    if (p.instructions) sys.push(`Project instructions:\n${p.instructions}`);
    const kf = projectFiles(p.id);
    if (kf.length) sys.push(`The project knowledge base contains these files. Use them to answer when relevant:\n\n${kf.map(docBlock).join('\n\n')}`);
  }
  if (chat.context) sys.push(chat.context);
  return sys;
}
function buildMessages(chat, model) {
  const vision = caps(model).vision;
  const sys = systemContext(chat);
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
/** Friendly wording for common failures. */
export function friendlyError(e, model) {
  const msg = e.message || String(e);
  if (/does not support thinking/i.test(msg)) return msg + ' — turn off Think.';
  if (/does not support tools/i.test(msg)) return msg + ' — switch connectors off or choose a tool-capable model.';
  if (/not found|pull/i.test(msg) && /model/i.test(msg)) return `The model “${model}” isn't installed in Ollama. Pick another model, or download it on the Models page.`;
  if (/not reachable|Failed to fetch|NetworkError|502/i.test(msg)) return 'Ollama is not reachable. Make sure Ollama is running on this computer, then try again.';
  if (/Not signed in/i.test(msg)) return 'You were signed out. Reload the page to sign in again.';
  return msg;
}

export async function generate(chat) {
  const model = chat.model || defaultModel(chat.assistantId);
  chat.model = model;
  const asst = getAssistant(chat.assistantId);
  const msg = { id: uid(), role: 'assistant', content: '', thinking: '', model, assistantId: chat.assistantId || null, createdAt: Date.now() };
  const messages = buildMessages(chat, model);
  chat.messages.push(msg);
  const ctrl = new AbortController();
  S.gen = { chatId: chat.id, ctrl, msg };
  A.render();

  const est = tokens(messages.reduce((n, m) => n + m.content.length, 0));
  if (est > settings.numCtx * 0.9) toast(`Context ≈ ${est.toLocaleString()} tokens exceeds the context window (${settings.numCtx}). Increase it in Settings → Model, or the model will miss content.`, 'err');

  const speakOut = S.voiceMode || settings.ttsAuto;
  if (speakOut) { A.tts.beginStream(); S.speakingId = msg.id; }
  const options = { temperature: +settings.temperature, top_p: +settings.topP, top_k: +settings.topK, num_ctx: +settings.numCtx, repeat_penalty: +settings.repeatPenalty, num_predict: +settings.numPredict };
  if (settings.seed !== '' && settings.seed != null) options.seed = +settings.seed;
  const body = { model, messages, options, keep_alive: keepAlive() };
  if (caps(model).thinking) body.think = !!settings.think;
  const tools = activeTools(asst?.connectors);
  if (tools.length && caps(model).tools) body.tools = tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
  else if (tools.length && !S.warnedTools?.[model]) { (S.warnedTools ||= {})[model] = true; toast(`${model} doesn't support tools, so connectors are off for this model. Try qwen3, llama3.1, mistral or gpt-oss.`); }
  const t0 = performance.now(); let tThinkEnd = 0;
  try {
    for (let round = 0; round < 8; round++) {
      const calls = []; let roundText = '';
      for await (const part of A.api.chat(body, ctrl.signal)) {
        const d = part.message || {};
        if (d.thinking) msg.thinking += d.thinking;
        if (d.content) { if (!tThinkEnd && msg.thinking) tThinkEnd = performance.now(); msg.content += d.content; roundText += d.content; }
        if (d.tool_calls) calls.push(...d.tool_calls);
        if (part.done) msg.stats = { eval_count: (msg.stats?.eval_count || 0) + (part.eval_count || 0), eval_duration: (msg.stats?.eval_duration || 0) + (part.eval_duration || 0), total_duration: performance.now() * 1e6 - t0 * 1e6, prompt_eval_count: part.prompt_eval_count, thinkSecs: tThinkEnd ? Math.round((tThinkEnd - t0) / 1000) : undefined };
        scheduleStreamUpdate(chat, msg);
        if (speakOut) A.tts.feed(splitThink(msg).content);
      }
      if (!calls.length) break;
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
          if (tool.write && !(await confirmModal(`Allow ${tool.plugin.name} action?`, `The assistant wants to <b>${esc(tool.verb || name)}</b>:<div style="margin-top:8px">${tool.confirm ? tool.confirm(args) : `<pre class="pv-text">${esc(JSON.stringify(args, null, 2))}</pre>`}</div>`, 'Allow'))) {
            run.status = 'denied'; run.result = 'The user declined this action.';
          } else { run.result = String(await tool.run(args, { chat })).slice(0, 40000); run.status = 'done'; }
        } catch (e) { run.status = 'error'; run.result = 'Error: ' + e.message; }
        A.logActivity?.({ kind: 'tool', plugin: tool?.plugin.id || '?', name, status: run.status, chatId: chat.id });
        body.messages.push({ role: 'tool', content: run.result, tool_name: name });
        scheduleStreamUpdate(chat, msg);
      }
    }
  } catch (e) {
    if (e.name === 'AbortError') msg.stopped = true;
    else msg.error = friendlyError(e, model);
  }
  S.gen = null;
  if (!msg.content && !msg.thinking && !msg.error && !msg.stopped) msg.error = 'The model returned an empty response.';
  await saveChat(chat);
  if (S.view === 'chat' && S.chatId === chat.id) A.render(); else A.renderSidebar();
  if (speakOut) {
    if (msg.error || msg.stopped) { A.tts.stop(); if (S.voiceMode) startVoiceListen(); }
    else A.tts.endStream(splitThink(msg).content, () => { S.speakingId = null; refreshSpeakButtons(); if (S.voiceMode) startVoiceListen(); });
  }
  if (settings.autoTitle && !chat.autoTitled && !msg.error && chat.messages.length <= 2) autoTitle(chat);
  return msg;
}

export function stopGeneration() { S.gen?.ctrl.abort(); }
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
  A.render();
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
    const r = await A.api.chatOnce(body);
    const t = splitThink(r.message || {}).content.split('\n').find(l => l.trim())?.replace(/^[\s"'#*`]+|[\s"'*`.]+$/g, '').replace(/^title:\s*/i, '').slice(0, 70);
    if (t) { chat.title = t; await saveChat(chat); A.renderSidebar(); A.renderTopbar(); }
  } catch (e) { console.warn('auto-title failed', e); }
}

/* ============================================================== voice */
let barge = null;
/** Called whenever the assistant starts or stops talking. In voice mode, listen for "stop" while it talks. */
export function onSpeakingChange(on) {
  barge ||= new BargeIn(() => settings, A.stt);
  if (on && S.voiceMode) barge.start(interruptVoice); else if (!on) barge.stop();
  if (!on) { S.speakingId = null; refreshSpeakButtons(); }
  renderVoiceBar();
}
/** Stop talking (and writing) now; then send what was said after "stop", or listen for the next question. */
export function interruptVoice(rest = '') {
  barge?.stop();
  A.tts.stop();
  S.pendingVoiceText = rest || '';
  if (S.gen) { S.gen.ctrl.abort(); return; } // the end of the reply calls startVoiceListen()
  startVoiceListen();
}
export function renderVoiceBar() {
  const bar = S.composer?.isConnected && $('.voice-bar', S.composer);
  if (!bar) return;
  bar.hidden = !S.voiceMode;
  if (!S.voiceMode) return;
  const how = { keyword: 'say “stop” or tap here to interrupt', any: 'just talk (or tap here) to interrupt', off: 'tap here to interrupt' }[settings.bargeIn || 'keyword'];
  const status = A.tts.active ? `Speaking… ${how}` : S.gen ? 'Thinking…' : S.voiceStatus || 'Listening…';
  // build once, then only update the text: a rebuild while you click would swallow the click (e.g. "End voice")
  if (!bar.querySelector('.vb-status')) {
    bar.innerHTML = `${icon('headphones', 16)}<span class="vb-status" style="white-space:nowrap"></span><span class="lvl"><i></i></span><span class="muted" style="max-width:40%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></span><button class="btn sm" data-v="end">End voice</button>`;
  }
  bar.querySelector('.vb-status').textContent = status;
  bar.querySelector('.muted').textContent = S.voiceText || '';
  bar.onclick = (e) => {
    if (e.target.closest('[data-v=end]')) return toggleVoiceMode();
    if (A.tts.active || S.gen) interruptVoice('');
  };
}
export function toggleVoiceMode() {
  S.voiceMode = !S.voiceMode;
  if (S.voiceMode) {
    if (!A.stt.supported) { voiceFailed('no speech recognition is installed. Close Ollama Studio, run install.bat and answer Y to the voice question (offline Whisper), then start it again.'); return; }
    if (!A.tts.supported) toast('Text-to-speech is not supported in this browser — replies will not be spoken.');
    if (S.dictating) A.stt.cancel();
    startVoiceListen();
  } else { barge?.stop(); A.stt.cancel(); A.tts.stop(); S.voiceText = ''; S.pendingVoiceText = ''; }
  updateComposer(); renderVoiceBar();
}
export function startVoiceListen() {
  if (!S.voiceMode || S.gen) return;
  if (S.pendingVoiceText) { const t = S.pendingVoiceText; S.pendingVoiceText = ''; sendMessage(t); return; } // "wait, what about Tuesday?"
  S.voiceStatus = 'Listening…'; S.voiceText = ''; renderVoiceBar();
  A.stt.start({
    auto: true,
    onInterim: (t) => { S.voiceText = t; const s = S.composer && $('.voice-bar .muted', S.composer); if (s) s.textContent = t; },
    onLevel: (l) => { const i = S.composer && $('.voice-bar .lvl i', S.composer); if (i) i.style.width = Math.min(100, l * 4) + '%'; },
    onFinal: (t) => {
      if (!S.voiceMode) return;
      if (t) { S.voiceText = ''; sendMessage(t); }
      else setTimeout(startVoiceListen, 250);
    },
    onError: (e, meta) => {
      if (meta?.switched) { toast('The browser\'s speech recognition isn\'t available here — switched to offline speech recognition.'); setTimeout(startVoiceListen, 300); return; }
      voiceFailed(e);
    },
  }).catch((e) => voiceFailed(e.message));
}
/** Stop voice mode and say why, with a shortcut to the voice check-up (never retry in a loop). */
function voiceFailed(msg) {
  S.voiceMode = false; S.voiceText = '';
  A.tts.stop(); updateComposer(); renderVoiceBar();
  toast(`Voice stopped: ${msg}`, 'err', { label: 'Test my voice setup', onClick: () => import('./voicetest.js').then(m => m.voiceTest()) });
}
function toggleDictation() {
  if (S.dictating) { A.stt.stop(); return; }
  if (S.voiceMode) toggleVoiceMode();
  const base = S.draft ? S.draft.replace(/\s*$/, ' ') : '';
  const setText = (t) => {
    S.draft = base + t;
    const ta = S.composer && $('textarea', S.composer);
    if (ta) { ta.value = S.draft; ta.dispatchEvent(new Event('input')); }
  };
  S.dictating = true; updateComposer();
  A.stt.start({
    auto: false,
    onInterim: (t) => setText(t),
    onFinal: (t) => { if (t) setText(t); },
    onError: (e) => toast('Speech recognition: ' + e, 'err'),
    onEnd: () => { S.dictating = false; updateComposer(); },
  }).catch((e) => { S.dictating = false; toast(e.message, 'err'); updateComposer(); });
}

/* ============================================================== chats page */
export function renderChatsPage(v) {
  const key = 'chats';
  v.innerHTML = `<div class="page"><div class="page-inner" style="max-width:900px">
    <div class="page-head"><h1>Chats</h1><button class="btn primary" data-new>${icon('plus', 16)}New chat</button></div>
    ${filterBarHTML(key, 'Search your chats…')}<div class="list"></div></div></div>`;
  const list = $('.list', v);
  const draw = () => {
    const q = filterToQuery(key);
    const rows = S.chats.filter(c => matches('chats', c, q)).sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.updatedAt - a.updatedAt);
    list.innerHTML = rows.map(c => rowHTML('chats', c)).join('') || `<div class="empty">${q.text || q.tags.length ? 'No chats match.' : 'No chats yet. Start one!'}</div>`;
    bindRows(list);
  };
  bindFilterBar(v, key, draw, { types: ['chats'] });
  $('[data-new]', v).onclick = () => A.navigate('#/new');
  draw();
}
export { chatFiles, docBlock };
