// Barge-in: while the assistant is talking in voice mode, keep listening so you can interrupt it by voice.
//   'keyword' (default): say "stop" / "wait" / "cancel"… — works even with speakers (its own voice won't trigger it)
//   'any':     any speech interrupts — needs a headset, otherwise the assistant's own voice would stop it
//   'off':     only the bar / End voice button interrupts

const STOP = /^\W*(?:ok(?:ay)?\W+|hey\W+|no\W+)?(stop(?:\s+(?:it|that|talking))?|wait|hold on|cancel|enough|pause|quiet|shut up|be quiet|halt|arr[êe]te(?:z)?|attends|attendez|stoppe|ça suffit|ca suffit|silence|para|basta|espera)\b[\s,.!?-]*(.*)$/i;

/** "wait, what about Tuesday?" -> { stop: true, rest: "what about Tuesday?" }. Long sentences are ignored (likely the assistant's own voice). */
export function matchStop(text) {
  const t = String(text || '').trim();
  if (!t || t.split(/\s+/).length > 10) return { stop: false };
  const m = t.match(STOP);
  return m ? { stop: true, rest: (m[2] || '').trim() } : { stop: false };
}

export class BargeIn {
  constructor(getSettings, stt) { this.getSettings = getSettings; this.stt = stt; this.on = false; }

  get mode() { return this.getSettings().bargeIn || 'keyword'; }

  async start(onInterrupt) {
    this.stop();
    const mode = this.mode;
    if (mode === 'off' || !window.isSecureContext || !navigator.mediaDevices?.getUserMedia) return;
    this.on = true; this.onInterrupt = onInterrupt; this.busy = false;
    // the browser engine can spot "stop" itself, without recording
    if (mode === 'keyword' && this.stt.engine === 'browser' && this.stt.Rec) return this._browserKeywords();
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch { this.on = false; return; }
    if (!this.on) { this.stream.getTracks().forEach(t => t.stop()); return; }
    this.ctx = new AudioContext();
    const an = this.ctx.createAnalyser(); an.fftSize = 1024;
    this.ctx.createMediaStreamSource(this.stream).connect(an);
    const data = new Uint8Array(an.fftSize);
    const loud = mode === 'any' ? 14 : 10;
    let voiced = 0, quietSince = 0, recStart = 0;
    // setInterval (not requestAnimationFrame): keeps working when the window is in the background
    this.timer = setInterval(() => {
      an.getByteTimeDomainData(data);
      let s = 0; for (const v of data) s += (v - 128) ** 2;
      const rms = Math.sqrt(s / data.length), now = performance.now();
      if (mode === 'any') {
        voiced = rms > loud ? voiced + 50 : Math.max(0, voiced - 100);
        if (voiced >= 300) this._fire('');
        return;
      }
      // keyword mode: record short bursts of speech and check them for a stop word
      if (rms > loud) {
        quietSince = 0;
        if (!this.rec && !this.busy) { recStart = now; this._record(); }
      } else if (this.rec) {
        quietSince ||= now;
        if (now - quietSince > 650) this._finishSegment();
      }
      if (this.rec && now - recStart > 3500) this._finishSegment();
    }, 50);
  }

  _record() {
    const mime = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/ogg';
    const chunks = [];
    const rec = new MediaRecorder(this.stream, { mimeType: mime });
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = async () => {
      if (!this.on || !chunks.length) return;
      this.busy = true;
      try {
        const r = await fetch('stt', { method: 'POST', headers: { 'Content-Type': mime, 'X-Language': this.getSettings().sttLang || '' }, body: new Blob(chunks, { type: mime }) });
        const j = await r.json();
        const m = matchStop(j.text);
        if (this.on && m.stop) this._fire(m.rest);
      } catch {}
      this.busy = false;
    };
    rec.start(200);
    this.rec = rec;
  }
  _finishSegment() { const r = this.rec; this.rec = null; if (r && r.state !== 'inactive') r.stop(); }

  _browserKeywords() {
    const r = new this.stt.Rec();
    r.lang = this.getSettings().sttLang || navigator.language || 'en-US';
    r.continuous = true; r.interimResults = true;
    r.onresult = (ev) => {
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const m = matchStop(ev.results[i][0].transcript);
        if (m.stop) return this._fire(ev.results[i].isFinal ? m.rest : '');
      }
    };
    r.onend = () => { if (this.on && this.recog === r) try { r.start(); } catch {} };
    r.onerror = () => {};
    this.recog = r;
    try { r.start(); } catch {}
  }

  _fire(rest) {
    if (!this.on) return;
    const cb = this.onInterrupt;
    this.stop();
    cb?.(rest);
  }

  stop() {
    this.on = false;
    clearInterval(this.timer); this.timer = null;
    this._finishSegment();
    if (this.recog) { const r = this.recog; this.recog = null; try { r.abort(); } catch {} }
    this.stream?.getTracks().forEach(t => t.stop()); this.stream = null;
    this.ctx?.close().catch(() => {}); this.ctx = null;
  }
}
