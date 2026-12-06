// Prompt library: saved prompts with {variables}, inserted with /shortcut in the message box.
import { icon } from './icons.js';
import { uid } from './db.js';
import { $, $$, esc, toast, modal, confirmModal, slug } from './ui.js';
import { S, A, save, getRec, inSpace, getSpace } from './state.js';

export const visiblePrompts = () => S.prompts.filter(p => p.spaceId === 'all' || inSpace(p)).sort((a, b) => (a.shortcut || a.title).localeCompare(b.shortcut || b.title));
export const varsOf = (body) => [...new Set([...String(body).matchAll(/\{([\w][\w .-]{0,40})\}/g)].map(m => m[1]).filter(v => !AUTO_VARS[v]))];
export const AUTO_VARS = {
  date: () => new Date().toLocaleDateString(), today: () => new Date().toISOString().slice(0, 10), time: () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  weekday: () => new Date().toLocaleDateString(undefined, { weekday: 'long' }), space: () => getSpace().name, name: () => A.settings.userName || '',
};
export function fillAuto(text) { return String(text).replace(/\{(\w+)\}/g, (m, k) => (AUTO_VARS[k] ? AUTO_VARS[k]() : m)); }

/** Ask for the {variables} of a text, then return the filled text (or null). */
export function fillVariables(title, body) {
  const vars = varsOf(body);
  if (!vars.length) return Promise.resolve(fillAuto(body));
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title, body: vars.map((v, i) => `<div class="field"><label>${esc(v)}</label><input type="text" data-v="${esc(v)}" ${i === 0 ? 'autofocus' : ''}></div>`).join('') + `<pre class="pv-text" style="max-height:160px">${esc(body)}</pre>`,
      actions: [{ label: 'Cancel' }, { label: 'Insert', primary: true, onClick: (el) => {
        let out = body;
        for (const i of $$('[data-v]', el)) out = out.split(`{${i.dataset.v}}`).join(i.value);
        done = true; resolve(fillAuto(out));
      } }],
      onMount: (el, close) => { const ins = $$('[data-v]', el); ins.at(-1).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('.modal-foot .primary', el).click(); } }); },
    });
    m.onClose = () => { if (!done) resolve(null); };
  });
}

export function editPrompt(p) {
  const isNew = !p;
  p ||= { id: uid(), title: '', shortcut: '', body: '', spaceId: S.spaceId, tags: [] };
  modal({
    title: isNew ? 'New prompt' : 'Edit prompt', wide: true,
    body: `<div class="field-row"><div class="field"><label>Name</label><input type="text" name="title" value="${esc(p.title)}" placeholder="e.g. Polite follow-up email"></div>
        <div class="field"><label>Slash shortcut</label><input type="text" name="shortcut" value="${esc(p.shortcut)}" placeholder="followup  → type /followup"></div></div>
      <div class="field"><label>Prompt</label><textarea name="body" style="min-height:180px" placeholder="Write a short, friendly follow-up email to {recipient} about {topic}. Mention we spoke on {date}.">${esc(p.body)}</textarea>
        <div class="help">Use <code>{anything}</code> for blanks you fill in when inserting. Automatic: <code>{date}</code> <code>{today}</code> <code>{time}</code> <code>{weekday}</code> <code>{space}</code> <code>{name}</code>.</div></div>
      <label class="check"><input type="checkbox" name="shared" ${p.spaceId === 'all' ? 'checked' : ''}>Available in every space (otherwise only in ${esc(getSpace(p.spaceId === 'all' ? S.spaceId : p.spaceId).name)})</label>`,
    actions: [
      ...(!isNew ? [{ label: 'Delete', danger: true, left: true, onClick: async () => { if (await confirmModal('Delete prompt?', esc(p.title))) { await A.removeRec('prompts', p.id); A.render(); } } }] : []),
      { label: 'Cancel' },
      { label: 'Save', primary: true, onClick: async (el) => {
        const g = (n) => $(`[name=${n}]`, el);
        if (!g('title').value.trim() || !g('body').value.trim()) { toast('A prompt needs a name and some text'); return false; }
        const sc = slug(g('shortcut').value || g('title').value).replace(/-/g, '');
        const clash = visiblePrompts().find(x => x.id !== p.id && x.shortcut === sc);
        if (clash) { toast(`/${sc} is already used by “${clash.title}”`, 'err'); return false; }
        Object.assign(p, { title: g('title').value.trim(), shortcut: sc, body: g('body').value, spaceId: g('shared').checked ? 'all' : (p.spaceId === 'all' ? S.spaceId : p.spaceId) });
        await save('prompts', p); A.render();
      } },
    ],
  });
}

