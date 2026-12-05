// Stay rules (pure functions, no UI) — used by the Travel page, the assistant tools and the tests.
//
// Counting convention used by border authorities: the day you arrive and the day you leave BOTH count
// as full days, and any part of a day counts.
//
// REGIONS
// schengen  Canadian visitor in the Schengen area: max 90 days in ANY 180-day period (rolling window).
// usa       Canadian visitor in the USA: max 182 days in any rolling 12-month period (the usual rule of thumb
//           for Canadian "snowbirds"; the officer decides the actual admission, typically up to 6 months).
//           Plus the IRS Substantial Presence Test (tax), see spt().
// Planning aid only — official rules and the border officer's decision always win.

export const RULES = {
  schengen: { name: 'Schengen area', limit: 90, window: 180, warnAt: 75 },
  usa: { name: 'United States', limit: 182, window: 365, warnAt: 150 },
};

// 29 Schengen members (Bulgaria and Romania fully joined on 1 January 2025). Not Schengen: Ireland, Cyprus,
// the UK, and non-EU Balkan states. Monaco, San Marino and Vatican City have open borders with Schengen
// neighbours, so days there are counted as Schengen days.
export const SCHENGEN = ['Austria', 'Belgium', 'Bulgaria', 'Croatia', 'Czechia', 'Denmark', 'Estonia', 'Finland', 'France', 'Germany', 'Greece',
  'Hungary', 'Iceland', 'Italy', 'Latvia', 'Liechtenstein', 'Lithuania', 'Luxembourg', 'Malta', 'Netherlands', 'Norway', 'Poland', 'Portugal',
  'Romania', 'Slovakia', 'Slovenia', 'Spain', 'Sweden', 'Switzerland', 'Monaco', 'San Marino', 'Vatican City'];
export const NOT_SCHENGEN_EUROPE = ['Ireland', 'Cyprus', 'United Kingdom', 'Albania', 'Bosnia and Herzegovina', 'Montenegro', 'North Macedonia', 'Serbia', 'Kosovo', 'Moldova', 'Ukraine', 'Turkey', 'Andorra'];

