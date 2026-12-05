// PDF -> DXF converter test. Run with: python tests/run_e2e.py tests/e2e_pdf2dxf.cjs
// (needs the CAD add-on: pip install -r requirements-cad.txt, plus reportlab + Pillow for the sample PDFs)
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const assert = require('assert');
const BASE = 'http://127.0.0.1:9199/';
const out = process.argv[2];
const samples = fs.mkdtempSync(path.join(os.tmpdir(), 'dxf-samples-'));
execFileSync('python3', [path.join(__dirname, 'make_cad_samples.py'), samples]);
let step = 0, failed = false, page;
const results = [];
async function t(name, fn) {
  step++;
  try { await fn(); results.push(`ok   ${step}. ${name}`); }
  catch (e) { results.push(`FAIL ${step}. ${name}: ${e.message.split('\n')[0]}`); failed = true; await page.screenshot({ path: `${out}/fail-dxf-${step}.png` }).catch(() => {}); }
}
/** read a DXF (or the .dxf inside a ZIP) with ezdxf and report what is on each layer */
function inspect(file) {
  return JSON.parse(execFileSync('python3', ['-c', `
import sys, io, json, zipfile, ezdxf
from ezdxf import bbox
data = open(sys.argv[1], 'rb').read(); files = []
if data[:2] == b'PK':
    z = zipfile.ZipFile(io.BytesIO(data)); files = z.namelist(); data = z.read([n for n in files if n.endswith('.dxf')][0])
doc = ezdxf.read(io.StringIO(data.decode())); msp = doc.modelspace()
lay = {}
for e in msp: lay.setdefault(e.dxf.layer, []).append(e.dxftype())
lines = [e for e in msp if e.dxf.layer == 'LINES']
ext = bbox.extents(lines) if lines else None
print(json.dumps({'files': files, 'audit': len(doc.audit().errors), 'units': doc.header.get('$INSUNITS'),
  'layers': {k: len(v) for k, v in lay.items()}, 'types': sorted({t for v in lay.values() for t in v}),
  'texts': [e.dxf.text for e in msp.query('TEXT')], 'w': ext.size.x if ext else 0, 'h': ext.size.y if ext else 0}))
`, file]).toString());
}
const modal = () => page.locator('.modal-back').last();
async function upload(file) {
  await page.evaluate(() => { location.hash = '#/files'; }); await page.waitForTimeout(300);
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-up]')]);
  await fc.setFiles(file);
  await page.waitForSelector(`.org-row:has-text("${path.basename(file)}")`, { timeout: 15000 });
  await page.waitForTimeout(600);
  await page.click(`.org-row:has-text("${path.basename(file)}")`);
  await page.waitForSelector('#panel-body [data-dxf]', { timeout: 15000 });
}
/** click at PDF page coordinates (points) given as fractions of the page */
async function clickAt(fx, fy) {
  const box = await page.locator('#dx-canvas').boundingBox();
  await page.mouse.click(box.x + fx * box.width, box.y + fy * box.height);
}
async function convertAndDownload() {
  await modal().locator('.modal-foot button', { hasText: 'Convert' }).click();
  await page.waitForSelector('.dxf-done', { timeout: 60000 });
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-get]')]);
  const p = path.join(out, dl.suggestedFilename()); await dl.saveAs(p); return p;
}

