// Interrupting the assistant by voice while it talks.
// Run with: PYTHONPATH=tests/fake_whisper FAKE_WHISPER_SCRIPT=<file> python tests/run_e2e.py tests/e2e_bargein.cjs
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const assert = require('assert');
const BASE = 'http://127.0.0.1:9199/';
const out = process.argv[2];
const script = process.env.FAKE_WHISPER_SCRIPT;
let step = 0, failed = false, page, browser;
const results = [];
async function t(name, fn) {
  step++; console.log('START', step, name.slice(0, 50), new Date().toISOString().slice(11, 19));
  try { await fn(); results.push(`ok   ${step}. ${name}`); }
  catch (e) { results.push(`FAIL ${step}. ${name}: ${e.message.split('\n')[0]}`); failed = true; await page.screenshot({ path: `${out}/fail-barge-${step}.png` }).catch(() => {}); }
}
// a speaker that keeps "talking" until it is cancelled, and counts cancels
const FAKE_SPEAKER = () => {
  let q = [];
  window.__cancels = 0; window.__spoken = [];
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
    speak(u) { q.push(u); window.__spoken.push(u.text); }, cancel() { window.__cancels++; const old = q; q = []; old.forEach(u => u.onend?.()); },
    getVoices: () => [], pause() {}, resume() {}, speaking: false, onvoiceschanged: null } });
};
async function endVoice() {
  for (let i = 0; i < 5 && await page.locator('.voice-bar').isVisible(); i++) { await endVoice(); await page.waitForTimeout(200); }
  assert(await page.locator('.voice-bar').isHidden(), 'voice mode ended');
}
async function open(bargeMode) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, permissions: ['microphone'] });
  const p = await ctx.newPage();
  await p.addInitScript(FAKE_SPEAKER);
  await p.goto(BASE);
  if (await p.locator('input[name=password]').count()) { await p.fill('input[name=password]', 'testpass123'); await p.click('button[type=submit]'); }
  await p.waitForSelector('.composer');
  await p.evaluate((m) => { const s = JSON.parse(localStorage.getItem('fs.settings') || '{}'); s.bargeIn = m; s.sttEngine = 'auto'; localStorage.setItem('fs.settings', JSON.stringify(s)); }, bargeMode);
  await p.reload(); await p.waitForSelector('.composer'); await p.waitForTimeout(1200);
  return p;
}

(async () => {
  const wav = path.join(__dirname, 'voice_sample.wav'); // 1.2 s of sound + 3 s silence, repeating
  browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`] });
  const errors = [];
  setInterval(async () => { try { console.log('  ..bar:', await page?.textContent('.voice-bar', { timeout: 500 }).catch(() => '-'), '| msgs:', await page?.locator('.msg').count(), '| cancels:', await page?.evaluate(() => window.__cancels).catch(() => '?')); } catch {} }, 5000);
  try {
    await t('stop-word recognition: "stop", "wait, what about Tuesday?", French; long sentences ignored', async () => {
      page = await open('keyword'); page.on('pageerror', e => errors.push(e.message));
      const r = await page.evaluate(async () => { const { matchStop } = await import('./js/bargein.js');
        return ['stop', 'Stop!', 'wait, what about Tuesday?', 'okay stop talking', 'arrête', 'attends, et demain ?', 'cancel that',
          'the bus will stop at the next station and then continue', 'please continue', 'stopwatch'].map(x => [x, matchStop(x)]); });
      const get = (x) => r.find(e => e[0] === x)[1];
      for (const x of ['stop', 'Stop!', 'okay stop talking', 'arrête', 'cancel that']) assert(get(x).stop, x);
      assert.equal(get('wait, what about Tuesday?').rest, 'what about Tuesday?');
      assert.equal(get('attends, et demain ?').rest, 'et demain ?');
      for (const x of ['the bus will stop at the next station and then continue', 'please continue', 'stopwatch']) assert(!get(x).stop, x);
    });
    await t('say "wait, what about Tuesday" while it talks → it stops talking and answers the new question', async () => {
      fs.writeFileSync(script, 'tell me a long story\nwait, what about Tuesday?\n');
      await page.click('.composer [data-act=voice]');
      await page.waitForSelector('.msg.user .bubble:has-text("tell me a long story")', { timeout: 30000 });
      await page.waitForSelector('.voice-bar:has-text("say “stop”")', { timeout: 15000 });
      await page.screenshot({ path: `${out}/barge-01-speaking.png` });
      await page.waitForSelector('.msg.user .bubble:has-text("what about Tuesday?")', { timeout: 30000 });
      assert(await page.evaluate(() => window.__cancels) >= 1, 'speech was cancelled');
      assert.equal(await page.locator('.msg.user').count(), 2);
      await page.waitForSelector('.msg.assistant >> nth=1');
      await endVoice();
    });
    await t('its own voice (long sentences) does not stop it; only a stop word does', async () => {
      fs.writeFileSync(script, 'what is on my list\nhere is a long sentence that sounds like the assistant itself speaking\nstop\n');
      await page.click('.composer [data-act=voice]');
      await page.waitForSelector('.msg.user .bubble:has-text("what is on my list")', { timeout: 30000 });
      const before = await page.evaluate(() => window.__cancels);
      await page.waitForFunction((b) => window.__cancels > b, before, { timeout: 30000 }); // the later "stop"
      await page.waitForSelector('.voice-bar:has-text("Listening")', { timeout: 10000 });
      assert(!(await page.locator('.msg.user .bubble:has-text("long sentence")').count()), 'the long sentence was not treated as a question');
      await endVoice();
    });
    await t('"Any speech" mode (headset): talking at all interrupts it', async () => {
      await page.close();
      fs.writeFileSync(script, 'give me the news\n');
      page = await open('any'); page.on('pageerror', e => errors.push(e.message));
      await page.click('.composer [data-act=voice]');
      await page.waitForSelector('.msg.user .bubble:has-text("give me the news")', { timeout: 30000 });
      await page.waitForSelector('.voice-bar:has-text("just talk")', { timeout: 15000 });
      await page.waitForFunction(() => window.__cancels >= 2, null, { timeout: 20000 });
      await page.waitForSelector('.voice-bar:has-text("Listening")', { timeout: 10000 });
      await endVoice();
    });
    await t('tapping the bar while the answer is still being written stops it and listens again (old bug)', async () => {
      await page.close();
      fs.writeFileSync(script, 'hello there\n');
      page = await open('off'); page.on('pageerror', e => errors.push(e.message));
      await page.route('**/ollama/api/chat', async (route) => { await new Promise(r => setTimeout(r, 400)); route.continue(); });
      await page.click('.composer [data-act=voice]');
      await page.waitForSelector('.msg.user .bubble:has-text("hello there")', { timeout: 30000 });
      await page.waitForSelector('.voice-bar:has-text("tap here")', { timeout: 15000 });
      await page.click('.voice-bar span >> nth=0');
      await page.waitForSelector('.voice-bar:has-text("Listening")', { timeout: 10000 });
      await endVoice();
    });
    await t('Settings → Voice offers the three interrupt modes', async () => {
      await page.click('#open-settings'); await page.click('[data-tab=voice]');
      const opts = await page.$$eval('select[name=bargeIn] option', os => os.map(o => o.value));
      assert.deepEqual(opts, ['keyword', 'any', 'off']);
      await page.screenshot({ path: `${out}/barge-02-settings.png` });
      await page.keyboard.press('Escape');
    });
    await t('no JavaScript errors', async () => assert.deepEqual(errors, []));
  } finally {
    console.log(results.join('\n'));
    await browser.close();
    process.exit(failed ? 1 : 0);
  }
})();
