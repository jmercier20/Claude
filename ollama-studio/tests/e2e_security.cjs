// Security check-up test. Needs a Fee Studio checkout: FEE_APP=/path/to/ollama-studio-fee
// Run with: FEE_APP=... python tests/run_e2e.py tests/e2e_security.cjs
// Starts Fee Studio deliberately misconfigured (listening on the network, data folder readable by others) and checks
// that the scan reports it, the one-click folder fix works, and the Security advisor gets the report.
const { chromium, request } = require('playwright');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const assert = require('assert');
const BASE = 'http://127.0.0.1:9199/';
const FEE_PORT = 9201;
const out = process.argv[2];
let step = 0, failed = false, page;
const results = [];
async function t(name, fn) {
  step++;
  try { await fn(); results.push(`ok   ${step}. ${name}`); }
  catch (e) { results.push(`FAIL ${step}. ${name}: ${e.message.split('\n')[0]}`); failed = true; await page.screenshot({ path: `${out}/fail-sec-${step}.png` }).catch(() => {}); }
}
const modalBtn = (label) => page.locator('.modal-back').last().locator('.modal-foot button', { hasText: label });
const goto = async (h) => { await page.evaluate(x => { location.hash = x; }, h); await page.waitForTimeout(300); };
const report = async () => (await (await page.request.get(BASE + 'integrations/security/report')).json());
const finding = (rep, id) => rep.report.sections.flatMap(s => s.findings).find(f => f.id === id);
async function scanAndWait() {
  await page.click('[data-run]');
  await page.waitForSelector('.sec-summary .verdict', { timeout: 5000 });
  await page.waitForFunction(() => !document.querySelector('.sec-progress') && document.querySelector('.sec-counts'), null, { timeout: 120000 });
  return report();
}

