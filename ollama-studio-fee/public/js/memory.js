// Memory: long-term facts about Fee, per space. See, add, edit, switch off, delete, and import (e.g. a Claude export).
import { icon } from './icons.js';
import { uid } from './db.js';
import { $, $$, esc, toast, modal, confirmModal, timeAgo } from './ui.js';
import { S, A, save, remove, spaces, getSpace, inSpace } from './state.js';

const CATEGORIES = ['About me', 'Preferences', 'People', 'Work', 'Places', 'Health', 'Other'];
export const memories = (sid = S.spaceId) => S.memories.filter(m => (m.spaceId || 'personal') === sid || m.spaceId === 'all');
export const memoryOn = (sid = S.spaceId) => !getSpace(sid)?.memoryOff;
const sourceLabel = (m) => ({ manual: 'added by you', chat: 'from a chat', 'import:claude': 'imported from Claude', import: 'imported' }[m.source] || m.source || '');

/** Text added to the assistant's instructions for a chat in this space. */
export function memoryContext(sid) {
  if (!memoryOn(sid)) return '';
  const list = memories(sid).filter(m => m.enabled !== false);
  if (!list.length) return '';
  let out = '', n = 0;
  for (const m of list.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.updatedAt || 0) - (a.updatedAt || 0))) {
    const line = `- ${m.category && m.category !== 'Other' ? `[${m.category}] ` : ''}${m.text}\n`;
    if (out.length + line.length > 8000) break;
    out += line; n++;
  }
  return `Things I remember about the user (saved memories — use them when relevant, don't recite them):\n${out}${n < list.length ? `(${list.length - n} more not shown)\n` : ''}`;
}

/* ---------------------------------------------------------------- page */
export function renderMemory(v) {
  const sp = getSpace();
  const list = memories();
  const q = (S.filters['mem@' + S.spaceId] || '').toLowerCase();
  const shown = list.filter(m => !q || (m.text + ' ' + (m.category || '')).toLowerCase().includes(q));
  const groups = {};
  for (const m of shown) (groups[m.category || 'Other'] ||= []).push(m);
  v.innerHTML = `<div class="page"><div class="page-inner" style="max-width:900px">
    <div class="page-head"><div><h1>Memory</h1><div class="muted" style="margin-top:6px">What the assistant remembers about you in <b>${esc(sp.name)}</b>. Each space has its own memory. Only switched-on memories are used in chats.</div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-import>${icon('upload', 15)}Import (Claude export…)</button><button class="btn primary" data-add>${icon('plus', 16)}Add memory</button></div></div>
    <div class="mem-switch side-card"><label class="switch"><input type="checkbox" data-on ${memoryOn() ? 'checked' : ''}><span></span></label>
      <div><b>Use memory in ${esc(sp.name)}</b><div class="muted" style="font-size:13px">${memoryOn() ? `${list.filter(m => m.enabled !== false).length} of ${list.length} memories are given to the assistant in every chat of this space.` : 'Off: the assistant ignores all memories in this space (they are kept).'}</div></div></div>
    <label class="searchbox">${icon('search', 16)}<input type="text" data-q placeholder="Search memories…" value="${esc(q)}"></label>
    ${Object.keys(groups).sort((a, b) => CATEGORIES.indexOf(a) - CATEGORIES.indexOf(b)).map(cat => `<div class="section-title">${esc(cat)} <span class="muted">${groups[cat].length}</span></div>
      <div class="list">${groups[cat].map(m => `<div class="list-row mem-row ${m.enabled === false ? 'mem-off' : ''}" data-id="${m.id}">
        <label class="switch" title="Use this memory"><input type="checkbox" data-en ${m.enabled !== false ? 'checked' : ''}><span></span></label>
        <div class="main"><div class="title mem-text">${esc(m.text)}</div><div class="sub">${esc(sourceLabel(m))} · ${timeAgo(m.updatedAt || m.createdAt)}${m.spaceId === 'all' ? ' · all spaces' : ''}</div></div>
        <button class="icon-btn" data-edit title="Edit">${icon('edit', 16)}</button><button class="icon-btn" data-del title="Delete">${icon('trash', 16)}</button></div>`).join('')}</div>`).join('')
      || `<div class="empty">${list.length ? 'No memories match.' : 'No memories yet. Add facts like “I prefer morning meetings” or “My accountant is Sam Lee”, import your Claude memory, or type <code>/remember …</code> in a chat.'}</div>`}
    ${list.length ? `<div style="margin-top:18px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" data-export>${icon('download', 13)}Export this space's memories</button><button class="btn sm danger" data-clear>${icon('trash', 13)}Delete all memories in ${esc(sp.name)}</button></div>` : ''}
  </div></div>`;
  $('[data-on]', v).onchange = async (e) => { const s = { ...getSpace(), memoryOff: !e.target.checked }; await save('spaces', s); A.render(); };
  const qi = $('[data-q]', v);
  qi.oninput = () => { S.filters['mem@' + S.spaceId] = qi.value; A.render(); const n = $('[data-q]'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); };
  $('[data-add]', v).onclick = () => editMemory(null);
  $('[data-import]', v).onclick = () => importMemories();
  for (const r of $$('.mem-row', v)) {
    const m = S.memories.find(x => x.id === r.dataset.id);
    $('[data-en]', r).onchange = async (e) => { m.enabled = e.target.checked; await save('memories', m); A.render(); };
    $('[data-edit]', r).onclick = () => editMemory(m);
    $('.main', r).onclick = () => editMemory(m);
    $('[data-del]', r).onclick = async () => { if (await confirmModal('Delete this memory?', esc(m.text))) { await remove('memories', m.id); A.render(); } };
  }
  $('[data-export]', v)?.addEventListener('click', () => {
    const md = `# Fee Studio memories — ${sp.name}\n\n` + Object.entries(groups).map(([c, l]) => `## ${c}\n${l.map(m => `- ${m.text}`).join('\n')}`).join('\n\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' })); a.download = `memories-${sp.id}.md`; a.click();
  });
  $('[data-clear]', v)?.addEventListener('click', async () => {
    if (!(await confirmModal(`Delete all ${list.length} memories in ${esc(sp.name)}?`, 'This cannot be undone (your daily backup still has them).', 'Delete all', { danger: true }))) return;
    for (const m of list.filter(m => m.spaceId !== 'all')) await remove('memories', m.id);
    A.render();
  });
}

