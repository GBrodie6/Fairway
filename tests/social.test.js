import { describe, it, expect, beforeEach } from 'vitest';
import { createSupabase } from '../src/net/supabase.js';
import { createFakeSupabase } from '../src/net/fakeSupabase.js';
import { installFakeSocial } from '../src/net/fakeSocial.js';
import { TABLES, RPCS, SOCIAL_TABLES } from '../src/net/tables.js';
import { signUpPayload } from '../src/net/account.js';
import {
  socialError, socialAccess, cleanFriendName, inviteUrl, readFriendFromHash, friendRequest, friendRespond, friendRemove, myFriends,
  saveGhost, getGhost, ratingPayload, createRatingSync, deleteSocial, SOCIAL_TEXT, RATING_QUEUE_KEY,
} from '../src/net/social.js';
import { buildGhost } from '../src/game/ghost.js';

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
let clock = Date.UTC(2026, 10, 18, 15);
const now = () => clock;

// Two verified players on one stand-in project, each with their own client.
async function world() {
  const fake = createFakeSupabase({ now });
  installFakeSocial(fake, { now });
  const make = async (name) => {
    const c = createSupabase({ url: 'https://demo.invalid', anonKey: 'demo', fetchImpl: fake.fetch, storage: mem(), now });
    const ch = (await c.rpc(RPCS.newChallenge)).data;
    clock += 2500;
    const answer = fake.lastChallenge().answer;
    const r = await c.signUp(signUpPayload({ username: name.toLowerCase(), password: 'Secret-123', challengeId: ch.id, answer }));
    expect(r.error).toBeUndefined();
    await c.upsert(TABLES.profiles, [{ id: c.user.id, display_name: name }], 'id');
    return c;
  };
  return { fake, ana: await make('Ana_1'), ben: await make('BenG') };
}
// A valid ghost of an 18-hole round with the given total (4s and 3s, at most 15 a hole).
const ghostData = (gross) => {
  if (gross <= 15) return buildGhost({ course: 'parkland', seed: 7, tod: 'morning', holes: [{ h: 0, s: gross, shots: [] }] }).data;
  const per = Array.from({ length: 18 }, (_, h) => Math.floor(gross / 18) + (h < gross % 18 ? 1 : 0));
  return buildGhost({ course: 'parkland', seed: 7, tod: 'morning', holes: per.map((s, h) => ({ h, s, shots: [] })) }).data;
};

describe('friends: plain messages and access', () => {
  it('maps every server error to a plain message and never shows raw text', () => {
    const cases = { 'player not found': 'notFound', 'that is you': 'self', 'Too many requests today': 'tooMany', 'Friend list is full': 'full', 'no request': 'noRequest', 'not friends': 'notFriends', 'No attempts left this week': 'noAttempts', 'bad round': 'badRound', 'week not finished': 'weekOpen', 'not allowed': 'notAllowed' };
    for (const [msg, code] of Object.entries(cases)) {
      const e = socialError({ error: 'unknown', status: 400, detail: { code: 'P0001', message: msg } });
      expect(e.code).toBe(code);
      expect(e.text).toBe(SOCIAL_TEXT[code]);
      expect(e.text.toLowerCase()).not.toContain('p0001');
    }
    expect(socialError({ error: 'offline' }).code).toBe('offline');
    expect(socialError({ error: 'unknown', status: 500, detail: 'stack trace at line 3' }).text).toBe(SOCIAL_TEXT.unknown);
    expect(socialError({ error: 'unknown', status: 403, detail: { message: 'permission denied for table' } }).code).toBe('notAllowed');
  });
  it('usernames and invite links', () => {
    expect(cleanFriendName('  Ana_1 ')).toBe('Ana_1');
    expect(cleanFriendName('ab')).toBe(null);
    expect(cleanFriendName('hello world')).toBe(null);
    expect(cleanFriendName('<b>x</b>')).toBe(null);
    const url = inviteUrl('https://example.com/Fairway/#level=1', 'BenG');
    expect(url).toBe('https://example.com/Fairway/#friend=BenG');
    expect(readFriendFromHash('#friend=BenG')).toBe('BenG');
    expect(readFriendFromHash('#friend=a%20b')).toBe(null);
  });
  it('guests, builds without cloud and unverified accounts are turned away before any request', async () => {
    expect(socialAccess(createSupabase({}))).toBe('off');
    const fake = createFakeSupabase({ now });
    installFakeSocial(fake, { now });
    const c = createSupabase({ url: 'https://demo.invalid', anonKey: 'demo', fetchImpl: fake.fetch, storage: mem(), now });
    expect((await friendRequest(c, 'BenG')).code).toBe('guest');
    fake.addPlainUser('x@x.com', 'Secret-123');
    await c.signIn('x@x.com', 'Secret-123');
    expect(socialAccess(c)).toBe('unverified');
    const n = fake.calls.length;
    expect((await myFriends(c)).code).toBe('unverified');
    expect(fake.calls.length).toBe(n);
  });
});

