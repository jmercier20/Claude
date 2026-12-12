// Connectors (plugins): give models tools through Ollama tool-calling.
// Each plugin: { id, name, icon, description, fields, status(), connect(), disconnect(), tools() }
import { esc } from './files.js';

const STATE_KEY = 'fs.plugins';
const state = (() => { try { return JSON.parse(localStorage.getItem(STATE_KEY)) || {}; } catch { return {}; } })();
const save = () => { localStorage.setItem(STATE_KEY, JSON.stringify(state)); ctx.onChange?.(); };
export const getPluginsState = () => state;
export function setPluginsState(obj) { for (const k of Object.keys(state)) delete state[k]; Object.assign(state, obj); localStorage.setItem(STATE_KEY, JSON.stringify(state)); }
export const pState = (id) => (state[id] ||= { enabled: false, config: {} });
// Connectors are switched on/off per space. Built-in helpers are on by default in every space.
const DEFAULT_ON = ['utilities', 'library', 'organizer', 'memory', 'meetings', 'excel'];
export function isEnabled(id, space = ctx.space?.()) {
  const st = pState(id);
  const v = st.spaces?.[space];
  return v === undefined ? DEFAULT_ON.includes(id) : !!v;
}
export function setEnabled(id, on, space = ctx.space?.()) { (pState(id).spaces ||= {})[space] = !!on; save(); }
export function setConfig(id, cfg) { Object.assign(pState(id).config, cfg); save(); }

let ctx = {};
export function initPlugins(c) { ctx = c; }

