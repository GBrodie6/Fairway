// The "?cloud=demo" stand-in, filled for QA screens: a few players with profiles, ratings,
// friend links (friends, a request to you, a request from you) and ghosts, and this tab
// signed in as a verified player. Only reachable through window.__fw.demoSocial in demo mode;
// it writes straight into the in-memory tables, as a test would.
import { TABLES, SOCIAL_TABLES } from '../net/tables.js';
import { buildGhost } from '../game/ghost.js';
import { courseById } from '../course/courses.js';
import { getHole, pointAt } from '../course/layout.js';
import { buildTerrain } from '../course/terrain.js';

let seq = 900;
export function addPlayer(fake, name, { verified = true } = {}) {
  const email = `${name.toLowerCase()}@fairway.invalid`;
  if (fake.users.has(email)) return fake.users.get(email);
  const user = { id: `u${seq++}`, email, password: 'Demo-pass-123', meta: { app: 'fairway', username: name.toLowerCase() }, app: verified ? { fairway: true } : {} };
  fake.users.set(email, user);
  fake.tables[TABLES.profiles].push({ id: user.id, display_name: name, created_at: new Date().toISOString() });
  return user;
}
// A plain demo ghost: the given score on each hole, its shots following the hole's center line
// from the tee to the green in equal parts (arcs in the air, the last one rolled).
export function plainGhost(courseId, scores, { seed = 4242, tod = 'morning', wind = null, pins = 0, firm = null } = {}) {
  const course = courseById(courseId);
  const holes = scores.map((s, h) => {
    const hole = getHole(course, h), L = hole.length, t = buildTerrain(course, hole);
    return { h, s, shots: Array.from({ length: s }, (_, k) => {
      const a = pointAt(hole.line, (L * k) / s, {}), b = pointAt(hole.line, (L * (k + 1)) / s, {});
      const a0 = { x: a.x, z: a.z }, b0 = { x: b.x, z: b.z };
      const pts = new Float32Array(10 * 4), putt = k === s - 1;
      for (let i = 0; i < 10; i++) { const f = i / 9, x = a0.x + (b0.x - a0.x) * f, z = a0.z + (b0.z - a0.z) * f; pts.set([f * 3, x, t.heightAt(x, z) + 0.02 + (putt ? 0 : 25 * 4 * f * (1 - f)), z], i * 4); }
      return { club: putt ? 'PT' : k === 0 ? 'DR' : 'I7', from: a0, end: b0, points: pts };
    }) };
  });
  return buildGhost({ course: courseId, seed, tod, wind, pins, firm, holes }).data;
}

export async function seedDemoSocial(app, { me = 'Casey_9', friends = ['Ana_1', 'BenG'], incoming = ['Mo_park'], outgoing = ['Jules'], ghostCourse = 'parkland' } = {}) {
  const { fake, social } = app.demoCloud;
  const client = app.cloud.client;
  const you = addPlayer(fake, me);
  const others = [...friends, ...incoming, ...outgoing].map((n) => addPlayer(fake, n));
  const byName = (n) => others.find((u) => u.meta.username === n.toLowerCase());
  const now = new Date().toISOString();
  for (const n of friends) social.links.push({ a: you.id, b: byName(n).id, status: 'friends', by: you.id, since: now });
  for (const n of incoming) social.links.push({ a: byName(n).id, b: you.id, status: 'pending', by: byName(n).id, since: now });
  for (const n of outgoing) social.links.push({ a: you.id, b: byName(n).id, status: 'pending', by: you.id, since: now });
  friends.forEach((n, i) => fake.tables[SOCIAL_TABLES.ratings].push({ user_id: byName(n).id, handicap: [8.4, -1.2, 17.9][i % 3], rounds: [14, 31, 6][i % 3], updated_at: now }));
  const pars = courseById(ghostCourse).pars;
  friends.forEach((n, i) => {
    const data = plainGhost(ghostCourse, pars.map((p, h) => p + ((h + i) % 5 === 0 ? 1 : 0)));
    fake.tables[SOCIAL_TABLES.ghosts].push({ user_id: byName(n).id, kind: 'round', key: ghostCourse, gross: data.gross, data, created_at: now });
  });
  // This tab: signed in as the verified player, with the save linked to the account.
  const r = await client.signIn(you.email, you.password);
  if (r.error) return { error: r.error };
  if (app.cloud.sync && app.cloud.sync.afterSignIn) await app.cloud.sync.afterSignIn({ displayName: me });
  return { data: { me, friends, incoming, outgoing, ghostCourse } };
}