export function editMemory(m, preset = {}) {
  const isNew = !m;
  m ||= { id: uid(), text: '', category: 'Other', enabled: true, source: 'manual', spaceId: S.spaceId, ...preset };
  return new Promise((resolve) => {
    let done = false;
    const md = modal({
      title: isNew ? 'Add a memory' : 'Edit memory',
      body: `<div class="field"><label>What should the assistant remember?</label><textarea name="text" style="min-height:90px" placeholder="e.g. I'm vegetarian. / My accountant is Sam Lee (sam@lee-cpa.ca).">${esc(m.text)}</textarea><div class="help">One fact per memory works best.</div></div>
        <div class="field-row"><div class="field"><label>Category</label><select name="category">${CATEGORIES.map(c => `<option ${c === (m.category || 'Other') ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
          <div class="field"><label>Space</label><select name="spaceId">${spaces().map(s => `<option value="${s.id}" ${s.id === m.spaceId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}<option value="all" ${m.spaceId === 'all' ? 'selected' : ''}>Every space</option></select></div></div>
        <label class="check"><input type="checkbox" name="enabled" ${m.enabled !== false ? 'checked' : ''}>Use this memory in chats</label>`,
      actions: [{ label: 'Cancel' }, { label: 'Save', primary: true, onClick: async (el) => {
        const g = (n) => $(`[name=${n}]`, el);
        const text = g('text').value.trim();
        if (!text) { toast('Write the memory first'); return false; }
        Object.assign(m, { text, category: g('category').value, spaceId: g('spaceId').value, enabled: g('enabled').checked });
        await save('memories', m); done = true; resolve(m);
        if (S.view === 'memory') A.render(); else toast('Remembered', '', { label: 'Memory', onClick: () => A.navigate('#/memory') });
      } }],
    });
    md.onClose = () => { if (!done) resolve(null); };
  });
}

/* ---------------------------------------------------------------- import */
const loadJSZip = () => window.JSZip ? Promise.resolve() : new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'vendor/jszip.min.js'; s.onload = res; s.onerror = () => rej(new Error('Could not load the zip reader')); document.head.appendChild(s); });
const guessCategory = (heading, text) => {
  const h = `${heading} ${text}`.toLowerCase();
  if (/prefer|like|favou?rite|always|never|style|tone/.test(h)) return 'Preferences';
  if (/work|business|job|client|company|career|professional/.test(heading.toLowerCase())) return 'Work';
  if (/personal|about|background|history|identity/.test(heading.toLowerCase())) return 'About me';
  if (/wife|husband|partner|son|daughter|mother|father|friend|colleague|accountant|doctor|\bmy [a-z]+ is [A-Z]/.test(text)) return 'People';
  if (/health|allerg|diet|vegetarian|medic/.test(h)) return 'Health';
  if (/live|lives|city|home|travel|moved to/.test(h)) return 'Places';
  return 'Other';
};
const guessSpace = (heading, text) => /work|business|client|company|professional|invoice/i.test(heading) ? 'business' : /personal|family|health|home/i.test(heading) ? 'personal' : S.spaceId;

/** Turn Markdown / plain text into one fact per line or sentence, keeping the heading it was under. */
export function factsFromText(text, origin = 'import') {
  const out = [];
  let heading = '';
  for (let raw of String(text).replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const h = line.match(/^(#{1,6}\s+(.+)|\*\*([^*]+)\*\*:?$|__([^_]+)__:?$)/);
    if (h) { heading = (h[2] || h[3] || h[4] || '').replace(/[*_:#]/g, '').trim(); continue; }
    let body = line.replace(/^([-*+•]|\d+[.)])\s+/, '').replace(/\*\*/g, '').trim();
    const isBullet = body !== line.replace(/\*\*/g, '').trim();
    const parts = isBullet || body.length < 220 ? [body] : body.split(/(?<=[.!?])\s+(?=[A-Z"“])/);
    for (const p of parts) {
      const t = p.trim();
      if (t.length < 4 || /^(none|n\/a)\.?$/i.test(t)) continue;
      out.push({ text: t, category: guessCategory(heading, t), spaceId: guessSpace(heading, t), heading, origin });
    }
  }
  return out;
}
/** Walk any JSON and pull memory text out of it (Claude's memories.json, or simple lists). */
export function factsFromJSON(data) {
  const out = [];
  const walk = (v, key = '', path = '') => {
    if (typeof v === 'string') {
      if (/^(uuid|id|.*_uuid|.*_id|created_at|updated_at|email|email_address|full_name|name)$/i.test(key) || v.length < 4) return; // metadata fields
      if (/^[0-9a-f-]{16,}$/i.test(v) || /^\d{4}-\d\d-\d\d(T|$)/.test(v) || /^\S+@\S+$/.test(v)) return; // ids, dates, emails
      const label = /project/i.test(path) ? 'Project memory' : '';
      for (const f of factsFromText(v)) out.push({ ...f, heading: f.heading || label || key });
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, key, path));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k, path + '/' + k);
  };
  walk(data);
  return out;
}
async function readImport(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.zip')) {
    await loadJSZip();
    const zip = await JSZip.loadAsync(file);
    const entries = Object.values(zip.files).filter(f => !f.dir && /memor/i.test(f.name) && /\.(json|md|txt)$/i.test(f.name));
    if (!entries.length) throw new Error('No memory file found in this zip (looked for a file with "memor" in its name, such as memories.json).');
    const facts = [];
    for (const e of entries) { const t = await e.async('string'); facts.push(...(e.name.endsWith('.json') ? factsFromJSON(JSON.parse(t)) : factsFromText(t))); }
    return facts;
  }
  const text = await file.text();
  if (name.endsWith('.json') || /^\s*[[{]/.test(text)) { try { return factsFromJSON(JSON.parse(text)); } catch { /* fall back to text */ } }
  return factsFromText(text);
}

export function importMemories() {
  modal({
    title: 'Import memories', wide: true,
    body: `<p style="margin-top:0">Bring in what another assistant remembers about you. Nothing is saved until you review it.</p>
      <div class="side-card"><h4>From Claude</h4><ol style="margin:0;padding-left:18px;font-size:13.5px;line-height:1.7">
        <li><b>Easiest:</b> in Claude, open the Memory section of Settings and copy what it shows, or ask Claude: “Write out everything you remember about me as a bulleted list”. Paste it below.</li>
        <li><b>Or the full export:</b> Claude → <i>Settings → Privacy → Export data</i>. You get an email with a .zip; choose that .zip (or the <code>memories.json</code> inside it) with the button below. Fee Studio only reads the memory file; conversations are ignored.</li></ol></div>
      <div class="field"><label>Paste memory text</label><textarea data-paste style="min-height:140px" placeholder="**Work context**\nFee runs a consulting business…\n\n- Prefers morning meetings\n- Accountant: Sam Lee"></textarea></div>
      <button class="btn" data-file>${icon('upload', 14)}Choose a file (.zip, .json, .md, .txt)</button>`,
    actions: [{ label: 'Cancel' }, { label: 'Review pasted text', primary: true, onClick: (el) => {
      const t = $('[data-paste]', el).value.trim();
      if (!t) { toast('Paste some text, or choose a file'); return false; }
      reviewImport(factsFromText(t), 'pasted text');
    } }],
    onMount: (el, close) => {
      $('[data-file]', el).onclick = () => A.pickFiles(async ([f]) => {
        try { const facts = await readImport(f); close(); reviewImport(facts, f.name); }
        catch (e) { toast('Could not read that file: ' + e.message, 'err'); }
      });
    },
  });
}
function reviewImport(facts, label) {
  const existing = new Set(S.memories.map(m => m.text.toLowerCase()));
  const seen = new Set();
  facts = facts.filter(f => { const k = f.text.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
  const dupes = facts.filter(f => existing.has(f.text.toLowerCase())).length;
  facts = facts.filter(f => !existing.has(f.text.toLowerCase()));
  if (!facts.length) return toast(dupes ? 'Everything in that file is already in your memory.' : 'No memories found in that file.', dupes ? '' : 'err');
  const spaceOpts = (sel) => spaces().map(s => `<option value="${s.id}" ${s.id === sel ? 'selected' : ''}>${esc(s.name)}</option>`).join('') + `<option value="all" ${sel === 'all' ? 'selected' : ''}>Every space</option>`;
  modal({
    title: `Review ${facts.length} memories`, wide: true, cls: 'mem-review',
    body: `<p class="muted" style="margin-top:0">From ${esc(label)}${dupes ? ` · ${dupes} already known were skipped` : ''}. Untick anything you don't want, fix the wording, and check the space each one goes to.</p>
      <div style="display:flex;gap:8px;margin-bottom:8px;flex-wrap:wrap"><button class="btn sm" data-all>Tick all</button><button class="btn sm" data-none>Untick all</button>
        <span style="flex:1"></span><label class="muted" style="font-size:13px">Put all in: <select data-allspace><option value="">(keep suggestions)</option>${spaceOpts('')}</select></label></div>
      <div class="review-list mem-review-list">${facts.map((f, i) => `<div class="mem-rev" data-i="${i}"><input type="checkbox" checked data-k="on">
        <textarea data-k="text" rows="${Math.min(4, Math.ceil(f.text.length / 70))}">${esc(f.text)}</textarea>
        <select data-k="category">${CATEGORIES.map(c => `<option ${c === f.category ? 'selected' : ''}>${c}</option>`).join('')}</select>
        <select data-k="spaceId">${spaceOpts(f.spaceId)}</select></div>`).join('')}</div>`,
    onMount: (el) => {
      $('[data-all]', el).onclick = () => $$('[data-k=on]', el).forEach(c => { c.checked = true; });
      $('[data-none]', el).onclick = () => $$('[data-k=on]', el).forEach(c => { c.checked = false; });
      $('[data-allspace]', el).onchange = (e) => { if (e.target.value) $$('[data-k=spaceId]', el).forEach(s => { s.value = e.target.value; }); };
    },
    actions: [{ label: 'Cancel' }, { label: 'Import selected', primary: true, onClick: async (el) => {
      let n = 0;
      for (const r of $$('.mem-rev', el)) {
        const g = (k) => $(`[data-k=${k}]`, r);
        if (!g('on').checked || !g('text').value.trim()) continue;
        await save('memories', { id: uid(), text: g('text').value.trim(), category: g('category').value, spaceId: g('spaceId').value, enabled: true, source: /claude|memor/i.test(label) || label === 'pasted text' ? 'import:claude' : 'import' });
        n++;
      }
      toast(`${n} memor${n === 1 ? 'y' : 'ies'} imported`);
      A.navigate('#/memory');
    } }],
  });
}

/** Used by the assistant's "remember" tool (after the user approves). */
export async function rememberFromChat(text, chat) {
  const m = await save('memories', { id: uid(), text: String(text).trim().slice(0, 500), category: guessCategory('', text), spaceId: chat?.spaceId || S.spaceId, enabled: true, source: 'chat', chatId: chat?.id || null });
  return `Remembered: "${m.text}" (${getSpace(m.spaceId).name} space).`;
}
