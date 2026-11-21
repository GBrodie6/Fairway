import { describe, it, expect, beforeEach } from 'vitest';
import {
  parseWeek, weekOfDay, prevWeek, nextWeek, weekSerial, weeksInYear, majorCourse, majorConditions, windForBand, validMajorHoles, majorHolesFromRound,
  rollMajor, recordMajorResult, attemptsLeft, betterRound, readMajorQueue, queueMajorRound, splitQueue, shouldFinalize, earnedTitles, titlesByName,
  rankOf, timeLeft, majorShareText, sanitizeMajorRecord, MAJOR_QUEUE_KEY,
} from '../src/game/major.js';
import { COURSE_IDS, courseById } from '../src/course/courses.js';
import { createRound } from '../src/game/round.js';
import { createSupabase } from '../src/net/supabase.js';
import { createFakeSupabase } from '../src/net/fakeSupabase.js';
import { installFakeSocial } from '../src/net/fakeSocial.js';
import { installFakeMajor, easternWeek, secondsLeftInWeek } from '../src/net/fakeMajor.js';
import { TABLES, RPCS, SOCIAL_TABLES } from '../src/net/tables.js';
import { signUpPayload } from '../src/net/account.js';
import { majorWeek, submitMajor, flushMajorQueue, majorEntries, majorResults, finalizeLastWeek, weeksPlayed, MAJOR_INFO_KEY, ENTRY_COLS } from '../src/net/major.js';
import { SOCIAL_TEXT, socialError } from '../src/net/social.js';

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
const holes = (v = 4) => Array.from({ length: 18 }, () => v);

describe('weeks', () => {
  it('parses ISO weeks and rejects bad ones', () => {
    expect(parseWeek('2026-W47')).toEqual({ year: 2026, week: 47 });
    expect(parseWeek('2026-W54')).toBe(null);
    expect(weeksInYear(2026)).toBe(53);
    expect(parseWeek('2026-W53')).toEqual({ year: 2026, week: 53 });
    expect(weeksInYear(2025)).toBe(52);
    expect(parseWeek('2025-W53')).toBe(null);
    expect(parseWeek('2020-W53')).toEqual({ year: 2020, week: 53 });
    expect(parseWeek('2026-47')).toBe(null);
    expect(parseWeek(null)).toBe(null);
  });
  it('the week of a day, and the weeks before and after, across a year end', () => {
    expect(weekOfDay(Date.UTC(2026, 10, 23))).toBe('2026-W48'); // a Monday
    expect(weekOfDay(Date.UTC(2026, 10, 22))).toBe('2026-W47'); // the Sunday before
    expect(weekOfDay(Date.UTC(2021, 0, 3))).toBe('2020-W53');
    expect(weekOfDay(Date.UTC(2024, 0, 1))).toBe('2024-W01');
    expect(prevWeek('2021-W01')).toBe('2020-W53');
    expect(nextWeek('2020-W53')).toBe('2021-W01');
    expect(prevWeek('2026-W47')).toBe('2026-W46');
    expect(weekSerial('2024-W01')).toBe(0);
    expect(weekSerial('2024-W02')).toBe(1);
  });
  it('the stand-in turns the week at Monday 12:00 AM Eastern', () => {
    // Sunday 11:59 PM Eastern (EST, UTC-5) is still the old week; a minute later the new one.
    expect(easternWeek(Date.UTC(2026, 10, 23, 4, 59))).toBe('2026-W47');
    expect(easternWeek(Date.UTC(2026, 10, 23, 5, 0))).toBe('2026-W48');
    expect(secondsLeftInWeek(Date.UTC(2026, 10, 23, 4, 59))).toBe(60);
    // In summer (EDT, UTC-4).
    expect(easternWeek(Date.UTC(2026, 5, 15, 3, 59))).toBe('2026-W24');
    expect(easternWeek(Date.UTC(2026, 5, 15, 4, 0))).toBe('2026-W25');
  });
});