const server = async (path, body) => {
  const r = await fetch(path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-OS-Client': '1' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({ error: r.statusText }));
  if (!r.ok || j.error) throw new Error(j.error || r.statusText);
  return j;
};
const fmt = (o) => typeof o === 'string' ? o : JSON.stringify(o, null, 1);
const stripHtml = (h) => new DOMParser().parseFromString(h || '', 'text/html').body.textContent.replace(/\n{3,}/g, '\n\n').trim();

/** Wait for an OAuth popup to report back through BroadcastChannel (robust to COOP-severed openers). */
function oauthPopup(url, match, timeout = 300000) {
  return new Promise((resolve, reject) => {
    const ch = new BroadcastChannel('fs-oauth');
    const w = window.open(url, 'fs-oauth', 'width=520,height=720');
    if (!w) { ch.close(); return reject(new Error('Popup blocked — allow popups for this page.')); }
    const t = setTimeout(() => { ch.close(); reject(new Error('Sign-in timed out')); }, timeout);
    ch.onmessage = (e) => { if (e.data?.type === 'oauth-callback' && match(e.data)) { clearTimeout(t); ch.close(); resolve(e.data); } };
  });
}
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/* ================================================================ Utilities (no setup) */
const utilities = {
  id: 'utilities', name: 'Calculator & clock', icon: 'calc', category: 'Built-in',
  description: 'Exact math and the current date/time, so the model stops guessing at arithmetic.',
  status: async () => ({ connected: true }),
  tools: () => [
    {
      name: 'calculate', description: 'Evaluate a math expression exactly. Supports + - * / ^ %, parentheses and functions like sqrt, sin, cos, log, round, min, max, PI.',
      parameters: { type: 'object', properties: { expression: { type: 'string', description: 'e.g. (1250*1.15)^2 / sqrt(16)' } }, required: ['expression'] },
      run: ({ expression }) => {
        const e = String(expression).replace(/\^/g, '**');
        const names = (e.match(/[a-zA-Z_]+/g) || []).filter(n => !Object.getOwnPropertyNames(Math).includes(n));
        if (names.length || /[^\w\s+\-*/%().,]/.test(e)) throw new Error('Unsupported characters or names: ' + names.join(', '));
        const v = Function('M', `const {${Object.getOwnPropertyNames(Math).join(',')}} = M; return (${e});`)(Math);
        return `${expression} = ${v}`;
      },
    },
    {
      name: 'current_datetime', description: 'Get the current local date, time, weekday and timezone.',
      parameters: { type: 'object', properties: {} },
      run: () => { const d = new Date(); return `${d.toString()} (ISO ${d.toISOString()}, timezone ${Intl.DateTimeFormat().resolvedOptions().timeZone})`; },
    },
  ],
};

/* ================================================================ Files library */
const library = {
  id: 'library', name: 'Files library', icon: 'files', category: 'Built-in',
  description: 'Lets the assistant search and read the files in this space (Files page), not just the ones attached to the chat.',
  status: async () => ({ connected: true }),
  tools: () => [
    {
      name: 'search_library_files', description: "Search the user's imported files by name or content. Returns matching file names with snippets.",
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
      run: ({ query }) => {
        const q = String(query).toLowerCase();
        const hits = ctx.getFiles().filter(f => f.name.toLowerCase().includes(q) || (f.text || '').toLowerCase().includes(q)).slice(0, 15);
        if (!hits.length) return 'No files matched.';
        return hits.map(f => { const i = (f.text || '').toLowerCase().indexOf(q); return `- ${f.name} (${f.kind}, id ${f.id})${i >= 0 ? `: …${f.text.slice(Math.max(0, i - 80), i + 160).replace(/\s+/g, ' ')}…` : ''}`; }).join('\n');
      },
    },
    {
      name: 'read_library_file', description: 'Read the extracted text of a file from the library by exact name or id.',
      parameters: { type: 'object', properties: { name: { type: 'string', description: 'File name or id' } }, required: ['name'] },
      run: ({ name }) => {
        const f = ctx.getFiles().find(f => f.id === name || f.name === name) || ctx.getFiles().find(f => f.name.toLowerCase().includes(String(name).toLowerCase()));
        if (!f) return 'File not found.';
        return `File: ${f.name}\n\n${(f.text || '').slice(0, 40000)}`;
      },
    },
  ],
};

/* ================================================================ Web */
const web = {
  id: 'web', name: 'Web search & fetch', icon: 'globe', category: 'Built-in',
  description: 'Search the web (DuckDuckGo, no API key) and read web pages, through the local server.',
  status: async () => ({ connected: true }),
  tools: () => [
    {
      name: 'web_search', description: 'Search the web. Returns titles, URLs and snippets. Use web_fetch to read a result.',
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
      run: async ({ query }) => {
        const r = await server('proxy/search', { query, count: 8 });
        return r.results.length ? r.results.map((x, i) => `${i + 1}. ${x.title}\n   ${x.url}\n   ${x.snippet}`).join('\n') : 'No results (the search provider may be rate-limiting; try again).';
      },
    },
    {
      name: 'web_fetch', description: 'Download a web page or URL and return its readable text.',
      parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
      run: async ({ url }) => { const r = await server('proxy/fetch', { url }); return `${r.title ? r.title + '\n' : ''}URL: ${r.url} (HTTP ${r.status})\n\n${r.text}${r.truncated ? '\n…[truncated]' : ''}`; },
    },
  ],
};

/* ================================================================ Microsoft 365 (Graph, browser PKCE) */
const M365_SCOPES = 'openid profile offline_access User.Read Mail.Read Mail.Send Calendars.ReadWrite Files.Read.All Files.ReadWrite Contacts.Read';
const M365_KEY = 'fs.m365.tokens';
const m365Tokens = () => { try { return JSON.parse(localStorage.getItem(M365_KEY)) || null; } catch { return null; } };
const m365Redirect = () => `${location.origin}/oauth-callback.html`;
async function m365TokenRequest(form) {
  const { clientId, tenant = 'common' } = pState('m365').config;
  const r = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant || 'common')}/oauth2/v2.0/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, scope: M365_SCOPES, ...form }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error_description?.split('\r\n')[0] || j.error || 'Token request failed');
  const t = { ...m365Tokens(), access: j.access_token, refresh: j.refresh_token || m365Tokens()?.refresh, exp: Date.now() + (j.expires_in - 60) * 1000 };
  localStorage.setItem(M365_KEY, JSON.stringify(t));
  return t;
}
async function m365Access() {
  const t = m365Tokens();
  if (!t?.refresh && !t?.access) throw new Error('Microsoft 365 is not connected. Connect it on the Connectors page.');
  if (t.exp > Date.now()) return t.access;
  return (await m365TokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh })).access;
}
async function graph(path, opts = {}) {
  const r = await fetch('https://graph.microsoft.com/v1.0' + path, {
    ...opts, headers: { Authorization: 'Bearer ' + await m365Access(), ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...opts.headers },
  });
  if (r.status === 202 || r.status === 204) return {};
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message || r.statusText);
  return j;
}
const person = (r) => r?.emailAddress ? `${r.emailAddress.name} <${r.emailAddress.address}>` : '';
const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

