// Settings dialog: general, appearance, model, voice, security (password, Tailscale), data (backups).
import { icon } from './icons.js';
import { $, $$, esc, toast, timeAgo, modal, confirmModal, download } from './ui.js';
import { S, A, settings, saveSettings, caps } from './state.js';
import { appearanceHTML, applyAppearance, setLogoFromFile, resetLogo } from './appearance.js';
import { fmtSize } from './files.js';

const post = async (url, body, raw) => {
  const r = await fetch(url, { method: 'POST', headers: { 'X-OS-Client': '1', ...(raw ? {} : { 'Content-Type': 'application/json' }) }, body: raw || JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error || r.statusText);
  return j;
};

export async function backupNow() {
  try { const r = await post('api/backups'); toast('Backup saved: ' + r.name); return r; } catch (e) { toast('Backup failed: ' + e.message, 'err'); }
}

export function openSettings(tab = 'general') {
  const voices = A.tts.voices();
  const opt = (v, cur, label = v) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(label)}</option>`;
  const chatModels = S.models.filter(m => !caps(m.name).embeddingOnly);
  const tabs = {
    appearance: appearanceHTML(settings, icon),
    general: `<div class="field"><label>Ollama server URL</label><input type="text" name="baseUrl" value="${esc(settings.baseUrl)}">
        <div class="help">Keep <code>ollama</code> (the built-in proxy, recommended). Ollama Studio talks to the same Ollama as your other apps.</div>
        <button class="btn sm" data-test style="margin-top:6px">Test connection</button> <span id="test-res" class="muted" style="font-size:13px"></span></div>
      <div class="field-row"><div class="field"><label>Default model</label><select name="model">${opt('', settings.model, '— select —')}${chatModels.map(m => opt(m.name, settings.model)).join('')}</select><div class="help">Each space can override this (space settings).</div></div>
        <div class="field"><label>Your name</label><input type="text" name="userName" value="${esc(settings.userName)}" placeholder="For the greeting"></div></div>
      <div class="field"><label>System prompt (every chat, every space)</label><textarea name="systemPrompt" placeholder="e.g. You are a helpful, organised assistant. Answer in clear, well-structured Markdown.">${esc(settings.systemPrompt)}</textarea></div>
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
        <div class="field"><label>Keep model loaded</label><select name="keepAlive">${['0', '5m', '30m', '1h', '24h', '-1'].map(k => opt(k, settings.keepAlive, k === '-1' ? 'forever' : k === '0' ? 'unload immediately' : k)).join('')}</select><div class="help">The machine's memory is shared with your other apps: shorter is friendlier.</div></div>
      </div>
      <div class="field"><label>Max characters per file sent to the model</label><input type="number" name="maxFileChars" value="${settings.maxFileChars}"><div class="help">Longer files are truncated (≈4 characters per token)</div></div>`,
    voice: `<div class="field"><label>Voice (text-to-speech)</label><select name="ttsVoice">${opt('', settings.ttsVoice, 'System default')}${voices.map(v => opt(v.voiceURI, settings.ttsVoice, `${v.name} (${v.lang})${v.localService ? '' : ' · online'}`)).join('')}</select>
        ${A.tts.supported ? '' : '<div class="help">Not supported in this browser.</div>'}</div>
      <div class="field-row"><div class="field"><label>Speed: <b data-out="ttsRate">${settings.ttsRate}</b></label><input type="range" name="ttsRate" min="0.5" max="2" step="0.05" value="${settings.ttsRate}"></div>
        <div class="field"><label>Pitch: <b data-out="ttsPitch">${settings.ttsPitch}</b></label><input type="range" name="ttsPitch" min="0.5" max="1.5" step="0.05" value="${settings.ttsPitch}"></div></div>
      <button class="btn sm" data-tts-test>${icon('speaker', 14)}Test voice</button>
      <button class="btn sm primary" data-voice-check>${icon('mic', 14)}Test my voice setup</button>
      <label class="check" style="margin-top:14px"><input type="checkbox" name="ttsAuto" ${settings.ttsAuto ? 'checked' : ''}>Read every response aloud automatically</label>
      <div class="field" style="margin-top:8px"><label>Interrupt the assistant by voice (in voice conversations)</label><select name="bargeIn">
          ${opt('keyword', settings.bargeIn || 'keyword', 'Say “stop”, “wait” or “cancel” — works with speakers (recommended)')}${opt('any', settings.bargeIn, 'Any speech — needs a headset, or it hears itself')}${opt('off', settings.bargeIn, 'Off — tap the voice bar instead')}</select>
        <div class="help">Saying “wait, what about Tuesday?” stops it and asks your new question straight away.</div></div>
      <div class="field-row" style="margin-top:8px"><div class="field"><label>Speech-to-text engine</label><select name="sttEngine">
          ${opt('auto', settings.sttEngine, 'Automatic (offline Whisper first)')}${opt('browser', settings.sttEngine, 'Browser (Chrome/Edge/Safari)' + (A.stt.Rec ? '' : ' — unavailable'))}${opt('whisper', settings.sttEngine, 'Local Whisper (offline)' + (A.stt.whisper ? '' : ' — not installed'))}</select>
          <div class="help">Offline Whisper (private, works in every browser): run <code>install.bat</code>, answer Y to the voice question, then restart Ollama Studio.</div></div>
        <div class="field"><label>Recognition language</label><input type="text" name="sttLang" value="${esc(settings.sttLang)}" placeholder="en-US, fr-CA, es-ES…"></div></div>`,
    security: `<div class="side-card"><h4>Password</h4>
        <div class="field-row"><div class="field"><label>Current password</label><input type="password" id="pw-cur" autocomplete="current-password"></div>
          <div class="field"><label>New password (min 8 characters)</label><input type="password" id="pw-new" autocomplete="new-password"></div></div>
        <button class="btn sm primary" data-pw>Change password</button> <span class="help">Changing it signs out every other device.</span></div>
      <div class="side-card"><h4>Tailscale sign-in</h4><div id="ts-box" class="muted">Loading…</div></div>
      <div class="side-card"><h4>Sessions</h4><p class="muted" style="margin:0 0 8px;font-size:13px">You stay signed in on each device for 180 days.</p>
        <button class="btn sm" data-logout>${icon('logout', 14)}Sign out here</button> <button class="btn sm danger" data-logout-all>Sign out everywhere</button></div>`,
    data: `<p class="muted" style="margin-top:0">Everything is stored only on this computer, in Ollama Studio's own <code>data</code> folder. Every device you sign in from sees the same data.</p>
      <div class="side-card"><h4>Backups <button class="btn sm primary" data-bk-now>${icon('database', 14)}Back up now</button></h4><div id="bk-box" class="muted">Loading…</div></div>
      <div class="side-card"><h4>Restore</h4><p class="muted" style="margin:0 0 8px;font-size:13px">Restore replaces all current data with a backup. A safety backup of the current data is made first. Your password is not changed.</p>
        <button class="btn sm" data-restore-file>${icon('upload', 14)}Restore from a backup file…</button></div>
      <div class="side-card"><h4>Export</h4><button class="btn sm" data-export>${icon('download', 14)}Export this space as JSON</button> <span class="help">Readable copy of chats, notes, tasks and projects (no original files).</span></div>
      <div class="section-title" style="font-size:15px">Keyboard shortcuts</div>
      <div style="font-size:13.5px;line-height:2"><kbd>Ctrl</kbd>+<kbd>K</kbd> search &amp; commands · <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>O</kbd> new chat · <kbd>/</kbd> prompts in the message box · <kbd>Ctrl</kbd>+<kbd>B</kbd> sidebar · <kbd>Ctrl</kbd>+<kbd>.</kbd> files panel · <kbd>Ctrl</kbd>+<kbd>U</kbd> attach · <kbd>Esc</kbd> stop</div>`,
  };
  const m = modal({
    title: 'Settings', wide: true,
    body: `<div class="settings-tabs" style="margin:0 -22px 16px">${[['general', 'General'], ['appearance', 'Appearance'], ['model', 'Model'], ['voice', 'Voice'], ['security', 'Security'], ['data', 'Backups & data']].map(([k, l]) => `<button data-tab="${k}" class="${k === tab ? 'active' : ''}">${l}</button>`).join('')}</div><div id="st-body">${tabs[tab]}</div>`,
    onMount: (el, close) => {
      for (const b of $$('[data-tab]', el)) b.onclick = () => { close(); openSettings(b.dataset.tab); };
      for (const inp of $$('#st-body [name]', el)) {
        inp.addEventListener(inp.type === 'range' || inp.type === 'text' || inp.tagName === 'TEXTAREA' || inp.type === 'number' ? 'input' : 'change', () => {
          const k = inp.name; let val = inp.type === 'checkbox' ? inp.checked : inp.value;
          if (['temperature', 'topP', 'topK', 'numCtx', 'repeatPenalty', 'numPredict', 'maxFileChars', 'ttsRate', 'ttsPitch', 'chatSize', 'chatWidth'].includes(k)) val = +val;
          settings[k] = val; saveSettings();
          const out = $(`[data-out=${k}]`, el); if (out) out.textContent = val;
          if (k === 'baseUrl') A.checkConnection();
          if (tab === 'appearance') applyAppearance(settings);
          if (['model', 'userName', 'appName', 'assistantName', 'showAvatar', 'greetingText'].includes(k)) A.render();
        });
      }
      $('[data-test]', el)?.addEventListener('click', async () => {
        const r = $('#test-res', el); r.textContent = 'Testing…';
        try { const v = await A.api.version(); r.textContent = `✓ Connected — Ollama ${v.version}`; r.style.color = '#2e7d32'; A.loadModels(true); } catch (e) { r.textContent = '✗ ' + e.message; r.style.color = 'var(--accent)'; }
      });
      const reopen = () => { applyAppearance(settings); A.render(); close(); openSettings('appearance'); };
      for (const b of $$('[data-theme]', el)) b.onclick = () => { settings.theme = b.dataset.theme; settings.colors = {}; saveSettings(); reopen(); };
      for (const inp of $$('[data-color]', el)) {
        inp.addEventListener('input', () => { settings.colors = { ...settings.colors, [inp.dataset.color]: inp.value }; saveSettings(); applyAppearance(settings); });
        inp.addEventListener('change', reopen);
      }
      $('[data-reset-colors]', el)?.addEventListener('click', () => { settings.colors = {}; saveSettings(); reopen(); });
      $('[data-logo-up]', el)?.addEventListener('click', () => A.pickFiles(async ([f]) => {
        try { await setLogoFromFile(f); A.pushMeta('logo'); toast('Logo updated'); reopen(); } catch (e) { toast('Could not read that image: ' + e.message, 'err'); }
      }));
      $('[data-logo-reset]', el)?.addEventListener('click', () => { resetLogo(); A.pushMeta('logo'); reopen(); });
      $('[data-tts-test]', el)?.addEventListener('click', () => A.tts.speak('Hello! This is how I will sound when reading responses aloud.'));
      $('[data-voice-check]', el)?.addEventListener('click', () => { close(); import('./voicetest.js').then(m => m.voiceTest()); });
      if (tab === 'security') bindSecurity(el);
      if (tab === 'data') bindData(el, close);
    },
  });
  if (A.tts.supported && !voices.length) A.tts.onvoices = () => { if (m.el.isConnected && tab === 'voice') { m.close(); openSettings('voice'); } A.tts.onvoices = null; };
}

async function bindSecurity(el) {
  $('[data-pw]', el).onclick = async () => {
    try { await post('auth/password', { current: $('#pw-cur', el).value, password: $('#pw-new', el).value }); toast('Password changed. Other devices were signed out.'); $('#pw-cur', el).value = $('#pw-new', el).value = ''; }
    catch (e) { toast(e.message, 'err'); }
  };
  $('[data-logout]', el).onclick = async () => { await post('auth/logout').catch(() => {}); location.href = 'login'; };
  $('[data-logout-all]', el).onclick = async () => { if (await confirmModal('Sign out everywhere?', 'Every device, including this one, will need the password again.', 'Sign out everywhere')) { await post('auth/logout-all').catch(() => {}); location.href = 'login'; } };
  const st = await fetch('auth/status').then(r => r.json()).catch(() => ({}));
  const ts = st.tailscale || { enabled: false, allowed: [] };
  const box = $('#ts-box', el);
  box.className = '';
  box.innerHTML = `<p class="muted" style="margin:0 0 8px;font-size:13px">When you open Ollama Studio through <code>tailscale serve</code>, Tailscale tells the app which tailnet account is visiting. You can let chosen accounts in without typing the password.
      ${st.tailscaleUser ? `<br>You are visiting as <b>${esc(st.tailscaleUser)}</b>.` : '<br>This visit did not come through Tailscale, so no account was detected.'}</p>
    <label class="check"><input type="checkbox" id="ts-on" ${ts.enabled ? 'checked' : ''}>Let these Tailscale accounts in without a password</label>
    <div class="field"><input type="text" id="ts-allowed" value="${esc(ts.allowed.join(', ') || st.tailscaleUser || '')}" placeholder="you@example.com"></div>
    <button class="btn sm" data-ts-save>Save</button> <span class="help">Only the person who owns that Tailscale account should be listed.</span>`;
  $('[data-ts-save]', el).onclick = async () => {
    try { const r = await post('auth/tailscale', { enabled: $('#ts-on', el).checked, allowed: $('#ts-allowed', el).value.split(',').map(s => s.trim()).filter(Boolean) }); toast(r.tailscale.enabled ? 'Tailscale sign-in on' : 'Tailscale sign-in off'); }
    catch (e) { toast(e.message, 'err'); }
  };
}

async function bindData(el, close) {
  const draw = async () => {
    const box = $('#bk-box', el);
    try {
      const r = await fetch('api/backups').then(r => r.json());
      const s = r.settings;
      box.className = '';
      box.innerHTML = `<label class="check"><input type="checkbox" id="bk-on" ${s.enabled ? 'checked' : ''}>Automatic daily backup</label>
        <div class="field-row"><div class="field"><label>Time of day (hour, 0–23)</label><input type="number" id="bk-hour" min="0" max="23" value="${s.hour}"></div>
          <div class="field"><label>Keep daily backups for (days)</label><input type="number" id="bk-keep" min="1" max="365" value="${s.keepDays}"></div></div>
        <div class="help" style="margin:-6px 0 10px">Saved in <code>${esc(r.folder)}</code>. Copy that folder to a USB drive or cloud folder now and then for extra safety.</div>
        <div class="list bk-list">${r.backups.map(b => `<div class="list-row" data-n="${esc(b.name)}"><div class="fi">${icon('database', 16)}</div><div class="main"><div class="title">${new Date(b.created * 1000).toLocaleString()}</div>
          <div class="sub">${esc(b.reason)} · ${fmtSize(b.size)} · ${timeAgo(b.created * 1000)}</div></div>
          <button class="btn sm" data-dl title="Download">${icon('download', 14)}</button><button class="btn sm" data-rs>Restore</button><button class="icon-btn" data-rm title="Delete">${icon('trash', 15)}</button></div>`).join('') || '<div class="muted" style="padding:8px">No backups yet.</div>'}</div>`;
      const saveS = () => post('api/backups/settings', { enabled: $('#bk-on', el).checked, hour: +$('#bk-hour', el).value, keepDays: +$('#bk-keep', el).value }).then(() => toast('Backup settings saved')).catch(e => toast(e.message, 'err'));
      for (const id of ['#bk-on', '#bk-hour', '#bk-keep']) $(id, el).onchange = saveS;
      for (const row of $$('[data-n]', el)) {
        const n = row.dataset.n;
        $('[data-dl]', row).onclick = () => { location.href = 'api/backups/download/' + encodeURIComponent(n); };
        $('[data-rs]', row).onclick = () => restore(() => post('api/backups/restore/' + encodeURIComponent(n)), 'the backup from ' + $('.title', row).textContent);
        $('[data-rm]', row).onclick = async () => { if (await confirmModal('Delete this backup?', esc(n))) { await post('api/backups/delete/' + encodeURIComponent(n)).catch(e => toast(e.message, 'err')); draw(); } };
      }
    } catch (e) { box.textContent = 'Could not load backups: ' + e.message; }
  };
  const restore = async (fn, label) => {
    if (!(await confirmModal('Restore this backup?', `All current chats, notes, tasks, files and settings will be replaced by <b>${esc(label)}</b>. A safety backup of what you have now is made first, so you can undo this.`, 'Restore', { danger: true }))) return;
    try { const r = await fn(); toast('Restored. Safety backup: ' + r.safetyBackup); setTimeout(() => location.reload(), 900); }
    catch (e) { toast('Restore failed: ' + e.message, 'err'); }
  };
  $('[data-bk-now]', el).onclick = async () => { await backupNow(); draw(); };
  $('[data-restore-file]', el).onclick = () => A.pickFiles(async ([f]) => restore(() => post('api/backups/restore', null, f), f.name));
  $('[data-export]', el).onclick = () => {
    const sid = S.spaceId; const pick = (s) => S[s].filter(x => (x.spaceId || 'personal') === sid || x.spaceId === 'all');
    const data = { app: 'ollama-studio', version: 1, space: sid, exportedAt: new Date().toISOString(), ...Object.fromEntries(['projects', 'chats', 'notes', 'tasks', 'folders', 'prompts', 'assistants', 'templates', 'smartfolders'].map(s => [s, pick(s)])), files: pick('files').map(({ data, ...f }) => f) };
    download(`ollama-studio-${sid}-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 1), 'application/json');
  };
  draw();
}
