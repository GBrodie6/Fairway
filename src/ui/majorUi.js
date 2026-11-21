// The weekly major on screen: the main menu tile (this week's course, attempts left of 3, your
// best, your rank, time left), the major screen (conditions, play, race a friend's ghost, the
// leaderboard with Everyone, Friends and Last week tabs, titles), the round itself (18 holes
// through the real game with the week's conditions, every shot allowed, any bag), submitting
// a finished round (or queueing it offline), the result with a share card, and the cosmetic
// rewards from placings. Scores are reported by the game and are not cheat-proof; the screen
// says so.
import { h } from './dom.js';
import { fmtToPar } from './format.js';
import { courseById } from '../course/courses.js';
import { socialAccess, myFriends, getGhost, SOCIAL_TEXT } from '../net/social.js';
import { majorWeek, submitMajor, flushMajorQueue, majorEntries, majorResults, weeksPlayed, finalizeLastWeek, MAJOR_TEXT } from '../net/major.js';
import {
  majorConditions, prevWeek, attemptsLeft, recordMajorResult, rollMajor, majorHolesFromRound, readMajorQueue, earnedTitles, titlesByName, titleById,
  rankOf, timeLeft, majorShareText, ordinal, MAJOR_TITLES, MAJOR_ATTEMPTS, WIND_BAND_NAMES, orderEntries,
} from '../game/major.js';
import { grantCosmetic, cosmeticById, equipCosmetic } from '../game/cosmetics.js';
import { drawShareCard } from './shareCard.js';

const TOD_NAMES = { dawn: 'Dawn', morning: 'Morning', midday: 'Midday', golden: 'Golden hour', dusk: 'Dusk', night: 'Night' };