const m365 = {
  id: 'm365', name: 'Microsoft 365', icon: 'mail', category: 'Productivity',
  description: 'Outlook mail, Calendar, Contacts and OneDrive / SharePoint files via Microsoft Graph.',
  fields: [
    { key: 'clientId', label: 'Application (client) ID', placeholder: '00000000-0000-0000-0000-000000000000' },
    { key: 'tenant', label: 'Tenant', placeholder: 'common (or your tenant ID / domain)' },
  ],
  setupHelp: () => `<ol style="margin:0;padding-left:18px;font-size:13px;line-height:1.6">
    <li>Go to <a href="https://entra.microsoft.com" target="_blank" rel="noopener">entra.microsoft.com</a> → App registrations → <b>New registration</b>.</li>
    <li>Redirect URI: platform <b>Single-page application (SPA)</b>, URL <code>${esc(m365Redirect())}</code></li>
    <li>API permissions → Microsoft Graph → Delegated: <code>Mail.Read, Mail.Send, Calendars.ReadWrite, Files.Read.All, Files.ReadWrite, Contacts.Read, User.Read</code></li>
    <li>Copy the <b>Application (client) ID</b> here, then click Connect.</li></ol>`,
  async status() {
    const t = m365Tokens();
    return { connected: !!t?.refresh || (!!t?.access && t.exp > Date.now()), account: t?.account, configured: !!pState('m365').config.clientId };
  },
  async connect() {
    const { clientId, tenant } = pState('m365').config;
    if (!clientId) throw new Error('Enter the Application (client) ID first.');
    if (!crypto.subtle) throw new Error('Sign-in needs a secure page: open the app via http://localhost (not a LAN IP).');
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const st = b64url(crypto.getRandomValues(new Uint8Array(16)));
    const url = `https://login.microsoftonline.com/${encodeURIComponent(tenant || 'common')}/oauth2/v2.0/authorize?` + new URLSearchParams({
      client_id: clientId, response_type: 'code', redirect_uri: m365Redirect(), response_mode: 'query', scope: M365_SCOPES,
      state: st, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account',
    });
    const res = await oauthPopup(url, (d) => d.params?.state === st);
    if (res.params.error) throw new Error(res.params.error_description || res.params.error);
    await m365TokenRequest({ grant_type: 'authorization_code', code: res.params.code, redirect_uri: m365Redirect(), code_verifier: verifier });
    const me = await graph('/me?$select=displayName,mail,userPrincipalName');
    localStorage.setItem(M365_KEY, JSON.stringify({ ...m365Tokens(), account: `${me.displayName} (${me.mail || me.userPrincipalName})` }));
  },
  async disconnect() { localStorage.removeItem(M365_KEY); },
  tools: () => [
    {
      name: 'outlook_search_email', description: "Search the user's Outlook mailbox. Leave query empty to list the latest inbox emails.",
      parameters: { type: 'object', properties: { query: { type: 'string', description: 'Keywords, sender, subject… (optional)' }, top: { type: 'integer', description: 'Max results (default 10)' } } },
      run: async ({ query, top = 10 }) => {
        const sel = '$select=id,subject,from,receivedDateTime,bodyPreview,isRead,hasAttachments';
        const r = query ? await graph(`/me/messages?$search="${encodeURIComponent(query.replace(/"/g, ''))}"&$top=${top}&${sel}`)
          : await graph(`/me/mailFolders/inbox/messages?$top=${top}&$orderby=receivedDateTime desc&${sel}`);
        return r.value.map(m => `• [${m.id}] ${m.receivedDateTime} — ${person(m.from)}\n  ${m.subject}${m.isRead ? '' : ' (unread)'}${m.hasAttachments ? ' 📎' : ''}\n  ${m.bodyPreview?.slice(0, 200)}`).join('\n') || 'No emails found.';
      },
    },
    {
      name: 'outlook_read_email', description: 'Read the full content of an email by id (from outlook_search_email).',
      parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      run: async ({ id }) => {
        const m = await graph(`/me/messages/${encodeURIComponent(id)}?$select=subject,from,toRecipients,ccRecipients,receivedDateTime,body`);
        return `Subject: ${m.subject}\nFrom: ${person(m.from)}\nTo: ${m.toRecipients.map(person).join(', ')}\n${m.ccRecipients?.length ? `Cc: ${m.ccRecipients.map(person).join(', ')}\n` : ''}Date: ${m.receivedDateTime}\n\n${m.body.contentType === 'html' ? stripHtml(m.body.content) : m.body.content}`.slice(0, 30000);
      },
    },
    {
      name: 'outlook_send_email', write: true, description: 'Send an email from the user\'s Outlook account. The user will be asked to approve first.',
      parameters: { type: 'object', properties: { to: { type: 'string', description: 'Comma-separated addresses' }, cc: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string', description: 'Plain text body' } }, required: ['to', 'subject', 'body'] },
      confirm: (a) => `<b>To:</b> ${esc(a.to)}${a.cc ? `<br><b>Cc:</b> ${esc(a.cc)}` : ''}<br><b>Subject:</b> ${esc(a.subject)}<pre class="pv-text" style="margin-top:8px">${esc(a.body)}</pre>`,
      run: async ({ to, cc, subject, body }) => {
        const rcpt = (s) => String(s || '').split(/[,;]/).map(x => x.trim()).filter(Boolean).map(address => ({ emailAddress: { address } }));
        await graph('/me/sendMail', { method: 'POST', body: JSON.stringify({ message: { subject, body: { contentType: 'Text', content: body }, toRecipients: rcpt(to), ccRecipients: rcpt(cc) } }) });
        return `Email sent to ${to}.`;
      },
    },
    {
      name: 'calendar_list_events', description: "List events in the user's Outlook calendar between two dates (defaults: now → 7 days).",
      parameters: { type: 'object', properties: { start: { type: 'string', description: 'ISO date/time' }, end: { type: 'string', description: 'ISO date/time' } } },
      run: async ({ start, end }) => {
        const s = start ? new Date(start) : new Date(); const e = end ? new Date(end) : new Date(s.getTime() + 7 * 864e5);
        const r = await graph(`/me/calendarView?startDateTime=${s.toISOString()}&endDateTime=${e.toISOString()}&$orderby=start/dateTime&$top=50&$select=subject,start,end,location,organizer,attendees,isOnlineMeeting`, { headers: { Prefer: `outlook.timezone="${tz()}"` } });
        return r.value.map(ev => `• ${ev.start.dateTime.slice(0, 16)} → ${ev.end.dateTime.slice(11, 16)}  ${ev.subject}${ev.location?.displayName ? ` @ ${ev.location.displayName}` : ''} (organizer: ${person(ev.organizer)}${ev.attendees?.length ? `, ${ev.attendees.length} attendees` : ''})`).join('\n') || 'No events in that range.';
      },
    },
    {
      name: 'calendar_create_event', write: true, description: 'Create an event in the user\'s Outlook calendar (user approves first).',
      parameters: { type: 'object', properties: { subject: { type: 'string' }, start: { type: 'string', description: 'Local ISO date-time, e.g. 2026-12-03T14:00' }, end: { type: 'string' }, location: { type: 'string' }, attendees: { type: 'string', description: 'Comma-separated emails' }, body: { type: 'string' } }, required: ['subject', 'start', 'end'] },
      confirm: (a) => `<b>${esc(a.subject)}</b><br>${esc(a.start)} → ${esc(a.end)}${a.location ? `<br>📍 ${esc(a.location)}` : ''}${a.attendees ? `<br>Invite: ${esc(a.attendees)}` : ''}`,
      run: async (a) => {
        const ev = await graph('/me/events', { method: 'POST', body: JSON.stringify({
          subject: a.subject, start: { dateTime: a.start, timeZone: tz() }, end: { dateTime: a.end, timeZone: tz() },
          location: a.location ? { displayName: a.location } : undefined, body: a.body ? { contentType: 'Text', content: a.body } : undefined,
          attendees: String(a.attendees || '').split(/[,;]/).map(x => x.trim()).filter(Boolean).map(address => ({ emailAddress: { address }, type: 'required' })),
        }) });
        return `Event created: ${ev.subject} (${ev.webLink || ev.id})`;
      },
    },
    {
      name: 'onedrive_search_files', description: "Search the user's OneDrive / SharePoint files by name or content.",
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
      run: async ({ query }) => {
        const r = await graph(`/me/drive/root/search(q='${encodeURIComponent(query.replace(/'/g, "''"))}')?$top=15&$select=id,name,size,lastModifiedDateTime,webUrl,folder`);
        return r.value.map(f => `• [${f.id}] ${f.name}${f.folder ? '/' : ''} — ${Math.round((f.size || 0) / 1024)} KB, modified ${f.lastModifiedDateTime?.slice(0, 10)}`).join('\n') || 'No files found.';
      },
    },
    {
      name: 'onedrive_read_file', description: 'Read a OneDrive file by id (Word, Excel, PDF, PowerPoint, CSV, text, CAD… are converted to text).',
      parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      run: async ({ id }) => {
        const meta = await graph(`/me/drive/items/${encodeURIComponent(id)}?$select=name,size,@microsoft.graph.downloadUrl`);
        const blob = await (await fetch(meta['@microsoft.graph.downloadUrl'])).blob();
        const rec = await ctx.processFile(new File([blob], meta.name, { type: blob.type }));
        return `File: ${meta.name}\n\n${rec.text.slice(0, 40000)}`;
      },
    },
    {
      name: 'outlook_search_contacts', description: "Search the user's Outlook contacts by name or email.",
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
      run: async ({ query }) => {
        const r = await graph(`/me/contacts?$top=20&$select=displayName,emailAddresses,mobilePhone,businessPhones,companyName,jobTitle&$filter=startswith(displayName,'${encodeURIComponent(query.replace(/'/g, "''"))}')`);
        return r.value.map(c => `• ${c.displayName} — ${c.emailAddresses.map(e => e.address).join(', ')}${c.companyName ? ` · ${c.companyName}` : ''}${c.jobTitle ? ` · ${c.jobTitle}` : ''}${c.mobilePhone ? ` · ${c.mobilePhone}` : ''}`).join('\n') || 'No contacts found.';
      },
    },
    {
      name: 'onedrive_excel_read', description: 'Read an Excel workbook stored in OneDrive / SharePoint, directly (no download): its sheets, or the values and formulas of a sheet or range. Get the file id with onedrive_search_files.',
      parameters: { type: 'object', properties: { id: { type: 'string', description: 'OneDrive file id' }, sheet: { type: 'string', description: 'Sheet name (omit to list sheets)' }, range: { type: 'string', description: 'e.g. A1:F40 (omit for the used range)' } }, required: ['id'] },
      run: async ({ id, sheet, range }) => {
        const base = `/me/drive/items/${encodeURIComponent(id)}/workbook/worksheets`;
        if (!sheet) { const r = await graph(base + '?$select=name,position'); return 'Sheets: ' + r.value.map(w => w.name).join(', '); }
        const ws = `${base}/${encodeURIComponent(`'${sheet.replace(/'/g, "''")}'`)}`;
        const r = await graph(range ? `${ws}/range(address='${encodeURIComponent(range)}')?$select=address,values,formulas` : `${ws}/usedRange?$select=address,values,formulas`);
        const out = [`Sheet ${sheet}, range ${r.address}`];
        (r.values || []).slice(0, 300).forEach((row, i) => out.push(row.map((v, j) => { const f = r.formulas?.[i]?.[j]; return typeof f === 'string' && f.startsWith('=') ? `${v} [${f}]` : v; }).join(' | ')));
        return out.join('\n').slice(0, 40000);
      },
    },
    {
      name: 'onedrive_excel_write', write: true, verb: 'change an Excel file in OneDrive', description: 'Write values or formulas into a range of an Excel workbook in OneDrive / SharePoint (changes the file in place; the user approves first, and OneDrive keeps the previous version in its version history). Values is a 2-D array matching the range size; strings starting with "=" are formulas.',
      parameters: { type: 'object', properties: { id: { type: 'string' }, sheet: { type: 'string' }, range: { type: 'string', description: 'Top-left-to-bottom-right, e.g. E1:E25' }, values: { type: 'array', items: { type: 'array' } } }, required: ['id', 'sheet', 'range', 'values'] },
      confirm: (a) => `<div class="approve-card">OneDrive file <b>${esc(a.id)}</b>, sheet <b>${esc(a.sheet)}</b>, range <b>${esc(a.range)}</b><pre class="pv-text" style="margin-top:6px;max-height:200px">${esc((a.values || []).slice(0, 15).map(r => r.join(' | ')).join('\n'))}</pre><div class="muted" style="font-size:12px">OneDrive keeps the previous version in its version history.</div></div>`,
      run: async ({ id, sheet, range, values }) => {
        const ws = `/me/drive/items/${encodeURIComponent(id)}/workbook/worksheets/${encodeURIComponent(`'${sheet.replace(/'/g, "''")}'`)}`;
        const formulas = (values || []).map(row => row.map(v => (v === null || v === undefined) ? '' : v));
        const r = await graph(`${ws}/range(address='${encodeURIComponent(range)}')`, { method: 'PATCH', body: JSON.stringify({ formulas }) });
        return `Updated ${r.address || range} in “${sheet}”. Excel recalculated the workbook.`;
      },
    },
    {
      name: 'onedrive_excel_add_sheet', write: true, verb: 'add a sheet to an Excel file in OneDrive', description: 'Add a new worksheet to an Excel workbook in OneDrive / SharePoint.',
      parameters: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' } }, required: ['id', 'name'] },
      confirm: (a) => `<div class="approve-card">Add sheet <b>${esc(a.name)}</b> to OneDrive file <b>${esc(a.id)}</b></div>`,
      run: async ({ id, name }) => { const r = await graph(`/me/drive/items/${encodeURIComponent(id)}/workbook/worksheets/add`, { method: 'POST', body: JSON.stringify({ name }) }); return `Added sheet “${r.name || name}”.`; },
    },
  ],
};