export function renderPrompts(v) {
  v.innerHTML = `<div class="page"><div class="page-inner" style="max-width:900px">
    <div class="page-head"><div><h1>Prompt library</h1><div class="muted" style="margin-top:6px">Reusable prompts. In any chat, type <kbd>/</kbd> and the shortcut to insert one.</div></div>
      <button class="btn primary" data-new>${icon('plus', 16)}New prompt</button></div>
    <label class="searchbox">${icon('search', 16)}<input type="text" placeholder="Search prompts…"></label><div class="list"></div></div></div>`;
  const draw = (q = '') => {
    const rows = visiblePrompts().filter(p => (p.title + p.body + p.shortcut).toLowerCase().includes(q.toLowerCase()));
    $('.list', v).innerHTML = rows.map(p => `<div class="list-row" data-id="${p.id}"><div class="fi">${icon('slash', 18)}</div>
      <div class="main"><div class="title"><code>/${esc(p.shortcut)}</code> ${esc(p.title)}${p.spaceId === 'all' ? '<span class="badge">all spaces</span>' : ''}</div><div class="sub">${esc(p.body.slice(0, 140))}</div></div>
      <button class="btn sm" data-use>Use</button></div>`).join('') || '<div class="empty">No prompts yet.</div>';
    for (const r of $$('.list-row', v)) {
      const p = getRec('prompts', r.dataset.id);
      r.onclick = () => editPrompt(p);
      $('[data-use]', r).onclick = async (e) => { e.stopPropagation(); const t = await fillVariables(p.title, p.body); if (t != null) { S.draft = t; A.navigate('#/new'); } };
    }
  };
  $('input', v).oninput = (e) => draw(e.target.value);
  $('[data-new]', v).onclick = () => editPrompt(null);
  draw();
}

/* ---------------------------------------------------------------- slash menu in the composer */
const BUILTIN = [
  { shortcut: 'task', title: 'Add a task', body: 'Text after /task becomes a task (e.g. /task call Bob friday !high)', run: (rest) => A.quickTask(rest) },
  { shortcut: 'note', title: 'New note', body: 'Text after /note becomes a new note', run: (rest) => A.newNote({ title: rest.split('\n')[0].slice(0, 80), body: rest }) },
  { shortcut: 'remember', title: 'Remember something', body: 'Text after /remember is saved to this space\'s memory (you can edit it first)', run: (rest) => A.editMemory(null, { text: rest }) },
  { shortcut: 'tasks', title: 'Extract tasks from this chat', body: 'The assistant proposes tasks; you approve them', run: () => A.extractTasksCurrent() },
];
export function attachSlash(ta, onChange) {
  let box = null, items = [], idx = 0;
  const close = () => { box?.remove(); box = null; };
  const choose = async (it) => {
    close();
    const rest = ta.value.replace(/^\/\S*\s?/, '');
    if (it.run) { ta.value = ''; onChange(''); return it.run(rest.trim()); }
    const filled = await fillVariables(it.title, it.body);
    if (filled == null) return;
    ta.value = filled + (rest ? '\n\n' + rest : ''); onChange(ta.value); ta.focus();
  };
  const draw = () => {
    const m = ta.value.match(/^\/(\S*)$/);
    if (!m) return close();
    const q = m[1].toLowerCase();
    items = [...BUILTIN, ...visiblePrompts()].filter(p => p.shortcut.startsWith(q) || p.title.toLowerCase().includes(q)).slice(0, 8);
    if (!items.length) return close();
    idx = Math.min(idx, items.length - 1);
    if (!box) { box = document.createElement('div'); box.className = 'slash-menu'; ta.closest('.composer').appendChild(box); }
    box.innerHTML = items.map((p, i) => `<button class="${i === idx ? 'focus' : ''}" data-i="${i}"><code>/${esc(p.shortcut)}</code><span>${esc(p.title)}</span><small>${esc(p.body.slice(0, 70))}</small></button>`).join('')
      + `<div class="slash-foot">↑↓ choose · Enter insert · Esc close · <a href="#/prompts">Manage prompts</a></div>`;
    for (const b of $$('[data-i]', box)) b.onmousedown = (e) => { e.preventDefault(); choose(items[+b.dataset.i]); };
  };
  ta.addEventListener('input', () => { idx = 0; draw(); });
  ta.addEventListener('keydown', (e) => {
    if (!box) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); idx = (idx + 1) % items.length; draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); idx = (idx - 1 + items.length) % items.length; draw(); }
    else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopImmediatePropagation(); choose(items[idx]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); }
  }, true);
  ta.addEventListener('blur', () => setTimeout(close, 150));
}

/** If a sent message is a built-in command like "/task call Bob friday", run it instead of chatting. */
export function runSlashCommand(text) {
  const m = String(text).match(/^\/(\w+)(?:\s+([\s\S]*))?$/);
  const it = m && BUILTIN.find(b => b.shortcut === m[1].toLowerCase());
  if (!it) return false;
  it.run((m[2] || '').trim());
  return true;
}
