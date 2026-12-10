// "Test my voice setup": checks every piece needed to talk with the assistant and says exactly what to fix.
import { icon } from './icons.js';
import { $, esc, modal } from './ui.js';
import { S, A, settings } from './state.js';

const MARK = { ok: ['check', '#2e7d46'], warn: ['flag', '#d9822b'], fail: ['x', '#c62828'], run: ['', ''] };

export async function voiceTest() {
  const m = modal({
    title: 'Test my voice setup', wide: true,
    body: `<p class="muted" style="margin-top:0">This checks each piece needed to talk with your assistant. When asked, say a short sentence out loud.</p><div class="vt-list"></div><div class="vt-verdict"></div>`,
    actions: [{ label: 'Close' }, { label: 'Run again', onClick: () => { run(); return false; } }, { label: 'Start a voice conversation', primary: true, onClick: () => { A.navigate('#/new'); setTimeout(() => A.toggleVoiceMode(), 300); } }],
  });
  const list = $('.vt-list', m.el);
  const rows = {};
  const row = (id, title) => {
    const d = document.createElement('div'); d.className = 'vt-row';
    d.innerHTML = `<span class="vt-ic"><span class="spinner"></span></span><div><b>${esc(title)}</b><div class="vt-msg muted">Checking…</div></div>`;
    list.appendChild(d); rows[id] = d; return d;
  };
  const set = (id, level, msg) => {
    const d = rows[id]; const [ic, c] = MARK[level];
    $('.vt-ic', d).innerHTML = level === 'run' ? '<span class="spinner"></span>' : `<span class="vt-dot" style="background:${c}">${icon(ic, 13)}</span>`;
    $('.vt-msg', d).innerHTML = msg; d.dataset.level = level;
  };

  async function run() {
    list.innerHTML = ''; $('.vt-verdict', m.el).innerHTML = '';
    const results = {};
    const done = (id, level, msg) => { set(id, level, msg); results[id] = level; };

    // 1 · secure page (browsers only allow the microphone on https:// or localhost)
    row('secure', 'Secure page');
    if (window.isSecureContext) done('secure', 'ok', `OK (${esc(location.protocol)}//${esc(location.host)})`);
    else done('secure', 'fail', 'Browsers only allow the microphone on a secure address. Open <b>http://localhost:9000</b> on this PC, or the <b>https://…ts.net</b> Tailscale address on other devices.');

    // 2 · microphone
    row('mic', 'Microphone');
    let micOk = false;
    if (results.secure === 'ok') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const track = stream.getAudioTracks()[0];
        const ctx = new AudioContext(); const an = ctx.createAnalyser(); ctx.createMediaStreamSource(stream).connect(an);
        const data = new Uint8Array(an.fftSize); let peak = 0; const t0 = performance.now();
        set('mic', 'run', `Using <b>${esc(track.label || 'default microphone')}</b> — make a sound… <span class="vt-meter"><i></i></span>`);
        await new Promise(res => { const tick = () => { an.getByteTimeDomainData(data); let s = 0; for (const v of data) s += (v - 128) ** 2; const rms = Math.sqrt(s / data.length); peak = Math.max(peak, rms); const i = $('.vt-meter i', rows.mic); if (i) i.style.width = Math.min(100, rms * 4) + '%'; if (performance.now() - t0 < 2500) requestAnimationFrame(tick); else res(); }; tick(); });
        stream.getTracks().forEach(t => t.stop()); ctx.close();
        micOk = true;
        done('mic', peak > 3 ? 'ok' : 'warn', peak > 3 ? `Works: <b>${esc(track.label || 'default microphone')}</b>` : `Connected (<b>${esc(track.label || 'default microphone')}</b>) but almost silent. Check it isn't muted, and in Windows: Settings → System → Sound → Input, pick the right microphone and raise its volume.`);
      } catch (e) {
        done('mic', 'fail', { NotAllowedError: 'Access refused. Click the lock / microphone icon left of the address, set <b>Microphone: Allow</b>, then <b>Run again</b>. Also check Windows Settings → Privacy & security → Microphone → allow desktop apps / your browser.', NotFoundError: 'No microphone found. Plug in a headset or check Windows Settings → System → Sound → Input.', NotReadableError: 'The microphone is in use by another app (Teams, Zoom, Discord…). Close it and run again.' }[e.name] || esc(e.message));
      }
    } else done('mic', 'fail', 'Skipped: needs a secure page first.');

    // 3 · speech recognition engine
    row('stt', 'Speech recognition (turning your voice into text)');
    const info = await A.stt.refresh();
    const eng = A.stt.engine;
    if (eng === 'whisper') {
      if (info?.error) done('stt', 'fail', `Offline Whisper is installed but can't start: ${esc(info.error)}`);
      else done('stt', 'ok', `Offline Whisper (private, no internet needed)${info?.ready ? ` — running on the <b>${info.device === 'cuda' ? 'graphics card' : 'processor'}</b>` : ' — loading, the first sentence may take a few seconds'}.`);
    } else if (eng === 'browser') {
      done('stt', 'warn', `Using the browser's recognition, which sends your voice to ${/Edg\//.test(navigator.userAgent) ? 'Microsoft' : 'Google'} and needs internet. For private, offline voice: run <b>install.bat</b>, answer <b>Y</b> to the voice question, restart Ollama Studio.`);
    } else done('stt', 'fail', `Not available${A.stt.browserBroken ? ` (the browser's recognition failed: ${esc(A.stt.browserBroken)})` : ''}. Install offline Whisper: close Ollama Studio, run <b>install.bat</b>, answer <b>Y</b> to the voice question, then start it again.`);

    // 4 · real test: say something
    row('say', 'Say something');
    if (micOk && eng && results.stt !== 'fail') {
      set('say', 'run', '<b>Speak now</b>, for example “What\'s on my calendar today?”, then pause. <span class="vt-meter"><i></i></span> <span class="vt-heard"></span>');
      const text = await new Promise((resolve) => {
        let settled = false; const finish = (v) => { if (!settled) { settled = true; resolve(v); } };
        A.stt.start({
          auto: true,
          onLevel: (l) => { const i = $('.vt-meter i', rows.say); if (i) i.style.width = Math.min(100, l * 4) + '%'; },
          onInterim: (t) => { const h = $('.vt-heard', rows.say); if (h) h.textContent = t; },
          onFinal: (t) => finish({ text: t }),
          onError: (e, meta) => finish({ error: e, switched: meta?.switched }),
        }).catch(e => finish({ error: e.message }));
        setTimeout(() => { A.stt.cancel(); finish({ error: 'nothing was heard within 20 seconds' }); }, 20000);
      });
      if (text.text) done('say', 'ok', `Heard: “${esc(text.text)}”`);
      else if (text.switched) done('say', 'warn', 'The browser\'s recognition failed, so Ollama Studio switched to offline Whisper. Click <b>Run again</b> to test it.');
      else done('say', text.error ? 'fail' : 'warn', text.error ? esc(text.error) : 'Nothing was recognised. Speak a bit louder or closer to the microphone, then Run again.');
    } else done('say', 'fail', 'Skipped: the microphone or speech recognition isn\'t working yet.');

    // 5 · voice output
    row('tts', 'Voice output (the assistant talking back)');
    if (!A.tts.supported) done('tts', 'fail', 'This browser can\'t speak. Use Chrome or Edge.');
    else {
      let voices = A.tts.voices();
      if (!voices.length) { await new Promise(r => setTimeout(r, 800)); voices = A.tts.voices(); }
      const chosen = voices.find(v => v.voiceURI === settings.ttsVoice);
      const local = voices.filter(v => v.localService);
      A.tts.speak('Voice test. You should hear me now.');
      if (!voices.length) done('tts', 'warn', 'No voices found yet. In Windows: Settings → Time & language → Speech → add a voice, then restart the browser.');
      else if (chosen && !chosen.localService) done('tts', 'warn', `Speaking with <b>${esc(chosen.name)}</b>, an online voice (needs internet). For offline speech pick a voice without “· online” in Settings → Voice.`);
      else done('tts', 'ok', `You should hear “Voice test” now${chosen ? ` (voice: ${esc(chosen.name)})` : ''}. ${local.length} offline voice${local.length === 1 ? '' : 's'} available. If you heard nothing, check the speaker volume.`);
    }

    // 6 · the model that answers
    row('model', 'Assistant model');
    const model = A.currentModel();
    if (S.connected === false) done('model', 'fail', 'Ollama isn\'t answering. Start the Ollama app.');
    else if (!model) done('model', 'fail', 'No model selected. Pick one in the message box (for example qwen3:14b).');
    else done('model', 'ok', `${esc(model)} will answer. Smaller / faster models feel more natural in conversation.`);

    const bad = Object.values(results).filter(l => l === 'fail').length;
    $('.vt-verdict', m.el).innerHTML = bad ? `<div class="pv-note err">${bad} thing${bad > 1 ? 's' : ''} to fix (red above). Fix, then click <b>Run again</b>.</div>`
      : `<div class="pv-note" style="background:#e6f4ea;color:#1e5e2e">Voice is ready. Click <b>Start a voice conversation</b> (or the 🎧 headphones button in the message box) and just talk.</div>`;
  }
  run();
}
