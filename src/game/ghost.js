// Ghosts: a saved round, compact enough to share (fairway_ghosts keeps data under 20 KB), that a
// friend can race. Per shot: the club, where it started and ended, and up to 8 points of its
// flight, all in 0.1 m steps in the hole's own coordinates (the same ground for everyone). If
// a round would not fit, the later holes lose detail first (8 points, then 4, then start and
// end only). The round's conditions (seed for the wind, time of day, and for a major the wind
// band, pin set and firmness) travel with it, so a race plays in the same conditions.
//
// data = { v: 1, course, seed, tod, wind, pins, firm, gross, holes: [{ h, s, d, shots: [shot] }] }
//   h hole index (0 to 17), s strokes, d detail (points per shot: 8, 4 or 0)
//   shot = [club, x0, z0, x1, z1, px, py, pz, ...] (positions times 10, rounded)
// Pure functions (tests/ghost.test.js).
import { netScore } from './handicap.js';
import { WIND_BANDS } from './roundConditions.js';

export const GHOST_V = 1;
export const GHOST_MAX_BYTES = 19000; // under the server's 20 KB with room to spare
export const GHOST_POINTS = 8;
export const GHOST_TODS = ['dawn', 'morning', 'midday', 'golden', 'dusk', 'night'];
const CLUB = /^(DR|W3|W5|H[3-5]|I[3-9]|PW|GW|SW|LW|PT)$/;
const COORD = 30000; // 3 km either way, in tenths of a meter
const q = (v) => Math.round(Number(v) * 10);

// Points along a flight: n evenly spaced in time strictly between launch and rest, read from a
// simulation's points ([t, x, y, z] rows).
export function samplePoints(points, n = GHOST_POINTS) {
  const rows = points ? points.length / 4 : 0;
  if (rows < 2 || n <= 0) return [];
  const t0 = points[0], t1 = points[(rows - 1) * 4];
  const out = [];
  let j = 0;
  for (let i = 1; i <= n; i++) {
    const t = t0 + ((t1 - t0) * i) / (n + 1);
    while (j < rows - 2 && points[(j + 1) * 4] < t) j++;
    const a = j * 4, b = (j + 1) * 4, span = points[b] - points[a];
    const f = span > 1e-9 ? Math.min(1, Math.max(0, (t - points[a]) / span)) : 0;
    out.push(points[a + 1] + (points[b + 1] - points[a + 1]) * f, points[a + 2] + (points[b + 2] - points[a + 2]) * f, points[a + 3] + (points[b + 3] - points[a + 3]) * f);
  }
  return out;
}

// One shot as recorded in a round: { club, from: { x, z }, end: { x, z }, points } (points as
// the simulation returns them). Encoded with up to n flight points.
export function encodeShot(shot, n = GHOST_POINTS) {
  const pts = n > 0 ? samplePoints(shot.points, n) : [];
  return [String(shot.club), q(shot.from.x), q(shot.from.z), q(shot.end.x), q(shot.end.z), ...pts.map(q)];
}

/**
 * Build the data for a round. round: { course, seed, tod, wind, pins, firm, holes: [{ h, s,
 * shots: [shot as recorded] }] }. Returns { data, bytes, detail: [per hole] }.
 */
export function buildGhost(round, maxBytes = GHOST_MAX_BYTES) {
  const holes = round.holes.map((x) => ({ h: x.h, s: x.s, d: GHOST_POINTS, raw: x.shots || [] }));
  const make = () => ({
    v: GHOST_V, course: round.course, seed: round.seed >>> 0, tod: round.tod, wind: round.wind || null, pins: Number.isInteger(round.pins) ? round.pins : 0,
    firm: Number.isFinite(round.firm) ? Math.round(round.firm * 100) / 100 : null,
    gross: holes.reduce((a, x) => a + x.s, 0),
    holes: holes.map((x) => ({ h: x.h, s: x.s, d: x.d, shots: x.raw.map((sh) => encodeShot(sh, x.d)) })),
  });
  let data = make(), bytes = ghostBytes(data);
  // Too big: the later holes give up detail first, each one from 8 points to 4 to none before
  // the hole before it is touched.
  for (let i = holes.length - 1; i >= 0 && bytes > maxBytes; i--) {
    while (bytes > maxBytes && holes[i].d > 0) { holes[i].d = holes[i].d === 8 ? 4 : 0; data = make(); bytes = ghostBytes(data); }
  }
  // Still too big (a round of nothing but penalty strokes): the shots go, the scores stay.
  for (let i = holes.length - 1; i >= 0 && bytes > maxBytes; i--) { holes[i].raw = []; data = make(); bytes = ghostBytes(data); }
  return { data, bytes, detail: holes.map((x) => x.d) };
}
export const ghostBytes = (data) => JSON.stringify(data).length;

const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
/**
 * Check a ghost from the server strictly. Returns { ok: true, ghost } with decoded shots
 * (meters), or { ok: false, reason }.
 */
