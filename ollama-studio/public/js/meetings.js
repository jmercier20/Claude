// Meetings hub: read.ai reports (webhook), pasted/uploaded transcripts, summaries, action items → tasks, ask about a meeting.
import { icon } from './icons.js';
import { processFile } from './files.js';
import { $, $$, esc, toast, renderMD, openMenu, modal, download, confirmModal, copyText, timeAgo } from './ui.js';
import { S, A, save, getRec, live, getProject, spaces, getSpace, spaceOf } from './state.js';
import { rowHTML, bindRows, filterBarHTML, bindFilterBar, filterToQuery, matches, organizeItems, tagChip, folderPath, chooseFolder, editTags, isFav } from './org.js';
import { reviewTasks, today } from './tasks.js';

const post = async (url, body) => {
  const r = await fetch(url, { method: 'POST', headers: { 'X-OS-Client': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error || r.statusText);
  return j;
};
const fmtDate = (ms) => ms ? new Date(ms).toLocaleString(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const fmtClock = (ms, base) => { if (ms == null) return ''; const s = Math.max(0, Math.round((base && ms > 1e11 ? ms - base : ms) / 1000)); return `${Math.floor(s / 3600) ? Math.floor(s / 3600) + ':' : ''}${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const SPEAKER_COLORS = ['#c0504d', '#3b6a9c', '#5b8a72', '#d9822b', '#6d5ba8', '#3b8e8e', '#a8578a', '#7a7a7a'];
export const transcriptText = (m) => (m.transcript || []).map(b => `${b.speaker ? b.speaker + ': ' : ''}${b.text}`).join('\n');
export const meetingSub = (m) => [m.start ? new Date(m.start).toLocaleDateString() : '', m.durationMin ? `${m.durationMin} min` : '', (m.participants || []).length ? `${m.participants.length} people` : '', m.source === 'readai' ? 'read.ai' : ''].filter(Boolean).join(' · ');

/* ---------------------------------------------------------------- list */
export function renderMeetings(v) {
  const key = 'meetings';
  v.innerHTML = `<div class="page"><div class="page-inner" style="max-width:960px">
    <div class="page-head"><div><h1>Meetings</h1><div class="muted" style="margin-top:6px">Every meeting in one place: read.ai reports arrive automatically, or paste / upload a transcript. Summaries, decisions and action items, filed like everything else.</div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-setup>${icon('hook', 15)}read.ai setup</button><button class="btn primary" data-import>${icon('upload', 16)}Import meeting</button></div></div>
    ${filterBarHTML(key, 'Search titles, people, summaries, transcripts…')}<div class="list"></div></div></div>`;
  const list = $('.list', v);
  const draw = () => {
    const q = filterToQuery(key);
    const rows = live('meetings').concat(q.archived === 'only' ? S.meetings.filter(n => n.archived) : []).filter(m => matches('meetings', m, q))
      .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.start || b.createdAt) - (a.start || a.createdAt));
    list.innerHTML = rows.map(m => rowHTML('meetings', m)).join('') || `<div class="empty">${S.meetings.length ? 'No meetings match.' : 'No meetings yet.<br><br>Connect <b>read.ai</b> so reports arrive automatically after each meeting, or import a transcript (text, VTT/SRT captions, Word, PDF or read.ai JSON).'}</div>`;
    bindRows(list);
  };
  bindFilterBar(v, key, draw, { types: ['meetings'] });
  $('[data-import]', v).onclick = () => importMeeting();
  $('[data-setup]', v).onclick = () => readaiSetup();
  draw();
}

/* ---------------------------------------------------------------- detail */
export function renderMeeting(v) {
  const m = getRec('meetings', S.itemId);
  if (!m) return A.navigate('#/meetings');
  A.ensureSpace(m);
  const p = getProject(m.projectId);
  const path = m.folderId ? folderPath(m.folderId) : [];
  const speakers = [...new Set((m.transcript || []).map(b => b.speaker).filter(Boolean))];
  const color = (sp) => SPEAKER_COLORS[speakers.indexOf(sp) % SPEAKER_COLORS.length];
  const open = (m.actionItems || []).filter(a => !a.taskId);
  v.innerHTML = `<div class="page meeting-page"><div class="page-inner" style="max-width:980px">
    <button class="back" data-back>${icon('right', 15)}Meetings</button>
    <div class="page-head"><div style="min-width:0"><h1 class="mt-title">${esc(m.title)}</h1>
      <div class="muted" style="margin-top:6px">${esc(fmtDate(m.start))}${m.durationMin ? ` · ${m.durationMin} min` : ''}${m.platform ? ` · ${esc(m.platform)}` : ''}${m.source === 'readai' ? ' · from read.ai' : ''}</div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-ask>${icon('chat', 15)}Ask about it</button>
        ${m.reportUrl ? `<a class="btn" href="${esc(m.reportUrl)}" target="_blank" rel="noopener">${icon('link', 15)}read.ai report</a>` : ''}
        <button class="icon-btn" data-menu title="More">${icon('dots')}</button></div></div>
    <div class="note-meta">
      <button class="chip" data-folder>${icon('folder', 13)}${path.length ? esc(path.map(f => f.name).join(' / ')) : 'No folder'}</button>
      <button class="chip" data-project>${icon('folder', 13)}${p ? 'Project: ' + esc(p.name) : 'Link to project'}</button>
      <button class="chip" data-tags>${icon('tag', 13)}${(m.tags || []).length ? m.tags.map(t => tagChip(t)).join('') : 'Add tags'}</button>
      ${isFav(m) ? `<span class="chip active">${icon('starfill', 13)}Favorite</span>` : ''}</div>
    ${(m.participants || []).length ? `<div class="mt-people">${m.participants.map(x => `<span class="person" title="${esc(x.email)}"><span class="av" style="background:${color(x.name)}">${esc((x.name || x.email || '?').slice(0, 1).toUpperCase())}</span>${esc(x.name || x.email)}</span>`).join('')}</div>` : ''}
    <div class="mt-grid"><div>
      <section class="side-card"><h4>Summary <button class="btn sm" data-sum>${icon('sparkle', 13)}${m.summary ? 'Re-summarize' : 'Summarize with AI'}</button></h4>
        <div class="md">${m.summary ? renderMD(m.summary) : '<p class="muted">No summary yet.</p>'}</div>
        ${(m.chapters || []).length ? `<div class="mt-chapters">${m.chapters.map(c => `<div class="chap"><b>${esc(c.title || 'Section')}</b>${c.summary ? `<div>${esc(c.summary)}</div>` : ''}</div>`).join('')}</div>` : ''}</section>
      <section class="side-card"><h4>Transcript ${speakers.length ? `<span class="muted" style="font-weight:400">${speakers.length} speakers</span>` : ''}
        <label class="searchbox mini">${icon('search', 13)}<input type="text" data-tq placeholder="Find in transcript"></label></h4>
        <div class="transcript">${(m.transcript || []).map((b, i) => `<div class="tb" data-i="${i}"><span class="ts">${esc(fmtClock(b.start, m.start))}</span><b style="color:${color(b.speaker)}">${esc(b.speaker || '')}</b> <span class="tx">${esc(b.text)}</span></div>`).join('') || '<p class="muted">No transcript.</p>'}</div></section>
    </div><div>
      <section class="side-card"><h4>Action items ${open.length ? `<button class="btn sm" data-tasks>${icon('task', 13)}Create tasks…</button>` : ''}</h4>
        ${(m.actionItems || []).map(a => `<div class="ai-row ${a.taskId ? 'done' : ''}">${icon(a.taskId ? 'task' : 'circle', 15)}<span>${esc(a.text)}</span>${a.taskId && getRec('tasks', a.taskId) ? `<a href="#/tasks" class="muted" style="margin-left:auto;font-size:12px">task</a>` : ''}</div>`).join('') || '<p class="muted" style="margin:0">None.</p>'}</section>
      ${(m.keyQuestions || []).length ? `<section class="side-card"><h4>Key questions</h4><ul class="mt-list">${m.keyQuestions.map(q => `<li>${esc(q)}</li>`).join('')}</ul></section>` : ''}
      ${(m.topics || []).length ? `<section class="side-card"><h4>Topics</h4><div class="chips">${m.topics.map(t => `<span class="chip">${esc(t)}</span>`).join('')}</div></section>` : ''}
      <section class="side-card"><h4>My notes</h4><textarea class="mt-notes" placeholder="Private notes about this meeting…">${esc(m.notes || '')}</textarea></section>
    </div></div></div></div>`;
  $('[data-back]', v).onclick = () => A.navigate('#/meetings');
  $('[data-ask]', v).onclick = () => A.askAbout('meeting', m);
  $('[data-sum]', v).onclick = (e) => summarize(m, e.currentTarget);
  $('[data-tasks]', v)?.addEventListener('click', () => meetingTasks(m));
  $('[data-folder]', v).onclick = async () => { const fid = await chooseFolder(); if (fid !== null) { m.folderId = fid || null; await save('meetings', m); A.render(); } };
  $('[data-tags]', v).onclick = () => editTags('meetings', [m]);
  $('[data-project]', v).onclick = (e) => openMenu(e.currentTarget, [{ label: 'No project', sel: !m.projectId, onClick: async () => { m.projectId = null; await save('meetings', m); A.render(); } },
    ...live('projects').map(pr => ({ icon: 'folder', label: pr.name, sel: m.projectId === pr.id, onClick: async () => { m.projectId = pr.id; await save('meetings', m); A.render(); } }))]);
  let t;
  $('.mt-notes', v).oninput = (e) => { clearTimeout(t); t = setTimeout(() => { m.notes = e.target.value; save('meetings', m); }, 500); };
  $('[data-tq]', v).oninput = (e) => {
    const q = e.target.value.toLowerCase(); let first = null;
    for (const r of $$('.tb', v)) { const hit = !q || r.textContent.toLowerCase().includes(q); r.hidden = !hit; if (hit && q && !first) first = r; }
  };
  $('[data-menu]', v).onclick = (e) => openMenu(e.currentTarget, [
    { icon: 'note', label: 'Save as note', onClick: () => meetingNote(m) },
    { icon: 'download', label: 'Download as Markdown', onClick: () => download(m.title.replace(/[^\w\- ]+/g, '') + '.md', meetingMarkdown(m), 'text/markdown') },
    { icon: 'edit', label: 'Rename', onClick: async () => { const n = prompt('Meeting title', m.title); if (n?.trim()) { m.title = n.trim(); await save('meetings', m); A.render(); } } },
    'sep', ...organizeItems('meetings', [m], e.currentTarget), 'sep',
    { icon: 'trash', label: 'Delete meeting', danger: true, onClick: () => A.deleteItems('meetings', [m]) },
  ], { align: 'right' });
}

export function meetingMarkdown(m) {
  return [`# ${m.title}`, `_${fmtDate(m.start)}${m.durationMin ? ` · ${m.durationMin} min` : ''}_`, '',
    (m.participants || []).length ? `**Participants:** ${m.participants.map(x => x.name || x.email).join(', ')}\n` : '',
    m.summary ? `## Summary\n\n${m.summary}\n` : '',
    (m.actionItems || []).length ? `## Action items\n\n${m.actionItems.map(a => `- [${a.taskId ? 'x' : ' '}] ${a.text}`).join('\n')}\n` : '',
    (m.keyQuestions || []).length ? `## Key questions\n\n${m.keyQuestions.map(q => `- ${q}`).join('\n')}\n` : '',
    (m.chapters || []).length ? `## Chapters\n\n${m.chapters.map(c => `**${c.title}** ${c.summary}`).join('\n\n')}\n` : '',
    m.notes ? `## My notes\n\n${m.notes}\n` : '',
    m.reportUrl ? `[read.ai report](${m.reportUrl})` : ''].filter(Boolean).join('\n');
}
async function meetingNote(m) {
  const n = await A.newNote({ title: `Meeting: ${m.title}`, body: meetingMarkdown(m), tags: [...(m.tags || [])], folderId: m.folderId || null, projectId: m.projectId || null, source: { type: 'meeting', id: m.id } }, { open: false });
  toast('Saved as a note', '', { label: 'Open', onClick: () => A.navigate('#/note/' + n.id) });
}
async function meetingTasks(m) {
  const items = (m.actionItems || []).filter(a => !a.taskId);
  const created = await reviewTasks(items.map(a => ({ title: a.text, notes: `From meeting: ${m.title}`, tags: m.tags || [], projectId: m.projectId || null })), { title: `Tasks from “${m.title}”`, source: { type: 'meeting', id: m.id } });
  if (!created?.length) return;
  for (const t of created) {
    const a = items.find(x => !x.taskId && x.text === t.title) || items.find(x => !x.taskId);
    if (a) a.taskId = t.id;
  }
  await save('meetings', m);
  A.render();
}

/** Ask the model for a summary, action items, questions and topics (fills gaps or refreshes). */
export async function summarize(m, btn) {
  const text = transcriptText(m) || m.summary;
  if (!text) return toast('This meeting has no transcript to summarize.');
  const model = A.currentModel();
  if (!model) return toast('Pick a model first.', 'err');
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>Summarizing…'; }
  try {
    const r = await A.api.chatOnce({
      model, format: 'json', keep_alive: A.keepAlive(), options: { temperature: 0.2, num_ctx: 32768 }, think: A.caps(model).thinking ? false : undefined,
      messages: [{ role: 'system', content: `Today is ${today()}. You summarize meeting transcripts for a busy professional. Reply ONLY with JSON: {"summary":"Markdown: 3-6 bullet points with decisions and outcomes","action_items":["who does what, by when"],"key_questions":["open questions"],"topics":["short topic"]}` },
        { role: 'user', content: `Meeting: ${m.title}\nParticipants: ${(m.participants || []).map(x => x.name || x.email).join(', ')}\n\nTranscript:\n${text.slice(0, 60000)}` }],
    });
    let d; try { d = JSON.parse(r.message?.content || '{}'); } catch { d = {}; }
    if (!d.summary) throw new Error('the model did not return a summary');
    m.summary = String(d.summary);
    const have = new Set((m.actionItems || []).map(a => a.text));
    m.actionItems = [...(m.actionItems || []), ...(d.action_items || []).map(String).filter(t => t && !have.has(t)).map(text => ({ text, taskId: null }))];
    if (!(m.keyQuestions || []).length) m.keyQuestions = (d.key_questions || []).map(String);
    if (!(m.topics || []).length) m.topics = (d.topics || []).map(String);
    await save('meetings', m);
    toast('Summary ready');
  } catch (e) { toast('Could not summarize: ' + e.message, 'err'); }
  A.render();
}

/* ---------------------------------------------------------------- import */
/** VTT / SRT captions -> "Speaker: text" lines. */
function captionsToText(s) {
  const out = [];
  for (const block of s.replace(/\r/g, '').split(/\n\n+/)) {
    const lines = block.split('\n').filter(l => l.trim() && !/^WEBVTT|^NOTE|^\d+$/.test(l.trim()));
    const time = lines.find(l => /-->/.test(l));
    const text = lines.filter(l => !/-->/.test(l)).join(' ').trim();
    if (!text) continue;
    const ts = time ? time.trim().split(/\s+/)[0].replace(/[.,]\d+$/, '') : '';
    const v = text.match(/^<v\s+([^>]+)>(.*?)(<\/v>)?$/);
    out.push(`${ts ? `[${ts}] ` : ''}${v ? `${v[1]}: ${v[2]}` : text}`.replace(/<[^>]+>/g, ''));
  }
  return out.join('\n');
}
export function importMeeting() {
  const sp = getSpace();
  modal({
    title: 'Import a meeting', wide: true,
    body: `<p class="muted" style="margin-top:0">Paste a transcript or read.ai JSON, or choose a file: text, VTT/SRT captions, Word, PDF, JSON. Lines like <code>Jane: hello</code> become speakers. You can summarize it with AI afterwards.</p>
      <div class="field-row"><div class="field"><label>Title</label><input type="text" id="mi-title" placeholder="Weekly sync with Acme"></div>
        <div class="field"><label>Date</label><input type="datetime-local" id="mi-date"></div></div>
      <div class="field"><label>Space</label><select id="mi-space">${spaces().map(s => `<option value="${s.id}" ${s.id === sp.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
      <div class="field"><label>Transcript or JSON <button class="btn sm" id="mi-file" style="float:right">${icon('upload', 13)}Choose file</button></label><textarea id="mi-text" style="min-height:220px;font-family:var(--mono);font-size:12.5px" placeholder="Jane: Let's review the roadmap…\nBob: Sure, first item…"></textarea></div>
      <label class="check"><input type="checkbox" id="mi-sum" checked>Summarize with AI after importing (if there is no summary)</label>`,
    onMount: (el) => {
      $('#mi-file', el).onclick = (e) => { e.preventDefault(); A.pickFiles(async ([f]) => {
        const ta = $('#mi-text', el);
        ta.value = 'Reading file…';
        try {
          const ext = f.name.split('.').pop().toLowerCase();
          if (['vtt', 'srt'].includes(ext)) ta.value = captionsToText(await f.text());
          else if (['json', 'txt', 'md'].includes(ext)) ta.value = await f.text();
          else ta.value = (await processFile(f)).text;
          if (!$('#mi-title', el).value) $('#mi-title', el).value = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
        } catch (err) { ta.value = ''; toast('Could not read that file: ' + err.message, 'err'); }
      }); };
    },
    actions: [{ label: 'Cancel' }, { label: 'Import', primary: true, onClick: async (el) => {
      const text = $('#mi-text', el).value.trim();
      if (!text) { toast('Paste a transcript or choose a file first'); return false; }
      const d = $('#mi-date', el).value;
      try {
        const r = await post('integrations/readai/import', { payload: text, title: $('#mi-title', el).value.trim(), date: d ? new Date(d).toISOString() : new Date().toISOString(), spaceId: $('#mi-space', el).value });
        await A.syncPull();
        A.navigate('#/meeting/' + r.id);
        const m = getRec('meetings', r.id);
        if (m && $('#mi-sum', el).checked && !m.summary) setTimeout(() => summarize(m, $('[data-sum]')), 300);
      } catch (e) { toast(e.message, 'err'); return false; }
    } }],
  });
}

/* ---------------------------------------------------------------- read.ai setup */
const SAMPLE = () => ({
  session_id: 'test-' + Date.now(), trigger: 'meeting_end', title: 'Test meeting from read.ai', start_time: new Date(Date.now() - 1800e3).toISOString(), end_time: new Date().toISOString(),
  participants: [{ name: 'Jane Doe', email: 'jane@example.com' }, { name: 'You', email: 'you@example.com' }], owner: { name: 'You', email: 'you@example.com' },
  summary: '- Agreed to launch the new website on the 15th\n- Jane will send the final design', action_items: [{ text: 'Jane: send the final design by Friday' }, { text: 'Book launch review meeting' }],
  key_questions: ['Do we need extra budget for ads?'], topics: ['Website launch', 'Design'], chapter_summaries: [{ title: 'Launch plan', description: 'Timeline and owners.' }],
  transcript: { speaker_blocks: [{ speaker: { name: 'Jane Doe' }, start_time: Date.now() - 1800e3, words: 'Hi! Shall we go over the launch plan?' }, { speaker: { name: 'You' }, start_time: Date.now() - 1790e3, words: 'Yes, let us aim for the 15th.' }] },
  report_url: 'https://app.read.ai/', platform: 'zoom',
});
export async function readaiSetup() {
  let cfg;
  try { cfg = await (await fetch('integrations/readai/config')).json(); } catch (e) { return toast('Could not load read.ai settings: ' + e.message, 'err'); }
  const pub = localStorage.getItem('fs.readaiPublic') || '';
  const url = () => `${($('#ra-pub')?.value.trim() || pub || location.origin).replace(/\/+$/, '')}/hooks/readai/${cfg.token}`;
  const rules = JSON.parse(JSON.stringify(cfg.rules || []));
  const spOpts = (cur) => spaces().map(s => `<option value="${s.id}" ${s.id === cur ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
  const drawRules = (el) => {
    $('#ra-rules', el).innerHTML = rules.map((r, i) => `<div class="rule-row" data-i="${i}"><input type="text" data-k="match" value="${esc(r.match || '')}" placeholder="acme.com, Acme">
      <select data-k="space">${spOpts(r.space)}</select><input type="text" data-k="tags" value="${esc(r.tags || '')}" placeholder="tags, e.g. client-acme"><button class="icon-btn" data-rm>${icon('x', 14)}</button></div>`).join('') || '<div class="muted" style="font-size:13px">No rules yet: every meeting goes to the default space.</div>';
    for (const row of $$('.rule-row', el)) {
      const r = rules[+row.dataset.i];
      for (const inp of $$('[data-k]', row)) inp.oninput = inp.onchange = () => { r[inp.dataset.k] = inp.value; };
      $('[data-rm]', row).onclick = () => { rules.splice(+row.dataset.i, 1); drawRules(el); };
    }
  };
  const persist = async (el) => {
    localStorage.setItem('fs.readaiPublic', $('#ra-pub', el).value.trim());
    await post('integrations/readai/config', { defaultSpace: $('#ra-space', el).value, rules: rules.filter(r => r.match), autoTasks: $('#ra-auto', el).checked, ...($('#ra-secret', el).value.trim() ? { secret: $('#ra-secret', el).value.trim() } : {}) });
  };
  modal({
    title: 'read.ai', wide: true,
    body: `<p class="muted" style="margin-top:0">After each meeting, read.ai sends its report (summary, action items, topics, chapters, transcript) to Ollama Studio, which files it on the <a href="#/meetings">Meetings</a> page. Needs a read.ai plan with webhooks (Pro or higher).</p>
      <div class="side-card"><h4>1 · Give read.ai a public address</h4>
        <p style="margin:0 0 6px;font-size:13px">read.ai is on the internet, so it needs a public address that reaches <b>only</b> the webhook, not the rest of the app. On this computer, run once:</p>
        <pre class="pv-text" style="margin:0 0 6px">tailscale funnel --bg --set-path=/hooks/readai http://127.0.0.1:${location.port || 9000}/hooks/readai</pre>
        <p style="margin:0;font-size:13px">Then type your Funnel address below (it looks like <code>https://your-pc.your-tailnet.ts.net</code>). The first time, Tailscale may ask you to allow Funnel in its admin page.</p>
        <div class="field" style="margin:8px 0 0"><input type="text" id="ra-pub" value="${esc(pub)}" placeholder="https://your-pc.your-tailnet.ts.net"></div></div>
      <div class="side-card"><h4>2 · Paste this webhook URL into read.ai</h4>
        <div class="copy-row"><code id="ra-url">${esc(url())}</code><button class="btn sm" data-copy>${icon('copy', 13)}Copy</button></div>
        <p style="margin:6px 0 0;font-size:13px">In read.ai: <b>Account settings → Integrations → Webhooks</b> → add the URL. The long code in the URL is the password: keep it private (use <i>New URL</i> if it leaks). If read.ai shows a <b>signing secret</b>, paste it here to verify every delivery:</p>
        <div class="field" style="margin:8px 0 0"><input type="password" id="ra-secret" placeholder="${cfg.hasSecret ? '•••••• saved (type to replace)' : 'Signing secret (optional)'}" autocomplete="off"></div></div>
      <div class="side-card"><h4>3 · Filing rules</h4>
        <div class="field"><label>Default space for new meetings</label><select id="ra-space">${spOpts(cfg.defaultSpace)}</select></div>
        <label style="font-size:13px;font-weight:500">If the title or a participant's name / email contains… → space and tags</label>
        <div id="ra-rules" style="margin:6px 0"></div><button class="btn sm" data-addrule>${icon('plus', 13)}Add rule</button>
        <label class="check" style="margin-top:10px"><input type="checkbox" id="ra-auto" ${cfg.autoTasks ? 'checked' : ''}>Turn action items into tasks automatically (otherwise you review them first)</label></div>
      <div class="muted" style="font-size:13px">${cfg.received ? `Received ${cfg.received} meeting${cfg.received === 1 ? '' : 's'}${cfg.lastTitle ? ` · last: “${esc(cfg.lastTitle)}” ${timeAgo(cfg.lastAt)}` : ''}` : 'Nothing received yet.'}</div>`,
    onMount: (el) => {
      drawRules(el);
      $('#ra-pub', el).oninput = () => { $('#ra-url', el).textContent = url(); };
      $('[data-copy]', el).onclick = (e) => copyText(url(), e.currentTarget);
      $('[data-addrule]', el).onclick = () => { rules.push({ match: '', space: getSpace().id, tags: '' }); drawRules(el); };
    },
    actions: [
      { label: 'New URL', onClick: async () => { if (!(await confirmModal('Make a new webhook URL?', 'The current URL stops working. You will need to paste the new one into read.ai.', 'New URL'))) return false; await post('integrations/readai/rotate'); toast('New URL created'); readaiSetup(); } },
      { label: 'Send a test meeting', onClick: async (el) => {
        await persist(el);
        const r = await fetch(`hooks/readai/${cfg.token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(SAMPLE()) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { toast('Test failed: ' + (j.error || r.status), 'err'); return false; }
        await A.syncPull(); toast('Test meeting received'); A.navigate('#/meeting/' + j.id);
      } },
      { label: 'Save', primary: true, onClick: async (el) => { await persist(el); toast('read.ai settings saved'); } },
    ],
  });
}

/* ---------------------------------------------------------------- assistant tools */
export const meetingTools = {
  search({ query = '', days } = {}) {
    const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
    const since = days ? Date.now() - days * 864e5 : 0;
    const hits = live('meetings').filter(m => (m.start || m.createdAt) >= since && words.every(w => [m.title, m.summary, (m.participants || []).map(x => x.name + ' ' + x.email).join(' '), (m.actionItems || []).map(a => a.text).join(' '), (m.tags || []).join(' '), transcriptText(m)].join('\n').toLowerCase().includes(w)))
      .sort((a, b) => (b.start || b.createdAt) - (a.start || a.createdAt)).slice(0, 15);
    return hits.map(m => `- [${m.id}] ${m.title} — ${fmtDate(m.start || m.createdAt)}${(m.participants || []).length ? ` — with ${m.participants.map(x => x.name || x.email).join(', ')}` : ''}\n  ${String(m.summary || '').replace(/\s+/g, ' ').slice(0, 240)}`).join('\n') || 'No meetings matched.';
  },
  read({ id }) {
    const m = live('meetings').find(m => m.id === id || m.title.toLowerCase() === String(id).toLowerCase()) || live('meetings').find(m => m.title.toLowerCase().includes(String(id).toLowerCase()));
    if (!m) return 'Meeting not found.';
    return `${meetingMarkdown(m)}\n\n## Transcript\n${transcriptText(m)}`.slice(0, 40000);
  },
};
export function meetingContext(m) {
  return `The user is asking about their meeting "${m.title}" (${fmtDate(m.start)}).\n\n<meeting>\n${meetingMarkdown(m)}\n\n## Transcript\n${transcriptText(m).slice(0, 40000)}\n</meeting>`;
}
export async function deleteMeetings(items) {
  if (!(await confirmModal(items.length > 1 ? `Delete ${items.length} meetings?` : 'Delete meeting?', items.length > 1 ? 'These meetings will be permanently deleted.' : `“${esc(items[0].title)}” will be permanently deleted. (It stays in read.ai.)`))) return false;
  for (const m of items) { S.meetings = S.meetings.filter(x => x !== m); await A.removeRec('meetings', m.id); }
  return true;
}
