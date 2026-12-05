// Assistants (personas): name, avatar, instructions, model, knowledge files and connectors. Pick one per chat.
import { icon } from './icons.js';
import { uid } from './db.js';
import { $, $$, esc, toast, modal, confirmModal, openMenu } from './ui.js';
import { S, A, save, getRec, inSpace, getSpace, caps } from './state.js';
import { PLUGINS } from './plugins.js';
import { kindIcon } from './files.js';

export const visibleAssistants = () => S.assistants.filter(a => (a.spaceId === 'all' || inSpace(a)) && !a.archived).sort((a, b) => a.name.localeCompare(b.name));
export const getAssistant = (id) => getRec('assistants', id);
export function avatarHTML(a, size = 22) {
  if (!a) return '';
  if (a.avatar?.startsWith('data:image')) return `<img class="av" src="${esc(a.avatar)}" width="${size}" height="${size}" alt="">`;
  return `<span class="av" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.6)}px;background:${esc(a.color || 'var(--accent-soft)')}">${esc(a.avatar || a.name[0] || '?')}</span>`;
}

export function editAssistant(a) {
  const isNew = !a;
  a = a ? JSON.parse(JSON.stringify(a)) : { id: uid(), name: '', avatar: '🙂', color: '#dbe6d6', description: '', instructions: '', model: '', knowledge: [], connectors: null, spaceId: S.spaceId };
  const models = S.models.filter(m => !caps(m.name).embeddingOnly);
  const files = S.files.filter(f => inSpace(f) && !f.chatId);
  modal({
    title: isNew ? 'New assistant' : `Edit ${a.name}`, wide: true,
    body: `<div class="field-row"><div class="field"><label>Name</label><input type="text" name="name" value="${esc(a.name)}" placeholder="e.g. Bookkeeper"></div>
        <div class="field"><label>Avatar (an emoji or a letter)</label><div style="display:flex;gap:8px;align-items:center"><input type="text" name="avatar" value="${esc(a.avatar?.startsWith('data:') ? '' : a.avatar)}" maxlength="4" style="width:80px">
          <input type="color" name="color" value="${esc(a.color || '#dbe6d6')}" title="Background color" class="color-in"><button class="btn sm" data-img type="button">${icon('upload', 13)}Image</button></div></div></div>
      <div class="field"><label>What is it for? (shown in the picker)</label><input type="text" name="description" value="${esc(a.description)}" placeholder="Answers bookkeeping questions using QuickBooks"></div>
      <div class="field"><label>Instructions</label><textarea name="instructions" style="min-height:150px" placeholder="You are my bookkeeper. Be precise with numbers, always state the period, and flag anything unusual…">${esc(a.instructions)}</textarea></div>
      <div class="field-row"><div class="field"><label>Model</label><select name="model"><option value="">Space default (${esc(getSpace().model || A.settings.model || 'not set')})</option>${models.map(m => `<option ${a.model === m.name ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></div>
        <div class="field"><label>Available in</label><select name="spaceId"><option value="${esc(a.spaceId === 'all' ? S.spaceId : a.spaceId)}">${esc(getSpace(a.spaceId === 'all' ? S.spaceId : a.spaceId).name) } only</option><option value="all" ${a.spaceId === 'all' ? 'selected' : ''}>Every space</option></select></div></div>
      <div class="field"><label>Knowledge files (always given to this assistant)</label><div class="pick-list" style="max-height:160px">${files.map(f => `<label class="check" style="margin:0;padding:4px 6px"><input type="checkbox" data-kf="${f.id}" ${a.knowledge?.includes(f.id) ? 'checked' : ''}>${icon(kindIcon[f.kind] || 'file', 14)}${esc(f.name)}</label>`).join('') || '<div class="muted" style="padding:6px">Upload files on the Files page first.</div>'}</div></div>
      <div class="field"><label>Connectors</label><label class="check"><input type="checkbox" name="ownConn" ${a.connectors ? 'checked' : ''}>Use only these connectors (otherwise: whatever is switched on in the space)</label>
        <div class="conn-picks" ${a.connectors ? '' : 'hidden'}>${PLUGINS.map(p => `<label class="check" style="display:inline-flex;margin-right:14px"><input type="checkbox" data-cn="${p.id}" ${a.connectors?.includes(p.id) ? 'checked' : ''}>${esc(p.name)}</label>`).join('')}</div></div>`,
    onMount: (el) => {
      $('[name=ownConn]', el).onchange = (e) => { $('.conn-picks', el).hidden = !e.target.checked; };
      $('[data-img]', el).onclick = () => A.pickFiles(async ([f]) => {
        const url = URL.createObjectURL(f); const img = new Image(); img.src = url; await img.decode();
        const c = document.createElement('canvas'); c.width = c.height = 96; const s = Math.min(img.width, img.height);
        c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 96, 96);
        a.avatar = c.toDataURL('image/png'); URL.revokeObjectURL(url); toast('Image set — save to keep it');
      });
    },
    actions: [
      ...(!isNew ? [{ label: 'Delete', danger: true, left: true, onClick: async () => { if (await confirmModal('Delete assistant?', `Chats that used “${esc(a.name)}” keep their history.`)) { await A.removeRec('assistants', a.id); A.render(); } } }] : []),
      { label: 'Cancel' },
      { label: 'Save', primary: true, onClick: async (el) => {
        const g = (n) => $(`[name=${n}]`, el);
        if (!g('name').value.trim()) { toast('Give the assistant a name'); return false; }
        const av = g('avatar').value.trim();
        Object.assign(a, {
          name: g('name').value.trim(), description: g('description').value.trim(), instructions: g('instructions').value, model: g('model').value,
          color: g('color').value, spaceId: g('spaceId').value, avatar: av || (a.avatar?.startsWith('data:') ? a.avatar : g('name').value.trim()[0]),
          knowledge: $$('[data-kf]', el).filter(i => i.checked).map(i => i.dataset.kf),
          connectors: g('ownConn').checked ? $$('[data-cn]', el).filter(i => i.checked).map(i => i.dataset.cn) : null,
        });
        await save('assistants', a); A.render();
      } },
    ],
  });
}

export function renderAssistants(v) {
  const list = visibleAssistants();
  v.innerHTML = `<div class="page"><div class="page-inner">
    <div class="page-head"><div><h1>Assistants</h1><div class="muted" style="margin-top:6px">Specialised helpers with their own instructions, model, knowledge and connectors. Pick one when you start a chat.</div></div>
      <button class="btn primary" data-new>${icon('plus', 16)}New assistant</button></div>
    <div class="grid">${list.map(a => `<div class="card asst-card" data-id="${a.id}"><div class="asst-top">${avatarHTML(a, 40)}<div><h3>${esc(a.name)}</h3><div class="muted" style="font-size:12px">${esc(a.model || 'Space default model')}${a.spaceId === 'all' ? ' · all spaces' : ''}</div></div></div>
      <p>${esc(a.description || a.instructions.slice(0, 120) || 'No description')}</p>
      <div class="foot"><button class="btn sm primary" data-chat>${icon('chat', 13)}Chat</button><button class="btn sm" data-edit>${icon('edit', 13)}Edit</button>${a.id === 'as-travel' ? `<button class="btn sm" data-travel>${icon('globe', 13)}Travel days</button>` : ''}</div></div>`).join('')
      || '<div class="empty" style="grid-column:1/-1">No assistants yet.</div>'}</div></div></div>`;
  $('[data-new]', v).onclick = () => editAssistant(null);
  for (const c of $$('.asst-card', v)) {
    const a = getAssistant(c.dataset.id);
    $('[data-edit]', c).onclick = (e) => { e.stopPropagation(); editAssistant(a); };
    $('[data-chat]', c).onclick = (e) => { e.stopPropagation(); A.startWithAssistant(a.id); };
    $('[data-travel]', c)?.addEventListener('click', (e) => { e.stopPropagation(); A.navigate('#/travel'); });
    c.onclick = () => A.startWithAssistant(a.id);
  }
}

/** Composer chip menu to choose the assistant for this chat. */
export function assistantMenu(anchor, currentId, onPick) {
  openMenu(anchor, [
    { header: 'Assistant' },
    { icon: 'sparkle', label: 'Default assistant', sub: 'Your general settings', sel: !currentId, onClick: () => onPick(null) },
    ...visibleAssistants().map(a => ({ html: `${avatarHTML(a, 18)} ${esc(a.name)}`, sub: esc(a.description || ''), sel: currentId === a.id, onClick: () => onPick(a.id) })),
    'sep', { icon: 'settings', label: 'Manage assistants…', onClick: () => A.navigate('#/assistants') },
  ], { above: true });
}
