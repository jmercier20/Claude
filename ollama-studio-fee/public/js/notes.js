// Notes: a Markdown notebook with folders, tags and links to projects.
import { icon } from './icons.js';
import { $, $$, esc, toast, renderMD, openMenu, download, confirmModal } from './ui.js';
import { S, A, save, create, getRec, live, getProject } from './state.js';
import { rowHTML, bindRows, filterBarHTML, bindFilterBar, filterToQuery, matches, organizeItems, tagChip, folderPath, chooseFolder, editTags, isFav } from './org.js';

export async function newNote(fields = {}, { open = true } = {}) {
  const n = await create('notes', { title: '', body: '', folderId: S.draftFolderId || null, ...fields });
  if (open) A.navigate('#/note/' + n.id);
  return n;
}
/** One click: turn an assistant answer into a note. */
export async function noteFromAnswer(chat, msg, content) {
  const firstLine = content.split('\n').find(l => l.trim())?.replace(/^#+\s*|[*_`]/g, '').slice(0, 80) || chat.title;
  const n = await newNote({ title: firstLine, body: content, projectId: chat.projectId || null, folderId: chat.folderId || null, tags: [...(chat.tags || [])], source: { type: 'chat', id: chat.id, messageId: msg.id } }, { open: false });
  toast('Saved as a note', '', { label: 'Open', onClick: () => A.navigate('#/note/' + n.id) });
  return n;
}

export function renderNotes(v) {
  const key = 'notes';
  v.innerHTML = `<div class="page"><div class="page-inner" style="max-width:900px">
    <div class="page-head"><div><h1>Notes</h1><div class="muted" style="margin-top:6px">Markdown notes for this space. File them in folders, tag them, link them to projects.</div></div>
      <div style="display:flex;gap:8px"><button class="btn" data-tpl>${icon('layout', 15)}From template</button><button class="btn primary" data-new>${icon('plus', 16)}New note</button></div></div>
    ${filterBarHTML(key, 'Search notes…')}<div class="list"></div></div></div>`;
  const list = $('.list', v);
  const draw = () => {
    const q = filterToQuery(key);
    const rows = live('notes').concat(q.archived === 'only' ? S.notes.filter(n => n.archived) : []).filter(n => matches('notes', n, q))
      .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.updatedAt - a.updatedAt);
    list.innerHTML = rows.map(n => rowHTML('notes', n)).join('') || `<div class="empty">${S.notes.length ? 'No notes match.' : 'No notes yet. Create one, or click “Save as note” under any answer in a chat.'}</div>`;
    bindRows(list);
  };
  bindFilterBar(v, key, draw, { types: ['notes'] });
  $('[data-new]', v).onclick = () => newNote();
  $('[data-tpl]', v).onclick = (e) => A.templateMenu(e.currentTarget, 'note');
  draw();
}

