// Travel days (Schengen 90/180 + USA) end-to-end test. Run: python tests/run_e2e.py tests/e2e_travel.cjs
const { chromium, devices } = require('playwright');
const assert = require('assert');
const BASE = 'http://127.0.0.1:9199/';
const out = process.argv[2];
const iso = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const results = []; let failed = false, page, step = 0;
async function t(name, fn) { step++; try { await fn(); results.push(`ok   ${step}. ${name}`); } catch (e) { failed = true; results.push(`FAIL ${step}. ${name}: ${e.message.split('\n')[0]}`); await page.screenshot({ path: `${out}/travel-fail-${step}.png` }).catch(() => {}); } }
const modalBtn = (label) => page.locator('.modal-back').last().locator('.modal-foot button', { hasText: label });
async function addTrip(country, entry, exit, planned = false) {
  await page.click('[data-add]');
  await page.fill('[name=country]', country); await page.fill('[name=entry]', entry); await page.fill('[name=exit]', exit);
  if (planned) await page.check('[name=planned]');
  await modalBtn('Save').click(); await page.waitForTimeout(300);
}
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(BASE); await page.fill('input[name=password]', 'testpass123'); await page.click('button[type=submit]');
  await page.waitForSelector('.composer');

  await t('Travel days page shows Schengen and USA at 0 days', async () => {
    await page.evaluate(() => { location.hash = '#/travel'; });
    await page.waitForSelector('.travel-card');
    assert.equal(await page.locator('.travel-card').count(), 2);
    assert((await page.locator('.travel-card').first().innerText()).includes('Full 90 days available now'));
  });
  await t('currently in France for 41 days → 41/90 and a must-leave-by date', async () => {
    await addTrip('France', iso(-40), '');
    const c = await page.locator('.travel-card').first().innerText();
    assert(/41\s*\/ 90 days used/.test(c), c);
    assert(/Must leave by/.test(c) && /49 days from today/.test(c), c);
  });
  await t('adding an earlier 50-day Spain stay puts Fee 1 day over the limit', async () => {
    await addTrip('Spain', iso(-170), iso(-121));
    await page.waitForSelector('.travel-card.level-over');
    assert((await page.locator('.travel-card').first().innerText()).includes('Over the limit by 1 day'));
    assert.equal(await page.locator('#sb-nav [data-view=travel] .nav-badge').count(), 1, 'sidebar warning badge');
    await page.screenshot({ path: `${out}/travel-over.png` });
  });
  await t('fixing the Spain dates by one day brings it back to exactly 90', async () => {
    await page.click('[data-trip]:has-text("Spain")');
    await page.fill('[name=exit]', iso(-122)); await modalBtn('Save').click(); await page.waitForTimeout(300);
    const c = await page.locator('.travel-card').first().innerText();
    assert(/90\s*\/ 90 days used/.test(c) && /Must leave by/.test(c), c);
  });
  await t('UK trip is logged but not counted', async () => {
    await addTrip('United Kingdom', iso(-200), iso(-190));
    await page.waitForSelector('[data-trip]:has-text("United Kingdom") >> text=Other (not counted)');
  });
  await t('planning a 200-day USA winter warns live in the dialog', async () => {
    await page.click('[data-check]');
    await page.fill('[name=country]', 'United States'); await page.fill('[name=entry]', iso(30)); await page.fill('[name=exit]', iso(229));
    await page.waitForSelector('[data-res].bad:has-text("Overstay from")');
    assert((await page.locator('[data-res]').innerText()).includes('leave by'));
    await page.screenshot({ path: `${out}/travel-check.png` });
    await modalBtn('Cancel').click();
  });
  await t('a fitting USA snowbird trip is saved as planned, with the IRS 183-day test shown', async () => {
    await addTrip('Florida', iso(30), iso(149), true);
    await page.waitForSelector('[data-trip]:has-text("Florida") .ok-badge');
    assert((await page.locator('.travel-card').nth(1).innerText()).includes('IRS 183-day test'));
  });
  await t('"I left today" closes the open France stay', async () => {
    await page.click('[data-leave]');
    await page.waitForSelector('.toast:has-text("Departure from France recorded")');
    assert((await page.locator('.travel-card').first().innerText()).includes('Arriving tomorrow'));
  });
  await t('Travel planner checks a trip with the stay tracker', async () => {
    await page.evaluate(() => { location.hash = '#/assistants'; });
    await page.click('.asst-card:has-text("Travel planner") [data-chat]');
    await page.fill('.composer textarea', 'Please check my trip to Portugal in May');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.toolrun:has-text("check_trip")');
    await page.waitForSelector('.msg.assistant .md:has-text("Portugal")');
  });
  await t('Travel planner saves a trip only after approval', async () => {
    await page.fill('.composer textarea', 'ok, save my trip');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.modal:has-text("save a trip")');
    await modalBtn('Allow').click();
    await page.waitForSelector('.msg.assistant .md:has-text("Trip saved")');
    await page.evaluate(() => { location.hash = '#/travel'; });
    await page.waitForSelector('[data-trip]:has-text("Portugal") >> text=planned');
  });
  await t('phone layout: cards stack, no sideways scroll', async () => {
    const m = await browser.newContext({ ...devices['iPhone 13'] });
    await m.addCookies(await ctx.cookies());
    const p = await m.newPage(); p.on('pageerror', e => errors.push('mobile: ' + e.message));
    await p.goto(BASE + '#/travel'); await p.waitForSelector('.travel-card');
    assert(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1, 'horizontal overflow');
    await p.screenshot({ path: `${out}/travel-phone.png` });
    await m.close();
  });
  await t('no JavaScript errors', async () => assert.equal(errors.length, 0, errors.join(' | ')));
  await page.screenshot({ path: `${out}/travel-final.png`, fullPage: true });
  console.log(results.join('\n')); await browser.close(); process.exit(failed ? 1 : 0);
})();
