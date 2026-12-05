// Travel days: track stays in the Schengen area (90/180 rule) and the USA (182 days / 12 months + IRS 183-day test).
import { icon } from './icons.js';
import { uid } from './db.js';
import { $, $$, esc, toast, modal, confirmModal } from './ui.js';
import { S, A, save, remove } from './state.js';
import { RULES, SCHENGEN, NOT_SCHENGEN_EUROPE, status, checkPlan, spt, daySet, toDay, toISO, todayISO, fmt } from './travel-rules.js';

const PASSPORT = 'Canadian passport';
const REGION_LABEL = { schengen: 'Europe · Schengen', usa: 'USA', other: 'Other (not counted)' };
export const stays = () => S.stays.filter(s => !s.archived);
export function regionOf(country) {
  const c = String(country || '').trim().toLowerCase();
  if (!c) return 'other';
  if (/^(usa|us|u\.s\.a?\.?|united states( of america)?|america)$/.test(c) || /hawaii|florida|arizona|california|nevada|texas|new york/.test(c)) return 'usa';
  if (SCHENGEN.some(x => x.toLowerCase() === c) || ['czech republic', 'holland', 'the netherlands', 'vatican'].includes(c)) return 'schengen';
  return 'other';
}
const days = (s) => s.entry ? (s.exit ? toDay(s.exit) : toDay(todayISO())) - toDay(s.entry) + 1 : 0;

/** Short status for the sidebar badge and notifications. */
export function alertLevel() {
  const all = stays();
  const lv = ['schengen', 'usa'].map(r => status(all, r).level);
  return lv.includes('over') ? 'over' : lv.includes('warn') ? 'warn' : 'ok';
}
export function bootReminder() {
  const all = stays();
  for (const r of ['schengen', 'usa']) {
    const st = status(all, r);
    const key = `fs.travelWarn.${r}.${st.today}`;
    if (st.level === 'ok' || localStorage.getItem(key)) continue;
    localStorage.setItem(key, '1');
    const msg = st.overLimit ? `${RULES[r].name}: over the ${RULES[r].limit}-day limit!` : st.inside ? `${RULES[r].name}: must leave by ${fmt(st.mustLeaveBy)} (${st.daysUntilMustLeave} days)` : `${RULES[r].name}: ${st.used} of ${RULES[r].limit} days used`;
    toast(msg, st.overLimit ? 'err' : '', { label: 'Travel days', onClick: () => A.navigate('#/travel') });
  }
}

/* ---------------------------------------------------------------- page */
export function renderTravel(v) {
  const all = stays();
  const today = todayISO();
  const sorted = [...all].sort((a, b) => (b.entry || '').localeCompare(a.entry || ''));
  const planned = sorted.filter(s => s.planned);
  const past = sorted.filter(s => !s.planned);
  v.innerHTML = `<div class="page"><div class="page-inner" style="max-width:1000px">
    <div class="page-head"><div><h1>Travel days</h1><div class="muted" style="margin-top:6px">Keeps Fee within visitor limits on a ${PASSPORT}. Arrival and departure days both count as full days.</div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-check>${icon('search', 15)}Check a planned trip</button><button class="btn primary" data-add>${icon('plus', 16)}Add a trip</button></div></div>
    <div class="travel-grid">${card(all, 'schengen')}${card(all, 'usa')}</div>
    ${planned.length ? `<div class="section-title">Planned trips</div><div class="list">${planned.map(s => tripRow(s, all)).join('')}</div>` : ''}
    <div class="section-title">Trip history</div>
    <div class="list">${past.map(s => tripRow(s, all)).join('') || '<div class="empty">No trips yet. Add past trips (at least the last 12 months) so the counts are right.</div>'}</div>
    <div class="travel-note">${icon('shield', 14)}<div><b>Planning aid only.</b> Schengen: 90 days in any 180-day period for Canadians (all ${SCHENGEN.length - 3} Schengen countries count together; Ireland, Cyprus and the UK do not). Some Schengen countries have older bilateral agreements with Canada that may allow extra time — confirm with that country's embassy before relying on them.
      USA: Canadian visitors are usually admitted for up to 6 months; the tracker counts ${RULES.usa.limit} days in any 12 months and the separate IRS 183-day tax test. Your province's health plan also limits time spent outside Canada — check its rule. The border officer's decision and official rules always win.</div></div>
  </div></div>`;
  $('[data-add]', v).onclick = () => editTrip(null);
  $('[data-check]', v).onclick = () => checkTripDialog();
  for (const r of $$('[data-trip]', v)) {
    const s = S.stays.find(x => x.id === r.dataset.trip);
    r.onclick = () => editTrip(s);
  }
  for (const b of $$('[data-leave]', v)) b.onclick = (e) => { e.stopPropagation(); markLeft(S.stays.find(x => x.id === b.dataset.leave)); };
}