describe('the course and conditions of a week', () => {
  it('the course rotates through all seven built-in courses', () => {
    let w = '2026-W40';
    const seen = [];
    for (let i = 0; i < 7; i++) { seen.push(majorCourse(w)); w = nextWeek(w); }
    expect(new Set(seen).size).toBe(7);
    expect(seen.every((c) => COURSE_IDS.includes(c))).toBe(true);
    expect(majorCourse(w)).toBe(seen[0]);
  });
  it('fixed seed output for sample weeks (the same on every device)', () => {
    expect(majorConditions('2026-W47')).toEqual(SAMPLE['2026-W47']);
    expect(majorConditions('2026-W48')).toEqual(SAMPLE['2026-W48']);
    expect(majorConditions('2027-W01')).toEqual(SAMPLE['2027-W01']);
    expect(majorConditions('2020-W53')).toEqual(SAMPLE['2020-W53']);
    expect(majorConditions('bad')).toBe(null);
  });
  it('never uses Math.random', () => {
    const real = Math.random;
    Math.random = () => { throw new Error('Math.random used'); };
    try { expect(majorConditions('2026-W30').course).toBe(majorCourse('2026-W30')); } finally { Math.random = real; }
  });
  it('a wind band is a part of the course\'s own range', () => {
    const w = { min: 4, max: 24, gustiness: 0.4 };
    expect(windForBand(w, 'calm')).toEqual({ min: 4, max: 12, gustiness: 0.4 });
    expect(windForBand(w, 'moderate')).toEqual({ min: 10, max: 18, gustiness: 0.4 });
    expect(windForBand(w, 'breezy')).toEqual({ min: 16, max: 24, gustiness: 0.4 });
  });
});

describe('rounds, attempts and the queue', () => {
  it('a submitted round is exactly 18 whole numbers from 1 to 12', () => {
    expect(validMajorHoles(holes(4))).toBe(true);
    expect(validMajorHoles(holes(4).slice(0, 17))).toBe(false);
    expect(validMajorHoles([...holes(4).slice(0, 17), 13])).toBe(false);
    expect(validMajorHoles([...holes(4).slice(0, 17), 0])).toBe(false);
    expect(validMajorHoles([...holes(4).slice(0, 17), 4.5])).toBe(false);
    expect(validMajorHoles([...holes(4).slice(0, 17), '4'])).toBe(false);
    expect(validMajorHoles('x')).toBe(false);
  });
  it('the card of a finished round, only for 18 holes from the 1st', () => {
    const r = createRound({ courseId: 'parkland', holeCount: 18, players: [{ name: 'A', kind: 'human' }] });
    r.scores[0] = courseById('parkland').pars.slice();
    expect(majorHolesFromRound(r)).toEqual(courseById('parkland').pars);
    const late = createRound({ courseId: 'parkland', holeCount: 18, startHole: 2, players: [{ name: 'A', kind: 'human' }] });
    late.scores[0] = holes(4);
    expect(majorHolesFromRound(late)).toBe(null);
    r.scores[0] = r.scores[0].slice(0, 17);
    expect(majorHolesFromRound(r)).toBe(null);
  });
  it('attempts and the best round follow the server; the better of two rounds', () => {
    let rec = rollMajor(null, '2026-W47');
    expect(attemptsLeft(rec, '2026-W47')).toBe(3);
    rec = recordMajorResult(rec, '2026-W47', { gross: 75, attempts: 1 });
    rec = recordMajorResult(rec, '2026-W47', { gross: 72, attempts: 2 });
    rec = recordMajorResult(rec, '2026-W47', { gross: 72, attempts: 3 });
    expect(rec.best).toBe(72);
    expect(attemptsLeft(rec, '2026-W47')).toBe(0);
    expect(attemptsLeft(rec, '2026-W48')).toBe(3);
    expect(rollMajor(rec, '2026-W48')).toEqual({ week: '2026-W48', attempts: 0, best: null, bestHoles: null, sent: 0 });
    expect(attemptsLeft(rollMajor(null, 'W'), 'W', 2)).toBe(1);
    const a = { gross: 72, created_at: '2026-11-20T10:00:00Z' }, b = { gross: 72, created_at: '2026-11-20T09:00:00Z' };
    expect(betterRound(a, b)).toBe(b);
    expect(betterRound(a, { gross: 71, created_at: '2026-11-21T00:00:00Z' }).gross).toBe(71);
  });
  it('the offline queue keeps valid rounds and splits them by week', () => {
    const st = mem();
    queueMajorRound(st, '2026-W47', holes(4), 1);
    queueMajorRound(st, '2026-W47', [1, 2], 2); // invalid, ignored
    queueMajorRound(st, '2026-W46', holes(5), 3);
    const q = readMajorQueue(st);
    expect(q.map((x) => x.week)).toEqual(['2026-W47', '2026-W46']);
    expect(splitQueue(q, '2026-W47')).toEqual({ send: [q[0]], expired: [q[1]] });
    st.setItem(MAJOR_QUEUE_KEY, '{broken');
    expect(readMajorQueue(st)).toEqual([]);
  });
  it('finalize only when last week has entries and no results', () => {
    expect(shouldFinalize({ entries: 3, results: 0 })).toBe(true);
    expect(shouldFinalize({ entries: 0, results: 0 })).toBe(false);
    expect(shouldFinalize({ entries: 3, results: 3 })).toBe(false);
  });
  it('titles from placings, the best per name, rank and time left', () => {
    const results = [
      { week: '2026-W45', place: 1, display_name: 'Ana_1' }, { week: '2026-W45', place: 2, display_name: 'BenG' },
      { week: '2026-W46', place: 7, display_name: 'ana_1' }, { week: '2026-W46', place: 1, display_name: 'BenG' },
    ];
    expect(earnedTitles(results, ['2026-W45', '2026-W46', '2026-W44'], 'ANA_1')).toEqual({ champion: 1, top3: 0, top10: 1, played: 1, best: 'champion' });
    expect(earnedTitles([], [], 'x').best).toBe(null);
    const t = titlesByName(results);
    expect(t.get('beng')).toBe('champion');
    expect(rankOf([{ display_name: 'B', gross: 70, created_at: '2026-11-20T02:00:00Z' }, { display_name: 'A', gross: 70, created_at: '2026-11-20T01:00:00Z' }, { display_name: 'C', gross: 69, created_at: '2026-11-21T00:00:00Z' }], 'b')).toBe(3);
    expect(timeLeft(2 * 86400 + 3 * 3600 + 5)).toBe('2 days 3 hours left');
    expect(timeLeft(3600 + 120)).toBe('1 hour 2 minutes left');
    expect(majorShareText({ week: '2026-W47', courseName: 'Alderwick Park', gross: 70, par: 72, place: 2, entries: 9 })).toBe('Fairway Next weekly major 2026-W47, Alderwick Park: 70 (-2), 2nd of 9.');
  });
  it('the save keeps a checked major record', () => {
    expect(sanitizeMajorRecord({ week: '2026-W47', attempts: 9, best: 70, bestHoles: holes(4) }, { champion: 2, checked: 'bad' })).toEqual({
      major: { week: '2026-W47', attempts: 3, best: 70, bestHoles: holes(4), sent: 0 }, titles: { champion: 2, top3: 0, top10: 0, played: 0, checked: null },
    });
    expect(sanitizeMajorRecord({ week: 'nope' }, null)).toEqual({ major: null, titles: null });
  });
});

