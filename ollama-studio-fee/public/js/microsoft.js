// Outlook section: Microsoft mail, calendars and Teams meetings (Microsoft Graph, signed in from this browser).
import { icon } from './icons.js';
import { uid } from './db.js';
import { $, $$, esc, toast, modal, confirmModal, timeAgo } from './ui.js';
import { S, A, save, getSpace } from './state.js';
import { graph, person, m365Tokens, getPlugin } from './plugins.js';
import { processFile, fmtSize } from './files.js';

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const TZH = () => ({ Prefer: `outlook.timezone="${tz()}"` });
const M = { tab: localStorage.getItem('fs.ms.tab') || 'mail', folder: 'inbox', folders: [], mail: [], next: null, q: '', open: null,
  cals: [], calOn: JSON.parse(localStorage.getItem('fs.ms.cals') || 'null'), view: localStorage.getItem('fs.ms.view') || 'week', day: null, events: [], loaded: {} };
const connected = () => { const t = m365Tokens(); return !!(t?.refresh || (t?.access && t.exp > Date.now())); };
const localISO = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const dayStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const evStart = (e) => new Date(e.start.dateTime.replace(/\.\d+$/, '')); // already in local time thanks to the Prefer header
const evEnd = (e) => new Date(e.end.dateTime.replace(/\.\d+$/, ''));
const hm = (d) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const dayLabel = (d) => d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
export const joinUrl = (e) => e.onlineMeeting?.joinUrl || (e.location?.displayName || '').match(/https:\/\/teams\.microsoft\.com\/\S+/)?.[0] || (e.bodyPreview || '').match(/https:\/\/teams\.microsoft\.com\/l\/meetup-join\/\S+/)?.[0] || '';
export const isTeams = (e) => !!(e.isOnlineMeeting && (e.onlineMeetingProvider === 'teamsForBusiness' || /teams\.microsoft\.com/.test(joinUrl(e)))) || /teams\.microsoft\.com/.test(joinUrl(e));

function shell(v, inner) {
  const acct = m365Tokens()?.account || 'Microsoft 365';
  v.innerHTML = `<div class="page ms-page"><div class="page-inner" style="max-width:1150px">
    <div class="page-head"><div><h1>Outlook</h1><div class="muted" style="margin-top:6px">${esc(acct)} · read from Microsoft in this browser. Nothing is sent without your approval.</div></div>
      <div style="display:flex;gap:8px"><button class="btn" data-refresh>${icon('refresh', 15)}Refresh</button></div></div>
    <div class="settings-tabs ms-tabs">${[['mail', 'mail', 'Mail'], ['calendar', 'calendar', 'Calendar'], ['teams', 'headphones', 'Teams meetings']].map(([k, ic, l]) => `<button data-tab="${k}" class="${M.tab === k ? 'active' : ''}">${icon(ic, 15)}${l}</button>`).join('')}</div>
    <div class="ms-body">${inner}</div></div></div>`;
  for (const b of $$('[data-tab]', v)) b.onclick = () => { M.tab = b.dataset.tab; localStorage.setItem('fs.ms.tab', M.tab); M.open = null; A.render(); };
  $('[data-refresh]', v).onclick = () => { M.loaded = {}; A.render(); };
}

export function renderMicrosoft(v) {
  if (!connected()) {
    v.innerHTML = `<div class="page"><div class="page-inner" style="max-width:720px"><div class="page-head"><h1>Outlook</h1></div>
      <div class="side-card"><h4>Connect Microsoft 365 first</h4><p class="muted" style="margin:0 0 10px">See your Outlook mail, all your calendars and your Teams meetings here. It takes about 10 minutes, once: register a free app in Microsoft Entra, paste its ID, and sign in. Sign-in is remembered in each browser (do it once on the computer and once on the phone).</p>
      <button class="btn primary" data-setup>${icon('plug', 15)}Set up Microsoft 365</button> <a href="#/connectors" class="btn">All connectors</a></div></div></div>`;
    $('[data-setup]', v).onclick = () => A.connectorSetup(getPlugin('m365'));
    return;
  }
  if (M.tab === 'mail') return renderMail(v);
  if (M.tab === 'calendar') return renderCalendar(v);
  return renderTeams(v);
}
const errBox = (e) => `<div class="pv-note bad">${esc(e.message || e)}</div>`;
const loading = '<div class="muted" style="padding:20px;display:flex;gap:8px;align-items:center"><span class="spinner"></span>Loading from Microsoft…</div>';