export function installMajor(app, ui) {
  const { screens } = ui;
  const { game } = app;
  const client = () => (app.cloud ? app.cloud.client : null);
  const storage = (() => { try { if (typeof localStorage !== 'undefined') return localStorage; } catch { /* blocked */ } const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; })();
  const sheet = (cls, ...kids) => h('div', { class: `sheet glass ${cls || ''}` }, ...kids);
  const btn = (label, onclick, cls = 'btn', extra = {}) => h('button', { class: cls, type: 'button', onclick, ...extra }, label);
  const statusLine = (text = '') => h('p', { class: 'muted small', role: 'status', 'aria-live': 'polite', text });
  const myName = () => { const s = app.save(); return (s.account && s.account.displayName) || (client() && client().user && client().user.username) || ''; };
  let info = null; // { week, secondsLeft, cached, at }
  let board = null; // this week's entries (top 50) when last read
  let lastResult = null; // the result shown at the end of a major round

  // ---------- this week ----------
  async function refresh() {
    const r = await majorWeek(client(), storage);
    if (r.error) return r;
    info = { ...r.data, at: Date.now() };
    app.updateSave((s) => ({ ...s, major: rollMajor(s.major, info.week) }));
    if (!info.cached && socialAccess(client()) === 'ok') {
      // Last week: fill its results once (the first player to open the app does it), then
      // check titles. Queued rounds from this week go up.
      finalizeLastWeek(client(), info.week).then(() => checkTitles()).catch(() => {});
      const f = await flushMajorQueue(client(), storage);
      for (const x of f.sent || []) if (x.data) app.updateSave((s) => ({ ...s, major: recordMajorResult(s.major, info.week, x.data) }));
      if (f.expired) ui.hud.toast('Weekly major', MAJOR_TEXT.expired, 4200);
      const e = await majorEntries(client(), info.week, { limit: 50 });
      if (!e.error) board = e.data;
    }
    return { data: info };
  }
  app.majorWeek = () => (info ? { week: info.week, course: majorConditions(info.week).course } : null);
  const secondsLeft = () => (info ? Math.max(0, info.secondsLeft - Math.floor((Date.now() - info.at) / 1000)) : 0);
  const queuedThisWeek = () => (info ? readMajorQueue(storage).filter((x) => x.week === info.week).length : 0);
  const left = () => (info ? attemptsLeft(app.save().major, info.week, queuedThisWeek()) : MAJOR_ATTEMPTS);
  const best = () => { const m = app.save().major; return m && info && m.week === info.week ? m.best : null; };
  const myRank = () => (board && myName() ? rankOf(board, myName()) : null);

  // ---------- the main menu tile ----------
  app.majorTile = () => {
    const course = info ? courseById(majorConditions(info.week).course) : null;
    const lines = info ? [course.name, `${left()} of ${MAJOR_ATTEMPTS} attempts left`, best() ? `Best ${best()}${myRank() ? `, ${ordinal(myRank())}` : ''}` : null, timeLeft(secondsLeft())].filter(Boolean).join('  ·  ') : 'This week\'s course, the leaderboard and titles';
    return h('button', { class: 'btn menu-btn major-tile', type: 'button', 'data-qa': 'major-tile', onclick: () => majorScreen() }, h('b', { text: 'Weekly major' }), h('small', { text: lines }));
  };
  // Keep the tile current after the menu shows it.
  let tileBusy = false;
  app.refreshMajorTile = async () => {
    if (tileBusy) return; tileBusy = true;
    try { await refresh(); } finally { tileBusy = false; }
    const el = document.querySelector('[data-qa="major-tile"]');
    if (el) el.replaceWith(app.majorTile());
  };

  // ---------- the major screen ----------
  function majorScreen(note = '') {
    screens.show('major', () => {
      const st = statusLine(note);
      const body = h('div', { class: 'stack' }, h('p', { class: 'muted', text: 'Loading this week...' }));
      (async () => {
        const r = await refresh();
        body.textContent = '';
        if (r.error) { body.appendChild(h('p', { class: 'muted', text: r.text || MAJOR_TEXT.needWeek })); return; }
        const c = majorConditions(info.week), course = courseById(c.course);
        const access = socialAccess(client());
        const canPlay = access === 'ok' && left() > 0 && secondsLeft() > 0;
        body.append(
          h('div', { class: 'card majorcard' },
            h('b', { text: `${course.name}, par ${course.pars.reduce((a, b) => a + b, 0)}` }),
            h('span', { text: `${info.week}: ${TOD_NAMES[c.tod]}, ${WIND_BAND_NAMES[c.wind].toLowerCase()}, firmness ${c.firm.toFixed(2)}, pin set ${c.pins + 1}` }),
            h('span', { class: 'muted small', text: `${left()} of ${MAJOR_ATTEMPTS} attempts left. ${best() ? `Your best: ${best()}${myRank() ? `, ${ordinal(myRank())} place` : ''}.` : 'No round yet this week.'} ${timeLeft(secondsLeft())}.` }),
            info.cached ? h('span', { class: 'muted small', text: 'Offline: a finished round is saved here and sent when you are back online.' }) : null),
          access !== 'ok' ? h('p', { class: 'muted', text: access === 'off' ? 'The weekly major needs cloud sync, which is not set up in this build.' : 'Sign in with your game account to play the weekly major.' }) : null,
          access !== 'ok' && access !== 'off' && screens.registry.account ? btn('Sign in or make an account', () => screens.registry.account(), 'btn') : null,
          h('div', { class: 'grid2' },
            btn('Play this week\'s round', () => startMajor(), 'btn primary', { disabled: !canPlay }),
            btn('Race a friend\'s ghost', () => raceScreen(), 'btn', { disabled: !canPlay })),
          h('p', { class: 'muted small', text: '18 holes through the real game. Every shot is allowed and any bag. A round counts only if you finish it; the server keeps your best of 3.' }),
          h('div', { class: 'grid2' }, btn('Leaderboard', () => boardScreen('everyone')), btn('Titles and rewards', () => titlesScreen())),
          h('p', { class: 'muted small', text: MAJOR_TEXT.note }),
        );
      })();
      return sheet('wide major', h('h2', { class: 'h', text: 'Weekly major' }), st, body, h('div', { class: 'stack', style: { marginTop: '12px' } }, btn('Back', () => screens.menu())));
    });
  }
  screens.register('major', () => majorScreen());

  // ---------- playing ----------
  // A round is the week's major when it plays the week's course, conditions and seed from the
  // 1st over 18 holes.
  const isMajorOf = (r, week) => {
    if (!r || !week) return false;
    const c = majorConditions(week);
    return r.courseId === c.course && r.seed === c.seed && r.tod === c.tod && r.pinSet === c.pins && r.windBand === c.wind && r.firm === c.firm && r.holes.length === 18 && r.holes.every((x, i) => x === i);
  };
  app.majorKeyOf = (r) => (info && isMajorOf(r, info.week) ? info.week : null);
  app.isMajorRound = (r) => !!app.majorKeyOf(r);
  async function startMajor({ race = false } = {}) {
    if (!info || left() <= 0) { majorScreen(SOCIAL_TEXT.noAttempts); return; }
    if (!race && app.setRace) app.setRace(null);
    const c = majorConditions(info.week), s = app.save();
    screens.hide();
    const me = { id: 'p1', name: s.player.name || 'You', kind: 'human', handed: app.settings.handedness, ball: s.player.ball || '#ffffff' };
    await game.startRound({ courseId: c.course, mode: 'stroke', holeCount: 18, startHole: 1, tod: c.tod, seed: c.seed, pinSet: c.pins, windBand: c.wind, firm: c.firm, players: [me], profile: app.golferProfile ? app.golferProfile() : undefined, golfer: !!app.golferProfile });
  }
  app.startMajor = startMajor;
  // Race a friend's major ghost: pick a friend who has one this week.
  function raceScreen() {
    screens.show('major-race', () => {
      const st = statusLine();
      const list = h('div', { class: 'list' }, h('p', { class: 'muted', text: 'Loading friends...' }));
      (async () => {
        const f = await myFriends(client());
        list.textContent = '';
        if (f.error) { list.appendChild(h('p', { class: 'muted', text: f.text })); return; }
        if (!f.data.friends.length) { list.appendChild(h('p', { class: 'muted', text: 'Add friends on the Friends screen to race their ghosts.' })); return; }
        for (const fr of f.data.friends) list.appendChild(h('div', { class: 'item' }, h('span', { text: fr.name }), btn('Race', async (e) => {
          e.target.disabled = true; st.textContent = `Looking for ${fr.name}'s round...`;
          const g = await getGhost(client(), fr.name, 'major', info.week);
          if (g.error) { st.textContent = g.text; e.target.disabled = false; return; }
          if (!g.data) { st.textContent = `${fr.name} has not saved a round in this week's major yet.`; e.target.disabled = false; return; }
          if (app.setRace) app.setRace({ kind: 'major', key: info.week, friend: fr.name, ghost: g.data.ghost, net: false, friendHandicap: fr.handicap, courseId: g.data.ghost.course, seed: g.data.ghost.seed });
          startMajor({ race: true });
        }, 'btn small primary')));
      })();
      return sheet('', h('h2', { class: 'h', text: 'Race a friend\'s ghost' }), h('p', { class: 'muted', text: 'Their shots show as violet trails while you play this week\'s round. It is one of your 3 attempts.' }), st, list, h('div', { class: 'stack', style: { marginTop: '10px' } }, btn('Back', () => screens.back())));
    });
  }

  // ---------- the end of a major round ----------
  const prevEnd = screens.onRoundEnd;
  screens.onRoundEnd = (r, stand) => {
    lastResult = null;
    const week = app.majorKeyOf(r);
    if (prevEnd) prevEnd(r, stand);
    if (!week) return;
    const holes = majorHolesFromRound(r);
    if (!holes) return;
    const course = courseById(r.courseId), gross = holes.reduce((a, b) => a + b, 0), par = course.pars.reduce((a, b) => a + b, 0);
    lastResult = { week, gross, par, courseName: course.name, state: 'sending' };
    (async () => {
      // The week may have turned while the round was played: then it does not count.
      const wk = await majorWeek(client(), storage);
      if (!wk.error && !wk.data.cached && wk.data.week !== week) { lastResult = { ...lastResult, state: 'expired', text: MAJOR_TEXT.expired }; return paintResult(); }
      const res = await submitMajor(client(), storage, week, holes);
      if (res.queued) lastResult = { ...lastResult, state: 'queued', text: res.text };
      else if (res.error) lastResult = { ...lastResult, state: 'error', text: res.text };
      else {
        app.updateSave((s) => ({ ...s, major: recordMajorResult(s.major, week, res.data) }));
        const e = await majorEntries(client(), week, { limit: 50 });
        if (!e.error) board = e.data;
        const place = myRank();
        lastResult = { ...lastResult, state: 'sent', best: res.data.gross, attempts: res.data.attempts, place, entries: board ? board.length : null };
      }
      paintResult();
    })();
  };
  function resultBlock() {
    const x = lastResult;
    if (!x) return null;
    const lines = [];
    if (x.state === 'sending') lines.push('Sending your round...');
    else if (x.state === 'sent') lines.push(`Gross ${x.gross} (${fmtToPar(x.gross - x.par)}). Attempt ${x.attempts} of ${MAJOR_ATTEMPTS}. Your best this week: ${x.best}${x.place ? `, ${ordinal(x.place)} place${x.entries ? ` of ${x.entries}${x.entries >= 50 ? '+' : ''}` : ''}` : ''}.`);
    else lines.push(x.text);
    return h('div', { class: 'majorresult', 'data-qa': 'major-result' },
      h('h3', { class: 'h center', text: `Weekly major ${x.week}` }), ...lines.map((t) => h('p', { class: 'center', text: t })),
      x.state === 'sent' ? h('div', { class: 'grid2' }, btn('Share card', () => shareScreen(x), 'btn small'), btn('Leaderboard', () => { screens.hide(); game.quit(); boardScreen('everyone'); }, 'btn small')) : null);
  }
  function paintResult() {
    const el = document.querySelector('[data-qa="major-result"]');
    if (el) el.replaceWith(resultBlock());
  }
  const prevExtra = screens.roundEndExtra;
  screens.roundEndExtra = () => {
    const base = prevExtra ? prevExtra() : null;
    const mine = resultBlock();
    return mine || base ? h('div', {}, mine, base) : null;
  };

  // ---------- leaderboard ----------
  function boardScreen(tab) {
    screens.show('major-board', () => {
      const body = h('div', { class: 'list' }, h('p', { class: 'muted', text: 'Loading...' }));
      const seg = h('div', { class: 'seg glass', role: 'group', 'aria-label': 'Leaderboard' }, ...[['everyone', 'Everyone'], ['friends', 'Friends'], ['last', 'Last week']].map(([id, label]) => h('button', { type: 'button', 'aria-pressed': tab === id ? 'true' : 'false', onclick: () => boardScreen(id) }, label)));
      const rankLine = h('p', { class: 'muted small', 'data-qa': 'major-rank' });
      (async () => {
        const r = info ? { data: info } : await refresh();
        if (r.error) { body.textContent = ''; body.appendChild(h('p', { class: 'muted', text: r.text || MAJOR_TEXT.needWeek })); return; }
        const all = await majorResults(client());
        const titles = titlesByName(all.error ? [] : all.data);
        let rows, week = info.week;
        if (tab === 'last') {
          week = prevWeek(info.week);
          const res = await majorResults(client(), week);
          rows = res.error ? null : res.data.map((x) => ({ display_name: x.display_name, gross: x.gross, place: x.place, created_at: x.created_at }));
          if (res.error) { body.textContent = ''; body.appendChild(h('p', { class: 'muted', text: res.text })); return; }
        } else {
          const e = await majorEntries(client(), week, { limit: 50 });
          if (e.error) { body.textContent = ''; body.appendChild(h('p', { class: 'muted', text: e.text })); return; }
          board = e.data;
          rows = e.data;
          if (tab === 'friends') {
            const f = await myFriends(client());
            if (f.error) { body.textContent = ''; body.appendChild(h('p', { class: 'muted', text: f.text })); return; }
            const names = new Set([...f.data.friends.map((x) => x.name.toLowerCase()), myName().toLowerCase()]);
            rows = orderEntries(rows.filter((x) => names.has(x.display_name.toLowerCase())));
          }
        }
        body.textContent = '';
        const me = myName().toLowerCase();
        if (!rows.length) body.appendChild(h('p', { class: 'muted', text: tab === 'last' ? 'No results for last week.' : 'No rounds yet this week.' }));
        rows.forEach((x, i) => {
          const t = titles.get(x.display_name.toLowerCase());
          body.appendChild(h('div', { class: `item${x.display_name.toLowerCase() === me ? ' mine' : ''}` },
            h('span', {}, `${x.place || i + 1}. ${x.display_name}`, t ? h('span', { class: `ttl ttl-${t}`, text: titleById(t).name }) : null),
            h('span', { text: `${x.gross}` })));
        });
        const rk = tab === 'last' ? (rows.find((x) => x.display_name.toLowerCase() === me) || {}).place : rankOf(rows, myName());
        rankLine.textContent = rk ? `Your rank: ${ordinal(rk)}${tab === 'friends' ? ' among your friends' : ''}.` : tab === 'last' ? 'You were not in last week\'s top 10.' : 'You have no round on this board yet.';
      })();
      return sheet('wide', h('h2', { class: 'h', text: 'Major leaderboard' }), seg, rankLine, body,
        h('p', { class: 'muted small', text: `Everyone shows the top 50 by gross, then the earliest. ${MAJOR_TEXT.note}` }),
        h('div', { class: 'stack', style: { marginTop: '10px' } }, btn('Back', () => majorScreen())));
    });
  }
  app.openMajorBoard = boardScreen;

  // ---------- titles and rewards ----------
  async function checkTitles() {
    const name = myName();
    if (!name || socialAccess(client()) !== 'ok') return;
    const [res, played] = await Promise.all([majorResults(client()), weeksPlayed(client(), name)]);
    if (res.error || played.error) return;
    const finished = played.data.filter((w) => !info || w < info.week);
    const t = earnedTitles(res.data, finished, name);
    app.updateSave((s) => {
      let cos = s.cosmetics;
      for (const title of MAJOR_TITLES) if (t[title.id] > 0) for (const id of [title.trail, title.frame, title.banner]) cos = grantCosmetic(cos, id);
      return { ...s, majorTitles: { champion: t.champion, top3: t.top3, top10: t.top10, played: t.played, checked: info ? info.week : null }, cosmetics: cos };
    }, 'major titles');
  }
  function titlesScreen() {
    screens.show('major-titles', () => {
      const s = app.save(), t = s.majorTitles || {};
      const rows = MAJOR_TITLES.map((x) => h('div', { class: 'item' }, h('span', { text: x.name }), h('span', { text: t[x.id] ? `${t[x.id]} week${t[x.id] === 1 ? '' : 's'}` : 'Not yet' })));
      const pick = (kind, label) => h('div', {}, h('h3', { class: 'h small', text: label }), h('div', { class: 'swatches' },
        ...MAJOR_TITLES.map((x) => {
          const id = x[kind], c = cosmeticById(id), own = s.cosmetics.owned.includes(id), on = s.cosmetics[kind] === id;
          return h('button', { class: `swatch${on ? ' on' : ''}${own ? '' : ' locked'}`, type: 'button', disabled: !own, 'aria-pressed': on ? 'true' : 'false', 'aria-label': `${c.name}${own ? '' : ', locked'}`, onclick: () => { app.updateSave((sv) => ({ ...sv, cosmetics: equipCosmetic(sv.cosmetics, id) }), 'cosmetic'); if (app.applyCosmetics) app.applyCosmetics(); titlesScreen(); } },
            h('i', { class: kind, style: kind === 'frame' ? { borderColor: c.color } : { background: `linear-gradient(90deg, ${c.color}, transparent)` } }), h('span', { class: 'small', text: c.name }));
        })));
      return sheet('fun', h('h2', { class: 'h', text: 'Major titles and rewards' }),
        h('p', { class: 'muted small', text: 'From your placings in finished weeks: Champion (1st), Top 3, Top 10, and Played. Each gives a shot tracer (in the Locker), an emblem frame and a profile banner. They never change how the ball flies.' }),
        h('div', { class: 'list' }, ...rows), pick('frame', 'Emblem frame'), pick('banner', 'Profile banner'),
        h('div', { class: 'stack', style: { marginTop: '10px' } }, btn('Back', () => screens.back())));
    });
  }
  // On Profile: the golfer card wears the banner (behind it) and the emblem frame (around the
  // badge) in use.
  app.decorateGolferCard = (el) => {
    const c = app.save().cosmetics, banner = c.banner ? cosmeticById(c.banner) : null, frame = c.frame ? cosmeticById(c.frame) : null;
    if (banner) { el.style.background = `linear-gradient(90deg, ${banner.color}44, transparent 75%)`; el.dataset.banner = banner.id; }
    const b = el.firstElementChild;
    if (frame && b) { b.style.boxShadow = `0 0 0 3px ${frame.color}`; b.style.borderRadius = '50%'; el.dataset.frame = frame.id; }
    return el;
  };
  // On Profile: the best title and the banner and frame in use.
  app.majorProfileCard = () => {
    const s = app.save(), t = s.majorTitles;
    const bestId = t ? ['champion', 'top3', 'top10', 'played'].find((k) => t[k] > 0) : null;
    const banner = s.cosmetics.banner ? cosmeticById(s.cosmetics.banner) : null;
    return h('div', { class: 'card mtcard', 'data-qa': 'major-titles', style: banner ? { borderColor: banner.color, background: `linear-gradient(90deg, ${banner.color}33, transparent)` } : {} },
      h('b', { text: bestId ? `Major title: ${titleById(bestId).name}` : 'Weekly major titles: none yet' }),
      h('span', { class: 'muted small', text: t ? MAJOR_TITLES.filter((x) => t[x.id] > 0).map((x) => `${x.name} ${t[x.id]}`).join(', ') || 'Play a week of the major to earn the first.' : 'Play a week of the major to earn the first.' }),
      btn('Major titles and rewards', () => titlesScreen(), 'btn small'));
  };

  // ---------- share card ----------
  function shareScreen(x) {
    screens.show('major-share', () => {
      const text = majorShareText({ week: x.week, courseName: x.courseName, gross: x.best, par: x.par, place: x.place, entries: x.entries });
      const canvas = drawShareCard({ title: `Weekly major ${x.week}`, course: x.courseName, big: String(x.best), sub: `${fmtToPar(x.best - x.par)}${x.place ? `, ${ordinal(x.place)} place` : ''}`, name: myName() || 'You' });
      const st = statusLine();
      return sheet('', h('h2', { class: 'h', text: 'Share card' }), h('div', { class: 'sharecard' }, canvas), h('p', { class: 'muted small', text }), st,
        h('div', { class: 'grid2' },
          btn('Share', async () => {
            try {
              const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/png'));
              const file = blob ? new File([blob], `fairway-major-${x.week}.png`, { type: 'image/png' }) : null;
              if (file && navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], text }); st.textContent = 'Shared.'; return; }
              await navigator.clipboard.writeText(text); st.textContent = 'Text copied.';
            } catch { st.textContent = text; }
          }, 'btn primary'),
          btn('Save image', () => { const a = h('a', { href: canvas.toDataURL('image/png'), download: `fairway-major-${x.week}.png` }); document.body.appendChild(a); a.click(); a.remove(); st.textContent = 'Image saved.'; })),
        h('div', { class: 'stack', style: { marginTop: '10px' } }, btn('Back', () => screens.back())));
    });
  }

  // Look up this week once the page is up (and finish last week if needed).
  setTimeout(() => { refresh().catch(() => {}); }, 2500);
  window.addEventListener('online', () => { refresh().catch(() => {}); });
  return { refresh, majorScreen };
}
