// Text-to-speech (browser voices) and speech-to-text (browser engine or local Whisper via server).

/** Strip markdown so TTS reads naturally. */
export function speakable(md) {
  return md
    .replace(/<think>[\s\S]*?(<\/think>|$)/g, '')
    .replace(/```[\s\S]*?(```|$)/g, ' (code block) ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/(\*\*|__|\*|_|~~)(.+?)\1/g, '$2')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/\|/g, ' ')
    .replace(/https?:\/\/\S+/g, 'link')
    .replace(/\s+/g, ' ')
    .trim();
}

export class TTS {
  constructor(getSettings) {
    this.getSettings = getSettings;
    this.supported = 'speechSynthesis' in window;
    this.queue = [];
    this.spokenUpTo = 0;
    this.onstate = () => {};
    this.active = false;
    this.gen = 0;
    if (this.supported) speechSynthesis.onvoiceschanged = () => this.onvoices?.();
  }
  voices() { return this.supported ? speechSynthesis.getVoices() : []; }
  _utter(text) {
    const s = this.getSettings();
    const u = new SpeechSynthesisUtterance(text);
    const v = this.voices().find(v => v.voiceURI === s.ttsVoice);
    if (v) u.voice = v;
    u.rate = +s.ttsRate || 1; u.pitch = +s.ttsPitch || 1;
    return u;
  }
  /** Speak a full text, sentence by sentence (avoids Chrome's long-utterance cutoff). */
  speak(text, onend) {
    if (!this.supported) return;
    this.stop();
    this.active = true; this.onstate(true);
    const parts = splitSentences(speakable(text));
    if (!parts.length) { this._done(onend); return; }
    const g = this.gen;
    parts.forEach((p, i) => {
      const u = this._utter(p);
      if (i === parts.length - 1) u.onend = u.onerror = () => { if (g === this.gen) this._done(onend); };
      speechSynthesis.speak(u);
    });
  }
  /** Incremental speaking while a response streams in: beginStream(), feed(textSoFar)…, endStream(fullText, onend). */
  beginStream() { this.stop(); this.spokenUpTo = 0; this.pending = 0; this.finalFed = false; this.active = true; this.onstate(true); }
  feed(full, final = false) {
    if (!this.supported || !this.active) return;
    const rest = speakable(full).slice(this.spokenUpTo);
    const chunk = final ? rest : (rest.match(/^[\s\S]*[.!?:;。！？](\s|$)/) || [''])[0];
    this.spokenUpTo += chunk.length;
    for (const p of splitSentences(chunk)) {
      this.pending++;
      const u = this._utter(p), g = this.gen;
      u.onend = u.onerror = () => { if (g !== this.gen) return; this.pending--; this._check(); };
      speechSynthesis.speak(u);
    }
  }
  endStream(full, onend) { if (!this.active) return; this._streamEnd = onend; this.feed(full, true); this.finalFed = true; this._check(); }
  _check() { if (this.finalFed && this.pending === 0) this._done(this._streamEnd); }
  _done(cb) { if (!this.active) return; this.active = false; this.onstate(false); this._streamEnd = null; cb?.(); }
  stop() { if (!this.supported) return; this.gen = (this.gen || 0) + 1; this._streamEnd = null; this.active = false; this.finalFed = false; this.pending = 0; speechSynthesis.cancel(); this.onstate(false); }
}