let saveTimer = null;
export function renderNote(v) {
  const n = getRec('notes', S.itemId);
  if (!n) return A.navigate('#/notes');
  A.ensureSpace(n);
  const mode = localStorage.getItem('fs.noteMode') || 'split';
  const p = getProject(n.projectId);
  const path = n.folderId ? folderPath(n.folderId) : [];
  v.innerHTML = `<div class="page note-page"><div class="page-inner" style="max-width:${mode === 'split' ? 1200 : 860}px">
    <button class="back" data-back>${icon('right', 15)}Notes</button>
    <div class="note-head"><input class="note-title" placeholder="Untitled note" value="${esc(n.title)}">
      <div class="seg">${['edit', 'split', 'read'].map(m => `<button data-mode="${m}" class="${m === mode ? 'on' : ''}">${{ edit: 'Write', split: 'Split', read: 'Read' }[m]}</button>`).join('')}</div>
      <button class="icon-btn" data-ask title="Ask the assistant about this note">${icon('chat')}</button>
      <button class="icon-btn" data-menu title="More">${icon('dots')}</button></div>
    <div class="note-meta">
      <button class="chip" data-folder>${icon('folder', 13)}${path.length ? esc(path.map(f => f.name).join(' / ')) : 'No folder'}</button>
      <button class="chip" data-project>${icon('folder', 13)}${p ? 'Project: ' + esc(p.name) : 'Link to project'}</button>
      <button class="chip" data-tags>${icon('tag', 13)}${(n.tags || []).length ? n.tags.map(t => tagChip(t)).join('') : 'Add tags'}</button>
      ${isFav(n) ? `<span class="chip active">${icon('starfill', 13)}Favorite</span>` : ''}
      ${n.source?.type === 'chat' && getRec('chats', n.source.id) ? `<a class="chip" href="#/chat/${n.source.id}">${icon('chat', 13)}From chat</a>` : ''}
      <span class="muted" style="font-size:12px;margin-left:auto" data-saved>Saved ${new Date(n.updatedAt).toLocaleString()}</span></div>
    <div class="note-body mode-${mode}"><textarea class="note-src" placeholder="Write in Markdown… (# heading, **bold**, - list, - [ ] checkbox)">${esc(n.body)}</textarea><div class="note-preview md"></div></div>
  </div></div>`;
  const ta = $('.note-src', v), pv = $('.note-preview', v), title = $('.note-title', v);
  const preview = () => { pv.innerHTML = renderMD(ta.value) || '<p class="muted">Nothing yet.</p>'; for (const a of $$('a', pv)) { a.target = '_blank'; a.rel = 'noopener'; } };
  const persist = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      n.title = title.value; n.body = ta.value; await save('notes', n);
      const s = $('[data-saved]', v); if (s) s.textContent = 'Saved just now';
      A.renderSidebar();
    }, 500);
  };
  ta.oninput = () => { preview(); persist(); };
  title.oninput = persist;
  ta.onkeydown = (e) => { if (e.key === 'Tab') { e.preventDefault(); ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end'); } };
  // clicking a checkbox in the preview ticks it in the source
  pv.addEventListener('click', (e) => {
    if (e.target.matches('input[type=checkbox]')) {
      const idx = $$('input[type=checkbox]', pv).indexOf(e.target); let k = -1;
      ta.value = ta.value.replace(/^(\s*[-*+] \[)( |x|X)(\])/gm, (m0, a, c, b) => (++k === idx ? a + (c === ' ' ? 'x' : ' ') + b : m0));
      preview(); persist();
    }
  });
  preview();
  if (!n.title && !n.body) setTimeout(() => title.focus(), 30);
  $('[data-back]', v).onclick = () => history.length > 1 ? history.back() : A.navigate('#/notes');
  for (const b of $$('[data-mode]', v)) b.onclick = () => { localStorage.setItem('fs.noteMode', b.dataset.mode); A.render(); };
  $('[data-folder]', v).onclick = async () => { const fid = await chooseFolder(); if (fid !== null) { n.folderId = fid || null; await save('notes', n); A.render(); } };
  $('[data-tags]', v).onclick = () => editTags('notes', [n]);
  $('[data-project]', v).onclick = (e) => openMenu(e.currentTarget, [{ label: 'No project', sel: !n.projectId, onClick: async () => { n.projectId = null; await save('notes', n); A.render(); } },
    ...live('projects').map(pr => ({ icon: 'folder', label: pr.name, sel: n.projectId === pr.id, onClick: async () => { n.projectId = pr.id; await save('notes', n); A.render(); } }))]);
  $('[data-ask]', v).onclick = () => A.askAbout('note', n);
  $('[data-menu]', v).onclick = (e) => openMenu(e.currentTarget, [
    { icon: 'download', label: 'Download as Markdown', onClick: () => download((n.title || 'note').replace(/[^\w\- ]+/g, '') + '.md', `# ${n.title}\n\n${n.body}`, 'text/markdown') },
    { icon: 'task', label: 'Turn checkboxes into tasks', onClick: () => A.tasksFromChecklist(n) },
    { icon: 'layout', label: 'Save as template', onClick: () => A.saveAsTemplate('note', n.title, n.body) },
    'sep', ...organizeItems('notes', [n], e.currentTarget), 'sep',
    { icon: 'trash', label: 'Delete note', danger: true, onClick: () => A.deleteItems('notes', [n]) },
  ], { align: 'right' });
}

export async function deleteNotes(items) {
  if (!(await confirmModal(items.length > 1 ? `Delete ${items.length} notes?` : 'Delete note?', items.length > 1 ? 'These notes will be permanently deleted.' : `“${esc(items[0].title || 'Untitled note')}” will be permanently deleted.`))) return false;
  for (const n of items) { S.notes = S.notes.filter(x => x !== n); await A.removeRec('notes', n.id); }
  return true;
}