function card(all, region) {
  const r = RULES[region];
  const st = status(all, region);
  const pct = Math.min(100, Math.round(st.used / r.limit * 100));
  const lines = [];
  if (st.overLimit) lines.push(`<b class="t-over">Over the limit by ${st.used - r.limit} day${st.used - r.limit === 1 ? '' : 's'}.</b> Leave as soon as possible and keep proof of your travel dates.`);
  else if (st.inside) lines.push(`In ${region === 'usa' ? 'the USA' : 'Schengen'} since ${fmt(st.currentStay.entry)} (${st.currentStay.country}).`, `<b>Must leave by ${fmt(st.mustLeaveBy)}</b> — ${st.daysUntilMustLeave} day${st.daysUntilMustLeave === 1 ? '' : 's'} from today.`);
  else {
    lines.push(st.maxStayIfArriveTomorrow >= r.limit ? `Full ${r.limit} days available now.` : `Arriving tomorrow, you could stay <b>${st.maxStayIfArriveTomorrow} days</b>.`);
    if (st.fullAllowanceFrom && st.maxStayIfArriveTomorrow < r.limit) lines.push(`Full ${r.limit}-day stay possible from <b>${fmt(st.fullAllowanceFrom)}</b>.`);
  }
  if (st.nextDayFreed && st.used) lines.push(`<span class="muted">Next day frees up on ${fmt(st.nextDayFreed)}.</span>`);
  let tax = '';
  if (region === 'usa') {
    const y = +st.today.slice(0, 4);
    const t = spt(all, y), tp = spt(all, y, { includePlanned: true });
    tax = `<div class="spt ${t.meets ? 'over' : tp.meets ? 'warn' : ''}"><div class="spt-h">${icon('dollar', 14)}IRS 183-day test ${y}</div>
      <div><b>${t.total}</b> / 183 &nbsp;<span class="muted">= ${t.days} days this year + ${t.prev}/3 + ${t.prev2}/6</span></div>
      <div class="muted">${t.meets ? `Met. File <b>Form 8840</b> (closer connection to Canada) by <b>June 15, ${y + 1}</b> to stay a non-resident for US tax — ask your accountant.` : `${t.roomLeft} more day${t.roomLeft === 1 ? '' : 's'} possible in ${y} before the test is met${tp.meets && !t.meets ? ' — <b>your planned trips would meet it</b>' : ''}.`}</div></div>`;
  }
  return `<div class="travel-card level-${st.level}"><div class="tc-head">${icon(region === 'usa' ? 'flag' : 'globe', 18)}<h3>${esc(REGION_LABEL[region])}</h3><span class="muted">${r.limit} days / ${r.window === 365 ? '12 months' : r.window + ' days'}</span></div>
    <div class="tc-count"><b>${st.used}</b><span>/ ${r.limit} days used</span><span class="tc-left">${st.left} left</span></div>
    <div class="capacity tc-bar"><i style="width:${pct}%"></i></div>
    ${strip(all, region)}
    <div class="tc-lines">${lines.map(l => `<div>${l}</div>`).join('')}</div>${tax}</div>`;
}
/** One thin bar per day: the rolling window up to today, then the next 90 days (planned trips lighter). */
function strip(all, region) {
  const r = RULES[region];
  const t = toDay(todayISO());
  const past = daySet(all, region), plan = daySet(all, region, { includePlanned: true });
  const from = t - r.window + 1, to = t + 90;
  let h = '';
  for (let d = from; d <= to; d++) h += `<i class="${past.has(d) && d <= t ? 'in' : plan.has(d) ? 'pl' : ''} ${d === t ? 'now' : ''}" title="${toISO(d)}"></i>`;
  return `<div class="tc-strip" title="Last ${r.window} days and the next 90">${h}</div><div class="tc-axis"><span>${fmt(toISO(from))}</span><span>today</span><span>+90 days</span></div>`;
}
function tripRow(s, all) {
  const n = days(s);
  let flag = '';
  if (s.planned && s.region !== 'other') {
    const res = checkPlan(all.filter(x => x !== s), s.region, s);
    flag = res.ok ? `<span class="badge ok-badge">fits</span>` : `<span class="badge over-badge">overstay from ${esc(res.firstOverstay)}</span>`;
  }
  return `<div class="list-row" data-trip="${s.id}"><div class="fi">${icon(s.region === 'usa' ? 'flag' : 'globe', 18)}</div>
    <div class="main"><div class="title">${esc(s.country || '—')}${s.planned ? '<span class="badge">planned</span>' : ''}${!s.exit && !s.planned ? '<span class="badge red">here now</span>' : ''}${flag}</div>
      <div class="sub">${esc(REGION_LABEL[s.region])} · ${fmt(s.entry)} → ${s.exit ? fmt(s.exit) : 'still there'} · ${n} day${n === 1 ? '' : 's'}${s.notes ? ' · ' + esc(s.notes) : ''}</div></div>
    ${!s.exit && !s.planned ? `<button class="btn sm" data-leave="${s.id}">I left today</button>` : ''}</div>`;
}

