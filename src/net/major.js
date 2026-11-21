// The weekly major in the cloud (contract in OVERHAUL.md, Weekly major). The server owns the
// week (fairway_major_info: { week, seconds_left }, Monday 12:00 AM Eastern), the attempts (3)
// and the best round (fairway_major_submit). This side: read the week (and remember it, so a
// round can be played and queued offline while that week lasts), submit or queue a finished
// round, read the board with named columns only, fill a finished week's results once
// (fairway_major_finalize), and find the titles a player has earned.
import { SOCIAL_TABLES as T, SOCIAL_RPCS as R } from './tables.js';
import { socialAccess, socialError } from './social.js';
import {
  parseWeek, prevWeek, validMajorHoles, readMajorQueue, writeMajorQueue, queueMajorRound, splitQueue, shouldFinalize, orderEntries,
} from '../game/major.js';

export const MAJOR_INFO_KEY = 'fairway-next.majorweek';
export const ENTRY_COLS = 'week,display_name,gross,holes,attempts,created_at';
export const RESULT_COLS = 'week,place,display_name,gross,created_at';
export const MAJOR_TEXT = {
  expired: 'That week of the major ended before your round could be sent, so it was not counted.',
  queued: 'You are offline. Your round is saved here and will be sent when you are back online.',
  needWeek: 'The major needs a connection to find this week\'s course. Please try again online.',
  note: 'Scores are reported by the game and are not cheat-proof.',
};
const fail = (r) => ({ error: (r && r.error) || 'unknown', ...socialError(r) });
const scalar = (d) => (Array.isArray(d) ? d[0] : d);

/**
 * This week from the server, remembered with the time it was read. Offline, the remembered
 * week is used while it lasts (seconds_left counted down on this device's clock only for that
 * purpose). Returns { data: { week, secondsLeft, cached } } or an error.
 */
export async function majorWeek(client, storage, now = Date.now()) {
  if (client && client.configured) {
    const r = await client.rpc(R.majorInfo, {});
    if (!r.error) {
      const v = scalar(r.data);
      const week = v && typeof v === 'object' ? v.week : null;
      const secs = v && typeof v === 'object' ? Math.max(0, Math.floor(Number(v.seconds_left) || 0)) : 0;
      if (parseWeek(week)) {
        try { storage.setItem(MAJOR_INFO_KEY, JSON.stringify({ week, secondsLeft: secs, at: now })); } catch { /* storage blocked */ }
        return { data: { week, secondsLeft: secs, cached: false } };
      }
    } else if (r.error !== 'offline') return fail(r);
  }
  try {
    const c = JSON.parse(storage.getItem(MAJOR_INFO_KEY) || 'null');
    if (c && parseWeek(c.week)) {
      const left = c.secondsLeft - Math.floor((now - c.at) / 1000);
      if (left > 0) return { data: { week: c.week, secondsLeft: left, cached: true } };
    }
  } catch { /* nothing remembered */ }
  return { error: 'offline', code: 'needWeek', text: MAJOR_TEXT.needWeek };
}

/** Submit a finished round: { data: { week, gross, attempts } }, or queued when offline. */
export async function submitMajor(client, storage, week, holes, now = Date.now()) {
  if (!validMajorHoles(holes)) return fail({ error: 'unknown', detail: { message: 'bad round' } });
  if (socialAccess(client) !== 'ok') return fail({ error: socialAccess(client) });
  const r = await client.rpc(R.majorSubmit, { p_holes: holes });
  if (r.error === 'offline') { queueMajorRound(storage, week, holes, now); return { queued: true, text: MAJOR_TEXT.queued }; }
  if (r.error) return fail(r);
  const v = scalar(r.data) || {};
  return { data: { week: v.week || week, gross: Number(v.gross), attempts: Number(v.attempts) } };
}
/**
 * Send queued rounds once online: this week's go up; a round from a week that has ended is
 * dropped and reported (expired). Returns { sent: [results], expired: n, error? }.
 */