/* ================================================================ QuickBooks Online (server-side OAuth) */
const qbApi = (path, params) => server('integrations/quickbooks/api', { path, params });
const quickbooks = {
  id: 'quickbooks', name: 'QuickBooks Online', icon: 'dollar', category: 'Finance',
  description: 'Read customers, invoices, bills, payments, items, accounts and financial reports (P&L, balance sheet, cash flow, aging). Read-only.',
  fields: [
    { key: 'clientId', label: 'Client ID' },
    { key: 'clientSecret', label: 'Client Secret', type: 'password', placeholder: '•••••• (stored only on this computer)' },
    { key: 'environment', label: 'Environment', type: 'select', options: [['sandbox', 'Sandbox (test company)'], ['production', 'Production']] },
  ],
  setupHelp: () => `<ol style="margin:0;padding-left:18px;font-size:13px;line-height:1.6">
    <li>Sign in at <a href="https://developer.intuit.com" target="_blank" rel="noopener">developer.intuit.com</a> → Dashboard → <b>Create an app</b> (QuickBooks Online and Payments, scope <b>Accounting</b>).</li>
    <li>Keys &amp; credentials → Redirect URIs → add <code>${esc(location.origin)}/integrations/quickbooks/callback</code></li>
    <li>Copy the <b>Client ID</b> and <b>Client Secret</b> here, Save, then Connect.</li>
    <li>Production keys require Intuit's app assessment and an https redirect; development keys work with the sandbox company right away.</li></ol>`,
  async load() { const s = await server('integrations/quickbooks/status'); pState('quickbooks').config = { ...pState('quickbooks').config, clientId: s.clientId, environment: s.environment }; return s; },
  async saveConfig(cfg) { await server('integrations/quickbooks/config', cfg); delete cfg.clientSecret; },
  async status() { const s = await server('integrations/quickbooks/status'); return { connected: s.connected, configured: s.configured, account: s.company ? `${s.company} (${s.environment})` : s.environment }; },
  async connect() {
    const s = await server('integrations/quickbooks/status');
    if (!s.configured) throw new Error('Save your Client ID and Secret first.');
    const r = await oauthPopup('integrations/quickbooks/connect', (d) => d.provider === 'quickbooks');
    if (!r.ok) throw new Error(r.error || 'Connection failed');
  },
  async disconnect() { await server('integrations/quickbooks/disconnect', {}); },
  tools: () => [
    {
      name: 'quickbooks_query', description: 'Run a QuickBooks Online query (SQL-like). Entities: Customer, Vendor, Invoice, Bill, Payment, BillPayment, Estimate, SalesReceipt, Purchase, Item, Account, Employee, JournalEntry, CreditMemo. Example: SELECT * FROM Invoice WHERE Balance > \'0\' ORDERBY DueDate MAXRESULTS 20',
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
      run: async ({ query }) => {
        const r = await qbApi('query', { query });
        const qr = r.QueryResponse || {};
        const key = Object.keys(qr).find(k => Array.isArray(qr[k]));
        if (!key) return `No results. ${fmt(qr)}`;
        return `${qr[key].length} ${key} record(s):\n` + JSON.stringify(qr[key], (k, v) => (['MetaData', 'SyncToken', 'domain', 'sparse'].includes(k) ? undefined : v)).slice(0, 40000);
      },
    },
    {
      name: 'quickbooks_report', description: 'Get a QuickBooks financial report. Names: ProfitAndLoss, BalanceSheet, CashFlow, AgedReceivables, AgedPayables, CustomerSales, VendorExpenses, GeneralLedger, TrialBalance, SalesByProduct.',
      parameters: { type: 'object', properties: { report: { type: 'string' }, start_date: { type: 'string', description: 'YYYY-MM-DD' }, end_date: { type: 'string', description: 'YYYY-MM-DD' }, date_macro: { type: 'string', description: 'e.g. This Fiscal Year, Last Month, This Quarter' } }, required: ['report'] },
      run: async ({ report, start_date, end_date, date_macro }) => {
        const params = {}; if (start_date) params.start_date = start_date; if (end_date) params.end_date = end_date; if (date_macro && !start_date) params.date_macro = date_macro;
        const r = await qbApi('reports/' + report.replace(/\W/g, ''), params);
        const lines = [];
        const walk = (rows, depth) => (rows?.Row || []).forEach(row => {
          const pad = '  '.repeat(depth);
          if (row.Header) lines.push(pad + row.Header.ColData.map(c => c.value).filter(Boolean).join(' | '));
          if (row.ColData) lines.push(pad + row.ColData.map(c => c.value).join(' | '));
          if (row.Rows) walk(row.Rows, depth + 1);
          if (row.Summary) lines.push(pad + row.Summary.ColData.map(c => c.value).join(' | '));
        });
        walk(r.Rows, 0);
        const h = r.Header || {};
        return `${h.ReportName} (${h.StartPeriod || ''} → ${h.EndPeriod || ''}, ${h.Currency || ''})\nColumns: ${(r.Columns?.Column || []).map(c => c.ColTitle || c.ColType).join(' | ')}\n${lines.join('\n')}`.slice(0, 40000);
      },
    },
  ],
};