/* ---------------------------------------------------------------- dialogs */
const countryList = () => `<datalist id="countries">${[...SCHENGEN, 'United States', ...NOT_SCHENGEN_EUROPE].map(c => `<option value="${esc(c)}">`).join('')}</datalist>`;
export function editTrip(s, preset = {}) {
  const isNew = !s;
  s ||= { id: uid(), country: '', entry: todayISO(), exit: '', planned: false, notes: '', ...preset };
  const m = modal({
    title: isNew ? 'Add a trip' : 'Trip', wide: true,
    body: `${countryList()}<div class="field-row"><div class="field"><label>Country</label><input type="text" name="country" list="countries" value="${esc(s.country)}" placeholder="France, Spain, United States…"><div class="help" data-reg></div></div>
        <div class="field"><label>Notes</label><input type="text" name="notes" value="${esc(s.notes || '')}" placeholder="optional: city, reason, flight…"></div></div>
      <div class="field-row"><div class="field"><label>Arrival date (counts as a day)</label><input type="date" name="entry" value="${esc(s.entry)}"></div>
        <div class="field"><label>Departure date (counts as a day)</label><input type="date" name="exit" value="${esc(s.exit)}"><div class="help">Leave empty if Fee is there right now.</div></div></div>
      <label class="check"><input type="checkbox" name="planned" ${s.planned ? 'checked' : ''}>This is a planned (future) trip</label>
      <div class="pv-note" data-res hidden></div>
      <div class="travel-help">Moving between Schengen countries is one stay: add one trip per country, or one trip for the whole Schengen visit — the total is the same.</div>`,
    actions: [
      ...(!isNew ? [{ label: 'Delete', danger: true, left: true, onClick: async () => { if (await confirmModal('Delete this trip?', `${esc(s.country)} ${esc(s.entry)} → ${esc(s.exit || 'now')}`)) { await remove('stays', s.id); A.render(); } } }] : []),
      { label: 'Cancel' },
      { label: 'Save', primary: true, onClick: async (el) => {
        const v = read(el);
        const err = validate(v, s.id);
        if (err) { toast(err, 'err'); return false; }
        Object.assign(s, v, { spaceId: 'all' });
        await save('stays', s);
        const st = s.region !== 'other' ? status(stays(), s.region) : null;
        if (s.planned && s.region !== 'other') { const r = checkPlan(stays().filter(x => x !== s), s.region, s); toast(r.ok ? 'Planned trip saved — it fits the rules.' : `Saved, but it overstays from ${fmt(r.firstOverstay)}. Leave by ${fmt(r.leaveBy)}.`, r.ok ? '' : 'err'); }
        else if (st?.level !== 'ok' && st) toast(`${RULES[s.region].name}: ${st.used} of ${RULES[s.region].limit} days used.`, st.overLimit ? 'err' : '');
        A.render();
      } },
    ],
    onMount: (el) => {
      const upd = () => {
        const v = read(el);
        $('[data-reg]', el).textContent = v.country ? (v.region === 'other' ? 'Not Schengen or USA — logged, not counted.' : `Counts toward: ${REGION_LABEL[v.region]}`) : '';
        const res = $('[data-res]', el);
        if (v.region === 'other' || !v.entry || !(v.planned || v.exit)) { res.hidden = true; return; }
        const r = checkPlan(stays().filter(x => x.id !== s.id), v.region, { ...v, exit: v.exit || v.entry });
        res.hidden = false;
        res.className = 'pv-note ' + (r.ok ? 'ok' : 'bad');
        res.innerHTML = r.ok ? `✓ ${r.length} days — fits the ${RULES[v.region].name} rule.` : `⚠ Overstay from <b>${fmt(r.firstOverstay)}</b> (${r.usedThatDay} days in the window). To stay legal, leave by <b>${fmt(r.leaveBy)}</b>${r.earliestEntryForFullTrip ? `, or start this ${r.length}-day trip on or after <b>${fmt(r.earliestEntryForFullTrip)}</b>` : ''}.`;
      };
      for (const i of $$('input', el)) i.addEventListener('input', upd);
      upd();
    },
  });
  return m;
}
function read(el) {
  const g = (n) => $(`[name=${n}]`, el);
  const country = g('country').value.trim();
  return { country, region: regionOf(country), entry: g('entry').value, exit: g('exit').value, planned: g('planned').checked, notes: g('notes').value.trim() };
}
function validate(v, id) {
  if (!v.country) return 'Enter the country.';
  if (!v.entry) return 'Enter the arrival date.';
  if (v.exit && v.exit < v.entry) return 'Departure is before arrival.';
  if (v.planned && !v.exit) return 'A planned trip needs a departure date.';
  if (!v.planned && v.entry > todayISO()) return 'That arrival is in the future — tick "planned trip".';
  if (!v.planned && !v.exit && stays().some(x => x.id !== id && !x.planned && !x.exit)) return 'Another trip is already marked "still there". Add its departure date first.';
  return '';
}
async function markLeft(s) {
  s.exit = todayISO(); await save('stays', s);
  toast(`Departure from ${s.country} recorded: ${days(s)} days.`); A.render();
}
function checkTripDialog() {
  editTrip(null, { planned: true, entry: '', exit: '' });
}

