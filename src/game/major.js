// The weekly major: one 18-hole round on one of the seven built-in courses, the same for
// everyone in a week. The week string comes from the server (fairway_current_week, Monday
// 12:00 AM Eastern); the course rotates by week and the conditions (time of day, wind band,
// pin set, firmness, and the seed behind each hole's wind) come from the week string through
// a seeded generator, never Math.random, so every player and device gets the same ones.
// Pure functions (tests/major.test.js); the network side is net/major.js.
import { COURSE_IDS } from '../course/courses.js';
import { createRng, hashString } from '../core/rng.js';
import { WIND_BANDS, WIND_BAND_NAMES, windForBand } from './roundConditions.js';

export const MAJOR_ATTEMPTS = 3;
export const MAJOR_HOLES = 18;
export const MAJOR_TODS = ['dawn', 'morning', 'midday', 'golden', 'dusk'];
export const MAJOR_FIRMNESS = [0.9, 1.25];
const DAY = 86400000, WEEK = 7 * DAY;
const mod = (a, n) => ((a % n) + n) % n;

// --- ISO weeks ('2026-W47') ---
export function parseWeek(w) {
  const m = /^(\d{4})-W(\d{2})$/.exec(String(w || ''));
  if (!m) return null;
  const year = Number(m[1]), week = Number(m[2]);
  if (week < 1 || week > weeksInYear(year)) return null;
  return { year, week };
}
// The Monday of ISO week 1: the week with January 4 in it.
const week1Monday = (year) => { const j4 = Date.UTC(year, 0, 4); const dow = (new Date(j4).getUTCDay() + 6) % 7; return j4 - dow * DAY; };
export const weeksInYear = (year) => Math.round((week1Monday(year + 1) - week1Monday(year)) / WEEK);
export function weekMonday(w) { const p = typeof w === 'string' ? parseWeek(w) : w; return p ? week1Monday(p.year) + (p.week - 1) * WEEK : null; }
// The ISO week a calendar day (UTC midnight of that date) falls in.
export function weekOfDay(utcMs) {
  const d = new Date(utcMs);
  const day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const thursday = day + (3 - ((d.getUTCDay() + 6) % 7)) * DAY;
  const year = new Date(thursday).getUTCFullYear();
  const week = 1 + Math.round((thursday - (week1Monday(year) + 3 * DAY)) / WEEK);
  return `${year}-W${String(week).padStart(2, '0')}`;
}
export const prevWeek = (w) => { const m = weekMonday(w); return m === null ? null : weekOfDay(m - WEEK); };
export const nextWeek = (w) => { const m = weekMonday(w); return m === null ? null : weekOfDay(m + WEEK); };
// Weeks since ISO 2024-W01 (Monday January 1, 2024): the rotation counter.
export const weekSerial = (w) => { const m = weekMonday(w); return m === null ? null : Math.round((m - Date.UTC(2024, 0, 1)) / WEEK); };

// --- the course and conditions of a week ---
export const majorCourse = (w) => { const s = weekSerial(w); return s === null ? null : COURSE_IDS[mod(s, COURSE_IDS.length)]; };
export function majorConditions(w) {
  if (!parseWeek(w)) return null;
  const rng = createRng(hashString(`fairway-major:${w}`));
  const tod = MAJOR_TODS[rng.int(0, MAJOR_TODS.length - 1)];
  const wind = WIND_BANDS[rng.int(0, WIND_BANDS.length - 1)];
  const pins = rng.int(0, 3);
  const firm = Math.round((MAJOR_FIRMNESS[0] + (MAJOR_FIRMNESS[1] - MAJOR_FIRMNESS[0]) * rng.next()) * 20) / 20;
  const seed = rng.int(1, 2 ** 31 - 1);
  return { week: w, course: majorCourse(w), tod, wind, pins, firm, seed };
}
export { WIND_BAND_NAMES, windForBand };

