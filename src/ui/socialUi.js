// Friends: the Friends screen (add by username, the inbox of requests, the friend list with
// handicaps and rounds, remove with a confirmation, an invite link), the #friend=<username>
// prompt, friend challenges (race a friend's saved round as a ghost: their ball flights as
// violet trails, their strokes in the lower third, then gross and net compared), and saving
// your own best rounds as ghosts. No chat and no free text: a username is the only thing typed.
// Offline, friend actions say so and nothing is queued; your ghosts wait and go up later.
import { h } from './dom.js';
import { fmtToPar } from './format.js';
import { COURSES, COURSE_IDS, courseById } from '../course/courses.js';
import {
  socialAccess, socialError, friendRequest, friendRespond, friendRemove, myFriends, saveGhost, getGhost,
  inviteUrl, readFriendFromHash, cleanFriendName, SOCIAL_TEXT,
} from '../net/social.js';
import { buildGhost, createGhostRecorder, ghostHole, ghostThrough, raceResult } from '../game/ghost.js';
import { formatIndex } from '../game/handicap.js';

export const GHOST_QUEUE_KEY = 'fairway-next.ghostqueue';
const REQUEST_TEXT = {
  requested: (n) => `Request sent to ${n}.`,
  'already requested': (n) => `You already asked ${n}. Waiting for an answer.`,
  'already friends': (n) => `You and ${n} are already friends.`,
  accepted: (n) => `${n} had asked you too: you are now friends.`,
};