/* ---------------------------------------------------------------- dates as whole day numbers */
export const toDay = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 864e5); };
export const toISO = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
export const todayISO = (now = new Date()) => new Date(now.getTime() - now.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
export const fmt = (iso) => iso ? new Date(toDay(iso) * 864e5).toLocaleDateString(undefined, { timeZone: 'UTC', weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' }) : '';

/**
 * Set of day numbers spent in a region.
 * stays: [{region, entry, exit, planned}] — exit '' means "still there" (counted up to `today`, or `openUntil` if given).
 */
export function daySet(stays, region, { today = todayISO(), includePlanned = false, openUntil } = {}) {
  const set = new Set();
  for (const s of stays) {
    if (s.region !== region || !s.entry || (s.planned && !includePlanned)) continue;
    const a = toDay(s.entry);
    const b = s.exit ? toDay(s.exit) : toDay(openUntil || today);
    for (let d = a; d <= b; d++) set.add(d);
  }
  return set;
}
/** Days present in the window ending on `day` (inclusive). */
export function usedOn(set, day, window) {
  let n = 0;
  for (let d = day - window + 1; d <= day; d++) if (set.has(d)) n++;
  return n;
}
/** First day (if any) where the rolling limit is broken. */
export function firstOverstay(set, rule) {
  for (const d of [...set].sort((a, b) => a - b)) if (usedOn(set, d, rule.window) > rule.limit) return d;
  return null;
}
/** Starting on `startDay` (already present or arriving that day), the last day you can stay continuously. Returns null if even the first day breaks the rule. */
export function lastLegalDay(set, startDay, rule, maxLook = 800) {
  const s = new Set(set);
  let last = null;
  for (let d = startDay; d < startDay + maxLook; d++) {
    s.add(d);
    if (usedOn(s, d, rule.window) > rule.limit) break;
    last = d;
  }
  return last;
}
/** Earliest arrival date ≥ fromDay that allows a continuous stay of `length` days. */
export function earliestEntryFor(set, fromDay, length, rule) {
  for (let e = fromDay; e < fromDay + 800; e++) {
    if (set.has(e)) continue;
    const last = lastLegalDay(set, e, rule);
    if (last !== null && last - e + 1 >= length) return e;
  }
  return null;
}

/** Everything the Travel page and the assistant need for one region. */
export function status(stays, region, today = todayISO()) {
  const rule = RULES[region];
  const t = toDay(today);
  const set = daySet(stays, region, { today });
  const used = usedOn(set, t, rule.window);
  const open = stays.find(s => s.region === region && !s.planned && s.entry && !s.exit && toDay(s.entry) <= t);
  const out = { region, rule, today, used, left: Math.max(0, rule.limit - used), inside: !!open, currentStay: open || null, overLimit: used > rule.limit };
  if (open) {
    const last = lastLegalDay(set, t, rule); // set already holds every day up to today
    out.mustLeaveBy = last === null ? null : toISO(last);
    out.daysUntilMustLeave = last === null ? 0 : last - t;
  } else {
    const last = lastLegalDay(set, t + 1, rule);
    out.maxStayIfArriveTomorrow = last === null ? 0 : last - t;
    const full = earliestEntryFor(set, t + 1, rule.limit, rule);
    out.fullAllowanceFrom = full === null ? null : toISO(full);
  }
  // when the next day "drops out" of the window, freeing a day
  const outDays = [...set].filter(d => d > t - rule.window && d <= t).sort((a, b) => a - b);
  out.nextDayFreed = outDays.length ? toISO(outDays[0] + rule.window) : null;
  out.level = out.overLimit ? 'over' : (out.inside && out.daysUntilMustLeave <= 7) || used >= rule.warnAt ? 'warn' : 'ok';
  return out;
}

/** Check a planned trip (or all planned trips) against the rule, including every recorded and planned stay. */
export function checkPlan(stays, region, plan, today = todayISO()) {
  const rule = RULES[region];
  const all = plan ? [...stays, { ...plan, region, planned: true }] : stays;
  const set = daySet(all, region, { today, includePlanned: true });
  const bad = firstOverstay(set, rule);
  const res = { ok: bad === null, region, rule };
  if (bad !== null) {
    res.firstOverstay = toISO(bad);
    res.usedThatDay = usedOn(set, bad, rule.window);
    if (plan) {
      const others = daySet(stays, region, { today, includePlanned: true });
      const last = lastLegalDay(others, toDay(plan.entry), rule);
      res.leaveBy = last === null ? null : toISO(last);
      const len = toDay(plan.exit) - toDay(plan.entry) + 1;
      const e = earliestEntryFor(others, toDay(today), len, rule);
      res.earliestEntryForFullTrip = e === null ? null : toISO(e);
    }
  }
  if (plan) res.length = toDay(plan.exit) - toDay(plan.entry) + 1;
  return res;
}

/**
 * IRS Substantial Presence Test for calendar year `year`:
 * days(year) + 1/3 × days(year-1) + 1/6 × days(year-2) ≥ 183, and at least 31 days in `year`.
 * Canadians who meet it can usually still be treated as non-residents by filing Form 8840 (Closer Connection
 * Exception Statement) by June 15 of the following year.
 */
export function spt(stays, year, { today = todayISO(), includePlanned = false } = {}) {
  const set = daySet(stays, 'usa', { today, includePlanned });
  const inYear = (y) => [...set].filter(d => toISO(d).startsWith(String(y))).length;
  const d0 = inYear(year), d1 = inYear(year - 1), d2 = inYear(year - 2);
  const total = d0 + d1 / 3 + d2 / 6;
  return { year, days: d0, prev: d1, prev2: d2, total: Math.floor(total * 10) / 10, meets: d0 >= 31 && total >= 183,
    // whole days still possible this year while staying below 183
    roomLeft: Math.max(0, Math.ceil(183 - (d1 / 3 + d2 / 6) - d0) - 1) };
}
