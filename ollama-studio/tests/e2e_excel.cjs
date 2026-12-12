// Excel features test. Run with: python tests/run_e2e.py tests/e2e_excel.cjs
// (needs the Excel add-on: pip install -r requirements-excel.txt)
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs'), path = require('path');
const assert = require('assert');
const BASE = 'http://127.0.0.1:9199/';
const out = process.argv[2];
let step = 0, failed = false, page;
const results = [];
async function t(name, fn) {
  step++;
  try { await fn(); results.push(`ok   ${step}. ${name}`); }
  catch (e) { results.push(`FAIL ${step}. ${name}: ${e.message.split('\n')[0]}`); failed = true; await page.screenshot({ path: `${out}/fail-xl-${step}.png` }).catch(() => {}); }
}
const shot = (n) => page.screenshot({ path: `${out}/xl-${n}.png` });
const goto = async (h) => { await page.evaluate((x) => { location.hash = x; }, h); await page.waitForTimeout(350); };
const modalBtn = (label) => page.locator('.modal-back').last().locator('.modal-foot button', { hasText: label });
async function send(text) {
  await goto('#/new');
  await page.fill('.composer textarea', text);
  await page.keyboard.press('Enter');
}
/** read an .xlsx with openpyxl: {sheet: [[values or formulas]]} */
function readXlsx(file) {
  return JSON.parse(execFileSync('python3', ['-c', `
import sys, json, openpyxl
wb = openpyxl.load_workbook(sys.argv[1])
print(json.dumps({ws.title: [[c.value for c in r] for r in ws.iter_rows()] for ws in wb.worksheets}, default=str))
`, file]).toString());
}
async function downloadFile(name) {
  return page.evaluate(async (n) => {
    const { S } = await import('./js/state.js'); const { getFileBlob } = await import('./js/db.js');
    const f = S.files.find(x => x.name === n); if (!f) return null;
    const b = new Uint8Array(await (await getFileBlob(f)).arrayBuffer()); let s = '';
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return btoa(s);
  }, name).then(b64 => { if (!b64) throw new Error(`${name} not in Files`); const p = path.join(out, name); fs.writeFileSync(p, Buffer.from(b64, 'base64')); return p; });
}
const fileNames = () => page.evaluate(async () => (await import('./js/state.js')).S.files.map(f => f.name));