export function installSocial(app, ui) {
  const { screens } = ui;
  const { game } = app;
  const client = () => (app.cloud ? app.cloud.client : null);
  const storage = (() => { try { if (typeof localStorage !== 'undefined') return localStorage; } catch { /* blocked */ } const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; })();
  const sheet = (cls, ...kids) => h('div', { class: `sheet glass ${cls || ''}` }, ...kids);
  const btn = (label, onclick, cls = 'btn', extra = {}) => h('button', { class: cls, type: 'button', onclick, ...extra }, label);
  const statusLine = (text = '') => h('p', { class: 'muted small', role: 'status', 'aria-live': 'polite', text });
  const me = () => { const s = app.save(); return (s.account && s.account.displayName) || (client() && client().user && client().user.username) || s.player.name || 'You'; };
  let cache = null; // the last friend list: { friends, incoming, outgoing }
  // A typed username as the player spells it, when the last friend list has them.
  const knownName = (typed) => { const all = cache ? [...cache.friends, ...cache.incoming, ...cache.outgoing] : []; const m = all.find((x) => x.name.toLowerCase() === String(typed).toLowerCase()); return m ? m.name : typed; };
  let race = null; // { kind, key, friend, ghost, net, friendHandicap, courseId, seed }
  let lastRace = null; // the result shown at the end of a race

  // ---------- access ----------
  function accessBlock() {
    const a = socialAccess(client());
    if (a === 'ok') return null;
    const text = a === 'off' ? SOCIAL_TEXT.off : a === 'guest' ? SOCIAL_TEXT.guest : SOCIAL_TEXT.unverified;
    return h('div', {}, h('p', { class: 'muted', text }),
      a !== 'off' && screens.registry.account ? h('div', { class: 'stack' }, btn('Sign in or make an account', () => screens.registry.account(), 'btn primary')) : null);
  }

  // ---------- the Friends screen ----------
  function friendsScreen(note = '') {
    screens.show('friends', () => {
      const blocked = accessBlock();
      if (blocked) return sheet('wide friends', h('h2', { class: 'h', text: 'Friends' }), blocked, h('div', { class: 'stack', style: { marginTop: '12px' } }, btn('Back', () => screens.back())));
      const status = statusLine(note);
      const nameIn = h('input', { id: 'f-name', type: 'text', maxlength: 16, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', inputmode: 'text', placeholder: 'Username', 'aria-label': 'Friend username' });
      const add = async () => {
        const name = cleanFriendName(nameIn.value);
        if (!name) { status.textContent = SOCIAL_TEXT.badName; return; }
        status.textContent = 'Sending...';
        const r = await friendRequest(client(), name);
        if (r.error) { status.textContent = r.text; return; }
        friendsScreen(REQUEST_TEXT[r.data](knownName(name)));
      };
      nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
      const body = h('div', { class: 'stack' }, h('p', { class: 'muted', text: 'Loading...' }));
      load(body, status);
      return sheet('wide friends',
        h('h2', { class: 'h', text: 'Friends' }),
        h('div', { class: 'field addfield' }, h('label', { for: 'f-name', text: 'Add a friend by username' }), h('div', { class: 'row addrow' }, nameIn, btn('Add', add, 'btn small primary'))),
        h('div', { class: 'grid2' }, btn('Copy my invite link', async (e) => {
          const url = inviteUrl(location.origin + location.pathname, (client().user && client().user.username) || me());
          try { await navigator.clipboard.writeText(url); e.target.textContent = 'Invite link copied'; } catch { status.textContent = url; }
        }, 'btn small'), btn('Refresh', () => friendsScreen(), 'btn small')),
        status, body,
        h('div', { class: 'stack', style: { marginTop: '12px' } }, btn('Back', () => screens.back())));
    });
  }
  async function load(body, status) {
    const r = await myFriends(client());
    body.textContent = '';
    if (r.error) { body.appendChild(h('p', { class: 'muted', text: r.text })); return; }
    cache = r.data;
    const { friends, incoming, outgoing } = r.data;
    const act = (fn, done) => async (e) => {
      e.target.disabled = true;
      const x = await fn();
      if (x.error) { status.textContent = x.text; e.target.disabled = false; return; }
      friendsScreen(done);
    };
    body.append(
      h('h3', { class: 'h', text: incoming.length ? `Requests (${incoming.length})` : 'Requests' }),
      incoming.length ? h('div', { class: 'list' }, ...incoming.map((f) => h('div', { class: 'card fcard' },
        h('b', { text: f.name }), h('span', { class: 'muted small', text: 'Wants to be friends' }),
        h('div', { class: 'row wrap' },
          btn('Accept', act(() => friendRespond(client(), f.name, true), `You and ${f.name} are now friends.`), 'btn small primary'),
          btn('Decline', act(() => friendRespond(client(), f.name, false), `Declined ${f.name}.`), 'btn small'),
          btn('Decline and block', act(() => friendRespond(client(), f.name, false, true), `Declined and blocked ${f.name}.`), 'btn small'))))) : h('p', { class: 'muted small', text: 'No requests right now.' }),
      outgoing.length ? h('div', { class: 'list' }, ...outgoing.map((f) => h('div', { class: 'item' }, h('span', { text: f.name }), h('span', { class: 'muted small', text: 'Waiting for an answer' })))) : null,
      h('h3', { class: 'h', text: friends.length ? `Your friends (${friends.length})` : 'Your friends' }),
      friends.length ? h('div', { class: 'cards fcards' }, ...friends.map((f) => h('div', { class: 'card fcard', 'data-qa': 'friend' },
        h('b', { text: f.name }),
        h('span', { text: f.handicap === null ? 'No handicap yet' : `Handicap ${formatIndex(f.handicap)}` }),
        h('span', { class: 'muted small', text: `${f.rounds} round${f.rounds === 1 ? '' : 's'} played` }),
        h('div', { class: 'row wrap' }, btn('Challenge', () => challengeScreen(f), 'btn small primary'), btn('Remove', () => confirmRemove(f), 'btn small'))))) : h('p', { class: 'muted small', text: 'Add a friend by username, or send your invite link.' }),
    );
  }
  function confirmRemove(f) {
    screens.show('friend-remove', () => sheet('', h('h2', { class: 'h', text: `Remove ${f.name}?` }),
      h('p', { class: 'muted', text: `${f.name} will no longer be your friend. You can send a new request later.` }),
      (() => { const st = statusLine(); return h('div', {}, st, h('div', { class: 'grid2' }, btn('Keep', () => screens.back()), btn('Remove', async (e) => {
        e.target.disabled = true;
        const r = await friendRemove(client(), f.name);
        if (r.error) { st.textContent = r.text; e.target.disabled = false; return; }
        screens.back(); friendsScreen(`Removed ${f.name}.`);
      }, 'btn primary'))); })()));
  }

  // ---------- #friend=<username> ----------
  let pendingInvite = null;
  app.openFriendFromHash = () => {
    const name = readFriendFromHash(location.hash);
    if (!name) return false;
    try { history.replaceState(null, '', location.pathname + location.search); } catch { /* fine */ }
    pendingInvite = name;
    invitePrompt();
    return true;
  };
  function invitePrompt() {
    const name = pendingInvite;
    if (!name || game.state.round) return;
    const a = socialAccess(client());
    screens.show('friend-invite', () => {
      if (a !== 'ok') return sheet('', h('h2', { class: 'h', text: `Add ${name} as a friend` }), accessBlock(), h('div', { class: 'stack', style: { marginTop: '10px' } }, btn('Not now', () => { pendingInvite = null; screens.menu(); })));
      const st = statusLine();
      return sheet('', h('h2', { class: 'h', text: `Add ${name} as a friend?` }),
        h('p', { class: 'muted', text: 'Friends can see your username, your handicap, the rounds you have played and your saved round ghosts.' }), st,
        h('div', { class: 'grid2' }, btn('Not now', () => { pendingInvite = null; screens.menu(); }), btn('Add friend', async (e) => {
          e.target.disabled = true;
          const r = await friendRequest(client(), name);
          if (r.error) { st.textContent = r.text; e.target.disabled = false; return; }
          pendingInvite = null;
          friendsScreen(REQUEST_TEXT[r.data](name));
        }, 'btn primary')));
    });
  }
  // A link opened before signing in: ask again once a game account is signed in.
  if (client()) client().onAuth((s) => { if (s && pendingInvite && socialAccess(client()) === 'ok') setTimeout(invitePrompt, 300); });

  // ---------- friend challenges ----------
  function challengeScreen(f, chosen = { courseId: COURSES[0].id, net: false }) {
    screens.show('friend-challenge', () => {
      const st = statusLine();
      const cards = h('div', { class: 'cards' });
      const major = app.majorWeek ? app.majorWeek() : null;
      const opts = COURSES.map((c) => ({ id: c.id, label: c.name, sub: 'Their best 18 holes here' }));
      if (major && major.week && major.course) opts.push({ id: `major:${major.week}`, label: 'This week\'s major', sub: courseById(major.course).name });
      for (const o of opts) cards.appendChild(h('button', { class: 'card', type: 'button', 'aria-pressed': chosen.courseId === o.id ? 'true' : 'false', onclick: () => challengeScreen(f, { ...chosen, courseId: o.id }) }, h('b', { text: o.label }), h('span', { text: o.sub })));
      const myIndex = app.handicapIndex ? app.handicapIndex() : null;
      const canNet = Number.isFinite(myIndex) && f.handicap !== null;
      const seg = h('div', { class: 'seg glass', role: 'group', 'aria-label': 'Scoring' },
        h('button', { type: 'button', 'aria-pressed': chosen.net ? 'false' : 'true', onclick: () => challengeScreen(f, { ...chosen, net: false }) }, 'Gross'),
        h('button', { type: 'button', 'aria-pressed': chosen.net ? 'true' : 'false', disabled: !canNet, onclick: () => challengeScreen(f, { ...chosen, net: true }) }, 'Net'));
      return sheet('wide', h('h2', { class: 'h', text: `Challenge ${f.name}` }),
        h('p', { class: 'muted', text: `Race ${f.name}'s saved round. Their shots show as violet trails and their score on each hole in the lower third. You play the same wind and time of day they had.` }),
        h('h3', { class: 'h', text: 'Course' }), cards,
        h('h3', { class: 'h', text: 'Scoring' }), seg,
        h('p', { class: 'muted small', text: canNet ? 'Net takes each player\'s course handicap off their score.' : 'Net needs a handicap for both of you (3 rounds of 9 or 18 holes).' }),
        st,
        h('div', { class: 'grid2', style: { marginTop: '12px' } }, btn('Back', () => screens.back()), btn('Find their round', async (e) => {
          e.target.disabled = true; st.textContent = 'Looking for their round...';
          const isMajor = chosen.courseId.startsWith('major:');
          const kind = isMajor ? 'major' : 'round', key = isMajor ? chosen.courseId.slice(6) : chosen.courseId;
          const r = await getGhost(client(), f.name, kind, key);
          if (r.error) { st.textContent = r.text; e.target.disabled = false; return; }
          if (!r.data) { st.textContent = isMajor ? `${f.name} has not saved a round in this week's major yet.` : `${f.name} has no saved 18-hole round on ${courseById(key).name} yet.`; e.target.disabled = false; return; }
          startRace({ kind, key, friend: f.name, ghost: r.data.ghost, net: chosen.net && canNet, friendHandicap: f.handicap });
        }, 'btn primary')));
    });
  }
  async function startRace(rc) {
    // A major race is a major attempt: the major screen starts it with the ghost.
    if (rc.kind === 'major' && app.startMajor) { race = { ...rc, courseId: rc.ghost.course, seed: rc.ghost.seed }; return app.startMajor({ race: true }); }
    race = { ...rc, courseId: rc.ghost.course, seed: rc.ghost.seed };
    screens.hide();
    const s = app.save();
    const meP = { id: 'p1', name: s.player.name || 'You', kind: 'human', handed: app.settings.handedness, ball: s.player.ball || '#ffffff' };
    const g = rc.ghost;
    await game.startRound({ courseId: g.course, mode: 'stroke', holeCount: 18, startHole: 1, tod: g.tod, seed: g.seed, pinSet: g.pins, windBand: g.wind, firm: g.firm, players: [meP], profile: app.golferProfile ? app.golferProfile() : undefined, golfer: !!app.golferProfile });
  }
  app.raceGhost = () => race;
  app.setRace = (r) => { race = r; };
  const racing = () => race && game.state.round && game.state.round.courseId === race.courseId && game.state.round.seed === race.seed;

  // ---------- ghosts in play ----------
  const recorder = createGhostRecorder();
  let shownFor = -1;
  game.on((type, d) => {
    if (type === 'roundStart') {
      recorder.reset(); shownFor = -1;
      if (race && !(d.courseId === race.courseId && d.seed === race.seed)) race = null;
      if (app.world && app.world.ghostTrails) app.world.ghostTrails.clear();
    }
    if (type === 'shotEnd' && d && d.player === 0 && game.state.round && game.state.round.players[0].kind === 'human') recorder.shot(d);
    if (type === 'mulligan') recorder.mulligan();
    if (type === 'holeEnd' && d) recorder.holeDone(d.holeIdx, d.strokes[0]);
    if (type === 'hole' && racing()) {
      const gh = ghostHole(race.ghost, d.index);
      app.world.ghostTrails.show(gh ? gh.shots : [], (x, z) => app.world.terrain.heightAt(x, z));
    }
    // The ghost's score on this hole, in the lower third once the player is over the ball.
    if (type === 'turn' && racing() && d && d.human && shownFor !== game.state.round.hole) {
      shownFor = game.state.round.hole;
      const r = game.state.round, idx = r.holes[r.hole], gh = ghostHole(race.ghost, idx);
      const pars = courseById(r.courseId).pars, before = ghostThrough(race.ghost, r.holes.slice(0, r.hole), pars);
      setTimeout(() => { if (racing() && ui.hud.lowerThird) ui.hud.lowerThird(`${race.friend} (ghost)`, gh ? `${gh.strokes} here, par ${pars[idx]}` : 'No score here', before.played ? `Through ${before.played}: ${fmtToPar(before.toPar)}` : 'First hole', 4200); }, 3800);
    }
    if (type === 'quit') { race = null; if (app.world && app.world.ghostTrails) app.world.ghostTrails.clear(); }
  });
  // On the hole summary: the ghost's score here and the race so far.
  const prevSummary = app.holeSummaryExtra;
  app.holeSummaryExtra = (s) => {
    const base = prevSummary ? prevSummary(s) : null;
    if (!racing()) return base;
    const r = game.state.round, pars = courseById(r.courseId).pars;
    const gh = ghostHole(race.ghost, s.holeIdx);
    const mine = r.scores[0].slice(0, s.slot + 1).reduce((a, b) => a + (b || 0), 0);
    const theirs = ghostThrough(race.ghost, r.holes.slice(0, s.slot + 1), pars).strokes;
    const diff = theirs - mine;
    return h('div', {}, base, h('p', { class: 'muted center', 'data-qa': 'ghost-hole', text: `${race.friend} (ghost): ${gh ? gh.strokes : '-'} here. ${diff === 0 ? 'All square' : diff > 0 ? `You lead by ${diff}` : `${race.friend} leads by ${-diff}`}.` }));
  };

  // ---------- saving your own ghosts ----------
  const readQueue = () => { try { const q = JSON.parse(storage.getItem(GHOST_QUEUE_KEY) || '{}'); return q && typeof q === 'object' && !Array.isArray(q) ? q : {}; } catch { return {}; } };
  const writeQueue = (q) => { try { if (Object.keys(q).length) storage.setItem(GHOST_QUEUE_KEY, JSON.stringify(q)); else storage.removeItem(GHOST_QUEUE_KEY); } catch { /* storage full: the ghost is skipped */ } };
  async function flushGhosts() {
    if (socialAccess(client()) !== 'ok') return;
    const q = readQueue();
    for (const [k, g] of Object.entries(q)) {
      if (g.user && g.user !== client().user.id) { delete q[k]; continue; }
      const r = await saveGhost(client(), g);
      if (!r.error || r.code !== 'offline') delete q[k];
      if (r.error && r.code === 'offline') break;
    }
    writeQueue(q);
  }
  app.flushGhosts = flushGhosts;
  window.addEventListener('online', () => { flushGhosts(); });
  setTimeout(() => { flushGhosts(); }, 4000);
  // The ghost of a finished round: an 18-hole round from the 1st on a built-in course, one
  // human, every hole recorded on this device with the card's score.
  function ghostOfRound(r) {
    if (!r || !COURSE_IDS.includes(r.courseId) || r.holes.length !== 18 || r.holes.some((x, i) => x !== i)) return null;
    if (r.mode === 'ctp' || r.mode === 'range' || r.players[0].kind !== 'human' || r.players.filter((p) => p.kind === 'human').length !== 1) return null;
    const holes = recorder.holes().sort((a, b) => a.h - b.h);
    if (holes.length !== 18 || holes.some((x) => r.scores[0][x.h] !== x.s)) return null;
    return buildGhost({ course: r.courseId, seed: r.seed, tod: r.tod, wind: r.windBand, pins: r.pinSet, firm: r.firm, holes }).data;
  }
  app.ghostOfRound = ghostOfRound;
  // Queue a ghost (kept if better than one already waiting) and try to send it.
  app.queueGhost = (kind, key, data) => {
    if (!data || socialAccess(client()) !== 'ok') return;
    const q = readQueue(), k = `${kind}:${key}`;
    if (!q[k] || data.gross < q[k].gross) q[k] = { kind, key, gross: data.gross, data, user: client().user.id };
    writeQueue(q);
    flushGhosts();
  };

  // ---------- round end ----------
  const prevEnd = screens.onRoundEnd;
  screens.onRoundEnd = (r, stand) => {
    if (prevEnd) prevEnd(r, stand);
    const data = ghostOfRound(r);
    const majorKey = app.majorKeyOf ? app.majorKeyOf(r) : null;
    if (data) app.queueGhost(majorKey ? 'major' : 'round', majorKey || r.courseId, data);
    lastRace = null;
    if (race && r.courseId === race.courseId && r.seed === race.seed) {
      const mine = r.scores[0].reduce((a, b) => a + (b || 0), 0);
      // The index from before this round (the handicap hook keeps it before adding the round).
      const myIndex = app.lastRoundIndex !== undefined ? app.lastRoundIndex : app.handicapIndex ? app.handicapIndex() : null;
      lastRace = { friend: race.friend, ...raceResult({ courseId: r.courseId, holeIdxs: r.holes, myGross: mine, theirGross: race.ghost.gross, myIndex, theirIndex: race.friendHandicap, net: race.net }) };
      race = null;
    }
    if (app.world && app.world.ghostTrails) app.world.ghostTrails.clear();
  };
  // A course handicap below zero is a plus handicap, written +2.
  const chText = (ch) => (ch < 0 ? `+${-ch}` : String(ch));
  const prevExtra = screens.roundEndExtra;
  screens.roundEndExtra = () => {
    const base = prevExtra ? prevExtra() : null;
    if (!lastRace) return base;
    const x = lastRace, who = (w) => (w === 'me' ? 'You win' : w === 'them' ? `${x.friend} wins` : 'A tie');
    const row = (label, a, b) => h('div', { class: 'item' }, h('span', { text: label }), h('span', { text: `${a}  vs  ${b}` }));
    return h('div', {},
      h('h3', { class: 'h center', 'data-qa': 'race-result', text: `${who(x.winner)} (${x.decidedBy})` }),
      h('div', { class: 'list' },
        h('div', { class: 'item' }, h('span', { class: 'muted', text: '' }), h('span', { class: 'muted', text: `You  vs  ${x.friend}` })),
        row('Gross', x.gross.me, x.gross.them),
        x.netScores ? row(`Net (course handicaps ${chText(x.netScores.myCh)} and ${chText(x.netScores.theirCh)})`, x.netScores.me, x.netScores.them) : h('div', { class: 'item' }, h('span', { text: 'Net' }), h('span', { class: 'muted small', text: 'Needs a handicap for both of you' }))),
      base);
  };

  screens.register('friends', () => friendsScreen());
  return { friendsScreen };
}
