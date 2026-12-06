// Memory page + Claude import end-to-end test. Run: python tests/run_e2e.py tests/e2e_memory.cjs
const { chromium, devices } = require('playwright');
const assert = require('assert');
const path = require('path');
const BASE = 'http://127.0.0.1:9199/';
const out = process.argv[2];
const results = []; let failed = false, page, step = 0;
async function t(name, fn) { step++; try { await fn(); results.push(`ok   ${step}. ${name}`); } catch (e) { failed = true; results.push(`FAIL ${step}. ${name}: ${e.message.split('\n')[0]}`); await page.screenshot({ path: `${out}/mem-fail-${step}.png` }).catch(() => {}); } }
const modalBtn = (label) => page.locator('.modal-back').last().locator('.modal-foot button', { hasText: label });
const go = async (h) => { await page.evaluate(x => { location.hash = x; }, h); await page.waitForTimeout(250); };
const space = async (name) => { await page.click('#space-switch'); await page.click(`#menu button:has-text("${name}")`); await page.waitForSelector(`#space-switch:has-text("${name}")`); };
async function chat(text) {
  await go('#/new'); await page.fill('.composer textarea', text); await page.keyboard.press('Enter');
  await page.waitForSelector('.msg.assistant .actions [data-a=copy]');
  return page.locator('.msg.assistant .md').last().innerText();
}
async function importFile(file) {
  await go('#/memory'); await page.click('[data-import]');
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-file]')]);
  await fc.setFiles(path.join(__dirname, 'fixtures', file));
}
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(BASE); await page.fill('input[name=password]', 'testpass123'); await page.click('button[type=submit]');
  await page.waitForSelector('.composer');

  await t('Memory page opens from the sidebar, empty', async () => {
    await page.click('[data-more-toggle]').catch(() => {});
    await page.click('#sb-nav [data-view=memory]');
    await page.waitForSelector('.page-head:has-text("Memory")');
    await page.waitForSelector('.empty:has-text("No memories yet")');
  });
  await t('add, edit and switch a memory off and on', async () => {
    await page.click('[data-add]');
    await page.fill('[name=text]', 'I prefer morning meetings'); await page.selectOption('[name=category]', 'Preferences');
    await modalBtn('Save').click();
    await page.waitForSelector('.mem-row:has-text("I prefer morning meetings")');
    await page.click('.mem-row [data-edit]'); await page.fill('[name=text]', 'I prefer meetings before 11am'); await modalBtn('Save').click();
    await page.waitForSelector('.mem-row:has-text("before 11am")');
    await page.click('.mem-row .switch span'); await page.waitForSelector('.mem-row.mem-off');
    await page.click('.mem-row .switch span'); await page.waitForSelector('.mem-row:not(.mem-off)');
  });
  await t('the assistant receives switched-on memories', async () => {
    const txt = await chat('hello');
    assert(/MEMORY-SEEN:.*before 11am/.test(txt), txt);
  });
  await t('memories are per space: Business does not get Personal memories', async () => {
    await space('Business');
    await go('#/memory'); await page.waitForSelector('.empty:has-text("No memories yet")');
    const txt = await chat('hello from business');
    assert(!/MEMORY-SEEN/.test(txt), txt);
    await space('Personal');
  });
  await t('"Use memory" switch off: the assistant gets none', async () => {
    await go('#/memory'); await page.click('.mem-switch .switch span'); await page.waitForSelector('.mem-switch:has-text("Off:")');
    assert(!/MEMORY-SEEN/.test(await chat('hello again')));
    await go('#/memory'); await page.click('.mem-switch .switch span'); await page.waitForSelector('.mem-switch:has-text("are given")');
  });
  await t('import a Claude export .zip: review, untick one, import into the suggested spaces', async () => {
    await importFile('claude-export.zip');
    await page.waitForSelector('.mem-rev');
    const texts = await page.locator('.mem-rev [data-k=text]').evaluateAll(els => els.map(e => e.value));
    assert(texts.some(x => /Fee runs Fee Consulting/.test(x)), texts.join(' | '));
    assert(texts.some(x => /QuickBooks Online/.test(x)), 'project memory imported');
    assert(!texts.some(x => /SHOULD NOT BE IMPORTED|00000000|example\.com/.test(x)), 'conversations, ids and emails ignored');
    const work = page.locator('.mem-rev', { hasText: 'Fee Consulting' });
    assert.equal(await work.locator('[data-k=spaceId]').inputValue(), 'business', 'work context suggested for Business');
    await page.locator('.mem-rev', { hasText: 'Portugal' }).locator('[data-k=on]').uncheck();
    await page.screenshot({ path: `${out}/mem-review.png` });
    await modalBtn('Import selected').click();
    await page.waitForSelector('.mem-row:has-text("vegetarian")');
    assert.equal(await page.locator('.mem-row:has-text("Portugal")').count(), 0, 'unticked not imported');
    assert.equal(await page.locator('.mem-row:has-text("Fee Consulting")').count(), 0, 'business memory not in Personal');
    await page.waitForSelector('.mem-row:has-text("vegetarian") >> text=imported from Claude');
    await space('Business'); await go('#/memory');
    await page.waitForSelector('.mem-row:has-text("Fee Consulting")');
    await space('Personal');
  });
  await t('importing the same memories.json again skips duplicates', async () => {
    await importFile('memories.json');
    await page.waitForSelector('.modal:has-text("Review 1 memories")'); // only the unticked Portugal one is new
    await modalBtn('Cancel').click();
  });
  await t('paste text import', async () => {
    await go('#/memory'); await page.click('[data-import]');
    await page.fill('[data-paste]', '## People\n- My accountant is Sam Lee\n- Dentist: Dr. Roy');
    await modalBtn('Review pasted text').click();
    await page.waitForSelector('.mem-rev'); assert.equal(await page.locator('.mem-rev').count(), 2);
    await modalBtn('Import selected').click();
    await page.waitForSelector('.section-title:has-text("People") >> xpath=following-sibling::div[1] >> text=accountant is Sam Lee');
  });
  await t('/remember in a chat opens a pre-filled memory', async () => {
    await go('#/new'); await page.fill('.composer textarea', '/remember I take the bus to work'); await page.keyboard.press('Enter');
    await page.waitForSelector('.modal:has-text("Add a memory")');
    assert.equal(await page.inputValue('[name=text]'), 'I take the bus to work');
    await modalBtn('Save').click(); await page.waitForSelector('.toast:has-text("Remembered")');
  });
  await t('the assistant can propose a memory; it is saved only after approval', async () => {
    await go('#/new'); await page.fill('.composer textarea', 'Please remember that I like aisle seats'); await page.keyboard.press('Enter');
    await page.waitForSelector('.modal:has-text("remember this about you")');
    await modalBtn('Allow').click();
    await page.waitForSelector('.msg.assistant .md:has-text("Remembered")');
    await go('#/memory'); await page.waitForSelector('.mem-row:has-text("aisle seats") >> text=from a chat');
  });
  await t('delete a memory', async () => {
    await page.click('.mem-row:has-text("bus to work") [data-del]'); await modalBtn('Delete').click();
    await page.waitForTimeout(300); assert.equal(await page.locator('.mem-row:has-text("bus to work")').count(), 0);
    await page.screenshot({ path: `${out}/mem-page.png`, fullPage: true });
  });
  await t('phone: no sideways scroll on Memory', async () => {
    const m = await browser.newContext({ ...devices['iPhone 13'] }); await m.addCookies(await ctx.cookies());
    const p = await m.newPage(); p.on('pageerror', e => errors.push('mobile: ' + e.message));
    await p.goto(BASE + '#/memory'); await p.waitForSelector('.mem-row');
    assert(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1);
    await p.screenshot({ path: `${out}/mem-phone.png` }); await m.close();
  });
  await t('no JavaScript errors', async () => assert.equal(errors.length, 0, errors.join(' | ')));
  console.log(results.join('\n')); await browser.close(); process.exit(failed ? 1 : 0);
})();
