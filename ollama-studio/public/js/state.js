// App state shared by every module: settings, loaded records, the current space, and save helpers.
import { db, uid } from './db.js';
import { APPEARANCE_DEFAULTS } from './appearance.js';

export const DEFAULTS = {
  baseUrl: 'ollama', model: '', userName: '', systemPrompt: '',
  temperature: 0.7, topP: 0.9, topK: 40, numCtx: 8192, repeatPenalty: 1.1, numPredict: -1, seed: '', keepAlive: '5m',
  think: true, autoTitle: true, maxFileChars: 80000, sendDate: true,
  ttsVoice: '', ttsRate: 1, ttsPitch: 1, ttsAuto: false, bargeIn: 'keyword', sttEngine: 'auto', sttLang: navigator.language || 'en-US',
  ...APPEARANCE_DEFAULTS,
};
const safeJSON = (s) => { try { return JSON.parse(s) || {}; } catch { return {}; } };
export const settings = { ...DEFAULTS, ...safeJSON(localStorage.getItem('fs.settings')) };

/** Hooks filled in by app.js (avoids circular imports). */
export const A = {};
export const saveSettings = () => { localStorage.setItem('fs.settings', JSON.stringify(settings)); A.pushMeta?.('settings'); };

// Every synced collection. Records carry spaceId; missing = 'personal'.
export const COLLECTIONS = ['chats', 'projects', 'files', 'spaces', 'folders', 'tags', 'smartfolders', 'notes', 'tasks', 'prompts', 'assistants', 'templates', 'meetings', 'canvases', 'memories'];
export const S = {
  ...Object.fromEntries(COLLECTIONS.map(c => [c, []])),
  models: [], caps: {}, running: [],
  view: 'chat', chatId: null, projectId: null, draftProjectId: null, draftAssistantId: null, itemId: null,
  pending: [], draft: '', gen: null, editingId: null,
  panelTab: 'files', previewId: null, previewCustom: null,
  voiceMode: false, voiceStatus: '', dictating: false, speakingId: null,
  thinkOpen: new Map(),
  fileFilter: 'all', fileSearch: '', chatSearch: '', connected: null, pulls: {},
  spaceId: localStorage.getItem('fs.space') || 'personal',
  selected: new Set(), // bulk selection on list pages ("store:id")
  filters: {},          // per-page filter state
};

/* ---------------------------------------------------------------- spaces */
export const DEFAULT_SPACES = [
  { id: 'personal', name: 'Personal', color: '#5b8a72', icon: 'home', order: 0, instructions: '', model: '' },
  { id: 'business', name: 'Business', color: '#3b6a9c', icon: 'briefcase', order: 1, instructions: '', model: '' },
];
export const spaceOf = (x) => x?.spaceId || 'personal';
export const inSpace = (x, sid = S.spaceId) => spaceOf(x) === sid || x?.spaceId === 'all';
export const spaces = () => (S.spaces.length ? [...S.spaces] : DEFAULT_SPACES).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
export const getSpace = (id = S.spaceId) => spaces().find(s => s.id === id) || spaces()[0];
export function setSpace(id) {
  S.spaceId = id; localStorage.setItem('fs.space', id);
  S.selected.clear();
  document.documentElement.style.setProperty('--space', getSpace().color);
}

/* ---------------------------------------------------------------- lookups */
export const getChat = (id = S.chatId) => S.chats.find(c => c.id === id);
export const getProject = (id) => S.projects.find(p => p.id === id);
export const getFile = (id) => S.files.find(f => f.id === id) || S.pending.find(f => f.id === id);
export const getRec = (store, id) => S[store]?.find(x => x.id === id);
export const live = (store) => (S[store] || []).filter(x => inSpace(x) && !x.archived);
export const caps = (m) => S.caps[m] || {};

/* ---------------------------------------------------------------- saving */
const clean = (store, obj) => {
  if (store === 'files') { const { processing, ...rest } = obj; return rest; }
  return JSON.parse(JSON.stringify(obj));
};
/** Insert or update a record in memory + on the server. */
export async function save(store, obj, { touch = true } = {}) {
  if (touch) obj.updatedAt = Date.now();
  obj.createdAt ||= Date.now();
  if (!obj.spaceId && !['spaces', 'tags'].includes(store)) obj.spaceId = S.spaceId;
  const list = S[store];
  if (list && !list.includes(obj)) { const i = list.findIndex(x => x.id === obj.id); if (i >= 0) list[i] = obj; else list.push(obj); }
  await db.put(store, clean(store, obj));
  return obj;
}
export async function remove(store, id) {
  if (S[store]) S[store] = S[store].filter(x => x.id !== id);
  await db.del(store, id);
}
export function create(store, fields) {
  return save(store, { id: uid(), spaceId: S.spaceId, tags: [], createdAt: Date.now(), ...fields });
}