/* ================================================================ Custom webhooks / HTTP tools */
const webhooks = {
  id: 'webhooks', name: 'Custom webhooks & APIs', icon: 'link', category: 'Developer',
  description: 'Turn any HTTP endpoint into a tool: Zapier, Make, n8n, Power Automate, your own API… The model fills the parameters, the server makes the call.',
  custom: true,
  status: async () => ({ connected: (pState('webhooks').config.tools || []).length > 0, account: `${(pState('webhooks').config.tools || []).length} tool(s)` }),
  tools: () => (pState('webhooks').config.tools || []).filter(t => t.name && t.url).map(t => {
    let params; try { params = JSON.parse(t.params || '{}'); } catch { params = {}; }
    let headers; try { headers = JSON.parse(t.headers || '{}'); } catch { headers = {}; }
    const props = params.properties ? params : { type: 'object', properties: params };
    return {
      name: t.name.replace(/[^\w]/g, '_'), description: t.description || t.name, parameters: props, write: !!t.confirm,
      confirm: t.confirm ? (a) => `<b>${esc(t.method)} ${esc(t.url)}</b><pre class="pv-text" style="margin-top:8px">${esc(JSON.stringify(a, null, 2))}</pre>` : undefined,
      run: async (args) => {
        const method = (t.method || 'POST').toUpperCase();
        let url = t.url.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(args[k] ?? ''));
        if (method === 'GET') { const u = new URL(url); for (const [k, v] of Object.entries(args)) if (!t.url.includes(`{${k}}`)) u.searchParams.set(k, typeof v === 'object' ? JSON.stringify(v) : v); url = u.toString(); }
        const r = await server('proxy/http', { method, url, headers, body: method === 'GET' ? undefined : args });
        return `HTTP ${r.status}\n${r.body}`;
      },
    };
  }),
};


