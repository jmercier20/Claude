// Security check-up page: runs the read-only scan of this PC, Ollama Studio and Fee Studio, shows plain-English results.
import { icon } from './icons.js';
import { $, $$, esc, toast, modal, confirmModal, copyText, timeAgo, renderMD } from './ui.js';
import { S, A, getRec, save } from './state.js';
import { db } from './db.js';

const post = async (url, body) => {
  const r = await fetch(url, { method: 'POST', headers: { 'X-OS-Client': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error || r.statusText);
  return j;
};
const get = async () => { const r = await fetch('integrations/security/report'); try { return await r.clone().json(); } catch { throw new Error('The server answered with a web page instead of data. Restart Ollama Studio (it is probably still running the old version), then reload the page.'); } };
const LV = { risk: ['Risk', '#c62828'], warn: ['Check', '#d9822b'], info: ['Info', '#3b6a9c'], ok: ['OK', '#2e7d46'] };
const ORDER = { risk: 0, warn: 1, info: 2, ok: 3 };
let poll = null;

export const ASSISTANT = {
  id: 'as-security', name: 'Security advisor', avatar: '🛡️', color: '#f3e3e3', spaceId: 'all', model: '', knowledge: [], connectors: ['security', 'web', 'utilities'],
  description: 'Checks this PC, Ollama Studio and Fee Studio, and explains how to fix problems',
  instructions: 'You are a friendly security advisor for a non-technical person who runs Ollama Studio and Fee Studio on their own Windows PC and opens them from other devices with Tailscale. Use the security tools to read or run the check-up. Explain each risk in plain words: what could happen, how likely, and the exact steps to fix it (menu paths, or a command and whether it needs administrator rights). Start with the most serious items. Never suggest disabling security features, and only ever test this PC and its own apps.',
};
/** Make sure the Security advisor exists (also for people who installed before it was added). */
export async function ensureAssistant() {
  if (getRec('assistants', ASSISTANT.id) || S.metaSeen?.securitySeed) return;
  await save('assistants', { ...ASSISTANT, tags: [] });
  await db.put('meta', { id: 'securitySeed', at: Date.now() });
}

export function reportMarkdown(rep) {
  if (!rep) return 'No security check-up has been run yet.';
  const c = rep.counts;
  return [`# Security check-up — ${new Date(rep.at).toLocaleString()}`, `PC: ${rep.host} (${rep.os}) · network addresses checked: ${[...(rep.lan || []), ...(rep.tailscale || [])].join(', ') || 'none'}`,
    `Summary: ${c.risk} risk, ${c.warn} to check, ${c.info} info, ${c.ok} OK.`, '',
    ...rep.sections.map(s => `## ${s.title}${s.desc ? ` (${s.desc})` : ''}\n` + [...s.findings].sort((a, b) => ORDER[a.level] - ORDER[b.level]).map(f => `- [${LV[f.level][0].toUpperCase()}] ${f.title}${f.detail ? ` — ${f.detail}` : ''}${f.fix ? `\n  Fix: ${f.fix}` : ''}${f.cmd ? `\n  Command: ${f.cmd}` : ''}`).join('\n'))].join('\n');
}

export async function renderSecurity(v) {
  clearInterval(poll);
  v.innerHTML = `<div class="page"><div class="page-inner" style="max-width:980px"><div class="empty"><span class="spinner"></span></div></div></div>`;
  let d;
  try { d = await get(); } catch (e) { v.innerHTML = `<div class="page"><div class="empty">${esc(e.message)}</div></div>`; return; }
  if (S.view !== 'security') return;
  S.securityRisks = d.report?.counts?.risk || 0;
  const rep = d.report;
  const c = rep?.counts || {};
  const verdict = !rep ? 'Run your first check-up: it takes about a minute and changes nothing.' : c.risk ? `${c.risk} thing${c.risk > 1 ? 's' : ''} need${c.risk > 1 ? '' : 's'} attention.` : c.warn ? 'No serious risks. A few things are worth a look.' : 'Everything checked looks safe.';
  v.innerHTML = `<div class="page"><div class="page-inner" style="max-width:980px">
    <div class="page-head"><div><h1>${icon('shield', 26)} Security</h1><div class="muted" style="margin-top:6px;max-width:660px">A check-up of this PC, Ollama Studio and Fee Studio. It tries what a stranger would try (open your data without a password, reach the apps from the network, guess the webhook address…) and reads Windows' security settings. It only looks at this computer, and changes nothing unless you approve a fix.</div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-set>${icon('settings', 15)}Settings</button>
        ${rep ? `<button class="btn" data-ask>${icon('chat', 15)}Ask the Security advisor</button>` : ''}
        <button class="btn primary" data-run ${d.running ? 'disabled' : ''}>${d.running ? '<span class="spinner"></span> Checking…' : icon('shield', 15) + 'Run check-up'}</button></div></div>
    ${d.running ? `<div class="pv-note sec-progress"><span class="spinner"></span> ${esc(d.progress || 'Starting…')}</div>` : ''}
    ${d.error ? `<div class="pv-note err">Last check-up failed: ${esc(d.error)}</div>` : ''}
    <div class="sec-summary ${c.risk ? 'bad' : c.warn ? 'meh' : rep ? 'good' : ''}"><div class="verdict">${esc(verdict)}</div>
      ${rep ? `<div class="sec-counts">${['risk', 'warn', 'info', 'ok'].map(l => `<span class="sec-badge" style="--c:${LV[l][1]}"><b>${c[l] || 0}</b> ${LV[l][0]}</span>`).join('')}</div>
      <div class="muted" style="font-size:12.5px">Last check-up ${timeAgo(rep.at)} · ${esc(rep.host)} · ${rep.secs}s</div>` : ''}</div>
    ${(rep?.sections || []).map(s => `<section class="side-card sec-section"><h4>${icon(s.id === 'pc' ? 'cpu' : 'shield', 16)} ${esc(s.title)} <span class="muted" style="font-weight:400;font-size:12.5px;margin-left:auto">${esc(s.desc || '')}</span></h4>
      ${[...s.findings].sort((a, b) => ORDER[a.level] - ORDER[b.level]).map(f => `<details class="sec-item lv-${f.level}" ${f.level === 'risk' ? 'open' : ''}><summary><span class="sec-dot" style="--c:${LV[f.level][1]}">${LV[f.level][0]}</span><span>${esc(f.title)}</span></summary>
        <div class="sec-body">${f.detail ? `<p>${esc(f.detail)}</p>` : ''}${f.fix ? `<p><b>How to fix:</b> ${esc(f.fix)}</p>` : ''}
        ${f.cmd ? `<div class="copy-row"><code>${esc(f.cmd)}</code><button class="btn sm" data-copy="${esc(f.cmd)}">${icon('copy', 13)}Copy</button></div>` : ''}
        ${f.autofix ? `<button class="btn sm primary" data-fix="${esc(f.id)}" style="margin-top:8px">${icon('check', 13)}Fix it for me</button>` : ''}</div></details>`).join('')}</section>`).join('')}
    ${(d.history || []).length > 1 ? `<section class="side-card"><h4>History</h4>${d.history.map(h => `<div class="sec-hist"><span>${new Date(h.at).toLocaleString()}</span>${['risk', 'warn', 'ok'].map(l => `<span class="sec-badge sm" style="--c:${LV[l][1]}">${h.counts[l] || 0} ${LV[l][0]}</span>`).join('')}</div>`).join('')}</section>` : ''}
  </div></div>`;
  A.renderSidebar();
  $('[data-run]', v).onclick = async () => { try { await post('integrations/security/scan'); A.render(); } catch (e) { toast(e.message, 'err'); } };
  $('[data-set]', v).onclick = () => securitySettings();
  $('[data-ask]', v)?.addEventListener('click', () => askAdvisor(rep));
  for (const b of $$('[data-copy]', v)) b.onclick = () => copyText(b.dataset.copy, b);
  for (const b of $$('[data-fix]', v)) b.onclick = async () => {
    if (!(await confirmModal('Make the data folder private?', 'Only your Windows account (and Windows itself) will be able to open it. The app keeps working normally. This is the same thing the installer does.', 'Fix it'))) return;
    try { const r = await post('integrations/security/fix', { id: b.dataset.fix }); toast('Fixed: ' + r.folder); await post('integrations/security/scan'); A.render(); } catch (e) { toast('Could not fix: ' + e.message, 'err'); }
  };
  if (d.running) poll = setInterval(async () => { if (S.view !== 'security') return clearInterval(poll); const x = await get().catch(() => null); if (x && !x.running) { clearInterval(poll); A.render(); } else if (x) { const p = $('.sec-progress'); if (p) p.innerHTML = `<span class="spinner"></span> ${esc(x.progress || 'Checking…')}`; } }, 1500);
}

function askAdvisor(rep) {
  S.draftAssistantId = ASSISTANT.id; S.draftModel = null;
  S.draftContext = `The user's latest security check-up report:\n\n<report>\n${reportMarkdown(rep)}\n</report>`;
  S.draft = 'Explain my security check-up in plain words. What should I fix first, and how?';
  A.navigate('#/new');
}

export async function securitySettings() {
  let c;
  try { c = await (await fetch('integrations/security/config')).json(); } catch (e) { return toast(e.message, 'err'); }
  modal({
    title: 'Security check-up settings', wide: true,
    body: `<div class="side-card"><h4>Fee Studio</h4>
        <div class="field"><label>Address on this PC</label><input type="text" id="sc-url" value="${esc(c.feeUrl)}" placeholder="http://127.0.0.1:9100"><div class="help">Leave empty to skip Fee Studio. Only addresses on this PC (127.0.0.1) can be checked.</div></div>
        <div class="field"><label>Fee Studio folder (to check its data folder is private)</label><input type="text" id="sc-dir" value="${esc(c.feeDir)}" placeholder="C:\\Apps\\FeeStudio\\ollama-studio-fee">${c.suggestDirs.length ? `<div class="help">Found: ${c.suggestDirs.map(d => `<a href="#" data-dir="${esc(d)}">${esc(d)}</a>`).join(' · ')}</div>` : ''}</div>
        <div class="field"><label>Fee Studio password (optional)</label><input type="password" id="sc-fpw" placeholder="${c.hasFeePassword ? '•••••• saved — type to replace' : 'Only needed for the signed-in checks'}" autocomplete="off"></div></div>
      <div class="side-card"><h4>Ollama Studio</h4>
        <div class="field"><label>Ollama Studio password (optional)</label><input type="password" id="sc-spw" placeholder="${c.hasStudioPassword ? '•••••• saved — type to replace' : 'Only needed for the signed-in checks'}" autocomplete="off"><div class="help">With a password, the check also tests the sign-in cookie, forged signed-in requests and password strength. Passwords are stored only on this PC, in a file only your account can open.</div></div></div>
      <label class="check"><input type="checkbox" id="sc-lock" ${c.lockoutTest ? 'checked' : ''}>Also test that password guessing gets blocked (blocks sign-in from this PC for 5 minutes afterwards)</label>
      <label class="check"><input type="checkbox" id="sc-month" ${c.monthly ? 'checked' : ''}>Run the check-up automatically once a month</label>`,
    onMount: (el) => { for (const a of $$('[data-dir]', el)) a.onclick = (e) => { e.preventDefault(); $('#sc-dir', el).value = a.dataset.dir; }; },
    actions: [{ label: 'Cancel' }, { label: 'Save', primary: true, onClick: async (el) => {
      try {
        await post('integrations/security/config', { feeUrl: $('#sc-url', el).value.trim(), feeDir: $('#sc-dir', el).value.trim(), lockoutTest: $('#sc-lock', el).checked, monthly: $('#sc-month', el).checked,
          ...($('#sc-fpw', el).value ? { feePassword: $('#sc-fpw', el).value } : {}), ...($('#sc-spw', el).value ? { studioPassword: $('#sc-spw', el).value } : {}) });
        toast('Saved');
      } catch (e) { toast(e.message, 'err'); return false; }
    } }],
  });
}

/** Tools for the Security advisor (and any chat where the Security connector is on). */
export const securityTools = {
  async report() { const d = await get(); return d.running ? 'A check-up is running right now; try again in a minute.' : reportMarkdown(d.report); },
  async run() {
    await post('integrations/security/scan');
    for (let i = 0; i < 90; i++) { await new Promise(r => setTimeout(r, 2000)); const d = await get(); if (!d.running) return reportMarkdown(d.report); }
    return 'The check-up is taking longer than expected; open the Security page to see it when it finishes.';
  },
};
export async function loadRiskCount() { try { const d = await get(); S.securityRisks = d.report?.counts?.risk || 0; } catch {} }
