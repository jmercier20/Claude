// End-to-end test for the features added on top of Fee Studio:
// read.ai webhook + Meetings, transcript import, whiteboards (Excalidraw) + AI drawing, memory, compare, Telegram.
// Run with: python tests/run_e2e.py tests/e2e_new.cjs
const { chromium, request } = require('playwright');
const assert = require('assert');
const BASE = 'http://127.0.0.1:9199/';
const MOCK = 'http://127.0.0.1:11999/';
const TG = 'http://127.0.0.1:11998/';
const out = process.argv[2];
let step = 0, failed = false, page, ctx;
const results = [];
async function t(name, fn) {
  step++;
  try { await fn(); results.push(`ok   ${step}. ${name}`); }
  catch (e) { results.push(`FAIL ${step}. ${name}: ${e.message.split('\n')[0]}`); failed = true; await page.screenshot({ path: `${out}/fail-${step}.png` }).catch(() => {}); }
}
const shot = (n) => page.screenshot({ path: `${out}/${n}.png` });
const modal = () => page.locator('.modal-back').last();
const modalBtn = (label) => modal().locator('.modal-foot button', { hasText: label });
const goto = async (hash) => { await page.evaluate(h => { location.hash = h; }, hash); await page.waitForTimeout(300); };
const data = async (store) => page.evaluate(async (s) => (await fetch('data/changes?since=0').then(r => r.json())).changes.filter(c => c.store === s).map(c => c.doc), store);
const lastReq = async () => (await (await request.newContext()).get(MOCK + 'last')).json();
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, 200)); } throw new Error('timed out'); };

const READAI = (sid, extra = {}) => ({
  session_id: sid, trigger: 'meeting_end', title: 'Acme roadmap review', start_time: '2026-12-01T15:00:00Z', end_time: '2026-12-01T15:40:00Z',
  participants: [{ name: 'Jane Doe', email: 'jane@acme.com' }, { name: 'Sam Lee', email: 'sam@me.test' }], owner: { name: 'Sam Lee', email: 'sam@me.test' },
  summary: 'Reviewed the Q1 roadmap. Agreed to ship the portal in January.', action_items: [{ text: 'Send the signed SOW to Acme' }, 'Schedule design review'],
  key_questions: ['Do we need a second developer?'], topics: ['Roadmap', 'Portal'], chapter_summaries: [{ title: 'Roadmap', description: 'Q1 priorities' }],
  transcript: { speaker_blocks: [{ speaker: { name: 'Jane Doe' }, start_time: 1764601200000, words: 'Can we ship the portal in January?' }, { speaker: { name: 'Sam Lee' }, start_time: 1764601210000, words: 'Yes, if design is done by mid December.' }] },
  report_url: 'https://app.read.ai/analytics/meetings/x', platform: 'zoom', ...extra,
});