/* ---------------------------------------------------------------- tools for the assistant ("Stay tracker" connector) */
const describe = (st) => {
  const r = RULES[st.region];
  let t = `${r.name} (${r.limit} days in any ${r.window === 365 ? '12 months' : r.window + ' days'}), as of ${st.today}: ${st.used} days used, ${st.left} left.`;
  if (st.overLimit) t += ` OVER THE LIMIT by ${st.used - r.limit} days.`;
  else if (st.inside) t += ` Currently inside since ${st.currentStay.entry} (${st.currentStay.country}); must leave by ${st.mustLeaveBy} (${st.daysUntilMustLeave} days from today).`;
  else t += ` Not there now. Arriving tomorrow allows ${st.maxStayIfArriveTomorrow} days.${st.fullAllowanceFrom ? ` Full ${r.limit} days available from ${st.fullAllowanceFrom}.` : ''}`;
  return t;
};
export const travelTools = {
  status({ region } = {}) {
    const all = stays();
    const regions = region && RULES[region] ? [region] : ['schengen', 'usa'];
    const out = regions.map(r => describe(status(all, r)));
    if (regions.includes('usa')) { const y = +todayISO().slice(0, 4); const t = spt(all, y); out.push(`IRS substantial presence test ${y}: ${t.total} of 183 (${t.days} days this year + ${t.prev}/3 + ${t.prev2}/6). ${t.meets ? 'MET — Form 8840 by June 15 next year.' : `${t.roomLeft} more days possible this year.`}`); }
    const pl = all.filter(s => s.planned).map(s => `planned: ${s.country} ${s.entry} → ${s.exit}`);
    return [...out, ...pl, 'Trips on record: ' + all.filter(s => !s.planned).slice(-12).map(s => `${s.country} ${s.entry}→${s.exit || 'now'}`).join('; ')].join('\n');
  },
  check({ country, entry, exit }) {
    const region = regionOf(country);
    if (region === 'other') return `${country} is not in the Schengen area or the USA, so no stay limit is tracked for it.`;
    const r = checkPlan(stays(), region, { entry, exit });
    return r.ok ? `A ${r.length}-day trip to ${country} (${entry} → ${exit}) FITS the ${RULES[region].name} rule.`
      : `A trip to ${country} ${entry} → ${exit} would OVERSTAY from ${r.firstOverstay} (${r.usedThatDay} days in the window, limit ${RULES[region].limit}). Leave by ${r.leaveBy} instead${r.earliestEntryForFullTrip ? `, or start the same ${r.length}-day trip on or after ${r.earliestEntryForFullTrip}` : ''}.`;
  },
  async add({ country, entry, exit, planned }) {
    const v = { id: uid(), country, region: regionOf(country), entry, exit: exit || '', planned: !!planned, notes: 'added by the assistant', spaceId: 'all' };
    const err = validate(v, v.id);
    if (err) return 'Not saved: ' + err;
    await save('stays', v);
    A.renderSidebar();
    return v.region === 'other' ? `Trip saved (not counted: ${country} is not Schengen or USA).` : `Trip saved. ${describe(status(stays(), v.region))}`;
  },
};
