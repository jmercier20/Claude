// Templates for notes, documents and projects (e.g. meeting notes, client project).
import { icon } from './icons.js';
import { uid } from './db.js';
import { $, $$, esc, toast, modal, confirmModal, openMenu, slug } from './ui.js';
import { S, A, save, create, getRec, inSpace } from './state.js';
import { fillVariables } from './prompts.js';

const KINDS = { note: ['Note', 'note'], document: ['Document', 'file'], project: ['Project', 'folder'] };
export const visibleTemplates = (kind) => S.templates.filter(t => (t.spaceId === 'all' || inSpace(t)) && (!kind || t.kind === kind || (kind === 'note' && t.kind === 'document'))).sort((a, b) => a.name.localeCompare(b.name));

/** Create a note / document / project from a template. */
export async function applyTemplate(t) {
  if (t.kind === 'project') {
    const name = await fillVariables(`New project from “${t.name}”`, t.projectName || '{project name}');
    if (name == null || !name.trim()) return;
    const p = await create('projects', { name: name.trim(), description: t.description || '', instructions: t.instructions || '', tags: [...(t.tags || [])] });
    for (const title of (t.tasks || [])) if (title.trim()) await create('tasks', { title: title.replace(/\{project name\}/g, p.name), done: false, due: '', priority: 'none', projectId: p.id, tags: [...(t.tags || [])] });
    for (const n of (t.notes || [])) await create('notes', { title: n.title.replace(/\{project name\}/g, p.name), body: (n.body || '').replace(/\{project name\}/g, p.name), projectId: p.id, tags: [...(t.tags || [])] });
    toast(`Project “${p.name}” created${t.tasks?.length ? ` with ${t.tasks.length} tasks` : ''}`);
    return A.navigate('#/project/' + p.id);
  }
  const body = await fillVariables(`New ${KINDS[t.kind][0].toLowerCase()}: ${t.name}`, t.body || '');
  if (body == null) return;
  const title = (body.match(/^#\s+(.+)$/m)?.[1] || t.name).slice(0, 100);
  return A.newNote({ title, body, tags: [...(t.tags || [])], kind: t.kind === 'document' ? 'document' : 'note' });
}

export function templateMenu(anchor, kind) {
  const list = visibleTemplates(kind);
  openMenu(anchor, [{ header: kind === 'project' ? 'Project templates' : 'Templates' },
    ...list.map(t => ({ icon: KINDS[t.kind][1], label: t.name, sub: KINDS[t.kind][0], onClick: () => applyTemplate(t) })),
    ...(list.length ? [] : [{ label: 'No templates yet' }]),
    'sep', { icon: 'settings', label: 'Manage templates…', onClick: () => A.navigate('#/templates') }], { align: 'right' });
}

export function editTemplate(t, kind = 'note') {
  const isNew = !t;
  t ||= { id: uid(), kind, name: '', body: '', spaceId: S.spaceId, tags: [], tasks: [], notes: [] };
  const proj = t.kind === 'project';
  modal({
    title: isNew ? 'New template' : `Edit template`, wide: true,
    body: `<div class="field-row"><div class="field"><label>Name</label><input type="text" name="name" value="${esc(t.name)}" placeholder="${proj ? 'Client project' : 'Meeting notes'}"></div>
        <div class="field"><label>Type</label><select name="kind">${Object.entries(KINDS).map(([k, [l]]) => `<option value="${k}" ${t.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
      <div data-for="text" ${proj ? 'hidden' : ''}><div class="field"><label>Content (Markdown)</label><textarea name="body" style="min-height:220px;font-family:var(--mono);font-size:13px">${esc(t.body || '')}</textarea>
        <div class="help">Blanks like <code>{client}</code> are asked for when you use the template. Automatic: <code>{date}</code> <code>{today}</code> <code>{time}</code> <code>{weekday}</code> <code>{space}</code> <code>{name}</code>.</div></div></div>
      <div data-for="project" ${proj ? '' : 'hidden'}>
        <div class="field"><label>Project description</label><input type="text" name="description" value="${esc(t.description || '')}"></div>
        <div class="field"><label>Project instructions (for the assistant)</label><textarea name="instructions">${esc(t.instructions || '')}</textarea></div>
        <div class="field"><label>Starter tasks (one per line)</label><textarea name="tasks">${esc((t.tasks || []).join('\n'))}</textarea></div>
        <div class="field"><label>Starter notes: titles (one per line, each becomes an empty note)</label><textarea name="notes" style="min-height:60px">${esc((t.notes || []).map(n => n.title).join('\n'))}</textarea></div></div>
      <div class="field-row"><div class="field"><label>Tags added to what you create</label><input type="text" name="tags" value="${esc((t.tags || []).join(', '))}"></div>
        <div class="field"><label>Available in</label><select name="spaceId"><option value="${esc(t.spaceId === 'all' ? S.spaceId : t.spaceId)}">This space only</option><option value="all" ${t.spaceId === 'all' ? 'selected' : ''}>Every space</option></select></div></div>`,
    onMount: (el) => { $('[name=kind]', el).onchange = (e) => { $('[data-for=text]', el).hidden = e.target.value === 'project'; $('[data-for=project]', el).hidden = e.target.value !== 'project'; }; },
    actions: [
      ...(!isNew ? [{ label: 'Delete', danger: true, left: true, onClick: async () => { if (await confirmModal('Delete template?', esc(t.name))) { await A.removeRec('templates', t.id); A.render(); } } }] : []),
      { label: 'Cancel' },
      { label: 'Save', primary: true, onClick: async (el) => {
        const g = (n) => $(`[name=${n}]`, el).value;
        if (!g('name').trim()) { toast('Give the template a name'); return false; }
        const oldNotes = Object.fromEntries((t.notes || []).map(n => [n.title, n.body]));
        Object.assign(t, { name: g('name').trim(), kind: g('kind'), body: g('body'), description: g('description'), instructions: g('instructions'),
          tasks: g('tasks').split('\n').map(s => s.trim()).filter(Boolean), notes: g('notes').split('\n').map(s => s.trim()).filter(Boolean).map(title => ({ title, body: oldNotes[title] || '' })),
          tags: g('tags').split(',').map(slug).filter(Boolean), spaceId: g('spaceId') });
        await save('templates', t); A.render();
      } },
    ],
  });
}
export async function saveAsTemplate(kind, name, body) {
  const t = { id: uid(), kind, name: name || 'Untitled template', body, spaceId: S.spaceId, tags: [] };
  editTemplate(t);
}

export function renderTemplates(v) {
  v.innerHTML = `<div class="page"><div class="page-inner" style="max-width:900px">
    <div class="page-head"><div><h1>Templates</h1><div class="muted" style="margin-top:6px">Starting points for notes, documents and projects.</div></div>
      <button class="btn primary" data-new>${icon('plus', 16)}New template</button></div>
    ${Object.entries(KINDS).map(([k, [label, ic]]) => {
      const list = visibleTemplates().filter(t => t.kind === k);
      return `<div class="section-title">${label} templates</div><div class="list">${list.map(t => `<div class="list-row" data-id="${t.id}"><div class="fi">${icon(ic, 18)}</div>
        <div class="main"><div class="title">${esc(t.name)}${t.spaceId === 'all' ? '<span class="badge">all spaces</span>' : ''}</div><div class="sub">${esc(k === 'project' ? `${t.tasks?.length || 0} starter tasks · ${t.notes?.length || 0} notes` : (t.body || '').replace(/\s+/g, ' ').slice(0, 120))}</div></div>
        <button class="btn sm primary" data-use>Use</button><button class="icon-btn" data-edit title="Edit">${icon('edit', 16)}</button></div>`).join('') || '<div class="muted" style="padding:6px 2px;font-size:13px">None yet.</div>'}</div>`;
    }).join('')}</div></div>`;
  $('[data-new]', v).onclick = () => editTemplate(null);
  for (const r of $$('.list-row', v)) {
    const t = getRec('templates', r.dataset.id);
    $('[data-use]', r).onclick = (e) => { e.stopPropagation(); applyTemplate(t); };
    $('[data-edit]', r).onclick = (e) => { e.stopPropagation(); editTemplate(t); };
    r.onclick = () => editTemplate(t);
  }
}

/* ---------------------------------------------------------------- starter content (created once) */
export const SEED = {
  templates: [
    { id: 'tpl-meeting', kind: 'note', name: 'Meeting notes', spaceId: 'all', tags: ['meeting'], body: '# {meeting title}\n\n**Date:** {date}  \n**Attendees:** {attendees}\n\n## Agenda\n- \n\n## Notes\n\n## Decisions\n- \n\n## Action items\n- [ ] \n' },
    { id: 'tpl-daily', kind: 'note', name: 'Daily plan', spaceId: 'all', tags: ['journal'], body: '# {weekday}, {date}\n\n## Top 3 today\n- [ ] \n- [ ] \n- [ ] \n\n## Notes\n\n## Wins\n' },
    { id: 'tpl-weekly', kind: 'note', name: 'Weekly review', spaceId: 'all', tags: ['review'], body: '# Weekly review — {date}\n\n## What got done\n\n## What is stuck\n\n## Next week\'s priorities\n- [ ] \n\n## Ideas & someday\n' },
    { id: 'tpl-email', kind: 'document', name: 'Client email', spaceId: 'business', tags: ['email'], body: '# Email to {client}\n\nHi {first name},\n\n{message}\n\nBest regards,\n{name}\n' },
    { id: 'tpl-client', kind: 'project', name: 'Client project', spaceId: 'business', tags: ['client'], projectName: '{client name}', description: 'Client engagement', instructions: 'This project is for one client. Keep answers professional and specific to this client. Track deliverables, deadlines and decisions.',
      tasks: ['Kick-off call', 'Send proposal / quote', 'Agree on deadlines', 'Create shared folder', 'Send first invoice'], notes: [{ title: 'Client details', body: '## Contact\n- Name:\n- Email:\n- Phone:\n\n## Scope\n\n## Rates & billing\n' }, { title: 'Meeting log', body: '' }] },
    { id: 'tpl-trip', kind: 'project', name: 'Trip', spaceId: 'personal', tags: ['travel'], projectName: '{destination}', description: 'Trip planning', instructions: 'Help plan this trip: itinerary, bookings, packing and budget.',
      tasks: ['Book transport', 'Book accommodation', 'Check passport / documents', 'Packing list'], notes: [{ title: 'Itinerary', body: '' }, { title: 'Budget', body: '| Item | Cost |\n|---|---|\n' }] },
  ],
  prompts: [
    { id: 'pr-summary', title: 'Summarize', shortcut: 'summarize', spaceId: 'all', body: 'Summarize the following in 5 bullet points, then list any decisions and action items:\n\n{text}' },
    { id: 'pr-email', title: 'Write an email', shortcut: 'email', spaceId: 'all', body: 'Write a {tone} email to {recipient} about {topic}. Keep it short and clear.' },
    { id: 'pr-reply', title: 'Reply to a message', shortcut: 'reply', spaceId: 'all', body: 'Draft a reply to this message. Goal: {goal}. Tone: friendly and professional.\n\nMessage:\n{message}' },
    { id: 'pr-plan', title: 'Plan my day', shortcut: 'plan', spaceId: 'all', body: 'Today is {weekday} {date}. Help me plan my day. My priorities: {priorities}. Suggest a realistic schedule with breaks.' },
  ],
  assistants: [
    { id: 'as-book', name: 'Bookkeeper', avatar: '📒', color: '#e6efe3', spaceId: 'business', model: '', knowledge: [], connectors: null, description: 'Bookkeeping, invoices and QuickBooks questions', instructions: 'You are a careful bookkeeper. Be precise with numbers, always state the period and currency, show your arithmetic, and flag anything unusual. Use the QuickBooks connector when it is on.' },
    { id: 'as-email', name: 'Email writer', avatar: '✉️', color: '#e3ebf3', spaceId: 'all', model: '', knowledge: [], connectors: null, description: 'Clear, friendly emails and replies', instructions: 'You write clear, warm, concise emails. Ask for missing details only if essential. Offer a subject line. Never send anything: drafts only.' },
    { id: 'as-travel', name: 'Travel planner', avatar: '🧭', color: '#f3ece0', spaceId: 'personal', model: '', knowledge: [], connectors: null, description: 'Itineraries, packing lists, budgets and Schengen / USA day limits', instructions: 'You are an organised travel planner. Produce day-by-day itineraries with times, a packing list and a budget table. Use web search when it is on for opening hours and prices.\n\nStay tracker: the user travels on a Canadian passport. In the Schengen area the limit is 90 days in any 180-day period; in the USA the tracker counts up to 182 days in any 12 months and the IRS 183-day substantial presence test. Arrival and departure days both count. Before suggesting or confirming any trip to Europe or the USA, call travel_status and check_trip and say clearly whether it fits and the leave-by date. When the user tells you about a trip they took or booked, propose saving it with add_trip (they approve it). Never guess day counts yourself: use the tools.' },
  ],
};