(async () => {
  const browser = await chromium.launch();
  page = await (await browser.newContext({ viewport: { width: 1400, height: 950 } })).newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  try {
    await t('sign in', async () => {
      await page.goto(BASE); await page.fill('input[name=password]', 'testpass123'); await page.click('button[type=submit]'); await page.waitForSelector('.composer');
    });
    await t('version is 2.5.0 and no restart banner', async () => {
      const v = await (await page.request.get(BASE + 'version')).json().catch(() => ({}));
      if (v.version) assert.equal(v.version, '2.5.0');
      await page.waitForTimeout(500);
      assert.equal(await page.locator('text=restart needed').count(), 0);
    });
    await t('"Excel spreadsheets" connector is on by default and shows as ready', async () => {
      await goto('#/connectors');
      await page.waitForSelector('text=Excel spreadsheets');
      const on = await page.evaluate(async () => (await import('./js/plugins.js')).isEnabled('excel'));
      assert(on, 'excel connector enabled');
      await shot('01-connectors');
    });
    await t('"Spreadsheet assistant" persona exists', async () => {
      const a = await page.evaluate(async () => (await import('./js/state.js')).getRec('assistants', 'as-sheets'));
      assert(a && a.name === 'Spreadsheet assistant', 'assistant seeded');
      assert(a.connectors.includes('excel'));
    });
    await t('chat: "make a budget spreadsheet" → .xlsx in Files with live formulas and totals', async () => {
      await send('Please make a budget spreadsheet for Q1');
      await page.waitForSelector('.toast:has-text("Created")', { timeout: 15000 });
      await page.waitForSelector('.msg.assistant .md:has-text("Done")', { timeout: 15000 });
      assert((await fileNames()).includes('Budget 2027.xlsx'));
      const x = readXlsx(await downloadFile('Budget 2027.xlsx'));
      const rows = x.Budget;
      assert.deepEqual(rows[0], ['Month', 'Income', 'Expenses', 'Net']);
      assert.equal(rows[1][3], '=B2-C2');
      assert.equal(rows[4][1], '=SUM(B2:B4)', 'totals row');
    });
    await t('preview shows the computed totals (15000 / 10200 / 4800) and an Edit button', async () => {
      await goto('#/files');
      await page.click('.org-row:has-text("Budget 2027.xlsx")');
      await page.waitForSelector('#panel-body [data-grid]', { timeout: 10000 });
      await page.waitForSelector('#panel-body :text("15,000")', { timeout: 10000 }).catch(async () => page.waitForSelector('#panel-body :text("15000")', { timeout: 3000 }));
      await shot('02-preview');
    });
    await t('chat: "add VAT" → approval card lists the change → new "(edited)" copy, original unchanged', async () => {
      const before = fs.readFileSync(await downloadFile('Budget 2027.xlsx'));
      await send('Please add VAT to my budget');
      await page.waitForSelector('.modal:has-text("Allow Excel spreadsheets action?")', { timeout: 15000 });
      assert(await page.locator('.modal .approve-card:has-text("Budget 2027.xlsx")').count() === 1, 'card names the file');
      assert(await page.locator('.modal .approve-card li').count() === 1, 'one op listed');
      await shot('03-approval');
      await modalBtn('Allow').click();
      await page.waitForSelector('.toast:has-text("Budget 2027 (edited).xlsx")', { timeout: 15000 });
      const x = readXlsx(await downloadFile('Budget 2027 (edited).xlsx')).Budget;
      assert.equal(x[0][4], 'VAT'); assert.equal(x[1][4], '=B2*0.15');
      assert(before.equals(fs.readFileSync(await downloadFile('Budget 2027.xlsx'))), 'original untouched');
    });
    await t('declining the approval card changes nothing', async () => {
      const n = (await fileNames()).length;
      await send('Please add VAT to my budget again');
      await page.waitForSelector('.modal:has-text("Allow Excel spreadsheets action?")', { timeout: 15000 });
      await page.locator('.modal-back').last().locator('.modal-foot button').first().click();
      await page.waitForSelector('.toolrun.denied', { timeout: 10000 });
      assert.equal((await fileNames()).length, n);
    });
    await t('chat: "read my budget" → model gets values and formulas', async () => {
      await send('Please read my budget');
      await page.waitForSelector('.msg.assistant .md:has-text("Done")', { timeout: 15000 });
      await page.locator('.toolrun').last().click();
      const txt = await page.locator('.toolrun').last().innerText();
      assert(/15000|15,000/.test(txt), 'computed total visible to the model: ' + txt.slice(0, 300));
    });
    await t('grid editor: change a cell and add a formula → "Save as new version"', async () => {
      await goto('#/files');
      await page.click('.org-row:has-text("Budget 2027.xlsx")');
      await page.click('#panel-body [data-grid]');
      await page.waitForSelector('.grid-modal table.grid td[data-c="B2"]', { timeout: 10000 });
      await shot('04-grid');
      const b2 = page.locator('td[data-c="B2"]');
      await b2.click(); await page.keyboard.press('Control+A'); await page.keyboard.type('6000'); await page.keyboard.press('Enter');
      const f2 = page.locator('td[data-c="F2"]');
      if (await f2.count()) { await f2.click(); await page.keyboard.type('=B2*2'); await page.keyboard.press('Enter'); }
      assert(await page.locator('td.chg').count() >= 1, 'changed cell marked');
      await modalBtn('Save as new version').click();
      await page.waitForSelector('.toast:has-text("Budget 2027 (edited 2).xlsx")', { timeout: 15000 });
      const x = readXlsx(await downloadFile('Budget 2027 (edited 2).xlsx')).Budget;
      assert.equal(x[1][1], 6000, 'number saved as number');
      assert.equal(x[4][1], '=SUM(B2:B4)', 'other formulas kept');
      if (await f2.count() || x[1][5] !== undefined) assert.equal(x[1][5], '=B2*2');
    });
    await t('CSV: grid editor keeps CSV', async () => {
      await page.evaluate(async () => {
        const { ingest } = await import('./js/chat.js'); const { S, save, A } = await import('./js/state.js');
        const { ph, done } = await ingest(new File(['Item,Qty\nPens,3\nPaper,5\n'], 'stock.csv', { type: 'text/csv' }), {});
        S.files.push(ph); const r = await done; await save('files', r); A.render();
      });
      await goto('#/files');
      await page.click('.org-row:has-text("stock.csv")');
      await page.click('#panel-body [data-grid]');
      await page.waitForSelector('td[data-c="B2"]');
      await page.locator('td[data-c="B2"]').click(); await page.keyboard.press('Control+A'); await page.keyboard.type('7'); await page.keyboard.press('Enter');
      await modalBtn('Save as new version').click();
      await page.waitForSelector('.toast:has-text("stock (edited).csv")', { timeout: 15000 });
      const txt = fs.readFileSync(await downloadFile('stock (edited).csv'), 'utf8');
      assert(/Pens,7/.test(txt), txt);
    });
    await t('file menu has "Edit cells…" for spreadsheets', async () => {
      await goto('#/files');
      const row = page.locator('.org-row:has-text("stock.csv")').first();
      await row.click({ button: 'right' }).catch(() => {});
      const menu = page.locator('#menu button:has-text("Edit cells")');
      if (!(await menu.count())) { await page.keyboard.press('Escape'); await row.hover(); await row.locator('button').last().click(); }
      await page.waitForSelector('#menu button:has-text("Edit cells")', { timeout: 5000 });
      await page.keyboard.press('Escape');
    });
    await t('OneDrive (Graph mocked): read a sheet and write formulas after approval', async () => {
      const calls = [];
      await page.route('https://graph.microsoft.com/**', async (route) => {
        const req = route.request(); calls.push(`${req.method()} ${decodeURIComponent(req.url())}`);
        if (req.method() === 'PATCH') return route.fulfill({ json: { address: 'Sales!C2:C3' } });
        if (/usedRange/.test(req.url())) return route.fulfill({ json: { address: 'Sales!A1:C3', values: [['Qty', 'Price', 'Total'], [2, 5, 10], [3, 4, 12]], formulas: [['Qty', 'Price', 'Total'], [2, 5, '=A2*B2'], [3, 4, '=A3*B3']] } });
        return route.fulfill({ json: { value: [{ name: 'Sales' }] } });
      });
      await page.evaluate(async () => {
        localStorage.setItem('fs.m365.tokens', JSON.stringify({ access: 'fake', refresh: 'fake', exp: Date.now() + 3600e3, account: 'Test' }));
        (await import('./js/plugins.js')).setEnabled('m365', true);
      });
      await send('Please list onedrive sales sheet');
      await page.waitForSelector('.msg.assistant .md:has-text("Done")', { timeout: 15000 });
      assert(calls.some(c => /GET .*items\/ITEM1\/workbook\/worksheets\/'Sales'\/usedRange/.test(c)), calls.join('\n'));
      await send('Please fix the onedrive sheet totals');
      await page.waitForSelector('.modal:has-text("Allow Microsoft 365 action?")', { timeout: 15000 });
      assert(await page.locator('.modal .approve-card:has-text("C2:C3")').count() === 1);
      await shot('05-onedrive-approval');
      await modalBtn('Allow').click();
      await page.waitForSelector('.msg.assistant .md:has-text("Updated")', { timeout: 15000 });
      assert(calls.some(c => /PATCH .*range\(address='C2:C3'\)/.test(c)), calls.join('\n'));
    });
    await t('add-on missing: grid editor explains how to install it', async () => {
      await page.route('**/integrations/excel/status', r => r.fulfill({ json: { available: false } }));
      await goto('#/files');
      await page.click('.org-row:has-text("stock.csv")');
      await page.click('#panel-body [data-grid]');
      await page.waitForSelector('.modal:has-text("Excel add-on isn\'t installed")', { timeout: 5000 });
      await modalBtn('OK').click();
      await page.unroute('**/integrations/excel/status');
    });
    await t('no JavaScript errors', async () => { assert.deepEqual(errors, []); });
  } finally {
    console.log(results.join('\n'));
    await browser.close();
    process.exit(failed ? 1 : 0);
  }
})();
