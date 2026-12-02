// Shared UI helpers: DOM shortcuts, toasts, menus, dialogs, markdown.
import { icon } from './icons.js';
import { esc } from './files.js';

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export { esc };

export function toast(msg, type = '', action) {
  const t = document.createElement('div');
  t.className = 'toast ' + type;
  t.textContent = msg;
  if (action) {
    const b = document.createElement('button'); b.className = 'toast-act'; b.textContent = action.label;
    b.onclick = () => { t.remove(); action.onClick(); };
    t.appendChild(b);
  }
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), type === 'err' ? 6000 : action ? 6000 : 2600);
}
export function timeAgo(ts) {
  if (!ts) return '';
  const s = (Date.now() - ts) / 1000;
  if (s < 0) return new Date(ts).toLocaleDateString();
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  if (s < 86400 * 7) return Math.floor(s / 86400) + 'd ago';
  return new Date(ts).toLocaleDateString();
}
export function download(name, content, type = 'text/plain') {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
export async function copyText(text, btn) {
  try { await navigator.clipboard.writeText(text); }
  catch { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
  if (btn) { const old = btn.innerHTML; btn.innerHTML = icon('check', 16); setTimeout(() => (btn.innerHTML = old), 1200); }
}
export const fmtBytes = (b) => b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : (b / 1e6).toFixed(0) + ' MB';
export const slug = (s) => String(s || '').toLowerCase().trim().replace(/^#/, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40);

/* ---------------------------------------------------------------- markdown */
marked.setOptions({ gfm: true, breaks: false });
export const sanitize = (html) => DOMPurify.sanitize(html, { ADD_ATTR: ['target'] });
export const renderMD = (md) => sanitize(marked.parse(md || ''));
export function highlight(code, lang) {
  try { if (lang && hljs.getLanguage(lang)) code.innerHTML = hljs.highlight(code.textContent, { language: lang }).value; else hljs.highlightElement(code); code.classList.add('hljs'); } catch {}
}

/* ---------------------------------------------------------------- menus */
let menuCleanup = null;
export function openMenu(anchor, items, { align = 'left', above = false } = {}) {
  closeMenu();
  const m = $('#menu');
  m.innerHTML = '';
  for (const it of items) {
    if (it === 'sep') { m.insertAdjacentHTML('beforeend', '<div class="sep"></div>'); continue; }
    if (it.header) { m.insertAdjacentHTML('beforeend', `<div class="mlabel">${esc(it.header)}</div>`); continue; }
    const b = document.createElement('button');
    if (it.danger) b.classList.add('danger'); if (it.sel) b.classList.add('sel');
    const lead = it.dot ? `<span class="dot" style="background:${esc(it.dot)}"></span>` : it.icon ? icon(it.icon, 16) : '';
    b.innerHTML = `${lead}<div class="mi-main"><div>${it.html || esc(it.label)}</div>${it.sub ? `<div class="sub">${it.sub}</div>` : ''}</div>${it.sel ? icon('check', 16) : ''}`;
    b.onclick = (e) => { e.stopPropagation(); if (!it.keepOpen) closeMenu(); it.onClick?.(); };
    m.appendChild(b);
  }
  m.hidden = false;
  const r = anchor.getBoundingClientRect(); const mr = m.getBoundingClientRect();
  const left = align === 'right' ? r.right - mr.width : r.left;
  const top = above || r.bottom + mr.height > innerHeight - 8 ? r.top - mr.height - 6 : r.bottom + 6;
  m.style.left = Math.max(8, Math.min(left, innerWidth - mr.width - 8)) + 'px';
  m.style.top = Math.max(8, top) + 'px';
  const off = (e) => { if (!m.contains(e.target)) closeMenu(); };
  setTimeout(() => document.addEventListener('mousedown', off), 0);
  menuCleanup = () => document.removeEventListener('mousedown', off);
}
export function closeMenu() { $('#menu').hidden = true; menuCleanup?.(); menuCleanup = null; }

/* ---------------------------------------------------------------- modals */
export function modal({ title, body, actions = [], wide = false, onMount, cls = '' }) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal ${wide ? 'wide' : ''} ${cls}"><div class="modal-head"><h2>${esc(title)}</h2><button class="icon-btn" data-x title="Close">${icon('x')}</button></div>
    <div class="modal-body">${body}</div>${actions.length ? '<div class="modal-foot"></div>' : ''}</div>`;
  let closed = false;
  const close = () => { if (closed) return; closed = true; back.remove(); document.removeEventListener('keydown', key); onClose?.(); };
  let onClose = null;
  const key = (e) => { if (e.key === 'Escape' && $('#modal-root').lastElementChild === back) close(); };
  document.addEventListener('keydown', key);
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  $('[data-x]', back).onclick = close;
  const foot = $('.modal-foot', back);
  for (const a of actions) {
    const b = document.createElement('button');
    b.className = 'btn ' + (a.primary ? 'primary' : '') + (a.danger ? ' danger' : '');
    b.textContent = a.label;
    if (a.left) b.style.marginRight = 'auto';
    b.onclick = async () => { const r = await a.onClick?.(back); if (r !== false) close(); };
    foot.appendChild(b);
  }
  $('#modal-root').appendChild(back);
  onMount?.(back, close);
  setTimeout(() => $('[autofocus]', back)?.focus() || $('input:not([type=checkbox]):not([type=color]),textarea', back)?.focus(), 30);
  return { el: back, close, set onClose(fn) { onClose = fn; } };
}
/** Modal that resolves with a value (or null when dismissed). */
function resolvingModal(opts, collect) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({ ...opts, actions: opts.actions.map(a => a.ok ? { ...a, onClick: (el) => { const v = collect(el, a); if (v === false) return false; done = true; resolve(v); } } : a) });
    m.onClose = () => { if (!done) resolve(null); };
  });
}
export function promptModal(title, label, value = '', { multiline = false, placeholder = '', ok = 'Save' } = {}) {
  const field = multiline ? `<textarea id="pm" placeholder="${esc(placeholder)}" style="min-height:200px">${esc(value)}</textarea>` : `<input type="text" id="pm" value="${esc(value)}" placeholder="${esc(placeholder)}">`;
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title, body: `<div class="field"><label>${esc(label)}</label>${field}</div>`,
      actions: [{ label: 'Cancel' }, { label: ok, primary: true, onClick: (el) => { done = true; resolve($('#pm', el).value); } }],
      onMount: (el, close) => { if (!multiline) $('#pm', el).addEventListener('keydown', (e) => { if (e.key === 'Enter') { done = true; resolve(e.target.value); close(); } }); },
    });
    m.onClose = () => { if (!done) resolve(null); };
  });
}
export function confirmModal(title, text, ok = 'Delete', { danger = false } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({ title, body: `<div style="margin:4px 0 8px;color:var(--text-2)">${text}</div>`, actions: [{ label: 'Cancel' }, { label: ok, primary: true, danger, onClick: () => { done = true; resolve(true); } }] });
    m.onClose = () => { if (!done) resolve(false); };
  });
}
/**
 * Simple form dialog. fields: [{key,label,type:'text'|'textarea'|'select'|'checkbox'|'date'|'color'|'number', value, options:[[v,l]], placeholder, help}]
 * Resolves with {key: value} or null.
 */
export function formModal(title, fields, { ok = 'Save', wide = false, intro = '' } = {}) {
  const f = (x) => {
    const v = x.value ?? '';
    const ph = esc(x.placeholder || '');
    let input;
    if (x.type === 'textarea') input = `<textarea name="${x.key}" placeholder="${ph}" style="${x.mono ? 'font-family:var(--mono);font-size:13px;' : ''}min-height:${x.rows ? x.rows * 22 : 110}px">${esc(v)}</textarea>`;
    else if (x.type === 'select') input = `<select name="${x.key}">${x.options.map(([ov, ol]) => `<option value="${esc(ov)}" ${String(ov) === String(v) ? 'selected' : ''}>${esc(ol)}</option>`).join('')}</select>`;
    else if (x.type === 'checkbox') return `<label class="check"><input type="checkbox" name="${x.key}" ${v ? 'checked' : ''}>${esc(x.label)}</label>`;
    else input = `<input type="${x.type || 'text'}" name="${x.key}" value="${esc(v)}" placeholder="${ph}" ${x.type === 'color' ? 'class="color-in"' : ''}>`;
    return `<div class="field"><label>${esc(x.label)}</label>${input}${x.help ? `<div class="help">${x.help}</div>` : ''}</div>`;
  };
  return resolvingModal({
    title, wide, body: `${intro}${fields.map(f).join('')}`,
    actions: [{ label: 'Cancel' }, { label: ok, primary: true, ok: true }],
  }, (el) => {
    const out = {};
    for (const x of fields) { const i = $(`[name="${x.key}"]`, el); out[x.key] = x.type === 'checkbox' ? i.checked : x.type === 'number' ? +i.value : i.value; }
    for (const x of fields) if (x.required && !String(out[x.key]).trim()) { toast(`${x.label} is required`); return false; }
    return out;
  });
}
