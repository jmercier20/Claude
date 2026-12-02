// Telegram setup dialog (the bot itself runs on the server: telegram_bot.py).
import { icon } from './icons.js';
import { $, esc, toast, modal, confirmModal } from './ui.js';
import { S, A, spaces, caps } from './state.js';

const post = async (url, body) => {
  const r = await fetch(url, { method: 'POST', headers: { 'X-OS-Client': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error || r.statusText);
  return j;
};
export async function telegramSetup() {
  let c;
  try { c = await (await fetch('integrations/telegram/config')).json(); } catch (e) { return toast(e.message, 'err'); }
  const models = S.models.filter(m => !caps(m.name).embeddingOnly).map(m => m.name);
  modal({
    title: 'Telegram', wide: true,
    body: `<p class="muted" style="margin-top:0">Talk to your assistant from Telegram on your phone, with text or voice notes. Ollama Studio checks Telegram for new messages itself, so no port or public address is needed. Only accounts you pair can use the bot.</p>
      <div class="side-card"><h4>1 · Create your bot (2 minutes, free)</h4><ol style="margin:0;padding-left:18px;font-size:13.5px;line-height:1.7">
        <li>In Telegram, open <b>@BotFather</b> and send <code>/newbot</code>.</li><li>Pick a name and a username ending in <code>bot</code>.</li>
        <li>BotFather replies with a <b>token</b> like <code>123456:ABC-…</code>. Paste it here.</li></ol>
        <div class="field" style="margin:8px 0 0"><input type="password" id="tg-token" placeholder="${c.hasToken ? `•••••• saved${c.bot ? ' (@' + esc(c.bot) + ')' : ''} — paste to replace` : 'Bot token'}" autocomplete="off"></div></div>
      <div class="side-card"><h4>2 · Pair your phone</h4>
        <p style="margin:0;font-size:13.5px">Open ${c.bot ? `<a href="https://t.me/${esc(c.bot)}" target="_blank" rel="noopener">@${esc(c.bot)}</a>` : 'your bot'} in Telegram and send:</p>
        <pre class="pv-text" style="margin:6px 0">/start ${esc(c.pairCode)}</pre>
        <p class="muted" style="margin:0;font-size:12.5px">${c.paired ? `${c.paired} account${c.paired === 1 ? '' : 's'} paired.` : 'No account paired yet.'} The code works once. Send <code>/new</code> in Telegram to start a fresh conversation.</p></div>
      <div class="field-row"><div class="field"><label>Space for Telegram chats</label><select id="tg-space">${spaces().map(s => `<option value="${s.id}" ${s.id === c.spaceId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
        <div class="field"><label>Model</label><select id="tg-model"><option value="">Same as the space / app default</option>${models.map(m => `<option ${m === c.model ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></div></div>
      <label class="check"><input type="checkbox" id="tg-on" ${c.enabled ? 'checked' : ''}>Bot is on</label>
      <div class="muted" style="font-size:12.5px">${c.voice ? 'Voice notes: on (offline Whisper).' : 'Voice notes need offline speech recognition (run install.bat and choose voice, then restart).'}${c.error ? `<br><span style="color:var(--accent)">Last problem: ${esc(c.error)}</span>` : ''}</div>`,
    actions: [
      ...(c.paired ? [{ label: 'Unpair all', danger: true, onClick: async () => { if (!(await confirmModal('Unpair all Telegram accounts?', 'They will need the new pairing code to use the bot again.', 'Unpair'))) return false; await post('integrations/telegram/unpair'); toast('Unpaired'); } }] : []),
      { label: 'Save', primary: true, onClick: async (el) => {
        try {
          const r = await post('integrations/telegram/config', { token: $('#tg-token', el).value.trim() || undefined, enabled: $('#tg-on', el).checked, spaceId: $('#tg-space', el).value, model: $('#tg-model', el).value });
          toast(r.bot ? `Saved — bot @${r.bot}` : 'Saved'); A.render(); setTimeout(telegramSetup, 300);
        } catch (e) { toast(e.message, 'err'); return false; }
      } },
    ],
  });
}
