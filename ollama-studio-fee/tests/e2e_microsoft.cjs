// Outlook section (mail, calendars, Teams) against a FAKE Microsoft Graph. Run: python tests/run_e2e.py tests/e2e_microsoft.cjs
const { chromium, devices } = require('playwright');
const assert = require('assert');
const BASE = 'http://127.0.0.1:9199/';
const out = process.argv[2];
const results = []; let failed = false, page, step = 0;
async function t(name, fn) { step++; try { await fn(); results.push(`ok   ${step}. ${name}`); } catch (e) { failed = true; results.push(`FAIL ${step}. ${name}: ${e.message.split('\n')[0]}`); await page.screenshot({ path: `${out}/ms-fail-${step}.png` }).catch(() => {}); } }
const modalBtn = (label) => page.locator('.modal-back').last().locator('.modal-foot button', { hasText: label });
const pad = (n) => String(n).padStart(2, '0');
const local = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00.0000000`;
const at = (mins) => new Date(Date.now() + mins * 6e4);
const sent = []; const remoteHits = [];

const INBOX = [
  { id: 'm1', subject: 'Invoice for November', from: { emailAddress: { name: 'Acme Billing', address: 'billing@acme.test' } }, receivedDateTime: new Date().toISOString(), bodyPreview: 'Please find the invoice attached', isRead: false, hasAttachments: true, importance: 'high', webLink: 'https://outlook.office.com/mail/m1' },
  { id: 'm2', subject: 'Lunch Friday?', from: { emailAddress: { name: 'Sam Lee', address: 'sam@lee.test' } }, receivedDateTime: at(-300).toISOString(), bodyPreview: 'Are you free?', isRead: true, hasAttachments: false, importance: 'normal' },
  { id: 'm3', subject: 'Newsletter', from: { emailAddress: { name: 'News', address: 'news@x.test' } }, receivedDateTime: at(-3000).toISOString(), bodyPreview: 'This week…', isRead: false, hasAttachments: false, importance: 'normal' },
];
const EVENTS = {
  cal1: [
    { id: 'e1', subject: 'Weekly sync with Acme', start: { dateTime: local(at(5)) }, end: { dateTime: local(at(35)) }, isOnlineMeeting: true, onlineMeetingProvider: 'teamsForBusiness', onlineMeeting: { joinUrl: 'https://teams.microsoft.com/l/meetup-join/abc' }, organizer: { emailAddress: { name: 'Fee' } }, attendees: [{ emailAddress: { name: 'Sam Lee' }, status: { response: 'accepted' } }], location: { displayName: 'Microsoft Teams Meeting' } },
    { id: 'e2', subject: 'Dentist', start: { dateTime: local(at(60 * 3)) }, end: { dateTime: local(at(60 * 4)) }, isOnlineMeeting: false, location: { displayName: 'Dr. Roy' } },
    { id: 'e3', subject: 'Quarterly review (Teams)', start: { dateTime: local(at(60 * 24 * 3)) }, end: { dateTime: local(at(60 * 24 * 3 + 60)) }, isOnlineMeeting: true, onlineMeetingProvider: 'teamsForBusiness', onlineMeeting: { joinUrl: 'https://teams.microsoft.com/l/meetup-join/q4' } },
  ],
  cal2: [{ id: 'f1', subject: "Alex's soccer game", start: { dateTime: local(at(120)) }, end: { dateTime: local(at(180)) }, isOnlineMeeting: false }],
};
async function fakeGraph(route) {
  const req = route.request(); const u = new URL(req.url()); const p = decodeURIComponent(u.pathname.replace('/v1.0', ''));
  const json = (o, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(o), headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' } });
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } });
  if (p === '/me/mailFolders') return json({ value: [{ id: 'f-in', displayName: 'Inbox', wellKnownName: 'inbox', unreadItemCount: 2 }, { id: 'f-sent', displayName: 'Sent Items', wellKnownName: 'sentitems' }, { id: 'f-cl', displayName: 'Clients' }] });
  if (p === '/me/mailFolders/inbox/messages') return json({ value: INBOX });
  if (p === '/me/mailFolders/f-cl/messages') return json({ value: [INBOX[1]] });
  if (p === '/me/messages' && u.searchParams.get('$search')) return json({ value: [INBOX[0]] });
  if (p === '/me/messages/m1') return json({ ...INBOX[0], toRecipients: [{ emailAddress: { name: 'Fee', address: 'fee@contoso.test' } }], body: { contentType: 'html', content: '<p>Hello Fee,</p><p>Total due: <b>$1,200</b>.</p><img src="https://tracker.example/pixel.png"><script>window.parent.hacked=1</script>' } });
  if (p === '/me/messages/m2') return json({ ...INBOX[1], toRecipients: [], body: { contentType: 'text', content: 'Are you free Friday at noon?' } });
  if (p === '/me/messages/m1/attachments') return json({ value: [{ id: 'a1', name: 'invoice.txt', size: 40, contentType: 'text/plain', isInline: false }] });
  if (p === '/me/messages/m1/attachments/a1') return json({ id: 'a1', name: 'invoice.txt', contentType: 'text/plain', contentBytes: Buffer.from('Invoice total: 1200 CAD, due Dec 31').toString('base64') });
  if (req.method() === 'POST') { sent.push({ path: p, body: JSON.parse(req.postData() || '{}') }); return json({}, 202); }
  if (p === '/me/calendars') return json({ value: [{ id: 'cal1', name: 'Calendar', color: 'lightBlue', isDefaultCalendar: true, canEdit: true }, { id: 'cal2', name: 'Family', color: 'lightGreen', canEdit: false, owner: { name: 'Alex', address: 'alex@x.test' } }] });
  const m = p.match(/^\/me\/calendars\/(cal\d)\/calendarView$/);
  if (m) { const s = new Date(u.searchParams.get('startDateTime')), e = new Date(u.searchParams.get('endDateTime')); return json({ value: EVENTS[m[1]].filter(ev => { const d = new Date(ev.start.dateTime.replace(/\.\d+$/, '')); return d >= s && d < e; }) }); }
  return json({ error: { message: 'not in fake: ' + p } }, 404);
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 900 } });
  page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await ctx.route('https://graph.microsoft.com/**', fakeGraph);
  ctx.on('request', r => { if (/tracker\.example/.test(r.url())) remoteHits.push(r.url()); });
  await page.goto(BASE); await page.fill('input[name=password]', 'testpass123'); await page.click('button[type=submit]');
  await page.waitForSelector('.composer');

  await t('not connected yet: friendly "connect first" screen', async () => {
    await page.click('#sb-nav [data-view=microsoft]');
    await page.waitForSelector('text=Connect Microsoft 365 first');
  });
  // pretend this browser signed in to Microsoft
  await page.evaluate(() => localStorage.setItem('fs.m365.tokens', JSON.stringify({ access: 'fake', refresh: 'fake', exp: Date.now() + 864e5, account: 'Fee (fee@contoso.test)' })));
  await page.reload(); await page.waitForSelector('.ms-tabs');

  await t('Mail: folders and inbox with unread and important messages', async () => {
    await page.waitForSelector('.ms-msg');
    assert.equal(await page.locator('.ms-msg').count(), 3);
    assert.equal(await page.locator('.ms-msg.unread').count(), 2);
    await page.waitForSelector('.ms-folder:has-text("Clients")');
  });
  await t('opening an email shows it safely: scripts removed, tracking image blocked', async () => {
    await page.click('.ms-msg:has-text("Invoice for November")');
    const f = page.frameLocator('.ms-frame');
    await f.locator('text=Total due').waitFor();
    assert.equal(await f.locator('script').count(), 0, 'script removed');
    await page.waitForSelector('.ms-imgnote:visible');
    await page.waitForTimeout(500);
    assert.equal(remoteHits.length, 0, 'tracker image was requested');
    assert.equal(await page.evaluate(() => window.hacked), undefined);
    await page.screenshot({ path: `${out}/ms-mail.png` });
  });
  await t('reply asks for approval; cancelling sends nothing', async () => {
    await page.click('[data-reply]');
    await page.fill('[name=body]', 'Thanks, paying today.');
    await modalBtn('Send…').click();
    await page.waitForSelector('.modal:has-text("Send this email?") >> text=billing@acme.test');
    await modalBtn('Cancel').click();
    assert.equal(sent.length, 0);
    await modalBtn('Send…').click();
    await modalBtn('Send now').click();
    await page.waitForSelector('.toast:has-text("Email sent")');
    assert.equal(sent[0].path, '/me/messages/m1/reply'); assert.equal(sent[0].body.comment, 'Thanks, paying today.');
  });
  await t('"Draft reply with AI" fills the reply with the local model', async () => {
    await page.click('[data-draft]');
    await page.waitForFunction(() => document.querySelector('[name=body]')?.value.includes('Mock answer'));
    await modalBtn('Cancel').click();
  });
  await t('attachment saved into Files', async () => {
    await page.click('[data-att]');
    await page.waitForSelector('.toast:has-text("invoice.txt saved to Files")');
    await page.evaluate(() => { location.hash = '#/files'; });
    await page.waitForSelector('.org-row:has-text("invoice.txt")');
    await page.evaluate(() => { location.hash = '#/microsoft'; });
    await page.waitForSelector('.ms-msg');
  });
  await t('make a task from an email', async () => {
    await page.click('.ms-msg:has-text("Lunch Friday")');
    await page.waitForSelector('[data-task]');
    await page.click('[data-task]');
    assert.equal(await page.inputValue('.modal [name=title]'), 'Reply: Lunch Friday?');
    await modalBtn('Add task').click();
  });
  await t('search mail and switch folders', async () => {
    await page.fill('[data-q]', 'invoice'); await page.keyboard.press('Enter');
    await page.waitForSelector('.ms-msg'); assert.equal(await page.locator('.ms-msg').count(), 1);
    await page.click('.ms-folder:has-text("Clients")');
    await page.waitForSelector('.ms-msg:has-text("Lunch Friday")'); assert.equal(await page.locator('.ms-msg').count(), 1);
  });
  await t('Calendar: events from all calendars, with a shared calendar that can be hidden', async () => {
    await page.click('[data-tab=calendar]');
    await page.waitForSelector('.ag-ev:has-text("Weekly sync with Acme")');
    await page.waitForSelector('.ag-ev:has-text("soccer game")');
    await page.waitForSelector('.ms-calrow:has-text("Family") >> text=(shared)');
    await page.screenshot({ path: `${out}/ms-calendar.png` });
    await page.uncheck('.ms-calrow:has-text("Family") input');
    await page.waitForSelector('.ag-ev:has-text("Weekly sync")');
    assert.equal(await page.locator('.ag-ev:has-text("soccer game")').count(), 0);
    await page.check('.ms-calrow:has-text("Family") input');
  });
  await t('event details: Join Teams and "Prepare meeting notes"', async () => {
    await page.click('.ag-ev:has-text("Weekly sync with Acme") .ag-main');
    await page.waitForSelector('.modal:has-text("Weekly sync with Acme") >> text=Sam Lee');
    await modalBtn('Prepare meeting notes').click();
    await page.waitForSelector('.note-title');
    assert((await page.inputValue('.note-title')).startsWith('Weekly sync with Acme'));
    assert(/Attendees:\*\* Sam Lee/.test(await page.inputValue('.note-src')));
  });
  await t('new Teams event asks for approval, then is created', async () => {
    await page.evaluate(() => { location.hash = '#/microsoft'; });
    await page.waitForSelector('[data-newev]');
    await page.click('[data-newev]');
    await page.fill('.modal [name=subject]', 'Kick-off with Beta Corp'); await page.check('.modal [name=teams]');
    await page.fill('.modal [name=attendees]', 'ceo@beta.test');
    await modalBtn('Create…').click();
    await page.waitForSelector('.modal:has-text("Create this event?") >> text=ceo@beta.test');
    await modalBtn('Create').click();
    await page.waitForSelector('.toast:has-text("Event created")');
    const ev = sent.find(s => s.path === '/me/calendars/cal1/events');
    assert(ev && ev.body.isOnlineMeeting === true && ev.body.attendees[0].emailAddress.address === 'ceo@beta.test');
  });
  await t('Teams meetings tab: only Teams meetings, next one with a Join button', async () => {
    await page.click('[data-tab=teams]');
    await page.waitForSelector('.ms-next:has-text("Weekly sync with Acme") a:has-text("Join")');
    await page.waitForSelector('.ag-ev:has-text("Quarterly review")');
    assert.equal(await page.locator('.ag-ev:has-text("Dentist")').count(), 0);
    assert.equal(await page.locator('.ag-ev:has-text("soccer")').count(), 0);
    await page.screenshot({ path: `${out}/ms-teams.png` });
  });
  await t('phone: open an email then go back; no sideways scroll', async () => {
    const m = await browser.newContext({ ...devices['iPhone 13'] });
    await m.route('https://graph.microsoft.com/**', fakeGraph);
    await m.addCookies(await ctx.cookies());
    await m.addInitScript(() => { try { localStorage.setItem('fs.m365.tokens', JSON.stringify({ access: 'fake', refresh: 'fake', exp: Date.now() + 864e5 })); localStorage.setItem('fs.ms.tab', 'mail'); } catch {} });
    const p = await m.newPage(); p.on('pageerror', e => errors.push('mobile: ' + e.message));
    await p.goto(BASE + '#/microsoft'); await p.waitForSelector('.ms-msg');
    await p.click('.ms-msg:has-text("Lunch Friday")'); await p.waitForSelector('.ms-back:visible');
    assert(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1, 'overflow');
    await p.screenshot({ path: `${out}/ms-phone.png` });
    await p.click('.ms-back'); await p.waitForSelector('.ms-msg:visible');
    await m.close();
  });
  await t('no JavaScript errors', async () => assert.equal(errors.length, 0, errors.join(' | ')));
  console.log(results.join('\n')); await browser.close(); process.exit(failed ? 1 : 0);
})();
