// Screens: main menu, round setup, pause, hole summary, round end, and the first-run tutorial.
// Career, daily challenge, stats, and settings screens are added by their own modules and
// registered here through ui.screens.register(name, fn).
import { proChooser } from './prosUi.js';
import { proById, proPlayer, proProfile } from '../game/pros.js';
import { h } from './dom.js';
import { createMenuMotion } from './menuMotion.js';
import { COURSES, courseById } from '../course/courses.js';
import { TOD_ORDER, TOD } from '../render/timeOfDay.js';
import { scoreName } from '../game/scoring.js';
import { standings, parOf } from '../game/round.js';
import { fmtToPar, fmtShort } from './format.js';
import { hashString } from '../core/rng.js';
import { adaptiveRivalSkill, rivalLabel } from '../game/weekly.js';

const MODE_INFO = [
  { id: 'stroke', name: 'Stroke play', text: 'Every shot counts. Lowest total wins.' },
  { id: 'match', name: 'Match play', text: 'Win holes against a rival, one at a time.' },
  { id: 'skins', name: 'Skins', text: 'Each hole is worth a skin. Ties carry over.' },
  { id: 'ctp', name: 'Closest to the pin', text: 'One shot per hole. Nearest the flag wins.' },
];
const TOD_NAMES = { dawn: 'Dawn', morning: 'Morning', midday: 'Midday', golden: 'Golden hour', dusk: 'Dusk', night: 'Night' };

