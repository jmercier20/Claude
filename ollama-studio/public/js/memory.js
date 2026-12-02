// Memory: facts the assistant remembers about you (per space). You approve every new memory and can edit or delete any.
import { icon } from './icons.js';
import { $, $$, esc, toast, confirmModal, promptModal, timeAgo } from './ui.js';
import { S, A, save, create, live, getSpace, settings, saveSettings } from './state.js';

export const memories = () => live('memories').filter(m => m.enabled !== false);
export function memoryContext() {
  if (settings.memoryOff) return '';
  const list = memories();
  if (!list.length) return '';
  return `Things the user asked you to remember (use them when relevant, don't repeat them back unprompted):\n${list.map(m => `- ${m.text}`).join('\n')}`;
}
export async function addMemory(text, source = null) {
  return create('memories', { text: String(text).trim().slice(0, 500), enabled: true, source });
}

export function renderMemory(v) {
  const sp = getSpace();
  const list = live('memories').sort((a, b) => b.createdAt - a.createdAt);
  v.innerHTML = `<div class="page"><div class="page-inner" style="max-width:820px">
    <div class="page-head"><div><h1>Memory <span class="space-chip" style="--sc:${esc(sp.color)};font-size:14px;vertical-align:middle">${esc(sp.name)}</span></h1>
      <div class="muted" style="margin-top:6px;max-width:640px">Facts the assistant keeps in mind in every chat of this space: your preferences, people, recurring details. The assistant can suggest a memory, and it is only saved after you approve. Nothing here leaves this computer.</div></div>
      <button class="btn primary" data-add>${icon('plus', 16)}Add memory</button></div>
    <label class="check" style="margin-bottom:14px"><input type="checkbox" data-off ${settings.memoryOff ? '' : 'checked'}>Use memory in chats</label>
    <div class="list">${list.map(m => `<div class="list-row mem-row ${m.enabled === false ? 'archived' : ''}" data-id="${m.id}">
        <div class="fi">${icon('brain', 18)}</div><div class="main"><div class="title" style="white-space:normal">${esc(m.text)}</div>
        <div class="sub">${m.source?.type === 'chat' ? 'Suggested in a chat · ' : ''}${timeAgo(m.createdAt)}${m.enabled === false ? ' · paused' : ''}</div></div>
        <label class="switch" title="Use this memory"><input type="checkbox" data-en ${m.enabled !== false ? 'checked' : ''}><span></span></label>
        <button class="icon-btn" data-edit title="Edit">${icon('edit', 16)}</button><button class="icon-btn" data-del title="Delete">${icon('trash', 16)}</button></div>`).join('') || `<div class="empty">Nothing remembered yet in ${esc(sp.name)}.<br>Try telling the assistant “remember that I prefer short answers” (with the Memory connector on), or add one here.</div>`}</div></div></div>`;
  $('[data-add]', v).onclick = async () => { const t = await promptModal('Add a memory', 'What should the assistant remember?', '', { placeholder: 'e.g. My company is Acme Inc., fiscal year starts in April' }); if (t?.trim()) { await addMemory(t); A.render(); } };
  $('[data-off]', v).onchange = (e) => { settings.memoryOff = !e.target.checked; saveSettings(); };
  for (const r of $$('.mem-row', v)) {
    const m = S.memories.find(x => x.id === r.dataset.id);
    $('[data-en]', r).onchange = async (e) => { m.enabled = e.target.checked; await save('memories', m); A.render(); };
    $('[data-edit]', r).onclick = async () => { const t = await promptModal('Edit memory', 'Memory', m.text); if (t?.trim()) { m.text = t.trim(); await save('memories', m); A.render(); } };
    $('[data-del]', r).onclick = async () => { if (await confirmModal('Delete memory?', esc(m.text))) { S.memories = S.memories.filter(x => x !== m); await A.removeRec('memories', m.id); A.render(); } };
  }
}