describe('the major through a mocked client (the stand-in project)', () => {
  let clock, fake, social, ana, ben, st;
  const now = () => clock;
  beforeEach(async () => {
    clock = Date.UTC(2026, 10, 18, 15); // Wednesday of 2026-W47
    fake = createFakeSupabase({ now });
    social = installFakeSocial(fake, { now });
    installFakeMajor(fake, { now });
    const make = async (name) => {
      const c = createSupabase({ url: 'https://demo.invalid', anonKey: 'demo', fetchImpl: fake.fetch, storage: mem(), now });
      const ch = (await c.rpc(RPCS.newChallenge)).data;
      clock += 2500;
      await c.signUp(signUpPayload({ username: name.toLowerCase(), password: 'Secret-123', challengeId: ch.id, answer: fake.lastChallenge().answer }));
      await c.upsert(TABLES.profiles, [{ id: c.user.id, display_name: name }], 'id');
      return c;
    };
    ana = await make('Ana_1'); ben = await make('BenG');
    st = mem();
  });

  it('week handling: the server week, remembered for offline play while it lasts', async () => {
    const w = await majorWeek(ana, st, clock);
    expect(w.data).toEqual({ week: '2026-W47', secondsLeft: secondsLeftInWeek(clock), cached: false });
    fake.setOffline(true);
    const off = await majorWeek(ana, st, clock + 3600000);
    expect(off.data.cached).toBe(true);
    expect(off.data.week).toBe('2026-W47');
    // Once the remembered week has run out, offline play is refused with a plain message.
    const late = await majorWeek(ana, st, clock + 6 * 86400000);
    expect(late.error).toBe('offline');
    expect(late.text).toBeTruthy();
    expect(JSON.parse(st.getItem(MAJOR_INFO_KEY)).week).toBe('2026-W47');
  });

  it('submit: the payload is the 18 holes; the server keeps the best of 3', async () => {
    const before = fake.calls.length;
    const r1 = await submitMajor(ana, st, '2026-W47', holes(5), clock);
    expect(fake.calls.slice(before).find((c) => c.path.endsWith(RPCS.majorSubmit || 'fairway_major_submit') || c.path.endsWith('fairway_major_submit')).body).toEqual({ p_holes: holes(5) });
    expect(r1.data).toEqual({ week: '2026-W47', gross: 90, attempts: 1 });
    expect((await submitMajor(ana, st, '2026-W47', holes(4), clock)).data).toEqual({ week: '2026-W47', gross: 72, attempts: 2 });
    expect((await submitMajor(ana, st, '2026-W47', holes(6), clock)).data).toEqual({ week: '2026-W47', gross: 72, attempts: 3 });
    const no = await submitMajor(ana, st, '2026-W47', holes(4), clock);
    expect(no.code).toBe('noAttempts');
    expect(no.text).toBe(SOCIAL_TEXT.noAttempts);
    // A bad card never leaves the device.
    const n = fake.calls.length;
    expect((await submitMajor(ben, st, '2026-W47', [1, 2, 3], clock)).code).toBe('badRound');
    expect(fake.calls.length).toBe(n);
  });

  it('queueing: offline rounds wait, go up when back, and an ended week is dropped', async () => {
    fake.setOffline(true);
    const q = await submitMajor(ana, st, '2026-W47', holes(4), clock);
    expect(q.queued).toBe(true);
    fake.setOffline(false);
    const f = await flushMajorQueue(ana, st, clock);
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0].data).toEqual({ week: '2026-W47', gross: 72, attempts: 1 });
    expect(readMajorQueue(st)).toEqual([]);
    // A round queued in W47 and sent after the week turned is not counted.
    fake.setOffline(true);
    await submitMajor(ana, st, '2026-W47', holes(3), clock);
    fake.setOffline(false);
    clock = Date.UTC(2026, 10, 24, 15);
    const g = await flushMajorQueue(ana, st, clock);
    expect(g.expired).toBe(1);
    expect(g.sent).toEqual([]);
    expect(fake.tables[SOCIAL_TABLES.majorEntries].filter((e) => e.week === '2026-W48')).toEqual([]);
  });

  it('the board uses named columns only and orders by gross then time', async () => {
    await submitMajor(ana, st, '2026-W47', holes(4), clock);
    clock += 1000;
    await submitMajor(ben, st, '2026-W47', holes(4), clock);
    const before = fake.calls.length;
    const e = await majorEntries(ana, '2026-W47');
    const call = fake.calls[before];
    expect(new URLSearchParams(call.search).get('select')).toBe(ENTRY_COLS);
    expect(call.search).not.toContain('user_id');
    expect(e.data.map((x) => x.display_name)).toEqual(['Ana_1', 'BenG']);
    // select=* is refused by the stand-in, as the real project's column grants refuse it.
    expect((await ana.select(SOCIAL_TABLES.majorEntries, 'select=*')).error).toBeTruthy();
    expect((await weeksPlayed(ana, 'BenG')).data).toEqual(['2026-W47']);
  });

  it('the finalize trigger: once last week is over, with entries and no results', async () => {
    await submitMajor(ana, st, '2026-W47', holes(4), clock);
    await submitMajor(ben, st, '2026-W47', holes(5), clock);
    expect((await finalizeLastWeek(ana, '2026-W47')).data).toBe('not needed'); // W46 has no entries
    clock = Date.UTC(2026, 10, 25, 15); // the next week
    const calls = () => fake.calls.filter((c) => c.path.endsWith('fairway_major_finalize')).length;
    expect((await finalizeLastWeek(ben, '2026-W48')).data).toBe('finalized');
    expect(calls()).toBe(1);
    expect((await finalizeLastWeek(ana, '2026-W48')).data).toBe('not needed');
    expect(calls()).toBe(1);
    const res = await majorResults(ana, '2026-W47');
    expect(res.data.map((x) => [x.place, x.display_name, x.gross])).toEqual([[1, 'Ana_1', 72], [2, 'BenG', 90]]);
    // Finishing the current week is refused, and the message is plain.
    const f = await ana.rpc('fairway_major_finalize', { p_week: '2026-W48' });
    expect(socialError(f).code).toBe('weekOpen');
  });

  it('error mapping for the major', async () => {
    const guest = createSupabase({ url: 'https://demo.invalid', anonKey: 'demo', fetchImpl: fake.fetch, storage: mem(), now });
    expect((await submitMajor(guest, st, '2026-W47', holes(4), clock)).code).toBe('guest');
    fake.failOnce(400, { code: 'P0001', message: 'bad round' });
    expect((await submitMajor(ana, st, '2026-W47', holes(4), clock)).code).toBe('badRound');
    fake.failOnce(403, { code: '42501', message: 'not allowed' });
    expect((await submitMajor(ana, st, '2026-W47', holes(4), clock)).code).toBe('notAllowed');
    void social;
  });
});

// Filled from the seeded generator once (fairway-major:<week>), then fixed here.
const SAMPLE = {
  '2026-W47': { week: '2026-W47', course: 'alpine', tod: 'morning', wind: 'calm', pins: 2, firm: 1.2, seed: 1410376237 },
  '2026-W48': { week: '2026-W48', course: 'tropical', tod: 'morning', wind: 'moderate', pins: 3, firm: 1.05, seed: 1185035438 },
  '2027-W01': { week: '2027-W01', course: 'alpine', tod: 'dusk', wind: 'calm', pins: 0, firm: 1.15, seed: 1578983429 },
  '2020-W53': { week: '2020-W53', course: 'tropical', tod: 'dawn', wind: 'breezy', pins: 1, firm: 1, seed: 1608682362 },
};