export function createScreens(root, { app, game, settings, ui, save }) {
  const layer = h('div', { class: 'screen off', 'aria-hidden': 'true' });
  root.appendChild(layer);
  const stack = [];
  const screens = { layer, registry: {} };

  const motion = createMenuMotion(layer);
  function show(name, build, { modal = true, back = false } = {}) {
    layer.textContent = '';
    layer.appendChild(build());
    motion.enter(name, back);
    layer.classList.remove('off');
    layer.setAttribute('aria-hidden', 'false');
    ui.modal = modal ? name : null;
    if (!stack.length || stack[stack.length - 1].name !== name) stack.push({ name, build, modal });
    // With a controller in use the main action takes the focus (A presses it), on any screen.
    const pad = document.documentElement.classList.contains('padnav');
    const first = (pad && layer.querySelector('.btn.primary:not([disabled])')) || layer.querySelector('button, select, input');
    if (first && (pad || !matchMedia('(pointer: coarse)').matches)) first.focus({ preventScroll: true });
  }
  function hide() {
    layer.classList.add('off');
    layer.setAttribute('aria-hidden', 'true');
    layer.textContent = '';
    ui.modal = null;
    stack.length = 0;
    motion.leave();
  }
  screens.hide = hide;
  screens.show = show;
  screens.back = () => {
    stack.pop();
    const prev = stack.pop();
    if (prev) show(prev.name, prev.build, { ...prev, back: true });
    else if (game.state.round) hide();
    else screens.menu();
  };
  screens.register = (name, fn) => { screens.registry[name] = fn; };
  const sheet = (cls, ...kids) => h('div', { class: `sheet glass ${cls || ''}` }, ...kids);
  const btn = (label, onclick, cls = 'btn') => h('button', { class: cls, type: 'button', onclick }, label);

  // --- main menu ---
  screens.menu = () => show('menu', () => {
    const resume = app.resumeAvailable && app.resumeAvailable();
    const claim = app.questBadge ? app.questBadge() : 0;
    const pts = app.save && app.save().profile && app.pointsFree ? app.pointsFree() : 0;
    const big = (label, sub, onclick, primary) => h('button', { class: `btn menu-btn${primary ? ' primary' : ''}`, type: 'button', onclick }, h('b', { text: label }), h('small', { text: sub }));
    return sheet('mainmenu',
      h('h1', { class: 'title', text: 'Fairway Next' }),
      h('p', { class: 'tag', text: 'A calm round of golf. One gesture per shot.' }),
      h('div', { class: 'stack' },
        resume ? btn('Resume round', () => app.resume(), 'btn primary') : null,
        big('Quick Play', 'A round on any course, 3 to 18 holes', () => screens.setup(), !resume),
        screens.registry.campaign ? big('Campaign', 'Six chapters, bosses, your golfer', () => screens.registry.campaign()) : null,
        big('Range', 'Practice ground and drills', () => (app.openRange ? app.openRange() : startRange())),
        screens.registry.create ? big('Create', 'Make a hole, test it, share it', () => screens.registry.create()) : null,
        screens.registry.daily ? big('Daily', claim ? `Today's challenge. ${claim} quest${claim === 1 ? '' : 's'} to claim` : 'Challenge, quests, this week', () => screens.registry.daily()) : null,
        app.majorTile ? app.majorTile() : null,
        screens.registry.profile ? big('Profile', pts ? `${pts} skill point${pts === 1 ? '' : 's'} to spend` : 'Golfer, gear, achievements', () => screens.registry.profile()) : null,
        h('div', { class: 'grid2' },
          screens.registry.friends ? btn('Friends', () => screens.registry.friends()) : null,
          screens.registry.leaderboards ? btn('Leaderboards', () => screens.registry.leaderboards()) : null,
          screens.registry.settings ? btn('Settings', () => screens.registry.settings(), 'btn span2') : null)),
    );
  }, { modal: true });
  // The weekly major tile fills in once this week is known.
  const menuShow = screens.menu;
  screens.menu = () => { menuShow(); if (app.refreshMajorTile) app.refreshMajorTile(); };

  // --- quick round setup ---
  const setupState = { courseId: COURSES[0].id, holes: 9, mode: 'stroke', tod: 'morning', rival: false, players: 1, as: null, rivalPro: null };
  screens.setup = (opts = {}) => {
    if (opts.players) setupState.players = opts.players;
    show('setup', () => {
      const cards = h('div', { class: 'cards' });
      for (const c of COURSES) {
        // Your course handicap for the round as set up (9 or 18 holes; none for 3 or 6).
        const ch = app.courseHandicapFor && (setupState.holes === 9 || setupState.holes === 18) ? app.courseHandicapFor(c.id, setupState.holes, setupState.courseId === c.id ? setupState.startHole || 1 : 1) : null;
        cards.appendChild(h('button', { class: 'card', type: 'button', 'aria-pressed': setupState.courseId === c.id ? 'true' : 'false', onclick: () => { if (setupState.courseId !== c.id) setupState.startHole = 1; setupState.courseId = c.id; screens.setup(); } },
          h('b', { text: c.name }), h('span', { text: c.blurb || c.style || '' }), ch === null ? null : h('span', { class: 'chcap small', 'data-qa': 'course-handicap', text: `Your course handicap${setupState.holes === 9 ? ' for 9 holes' : ''}: ${ch < 0 ? `+${-ch}` : ch}` })));
      }
      const modeSeg = h('div', { class: 'seg glass', role: 'group', 'aria-label': 'Game mode' });
      for (const m of MODE_INFO) modeSeg.appendChild(h('button', { type: 'button', 'aria-pressed': setupState.mode === m.id ? 'true' : 'false', onclick: () => { setupState.mode = m.id; screens.setup(); } }, m.name));
      const holeSeg = h('div', { class: 'seg glass', role: 'group', 'aria-label': 'Holes' });
      for (const n of [3, 6, 9, 18]) holeSeg.appendChild(h('button', { type: 'button', 'aria-pressed': setupState.holes === n ? 'true' : 'false', onclick: () => { setupState.holes = n; screens.setup(); } }, `${n} holes`));
      const tod = h('select', { 'aria-label': 'Time of day', onchange: (e) => { setupState.tod = e.target.value; } });
      for (const id of TOD_ORDER) tod.appendChild(h('option', { value: id, selected: setupState.tod === id }, TOD_NAMES[id] || id));
      const info = MODE_INFO.find((m) => m.id === setupState.mode);
      const needsRival = setupState.mode === 'match' || setupState.mode === 'skins';
      const rival = h('input', { type: 'checkbox', id: 'rival', checked: setupState.rival || needsRival, disabled: needsRival && setupState.players < 2, onchange: (e) => { setupState.rival = e.target.checked; } });
      return sheet('wide',
        h('h2', { class: 'h', text: 'Quick Play' }),
        h('h3', { class: 'h', text: 'Course' }), cards,
        // The whole course on a map; tapping a hole there picks the hole the round starts on.
        app.openCourseMap ? h('div', { class: 'row', style: { marginTop: '8px', alignItems: 'center', gap: '10px' } },
          btn('Course map', () => app.openCourseMap({ courseId: setupState.courseId, pick: setupState.mode !== 'ctp', startHole: setupState.startHole || 1, onPick: (n) => { setupState.startHole = n; screens.setup(); } }), 'btn small'),
          setupState.mode !== 'ctp' ? h('span', { class: 'muted small', text: `Starting on hole ${setupState.startHole || 1}` }) : null) : null,
        h('h3', { class: 'h', text: 'Format' }), h('div', { class: 'row' }, modeSeg, holeSeg),
        h('p', { class: 'muted', text: info.text }),
        h('div', { class: 'field' }, h('label', { text: 'Time of day' }), tod),
        setupState.players < 2 ? h('div', { class: 'field' }, h('label', { for: 'rival', text: `Play against a computer rival (adapts to your form: ${rivalLabel(adaptiveRivalSkill(app.save ? app.save().history : []))} right now)` }), rival) : h('p', { class: 'muted', text: `${setupState.players} players share this device and pass it between shots.` }),
        setupState.players < 2 ? h('h3', { class: 'h small', text: 'Play as' }) : null,
        setupState.players < 2 ? proChooser({ selected: setupState.as, onPick: (id) => { setupState.as = id; screens.setup(); } }) : null,
        setupState.players < 2 && (setupState.rival || needsRival) ? h('h3', { class: 'h small', text: 'Rival' }) : null,
        setupState.players < 2 && (setupState.rival || needsRival) ? proChooser({ selected: setupState.rivalPro, noneLabel: 'Adaptive', label: 'Rival', exclude: setupState.as, onPick: (id) => { setupState.rivalPro = id; screens.setup(); } }) : null,
        screens.registry.pros ? h('button', { class: 'btn small', type: 'button', onclick: () => screens.registry.pros(), style: { marginTop: '6px' } }, 'Meet the pros') : null,
        h('div', { class: 'grid2', style: { marginTop: '14px' } }, btn('Back', () => screens.back()), btn('Tee off', () => startQuick(), 'btn primary')),
        h('h3', { class: 'h small', style: { marginTop: '14px' }, text: 'Other formats' }),
        h('div', { class: 'grid2' },
          screens.registry.tournament ? btn('Tournament', () => screens.registry.tournament()) : null,
          screens.registry.passplay ? btn('Pass and play', () => screens.registry.passplay()) : btn('Two players', () => screens.setup({ players: 2 }))),
        screens.registry.online ? h('div', { class: 'stack', style: { marginTop: '8px' } }, btn('Online play (experimental)', () => screens.registry.online())) : null,
      );
    });
  };

  function playerList() {
    const sv = app.save ? app.save().player : { name: 'You', ball: '#ffffff' };
    const asPro = setupState.players < 2 && setupState.as ? proById(setupState.as) : null;
    const me = asPro ? proPlayer(asPro, { handed: settings.handedness }) : { id: 'p1', name: sv.name || 'You', kind: 'human', handed: settings.handedness, ball: sv.ball || '#ffffff' };
    const needsRival = setupState.mode === 'match' || setupState.mode === 'skins';
    if (setupState.players > 1) {
      const cols = ['#ffffff', '#ffd23f', '#7fd1ff', '#ff9e7a'];
      return Array.from({ length: setupState.players }, (_, i) => ({ id: 'p' + (i + 1), name: i === 0 ? me.name : `Player ${i + 1}`, kind: 'human', ball: cols[i] }));
    }
    // The rival adapts to your recent rounds and leans a little toward winning.
    const rp = setupState.rivalPro && setupState.rivalPro !== setupState.as ? proById(setupState.rivalPro) : null;
    if (rp && (setupState.rival || needsRival)) return [me, proPlayer(rp, { id: 'ai1', kind: 'ai' })];
    if (setupState.rival || needsRival) return [me, { id: 'ai1', name: 'Rowan Vale', kind: 'ai', skill: adaptiveRivalSkill(app.save ? app.save().history : []), ball: '#ffd23f' }];
    return [me];
  }
  async function startQuick() {
    hide();
    const seed = setupState.seed != null ? hashString(String(setupState.seed)) : (Date.now() ^ hashString(setupState.courseId)) >>> 0;
    // Your golfer's stats and perks apply when you play alone; shared and multiplayer rounds are level.
    const solo = playerList().filter((p) => p.kind === 'human').length === 1 && app.golferProfile;
    // Playing as a pro: the pro's profile and perks instead of your golfer's.
    const asPro = setupState.players < 2 && setupState.as ? proById(setupState.as) : null;
    await game.startRound({ courseId: setupState.courseId, mode: setupState.mode, holeCount: setupState.holes, startHole: setupState.startHole || 1, tod: setupState.tod, players: playerList(), seed, profile: asPro ? proProfile(asPro) : solo ? app.golferProfile() : undefined, golfer: !asPro && !!solo });
  }
  async function startRange() {
    hide();
    await game.startRound({ courseId: setupState.courseId, mode: 'range', holeCount: 1, tod: setupState.tod, players: playerList().slice(0, 1), seed: Date.now() >>> 0 });
  }
  screens.startQuick = (opts) => { Object.assign(setupState, opts); return startQuick(); };

  // --- pause ---
  screens.pause = () => show('pause', () => {
    const onRange = !!(game.state.round && game.state.round.mode === 'range');
    if (onRange) {
      return sheet('',
        h('h2', { class: 'h', text: 'Paused' }),
        h('p', { class: 'muted', text: courseById('range').name }),
        h('div', { class: 'stack' },
          btn('Resume', () => hide(), 'btn primary'),
          app.rangeMap ? btn('Dispersion and averages', () => app.rangeMap()) : null,
          app.endRangeSession ? btn('End session and see the summary', () => app.endRangeSession()) : null,
          screens.registry.settings ? btn('Settings', () => screens.registry.settings()) : null,
          screens.registry.controls ? btn('Controls and shortcuts', () => screens.registry.controls()) : null,
          btn('Leave the range', () => { hide(); game.quit(); })));
    }
    return sheet('',
    h('h2', { class: 'h', text: 'Paused' }),
    h('p', { class: 'muted', text: game.state.round ? `${courseById(game.state.round.courseId).name}, hole ${game.state.round.hole + 1} of ${game.state.round.holes.length}` : '' }),
    h('div', { class: 'stack' },
      btn('Resume', () => hide(), 'btn primary'),
      btn('Scorecard', () => screens.scorecard()),
      screens.registry.settings ? btn('Settings', () => screens.registry.settings()) : null,
      screens.registry.controls ? btn('Controls and shortcuts', () => screens.registry.controls()) : null,
      screens.registry.share && game.state.round ? btn('Share this round', () => screens.registry.share()) : null,
      btn('Quit round', () => { hide(); game.quit(); })),
    );
  });

  // --- scorecard ---
  function scorecardTable(r) {
    const pars = r.holes.map((hIdx) => courseById(r.courseId).pars[hIdx]);
    const t = h('table', { class: 'card-t' });
    const head = h('tr', {}, h('th', { text: 'Hole' }), ...r.holes.map((hIdx) => h('th', { text: String(hIdx + 1) })), h('th', { text: 'Tot' }));
    const parRow = h('tr', {}, h('td', { text: 'Par' }), ...pars.map((p) => h('td', { text: String(p) })), h('td', { text: String(pars.reduce((a, b) => a + b, 0)) }));
    t.append(head, parRow);
    r.players.forEach((p, i) => {
      const sc = r.scores[i];
      const cells = r.holes.map((_, k) => {
        const s = sc[k];
        const cls = Number.isFinite(s) ? (s < pars[k] ? 'under' : s > pars[k] ? 'over' : '') : '';
        return h('td', { class: cls, text: Number.isFinite(s) ? String(s) : '' });
      });
      const tot = sc.filter(Number.isFinite).reduce((a, b) => a + b, 0);
      t.appendChild(h('tr', {}, h('td', { text: p.name }), ...cells, h('td', { text: tot ? String(tot) : '' })));
      // Net for you (player 1) once the round is done, from your course handicap.
      const net = i === 0 && p.kind === 'human' && sc.length === r.holes.length && sc.every(Number.isFinite) && app.netFor ? app.netFor(r, tot) : null;
      if (net) t.appendChild(h('tr', { class: 'netrow', 'data-qa': 'net' }, h('td', { text: `Net (${net.ch < 0 ? `+${-net.ch}` : net.ch})` }), ...r.holes.map(() => h('td', { text: '' })), h('td', { text: String(net.net) })));
    });
    return h('div', { class: 'scroll-x' }, t);
  }
  screens.scorecard = () => show('scorecard', () => sheet('wide', h('h2', { class: 'h', text: 'Scorecard' }), scorecardTable(game.state.round), h('div', { class: 'grid2', style: { marginTop: '14px' } }, btn('Back', () => screens.back(), 'btn'), app.openCourseMap && game.state.round && game.state.round.mode !== 'range' ? btn('Course map', () => app.openCourseMap(), 'btn') : null)));

  // --- hole summary ---
  screens.holeSummary = (s) => {
    if (!s || game.state.fast) return;
    // A community or test hole goes straight to its own end screen.
    if (app.levelPlay && game.state.round && game.state.round.courseId === app.levelPlay.courseId) { hide(); game.continue(); return; }
    const r = game.state.round;
    show('summary', () => {
      const rows = r.players.map((p, i) => {
        const st = s.strokes[i];
        return h('div', { class: 'item' }, h('span', { text: p.name }), h('span', { text: r.mode === 'ctp' ? (Number.isFinite(r.ctp[i][s.slot]) ? fmtShort(r.ctp[i][s.slot], settings.units) : 'Missed the green') : `${st}  ${scoreName(st, s.par)}` }));
      });
      const stand = standings(r);
      return sheet('',
        h('p', { class: 'muted center', text: `Hole ${s.holeIdx + 1}  Par ${s.par}` }),
        h('div', { class: 'big', text: r.players.length === 1 ? scoreName(s.strokes[0], s.par) : stand.text || 'Hole complete' }),
        h('div', { class: 'list', style: { margin: '12px 0' } }, ...rows),
        r.players.length === 1 ? h('p', { class: 'muted center', text: `Round ${fmtToPar(stand.totals[0].toPar)} through ${stand.totals[0].played}` }) : h('p', { class: 'muted center', text: stand.text }),
        app.holeSummaryExtra ? app.holeSummaryExtra(s) : null,
        h('div', { class: 'grid2', style: { marginTop: '12px' } }, btn('Scorecard', () => screens.scorecard()), btn(s.over ? 'See results' : 'Next hole', () => { hide(); game.continue(); }, 'btn primary')),
      );
    });
  };

  // --- round end ---
  function headline(r, stand) {
    const t = stand.totals;
    if (r.players.length === 1) return `${t[0].strokes}  (${fmtToPar(t[0].toPar)})`;
    if (r.mode === 'stroke' || r.mode === 'daily') {
      const order = t.map((x, i) => ({ ...x, i })).sort((a, b) => a.strokes - b.strokes);
      const margin = order[1].strokes - order[0].strokes;
      return margin === 0 ? `Tied on ${order[0].strokes}` : `${order[0].name} ${order[0].name === 'You' ? 'win' : 'wins'} by ${margin}`;
    }
    return stand.text;
  }
  screens.roundEnd = (r) => {
    if (!r) return;
    if (app.levelPlay && r.courseId === app.levelPlay.courseId) { app.levelPlay.end(r); return; }
    const stand = standings(r);
    if (screens.onRoundEnd) screens.onRoundEnd(r, stand);
    show('done', () => sheet('wide',
      h('h2', { class: 'h center', text: 'Round complete' }),
      h('div', { class: 'big', text: headline(r, stand) }),
      h('p', { class: 'muted center', text: courseById(r.courseId).name }),
      (() => { const g = r.scores[0].reduce((a, b) => a + (b || 0), 0); const n = r.players[0].kind === 'human' && app.netFor ? app.netFor(r, g) : null; return n ? h('p', { class: 'center', 'data-qa': 'round-net', text: `Net ${n.net} (course handicap ${n.ch < 0 ? `+${-n.ch}` : n.ch})` }) : null; })(),
      scorecardTable(r),
      screens.roundEndExtra ? screens.roundEndExtra() : null,
      app.recap && r.mode !== 'range' && r.mode !== 'ctp' ? h('div', { class: 'center', style: { marginTop: '8px' } }, btn('Round recap', () => app.recap(r), 'btn small')) : null,
      h('div', { class: 'grid2', style: { marginTop: '14px' } }, btn('Main menu', () => { hide(); game.quit(); }), app.menuContext && app.menuContext() ? btn('Scorecard', () => screens.scorecard()) : app.isTournamentRound && app.isTournamentRound(game.state.round) ? btn('Tournament', () => { hide(); game.quit(); app.openTournament(); }, 'btn primary') : game.state.round && game.state.round.eventId && app.startCampaignEvent && app.isCampaignEvent && app.isCampaignEvent(game.state.round.eventId) ? btn('Play the event again', () => { const id = game.state.round.eventId; hide(); app.startCampaignEvent(id); }, 'btn primary') : btn('Play again', () => startQuick(), 'btn primary')),
    ));
  };

  // --- first-run tutorial ---
  const tip = h('div', { class: 'tip glass hidden', role: 'dialog', 'aria-live': 'polite' });
  // Under the map and the menus, over the HUD.
  root.insertBefore(tip, ui.map.el);
  const STEPS = [
    { title: 'Swing', text: 'Put your thumb on the chevron under the ball and pull down to the gold mark, then push up through the white line. Drag across the course first if you want to aim.' },
    { title: 'Strike result', text: 'The card shows how cleanly you struck it. Pured is the sweet spot. Rushing the downswing or drifting sideways can catch it thin, fat, or off the heel or toe.' },
    { title: 'Club choice', text: 'Tap the club button to pick another club, or swipe across it. The number under it is how far that club carries.' },
  ];
  // With the swing box (the default guide) the swing prompt follows the swing: the first line
  // until the backswing starts, the second during it, the first again if the swing is cancelled.
  const SWING_BOX = ['Press in the box and pull down', 'Swipe up through the ring'];
  const boxGuide = () => settings.swingGuide !== 'classic';
  let step = -1, unsub = null, waiting = null;
  function showStep() {
    const s = STEPS[step];
    tip.textContent = '';
    tip.append(h('div', { class: 'step', text: `${step + 1} of ${STEPS.length}  ${s.title}` }), h('div', { class: 'tiptext', text: step === 0 && boxGuide() ? SWING_BOX[0] : s.text }),
      h('div', { class: 'row', style: { justifyContent: 'center' } },
        step === 0 ? null : h('button', { class: 'btn small', type: 'button', onclick: () => advance() }, step < STEPS.length - 1 ? 'Next' : 'Got it'),
        step === STEPS.length - 1 ? null : h('button', { class: 'btn small', type: 'button', onclick: () => finish() }, 'Skip')));
    tip.classList.toggle('top', step === 0);
    tip.classList.remove('hidden');
  }
  // Each prompt waits for its moment: the swing, the first shot's result, the next address.
  function advance() {
    tip.classList.add('hidden');
    step++;
    if (step >= STEPS.length) return finish();
    waiting = step === 1 ? 'shotEnd' : 'aim';
    // Already at the next address (the usual case after reading the strike card): show it now.
    if (waiting === 'aim' && game.state.phase === 'aim') { waiting = null; showStep(); }
  }
  function finish() { tip.classList.add('hidden'); settings.tutorialDone = true; save(); if (unsub) unsub(); unsub = null; step = -1; waiting = null; if (ui.hud && ui.hud.zone) ui.hud.zone.onPhase = null; }
  app.tutorialStep = () => step;
  screens.maybeTutorial = () => {
    if (settings.tutorialDone || step >= 0 || app.params.bot || app.params.smoke) return;
    const r = game.state.round;
    if (!r || r.players[game.state.turn].kind !== 'human') return;
    step = 0; waiting = null; showStep();
    if (ui.hud && ui.hud.zone) {
      ui.hud.zone.onPhase = (phase) => {
        if (step !== 0 || !boxGuide() || tip.classList.contains('hidden')) return;
        const t = tip.querySelector('.tiptext');
        if (t) t.textContent = SWING_BOX[phase === 'back' || phase === 'down' ? 1 : 0];
      };
    }
    unsub = game.on((type, d) => {
      if (step < 0) return;
      if (type === 'swing' && step === 0) advance();
      else if (type === 'shotEnd' && waiting === 'shotEnd') { waiting = null; setTimeout(() => { if (step === 1) showStep(); }, 400); }
      else if (type === 'phase' && d === 'aim' && waiting === 'aim') { waiting = null; showStep(); }
      else if (type === 'club' && step === 2 && !waiting) finish();
    });
  };
  return screens;
}

export { TOD, parOf };