/* ================================================================ MAIL */
const SEL = '$select=id,subject,from,receivedDateTime,bodyPreview,isRead,hasAttachments,importance,flag,webLink';
async function loadMail(more = false) {
  if (!M.folders.length) M.folders = (await graph('/me/mailFolders?$top=60&$select=id,displayName,unreadItemCount,totalItemCount,wellKnownName')).value || [];
  const url = more ? M.next : M.q ? `/me/messages?$search="${encodeURIComponent(M.q.replace(/"/g, ''))}"&$top=30&${SEL}` : `/me/mailFolders/${encodeURIComponent(M.folder)}/messages?$top=30&$orderby=receivedDateTime desc&${SEL}`;
  const r = await graph(url);
  M.mail = more ? [...M.mail, ...(r.value || [])] : (r.value || []);
  M.next = r['@odata.nextLink'] || null;
  M.loaded.mail = M.folder + '|' + M.q;
}
function renderMail(v) {
  const key = M.folder + '|' + M.q;
  const order = ['inbox', 'drafts', 'sentitems', 'archive', 'junkemail', 'deleteditems'];
  const folders = [...M.folders].sort((a, b) => ((order.indexOf(a.wellKnownName) + 1 || 99) - (order.indexOf(b.wellKnownName) + 1 || 99)) || a.displayName.localeCompare(b.displayName));
  shell(v, `<div class="ms-mail ${M.open ? 'has-open' : ''}">
    <aside class="ms-folders">${folders.map(f => `<button class="ms-folder ${(M.folder === f.id || M.folder === f.wellKnownName) && !M.q ? 'active' : ''}" data-folder="${esc(f.wellKnownName || f.id)}"><span>${esc(f.displayName)}</span>${f.unreadItemCount ? `<b>${f.unreadItemCount}</b>` : ''}</button>`).join('') || '<div class="muted" style="padding:6px">…</div>'}
      <button class="btn sm primary" data-compose style="margin-top:10px">${icon('edit', 13)}New email</button></aside>
    <section class="ms-list"><label class="searchbox">${icon('search', 16)}<input type="text" data-q placeholder="Search all mail (sender, subject, words)…" value="${esc(M.q)}"></label><div data-list>${M.loaded.mail === key ? '' : loading}</div></section>
    <section class="ms-read" data-read></section></div>`);
  const drawList = () => {
    const box = $('[data-list]', v); if (!box) return;
    box.innerHTML = M.mail.map(m => `<div class="ms-msg ${m.isRead ? '' : 'unread'} ${M.open?.id === m.id ? 'active' : ''}" data-id="${esc(m.id)}">
      <div class="ms-from">${esc(m.from?.emailAddress?.name || m.from?.emailAddress?.address || '(no sender)')}<span class="muted">${timeAgo(Date.parse(m.receivedDateTime))}</span></div>
      <div class="ms-subj">${m.importance === 'high' ? '<span class="t-over">! </span>' : ''}${m.hasAttachments ? icon('paperclip', 12) : ''}${esc(m.subject || '(no subject)')}</div>
      <div class="ms-prev">${esc((m.bodyPreview || '').slice(0, 140))}</div></div>`).join('') + (M.next ? `<button class="btn sm" data-more style="margin:10px auto;display:block">Load more</button>` : '') || '<div class="empty">No messages.</div>';
    for (const r of $$('.ms-msg', box)) r.onclick = () => openMessage(v, M.mail.find(m => m.id === r.dataset.id));
    $('[data-more]', box)?.addEventListener('click', async () => { try { await loadMail(true); drawList(); } catch (e) { toast(e.message, 'err'); } });
  };
  for (const b of $$('[data-folder]', v)) b.onclick = () => { M.folder = b.dataset.folder; M.q = ''; M.open = null; A.render(); };
  const qi = $('[data-q]', v);
  qi.onkeydown = (e) => { if (e.key === 'Enter') { M.q = qi.value.trim(); M.open = null; A.render(); } };
  $('[data-compose]', v).onclick = () => compose({});
  if (M.loaded.mail === key) { drawList(); if (M.open) openMessage(v, M.open, true); }
  else loadMail().then(() => { if (S.view === 'microsoft' && M.tab === 'mail') A.render(); }).catch(e => { const b = $('[data-list]', v); if (b) b.innerHTML = errBox(e); });
}
async function openMessage(v, m, again = false) {
  M.open = m;
  for (const r of $$('.ms-msg', v)) r.classList.toggle('active', r.dataset.id === m.id);
  $('.ms-mail', v)?.classList.add('has-open');
  const box = $('[data-read]', v);
  box.innerHTML = loading;
  try {
    const full = m.body ? m : await graph(`/me/messages/${encodeURIComponent(m.id)}?$select=id,subject,from,toRecipients,ccRecipients,receivedDateTime,body,hasAttachments,webLink,conversationId`);
    Object.assign(m, full); m.isRead = true;
    const atts = m.hasAttachments ? (m.atts ||= (await graph(`/me/messages/${encodeURIComponent(m.id)}/attachments?$select=id,name,size,contentType,isInline`)).value.filter(a => !a.isInline)) : [];
    box.innerHTML = `<div class="ms-read-head"><button class="icon-btn ms-back" data-back title="Back">${icon('right', 16)}</button><h2>${esc(m.subject || '(no subject)')}</h2></div>
      <div class="ms-meta"><b>${esc(person(m.from))}</b><br><span class="muted">To ${esc((m.toRecipients || []).map(person).join(', '))}${m.ccRecipients?.length ? ' · Cc ' + esc(m.ccRecipients.map(person).join(', ')) : ''} · ${new Date(m.receivedDateTime).toLocaleString()}</span></div>
      <div class="ms-actions">
        <button class="btn sm primary" data-reply>${icon('send', 13)}Reply</button><button class="btn sm" data-draft>${icon('sparkle', 13)}Draft reply with AI</button>
        <button class="btn sm" data-ask>${icon('chat', 13)}Ask about it</button><button class="btn sm" data-task>${icon('task', 13)}Make a task</button><button class="btn sm" data-note>${icon('note', 13)}Save as note</button>
        ${m.webLink ? `<a class="btn sm" href="${esc(m.webLink)}" target="_blank" rel="noopener">${icon('link', 13)}Open in Outlook</a>` : ''}</div>
      ${atts.length ? `<div class="ms-atts">${atts.map(a => `<button class="chip" data-att="${esc(a.id)}" title="Save into Fee Studio's Files (${esc(getSpace().name)})">${icon('paperclip', 13)}${esc(a.name)} <span class="muted">${fmtSize(a.size || 0)}</span> ${icon('download', 12)}</button>`).join('')}</div>` : ''}
      <div class="ms-imgnote" hidden>Images from the internet are blocked to protect your privacy. <button class="link-btn" data-imgs>Show images</button></div>
      <iframe class="ms-frame" sandbox="allow-popups allow-popups-to-escape-sandbox" title="Email"></iframe>`;
    const frame = $('.ms-frame', box);
    const show = (allowRemote) => {
      let html = m.body.contentType === 'html' ? m.body.content : `<pre style="white-space:pre-wrap;font:14px/1.5 sans-serif">${esc(m.body.content)}</pre>`;
      html = DOMPurify.sanitize(html, { WHOLE_DOCUMENT: true, FORBID_TAGS: ['form', 'input', 'button', 'script'], ADD_ATTR: ['target'] });
      const remote = /<img[^>]+src=["']?https?:/i.test(html);
      if (!allowRemote) html = html.replace(/(<img[^>]+)src=(["']?)https?:[^"'\s>]*\2/gi, '$1src="" data-blocked="1"');
      $('.ms-imgnote', box).hidden = allowRemote || !remote;
      const csp = allowRemote ? "default-src 'none'; img-src * data: cid:; style-src 'unsafe-inline' *; font-src *" : "default-src 'none'; img-src data:; style-src 'unsafe-inline'";
      frame.srcdoc = `<meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank"><style>body{font:14px/1.55 -apple-system,"Segoe UI",sans-serif;color:#1c2620;margin:12px;word-wrap:break-word}img{max-width:100%;height:auto}</style>${html}`;
    };
    show(false);
    $('[data-imgs]', box).onclick = () => show(true);
    $('[data-back]', box).onclick = () => { M.open = null; $('.ms-mail', v)?.classList.remove('has-open'); box.innerHTML = ''; };
    const text = () => (m.body.contentType === 'html' ? new DOMParser().parseFromString(m.body.content, 'text/html').body.textContent : m.body.content).replace(/\n{3,}/g, '\n\n').trim();
    const ctx = () => `Email from ${person(m.from)} on ${new Date(m.receivedDateTime).toLocaleString()}\nSubject: ${m.subject}\n\n${text().slice(0, 20000)}`;
    $('[data-reply]', box).onclick = () => compose({ replyTo: m });
    $('[data-draft]', box).onclick = () => compose({ replyTo: m, ai: ctx() });
    $('[data-ask]', box).onclick = () => A.askAbout('email', { title: m.subject, body: ctx() });
    $('[data-task]', box).onclick = () => A.newTask({ title: `Reply: ${m.subject || 'email'}`.slice(0, 120), notes: `From ${person(m.from)} — ${new Date(m.receivedDateTime).toLocaleDateString()}\n${m.webLink || ''}`, source: { type: 'email', id: m.id } });
    $('[data-note]', box).onclick = async () => { const n = await A.newNote({ title: m.subject || 'Email', body: `**From:** ${person(m.from)}  \n**Date:** ${new Date(m.receivedDateTime).toLocaleString()}  \n${m.webLink ? `[Open in Outlook](${m.webLink})\n` : ''}\n${text()}`, tags: ['email'], source: { type: 'email', id: m.id } }, { open: false }); toast('Saved as a note', '', { label: 'Open', onClick: () => A.navigate('#/note/' + n.id) }); };
    for (const b of $$('[data-att]', box)) b.onclick = async () => {
      try {
        toast('Saving attachment…');
        const a = await graph(`/me/messages/${encodeURIComponent(m.id)}/attachments/${encodeURIComponent(b.dataset.att)}`);
        if (!a.contentBytes) throw new Error('This attachment type (e.g. an attached email or link) cannot be saved here.');
        const bytes = Uint8Array.from(atob(a.contentBytes), c => c.charCodeAt(0));
        const file = new File([bytes], a.name, { type: a.contentType || 'application/octet-stream' });
        const rec = await processFile(file, {});
        await save('files', { ...rec, id: rec.id || uid(), name: a.name, size: file.size, data: file, projectId: null, chatId: null, tags: ['email'], createdAt: Date.now() });
        toast(`${a.name} saved to Files`, '', { label: 'Files', onClick: () => A.navigate('#/files') });
      } catch (e) { toast(e.message, 'err'); }
    };
  } catch (e) { box.innerHTML = errBox(e); }
}

/** Compose / reply. Sending always shows exactly what will be sent and asks for approval. */
function compose({ replyTo, ai }) {
  const isReply = !!replyTo;
  const m = modal({
    title: isReply ? `Reply: ${replyTo.subject || ''}` : 'New email', wide: true,
    body: `${isReply ? `<div class="muted" style="margin-bottom:8px">To ${esc(person(replyTo.from))} · the original message is quoted below your text by Outlook</div>` : `<div class="field-row"><div class="field"><label>To</label><input type="text" name="to" placeholder="name@example.com, …"></div><div class="field"><label>Cc</label><input type="text" name="cc"></div></div>
        <div class="field"><label>Subject</label><input type="text" name="subject"></div>`}
      <div class="field"><label>Message</label><textarea name="body" style="min-height:220px" placeholder="${ai ? 'Drafting with the assistant…' : 'Write your message'}"></textarea></div>
      <div class="help">${ai ? 'Draft written by your local model. Read it and edit before sending.' : ''}</div>`,
    actions: [{ label: 'Cancel' }, { label: 'Send…', primary: true, onClick: async (el) => {
      const g = (n) => $(`[name=${n}]`, el)?.value.trim() || '';
      const body = g('body');
      if (!body) { toast('Write a message first'); return false; }
      if (!isReply && !g('to')) { toast('Add a recipient'); return false; }
      const to = isReply ? person(replyTo.from) : g('to');
      const ok = await confirmModal('Send this email?', `<div class="approve-card"><b>To:</b> ${esc(to)}${!isReply && g('cc') ? `<br><b>Cc:</b> ${esc(g('cc'))}` : ''}<br><b>Subject:</b> ${esc(isReply ? 'RE: ' + (replyTo.subject || '') : g('subject'))}<pre class="pv-text" style="margin-top:8px;max-height:260px">${esc(body)}</pre></div>`, 'Send now');
      if (!ok) return false;
      try {
        if (isReply) await graph(`/me/messages/${encodeURIComponent(replyTo.id)}/reply`, { method: 'POST', body: JSON.stringify({ comment: body }) });
        else {
          const rcpt = (s) => s.split(/[,;]/).map(x => x.trim()).filter(Boolean).map(address => ({ emailAddress: { address } }));
          await graph('/me/sendMail', { method: 'POST', body: JSON.stringify({ message: { subject: g('subject'), body: { contentType: 'Text', content: body }, toRecipients: rcpt(g('to')), ccRecipients: rcpt(g('cc')) } }) });
        }
        A.logActivity?.({ kind: 'email', to, subject: isReply ? replyTo.subject : g('subject') });
        toast('Email sent');
      } catch (e) { toast('Not sent: ' + e.message, 'err'); return false; }
    } }],
  });
  if (ai) {
    const ta = $('[name=body]', m.el);
    A.api.chatOnce({ model: A.currentModel(), keep_alive: A.keepAlive(), think: A.caps(A.currentModel()).thinking ? false : undefined, options: { temperature: 0.4, num_ctx: 16384 },
      messages: [{ role: 'system', content: `Write a reply email for ${A.settings.userName || 'the user'}. Clear, warm, concise. Plain text only, no subject line, no placeholders like [Name] unless information is missing. Sign off with ${A.settings.userName || 'the user\'s name'}.` }, { role: 'user', content: ai }] })
      .then(r => { if (ta.isConnected && !ta.value) ta.value = (r.message?.content || '').replace(/^\s*<think>[\s\S]*?<\/think>\s*/, '').trim(); })
      .catch(e => { if (ta.isConnected) ta.placeholder = 'Could not draft: ' + e.message; });
  }
}

/* ================================================================ CALENDAR */
async function loadCalendars() {
  if (M.cals.length) return;
  M.cals = (await graph('/me/calendars?$top=100&$select=id,name,color,hexColor,isDefaultCalendar,canEdit,owner')).value || [];
  if (!M.calOn) M.calOn = M.cals.map(c => c.id);
}
const range = () => {
  const base = dayStart(M.day || new Date());
  if (M.view === 'day') return [base, addDays(base, 1)];
  if (M.view === 'week') { const s = addDays(base, -((base.getDay() + 6) % 7)); return [s, addDays(s, 7)]; }
  const s = new Date(base.getFullYear(), base.getMonth(), 1); return [s, new Date(base.getFullYear(), base.getMonth() + 1, 1)];
};
const CAL_COLORS = { lightBlue: '#5b9bd5', lightGreen: '#70ad47', lightOrange: '#ed7d31', lightGray: '#a5a5a5', lightYellow: '#d4b200', lightTeal: '#3b8e8e', lightPink: '#d16ba5', lightBrown: '#a07040', lightRed: '#c0504d', maxColor: '#7a7a7a', auto: '#3b6a9c' };
const calColor = (c) => c?.hexColor || CAL_COLORS[c?.color] || '#3b6a9c';
export async function loadEvents(from, to, ids = M.calOn || []) {
  const lists = await Promise.all(ids.map(id => graph(`/me/calendars/${encodeURIComponent(id)}/calendarView?startDateTime=${from.toISOString()}&endDateTime=${to.toISOString()}&$top=250&$orderby=start/dateTime&$select=id,subject,start,end,location,organizer,isAllDay,isOnlineMeeting,onlineMeeting,onlineMeetingProvider,webLink,showAs,attendees,bodyPreview,isCancelled,responseStatus`, { headers: TZH() })
    .then(r => (r.value || []).map(e => ({ ...e, calendarId: id }))).catch(e => [{ error: e.message, calendarId: id }])));
  return lists.flat();
}
function renderCalendar(v) {
  const [from, to] = range();
  const key = `${M.view}|${from.toISOString()}|${(M.calOn || []).join(',')}`;
  const title = M.view === 'day' ? dayLabel(from) : M.view === 'week' ? `${from.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${addDays(to, -1).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}` : from.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  shell(v, `<div class="ms-cal"><aside class="ms-cals"><div class="sb-label" style="padding-left:2px">Calendars</div>
      ${M.cals.map(c => `<label class="check ms-calrow"><input type="checkbox" data-cal="${esc(c.id)}" ${M.calOn?.includes(c.id) ? 'checked' : ''} style="accent-color:${esc(calColor(c))}"><span class="cdot" style="background:${esc(calColor(c))}"></span>${esc(c.name)}${c.owner?.address && !c.isDefaultCalendar && !c.canEdit ? `<span class="muted" title="Shared by ${esc(c.owner.name || c.owner.address)}"> (shared)</span>` : ''}</label>`).join('') || '<div class="muted" style="font-size:13px">…</div>'}
      <button class="btn sm primary" data-newev style="margin-top:10px">${icon('plus', 13)}New event</button></aside>
    <section><div class="ms-calbar"><button class="btn sm" data-today>Today</button><button class="icon-btn" data-prev title="Previous">${icon('right', 16)}</button><button class="icon-btn" data-next title="Next">${icon('right', 16)}</button>
      <h3>${esc(title)}</h3><div class="seg">${['day', 'week', 'month'].map(x => `<button data-view="${x}" class="${M.view === x ? 'on' : ''}">${x[0].toUpperCase() + x.slice(1)}</button>`).join('')}</div></div>
      <div data-agenda>${M.loaded.cal === key ? '' : loading}</div></section></div>`);
  for (const c of $$('[data-cal]', v)) c.onchange = () => { M.calOn = $$('[data-cal]', v).filter(x => x.checked).map(x => x.dataset.cal); localStorage.setItem('fs.ms.cals', JSON.stringify(M.calOn)); A.render(); };
  const step = (n) => { const b = M.day || new Date(); M.day = M.view === 'day' ? addDays(b, n) : M.view === 'week' ? addDays(b, 7 * n) : new Date(b.getFullYear(), b.getMonth() + n, 1); A.render(); };
  $('[data-prev]', v).onclick = () => step(-1); $('[data-next]', v).onclick = () => step(1);
  $('[data-today]', v).onclick = () => { M.day = null; A.render(); };
  for (const b of $$('[data-view]', v)) b.onclick = () => { M.view = b.dataset.view; localStorage.setItem('fs.ms.view', M.view); A.render(); };
  $('[data-newev]', v).onclick = () => newEvent();
  if (M.loaded.cal === key) return drawAgenda($('[data-agenda]', v), M.events, { from, to, emptyDays: M.view !== 'month' });
  loadCalendars().then(() => (M.calOn ||= M.cals.map(c => c.id)) && loadEvents(from, to)).then(evs => { M.events = evs; M.loaded.cal = key; if (S.view === 'microsoft' && M.tab === 'calendar') A.render(); })
    .catch(e => { const b = $('[data-agenda]', v); if (b) b.innerHTML = errBox(e); });
}
function drawAgenda(box, events, { from, to, emptyDays = true, teams = false }) {
  const errs = events.filter(e => e.error);
  const evs = events.filter(e => !e.error && !e.isCancelled).sort((a, b) => evStart(a) - evStart(b));
  const byDay = new Map();
  for (let d = dayStart(from); d < to; d = addDays(d, 1)) if (emptyDays) byDay.set(localISO(d), []);
  for (const e of evs) { const k = localISO(evStart(e)); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(e); }
  const today = localISO(new Date()), now = Date.now();
  box.innerHTML = (errs.length ? `<div class="pv-note bad">Some calendars could not be read: ${esc(errs[0].error)}</div>` : '') + [...byDay.entries()].sort().map(([d, list]) => `<div class="ag-day ${d === today ? 'today' : ''}"><div class="ag-date">${esc(dayLabel(new Date(d + 'T12:00')))}${d === today ? ' · today' : ''}</div>
    ${list.map(e => {
      const cal = M.cals.find(c => c.id === e.calendarId);
      const s = evStart(e), en = evEnd(e), live = now >= s - 10 * 6e4 && now <= en;
      const ju = joinUrl(e);
      return `<div class="ag-ev ${live ? 'live' : ''} ${en < now ? 'past' : ''}" data-ev="${esc(e.id)}" style="--cc:${esc(calColor(cal))}">
        <div class="ag-time">${e.isAllDay ? 'All day' : `${hm(s)}<br><span class="muted">${hm(en)}</span>`}</div>
        <div class="ag-main"><div class="ag-title">${esc(e.subject || '(no title)')}${isTeams(e) ? '<span class="badge teams">Teams</span>' : ''}${e.showAs === 'tentative' ? '<span class="badge">tentative</span>' : ''}</div>
          <div class="muted ag-sub">${[e.location?.displayName && !/teams\.microsoft|^Microsoft Teams Meeting$/i.test(e.location.displayName) ? e.location.displayName : '', e.organizer ? 'by ' + (e.organizer.emailAddress?.name || '') : '', e.attendees?.length ? `${e.attendees.length} attendee${e.attendees.length === 1 ? '' : 's'}` : '', teams || M.cals.length < 2 ? '' : cal?.name].filter(Boolean).map(esc).join(' · ')}</div></div>
        ${ju && en > now ? `<a class="btn sm ${live ? 'primary' : ''}" href="${esc(ju)}" target="_blank" rel="noopener" data-join>${icon('headphones', 13)}Join</a>` : ''}</div>`;
    }).join('') || '<div class="muted ag-none">No events</div>'}</div>`).join('') || `<div class="empty">${teams ? 'No Teams meetings in this period.' : 'No events.'}</div>`;
  for (const r of $$('[data-ev]', box)) r.onclick = (e) => { if (e.target.closest('[data-join]')) return; eventDetail(events.find(x => x.id === r.dataset.ev)); };
}
function eventDetail(e) {
  const s = evStart(e), en = evEnd(e), ju = joinUrl(e);
  const cal = M.cals.find(c => c.id === e.calendarId);
  modal({
    title: e.subject || '(no title)', wide: true,
    body: `<div class="ev-detail"><div>${icon('clock', 14)} ${e.isAllDay ? 'All day, ' + dayLabel(s) : `${dayLabel(s)}, ${hm(s)} – ${hm(en)}`}</div>
      ${e.location?.displayName ? `<div>${icon('globe', 14)} ${esc(e.location.displayName)}</div>` : ''}
      ${cal ? `<div><span class="cdot" style="background:${esc(calColor(cal))}"></span> ${esc(cal.name)}</div>` : ''}
      ${e.organizer ? `<div>${icon('user', 14)} Organizer: ${esc(person(e.organizer))}</div>` : ''}
      ${e.attendees?.length ? `<div class="ev-att">${e.attendees.map(a => `<span class="chip" title="${esc(a.status?.response || '')}">${esc(a.emailAddress?.name || a.emailAddress?.address)}${a.status?.response === 'accepted' ? ' ✓' : a.status?.response === 'declined' ? ' ✗' : ''}</span>`).join('')}</div>` : ''}
      ${e.bodyPreview ? `<div class="pv-text" style="max-height:200px">${esc(e.bodyPreview)}</div>` : ''}</div>`,
    actions: [
      { label: 'Prepare meeting notes', left: true, onClick: () => meetingNote(e) },
      ...(e.webLink ? [{ label: 'Open in Outlook', onClick: () => { window.open(e.webLink, '_blank', 'noopener'); } }] : []),
      ...(ju ? [{ label: 'Join Teams meeting', primary: true, onClick: () => { window.open(ju, '_blank', 'noopener'); } }] : [{ label: 'Close', primary: true }]),
    ],
  });
}
async function meetingNote(e) {
  const s = evStart(e);
  const att = (e.attendees || []).map(a => a.emailAddress?.name || a.emailAddress?.address).filter(Boolean).join(', ');
  const n = await A.newNote({ title: `${e.subject || 'Meeting'} — ${s.toLocaleDateString()}`, tags: ['meeting'], source: { type: 'event', id: e.id },
    body: `# ${e.subject || 'Meeting'}\n\n**Date:** ${dayLabel(s)}, ${hm(s)} – ${hm(evEnd(e))}  \n**Attendees:** ${att}  \n${joinUrl(e) ? `**Teams:** [Join](${joinUrl(e)})  \n` : ''}${e.webLink ? `[Open in Outlook](${e.webLink})\n` : ''}\n## Agenda\n- \n\n## Notes\n\n## Decisions\n- \n\n## Action items\n- [ ] \n` });
  return n;
}
function newEvent() {
  const editable = M.cals.filter(c => c.canEdit !== false);
  const d = new Date(Math.ceil(Date.now() / 18e5) * 18e5);
  const v = (x) => new Date(x.getTime() - x.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
  modal({
    title: 'New event', wide: true,
    body: `<div class="field"><label>Title</label><input type="text" name="subject"></div>
      <div class="field-row"><div class="field"><label>Starts</label><input type="datetime-local" name="start" value="${v(d)}"></div><div class="field"><label>Ends</label><input type="datetime-local" name="end" value="${v(new Date(d.getTime() + 36e5))}"></div></div>
      <div class="field-row"><div class="field"><label>Calendar</label><select name="cal">${editable.map(c => `<option value="${esc(c.id)}" ${c.isDefaultCalendar ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div><div class="field"><label>Location</label><input type="text" name="location"></div></div>
      <div class="field"><label>Invite (emails, comma-separated)</label><input type="text" name="attendees" placeholder="optional — invitations are sent by Outlook"></div>
      <label class="check"><input type="checkbox" name="teams">Make it a Teams meeting (work or school accounts)</label>
      <div class="field"><label>Notes</label><textarea name="body"></textarea></div>`,
    actions: [{ label: 'Cancel' }, { label: 'Create…', primary: true, onClick: async (el) => {
      const g = (n) => $(`[name=${n}]`, el);
      const subject = g('subject').value.trim();
      if (!subject) { toast('Give the event a title'); return false; }
      if (g('end').value <= g('start').value) { toast('The end must be after the start'); return false; }
      const att = g('attendees').value.split(/[,;]/).map(x => x.trim()).filter(Boolean);
      const cal = M.cals.find(c => c.id === g('cal').value);
      const ok = await confirmModal('Create this event?', `<div class="approve-card"><b>${esc(subject)}</b><br>${esc(new Date(g('start').value).toLocaleString())} → ${esc(new Date(g('end').value).toLocaleTimeString())}<br>Calendar: ${esc(cal?.name || '')}${g('location').value ? `<br>Location: ${esc(g('location').value)}` : ''}${g('teams').checked ? '<br>Teams meeting' : ''}${att.length ? `<br><b>Invitations will be emailed to:</b> ${esc(att.join(', '))}` : ''}</div>`, 'Create');
      if (!ok) return false;
      try {
        await graph(`/me/calendars/${encodeURIComponent(g('cal').value)}/events`, { method: 'POST', body: JSON.stringify({
          subject, start: { dateTime: g('start').value, timeZone: tz() }, end: { dateTime: g('end').value, timeZone: tz() },
          location: g('location').value ? { displayName: g('location').value } : undefined, body: g('body').value ? { contentType: 'Text', content: g('body').value } : undefined,
          attendees: att.map(address => ({ emailAddress: { address }, type: 'required' })),
          ...(g('teams').checked ? { isOnlineMeeting: true, onlineMeetingProvider: 'teamsForBusiness' } : {}),
        }) });
        toast('Event created'); M.loaded = {}; A.render();
      } catch (e) { toast('Not created: ' + e.message, 'err'); return false; }
    } }],
  });
}

/* ================================================================ TEAMS MEETINGS */
function renderTeams(v) {
  const from = addDays(dayStart(new Date()), -7), to = addDays(dayStart(new Date()), 15);
  const key = `teams|${localISO(from)}|${(M.calOn || []).join(',')}`;
  shell(v, `<p class="muted" style="margin:0 0 10px">Teams meetings from all selected calendars: the last 7 days and the next 2 weeks. The Join button turns green 10 minutes before a meeting starts.</p><div data-agenda>${M.loaded.teams === key ? '' : loading}</div>`);
  const draw = () => {
    const evs = M.teamsEvents.filter(e => e.error || isTeams(e));
    const now = Date.now();
    const next = evs.filter(e => !e.error && evEnd(e) > now).sort((a, b) => evStart(a) - evStart(b))[0];
    const box = $('[data-agenda]', v);
    if (!box) return;
    box.innerHTML = `${next ? `<div class="side-card ms-next"><div><div class="muted" style="font-size:12px">NEXT TEAMS MEETING</div><b>${esc(next.subject)}</b><div class="muted">${esc(dayLabel(evStart(next)))}, ${hm(evStart(next))} · ${Math.max(0, Math.round((evStart(next) - now) / 6e4)) > 0 ? 'in ' + fmtIn(evStart(next) - now) : 'now'}</div></div>${joinUrl(next) ? `<a class="btn primary" href="${esc(joinUrl(next))}" target="_blank" rel="noopener">${icon('headphones', 15)}Join</a>` : ''}</div>` : ''}<div data-list></div>`;
    drawAgenda($('[data-list]', box), evs, { from, to, emptyDays: false, teams: true });
  };
  if (M.loaded.teams === key) return draw();
  loadCalendars().then(() => loadEvents(from, to)).then(evs => { M.teamsEvents = evs; M.loaded.teams = key; if (S.view === 'microsoft' && M.tab === 'teams') draw(); })
    .catch(e => { const b = $('[data-agenda]', v); if (b) b.innerHTML = errBox(e); });
}
const fmtIn = (ms) => { const m = Math.round(ms / 6e4); return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.round(m / 1440)} days`; };
