import { describe, it, expect } from 'vitest';
import {
  adjustedGross, differential, lowestCount, handicapIndex, formatIndex, courseHandicap, eligibleRound, roundRecord, addRound,
  sanitizeHandicap, emptyHandicap, netScore, HANDICAP_MAX,
} from '../src/game/handicap.js';
import { courseRating, COURSE_RATINGS } from '../src/data/courseRatings.js';
import { COURSE_IDS, courseById } from '../src/course/courses.js';
import { createRound } from '../src/game/round.js';
import { ratingPayload } from '../src/net/social.js';

describe('handicap index', () => {
  it('adjusted gross caps each hole at par plus 2', () => {
    expect(adjustedGross([4, 9, 3, 2], [4, 5, 3, 3])).toBe(4 + 7 + 3 + 2);
    expect(adjustedGross([7], [3])).toBe(5);
  });
  it('differential: adjusted gross minus the rating; 9 holes use half the rating, doubled', () => {
    expect(differential(80, 71.4)).toBe(8.6);
    expect(differential(70, 72.3)).toBe(-2.3);
    expect(differential(40, 71.4, 9)).toBe(8.6); // 2 x (40 - 35.7)
    expect(differential(36, 72, 9)).toBe(0);
  });
  it('k = max(1, floor(0.4 n)) for n from 3 to 20', () => {
    const want = { 3: 1, 4: 1, 5: 2, 6: 2, 7: 2, 8: 3, 9: 3, 10: 4, 11: 4, 12: 4, 13: 5, 14: 5, 15: 6, 16: 6, 17: 6, 18: 7, 19: 7, 20: 8 };
    for (let n = 3; n <= 20; n++) expect(lowestCount(n)).toBe(want[n]);
    expect(lowestCount(1)).toBe(1);
  });
  it('the index: lowest k of the last 20, times 0.96, rounded to 0.1; none before 3 rounds', () => {
    expect(handicapIndex([10, 12])).toBe(null);
    expect(handicapIndex([10, 12, 14])).toBe(9.6); // k 1: 10 x 0.96
    expect(handicapIndex([10, 11, 12, 13, 14])).toBe(10.1); // k 2: 10.5 x 0.96 = 10.08
    // Only the last 20 count: a great old round falls away.
    const diffs = [-5, ...Array.from({ length: 20 }, (_, i) => 10 + i)];
    expect(handicapIndex(diffs)).toBe(Math.round(((10 + 11 + 12 + 13 + 14 + 15 + 16 + 17) / 8) * 0.96 * 10) / 10);
  });
  it('rounding to 0.1 and plus handicaps shown as +x.x', () => {
    expect(handicapIndex([1.04, 1.04, 1.04])).toBe(1.0);
    expect(handicapIndex([-3.1, -2, 0])).toBe(-3); // -3.1 x 0.96 = -2.976
    expect(formatIndex(-3)).toBe('+3.0');
    expect(formatIndex(0)).toBe('0.0');
    expect(formatIndex(12.34)).toBe('12.3');
    expect(formatIndex(null)).toBe('-');
  });
  it('the index is capped at 54', () => {
    expect(handicapIndex([90, 95, 99])).toBe(HANDICAP_MAX);
  });
  it('course handicap: round(index + rating - par), 9 holes on half', () => {
    expect(courseHandicap(10.4, 73.6, 72)).toBe(12);
    expect(courseHandicap(-2.5, 70.1, 72)).toBe(-4);
    expect(courseHandicap(10.4, 73.6, 36, 9)).toBe(Math.round(5.2 + 0.8));
    expect(courseHandicap(null, 72, 72)).toBe(null);
  });
  it('every built-in course has a scratch rating, from the calibration', () => {
    for (const id of COURSE_IDS) {
      const r = courseRating(id);
      expect(Number.isFinite(r)).toBe(true);
      expect(Math.abs(r - courseById(id).pars.reduce((a, b) => a + b, 0))).toBeLessThan(15);
      expect(COURSE_RATINGS[id]).toBe(r);
    }
  });
});

