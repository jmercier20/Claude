// Tasks: to-dos with due dates, priorities, projects, tags. The assistant can propose tasks; you approve them first.
import { icon } from './icons.js';
import { uid } from './db.js';
import { $, $$, esc, toast, modal, confirmModal, openMenu, slug } from './ui.js';
import { S, A, save, create, getRec, live, getProject, inSpace } from './state.js';
import { rowHTML, bindRows, filterBarHTML, bindFilterBar, filterToQuery, matches, tagChip, chooseFolder } from './org.js';

const PRI = { high: ['High', '#c0504d'], medium: ['Medium', '#d9822b'], low: ['Low', '#3b6a9c'], none: ['None', ''] };
export const today = () => new Date().toISOString().slice(0, 10);
const addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const localISO = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);

/** Quick-add syntax: "Call Bob tomorrow !high #client-x" (today, tomorrow, mon…sun, 2026-12-24, in 3 days). */
export function parseQuick(text) {
  const t = { title: text, due: '', priority: 'none', tags: [] };
  let s = ' ' + text + ' ';
  s = s.replace(/\s!(high|medium|med|low|urgent)\b/i, (_, p) => { t.priority = /high|urgent/i.test(p) ? 'high' : /low/i.test(p) ? 'low' : 'medium'; return ' '; });
  s = s.replace(/\s#([\p{L}\p{N}_-]+)/gu, (_, g) => { t.tags.push(slug(g)); return ' '; });
  const now = new Date();
  s = s.replace(/\s(today|tonight)\b/i, () => { t.due = localISO(now); return ' '; });
  s = s.replace(/\stomorrow\b/i, () => { t.due = localISO(new Date(now.getTime() + 864e5)); return ' '; });
  s = s.replace(/\sin (\d+) days?\b/i, (_, n) => { t.due = localISO(new Date(now.getTime() + n * 864e5)); return ' '; });
  s = s.replace(/\s(?:on |by |next )?(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b/i, (_, d) => {
    const idx = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(d.toLowerCase().slice(0, 3));
    const diff = ((idx - now.getDay()) + 7) % 7 || 7; t.due = localISO(new Date(now.getTime() + diff * 864e5)); return ' ';
  });
  s = s.replace(/\s(\d{4}-\d{2}-\d{2})\b/, (_, d) => { t.due = d; return ' '; });
  t.title = s.trim().replace(/\s+/g, ' ');
  return t;
}

export async function newTask(fields = {}, { edit = true } = {}) {
  if (edit) return openTask({ id: null, title: '', notes: '', due: '', priority: 'none', tags: [], folderId: S.draftFolderId || null, ...fields });
  return create('tasks', { title: '', notes: '', due: '', priority: 'none', done: false, ...fields });
}
export async function toggleTask(t) {
  t.done = !t.done; t.doneAt = t.done ? Date.now() : null;
  await save('tasks', t);
  if (t.done) toast('Done: ' + t.title, '', { label: 'Undo', onClick: () => toggleTask(t) });
  A.render();
}

/** Task editor dialog (new or existing). */
export function openTask(t) {
  const isNew = !t.id;
  const projects = live('projects');
  modal({
    title: isNew ? 'New task' : 'Task', wide: true,
    body: `<div class="field"><label>Task</label><input type="text" name="title" value="${esc(t.title)}" placeholder="What needs doing?"></div>
      <div class="field-row"><div class="field"><label>Due date</label><input type="date" name="due" value="${esc(t.due || '')}"></div>
        <div class="field"><label>Priority</label><select name="priority">${Object.entries(PRI).map(([k, [l]]) => `<option value="${k}" ${t.priority === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
      <div class="field-row"><div class="field"><label>Project</label><select name="projectId"><option value="">No project</option>${projects.map(p => `<option value="${p.id}" ${t.projectId === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
        <div class="field"><label>Tags (comma-separated)</label><input type="text" name="tags" value="${esc((t.tags || []).join(', '))}" placeholder="client-x, errands"></div></div>
      <div class="field"><label>Notes</label><textarea name="notes" placeholder="Details, links, context…">${esc(t.notes || '')}</textarea></div>
      ${t.source?.type === 'chat' && getRec('chats', t.source.id) ? `<a href="#/chat/${t.source.id}" class="chip">${icon('chat', 13)}Created from a chat</a>` : ''}`,
    actions: [
      ...(!isNew ? [{ label: 'Delete', danger: true, left: true, onClick: async () => { await A.deleteItems('tasks', [t]); } }] : []),
      { label: 'Cancel' },
      { label: isNew ? 'Add task' : 'Save', primary: true, onClick: async (el) => {
        const g = (n) => $(`[name=${n}]`, el).value;
        if (!g('title').trim()) { toast('Give the task a title'); return false; }
        Object.assign(t, { title: g('title').trim(), due: g('due'), priority: g('priority'), projectId: g('projectId') || null, notes: g('notes'), tags: g('tags').split(',').map(slug).filter(Boolean) });
        if (isNew) { t.id = uid(); t.done = false; }
        await save('tasks', t); A.render();
      } },
    ],
  });
}

const group = (t) => {
  if (t.done) return 'done';
  if (!t.due) return 'nodate';
  const d = today();
  return t.due < d ? 'overdue' : t.due === d ? 'today' : t.due <= addDays(7) ? 'week' : 'later';
};
const GROUPS = [['overdue', 'Overdue'], ['today', 'Today'], ['week', 'Next 7 days'], ['later', 'Later'], ['nodate', 'No due date'], ['done', 'Completed']];

export function renderTasks(v) {
  const key = 'tasks';
  v.innerHTML = `<div class="page"><div class="page-inner" style="max-width:900px">
    <div class="page-head"><div><h1>Tasks</h1><div class="muted" style="margin-top:6px">Tip: type “Send invoice to Acme friday !high #client-x” — dates, priority and tags are picked up automatically.</div></div>
      <button class="btn primary" data-new>${icon('plus', 16)}New task</button></div>
    <div class="quick-add">${icon('plus', 18)}<input type="text" placeholder="Add a task and press Enter…" data-quick></div>
    ${filterBarHTML(key, 'Search tasks…')}<div class="task-groups"></div></div></div>`;
  const box = $('.task-groups', v);
  const draw = () => {
    const q = filterToQuery(key);
    const rows = S.tasks.filter(t => inSpace(t) && matches('tasks', t, q));
    const byG = {};
    for (const t of rows) (byG[group(t)] ||= []).push(t);
    const sortFn = (a, b) => (a.due || '9999').localeCompare(b.due || '9999') || ['high', 'medium', 'low', 'none'].indexOf(a.priority || 'none') - ['high', 'medium', 'low', 'none'].indexOf(b.priority || 'none');
    box.innerHTML = GROUPS.filter(([g]) => byG[g]?.length).map(([g, label]) => `<div class="task-group ${g}"><div class="section-title">${label} <span class="muted">${byG[g].length}</span></div>
      <div class="list">${byG[g].sort(g === 'done' ? (a, b) => (b.doneAt || 0) - (a.doneAt || 0) : sortFn).slice(0, g === 'done' ? 30 : 500).map(taskRow).join('')}</div></div>`).join('')
      || `<div class="empty">${S.tasks.some(inSpace) ? 'No tasks match.' : 'No tasks yet. Add one above, or ask the assistant to “make a to-do list from this conversation”.'}</div>`;
    bindRows(box);
  };
  const qa = $('[data-quick]', v);
  qa.onkeydown = async (e) => {
    if (e.key !== 'Enter' || !qa.value.trim()) return;
    const t = parseQuick(qa.value.trim()); qa.value = '';
    await create('tasks', { ...t, done: false, notes: '', folderId: S.draftFolderId || null });
    toast(`Task added${t.due ? ' · due ' + t.due : ''}`); draw();
  };
  bindFilterBar(v, key, draw, { types: ['tasks'] });
  $('[data-new]', v).onclick = () => newTask();
  draw();
  setTimeout(() => qa.focus(), 20);
}
function taskRow(t) {
  const p = getProject(t.projectId);
  const overdue = !t.done && t.due && t.due < today();
  const pri = PRI[t.priority || 'none'];
  return rowHTML('tasks', t)
    .replace('<div class="fi ', `<div title="${t.done ? 'Mark as not done' : 'Mark as done'}" class="task-check ${t.done ? 'is-done' : ''} fi `)
    .replace('<div class="sub">', `<div class="sub">${pri[1] ? `<span class="pri" style="color:${pri[1]}">${icon('flag', 12)}</span>` : ''}${overdue ? `<span class="overdue">overdue</span> · ` : ''}${p ? `${icon('folder', 12)}${esc(p.name)} · ` : ''}`);
}
/* ---------------------------------------------------------------- approval of proposed tasks */
/** Show proposed tasks with checkboxes and editable fields. Resolves with the tasks created. */
export function reviewTasks(proposed, { title = 'Review suggested tasks', source } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title, wide: true,
      body: `<p class="muted" style="margin-top:0">Nothing is added until you approve. Untick anything you don't want and edit as needed.</p>
        <div class="review-list">${proposed.map((t, i) => `<div class="review-row" data-i="${i}"><input type="checkbox" checked data-k="on">
          <input type="text" data-k="title" value="${esc(t.title || '')}"><input type="date" data-k="due" value="${esc(t.due || '')}">
          <select data-k="priority">${Object.entries(PRI).map(([k, [l]]) => `<option value="${k}" ${(t.priority || 'none') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          ${t.notes ? `<div class="muted review-note">${esc(t.notes)}</div>` : ''}`).join('') || '<div class="empty">No tasks were found.</div>'}</div>`,
      actions: [{ label: 'Cancel' }, { label: 'Add selected tasks', primary: true, onClick: async (el) => {
        const out = [];
        for (const r of $$('.review-row', el)) {
          const g = (k) => $(`[data-k=${k}]`, r);
          if (!g('on').checked || !g('title').value.trim()) continue;
          const base = proposed[+r.dataset.i];
          out.push(await create('tasks', { title: g('title').value.trim(), due: g('due').value, priority: g('priority').value, notes: base.notes || '', done: false, tags: base.tags || [], projectId: base.projectId || null, source }));
        }
        done = true; toast(`${out.length} task${out.length === 1 ? '' : 's'} added`); A.render(); resolve(out);
      } }],
    });
    m.onClose = () => { if (!done) resolve([]); };
  });
}
/** Ask the model to pull action items out of a chat, then let the user approve them. */
export async function extractTasks(chat) {
  const transcript = chat.messages.map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${String(m.content).slice(0, 4000)}`).join('\n\n').slice(-24000);
  toast('Looking for action items…');
  try {
    const r = await A.api.chatOnce({
      model: chat.model || A.settings.model, format: 'json', keep_alive: A.keepAlive(), options: { temperature: 0.2, num_ctx: 16384 }, think: A.caps(chat.model).thinking ? false : undefined,
      messages: [{ role: 'system', content: `Today is ${today()}. Extract concrete action items for the user from the conversation. Reply ONLY with JSON: {"tasks":[{"title":"short imperative","due":"YYYY-MM-DD or empty","priority":"high|medium|low|none","notes":"optional context"}]}` },
        { role: 'user', content: transcript }],
    });
    let data; try { data = JSON.parse(r.message?.content || '{}'); } catch { data = {}; }
    const list = (Array.isArray(data) ? data : data.tasks || []).filter(t => t?.title).slice(0, 30).map(t => ({ ...t, projectId: chat.projectId || null, tags: chat.tags || [] }));
    if (!list.length) return toast('No action items found in this chat.');
    return reviewTasks(list, { title: 'Tasks from this chat', source: { type: 'chat', id: chat.id } });
  } catch (e) { toast('Could not extract tasks: ' + e.message, 'err'); }
}
export async function tasksFromChecklist(note) {
  const items = [...(note.body || '').matchAll(/^\s*[-*+] \[ \] (.+)$/gm)].map(m => ({ ...parseQuick(m[1]), projectId: note.projectId || null }));
  if (!items.length) return toast('No unchecked “- [ ]” items in this note.');
  return reviewTasks(items, { title: 'Tasks from this note', source: { type: 'note', id: note.id } });
}
export async function deleteTasks(items) {
  if (!(await confirmModal(items.length > 1 ? `Delete ${items.length} tasks?` : 'Delete task?', 'This cannot be undone. Tip: completing or archiving keeps a record.'))) return false;
  for (const t of items) await A.removeRec('tasks', t.id);
  return true;
}
export const dueSoonCount = () => S.tasks.filter(t => inSpace(t) && !t.done && !t.archived && t.due && t.due <= today()).length;
