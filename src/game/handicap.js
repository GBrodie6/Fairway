// Handicap Index: pure functions (tests/handicap.test.js), documented in OVERHAUL.md, Handicap.
//
//   adjusted gross  each hole capped at par plus 2
//   differential    adjusted gross minus the course's scratch rating (data/courseRatings.js); a
//                   9-hole round uses half the rating and doubles the result. Slope is 113 on
//                   every course, so the usual 113 / slope factor is 1 and drops out.
//   index           the average of the lowest k of the last (up to) 20 differentials, k = max(1,
//                   floor(0.4 n)), times 0.96, rounded to 0.1, capped at 54; none before 3
//                   rounds. Below zero it is a plus handicap, shown as +x.x.
//   course handicap round(index + (scratch rating - par)); for 9 holes, half the index and half
//                   the rating against that nine's par.
import { courseRating } from '../data/courseRatings.js';
import { courseById, COURSE_IDS } from '../course/courses.js';

export const HANDICAP_ROUNDS = 20;
export const HANDICAP_MIN_ROUNDS = 3;
export const HANDICAP_MAX = 54;
export const SLOPE = 113;
const r1 = (v) => Math.round(v * 10) / 10;

export const adjustedGross = (scores, pars) => scores.reduce((a, s, i) => a + Math.min(s, pars[i] + 2), 0);
// holes: 18 or 9.
export function differential(adjusted, rating, holes = 18) {
  if (holes === 9) return r1(2 * (adjusted - rating / 2));
  return r1(adjusted - rating);
}
export const lowestCount = (n) => Math.max(1, Math.floor(0.4 * n));
/** The index from differentials, oldest first; null before 3. */
export function handicapIndex(diffs) {
  const last = (diffs || []).filter(Number.isFinite).slice(-HANDICAP_ROUNDS);
  if (last.length < HANDICAP_MIN_ROUNDS) return null;
  const k = lowestCount(last.length);
  const low = last.slice().sort((a, b) => a - b).slice(0, k);
  const avg = low.reduce((a, b) => a + b, 0) / k;
  return Math.min(HANDICAP_MAX, r1(avg * 0.96));
}
// +x.x for a plus handicap, x.x otherwise; a dash when there is none.
export function formatIndex(index) {
  if (!Number.isFinite(index)) return '-';
  if (index < 0) return `+${(-index).toFixed(1)}`;
  return index.toFixed(1);
}
export function courseHandicap(index, rating, par, holes = 18) {
  if (!Number.isFinite(index) || !Number.isFinite(rating)) return null;
  return holes === 9 ? Math.round(index / 2 + (rating / 2 - par)) : Math.round(index + (rating - par));
}

// Which rounds count: 9 or 18 holes in a row on a built-in course, one human playing as
// themselves (a computer rival may be in the group), in stroke, match, skins or the daily.
export function eligibleRound(r) {
  if (!r || !COURSE_IDS.includes(r.courseId)) return false;
  if (!['stroke', 'match', 'skins', 'daily'].includes(r.mode)) return false;
  if (r.holes.length !== 18 && r.holes.length !== 9) return false;
  const humans = r.players.filter((p) => p.kind === 'human');
  if (humans.length !== 1 || r.players[0].kind !== 'human' || r.players[0].pro) return false;
  const sc = r.scores[0] || [];
  return sc.length === r.holes.length && sc.every((s) => Number.isInteger(s) && s >= 1);
}
// The record of one eligible round.
export function roundRecord(r, now = Date.now()) {
  if (!eligibleRound(r)) return null;
  const course = courseById(r.courseId), pars = r.holes.map((i) => course.pars[i]);
  const holes = r.holes.length, rating = courseRating(r.courseId);
  const gross = r.scores[0].reduce((a, b) => a + b, 0), adjusted = adjustedGross(r.scores[0], pars);
  return { id: `${now}-${r.seed}`, date: now, courseId: r.courseId, holes, gross, adjusted, par: pars.reduce((a, b) => a + b, 0), rating: holes === 9 ? rating / 2 : rating, diff: differential(adjusted, rating, holes) };
}

// The handicap part of the save: the last 20 records, the rounds counted ever, the index.
export const emptyHandicap = () => ({ records: [], total: 0, index: null });
export function sanitizeHandicap(h) {
  if (!h || typeof h !== 'object') return emptyHandicap();
  const records = Array.isArray(h.records) ? h.records.filter((x) => x && Number.isFinite(x.diff) && (x.holes === 9 || x.holes === 18) && typeof x.courseId === 'string').slice(-HANDICAP_ROUNDS) : [];
  const total = Math.max(records.length, Math.floor(Number(h.total) || 0));
  return { records, total, index: handicapIndex(records.map((x) => x.diff)) };
}
export function addRound(h, rec) {
  const cur = sanitizeHandicap(h);
  if (!rec || cur.records.some((x) => x.id === rec.id)) return cur;
  const records = [...cur.records, rec].slice(-HANDICAP_ROUNDS);
  return { records, total: cur.total + 1, index: handicapIndex(records.map((x) => x.diff)) };
}
// Net: gross minus the course handicap for the holes played (18 or 9).
export function netScore(gross, index, courseId, holeIdxs) {
  const course = courseById(courseId), par = holeIdxs.reduce((a, i) => a + course.pars[i], 0);
  const n = holeIdxs.length;
  if (!Number.isFinite(index) || (n !== 18 && n !== 9)) return null;
  const ch = courseHandicap(index, courseRating(courseId), par, n);
  return ch === null ? null : { ch, net: gross - ch };
}