export function validateGhost(data) {
  const bad = (reason) => ({ ok: false, reason });
  if (!data || typeof data !== 'object' || Array.isArray(data)) return bad('not an object');
  if (data.v !== GHOST_V) return bad('version');
  if (typeof data.course !== 'string' || !/^[a-z]{3,16}$/.test(data.course)) return bad('course');
  if (!int(data.seed, 0, 2 ** 32 - 1)) return bad('seed');
  if (!GHOST_TODS.includes(data.tod)) return bad('tod');
  if (data.wind !== null && data.wind !== undefined && !WIND_BANDS.includes(data.wind)) return bad('wind');
  if (!int(data.pins ?? 0, 0, 7)) return bad('pins');
  if (data.firm !== null && data.firm !== undefined && !(Number.isFinite(data.firm) && data.firm >= 0.8 && data.firm <= 1.4)) return bad('firmness');
  if (!Array.isArray(data.holes) || data.holes.length < 1 || data.holes.length > 18) return bad('holes');
  if (ghostBytes(data) > 20000) return bad('size');
  const holes = [];
  const seen = new Set();
  for (const x of data.holes) {
    if (!x || typeof x !== 'object' || !int(x.h, 0, 17) || seen.has(x.h) || !int(x.s, 1, 15) || ![0, 4, 8].includes(x.d) || !Array.isArray(x.shots) || x.shots.length > 15) return bad('hole');
    seen.add(x.h);
    const shots = [];
    for (const s of x.shots) {
      if (!Array.isArray(s) || !CLUB.test(s[0]) || s.length < 5 || (s.length - 5) % 3 !== 0 || (s.length - 5) / 3 > GHOST_POINTS) return bad('shot');
      for (let i = 1; i < s.length; i++) if (!int(s[i], -COORD, COORD)) return bad('coordinate');
      const pts = [];
      for (let i = 5; i < s.length; i += 3) pts.push({ x: s[i] / 10, y: s[i + 1] / 10, z: s[i + 2] / 10 });
      shots.push({ club: s[0], from: { x: s[1] / 10, z: s[2] / 10 }, end: { x: s[3] / 10, z: s[4] / 10 }, points: pts });
    }
    holes.push({ hole: x.h, strokes: x.s, detail: x.d, shots });
  }
  const gross = holes.reduce((a, x) => a + x.strokes, 0);
  if (data.gross !== gross) return bad('gross');
  return { ok: true, ghost: { course: data.course, seed: data.seed >>> 0, tod: data.tod, wind: data.wind || null, pins: data.pins ?? 0, firm: Number.isFinite(data.firm) ? data.firm : null, gross, holes } };
}

// The ghost's hole by hole index, and its running total over par through a hole (inclusive).
export const ghostHole = (ghost, holeIdx) => (ghost ? ghost.holes.find((x) => x.hole === holeIdx) || null : null);
export function ghostThrough(ghost, holeIdxs, pars) {
  let strokes = 0, par = 0, played = 0;
  for (const i of holeIdxs) { const g = ghostHole(ghost, i); if (!g) continue; strokes += g.strokes; par += pars[i]; played++; }
  return { strokes, toPar: strokes - par, played };
}

/**
 * Records the human player's shots through a round for a ghost: listen to the game's events
 * (shotEnd, mulligan, roundStart). holes() returns [{ h, s, shots }] for the holes finished.
 */
export function createGhostRecorder() {
  let byHole = new Map(), current = [];
  return {
    reset() { byHole = new Map(); current = []; },
    // A finished shot by player 0 (the human whose ghost this is).
    shot(rec) {
      if (!rec || rec.player !== 0 || !rec.club || !rec.result) return;
      current.push({ club: rec.club.id, from: { x: rec.from.x, z: rec.from.z }, end: { x: rec.result.end.x, z: rec.result.end.z }, points: rec.result.points });
    },
    mulligan() { current.pop(); },
    // The hole is over: keep its shots with the strokes the card shows.
    holeDone(holeIdx, strokes) { byHole.set(holeIdx, { h: holeIdx, s: strokes, shots: current }); current = []; },
    holes: () => [...byHole.values()],
  };
}

/**
 * A race against a ghost, decided at the end: gross always, net when both players have a
 * handicap (course handicaps from game/handicap.js). net: whether net decides the winner.
 * Returns { gross: { me, them, winner }, netScores: { me, them, myCh, theirCh, winner } | null,
 * decidedBy: 'gross' | 'net', winner: 'me' | 'them' | 'tie' }.
 */
export function raceResult({ courseId, holeIdxs, myGross, theirGross, myIndex, theirIndex, net = false }) {
  const win = (a, b) => (a < b ? 'me' : b < a ? 'them' : 'tie');
  const gross = { me: myGross, them: theirGross, winner: win(myGross, theirGross) };
  const mine = netScore(myGross, myIndex, courseId, holeIdxs), theirs = netScore(theirGross, theirIndex, courseId, holeIdxs);
  const netScores = mine && theirs ? { me: mine.net, them: theirs.net, myCh: mine.ch, theirCh: theirs.ch, winner: win(mine.net, theirs.net) } : null;
  const byNet = !!(net && netScores);
  return { gross, netScores, decidedBy: byNet ? 'net' : 'gross', winner: byNet ? netScores.winner : gross.winner };
}