(async () => {
  const browser = await chromium.launch();
  ctx = await browser.newContext({ viewport: { width: 1360, height: 860 }, deviceScaleFactor: 1, acceptDownloads: true });
  page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const warns = []; page.on('console', m => { if (['warning', 'error'].includes(m.type())) warns.push(m.text().slice(0, 300)); });

  await t('sign in', async () => {
    await page.goto(BASE);
    await page.fill('input[name=password]', 'testpass123');
    await page.click('button[type=submit]');
    await page.waitForSelector('.composer');
    await page.waitForTimeout(800);
  });

  /* ---------------- read.ai */
  let token;
  await t('read.ai webhook: wrong token refused, right token files a meeting (no login needed)', async () => {
    token = (await (await page.request.get(BASE + 'integrations/readai/config')).json()).token;
    assert(token && token.length > 20);
    const anon = await request.newContext();
    assert.equal((await anon.post(BASE + 'hooks/readai/wrong-token', { data: READAI('s1') })).status(), 404);
    assert.equal((await anon.get(BASE + 'data/changes?since=0')).status(), 401, 'the rest of the app still needs a login');
    const r = await anon.post(BASE + 'hooks/readai/' + token, { data: READAI('s1') });
    assert.equal(r.status(), 200, await r.text());
    const r2 = await anon.post(BASE + 'hooks/readai/' + token, { data: { trigger: 'meeting_start', session_id: 's1' } });
    assert.equal((await r2.json()).ignored, 'meeting_start');
  });
  await t('signing secret: unsigned delivery refused, HMAC-signed one accepted', async () => {
    await page.evaluate(() => fetch('integrations/readai/config', { method: 'POST', headers: { 'X-OS-Client': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ secret: 'shh-secret' }) }));
    const anon = await request.newContext();
    const body = JSON.stringify(READAI('s2', { title: 'Signed meeting' }));
    assert.equal((await anon.post(BASE + 'hooks/readai/' + token, { data: body, headers: { 'Content-Type': 'application/json' } })).status(), 401);
    const sig = require('crypto').createHmac('sha256', 'shh-secret').update(body).digest('hex');
    assert.equal((await anon.post(BASE + 'hooks/readai/' + token, { data: body, headers: { 'Content-Type': 'application/json', 'X-Read-Signature': sig } })).status(), 200);
    await page.evaluate(() => fetch('integrations/readai/config', { method: 'POST', headers: { 'X-OS-Client': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ secret: '' }) }));
  });
  await t('filing rule: acme.com meetings go to Business, tagged #client-acme', async () => {
    await page.evaluate(() => fetch('integrations/readai/config', { method: 'POST', headers: { 'X-OS-Client': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ defaultSpace: 'personal', rules: [{ match: 'acme.com', space: 'business', tags: 'client-acme' }] }) }));
    const anon = await request.newContext();
    await anon.post(BASE + 'hooks/readai/' + token, { data: READAI('s3', { title: 'Acme pricing call' }) });
    await anon.post(BASE + 'hooks/readai/' + token, { data: READAI('s4', { title: 'Dentist follow-up', participants: [{ name: 'Dr Who', email: 'who@clinic.test' }] }) });
    const m = await data('meetings');
    const acme = m.find(x => x.title === 'Acme pricing call'), dent = m.find(x => x.title === 'Dentist follow-up');
    assert.equal(acme.spaceId, 'business'); assert.deepEqual(acme.tags, ['client-acme']);
    assert.equal(dent.spaceId, 'personal');
  });
  await t('Meetings page lists the meeting; detail shows summary, people, actions, transcript', async () => {
    await page.reload(); await page.waitForSelector('.composer');
    await goto('#/meetings');
    await page.waitForSelector('.org-row:has-text("Dentist follow-up")');
    await page.click('.space-chip.top'); await page.click('.menu button:has-text("Business")'); await page.waitForTimeout(300);
    await goto('#/meetings');
    await page.click('.org-row:has-text("Acme roadmap review")');
    await page.waitForSelector('.meeting-page .md:has-text("ship the portal in January")');
    assert(await page.locator('.person:has-text("Jane Doe")').count());
    assert.equal(await page.locator('.ai-row').count(), 2);
    assert(await page.locator('.transcript .tb:has-text("Can we ship")').count());
    await page.fill('[data-tq]', 'design'); await page.waitForTimeout(100);
    assert.equal(await page.locator('.transcript .tb:visible').count(), 1, 'transcript search filters lines');
    await shot('01-meeting');
  });
  await t('action items → review → tasks created and marked done on the meeting', async () => {
    await page.click('[data-tasks]');
    await modalBtn('Add selected tasks').click();
    await page.waitForSelector('.ai-row.done');
    const tasks = await data('tasks');
    assert(tasks.some(x => x.title === 'Send the signed SOW to Acme' && x.source?.type === 'meeting'));
    assert.equal(await page.locator('.ai-row.done').count(), 2);
  });
  await t('"Ask about it" opens a chat that knows the meeting', async () => {
    await page.click('[data-ask]');
    await page.waitForSelector('.composer textarea');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.msg.assistant .md h2:has-text("Mock answer")');
    const req = await lastReq();
    assert(req.messages[0].content.includes('Acme roadmap review') && req.messages[0].content.includes('Can we ship the portal'));
  });
  await t('assistant can search meetings with the Meetings connector', async () => {
    const r = await page.evaluate(async () => (await import('./js/plugins.js')).activeTools().map(t => t.name));
    assert(r.includes('search_meetings') && r.includes('read_meeting'), r.join(','));
  });
  await t('import a pasted transcript, auto-summarized by the model', async () => {
    await goto('#/meetings');
    await page.click('[data-import]');
    await page.fill('#mi-title', 'Kitchen renovation call');
    await page.fill('#mi-text', 'Contractor: We can start on the 10th.\nMe: Great, what about the permit?\nContractor: I will file it this week.');
    await modalBtn('Import').click();
    await page.waitForSelector('.meeting-page h1:has-text("Kitchen renovation call")');
    await page.waitForSelector('.meeting-page .md:has-text("Budget approved")', { timeout: 10000 });
    assert(await page.locator('.ai-row:has-text("prepare the launch checklist")').count());
    assert.equal(await page.locator('.transcript .tb').count(), 3);
  });
  await t('read.ai setup dialog shows the webhook URL and a Funnel command; "Send a test meeting" works', async () => {
    await goto('#/connectors');
    await page.click('.conn-card[data-id=meetings] [data-cfg]');
    await page.waitForSelector('#ra-url');
    assert((await page.textContent('#ra-url')).includes('/hooks/readai/' + token));
    assert((await modal().textContent()).includes('tailscale funnel --bg --set-path=/hooks/readai'));
    await page.fill('#ra-pub', 'https://my-pc.tailnet.ts.net');
    assert((await page.textContent('#ra-url')).startsWith('https://my-pc.tailnet.ts.net/hooks/readai/'));
    await shot('02-readai-setup');
    await modalBtn('Send a test meeting').click();
    await page.waitForSelector('.meeting-page h1:has-text("Test meeting from read.ai")');
  });

  /* ---------------- whiteboards */
  let boardId;
  await t('new whiteboard opens Excalidraw', async () => {
    await goto('#/boards');
    await page.click('[data-new]');
    await page.waitForSelector('.board-mount .excalidraw', { timeout: 20000 });
    await page.waitForTimeout(800);
    boardId = page.url().split('/').pop();
  });
  await t('draw a rectangle: it autosaves and survives a reload', async () => {
    const box = await page.locator('.board-mount canvas.interactive, .board-mount canvas').last().boundingBox();
    await page.locator('.board-mount [title^="Rectangle"]').first().click();
    await page.mouse.move(box.x + 600, box.y + 250); await page.mouse.down();
    await page.mouse.move(box.x + 800, box.y + 380, { steps: 8 }); await page.mouse.up();
    await page.keyboard.press('Escape');
    await page.fill('.board-title', 'Office layout');
    await until(async () => (await data('canvases')).find(b => b.id === boardId && (b.elements || []).length >= 1 && b.title === 'Office layout'));
    await page.reload();
    await page.waitForSelector('.board-mount .excalidraw', { timeout: 20000 });
    const n = await until(async () => page.evaluate(() => document.querySelector('.board-title')?.value));
    assert.equal(n, 'Office layout');
  });
  await t('Draw with AI adds a laid-out diagram with arrows', async () => {
    await page.click('.board-head [data-ai]');
    await page.fill('#ai-desc', 'customer onboarding flow');
    await modalBtn('Draw it').click();
    await page.waitForSelector('.toast:has-text("Drew 4 boxes")');
    const b = await until(async () => (await data('canvases')).find(b => b.id === boardId && b.elements.length > 6));
    const types = b.elements.map(e => e.type);
    assert(types.includes('diamond') && types.includes('arrow') && types.includes('ellipse'), types.join(','));
    assert(b.text.includes('Needs help?'), 'board text is searchable');
    await page.waitForTimeout(1200);
    await shot('03-whiteboard');
  });
  await t('download the board as PNG', async () => {
    await page.click('.board-head [data-menu]');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('.menu button:has-text("Download PNG")')]);
    assert(dl.suggestedFilename().endsWith('.png'));
  });
  await t('send the board to a chat (image + labels the model can read)', async () => {
    await page.click('.board-head [data-chat]');
    await page.waitForSelector('.composer .att');
    const draft = await page.inputValue('.composer textarea');
    assert(draft.includes('Office layout') && draft.includes('Needs help?'), draft.slice(0, 200));
  });
  await t('whiteboards list shows a thumbnail; search finds text on the board', async () => {
    await goto('#/boards');
    await page.waitForSelector('.board-card:has-text("Office layout") .thumb img', { timeout: 8000 });
    await page.fill('[data-fb=text]', 'support call'); await page.waitForTimeout(200);
    assert.equal(await page.locator('.board-card').count(), 1);
    await page.fill('[data-fb=text]', ''); await page.waitForTimeout(100);
    await shot('04-boards');
  });
  await t('Ctrl+K search finds meetings and boards', async () => {
    await page.keyboard.press('Control+k');
    await page.keyboard.type('Office layout'); await page.waitForTimeout(500);
    assert(await page.locator('.pal-item:has-text("Office layout"), .palette :text("Office layout")').count(), 'board in palette');
    await page.keyboard.press('Escape');
  });

  /* ---------------- memory */
  await t('memory: added facts are given to the model in every chat', async () => {
    await goto('#/memory');
    await page.click('[data-add]');
    await page.fill('#pm', 'My company is Northwind and our fiscal year starts in April');
    await modalBtn('Save').click();
    await page.waitForSelector('.mem-row:has-text("Northwind")');
    await goto('#/new');
    await page.fill('.composer textarea', 'When does our fiscal year start?');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.msg.assistant .md h2:has-text("Mock answer")');
    assert((await lastReq()).messages[0].content.includes('Northwind'));
  });
  await t('assistant suggests a memory; it is saved only after approval', async () => {
    await goto('#/new');
    await page.fill('.composer textarea', 'Please remember that I prefer bullet points');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.modal-back:has-text("Allow Memory action?")');
    await modalBtn('Allow').click();
    await until(async () => (await data('memories')).some(m => m.text.includes('i prefer bullet points')));
  });

  /* ---------------- compare */
  await t('compare two models side by side, then continue in a chat', async () => {
    await goto('#/compare');
    await page.waitForSelector('.cmp-models');
    for (const m of ['mock-llama:latest', 'mock-vision:latest']) { const cb = page.locator(`.cmp-models input[value="${m}"]`); if (!(await cb.isChecked())) await page.locator(`.cmp-models label:has(input[value="${m}"])`).click(); }
    await page.fill('.cmp-prompt', 'Write a haiku about Mondays');
    await page.click('[data-run]');
    await page.waitForFunction(() => document.querySelectorAll('.cmp-col [data-keep]').length === 2, null, { timeout: 10000 });
    await shot('05-compare');
    await page.locator('.cmp-col [data-keep]').first().click();
    await page.waitForSelector('.msg.assistant .md:has-text("Mock answer")');
    assert.equal(await page.locator('.msg').count(), 2);
  });

  /* ---------------- telegram */
  await t('Telegram: bad token refused; good token connects the bot', async () => {
    await goto('#/connectors');
    await page.click('.conn-card[data-id=telegram] [data-cfg]');
    await page.fill('#tg-token', 'nope');
    await modalBtn('Save').click();
    await page.waitForSelector('.toast:has-text("didn\'t accept")');
    await page.fill('#tg-token', '123:TEST');
    await page.check('#tg-on');
    await modalBtn('Save').click();
    await page.waitForSelector('.toast:has-text("@studio_test_bot")');
    await page.waitForSelector('.modal-back pre');
    await shot('06-telegram');
  });
  await t('Telegram: stranger refused, pairing works, message answered and saved as a chat', async () => {
    const code = (await (await page.request.get(BASE + 'integrations/telegram/config')).json()).pairCode;
    const tg = await request.newContext();
    await tg.post(TG + '_push', { data: { from: 999, text: 'hi' } });
    await until(async () => (await (await tg.get(TG + '_sent')).json()).some(m => m.chat_id === 999 && m.text.includes('private')));
    await tg.post(TG + '_push', { data: { from: 42, text: '/start ' + code } });
    await until(async () => (await (await tg.get(TG + '_sent')).json()).some(m => m.chat_id === 42 && m.text.includes('Connected')));
    await tg.post(TG + '_push', { data: { from: 42, text: 'What is on my plate today?' } });
    await until(async () => (await (await tg.get(TG + '_sent')).json()).some(m => m.chat_id === 42 && m.text.includes('Mock answer')), 15000);
    const chats = await until(async () => (await data('chats')).filter(c => (c.tags || []).includes('telegram')));
    assert.equal(chats[0].messages.length, 2);
    assert.equal((await (await page.request.get(BASE + 'integrations/telegram/config')).json()).paired, 1);
  });

  /* ---------------- general */
  await t('connectors page lists every connector', async () => {
    await page.keyboard.press('Escape');
    await goto('#/connectors');
    for (const id of ['meetings', 'memory', 'telegram', 'm365', 'quickbooks', 'web', 'webhooks']) assert(await page.locator(`.conn-card[data-id=${id}]`).count(), id);
    await shot('07-connectors');
  });
  await t('phone layout: meetings and boards fit without sideways scroll', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const h of ['#/meetings', '#/boards']) {
      await goto(h); await page.waitForTimeout(300);
      const w = await page.evaluate(() => document.documentElement.scrollWidth);
      assert(w <= 392, `${h} width ${w}`);
    }
    await shot('08-phone');
    await page.setViewportSize({ width: 1360, height: 860 });
  });
  await t('no JavaScript errors during the run', async () => { assert.deepEqual(errors, []); });

  console.log(results.join('\n'));
  if (process.env.SHOW_WARN) console.log('console warnings:\n' + [...new Set(warns)].join('\n'));
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
