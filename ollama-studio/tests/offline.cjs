// Ollama not running: the app must still open, show a friendly banner, and keep notes/tasks working.
// Run with: NO_MOCK=1 python tests/run_e2e.py tests/offline.cjs
const { chromium } = require('playwright');
const assert = require('assert');
(async () => {
  const out = process.argv[2];
  const b = await chromium.launch(); const p = await b.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto('http://127.0.0.1:9199/');
  await p.fill('input[name=password]', 'testpass123'); await p.click('button[type=submit]');
  await p.waitForSelector('#banner:has-text("Ollama isn\'t answering")');
  await p.fill('.composer textarea', 'hello'); await p.keyboard.press('Enter');
  await p.waitForSelector('.toast.err:has-text("Ollama is offline")');
  await p.evaluate(() => { location.hash = '#/tasks'; });
  await p.fill('[data-quick]', 'Still works offline'); await p.keyboard.press('Enter');
  await p.waitForSelector('.org-row:has-text("Still works offline")');
  await p.screenshot({ path: out + '/offline.png' });
  assert.equal(errs.length, 0, errs.join('|'));
  console.log('ok   offline: banner shown, friendly message, tasks still work');
  await b.close();
})().catch(e => { console.log('FAIL offline: ' + e.message.split('\n')[0]); process.exit(1); });