describe('handicap records from rounds', () => {
  const finished = (courseId, scores, opts = {}) => {
    const r = createRound({ courseId, mode: 'stroke', holeCount: scores.length, players: [{ id: 'p1', name: 'You', kind: 'human' }], seed: 5, ...opts });
    r.scores[0] = scores.slice();
    return r;
  };
  it('only 9 or 18 holes, one human as themselves, on a built-in course', () => {
    const pars = courseById('parkland').pars;
    expect(eligibleRound(finished('parkland', pars.slice()))).toBe(true);
    expect(eligibleRound(finished('parkland', pars.slice(0, 9)))).toBe(true);
    expect(eligibleRound(finished('parkland', pars.slice(0, 6)))).toBe(false);
    const ctp = finished('parkland', pars.slice());
    ctp.mode = 'ctp';
    expect(eligibleRound(ctp)).toBe(false);
    const pro = finished('parkland', pars.slice());
    pro.players[0].pro = 'vale';
    expect(eligibleRound(pro)).toBe(false);
    const two = createRound({ courseId: 'parkland', holeCount: 18, players: [{ kind: 'human', name: 'A' }, { kind: 'human', name: 'B' }] });
    two.scores = [pars.slice(), pars.slice()];
    expect(eligibleRound(two)).toBe(false);
  });
  it('a record uses the adjusted gross and the rating (half for 9 holes)', () => {
    const pars = courseById('links').pars;
    const sc = pars.map((p, i) => (i === 0 ? p + 5 : p));
    const rec = roundRecord(finished('links', sc), 1000);
    expect(rec.gross).toBe(pars.reduce((a, b) => a + b, 0) + 5);
    expect(rec.adjusted).toBe(pars.reduce((a, b) => a + b, 0) + 2);
    expect(rec.diff).toBe(differential(rec.adjusted, courseRating('links')));
    const nine = roundRecord(finished('links', pars.slice(0, 9)), 2000);
    expect(nine.holes).toBe(9);
    expect(nine.rating).toBeCloseTo(courseRating('links') / 2, 6);
    expect(nine.diff).toBe(differential(pars.slice(0, 9).reduce((a, b) => a + b, 0), courseRating('links'), 9));
  });
  it('the save keeps the last 20 records and the index, and repairs bad data', () => {
    let h = emptyHandicap();
    for (let i = 0; i < 25; i++) h = addRound(h, { id: `r${i}`, date: i, courseId: 'parkland', holes: 18, gross: 80, adjusted: 80, par: 72, rating: 70, diff: 10 + (i % 5) });
    expect(h.records).toHaveLength(20);
    expect(h.total).toBe(25);
    expect(h.index).toBe(handicapIndex(h.records.map((x) => x.diff)));
    expect(addRound(h, h.records[19]).total).toBe(25); // the same round twice counts once
    expect(sanitizeHandicap({ records: [{ diff: 'x' }, null], total: -3 })).toEqual({ records: [], total: 0, index: null });
    expect(sanitizeHandicap(null)).toEqual(emptyHandicap());
  });
  it('net score for 18 and 9 holes', () => {
    const all = Array.from({ length: 18 }, (_, i) => i);
    const par = courseById('parkland').pars.reduce((a, b) => a + b, 0);
    const n = netScore(85, 10.2, 'parkland', all);
    expect(n.ch).toBe(courseHandicap(10.2, courseRating('parkland'), par));
    expect(n.net).toBe(85 - n.ch);
    expect(netScore(85, null, 'parkland', all)).toBe(null);
    expect(netScore(40, 10, 'parkland', all.slice(0, 9)).ch).toBe(courseHandicap(10, courseRating('parkland'), courseById('parkland').pars.slice(0, 9).reduce((a, b) => a + b, 0), 9));
    expect(netScore(20, 10, 'parkland', all.slice(0, 4))).toBe(null);
  });
  it('the sync payload: user, handicap in range and rounded, rounds, time', () => {
    expect(ratingPayload('abc', 12.345, 9, Date.UTC(2026, 10, 20))).toEqual({ user_id: 'abc', handicap: 12.3, rounds: 9, updated_at: '2026-11-20T00:00:00.000Z' });
    expect(ratingPayload('abc', -14.2, 3, 0).handicap).toBe(-10);
    expect(ratingPayload('abc', 54, 3, 0).handicap).toBe(54);
  });
});
