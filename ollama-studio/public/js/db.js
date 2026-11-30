// Tiny IndexedDB wrapper: stores projects, chats and files locally in the browser.
const DB_NAME = 'ollama-studio';
const STORES = ['projects', 'chats', 'files'];
let dbPromise;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function run(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const r = fn(t.objectStore(store));
    t.oncomplete = () => resolve(r ? r.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const db = {
  get: (store, id) => run(store, 'readonly', s => s.get(id)),
  all: (store) => run(store, 'readonly', s => s.getAll()),
  put: (store, obj) => run(store, 'readwrite', s => s.put(obj)),
  del: (store, id) => run(store, 'readwrite', s => s.delete(id)),
  clear: (store) => run(store, 'readwrite', s => s.clear()),
};

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