(async () => {
  const browser = await chromium.launch();
  page = await (await browser.newContext({ viewport: { width: 1400, height: 950 }, acceptDownloads: true })).newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  try {
    await t('sign in', async () => {
      await page.goto(BASE); await page.fill('input[name=password]', 'testpass123'); await page.click('button[type=submit]'); await page.waitForSelector('.composer');
    });
    await t('vector PDF: detected as vector, "Convert to DXF" opens the converter', async () => {
      await upload(path.join(samples, 'vector.pdf'));
      await page.click('#panel-body [data-dxf]');
      await page.waitForSelector('.dxf-kind:has-text("Vector drawing")', { timeout: 15000 });
    });
    let vec;
    await t('vector: calibrate the 300 pt room width as 10 m → room is exactly 10 m wide in the DXF', async () => {
      await clickAt(100 / 595, 1 - 380 / 842); await clickAt(400 / 595, 1 - 380 / 842);
      await page.fill('#dx-len', '10'); await page.selectOption('#dx-units', 'm');
      await page.waitForSelector('.dxf-cal:has-text("Whole page")');
      await page.screenshot({ path: `${out}/dxf-01-vector-dialog.png` });
      vec = inspect(await convertAndDownload());
      assert.equal(vec.audit, 0); assert.equal(vec.units, 6, 'metres');
      assert(Math.abs(vec.w - 10) < 0.15, `width ${vec.w}`);
      assert(Math.abs(vec.h - 200 / 300 * 10) < 0.15, `height ${vec.h}`);
    });
    await t('vector: text is editable text; the red line is on its own colour layer', async () => {
      assert(vec.texts.includes('10 m') && vec.texts.includes('SALLE DE CONFERENCE'), vec.texts.join('|'));
      assert(Object.keys(vec.layers).some(l => l.startsWith('COLOR-FF0000')), JSON.stringify(vec.layers));
    });
    await t('the DXF is also saved in Files next to the PDF (the PDF is unchanged)', async () => {
      await page.keyboard.press('Escape');
      await page.evaluate(() => { location.hash = '#/notes'; }); await page.evaluate(() => { location.hash = '#/files'; }); await page.waitForTimeout(500);
      assert(await page.locator('.org-row:has-text("vector.dxf")').count());
      assert(await page.locator('.org-row:has-text("vector.pdf")').count());
    });
    await t('scanned PDF: detected as a scan; layers and options are offered', async () => {
      await upload(path.join(samples, 'scan.pdf'));
      await page.click('#panel-body [data-dxf]');
      await page.waitForSelector('.dxf-kind:has-text("Scanned page")', { timeout: 15000 });
      for (const id of ['#dx-under', '#dx-details', '#dx-notes', '#dx-square']) assert(await page.isChecked(id), id);
    });
    let scan;
    await t('scan: calibrate the 1700 px dimension line as 17 m → walls come out 17 m wide', async () => {
      await clickAt(400 / 2550, 2000 / 3300); await clickAt(2100 / 2550, 2000 / 3300);
      await page.fill('#dx-len', '17');
      await page.screenshot({ path: `${out}/dxf-02-scan-dialog.png` });
      const file = await convertAndDownload();
      scan = inspect(file);
      assert.equal(scan.audit, 0);
      assert(scan.files.some(n => n.endsWith('.dxf')) && scan.files.some(n => n.endsWith('-scan.png')), scan.files.join(','));
      assert(Math.abs(scan.w - 17) < 0.25, `width ${scan.w}`);
      assert(scan.layers.LINES >= 6 && scan.layers.NOTES >= 2 && scan.layers.SCAN === 1, JSON.stringify(scan.layers));
      await page.screenshot({ path: `${out}/dxf-03-scan-done.png` });
    });
    await t('scan: the red handwriting is only on NOTES, not mixed into LINES', async () => {
      assert(scan.layers.NOTES >= 2);
      assert(scan.layers.LINES <= 14, 'no extra lines from the red X: ' + scan.layers.LINES);
    });
    await t('without the CAD add-on the window says how to install it', async () => {
      await page.keyboard.press('Escape');
      await page.route('**/integrations/pdf2dxf/status', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"scan":false,"vector":false}' }));
      await page.click('#panel-body [data-dxf]');
      await page.waitForSelector('.dxf-opts:has-text("install.bat")', { timeout: 15000 });
      await page.unroute('**/integrations/pdf2dxf/status');
      await page.keyboard.press('Escape');
    });
    if (process.env.PLAN_PDF) await t('real plan (PLAN_PDF): page 1 converts', async () => {
      await upload(process.env.PLAN_PDF);
      await page.click('#panel-body [data-dxf]');
      await page.waitForSelector('.dxf-kind:has-text("Scanned page")', { timeout: 20000 });
      const r = inspect(await convertAndDownload());
      assert(r.audit === 0 && r.layers.LINES > 100, JSON.stringify(r.layers));
      await page.screenshot({ path: `${out}/dxf-04-real-plan.png` });
    });
    await t('no JavaScript errors', async () => assert.deepEqual(errors, []));
  } finally {
    console.log(results.join('\n'));
    await browser.close();
    process.exit(failed ? 1 : 0);
  }
})();
