// Voice test: offline Whisper (stand-in), graphics-card fallback, voice conversation, browser-recognition fallback, clear errors.
// Run with: PYTHONPATH=tests/fake_whisper python tests/run_e2e.py tests/e2e_voice.cjs
const { chromium } = require('playwright');
const path = require('path');
const assert = require('assert');
const BASE = 'http://127.0.0.1:9199/';
const out = process.argv[2];
let step = 0, failed = false, page, browser;
const results = [];
async function t(name, fn) {
  step++;
  try { await fn(); results.push(`ok   ${step}. ${name}`); }
  catch (e) { results.push(`FAIL ${step}. ${name}: ${e.message.split('\n')[0]}`); failed = true; await page.screenshot({ path: `${out}/fail-voice-${step}.png` }).catch(() => {}); }
}
async function newPage(initScript) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, permissions: ['microphone'] });
  const p = await ctx.newPage();
  if (initScript) await p.addInitScript(initScript);
  await p.goto(BASE);
  if (await p.locator('input[name=password]').count()) { await p.fill('input[name=password]', 'testpass123'); await p.click('button[type=submit]'); }
  await p.waitForSelector('.composer');
  await p.waitForTimeout(800);
  return p;
}

(async () => {
  const wav = path.join(__dirname, 'voice_sample.wav');
  browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}%noloop`] });
  const errors = [];
  try {
    page = await newPage();
    page.on('pageerror', e => errors.push(e.message));
    await t('Whisper status: installed, graphics card failed → running on the processor, ready', async () => {
      let s;
      for (let i = 0; i < 20; i++) { s = await page.evaluate(() => fetch('stt/status').then(r => r.json())); if (s.ready) break; await page.waitForTimeout(250); }
      assert(s.available && s.ready && s.device === 'cpu' && !s.error, JSON.stringify(s));
    });
    await t('"Test my voice setup" (Settings → Voice): microphone, recognition, a real sentence, model all pass', async () => {
      await page.click('#open-settings'); await page.click('[data-tab=voice]');
      await page.click('[data-voice-check]');
      await page.waitForSelector('.vt-verdict .pv-note', { timeout: 40000 });
      const lv = await page.$$eval('.vt-row', rs => rs.map(r => [r.querySelector('b').textContent, r.dataset.level, r.querySelector('.vt-msg').textContent]));
      const get = (k) => lv.find(r => r[0].startsWith(k));
      for (const k of ['Secure page', 'Microphone', 'Speech recognition', 'Say something', 'Assistant model']) assert.equal(get(k)?.[1], 'ok', JSON.stringify(get(k)));
      assert(get('Say something')[2].includes('hello from the test'));
      assert(get('Speech recognition')[2].includes('processor'));
      await page.screenshot({ path: `${out}/voice-01-check.png` });
      await page.keyboard.press('Escape');
    });
    await t('voice conversation: speak → it is transcribed, sent, answered, then it listens again', async () => {
      await page.close();
      page = await newPage(); page.on('pageerror', e => errors.push(e.message));
      await page.click('.composer [data-act=voice]');
      await page.waitForSelector('.voice-bar:has-text("Listening")');
      await page.waitForSelector('.msg.user .bubble:has-text("hello from the test")', { timeout: 30000 });
      await page.waitForSelector('.msg.assistant .md h2:has-text("Mock answer")', { timeout: 20000 });
      await page.waitForSelector('.voice-bar:has-text("Listening")', { timeout: 30000 });
      await page.screenshot({ path: `${out}/voice-02-conversation.png` });
      await page.click('[data-v=end]');
      assert(await page.locator('.voice-bar').isHidden());
    });
    await t('browser recognition fails (no internet / Brave) → switches to offline Whisper by itself', async () => {
      await page.close();
      page = await newPage(() => {
        class FakeRec { start() { setTimeout(() => { this.onerror?.({ error: 'network' }); this.onend?.(); }, 100); } stop() {} }
        window.webkitSpeechRecognition = FakeRec; window.SpeechRecognition = FakeRec;
      });
      page.on('pageerror', e => errors.push(e.message));
      await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('fs.settings') || '{}'); s.sttEngine = 'browser'; localStorage.setItem('fs.settings', JSON.stringify(s)); });
      await page.reload(); await page.waitForSelector('.composer'); await page.waitForTimeout(800);
      await page.click('.composer [data-act=voice]');
      await page.waitForSelector('.toast:has-text("switched to offline speech recognition")', { timeout: 10000 });
      await page.waitForSelector('.msg.user .bubble:has-text("hello from the test")', { timeout: 30000 });
      await page.click('[data-v=end]').catch(() => {});
    });
    await t('nothing available → voice stops once with a clear message and a "Test my voice setup" button (no endless retry)', async () => {
      await page.close();
      page = await newPage(() => { delete window.webkitSpeechRecognition; delete window.SpeechRecognition; });
      page.on('pageerror', e => errors.push(e.message));
      await page.route('**/stt/status', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"available":false}' }));
      await page.reload(); await page.waitForSelector('.composer'); await page.waitForTimeout(800);
      let requests = 0; page.on('request', r => { if (r.url().endsWith('/stt')) requests++; });
      await page.click('.composer [data-act=voice]');
      await page.waitForSelector('.toast:has-text("install.bat")', { timeout: 5000 });
      assert(await page.locator('.toast button:has-text("Test my voice setup")').count() || await page.locator('.toast:has-text("Install offline")').count());
      await page.waitForTimeout(2000);
      assert(await page.locator('.voice-bar').isHidden(), 'voice mode switched off');
      assert.equal(requests, 0);
    });
    await t('microphone refused → clear instructions, not a silent failure', async () => {
      await page.close();
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
      page = await ctx.newPage(); page.on('pageerror', e => errors.push(e.message));
      await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error('denied'), { name: 'NotAllowedError' })); });
      await page.goto(BASE); await page.fill('input[name=password]', 'testpass123'); await page.click('button[type=submit]'); await page.waitForSelector('.composer'); await page.waitForTimeout(800);
      await page.click('.composer [data-act=voice]');
      await page.waitForSelector('.toast:has-text("Microphone access was refused")', { timeout: 5000 });
    });
    await t('no JavaScript errors', async () => assert.deepEqual(errors, []));
  } finally {
    console.log(results.join('\n'));
    await browser.close();
    process.exit(failed ? 1 : 0);
  }
})();
