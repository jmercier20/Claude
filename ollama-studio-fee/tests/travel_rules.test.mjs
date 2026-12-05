// Unit tests for the stay rules. Run: node tests/travel_rules.test.mjs
import assert from 'assert';
import { status, checkPlan, spt, daySet, lastLegalDay, earliestEntryFor, RULES, toDay, toISO } from '../public/js/travel-rules.js';

const S = (entry, exit, extra = {}) => ({ region: 'schengen', entry, exit, ...extra });
const U = (entry, exit, extra = {}) => ({ region: 'usa', entry, exit, ...extra });
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('ok  ', name); };

ok('Schengen: Jan 1 – Mar 31 2026 is exactly 90 days and legal', () => {
  const r = checkPlan([S('2026-01-01', '2026-03-31')], 'schengen');
  assert.equal(r.ok, true);
});
ok('Schengen: one more day (Apr 1) is an overstay on Apr 1', () => {
  const r = checkPlan([S('2026-01-01', '2026-04-01')], 'schengen');
  assert.equal(r.ok, false); assert.equal(r.firstOverstay, '2026-04-01'); assert.equal(r.usedThatDay, 91);
});
ok('Schengen: after a full 90 days, earliest return for another 90 is Jun 30 (and leave by Sep 27)', () => {
  const set = daySet([S('2026-01-01', '2026-03-31')], 'schengen');
  const e = earliestEntryFor(set, toDay('2026-04-01'), 90, RULES.schengen);
  assert.equal(toISO(e), '2026-06-30');
  assert.equal(toISO(lastLegalDay(set, e, RULES.schengen)), '2026-09-27');
});
ok('Schengen: planned trip check suggests a leave-by date and an earliest start', () => {
  const r = checkPlan([S('2026-01-01', '2026-03-01')], 'schengen', { entry: '2026-05-01', exit: '2026-06-30' }, '2026-04-10');
  // Jan 1–Mar 1 = 60 days, all still inside the 180-day window in May, so only 30 more days fit
  assert.equal(r.ok, false);
  assert.equal(r.leaveBy, '2026-05-30'); // May 1 + 29 days = 60 + 30 = 90
});
ok('Schengen: currently inside since Nov 1 → 35 days used on Dec 5, must leave by Jan 29', () => {
  const st = status([S('2026-11-01', '')], 'schengen', '2026-12-05');
  assert.equal(st.inside, true); assert.equal(st.used, 35); assert.equal(st.left, 55);
  assert.equal(st.mustLeaveBy, '2027-01-29');
});
ok('Schengen: planned trips are not counted as used days', () => {
  const st = status([S('2027-03-01', '2027-03-20', { planned: true })], 'schengen', '2026-12-05');
  assert.equal(st.used, 0);
});
ok('USA: Jan 1 – Jul 1 2026 is 182 days and legal; Jul 2 is over', () => {
  assert.equal(checkPlan([U('2026-01-01', '2026-07-01')], 'usa').ok, true);
  const r = checkPlan([U('2026-01-01', '2026-07-02')], 'usa');
  assert.equal(r.ok, false); assert.equal(r.firstOverstay, '2026-07-02');
});
ok('USA: snowbird split over New Year counts within any 12 months', () => {
  // Oct 15 2025 – Apr 15 2026 = 183 days → over on the last day
  const r = checkPlan([U('2025-10-15', '2026-04-15')], 'usa');
  assert.equal(r.ok, false); assert.equal(r.firstOverstay, '2026-04-15');
});
ok('IRS substantial presence: 120/120/120 days → 180, not met; 2 more days possible', () => {
  const stays = [U('2024-01-01', '2024-04-29'), U('2025-01-01', '2025-04-30'), U('2026-01-01', '2026-04-30')];
  const r = spt(stays, 2026);
  assert.equal(r.days, 120); assert.equal(r.prev, 120); assert.equal(r.prev2, 120);
  assert.equal(r.total, 180); assert.equal(r.meets, false); assert.equal(r.roomLeft, 2);
  const r2 = spt([...stays, U('2026-06-01', '2026-06-03')], 2026); // +3 days → 183
  assert.equal(r2.meets, true);
});
console.log(`\n${n} travel rule tests passed`);