describe('friends through the stand-in project', () => {
  let w;
  beforeEach(async () => { w = await world(); });

  it('request, inbox, accept; names match without case; errors come back plain', async () => {
    const { ana, ben } = w;
    expect((await friendRequest(ana, 'beng')).data).toBe('requested');
    expect((await friendRequest(ana, 'BENG')).data).toBe('already requested');
    expect((await friendRequest(ana, 'nobody_here')).code).toBe('notFound');
    expect((await friendRequest(ana, 'ana_1')).code).toBe('self');
    const inbox = (await myFriends(ben)).data;
    expect(inbox.incoming.map((x) => x.name)).toEqual(['Ana_1']);
    expect((await myFriends(ana)).data.outgoing.map((x) => x.name)).toEqual(['BenG']);
    await friendRespond(ben, 'Ana_1', true);
    expect((await myFriends(ben)).data.friends.map((x) => x.name)).toEqual(['Ana_1']);
    expect((await friendRequest(ana, 'BenG')).data).toBe('already friends');
    expect((await friendRespond(ben, 'Ana_1', true)).code).toBe('noRequest');
  });

  it('a request back accepts automatically; remove and decline and block', async () => {
    const { ana, ben } = w;
    await friendRequest(ana, 'BenG');
    expect((await friendRequest(ben, 'Ana_1')).data).toBe('accepted');
    await friendRemove(ana, 'BenG');
    expect((await myFriends(ana)).data.friends).toEqual([]);
    expect((await friendRemove(ana, 'BenG')).code).toBe('notFriends');
    await friendRequest(ana, 'BenG');
    await friendRespond(ben, 'Ana_1', false, true); // decline and block
    expect((await myFriends(ben)).data.incoming).toEqual([]);
    expect((await friendRequest(ana, 'BenG')).code).toBe('notFound');
  });

  it('offline: a plain message and nothing queued', async () => {
    w.fake.setOffline(true);
    const r = await friendRequest(w.ana, 'BenG');
    expect(r.code).toBe('offline');
    expect(r.text).toBe(SOCIAL_TEXT.offline);
    w.fake.setOffline(false);
    expect((await myFriends(w.ben)).data.incoming).toEqual([]);
  });

  it('ghosts: only the best round is kept, friends only can read it', async () => {
    const { ana, ben } = w;
    expect((await saveGhost(ana, { kind: 'round', key: 'parkland', gross: 5, data: ghostData(5) })).data).toBe('saved');
    expect((await saveGhost(ana, { kind: 'round', key: 'parkland', gross: 6, data: ghostData(6) })).data).toBe('kept');
    expect((await saveGhost(ana, { kind: 'round', key: 'parkland', gross: 4, data: ghostData(4) })).data).toBe('saved');
    expect(w.fake.tables[SOCIAL_TABLES.ghosts].filter((r) => r.user_id === ana.user.id)).toHaveLength(1);
    expect((await getGhost(ben, 'Ana_1', 'round', 'parkland')).data).toBe(null); // not friends yet
    await friendRequest(ana, 'BenG'); await friendRespond(ben, 'ana_1', true);
    const g = (await getGhost(ben, 'Ana_1', 'round', 'parkland')).data;
    expect(g.gross).toBe(4);
    expect(g.ghost.course).toBe('parkland');
    expect((await getGhost(ben, 'Ana_1', 'round', 'links')).data).toBe(null);
  });

  it('ghosts make room at 60 by dropping the oldest major weeks', async () => {
    const { ana } = w;
    for (let i = 1; i <= 60; i++) w.fake.tables[SOCIAL_TABLES.ghosts].push({ user_id: ana.user.id, kind: 'major', key: `2025-W${String(i % 52 + 1).padStart(2, '0')}x${i}`.slice(0, 40), gross: 80, data: ghostData(80) });
    expect((await saveGhost(ana, { kind: 'round', key: 'links', gross: 70, data: ghostData(70) })).data).toBe('saved');
    expect(w.fake.tables[SOCIAL_TABLES.ghosts].filter((r) => r.user_id === ana.user.id)).toHaveLength(60);
  });

  it('handicap rating: payload, own row, offline queue', async () => {
    expect(ratingPayload('u1', 12.345, 7, Date.UTC(2026, 0, 1))).toEqual({ user_id: 'u1', handicap: 12.3, rounds: 7, updated_at: '2026-01-01T00:00:00.000Z' });
    expect(ratingPayload('u1', -12, 3).handicap).toBe(-10);
    expect(ratingPayload('u1', 80, 3).handicap).toBe(54);
    expect(ratingPayload('u1', null, 2).handicap).toBe(null);
    const st = mem();
    const rs = createRatingSync({ client: w.ana, storage: st, now });
    w.fake.setOffline(true);
    expect((await rs.queue(8.4, 5)).error).toBe('offline');
    expect(rs.pending()).toBe(true);
    w.fake.setOffline(false);
    expect((await rs.flush()).data).toBe(true);
    expect(st.getItem(RATING_QUEUE_KEY)).toBe(null);
    expect(w.fake.tables[SOCIAL_TABLES.ratings]).toEqual([expect.objectContaining({ user_id: w.ana.user.id, handicap: 8.4, rounds: 5 })]);
    await friendRequest(w.ana, 'BenG'); await friendRespond(w.ben, 'Ana_1', true);
    expect((await myFriends(w.ben)).data.friends[0]).toEqual(expect.objectContaining({ name: 'Ana_1', handicap: 8.4, rounds: 5 }));
  });

  it('delete my data removes friends, ghosts and the rating', async () => {
    const { ana, ben, fake } = w;
    await friendRequest(ana, 'BenG'); await friendRespond(ben, 'Ana_1', true);
    expect((await saveGhost(ana, { kind: 'round', key: 'parkland', gross: 70, data: ghostData(70) })).data).toBe('saved');
    await createRatingSync({ client: ana, storage: mem(), now }).queue(10, 3);
    expect(fake.tables[SOCIAL_TABLES.ghosts].filter((r) => r.user_id === ana.user.id)).toHaveLength(1);
    expect(fake.tables[SOCIAL_TABLES.ratings].filter((r) => r.user_id === ana.user.id)).toHaveLength(1);
    expect((await deleteSocial(ana)).data).toBe(true);
    expect((await myFriends(ben)).data.friends).toEqual([]);
    expect(fake.tables[SOCIAL_TABLES.ghosts].filter((r) => r.user_id === ana.user.id)).toEqual([]);
    expect(fake.tables[SOCIAL_TABLES.ratings].filter((r) => r.user_id === ana.user.id)).toEqual([]);
  });
});