// --- a round to submit: exactly 18 whole numbers from 1 to 12 ---
export function validMajorHoles(holes) {
  return Array.isArray(holes) && holes.length === MAJOR_HOLES && holes.every((v) => Number.isInteger(v) && v >= 1 && v <= 12);
}
// The card of a finished major round (player 0), or null if it is not a complete 18 from the
// 1st. A hole is capped at par plus 5 (game/scoring.js), so a card is always within 1 to 12.
export function majorHolesFromRound(round) {
  if (!round || round.holes.length !== MAJOR_HOLES || round.holes.some((h, i) => h !== i)) return null;
  const sc = round.scores[0] || [];
  return validMajorHoles(sc) ? sc.slice() : null;
}

// --- this device's record of the week: attempts, best ---
// The server keeps the best round and counts attempts; the device mirrors what the server
// said, plus rounds waiting to be sent.
export function rollMajor(rec, week) {
  if (rec && rec.week === week) return rec;
  return { week, attempts: 0, best: null, bestHoles: null, sent: 0 };
}
export function recordMajorResult(rec, week, { gross, attempts }) {
  const r = rollMajor(rec, week);
  return { ...r, attempts: Math.max(r.attempts, Number(attempts) || 0), best: r.best === null ? gross : Math.min(r.best, gross), sent: r.sent + 1 };
}
export const attemptsLeft = (rec, week, queued = 0) => Math.max(0, MAJOR_ATTEMPTS - (rec && rec.week === week ? rec.attempts : 0) - queued);
// The better of two rounds: lower gross, then the earlier one.
export const betterRound = (a, b) => (!a ? b : !b ? a : b.gross < a.gross || (b.gross === a.gross && Date.parse(b.created_at) < Date.parse(a.created_at)) ? b : a);

// --- the offline queue: rounds finished without a connection ---
export const MAJOR_QUEUE_KEY = 'fairway-next.majorqueue';
export function readMajorQueue(storage) {
  try { const q = JSON.parse(storage.getItem(MAJOR_QUEUE_KEY) || '[]'); return Array.isArray(q) ? q.filter((x) => x && parseWeek(x.week) && validMajorHoles(x.holes)) : []; } catch { return []; }
}
export function writeMajorQueue(storage, q) { try { if (q.length) storage.setItem(MAJOR_QUEUE_KEY, JSON.stringify(q)); else storage.removeItem(MAJOR_QUEUE_KEY); } catch { /* storage blocked */ } }
export function queueMajorRound(storage, week, holes, now = Date.now()) {
  if (!parseWeek(week) || !validMajorHoles(holes)) return readMajorQueue(storage);
  const q = [...readMajorQueue(storage), { week, holes: holes.slice(), at: now }].slice(-MAJOR_ATTEMPTS);
  writeMajorQueue(storage, q);
  return q;
}
// What to do with each queued round once the current week is known: send the ones from this
// week, drop the ones from a week that has ended.
export function splitQueue(queue, currentWeek) {
  return { send: queue.filter((x) => x.week === currentWeek), expired: queue.filter((x) => x.week !== currentWeek) };
}

// --- finishing a week: fill last week's results once, when it has entries and no results ---
export const shouldFinalize = ({ entries, results }) => entries > 0 && results === 0;

// --- rewards from placements in finished weeks (fairway_major_results) ---
export const MAJOR_TITLES = [
  { id: 'champion', name: 'Champion', place: 1, trail: 'trail-major-champion', frame: 'frame-champion', banner: 'banner-champion' },
  { id: 'top3', name: 'Top 3', place: 3, trail: 'trail-major-top3', frame: 'frame-top3', banner: 'banner-top3' },
  { id: 'top10', name: 'Top 10', place: 10, trail: 'trail-major-top10', frame: 'frame-top10', banner: 'banner-top10' },
  { id: 'played', name: 'Played', place: Infinity, trail: 'trail-major-played', frame: 'frame-played', banner: 'banner-played' },
];
export const titleById = (id) => MAJOR_TITLES.find((t) => t.id === id) || null;
export const titleForPlace = (place) => (place === 1 ? 'champion' : place <= 3 ? 'top3' : place <= 10 ? 'top10' : 'played');
const sameName = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
/**
 * Titles earned by a player from results rows ({ week, place, display_name }) and the weeks
 * they played (from entries in finished weeks). Returns { champion, top3, top10, played }
 * counts (each finish counts once, at its best title) and the best title id.
 */