(async () => {
  // --- a misconfigured Fee Studio: on all network interfaces, data folder open to everyone
  const feeApp = process.env.FEE_APP;
  const feeData = fs.mkdtempSync(path.join(os.tmpdir(), 'fee-sec-'));
  const feeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fee-root-'));
  fs.symlinkSync(feeData, path.join(feeRoot, 'data'));
  const env = { ...process.env, FEE_DATA_DIR: feeData, PORT: String(FEE_PORT), BIND: '0.0.0.0', OLLAMA_HOST: 'http://127.0.0.1:11999', QUIET: '1' };
  execFileSync('python3', ['-c', "import auth; auth.set_password('Fee-Strong-Pass-2026')"], { cwd: feeApp, env });
  fs.chmodSync(feeData, 0o755);
  const fee = spawn('python3', ['server.py'], { cwd: feeApp, env, stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 1500));

  const browser = await chromium.launch();
  page = await (await browser.newContext({ viewport: { width: 1360, height: 900 } })).newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await t('sign in and open Security from the sidebar', async () => {
      await page.goto(BASE);
      await page.fill('input[name=password]', 'testpass123');
      await page.click('button[type=submit]');
      await page.waitForSelector('.composer');
      await page.click('[data-more-toggle]').catch(() => {});
      await page.click('#sb-nav [data-view=security]');
      await page.waitForSelector('.sec-summary:has-text("Run your first check-up")');
    });
    await t('settings: point the check-up at Fee Studio (address, folder, passwords)', async () => {
      await page.click('[data-set]');
      await page.fill('#sc-url', `http://127.0.0.1:${FEE_PORT}`);
      await page.fill('#sc-dir', feeRoot);
      await page.fill('#sc-fpw', 'Fee-Strong-Pass-2026');
      await page.fill('#sc-spw', 'testpass123');
      await page.check('#sc-lock');
      await modalBtn('Save').click();
      const c = await (await page.request.get(BASE + 'integrations/security/config')).json();
      assert(c.hasFeePassword && c.hasStudioPassword && c.lockoutTest);
      assert(!JSON.stringify(c).includes('Fee-Strong-Pass-2026'), 'passwords are never sent back to the browser');
    });
    let rep;
    await t('run the check-up: three sections, finishes on its own', async () => {
      rep = await scanAndWait();
      const titles = rep.report.sections.map(s => s.title);
      assert.deepEqual(titles, ['Ollama Studio', 'Fee Studio', 'This PC'], titles.join(','));
      await page.screenshot({ path: `${out}/sec-01-report.png`, fullPage: true });
    });
    await t('Ollama Studio: sign-in required, forged writes refused, private to this PC, webhook unguessable', async () => {
      for (const id of ['studio.auth', 'studio.csrf', 'studio.bind', 'studio.hook', 'studio.cookie', 'studio.csrf2', 'studio.lockout', 'studio.lockout-bypass', 'studio.perms'])
        assert.equal(finding(rep, id)?.level, 'ok', id + ': ' + JSON.stringify(finding(rep, id)));
      assert.equal(finding(rep, 'studio.pw').level, 'warn', 'weak password "testpass123" is flagged');
    });
    await t('Fee Studio: reachable from the network → RISK; strong password OK; its data folder open → WARN with a fix', async () => {
      assert.equal(finding(rep, 'fee.bind').level, 'risk', JSON.stringify(finding(rep, 'fee.bind')));
      assert.equal(finding(rep, 'fee.auth').level, 'ok');
      assert.equal(finding(rep, 'fee.pw').level, 'ok');
      assert.equal(finding(rep, 'fee.lockout').level, 'ok');
      assert.equal(finding(rep, 'fee.lockout-bypass').level, 'risk', 'unpatched Fee Studio: fake X-Forwarded-For dodges the limit');
      const p = finding(rep, 'fee.perms');
      assert(p.level === 'warn' && p.autofix, JSON.stringify(p));
      assert(await page.locator('.sec-item.lv-risk:has-text("Fee Studio can be reached directly from the network")').count());
    });
    await t('This PC: port review, Ollama exposure and Tailscale sections are present', async () => {
      const ids = rep.report.sections.find(s => s.id === 'pc').findings.map(f => f.id);
      for (const id of ['pc.portscan', 'pc.ollama', 'pc.tailscale']) assert(ids.includes(id) || ids.includes('pc.tsserve'), id + ' in ' + ids.join(','));
    });
    await t('"Fix it for me" makes the Fee Studio data folder private (after you confirm)', async () => {
      await page.evaluate(() => { document.querySelector('[data-fix="fee.perms"]').closest('details').open = true; });
      await page.click('[data-fix="fee.perms"]');
      await modalBtn('Fix it').click();
      await page.waitForSelector('.toast:has-text("Fixed")');
      assert.equal(fs.statSync(feeData).mode & 0o077, 0, 'group/other access removed');
      const before = rep.report.at; let r2;
      for (let i = 0; i < 120; i++) { r2 = await report(); if (!r2.running && r2.report.at > before) break; await page.waitForTimeout(1000); }
      assert.equal(finding(r2, 'fee.perms').level, 'ok');
    });
    await t('sidebar shows the number of risks', async () => {
      await goto('#/notes'); await goto('#/security');
      await page.waitForSelector('#sb-nav [data-view=security] .nav-badge');
    });
    await t('"Ask the Security advisor" starts a chat that has the report', async () => {
      await page.click('[data-ask]');
      await page.waitForSelector('.composer textarea');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.msg.assistant .md h2:has-text("Mock answer")');
      const last = await (await (await request.newContext()).get('http://127.0.0.1:11999/last')).json();
      const sys = last.messages[0].content;
      assert(sys.includes('Security advisor') && sys.includes('Fee Studio can be reached directly from the network'), sys.slice(0, 300));
      assert((last.tools || []).some(x => x.function.name === 'run_security_scan'), 'advisor has the scan tools');
    });
    await t('the scan never reaches outside this computer', async () => {
      const addrs = [...(rep.report.lan || []), ...(rep.report.tailscale || [])];
      const own = new Set(Object.values(os.networkInterfaces()).flat().map(i => i.address));
      for (const a of addrs) assert(own.has(a), 'scan target is one of this PC\'s own addresses: ' + a);
    });
    await t('no JavaScript errors', async () => assert.deepEqual(errors, []));
  } finally {
    console.log(results.join('\n'));
    await browser.close();
    fee.kill();
    process.exit(failed ? 1 : 0);
  }
})();