/* ================================================================ Tasks & notes (built-in, uses the app's own data) */
const organizer = {
  id: 'organizer', name: 'Tasks & notes', icon: 'task', category: 'Built-in',
  description: 'Lets the assistant list and search your tasks and notes, and propose new ones. Nothing is created until you approve it.',
  status: async () => ({ connected: true }),
  tools: () => [
    {
      name: 'list_tasks', description: "List the user's tasks in the current space. status: open (default), done or all. Optional due_before (YYYY-MM-DD) and query.",
      parameters: { type: 'object', properties: { status: { type: 'string', enum: ['open', 'done', 'all'] }, due_before: { type: 'string' }, query: { type: 'string' } } },
      run: (a) => ctx.org.listTasks(a),
    },
    {
      name: 'create_task', write: true, verb: 'add a task', description: 'Add a task to the user\'s to-do list (the user approves first). Use for action items, reminders and follow-ups.',
      parameters: { type: 'object', properties: { title: { type: 'string' }, due: { type: 'string', description: 'YYYY-MM-DD, optional' }, priority: { type: 'string', enum: ['high', 'medium', 'low', 'none'] }, notes: { type: 'string' } }, required: ['title'] },
      confirm: (a) => `<div class="approve-card"><b>${esc(a.title)}</b>${a.due ? `<br>Due: ${esc(a.due)}` : ''}${a.priority && a.priority !== 'none' ? `<br>Priority: ${esc(a.priority)}` : ''}${a.notes ? `<br><span class="muted">${esc(a.notes)}</span>` : ''}</div>`,
      run: (a, o) => ctx.org.createTask(a, o),
    },
    {
      name: 'search_notes', description: "Search the user's notes in the current space by words. Returns titles, ids and snippets.",
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
      run: (a) => ctx.org.searchNotes(a),
    },
    {
      name: 'read_note', description: 'Read a note by id or exact title.',
      parameters: { type: 'object', properties: { id: { type: 'string', description: 'Note id or title' } }, required: ['id'] },
      run: (a) => ctx.org.readNote(a),
    },
    {
      name: 'create_note', write: true, verb: 'save a note', description: 'Save a Markdown note for the user (the user approves first).',
      parameters: { type: 'object', properties: { title: { type: 'string' }, body: { type: 'string', description: 'Markdown' } }, required: ['title', 'body'] },
      confirm: (a) => `<div class="approve-card"><b>${esc(a.title)}</b><pre class="pv-text" style="margin-top:6px;max-height:220px">${esc(a.body)}</pre></div>`,
      run: (a, o) => ctx.org.createNote(a, o),
    },
  ],
};


