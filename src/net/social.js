// Friends, saved-round ghosts and handicap ratings in the cloud (the database contract is in
// OVERHAUL.md, Friends). Only verified players (app_metadata.fairway, set by the robot check)
// can use any of it; guests, unverified accounts and builds without cloud sync get a plain
// message. Server errors are mapped to plain messages; raw error text is never shown.
//
// Friend actions need a connection and are never queued: offline, the player is told so and
// nothing is saved to send later. Ratings (the handicap) are queued and sent when back online.
import { SOCIAL_TABLES, SOCIAL_RPCS } from './tables.js';
import { isGameAccount } from './account.js';
import { validateGhost, ghostBytes, GHOST_MAX_BYTES } from '../game/ghost.js';

export const SOCIAL_TEXT = {
  off: 'Friends need cloud sync, which is not set up in this build.',
  guest: 'Sign in with your game account to use friends.',
  unverified: 'Friends are for game accounts. Sign in with an account made in the game.',
  offline: 'You are offline. Friends need a connection, and nothing was saved to send later.',
  session: 'Your session ended. Please sign in again.',
  rate: 'Too many tries. Please wait a minute and try again.',
  notFound: 'No player has that username.',
  self: 'That is your own username.',
  tooMany: 'You have sent too many friend requests today. Please try again tomorrow.',
  full: 'That friend list is full.',
  noRequest: 'There is no request from that player.',
  notFriends: 'You are not friends with that player.',
  noAttempts: 'You have used your 3 attempts this week.',
  badRound: 'That round could not be accepted.',
  weekOpen: 'That week is not finished yet.',
  notAllowed: 'Only game accounts can do that. Please sign in again.',
  badName: 'Usernames are 3 to 16 letters, numbers or _.',
  server: 'The server had a problem. Please try again in a moment.',
  unknown: 'Something went wrong. Please try again.',
};

// The server's own error texts (matched without case) and what the player sees instead.
const SERVER_ERRORS = [
  ['player not found', 'notFound'],
  ['that is you', 'self'],
  ['too many requests today', 'tooMany'],
  ['friend list is full', 'full'],
  ['no request', 'noRequest'],
  ['not friends', 'notFriends'],
  ['no attempts left this week', 'noAttempts'],
  ['bad round', 'badRound'],
  ['week not finished', 'weekOpen'],
  ['not allowed', 'notAllowed'],
];

/**
 * A client result ({ error, status, detail }) as { code, text } for the player. code is one of
 * the SOCIAL_TEXT keys. Raw server text is matched, never shown.
 */
export function socialError(r) {
  if (!r) return { code: 'unknown', text: SOCIAL_TEXT.unknown };
  const d = r.detail;
  const raw = `${typeof d === 'string' ? d : d ? [d.message, d.msg, d.hint, d.details, d.error, d.code].filter(Boolean).join(' ') : ''} ${typeof r.message === 'string' ? r.message : ''}`.toLowerCase();
  for (const [needle, code] of SERVER_ERRORS) if (raw.includes(needle)) return { code, text: SOCIAL_TEXT[code] };
  const map = { off: 'off', offline: 'offline', 'session-expired': 'session', 'rate-limited': 'rate', server: 'server', guest: 'guest', unverified: 'unverified', badName: 'badName' };
  if (map[r.error]) return { code: map[r.error], text: SOCIAL_TEXT[map[r.error]] };
  if (r.status === 403 || raw.includes('42501') || raw.includes('permission denied') || raw.includes('row-level security')) return { code: 'notAllowed', text: SOCIAL_TEXT.notAllowed };
  return { code: 'unknown', text: SOCIAL_TEXT.unknown };
}
const fail = (r) => ({ error: (r && r.error) || 'unknown', ...socialError(r) });

// Whether this client can use friends at all: 'ok' | 'off' | 'guest' | 'unverified'.
export function socialAccess(client) {
  if (!client || !client.configured) return 'off';
  if (!client.user) return 'guest';
  return isGameAccount(client.user) ? 'ok' : 'unverified';
}
const gate = (client) => { const a = socialAccess(client); return a === 'ok' ? null : fail({ error: a }); };

// Usernames as typed for a friend request: 3 to 16 of letters, numbers and _ (the server
// matches them without case). Anything else is refused before it is sent.
export function cleanFriendName(raw) {
  const s = String(raw ?? '').trim();
  return /^[A-Za-z0-9_]{3,16}$/.test(s) ? s : null;
}

