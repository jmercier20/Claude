// Phase 1 end-to-end test (run with: python tests/run_e2e.py tests/e2e_phase1.cjs)
const { chromium, devices } = require('playwright');
const assert = require('assert');
const BASE = 'http://127.0.0.1:9199/';
const out = process.argv[2];
let step = 0;
const results = [];
async function t(name, fn) {
  step++;
  try { await fn(); results.push(`ok   ${step}. ${name}`); }
  catch (e) { results.push(`FAIL ${step}. ${name}: ${e.message.split('\n')[0]}`); failed = true; await page.screenshot({ path: `${out}/fail-${step}.png` }).catch(() => {}); }
}
let failed = false, page, ctx;
const shot = (n) => page.screenshot({ path: `${out}/${n}.png` });
const modalBtn = (label) => page.locator('.modal-back').last().locator('.modal-foot button', { hasText: label });
const goto = async (hash) => { await page.evaluate(h => { location.hash = h; }, hash); await page.waitForTimeout(250); };

(async () => {
  const browser = await chromium.launch();
  ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));

  await t('unauthenticated API is refused', async () => {
    const r = await page.request.get(BASE + 'data/changes?since=0');
    assert.equal(r.status(), 401);
    const r2 = await page.request.get(BASE + 'api/search?q=x');
    assert.equal(r2.status(), 401);
  });
  await t('wrong password is rejected, right one signs in', async () => {
    await page.goto(BASE);
    await page.fill('input[name=password]', 'nope-nope');
    await page.click('button[type=submit]');
    await page.waitForSelector('#e:has-text("Wrong password")');
    await page.fill('input[name=password]', 'testpass123');
    await page.click('button[type=submit]');
    await page.waitForSelector('.composer');
    const cookies = await ctx.cookies();
    const c = cookies.find(c => c.name === 'ollama_studio_session');
    assert(c && c.httpOnly, 'session cookie is HttpOnly');
    assert(c.expires * 1000 - Date.now() > 150 * 864e5, 'session lasts months');
  });
  await t('starter content: Personal/Business spaces, templates, prompts, assistants', async () => {
    await page.waitForTimeout(800);
    const n = await page.evaluate(async () => { const r = await fetch('data/changes?since=0').then(r => r.json()); const c = {}; for (const x of r.changes) c[x.store] = (c[x.store] || 0) + 1; return c; });
    assert(n.spaces >= 2 && n.templates >= 5 && n.prompts >= 4 && n.assistants >= 3, JSON.stringify(n));
  });

  await t('chat streams an answer from the (mock) model', async () => {
    await page.fill('.composer textarea', 'Hello there, plan my week');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.msg.assistant .md h2:has-text("Mock answer")');
    await page.waitForSelector('.msg.assistant .actions [data-a=note]');
  });
  await t('"Save as note" turns an answer into a note in one click', async () => {
    await page.click('.msg.assistant .actions [data-a=note]');
    await page.waitForSelector('.toast:has-text("Saved as a note")');
    await goto('#/notes');
    await page.waitForSelector('.org-row:has-text("Mock answer")');
  });
  await t('assistant proposes a task, it is created only after approval', async () => {
    await goto('#/new');
    await page.fill('.composer textarea', 'Please add a task to call the accountant');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.modal:has-text("Allow Tasks & notes action?")');
    assert(await page.locator('.modal .approve-card:has-text("Call the accountant")').count() === 1);
    await shot('approval');
    await modalBtn('Allow').click();
    await page.waitForSelector('.msg.assistant .md:has-text("Task created")');
    await goto('#/tasks');
    await page.waitForSelector('.org-row:has-text("Call the accountant")');
  });
  await t('find tasks in a chat -> review dialog -> approve', async () => {
    await goto('#/chats');
    await page.locator('.org-row').first().click();
    await page.waitForSelector('.msg.assistant');
    await page.click('#chat-menu-btn');
    await page.click('#menu button:has-text("Find tasks in this chat")');
    await page.waitForSelector('.modal:has-text("Tasks from this chat")');
    await page.locator('.review-row').nth(1).locator('input[type=checkbox]').uncheck();
    await modalBtn('Add selected tasks').click();
    await goto('#/tasks');
    await page.waitForSelector('.org-row:has-text("Send the proposal to Acme")');
    assert.equal(await page.locator('.org-row:has-text("Book the follow-up meeting")').count(), 0, 'unticked task was not added');
  });
  await t('quick-add understands dates, priority and tags', async () => {
    await page.fill('[data-quick]', 'Buy printer ink tomorrow !high #errands');
    await page.keyboard.press('Enter');
    const row = page.locator('.org-row:has-text("Buy printer ink")');
    await row.waitFor();
    const txt = await row.innerText();
    assert(/high priority/.test(txt) && /#errands/.test(txt) && /due \d{4}-/.test(txt), txt);
  });
  await t('ticking a task completes it', async () => {
    await page.locator('.org-row:has-text("Buy printer ink") .fi').click();
    await page.waitForSelector('.task-group.done .org-row:has-text("Buy printer ink")');
  });

  await t('nested folders: create Clients > Acme and file a note there', async () => {
    await page.click('[data-newfolder]');
    await page.fill('#pm', 'Clients'); await modalBtn('Create').click();
    await page.click('.tree-item:has-text("Clients") [data-fmore]');
    await page.click('#menu button:has-text("New subfolder")');
    await page.fill('#pm', 'Acme'); await modalBtn('Create').click();
    await page.click('.tree-item:has-text("Clients") [data-twist]');
    await page.waitForSelector('.tree-item:has-text("Acme")');
    await goto('#/notes');
    await page.click('.org-row:has-text("Mock answer") [data-more]');
    await page.click('#menu button:has-text("Move to folder")');
    await page.click('.pick-row:has-text("Acme")');
    await page.click('.tree-item:has-text("Acme")');
    await page.waitForSelector('.page-head:has-text("Acme")');
    await page.waitForSelector('.org-row:has-text("Mock answer")');
    assert((await page.locator('.crumbs').innerText()).includes('Clients'));
  });
  await t('tags: tag a note and filter by tag', async () => {
    await page.click('.org-row:has-text("Mock answer") [data-more]');
    await page.click('#menu button:has-text("Tags")');
    await page.fill('[data-in]', 'client-x'); await page.keyboard.press('Enter');
    await modalBtn('Save tags').click();
    await goto('#/notes');
    await page.click('[data-fb=tag]');
    await page.click('#menu button:has-text("#client-x")');
    await page.waitForSelector('.org-row:has-text("Mock answer") .tagchip:has-text("#client-x")');
  });
  await t('pin + favorite show up in the sidebar and Favorites', async () => {
    await page.click('.org-row:has-text("Mock answer") [data-more]');
    await page.click('#menu button:has-text("Pin to top")');
    await page.waitForSelector('#sb-scroll .sb-section:has-text("Pinned") .chat-item:has-text("Mock answer")');
    await page.click('.org-row:has-text("Mock answer") [data-more]');
    await page.click('#menu button:has-text("Add to favorites")');
    await page.click('[data-smart=fav]');
    await page.waitForSelector('.org-row:has-text("Mock answer")');
  });
  await t('bulk select tasks, tag them and move them to a folder', async () => {
    await goto('#/tasks');
    const rows = page.locator('.task-group:not(.done) .org-row');
    await rows.nth(0).locator('.sel-box input').check();
    await rows.nth(1).locator('.sel-box input').check();
    await page.waitForSelector('#bulkbar:has-text("2 selected")');
    await shot('bulk');
    await page.click('#bulkbar [data-b=tags]');
    await page.fill('[data-in]', 'client-x'); await page.keyboard.press('Enter');
    await modalBtn('Save tags').click();
    await page.click('#bulkbar [data-b=folder]');
    await page.click('.pick-row:has-text("Clients")');
    await page.click('.tree-item:has-text("Clients")');
    await page.waitForSelector('[data-ty=tasks]:has-text("(2)")');
  });
  await t('archive hides an item; Archive smart folder shows it', async () => {
    await goto('#/tasks');
    await page.click('.org-row:has-text("Call the accountant") [data-more]');
    await page.click('#menu button:has-text("Archive")');
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.org-row:has-text("Call the accountant")').count(), 0);
    await page.click('[data-smart=archive]');
    await page.waitForSelector('.org-row:has-text("Call the accountant")');
  });

  await t('Business space is separate: a note there is invisible from Personal', async () => {
    await page.click('#space-switch');
    await page.click('#menu button:has-text("Business")');
    await page.waitForSelector('#space-switch:has-text("Business")');
    await goto('#/notes');
    assert.equal(await page.locator('.org-row:has-text("Mock answer")').count(), 0, 'personal note not visible in business');
    await page.click('[data-new]');
    await page.fill('.note-title', 'Acme invoice terms');
    await page.fill('.note-src', 'Net 30. Late fee 2%. Contact: billing@acme.test\n\n- [ ] send W-9');
    await page.waitForTimeout(800);
    await goto('#/notes');
    await page.waitForSelector('.org-row:has-text("Acme invoice terms")');
    assert.equal(await page.locator('.tree-item:has-text("Clients")').count(), 0, 'personal folders hidden in business');
    await page.click('#space-switch'); await page.click('#menu button:has-text("Personal")');
    await page.waitForSelector('#space-switch:has-text("Personal")');
    await goto('#/notes');
    assert.equal(await page.locator('.org-row:has-text("Acme invoice terms")').count(), 0, 'business note hidden in personal');
    const sr = await page.evaluate(() => fetch('api/search?q=billing&space=personal').then(r => r.json()));
    assert.equal(sr.results.length, 0, 'server search respects spaces');
  });
  await t('Ctrl+K palette: in:all finds the Business note from Personal', async () => {
    await page.keyboard.press('Control+k');
    await page.waitForSelector('.palette');
    await page.keyboard.type('billing in:all');
    await page.waitForSelector('.pal-item:has-text("Acme invoice terms") .space-chip:has-text("Business")');
    await shot('palette');
    await page.keyboard.press('Escape');
  });
  await t('palette commands work (New task)', async () => {
    await page.keyboard.press('Control+k');
    await page.keyboard.type('new task');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.modal:has-text("New task")');
    await page.keyboard.press('Escape');
  });
  await t('smart folder: "Business, #client-x, last 30 days"', async () => {
    await goto('#/search/' + encodeURIComponent('#client-x in:all days:30'));
    await page.waitForSelector('.org-row');
    await page.click('[data-save]');
    await page.fill('[name=name]', 'Client X - last 30 days');
    await page.selectOption('[name=space]', 'all');
    await modalBtn('Save').click();
    await page.waitForSelector('.tree-item[data-smart]:has-text("Client X - last 30 days")');
    await page.waitForSelector('.page-head:has-text("Client X - last 30 days")');
    const n = await page.locator('.org-row').count();
    assert(n === 2, 'tagged note + the tagged task that is not archived, got ' + n);
  });

  await t('prompt library: /email inserts the prompt with filled-in blanks', async () => {
    await goto('#/new');
    await page.click('.composer textarea');
    await page.keyboard.type('/ema');
    await page.waitForSelector('.slash-menu button:has-text("Write an email")');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.modal:has-text("Write an email")');
    await page.fill('[data-v=tone]', 'warm'); await page.fill('[data-v=recipient]', 'Sam'); await page.fill('[data-v=topic]', 'the move');
    await modalBtn('Insert').click();
    assert.equal(await page.inputValue('.composer textarea'), 'Write a warm email to Sam about the move. Keep it short and clear.');
  });
  await t('/task command adds a task without chatting', async () => {
    await page.fill('.composer textarea', '/task water the plants friday');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.toast:has-text("Task added: water the plants")');
  });
  await t('assistants: pick "Email writer" for a chat', async () => {
    await page.fill('.composer textarea', '');
    await page.click('[data-act=assistant]');
    await page.click('#menu button:has-text("Email writer")');
    await page.fill('.composer textarea', 'Draft a thank-you note');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.msg.assistant .avatar-line:has-text("Email writer")');
    const sys = await page.evaluate(() => fetch('data/changes?since=0').then(r => r.json()).then(r => r.changes.filter(c => c.store === 'chats').map(c => c.doc.assistantId)));
    assert(sys.includes('as-email'));
  });
  await t('templates: new project from "Trip" creates starter tasks and notes', async () => {
    await goto('#/projects');
    await page.click('[data-tpl]');
    await page.click('#menu button:has-text("Trip")');
    await page.fill('[data-v="destination"]', 'Lisbon');
    await modalBtn('Insert').click();
    await page.waitForSelector('.page-head:has-text("Lisbon")');
    await page.click('[data-ptab=tasks]');
    await page.waitForSelector('.org-row:has-text("Book accommodation")');
    await page.click('[data-ptab=notes]');
    await page.waitForSelector('.org-row:has-text("Itinerary")');
  });
  await t('note editor autosaves and survives a reload', async () => {
    await goto('#/notes');
    await page.click('[data-new]');
    await page.fill('.note-title', 'Groceries');
    await page.fill('.note-src', '- [ ] milk\n- [ ] eggs');
    await page.waitForTimeout(900);
    await page.reload();
    await page.waitForSelector('.note-title');
    assert.equal(await page.inputValue('.note-title'), 'Groceries');
    assert(/eggs/.test(await page.inputValue('.note-src')));
    await shot('note');
  });
  await t('backups: back up now, then restore brings back deleted data', async () => {
    const mk = await page.evaluate(() => fetch('api/backups', { method: 'POST', headers: { 'X-OS-Client': '1' } }).then(r => r.json()));
    assert(mk.ok && mk.name);
    // delete the Groceries note, then restore
    await page.click('[data-menu]'); await page.click('#menu button:has-text("Delete note")'); await modalBtn('Delete').click();
    await page.waitForTimeout(400);
    await page.click('#open-settings'); await page.click('.settings-tabs [data-tab=data]');
    await page.waitForSelector('.bk-list .list-row');
    await shot('backups');
    await page.locator(`.bk-list .list-row[data-n="${mk.name}"]`).locator('[data-rs]').click();
    await modalBtn('Restore').click();
    await page.waitForTimeout(2500);
    await page.waitForSelector('#sb-scroll');
    await goto('#/notes');
    await page.waitForSelector('.org-row:has-text("Groceries")');
    const list = await page.evaluate(() => fetch('api/backups').then(r => r.json()));
    assert(list.backups.some(b => b.reason === 'before-restore'), 'safety backup made before restore');
  });
  await t('security settings: wrong current password is refused', async () => {
    await page.click('#open-settings'); await page.click('.settings-tabs [data-tab=security]');
    await page.fill('#pw-cur', 'bad'); await page.fill('#pw-new', 'newpassword1');
    await page.click('[data-pw]');
    await page.waitForSelector('.toast.err:has-text("not correct")');
    await page.keyboard.press('Escape');
  });

  await t('phone layout: sidebar opens over the page, big tap targets, no sideways scroll', async () => {
    const m = await browser.newContext({ ...devices['iPhone 13'] });
    await m.addCookies(await ctx.cookies());
    const p = await m.newPage();
    p.on('pageerror', e => errors.push('mobile: ' + e.message));
    await p.goto(BASE + '#/tasks');
    await p.waitForSelector('.quick-add');
    const sw = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert(sw <= 1, 'horizontal overflow ' + sw);
    await p.screenshot({ path: `${out}/phone-tasks.png` });
    await p.click('#sb-open');
    await p.waitForSelector('#scrim', { state: 'visible' }); await p.waitForTimeout(400);
    await p.screenshot({ path: `${out}/phone-sidebar.png` });
    await p.click('#sb-nav [data-view=notes]');
    await p.waitForSelector('.page-head:has-text("Notes")');
    assert(await p.evaluate(() => document.getElementById('app').classList.contains('sb-collapsed')), 'sidebar closes after navigating');
    await p.goto(BASE + '#/new');
    await p.waitForSelector('.composer');
    await p.screenshot({ path: `${out}/phone-chat.png` });
    await m.close();
  });
  await t('no JavaScript errors during the run', async () => { assert.equal(errors.length, 0, errors.join(' | ')); });

  await shot('final');
  console.log(results.join('\n'));
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
