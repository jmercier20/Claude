// Minimal Ollama REST client with NDJSON streaming.
export class Ollama {
  constructor(getBase) { this.getBase = getBase; }
  url(p) { return this.getBase().replace(/\/+$/, '') + p; }

  async json(path, opts = {}) {
    const r = await fetch(this.url(path), { headers: { 'Content-Type': 'application/json' }, ...opts });
    const txt = await r.text();
    let data; try { data = txt ? JSON.parse(txt) : {}; } catch { data = { error: txt }; }
    if (!r.ok || data.error) throw new Error(data.error || r.statusText);
    return data;
  }

  version() { return this.json('/api/version'); }
  tags() { return this.json('/api/tags'); }
  ps() { return this.json('/api/ps'); }
  show(model) { return this.json('/api/show', { method: 'POST', body: JSON.stringify({ model }) }); }
  remove(model) { return this.json('/api/delete', { method: 'DELETE', body: JSON.stringify({ model }) }); }
  chatOnce(body) { return this.json('/api/chat', { method: 'POST', body: JSON.stringify({ ...body, stream: false }) }); }
  unload(model) { return this.json('/api/generate', { method: 'POST', body: JSON.stringify({ model, keep_alive: 0 }) }); }

  async *stream(path, body, signal) {
    const r = await fetch(this.url(path), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
    });
    if (!r.ok) {
      const t = await r.text();
      let msg = t; try { msg = JSON.parse(t).error || t; } catch {}
      throw new Error(msg || r.statusText);
    }
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        const j = JSON.parse(line);
        if (j.error) throw new Error(j.error);
        yield j;
      }
    }
    if (buf.trim()) { const j = JSON.parse(buf); if (j.error) throw new Error(j.error); yield j; }
  }

  chat(body, signal) { return this.stream('/api/chat', { ...body, stream: true }, signal); }
  pull(model, signal) { return this.stream('/api/pull', { model, stream: true }, signal); }
}