// The invite link: the page with #friend=<username>.
export const inviteUrl = (base, username) => `${String(base).replace(/#.*$/, '')}#friend=${encodeURIComponent(username)}`;
export function readFriendFromHash(hash) {
  const m = /(?:^#|&)friend=([A-Za-z0-9_]{3,16})(?:&|$)/.exec(String(hash || ''));
  return m ? m[1] : null;
}

const scalar = (data) => (Array.isArray(data) ? data[0] : data);
const text = (data) => { const v = scalar(data); return typeof v === 'string' ? v : v && typeof v === 'object' ? Object.values(v)[0] : null; };

export const REQUEST_RESULTS = ['requested', 'already requested', 'already friends', 'accepted'];
export async function friendRequest(client, username) {
  const g = gate(client); if (g) return g;
  const name = cleanFriendName(username);
  if (!name) return fail({ error: 'badName' });
  const r = await client.rpc(SOCIAL_RPCS.friendRequest, { p_username: name });
  if (r.error) return fail(r);
  const v = String(text(r.data) || '').toLowerCase();
  return REQUEST_RESULTS.includes(v) ? { data: v } : fail({ error: 'unknown' });
}
export async function friendRespond(client, username, accept, block = false) {
  const g = gate(client); if (g) return g;
  const name = cleanFriendName(username);
  if (!name) return fail({ error: 'badName' });
  const r = await client.rpc(SOCIAL_RPCS.friendRespond, { p_username: name, p_accept: !!accept, p_block: !!block });
  return r.error ? fail(r) : { data: true };
}
export async function friendRemove(client, username) {
  const g = gate(client); if (g) return g;
  const name = cleanFriendName(username);
  if (!name) return fail({ error: 'badName' });
  const r = await client.rpc(SOCIAL_RPCS.friendRemove, { p_username: name });
  return r.error ? fail(r) : { data: true };
}

// One row of fairway_my_friends, checked: unknown shapes are dropped.
export function friendRow(row) {
  if (!row || typeof row !== 'object') return null;
  const name = cleanFriendName(row.name);
  const direction = ['friend', 'incoming', 'outgoing'].includes(row.direction) ? row.direction : null;
  if (!name || !direction) return null;
  const hc = row.handicap === null || row.handicap === undefined || row.handicap === '' ? null : Number(row.handicap);
  return {
    name, direction, status: typeof row.status === 'string' ? row.status.slice(0, 20) : '',
    handicap: Number.isFinite(hc) && hc >= -10 && hc <= 54 ? Math.round(hc * 10) / 10 : null,
    rounds: Math.max(0, Math.floor(Number(row.rounds) || 0)),
    since: typeof row.since === 'string' ? row.since : null,
  };
}
export async function myFriends(client) {
  const g = gate(client); if (g) return g;
  const r = await client.rpc(SOCIAL_RPCS.myFriends, {});
  if (r.error) return fail(r);
  const rows = (Array.isArray(r.data) ? r.data : []).map(friendRow).filter(Boolean);
  const by = (d) => rows.filter((x) => x.direction === d).sort((a, b) => a.name.localeCompare(b.name));
  return { data: { friends: by('friend'), incoming: by('incoming'), outgoing: by('outgoing') } };
}

// --- ghosts ---
export const GHOST_KINDS = ['round', 'major'];
export const GHOST_LIMIT = 60;
const okKey = (k) => typeof k === 'string' && k.length >= 1 && k.length <= 40 && /^[A-Za-z0-9_:-]+$/.test(k);

/**
 * Save a ghost of a round if it is your best for that kind and key (fairway_ghosts, own rows).
 * Returns { data: 'saved' | 'kept' } ('kept': a better or equal round is already saved). At 60
 * rows the oldest major ghosts make room. Offline or failing, the caller may try again later.
 */
export async function saveGhost(client, { kind, key, gross, data }) {
  const g = gate(client); if (g) return g;
  if (!GHOST_KINDS.includes(kind) || !okKey(key) || !Number.isInteger(gross) || gross < 1) return fail({ error: 'unknown' });
  const v = validateGhost(data);
  if (!v.ok || ghostBytes(data) > GHOST_MAX_BYTES) return fail({ error: 'unknown' });
  const me = encodeURIComponent(client.user.id);
  const mine = await client.select(SOCIAL_TABLES.ghosts, `select=kind,key,gross&user_id=eq.${me}`);
  if (mine.error) return fail(mine);
  const rows = Array.isArray(mine.data) ? mine.data : [];
  const same = rows.find((x) => x.kind === kind && x.key === key);
  if (same && Number(same.gross) <= gross) return { data: 'kept' };
  if (same) {
    const d = await client.remove(SOCIAL_TABLES.ghosts, `user_id=eq.${me}&kind=eq.${kind}&key=eq.${encodeURIComponent(key)}`);
    if (d.error) return fail(d);
  } else if (rows.length >= GHOST_LIMIT) {
    // Make room: the oldest weeks' major ghosts go first (week keys sort by date).
    const old = rows.filter((x) => x.kind === 'major').map((x) => x.key).sort().slice(0, rows.length - GHOST_LIMIT + 1);
    if (!old.length) return fail({ error: 'unknown' });
    for (const k of old) {
      const d = await client.remove(SOCIAL_TABLES.ghosts, `user_id=eq.${me}&kind=eq.major&key=eq.${encodeURIComponent(k)}`);
      if (d.error) return fail(d);
    }
  }
  const ins = await client.insert(SOCIAL_TABLES.ghosts, [{ user_id: client.user.id, kind, key, gross, data }]);
  return ins.error ? fail(ins) : { data: 'saved' };
}
/** A friend's ghost: { data: { gross, ghost } }, or { data: null } when they have none. */
export async function getGhost(client, username, kind, key) {
  const g = gate(client); if (g) return g;
  const name = cleanFriendName(username);
  if (!name || !GHOST_KINDS.includes(kind) || !okKey(key)) return fail({ error: 'badName' });
  const r = await client.rpc(SOCIAL_RPCS.getGhost, { p_username: name, p_kind: kind, p_key: key });
  if (r.error) return fail(r);
  const row = scalar(r.data);
  if (!row || typeof row !== 'object') return { data: null };
  const v = validateGhost(row.data);
  if (!v.ok) return { data: null };
  return { data: { gross: Math.round(Number(row.gross)) || v.ghost.gross, ghost: v.ghost } };
}

// --- handicap ratings (fairway_ratings, own row) ---
export const RATING_QUEUE_KEY = 'fairway-next.ratingqueue';
// The row sent for a handicap: the index clamped to the server's range (-10 to 54) and
// rounded to 0.1; null when there is no index yet.
export function ratingPayload(userId, index, rounds, now = Date.now()) {
  const hc = Number.isFinite(index) ? Math.round(Math.min(54, Math.max(-10, index)) * 10) / 10 : null;
  return { user_id: String(userId), handicap: hc, rounds: Math.max(0, Math.floor(Number(rounds) || 0)), updated_at: new Date(now).toISOString() };
}
export async function upsertRating(client, { index, rounds }, now = Date.now()) {
  const g = gate(client); if (g) return g;
  const r = await client.upsert(SOCIAL_TABLES.ratings, [ratingPayload(client.user.id, index, rounds, now)], 'user_id');
  return r.error ? fail(r) : { data: true };
}
/**
 * The handicap sync: the newest rating waits in local storage and goes up when the player is
 * signed in and online (only the latest matters, so a new one replaces a queued one).
 */
export function createRatingSync({ client, storage, now = () => Date.now() }) {
  const read = () => { try { return JSON.parse(storage.getItem(RATING_QUEUE_KEY) || 'null'); } catch { return null; } };
  const write = (v) => { try { if (v) storage.setItem(RATING_QUEUE_KEY, JSON.stringify(v)); else storage.removeItem(RATING_QUEUE_KEY); } catch { /* storage blocked */ } };
  let flushing = null;
  const rs = {
    pending: () => !!read(),
    queue(index, rounds) { write({ index: Number.isFinite(index) ? index : null, rounds, at: now() }); return rs.flush(); },
    flush() {
      if (flushing) return flushing;
      flushing = (async () => {
        const q = read();
        if (!q) return { data: 'empty' };
        if (socialAccess(client) !== 'ok') return { error: socialAccess(client) };
        const r = await upsertRating(client, q, now());
        if (!r.error) write(null);
        return r;
      })().finally(() => { flushing = null; });
      return flushing;
    },
    clear: () => write(null),
  };
  return rs;
}

// --- delete my data: everything social of this player ---
export async function deleteSocial(client) {
  if (socialAccess(client) !== 'ok') return { data: 'skipped' };
  const me = encodeURIComponent(client.user.id);
  const f = await myFriends(client);
  if (!f.error) {
    for (const x of f.data.incoming) await friendRespond(client, x.name, false, false);
    for (const x of [...f.data.friends, ...f.data.outgoing]) await friendRemove(client, x.name);
  }
  for (const t of [SOCIAL_TABLES.ghosts, SOCIAL_TABLES.ratings]) {
    const d = await client.remove(t, `user_id=eq.${me}`);
    // A table the project does not have (404) holds nothing of this player's.
    if (d.error && d.status !== 404) return fail(d);
  }
  return { data: true };
}
export { ghostBytes };
