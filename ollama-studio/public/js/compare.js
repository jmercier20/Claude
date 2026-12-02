// Compare models: send one prompt to 2-3 models side by side, then continue in a chat with the best answer.
import { icon } from './icons.js';
import { $, $$, esc, toast, renderMD } from './ui.js';
import { S, A, settings, caps, save } from './state.js';
import { uid } from './db.js';
import { splitThink, enhanceCode } from './chat.js';

let runs = [];
export function renderCompare(v) {
  const models = S.models.filter(m => !caps(m.name).embeddingOnly).map(m => m.name);
  const chosen = (S.compareModels ||= models.slice(0, Math.min(2, models.length)));
  v.innerHTML = `<div class="page"><div class="page-inner" style="max-width:1400px">
    <div class="page-head"><div><h1>Compare models</h1><div class="muted" style="margin-top:6px">Ask the same thing to up to three models at once and keep the best answer.</div></div></div>
    <div class="side-card"><div class="cmp-models">${models.map(m => `<label class="chip ${chosen.includes(m) ? 'active' : ''}"><input type="checkbox" value="${esc(m)}" ${chosen.includes(m) ? 'checked' : ''} hidden>${esc(m)}${caps(m).vision ? ' 👁' : ''}</label>`).join('') || '<span class="muted">No models installed yet.</span>'}</div>
      <textarea class="cmp-prompt" placeholder="Type a question to compare…">${esc(S.comparePrompt || '')}</textarea>
      <div style="display:flex;justify-content:flex-end;gap:8px"><button class="btn primary" data-run>${icon('play', 14)}Compare</button></div></div>
    <div class="cmp-cols" style="--n:${Math.max(1, runs.length || chosen.length)}">${runs.map((r, i) => colHTML(r, i)).join('')}</div></div></div>`;
  for (const l of $$('.cmp-models label', v)) l.querySelector('input').onchange = (e) => {
    const set = new Set(S.compareModels);
    if (e.target.checked) { if (set.size >= 3) { e.target.checked = false; return toast('Up to three models at a time'); } set.add(e.target.value); } else set.delete(e.target.value);
    S.compareModels = [...set]; l.classList.toggle('active', e.target.checked);
  };
  $('.cmp-prompt', v).oninput = (e) => { S.comparePrompt = e.target.value; };
  $('.cmp-prompt', v).onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) run(v); };
  $('[data-run]', v).onclick = () => run(v);
  bindCols(v);
}
const colHTML = (r, i) => `<div class="cmp-col" data-i="${i}"><div class="cmp-head"><b>${esc(r.model)}</b><span class="muted">${r.done ? `${r.tokens || 0} tokens · ${r.secs}s` : r.error ? 'error' : '<span class="spinner"></span>'}</span></div>
  <div class="md cmp-body">${r.error ? `<div class="err">${esc(r.error)}</div>` : renderMD(splitThink(r).content)}</div>
  ${r.done ? `<button class="btn sm" data-keep>${icon('chat', 13)}Continue in chat</button>` : ''}</div>`;
function bindCols(v) {
  for (const c of $$('.cmp-col', v)) { enhanceCode(c, true); const k = $('[data-keep]', c); if (k) k.onclick = () => keep(runs[+c.dataset.i]); }
}
async function run(v) {
  const prompt = (S.comparePrompt || '').trim();
  if (!prompt) return toast('Type a question first');
  if (!(S.compareModels || []).length) return toast('Pick at least one model');
  runs = S.compareModels.map(model => ({ model, content: '', thinking: '', done: false }));
  S.lastComparePrompt = prompt;
  A.render();
  const sys = A.systemContextFor?.() || '';
  await Promise.all(runs.map(async (r, i) => {
    const t0 = performance.now();
    try {
      const body = { model: r.model, messages: [...(sys ? [{ role: 'system', content: sys }] : []), { role: 'user', content: prompt }], options: { temperature: +settings.temperature, num_ctx: +settings.numCtx }, keep_alive: A.keepAlive() };
      if (caps(r.model).thinking) body.think = false;
      for await (const part of A.api.chat(body)) {
        r.content += part.message?.content || ''; r.thinking += part.message?.thinking || '';
        if (part.done) r.tokens = part.eval_count;
        paint(i);
      }
      r.done = true; r.secs = ((performance.now() - t0) / 1000).toFixed(1);
    } catch (e) { r.error = e.message; }
    paint(i, true);
  }));
}
function paint(i, final) {
  const el = $(`.cmp-col[data-i="${i}"]`); if (!el || S.view !== 'compare') return;
  const tmp = document.createElement('div'); tmp.innerHTML = colHTML(runs[i], i);
  el.replaceWith(tmp.firstElementChild);
  if (final) bindCols($('#view'));
}
async function keep(r) {
  const chat = { id: uid(), title: S.lastComparePrompt.slice(0, 60), model: r.model, messages: [
    { id: uid(), role: 'user', content: S.lastComparePrompt, fileIds: [], createdAt: Date.now() },
    { id: uid(), role: 'assistant', content: r.content, thinking: r.thinking, model: r.model, createdAt: Date.now() }], tags: [], projectId: null, folderId: null };
  await save('chats', chat);
  A.navigate('#/chat/' + chat.id);
}