export function earnedTitles(results, playedWeeks, name) {
  const out = { champion: 0, top3: 0, top10: 0, played: 0 };
  const placed = new Set();
  for (const r of results || []) {
    if (!sameName(r.display_name, name) || !Number.isInteger(r.place) || r.place < 1) continue;
    out[titleForPlace(r.place)]++;
    placed.add(r.week);
  }
  for (const w of new Set(playedWeeks || [])) if (!placed.has(w)) out.played++;
  const best = ['champion', 'top3', 'top10', 'played'].find((k) => out[k] > 0) || null;
  return { ...out, best };
}
// Titles to show next to names on the leaderboard: the best placement each name has had.
export function titlesByName(results) {
  const m = new Map();
  const rank = { champion: 0, top3: 1, top10: 2, played: 3 };
  for (const r of results || []) {
    if (!r || typeof r.display_name !== 'string' || !Number.isInteger(r.place)) continue;
    const k = r.display_name.toLowerCase(), t = titleForPlace(r.place);
    if (!m.has(k) || rank[t] < rank[m.get(k)]) m.set(k, t);
  }
  return m;
}

// --- the leaderboard: order and rank ---
export const orderEntries = (rows) => rows.slice().sort((a, b) => a.gross - b.gross || Date.parse(a.created_at) - Date.parse(b.created_at));
export function rankOf(rows, name) {
  const i = orderEntries(rows).findIndex((r) => sameName(r.display_name, name));
  return i < 0 ? null : i + 1;
}
// Time left in words, from the server's seconds_left.
export function timeLeft(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d} day${d === 1 ? '' : 's'} ${h} hour${h === 1 ? '' : 's'} left`;
  if (h > 0) return `${h} hour${h === 1 ? '' : 's'} ${m} minute${m === 1 ? '' : 's'} left`;
  return `${m} minute${m === 1 ? '' : 's'} left`;
}
// The share card's text (no free text: only the game's own words and numbers).
export function majorShareText({ week, courseName, gross, par, place, entries }) {
  const tp = gross - par, toPar = tp === 0 ? 'E' : tp > 0 ? `+${tp}` : String(tp);
  return `Fairway Next weekly major ${week}, ${courseName}: ${gross} (${toPar})${place ? `, ${ordinal(place)} of ${entries}` : ''}.`;
}
export function ordinal(n) { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`; }

// The save's major parts, checked: this week's record and the titles earned (counts and the
// week each was last checked through).
export function sanitizeMajorRecord(m, t) {
  const major = m && typeof m === 'object' && parseWeek(m.week) ? {
    week: m.week, attempts: Math.min(MAJOR_ATTEMPTS, Math.max(0, Math.floor(Number(m.attempts) || 0))),
    best: Number.isInteger(m.best) && m.best >= 18 && m.best <= 216 ? m.best : null,
    bestHoles: validMajorHoles(m.bestHoles) ? m.bestHoles.slice() : null, sent: Math.max(0, Math.floor(Number(m.sent) || 0)),
  } : null;
  const n = (v) => Math.max(0, Math.min(9999, Math.floor(Number(v) || 0)));
  const titles = t && typeof t === 'object' ? { champion: n(t.champion), top3: n(t.top3), top10: n(t.top10), played: n(t.played), checked: parseWeek(t.checked) ? t.checked : null } : null;
  return { major, titles };
}
