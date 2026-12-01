// Quick smoke test: sign in, load the app, report any JavaScript errors.
const { chromium } = require('playwright');
(async () => {
  const out = process.argv[2];
  const b = await chromium.launch(); const p = await b.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  await p.goto('http://127.0.0.1:9199/');
  await p.fill('input[name=password]', 'testpass123'); await p.click('button[type=submit]');
  await p.waitForSelector('.composer', { timeout: 8000 }).catch(() => errs.push('no composer'));
  await p.waitForTimeout(1500);
  await p.screenshot({ path: out + '/s1.png' });
  console.log(errs.join('\n') || 'no errors');
  await b.close();
  process.exit(errs.length ? 1 : 0);
})();