/* ================================================================ Meetings (read.ai) */
const meetingsPlugin = {
  id: 'meetings', name: 'Meetings & read.ai', icon: 'meeting', category: 'Meetings',
  description: 'read.ai sends each meeting report (summary, action items, transcript) here automatically. The assistant can search and read your meetings: “what did we decide with Acme last week?”.',
  setup: () => ctx.readaiSetup(),
  status: async () => { try { const c = await (await fetch('integrations/readai/config')).json(); return { connected: c.received > 0, configured: true, account: c.received ? `${c.received} meeting${c.received === 1 ? '' : 's'} received` : '' }; } catch { return { connected: false }; } },
  tools: () => [
    { name: 'search_meetings', description: 'Search the user\'s meetings (read.ai and imported) by words, people or topics. Returns ids, dates and short summaries.',
      parameters: { type: 'object', properties: { query: { type: 'string', description: 'Words, a person, a company… (empty = latest)' }, days: { type: 'integer', description: 'Only the last N days (optional)' } } },
      run: (a) => ctx.meet.search(a) },
    { name: 'read_meeting', description: 'Read one meeting in full: summary, action items, questions, notes and transcript.',
      parameters: { type: 'object', properties: { id: { type: 'string', description: 'Meeting id or title' } }, required: ['id'] },
      run: (a) => ctx.meet.read(a) },
  ],
};

