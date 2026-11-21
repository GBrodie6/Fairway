// The weekly major's endpoints for the in-memory stand-in (net/fakeSupabase.js), for unit tests
// and the "?cloud=demo" screens, after the real project's contract (OVERHAUL.md, Weekly major):
// the week turns at Monday 12:00 AM Eastern; fairway_major_submit takes exactly 18 whole
// numbers from 1 to 12, keeps the best round and allows 3 attempts a week; the entries and
// results tables are read only and answer named columns only (never select *); and
// fairway_major_finalize fills a finished week's top 10 once.
import { SOCIAL_TABLES as T, SOCIAL_RPCS as R, TABLES } from './tables.js';
import { weekOfDay, weekMonday, validMajorHoles, orderEntries } from '../game/major.js';

const DAY = 86400000;
// The calendar day and time in New York for a moment (Intl does the daylight saving).
function eastern(ms) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return { day: Date.UTC(+parts.year, +parts.month - 1, +parts.day), secs: +parts.hour * 3600 + +parts.minute * 60 + +parts.second };
}
export const easternWeek = (ms) => weekOfDay(eastern(ms).day);
export function secondsLeftInWeek(ms) {
  const e = eastern(ms), week = weekOfDay(e.day);
  const end = weekMonday(week) + 7 * DAY; // next Monday, as a calendar day
  return Math.max(0, Math.round((end - e.day) / 1000 - e.secs));
}

export function installFakeMajor(fake, { now = () => Date.now() } = {}) {
  fake.tables[T.majorEntries] = []; fake.tables[T.majorResults] = [];
  const err = (json, message, status = 400) => json(status, { code: 'P0001', message });
  const nameOf = (id) => { const p = fake.tables[TABLES.profiles].find((r) => r.id === id); return p ? p.display_name : null; };
  const verified = (who) => who.userId && who.verified;
  const week = () => easternWeek(now());
  Object.assign(fake.extra.rpc, {
    [R.currentWeek]: (b, who, json) => json(200, week()),
    [R.majorInfo]: (b, who, json) => json(200, { week: week(), seconds_left: secondsLeftInWeek(now()) }),
    [R.majorSubmit]: (b, who, json) => {
      if (!verified(who)) return err(json, 'not allowed', 403);
      if (!validMajorHoles(b.p_holes)) return err(json, 'bad round');
      const w = week(), gross = b.p_holes.reduce((a, v) => a + v, 0);
      const rows = fake.tables[T.majorEntries];
      const e = rows.find((r) => r.week === w && r.user_id === who.userId);
      if (e && e.attempts >= 3) return err(json, 'No attempts left this week');
      if (!e) rows.push({ week: w, user_id: who.userId, display_name: nameOf(who.userId), gross, holes: b.p_holes, attempts: 1, created_at: new Date(now()).toISOString() });
      else { e.attempts++; if (gross < e.gross) { e.gross = gross; e.holes = b.p_holes; e.created_at = new Date(now()).toISOString(); } }
      const row = rows.find((r) => r.week === w && r.user_id === who.userId);
      return json(200, { week: w, gross: row.gross, attempts: row.attempts });
    },
    [R.majorFinalize]: (b, who, json) => {
      if (!/^\d{4}-W\d{2}$/.test(String(b.p_week || '')) || String(b.p_week) >= week()) return err(json, 'week not finished');
      const res = fake.tables[T.majorResults];
      if (res.some((r) => r.week === b.p_week)) return json(200, null);
      orderEntries(fake.tables[T.majorEntries].filter((r) => r.week === b.p_week)).slice(0, 10).forEach((r, i) => res.push({ week: r.week, place: i + 1, display_name: r.display_name, gross: r.gross, created_at: new Date(now()).toISOString() }));
      return json(200, null);
    },
  });
  // Read only, with named columns (never select *, never user_id).
  const readOnly = (t, cols) => ({ method, search, json, query }) => {
    if (method !== 'GET') return json(403, { code: '42501', message: 'permission denied' });
    const sel = new URLSearchParams(search).get('select');
    if (!sel || sel === '*' || sel.split(',').some((c) => !cols.includes(c))) return json(400, { code: '42501', message: 'permission denied for column' });
    return json(200, query(fake.tables[t], search).map((r) => Object.fromEntries(sel.split(',').map((c) => [c, r[c]]))));
  };
  fake.extra.tables[T.majorEntries] = readOnly(T.majorEntries, ['week', 'display_name', 'gross', 'holes', 'attempts', 'created_at']);
  fake.extra.tables[T.majorResults] = readOnly(T.majorResults, ['week', 'place', 'display_name', 'gross', 'created_at']);
  return { week };
}
