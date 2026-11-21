// The handicap in play (game/handicap.js): every eligible round (9 or 18 holes on a built-in
// course, playing as yourself) adds a differential; the index is recomputed and kept in the
// save, and for game accounts sent to fairway_ratings (queued while offline). Profile shows
// the index and the trend of the last 20 differentials; course select shows the course
// handicap; the scorecard and the round-end screen show the net score.
import { h } from './dom.js';
import { roundRecord, addRound, formatIndex, courseHandicap, netScore, HANDICAP_MIN_ROUNDS } from '../game/handicap.js';
import { courseRating } from '../data/courseRatings.js';
import { courseById } from '../course/courses.js';
import { createRatingSync, socialAccess } from '../net/social.js';

export function installHandicap(app, ui) {
  const { screens } = ui;
  const storage = (() => { try { if (typeof localStorage !== 'undefined') return localStorage; } catch { /* blocked */ } const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; })();
  const client = () => (app.cloud ? app.cloud.client : null);
  const ratings = client() ? createRatingSync({ client: client(), storage }) : null;
  app.ratingSync = ratings;
  const hc = () => app.save().handicap;
  app.handicapIndex = () => hc().index;
  // The course handicap for a course (18 holes, or 9 for a nine) or null without an index.
  app.courseHandicapFor = (courseId, holes = 18, startHole = 1) => {
    const idx = hc().index, course = courseById(courseId);
    if (!Number.isFinite(idx)) return null;
    // The holes in play, wrapping past the 18th as a round does (game/round.js holesFor).
    const n = holes === 9 ? 9 : 18, first = Math.min(18, Math.max(1, Math.round(startHole) || 1)) - 1;
    const par = Array.from({ length: n }, (_, i) => course.pars[(first + i) % 18]).reduce((a, b) => a + b, 0);
    return courseHandicap(idx, courseRating(courseId), par, n);
  };
  // Net for player 0 of a round, or null (only 9 or 18 holes on a built-in course). A finished
  // round uses the index from before it was added (the course handicap it was played off).
  app.netFor = (r, gross) => {
    if (!r || !courseById(r.courseId) || (r.holes.length !== 9 && r.holes.length !== 18)) return null;
    const idx = r.complete && app.lastRoundIndex !== undefined ? app.lastRoundIndex : hc().index;
    return netScore(gross, idx, r.courseId, r.holes);
  };
  // Send the rating when it changes and whenever the player comes online or signs in.
  const sendRating = () => { if (ratings && socialAccess(client()) === 'ok') { const x = hc(); if (x.total > 0) ratings.queue(x.index, x.total); } };
  if (ratings) {
    window.addEventListener('online', () => { if (ratings.pending()) ratings.flush(); });
    client().onAuth((s) => { if (s && socialAccess(client()) === 'ok') setTimeout(sendRating, 500); });
    setTimeout(() => { if (ratings.pending()) ratings.flush(); }, 5000);
  }

  // After each round: the index before it is kept for this round's net (course handicaps are
  // fixed before play), then the round is added.
  let before = null;
  const prevEnd = screens.onRoundEnd;
  screens.onRoundEnd = (r, stand) => {
    before = hc().index;
    app.lastRoundIndex = before;
    if (prevEnd) prevEnd(r, stand);
    const rec = roundRecord(r, Date.now());
    if (rec) {
      app.updateSave((s) => ({ ...s, handicap: addRound(s.handicap, rec) }), 'handicap');
      sendRating();
    }
  };

  // ---------- Profile: the index and its trend ----------
  app.handicapCard = () => {
    const x = hc(), recs = x.records;
    const head = Number.isFinite(x.index) ? `Handicap index ${formatIndex(x.index)}` : 'Handicap index: not yet';
    const sub = Number.isFinite(x.index) ? `From your last ${recs.length} round${recs.length === 1 ? '' : 's'} of 9 or 18 holes.` : `Play ${Math.max(0, HANDICAP_MIN_ROUNDS - recs.length)} more round${HANDICAP_MIN_ROUNDS - recs.length === 1 ? '' : 's'} of 9 or 18 holes on any course to get one.`;
    return h('div', { class: 'card hcard', 'data-qa': 'handicap' }, h('b', { text: head }), h('span', { class: 'muted small', text: sub }), recs.length ? trend(recs.map((r) => r.diff)) : null);
  };
  // The last 20 differentials as bars, oldest on the left; the ones the index uses are filled.
  function trend(diffs) {
    const W = 220, H = 56, n = diffs.length, lo = Math.min(0, ...diffs), hi = Math.max(1, ...diffs);
    const k = Math.max(1, Math.floor(0.4 * n)), used = new Set(diffs.map((d, i) => [d, i]).sort((a, b) => a[0] - b[0]).slice(0, n >= 3 ? k : 0).map((x) => x[1]));
    const bw = W / Math.max(n, 1);
    const y = (v) => H - 4 - ((v - lo) / (hi - lo || 1)) * (H - 10);
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'hctrend');
    svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', `Last ${n} differentials: ${diffs.map((d) => d.toFixed(1)).join(', ')}`);
    diffs.forEach((d, i) => {
      const r = document.createElementNS(NS, 'rect');
      const top = Math.min(y(d), y(0)), height = Math.max(2, Math.abs(y(d) - y(0)));
      r.setAttribute('x', String(i * bw + 1)); r.setAttribute('y', String(top)); r.setAttribute('width', String(Math.max(2, bw - 2))); r.setAttribute('height', String(height));
      r.setAttribute('class', used.has(i) ? 'used' : 'other');
      svg.appendChild(r);
    });
    return h('div', { class: 'hctrendwrap' }, svg, h('span', { class: 'muted small', text: n >= 3 ? `Filled: the lowest ${k} of ${n}, which make the index.` : 'Differentials so far.' }));
  }
  return { sendRating };
}