function splitSentences(t) {
  const out = []; const re = /[^.!?。！？]+[.!?。！？]+["')\]]*|[^.!?。！？]+$/g;
  for (const m of t.match(re) || []) {
    let s = m.trim(); if (!s) continue;
    while (s.length > 220) { const cut = s.lastIndexOf(' ', 220) > 50 ? s.lastIndexOf(' ', 220) : 220; out.push(s.slice(0, cut)); s = s.slice(cut).trim(); }
    out.push(s);
  }
  return out;
}

/**
 * Speech recognition. engine: 'browser' (Web Speech API) or 'whisper' (local server).
 * start({ onInterim, onFinal, onEnd, auto }) — auto = stop automatically after silence (voice mode).
 */
export class STT {
  constructor(getSettings) {
    this.getSettings = getSettings;
    this.Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
    this.whisper = false;
    this.listening = false;
    fetch('stt/status').then(r => r.json()).then(j => { this.whisper = !!j.available; }).catch(() => {});
  }
  get engine() {
    const pref = this.getSettings().sttEngine;
    if (pref === 'whisper' && this.whisper) return 'whisper';
    if (pref === 'browser' && this.Rec) return 'browser';
    return this.Rec ? 'browser' : this.whisper ? 'whisper' : null;
  }
  get supported() { return !!this.engine; }

  async start(h) {
    if (this.listening) this.stop();
    this.h = h; this.listening = true;
    if (this.engine === 'browser') return this._browser(h);
    if (this.engine === 'whisper') return this._whisper(h);
    this.listening = false;
    throw new Error('No speech recognition available. Use Chrome/Edge, or install faster-whisper for the local server.');
  }
  stop() {
    if (!this.listening) return;
    this.listening = false;
    try { this.rec?.stop(); } catch {}
    if (this.media && this.media.state !== 'inactive') this.media.stop();
  }
  cancel() { this.cancelled = true; this.stop(); }

  _browser(h) {
    const r = new this.Rec();
    this.rec = r; this.cancelled = false;
    r.lang = this.getSettings().sttLang || navigator.language || 'en-US';
    r.interimResults = true; r.continuous = !h.auto;
    let finalText = '';
    r.onresult = (ev) => {
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        if (res.isFinal) finalText += res[0].transcript; else interim += res[0].transcript;
      }
      h.onInterim?.(finalText + interim);
    };
    r.onerror = (e) => { if (e.error !== 'no-speech' && e.error !== 'aborted') h.onError?.(e.error); };
    r.onend = () => { this.listening = false; if (!this.cancelled) h.onFinal?.(finalText.trim()); h.onEnd?.(); };
    r.start();
  }

  async _whisper(h) {
    this.cancelled = false;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mime = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/ogg';
    const media = new MediaRecorder(stream, { mimeType: mime });
    this.media = media;
    const chunks = [];
    media.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    // Simple voice-activity detection: auto-stop after ~1.4s of silence once speech was heard.
    const ctx = new AudioContext(); const src = ctx.createMediaStreamSource(stream); const an = ctx.createAnalyser();
    an.fftSize = 1024; src.connect(an); const data = new Uint8Array(an.fftSize);
    let heard = false, silentSince = performance.now(); const t0 = performance.now();
    const tick = () => {
      if (media.state !== 'recording') return;
      an.getByteTimeDomainData(data);
      let sum = 0; for (const v of data) sum += (v - 128) ** 2;
      const rms = Math.sqrt(sum / data.length);
      h.onLevel?.(rms);
      const now = performance.now();
      if (rms > 6) { heard = true; silentSince = now; }
      if (h.auto && ((heard && now - silentSince > 1400) || (!heard && now - t0 > 10000))) { this.stop(); return; }
      requestAnimationFrame(tick);
    };
    media.onstop = async () => {
      stream.getTracks().forEach(t => t.stop()); ctx.close();
      this.listening = false;
      if (this.cancelled || !chunks.length) { h.onEnd?.(); return; }
      h.onInterim?.('Transcribing…');
      try {
        const r = await fetch('stt', { method: 'POST', headers: { 'Content-Type': mime, 'X-Language': this.getSettings().sttLang || '' }, body: new Blob(chunks, { type: mime }) });
        const j = await r.json();
        if (j.error) throw new Error(j.error);
        h.onFinal?.((j.text || '').trim());
      } catch (e) { h.onError?.(e.message); }
      h.onEnd?.();
    };
    media.start(250);
    tick();
  }
}
