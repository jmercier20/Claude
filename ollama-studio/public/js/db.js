// Storage client: everything lives on the Ollama Studio server (data/studio.db),
// so every browser and device sees the same projects, chats, files and settings.
const H = { 'X-OS-Client': '1' };
const ownSeqs = new Set(); // changes written by this tab (ignored when they come back in the feed)

async function req(method, path, body, headers = {}) {
  const r = await fetch(path, { method, headers: { ...H, ...headers }, body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error || `${method} ${path} failed (${r.status})`);
  return j;
}
const enc = encodeURIComponent;

/** Serialise a record for the server (file binaries are uploaded separately). */
async function prepare(store, obj) {
  if (store !== 'files') return obj;
  if (obj.data instanceof Blob && !obj.blobId) {
    await req('PUT', `data/blob/${enc(obj.id)}`, obj.data, { 'Content-Type': obj.data.type || 'application/octet-stream' });
    obj.blobId = obj.id;
  }
  const { data, processing, ...doc } = obj;
  return doc;
}

export const db = {
  async put(store, obj) {
    const doc = await prepare(store, obj);
    const r = await req('PUT', `data/${store}/${enc(obj.id)}`, JSON.stringify(doc), { 'Content-Type': 'application/json' });
    ownSeqs.add(r.seq);
  },
  async del(store, id) { const r = await req('DELETE', `data/${store}/${enc(id)}`); ownSeqs.add(r.seq); },
  async clear(store) { const r = await req('DELETE', `data/${store}`); ownSeqs.add(r.seq); },
  /** All changes after `since` (0 = full snapshot). */
  async changes(since = 0) {
    const r = await fetch(`data/changes?since=${since}`);
    if (!r.ok) throw new Error('Sync failed (' + r.status + ')');
    return r.json();
  },
  isOwn: (seq) => ownSeqs.has(seq),
};

/** The original file of a record (downloaded from the server on first use). */
export async function getFileBlob(f) {
  if (f.data instanceof Blob) return f.data;
  if (!f.blobId) return null;
  const r = await fetch(`data/blob/${enc(f.blobId)}`);
  if (!r.ok) return null;
  f.data = await r.blob();
  return f.data;
}

/** Read data saved by older versions (browser-only IndexedDB) so it can be moved to the server once. */
export async function readLegacy() {
  if (!window.indexedDB) return null;
  try {
    if (indexedDB.databases && !(await indexedDB.databases()).some(d => d.name === 'ollama-studio')) return null;
    const idb = await new Promise((res, rej) => { const r = indexedDB.open('ollama-studio', 1); r.onupgradeneeded = () => { for (const s of ['projects', 'chats', 'files']) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: 'id' }); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const all = (s) => new Promise((res) => { const q = idb.transaction(s).objectStore(s).getAll(); q.onsuccess = () => res(q.result || []); q.onerror = () => res([]); });
    const out = { projects: await all('projects'), chats: await all('chats'), files: await all('files') };
    idb.close();
    return out;
  } catch { return null; }
}

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
