// The friends, ratings and ghosts endpoints for the in-memory stand-in (net/fakeSupabase.js),
// for unit tests and the "?cloud=demo" screens (the weekly major's are in net/fakeMajor.js).
// It follows the real project's contract (OVERHAUL.md, Friends): verified players only,
// usernames matched without case, friend requests that accept automatically when the other
// player had already asked, blocks, the server's plain error texts, and ghosts readable by
// friends only (60 a player, data under 20 KB).
import { SOCIAL_TABLES as T, SOCIAL_RPCS as R, TABLES } from './tables.js';

const DAY = 86400000;

export function installFakeSocial(fake, { now = () => Date.now(), requestsPerDay = 20, maxFriends = 100 } = {}) {
  const links = []; // { a, b, status: 'pending' | 'friends' | 'blocked', by, since }
  const sent = new Map(); // user -> [times]
  fake.tables[T.ratings] = []; fake.tables[T.ghosts] = [];
  const err = (json, message, status = 400) => json(status, { code: 'P0001', message });
  const nameOf = (id) => { const p = fake.tables[TABLES.profiles].find((r) => r.id === id); return p ? p.display_name : null; };
  const idOfName = (name) => { const p = fake.tables[TABLES.profiles].find((r) => String(r.display_name).toLowerCase() === String(name || '').toLowerCase()); return p ? p.id : null; };
  const linkOf = (x, y) => links.find((l) => (l.a === x && l.b === y) || (l.a === y && l.b === x));
  const friends = (x, y) => { const l = linkOf(x, y); return !!(l && l.status === 'friends'); };
  const verified = (who) => who.userId && who.verified;

  const rpc = {
    [R.friendRequest]: (b, who, json) => {
      if (!verified(who)) return err(json, 'not allowed', 403);
      const other = idOfName(b.p_username);
      if (!other) return err(json, 'player not found');
      if (other === who.userId) return err(json, 'that is you');
      const l = linkOf(who.userId, other);
      if (l && l.status === 'friends') return json(200, 'already friends');
      if (l && l.status === 'blocked') return err(json, 'player not found'); // a block hides the player
      if (l && l.status === 'pending' && l.by === who.userId) return json(200, 'already requested');
      if (l && l.status === 'pending') { l.status = 'friends'; l.since = new Date(now()).toISOString(); return json(200, 'accepted'); }
      const today = (sent.get(who.userId) || []).filter((t) => now() - t < DAY);
      if (today.length >= requestsPerDay) return err(json, 'Too many requests today');
      const count = (id) => links.filter((x) => x.status === 'friends' && (x.a === id || x.b === id)).length;
      if (count(who.userId) >= maxFriends || count(other) >= maxFriends) return err(json, 'Friend list is full');
      sent.set(who.userId, [...today, now()]);
      links.push({ a: who.userId, b: other, status: 'pending', by: who.userId, since: new Date(now()).toISOString() });
      return json(200, 'requested');
    },
    [R.friendRespond]: (b, who, json) => {
      if (!verified(who)) return err(json, 'not allowed', 403);
      const other = idOfName(b.p_username);
      const l = other && linkOf(who.userId, other);
      if (!l || l.status !== 'pending' || l.by === who.userId) return err(json, 'no request');
      if (b.p_block) { l.status = 'blocked'; l.by = who.userId; } else if (b.p_accept) { l.status = 'friends'; l.since = new Date(now()).toISOString(); } else links.splice(links.indexOf(l), 1);
      return json(200, null);
    },
    [R.friendRemove]: (b, who, json) => {
      if (!verified(who)) return err(json, 'not allowed', 403);
      const other = idOfName(b.p_username);
      const l = other && linkOf(who.userId, other);
      if (!l || l.status === 'blocked') return err(json, 'not friends');
      links.splice(links.indexOf(l), 1);
      return json(200, null);
    },
    [R.myFriends]: (b, who, json) => {
      if (!verified(who)) return err(json, 'not allowed', 403);
      const rows = [];
      for (const l of links) {
        if (l.a !== who.userId && l.b !== who.userId) continue;
        if (l.status === 'blocked') continue;
        const other = l.a === who.userId ? l.b : l.a;
        const rt = fake.tables[T.ratings].find((r) => r.user_id === other);
        const direction = l.status === 'friends' ? 'friend' : l.by === who.userId ? 'outgoing' : 'incoming';
        rows.push({ name: nameOf(other), status: l.status, direction, handicap: l.status === 'friends' && rt ? rt.handicap : null, rounds: l.status === 'friends' && rt ? rt.rounds : 0, since: l.since });
      }
      return json(200, rows);
    },
    [R.getGhost]: (b, who, json) => {
      if (!verified(who)) return err(json, 'not allowed', 403);
      const other = idOfName(b.p_username);
      if (!other || !friends(who.userId, other)) return json(200, null);
      const g = fake.tables[T.ghosts].find((r) => r.user_id === other && r.kind === b.p_kind && r.key === b.p_key);
      return json(200, g ? { gross: g.gross, data: g.data } : null);
    },
  };
  Object.assign(fake.extra.rpc, rpc);

  // Tables: own rows for ratings and ghosts.
  const own = (t, { method, search, body, who, json, query, filter }) => {
    if (method === 'GET') return json(200, who.userId ? query(fake.tables[t].filter((r) => r.user_id === who.userId), search) : []);
    if (!verified(who)) return json(403, { code: '42501', message: 'new row violates row-level security policy' });
    if (method === 'DELETE') { const hit = filter(fake.tables[t], search).filter((r) => r.user_id === who.userId); fake.tables[t] = fake.tables[t].filter((r) => !hit.includes(r)); return json(204); }
    if (method !== 'POST') return json(405, { message: 'not supported' });
    const rows = Array.isArray(body) ? body : [body];
    if (rows.some((r) => r.user_id !== who.userId)) return json(403, { code: '42501', message: 'new row violates row-level security policy' });
    for (const r of rows) {
      if (t === T.ratings) {
        if (r.handicap !== null && !(Number(r.handicap) >= -10 && Number(r.handicap) <= 54)) return json(400, { code: '23514', message: 'violates check constraint' });
        const i = fake.tables[t].findIndex((x) => x.user_id === r.user_id);
        if (i >= 0) fake.tables[t][i] = { ...fake.tables[t][i], ...r }; else fake.tables[t].push({ ...r });
      } else {
        if (!['major', 'round'].includes(r.kind) || typeof r.key !== 'string' || r.key.length > 40 || JSON.stringify(r.data || {}).length >= 20000) return json(400, { code: '23514', message: 'violates check constraint' });
        if (fake.tables[t].filter((x) => x.user_id === who.userId).length >= 60) return err(json, 'not allowed');
        if (fake.tables[t].some((x) => x.user_id === r.user_id && x.kind === r.kind && x.key === r.key)) return json(409, { code: '23505', message: 'duplicate key value violates unique constraint' });
        fake.tables[t].push({ ...r, created_at: new Date(now()).toISOString() });
      }
    }
    return json(201, rows);
  };
  fake.extra.tables[T.ratings] = (ctx) => own(T.ratings, ctx);
  fake.extra.tables[T.ghosts] = (ctx) => own(T.ghosts, ctx);
  // In this stand-in, deleting an account also drops its friend links (its rows in the tables
  // above go with the account's other rows). What the real project does is checked live.
  const forgetUser = (id) => { for (let i = links.length - 1; i >= 0; i--) if (links[i].a === id || links[i].b === id) links.splice(i, 1); };
  fake.extra.onDeleteUser = forgetUser;
  return { links, forgetUser, idOfName };
}
