// Command palette (Ctrl+K): jump anywhere, run commands, and search everything in the space.
import { icon } from './icons.js';
import { $, $$, esc } from './ui.js';
import { S, A, getRec, spaces, getSpace } from './state.js';
import { TYPES, parseQuery, runQuery, titleOf, folders, smartFolders, BUILTIN_SMART, switchSpace, describeQuery } from './org.js';

let open = null;
export function openPalette(initial = '') {
  if (open) { open.input.focus(); return; }
  const back = document.createElement('div');
  back.className = 'modal-back palette-back';
  back.innerHTML = `<div class="palette"><div class="pal-in">${icon('search', 18)}<input type="text" placeholder="Search or type a command…  (#tag, in:all, type:note, days:30)" value="${esc(initial)}"><kbd>Esc</kbd></div><div class="pal-list"></div>
    <div class="pal-foot">↑↓ move · Enter open · <b>in:all</b> searches every space · <a href="#" data-help>search tips</a></div></div>`;
  $('#modal-root').appendChild(back);
  const input = $('input', back), list = $('.pal-list', back);
  input.focus();
  let items = [], idx = 0, serverHits = [], timer = null, lastQ = null;
  const close = () => { back.remove(); open = null; document.removeEventListener('keydown', key, true); };
  open = { input, close };

  const commands = () => [
    { icon: 'chat', label: 'New chat', hint: 'Ctrl+Shift+O', run: () => { S.draft = ''; A.navigate('#/new'); } },
    { icon: 'note', label: 'New note', run: () => A.newNote() },
    { icon: 'task', label: 'New task', run: () => A.newTask() },
    { icon: 'folder', label: 'New project', run: () => A.createProjectFlow() },
    { icon: 'folderplus', label: 'New folder', run: () => A.createFolder() },
    { icon: 'smart', label: 'New smart folder', run: () => A.editSmartFolder() },
    { icon: 'bot', label: 'New assistant', run: () => A.editAssistant() },
    { icon: 'slash', label: 'New prompt', run: () => A.editPrompt() },
    ...['chats', 'projects', 'notes', 'tasks', 'files', 'assistants', 'prompts', 'templates', 'models', 'connectors'].map(v => ({ icon: { chats: 'chat', projects: 'folder', notes: 'note', tasks: 'task', files: 'files', assistants: 'bot', prompts: 'slash', templates: 'layout', models: 'cpu', connectors: 'plug' }[v], label: 'Go to ' + v[0].toUpperCase() + v.slice(1), run: () => A.navigate('#/' + v) })),
    ...spaces().filter(s => s.id !== S.spaceId).map(s => ({ dot: s.color, label: `Switch to ${s.name}`, run: () => switchSpace(s.id) })),
    { icon: 'mail', label: 'Outlook mail', run: () => { localStorage.setItem('fs.ms.tab', 'mail'); A.navigate('#/microsoft'); } },
    { icon: 'calendar', label: 'Outlook calendar', run: () => { localStorage.setItem('fs.ms.tab', 'calendar'); A.navigate('#/microsoft'); } },
    { icon: 'headphones', label: 'Teams meetings', run: () => { localStorage.setItem('fs.ms.tab', 'teams'); A.navigate('#/microsoft'); } },
    { icon: 'bulb', label: 'Memory (what the assistant remembers)', run: () => A.navigate('#/memory') },
    { icon: 'globe', label: 'Travel days (Schengen / USA)', run: () => A.navigate('#/travel') },
    { icon: 'settings', label: 'Settings', run: () => A.openSettings() },
    { icon: 'database', label: 'Back up now', run: () => A.backupNow() },
    { icon: 'headphones', label: 'Start voice conversation', run: () => { A.navigate('#/new'); setTimeout(() => A.toggleVoiceMode(), 200); } },
  ];

  const draw = () => {
    const raw = input.value.trim();
    const q = parseQuery(raw);
    const words = q.text.toLowerCase();
    items = [];
    const cmds = commands().filter(c => !raw || (words && c.label.toLowerCase().includes(words) && !q.tags.length));
    if (!raw) items.push(...cmds.slice(0, 7).map(c => ({ ...c, group: 'Commands' })));
    const places = [...folders().map(f => ({ icon: 'folder', label: f.name, sub: 'Folder', run: () => A.navigate('#/folder/' + f.id) })),
      ...[...BUILTIN_SMART, ...smartFolders()].map(s => ({ icon: s.icon || 'smart', label: s.name, sub: 'Smart folder', run: () => A.navigate('#/smart/' + s.id) }))];
    if (raw) {
      items.push(...cmds.slice(0, 4).map(c => ({ ...c, group: 'Commands' })));
      if (words) items.push(...places.filter(p => p.label.toLowerCase().includes(words)).slice(0, 4).map(p => ({ ...p, group: 'Places' })));
      const local = runQuery(q).slice(0, 14);
      const seen = new Set(local.map(r => r.store + r.x.id));
      items.push(...local.map(r => resultItem(r.store, r.x, null)));
      for (const h of serverHits) if (!seen.has(h.store + h.id) && getRec(h.store, h.id)) items.push(resultItem(h.store, getRec(h.store, h.id), h.snippet));
      items.push({ icon: 'search', label: `Search everything for “${raw}”`, sub: describeQuery(q), group: 'Search', run: () => A.navigate('#/search/' + encodeURIComponent(raw)) });
    } else {
      const recent = ['chats', 'notes', 'projects'].flatMap(s => S[s].filter(x => (x.spaceId || 'personal') === S.spaceId && !x.archived).map(x => ({ store: s, x })))
        .sort((a, b) => (b.x.updatedAt || 0) - (a.x.updatedAt || 0)).slice(0, 6);
      items.push(...recent.map(r => ({ ...resultItem(r.store, r.x, null), group: 'Recent' })));
    }
    idx = Math.min(idx, Math.max(0, items.length - 1));
    let g = null;
    list.innerHTML = items.map((it, i) => {
      const head = it.group !== g ? `<div class="pal-group">${esc(it.group)}</div>` : ''; g = it.group;
      return `${head}<button class="pal-item ${i === idx ? 'focus' : ''}" data-i="${i}">${it.dot ? `<span class="dot" style="background:${esc(it.dot)}"></span>` : icon(it.icon || 'file', 16)}
        <div class="pal-main"><div class="pal-t">${esc(it.label)}${it.space ? `<span class="space-chip" style="--sc:${esc(it.space.color)}">${esc(it.space.name)}</span>` : ''}</div>${it.sub ? `<div class="pal-s">${it.snippet ? it.sub : esc(it.sub)}</div>` : ''}</div>${it.hint ? `<kbd>${esc(it.hint)}</kbd>` : ''}</button>`;
    }).join('') || '<div class="empty" style="padding:20px">Nothing found</div>';
    for (const b of $$('.pal-item', list)) { b.onmousemove = () => { if (idx !== +b.dataset.i) { idx = +b.dataset.i; mark(); } }; b.onclick = () => run(items[+b.dataset.i]); }
    // deep content search on the server (debounced)
    if (raw && q.text && raw !== lastQ) {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        lastQ = raw;
        try {
          const sp = q.space === 'all' ? 'all' : q.space && q.space !== 'current' ? q.space : S.spaceId;
          const r = await fetch(`api/search?q=${encodeURIComponent(q.text)}&space=${encodeURIComponent(sp)}&limit=20${q.types.length ? '&stores=' + q.types.join(',') : ''}`).then(r => r.json());
          if (input.value.trim() === raw) { serverHits = r.results || []; draw(); }
        } catch {}
      }, 180);
    }
  };
  const resultItem = (store, x, snippet) => {
    const sid = x.spaceId || 'personal';
    const snip = snippet ? esc(snippet).replace(/\[\[/g, '<mark>').replace(/\]\]/g, '</mark>') : null;
    return { icon: TYPES[store].icon, label: titleOf(store, x), sub: snip || `${TYPES[store].label}${x.tags?.length ? ' · ' + x.tags.map(t => '#' + t).join(' ') : ''}`, snippet: !!snip,
      space: sid !== S.spaceId ? getSpace(sid) : null, group: 'Results', run: () => { if (sid !== S.spaceId) switchSpace(sid); TYPES[store].open(x); } };
  };
  const mark = () => $$('.pal-item', list).forEach((b, i) => b.classList.toggle('focus', i === idx));
  const run = (it) => { if (!it) return; close(); it.run(); };
  const key = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); idx = Math.min(items.length - 1, idx + 1); mark(); $('.pal-item.focus', list)?.scrollIntoView({ block: 'nearest' }); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); idx = Math.max(0, idx - 1); mark(); $('.pal-item.focus', list)?.scrollIntoView({ block: 'nearest' }); }
    else if (e.key === 'Enter') { e.preventDefault(); run(items[idx]); }
  };
  document.addEventListener('keydown', key, true);
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  $('[data-help]', back).onclick = (e) => { e.preventDefault(); input.value = ''; list.innerHTML = `<div class="pal-help"><b>Search tips</b><ul>
    <li><code>invoice acme</code> — all words must appear (titles and contents)</li><li><code>#client-x</code> — tagged client-x</li>
    <li><code>in:business</code> / <code>in:all</code> — a specific space / every space</li><li><code>type:note</code> <code>type:task</code> <code>type:chat</code> <code>type:file</code> <code>type:project</code></li>
    <li><code>days:30</code> — changed in the last 30 days</li><li><code>is:fav</code> <code>is:pinned</code> <code>is:archived</code> <code>is:open</code> <code>is:done</code></li><li><code>folder:Clients</code> — in a folder (use _ for spaces)</li></ul></div>`; input.focus(); };
  input.oninput = () => { idx = 0; serverHits = []; draw(); };
  draw();
  setTimeout(() => input.focus(), 10);
}