/* ================================================================ Memory */
const memoryPlugin = {
  id: 'memory', name: 'Memory', icon: 'brain', category: 'Built-in',
  description: 'Lets the assistant suggest things to remember about you (preferences, people, recurring details). Nothing is saved until you approve. Manage everything on the Memory page.',
  status: async () => ({ connected: true }),
  tools: () => [
    { name: 'remember', write: true, verb: 'remember something', description: 'Save a short, durable fact about the user or their work to long-term memory (only things useful in future chats). The user approves first.',
      parameters: { type: 'object', properties: { fact: { type: 'string', description: 'One short sentence, e.g. "Prefers answers in bullet points"' } }, required: ['fact'] },
      confirm: (a) => `<div class="approve-card">${esc(a.fact)}</div>`,
      run: (a, o) => ctx.remember(a.fact, o?.chat) },
  ],
};

/* ================================================================ Telegram */
const telegramPlugin = {
  id: 'telegram', name: 'Telegram', icon: 'plane', category: 'Messaging',
  description: 'Chat with your assistant from the Telegram app on your phone, by text or voice note. Works without opening any port. Conversations show up here as chats.',
  setup: () => ctx.telegramSetup(),
  noSwitch: true,
  status: async () => { try { const c = await (await fetch('integrations/telegram/config')).json(); return { connected: c.enabled && c.hasToken && !c.error, configured: c.hasToken, account: c.bot ? `@${c.bot}${c.paired ? ` · ${c.paired} paired` : ''}${c.enabled ? '' : ' · off'}` : '' }; } catch { return { connected: false }; } },
  tools: () => [],
};

/* ================================================================ Security check-up */
const securityPlugin = {
  id: 'security', name: 'Security check-up', icon: 'shield', category: 'Built-in',
  description: 'Lets the assistant read or run the read-only security check-up of this PC, Ollama Studio and Fee Studio, and explain the results. Used by the Security advisor assistant.',
  setup: () => ctx.securitySettings?.(),
  status: async () => { try { const d = await (await fetch('integrations/security/report')).json(); const c = d.report?.counts; return { connected: !!c, configured: true, account: c ? `${c.risk} risk · ${c.warn} to check` : '' }; } catch { return { connected: false }; } },
  tools: () => [
    { name: 'security_report', description: 'Read the latest security check-up report (this PC, Ollama Studio, Fee Studio): every finding with its level and how to fix it.',
      parameters: { type: 'object', properties: {} }, run: () => ctx.security.report() },
    { name: 'run_security_scan', description: 'Run a fresh read-only security check-up now (takes about a minute) and return the report.',
      parameters: { type: 'object', properties: {} }, run: () => ctx.security.run() },
  ],
};

/* ================================================================ Excel spreadsheets (local files) */
const excelPlugin = {
  id: 'excel', name: 'Excel spreadsheets', icon: 'table', category: 'Built-in',
  description: 'Create new Excel files and edit existing ones from the chat (budgets, trackers, lists, reports). Formulas stay live in Excel. Edits are saved as a new copy; the original is never changed.',
  status: async () => { try { const s = await (await fetch('integrations/excel/status')).json(); return s.available ? { connected: true, account: 'Ready' } : { connected: false, configured: false, account: '' }; } catch { return { connected: false }; } },
  tools: () => ctx.sheetDefs || [],
};

export const PLUGINS = [utilities, library, organizer, memoryPlugin, meetingsPlugin, excelPlugin, securityPlugin, web, m365, quickbooks, telegramPlugin, webhooks];
export const getPlugin = (id) => PLUGINS.find(p => p.id === id);

/** Tools from enabled plugins (or only the given plugin ids, e.g. an assistant's own list), tagged with their plugin. */
export function activeTools(only) {
  const out = [];
  for (const p of PLUGINS) {
    if (only ? !only.includes(p.id) : !isEnabled(p.id)) continue;
    try { for (const t of p.tools()) out.push({ ...t, plugin: p }); } catch (e) { console.warn(p.id, e); }
  }
  return out;
}
export const enabledPlugins = () => PLUGINS.filter(p => isEnabled(p.id));