export async function flushMajorQueue(client, storage, now = Date.now()) {
  const q = readMajorQueue(storage);
  if (!q.length) return { sent: [], expired: 0 };
  if (socialAccess(client) !== 'ok') return { sent: [], expired: 0, error: socialAccess(client) };
  const wk = await majorWeek(client, storage, now);
  if (wk.error || wk.data.cached) return { sent: [], expired: 0, error: 'offline' };
  const { send, expired } = splitQueue(q, wk.data.week);
  const sent = [], left = [];
  for (const x of send) {
    const r = await client.rpc(R.majorSubmit, { p_holes: x.holes });
    if (r.error === 'offline') { left.push(x); continue; }
    sent.push(r.error ? fail(r) : { data: scalar(r.data) });
  }
  writeMajorQueue(storage, left);
  return { sent, expired: expired.length };
}

// --- the board ---
const entryRow = (r) => (r && typeof r.display_name === 'string' && Number.isInteger(Number(r.gross)) ? { week: r.week, display_name: r.display_name.slice(0, 20), gross: Number(r.gross), holes: Array.isArray(r.holes) ? r.holes.slice(0, 18) : null, attempts: Number(r.attempts) || 0, created_at: r.created_at } : null);
export async function majorEntries(client, week, { limit = 50 } = {}) {
  if (!client || !client.configured) return fail({ error: 'off' });
  if (!parseWeek(week)) return fail({ error: 'unknown' });
  const r = await client.select(T.majorEntries, `select=${ENTRY_COLS}&week=eq.${encodeURIComponent(week)}&order=gross.asc,created_at.asc&limit=${limit}`);
  if (r.error) return fail(r);
  return { data: orderEntries((Array.isArray(r.data) ? r.data : []).map(entryRow).filter(Boolean)) };
}
export async function majorResults(client, week) {
  if (!client || !client.configured) return fail({ error: 'off' });
  const q = week ? `&week=eq.${encodeURIComponent(week)}` : '';
  const r = await client.select(T.majorResults, `select=${RESULT_COLS}${q}&order=week.desc,place.asc&limit=${week ? 10 : 200}`);
  if (r.error) return fail(r);
  return { data: (Array.isArray(r.data) ? r.data : []).filter((x) => x && Number.isInteger(Number(x.place)) && typeof x.display_name === 'string').map((x) => ({ week: x.week, place: Number(x.place), display_name: x.display_name.slice(0, 20), gross: Number(x.gross), created_at: x.created_at })) };
}
// The weeks a player had an entry in (for the Played title), up to the last ones the board shows.
export async function weeksPlayed(client, name) {
  if (!client || !client.configured || !name) return { data: [] };
  const r = await client.select(T.majorEntries, `select=week,display_name&display_name=eq.${encodeURIComponent(name)}&order=week.desc&limit=200`);
  if (r.error) return fail(r);
  return { data: (Array.isArray(r.data) ? r.data : []).map((x) => x.week).filter((w) => parseWeek(w)) };
}

/**
 * When the app opens: if last week has entries but no results, ask the server to fill them.
 * Returns { data: 'finalized' | 'not needed' } or an error.
 */
export async function finalizeLastWeek(client, week) {
  if (socialAccess(client) !== 'ok' || !parseWeek(week)) return { data: 'not needed' };
  const last = prevWeek(week);
  const [e, r] = await Promise.all([
    client.select(T.majorEntries, `select=week&week=eq.${encodeURIComponent(last)}&limit=1`),
    client.select(T.majorResults, `select=week&week=eq.${encodeURIComponent(last)}&limit=1`),
  ]);
  if (e.error || r.error) return fail(e.error ? e : r);
  if (!shouldFinalize({ entries: (e.data || []).length, results: (r.data || []).length })) return { data: 'not needed' };
  const f = await client.rpc(R.majorFinalize, { p_week: last });
  return f.error ? fail(f) : { data: 'finalized' };
}
