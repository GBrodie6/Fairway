// The weekly major in the "?cloud=demo" stand-in, filled for QA screens after demoSocial: this
// week's entries from other demo players (a friend among them, with a saved major ghost to
// race), and last week's finished results with you in 2nd (a Top 3 title), plus a round two
// weeks ago (Played), so the board's three tabs, the titles and the rewards have something to
// show. You have no round this week, so all 3 attempts are left. Only reachable through
// window.__fw.demoMajor in demo mode; it writes straight into the in-memory tables.
import { SOCIAL_TABLES as T } from '../net/tables.js';
import { majorConditions, prevWeek } from '../game/major.js';
import { courseById } from '../course/courses.js';
import { addPlayer, plainGhost } from './demoSocial.js';

// Eighteen hole scores adding to the gross on the course's pars (spread from the 1st).
function card(pars, gross) {
  const out = pars.slice();
  let d = gross - pars.reduce((a, b) => a + b, 0);
  for (let i = 0; d !== 0; i = (i + 1) % 18) { const step = d > 0 ? 1 : -1; if (out[i] + step >= 1 && out[i] + step <= 12) { out[i] += step; d -= step; } }
  return out;
}

export async function seedDemoMajor(app, { me = 'Casey_9', friendGhost = 'Ana_1' } = {}) {
  const { fake, major } = app.demoCloud;
  const week = major.week(), last = prevWeek(week), before = prevWeek(last);
  const c = majorConditions(week), pars = courseById(c.course).pars;
  const user = (n) => addPlayer(fake, n);
  const at = (ms) => new Date(Date.now() - ms).toISOString();
  const entries = fake.tables[T.majorEntries], results = fake.tables[T.majorResults];
  // This week: friends and others, no round of yours yet.
  [['Ana_1', 74], ['BenG', 71], ['Tess_w', 69], ['Kai_8', 73], ['Lou_g', 77], ['Mo_park', 75], ['Pat_k', 71]].forEach(([n, g], i) => {
    entries.push({ week, user_id: user(n).id, display_name: n, gross: g, holes: card(pars, g), attempts: 1 + (i % 3), created_at: at(3600000 * (10 - i)) });
  });
  // Last week, finished: you were 2nd.
  const lastPars = courseById(majorConditions(last).course).pars;
  [['Tess_w', 68], [me, 70], ['Ana_1', 71], ['Kai_8', 72], ['BenG', 74], ['Lou_g', 79]].forEach(([n, g], i) => {
    const created = at(86400000 * 7 + 3600000 * i);
    entries.push({ week: last, user_id: user(n).id, display_name: n, gross: g, holes: card(lastPars, g), attempts: 2, created_at: created });
    results.push({ week: last, place: i + 1, display_name: n, gross: g, created_at: at(86400000 * 6) });
  });
  // Two weeks ago: you played and finished 11th of 11 (Played).
  const beforePars = courseById(majorConditions(before).course).pars;
  entries.push({ week: before, user_id: user(me).id, display_name: me, gross: 88, holes: card(beforePars, 88), attempts: 1, created_at: at(86400000 * 14) });
  ['Tess_w', 'Ana_1', 'BenG', 'Kai_8', 'Lou_g', 'Pat_k', 'Mo_park', 'Jules', 'Riv3r', 'Dee_3'].forEach((n, i) => {
    results.push({ week: before, place: i + 1, display_name: n, gross: 70 + i, created_at: at(86400000 * 13) });
  });
  // A friend's round this week as a major ghost, on the week's conditions.
  const g = entries.find((e) => e.week === week && e.display_name === friendGhost);
  const data = plainGhost(c.course, g.holes, { seed: c.seed, tod: c.tod, wind: c.wind, pins: c.pins, firm: c.firm });
  fake.tables[T.ghosts].push({ user_id: user(friendGhost).id, kind: 'major', key: week, gross: data.gross, data, created_at: at(3600000) });
  return { data: { week, last, before, course: c.course, friendGhost } };
}
