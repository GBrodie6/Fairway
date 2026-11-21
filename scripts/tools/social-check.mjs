// The handicap and weekly major screens in a real browser, through real taps and clicks, on the
// build's in-memory cloud (?cloud=demo, filled by window.__fw.demoSocial and, for the major,
// window.__fw.demoMajor). Per size:
//   handicap: Profile's handicap card (not yet, an index with its trend, a plus handicap), the
//     course handicap on each Quick Play course card for 18 and 9 holes (none for 3), a plus
//     handicap on a friend card, and the challenge screen's Gross and Net choice;
//   major: the main menu tile (course, attempts left, time left), signed out, the major
//     screen with the week's conditions, the leaderboard's Everyone, Friends and Last week
//     tabs with titles and your rank, finishing last week when it has entries but no results,
//     the titles and rewards (equip a frame and a banner, Profile wears them), racing a
//     friend's major ghost up to the first hole on the week's conditions, and offline.
// Every screen is checked for overlapping controls, controls off screen, clipped text and small
// targets, and the page for console errors.
//   node scripts/tools/social-check.mjs <outDir> [sizes] [handicap,major]
import path from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser, trackErrors } from '../lib/browser.mjs';
import { serveStatic } from '../lib/serve.mjs';
import { waitPhase, createPointer, clickSel } from '../lib/drive.mjs';
import { layoutAudit } from '../lib/audit.mjs';
import { courseHandicap, handicapIndex, formatIndex, lowestCount } from '../../src/game/handicap.js';
import { courseRating } from '../../src/data/courseRatings.js';
import { COURSES, courseById } from '../../src/course/courses.js';

const [outDir = 'qa/tmp/social', sizeArg = '390x844,844x390,1920x1080', partArg = 'handicap,major'] = process.argv.slice(2);
const parts = new Set(partArg.split(','));
// The major's own module only when the major is checked (the handicap alone needs none of it).
const { majorConditions } = parts.has('major') ? await import('../../src/game/major.js') : {};
mkdirSync(outDir, { recursive: true });
const server = process.env.URL ? { url: process.env.URL.replace(/\/$/, ''), close: async () => {} } : await serveStatic(path.resolve(process.env.DIST || 'dist'));
const { browser } = await launchBrowser();
const out = { checks: [], screens: [] };
const check = (name, pass, detail) => { out.checks.push({ name, pass: !!pass, detail }); console.log(pass ? 'PASS' : 'FAIL', name, detail === undefined ? '' : JSON.stringify(detail).slice(0, 240)); };
const par = (id, idxs) => idxs.reduce((a, i) => a + courseById(id).pars[i], 0);
const range = (n, from = 0) => Array.from({ length: n }, (_, i) => (from + i) % 18);
const chText = (ch) => (ch < 0 ? `+${-ch}` : String(ch));
// Handicap records for the save (differentials as given; the rest plain).
const records = (diffs) => diffs.map((d, i) => ({ id: `qa-${i}`, date: i + 1, courseId: 'parkland', holes: 18, gross: Math.round(72 + d), adjusted: Math.round(72 + d), par: 72, rating: 68.9, diff: d }));

for (const size of sizeArg.split(',')) {
  const [W, H] = size.split('x').map(Number);
  const touch = W < 900;
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, hasTouch: touch, isMobile: touch && W < H });
  ctx.setDefaultTimeout(240000);
  const page = await ctx.newPage();
  const errors = trackErrors(page);
  const pointer = await createPointer(page, { touch });
  const tapAt = async (r) => { if (!r) return false; await pointer.tap(r.x, r.y); await page.waitForTimeout(500); return true; };
  // A visible, enabled button by its text (or its start), scrolled into view, then tapped.
  const find = (text, starts = false, within = '#ui') => page.evaluate(([t, s, w]) => {
    const b = [...document.querySelectorAll(`${w} button`)].find((e) => (s ? e.textContent.trim().startsWith(t) : e.textContent.trim() === t) && e.offsetParent !== null && !e.disabled);
    if (!b) return null;
    b.scrollIntoView({ block: 'center' });
    const q = b.getBoundingClientRect();
    return { x: q.x + q.width / 2, y: q.y + q.height / 2 };
  }, [text, starts, within]);
  const tapText = async (text, starts = false) => { if (!(await tapAt(await find(text, starts)))) throw new Error(`no button "${text}"`); };
  const shot = async (name) => {
    const a = await layoutAudit(page);
    const file = path.join(outDir, `${size}-${name}.jpg`);
    await page.screenshot({ path: file, type: 'jpeg', quality: 82 });
    out.screens.push({ size, name, file, ...a });
    check(`${size} ${name}: no overlaps, nothing off screen or clipped, targets 40 px`, !a.overlaps.length && !a.off.length && !a.clipped.length && !a.small.length && a.sheetFits, a);
  };
  const waitFor = (fn, arg, ms = 20000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 200 }).then(() => true).catch(() => false);
  const screenText = () => page.evaluate(() => { const s = document.querySelector('.screen:not(.off)'); return s ? s.innerText : ''; });
  const setHandicap = (diffs) => page.evaluate((recs) => window.__fw.app.updateSave((s) => ({ ...s, handicap: { records: recs, total: recs.length, index: null } })), records(diffs));
  const menu = async () => { await page.evaluate(() => window.__fw.ui.screens.menu()); await page.waitForTimeout(500); };
  try {
    await page.goto(`${server.url}/?cloud=demo&bot=1&tier=low&scale=0.6`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__fw && window.__fw.ready, null);

    if (parts.has('major')) {
      // Signed out: the tile is there and the major screen asks you to sign in.
      await menu();
      check(`${size} the main menu has the Weekly major tile`, await waitFor(() => !!document.querySelector('[data-qa="major-tile"]')));
      await tapText('Weekly major', true);
      check(`${size} signed out, the major asks you to sign in and Play is off`, await waitFor(() => /Sign in with your game account to play the weekly major/.test(document.querySelector('.screen:not(.off)').innerText)) && await page.evaluate(() => [...document.querySelectorAll('.screen:not(.off) button')].find((b) => b.textContent === 'Play this week\'s round').disabled));
      await shot('major-signed-out');
    }
    const seed = await page.evaluate(() => window.__fw.demoSocial());
    check(`${size} demo players ready and signed in`, seed && seed.data, seed);
    if (parts.has('major')) {
      const m = await page.evaluate(() => window.__fw.demoMajor());
      check(`${size} demo major ready`, m && m.data, m);
      out.week = m.data;
    }

    if (parts.has('handicap')) {
      // Profile: not yet (2 rounds), then an index from 8 rounds with its trend, then a plus.
      await setHandicap([14.1, 10.9]);
      await page.evaluate(() => window.__fw.ui.screens.registry.profile()); await page.waitForTimeout(500);
      const notYet = await page.evaluate(() => (document.querySelector('[data-qa="handicap"]') || {}).innerText || '');
      check(`${size} Profile: no index before 3 rounds, says how many more`, /Handicap index: not yet/.test(notYet) && /Play 1 more round of 9 or 18 holes/.test(notYet), notYet);
      const diffs = [14.1, 10.9, 13.4, 9.8, 16.2, 12.5, 11.0, 15.3];
      await setHandicap(diffs);
      await page.evaluate(() => window.__fw.ui.screens.registry.profile()); await page.waitForTimeout(500);
      const idx = handicapIndex(diffs);
      const card = await page.evaluate(() => { const c = document.querySelector('[data-qa="handicap"]'); if (!c) return null; c.scrollIntoView({ block: 'center' }); return { text: c.innerText, bars: c.querySelectorAll('svg.hctrend rect').length, used: c.querySelectorAll('svg.hctrend rect.used').length, label: (c.querySelector('svg') || { getAttribute: () => '' }).getAttribute('aria-label') }; });
      check(`${size} Profile shows the index ${formatIndex(idx)} from 8 rounds`, card && card.text.includes(`Handicap index ${formatIndex(idx)}`) && /From your last 8 rounds/.test(card.text), card);
      check(`${size} the trend has 8 bars, the lowest ${lowestCount(8)} filled`, card && card.bars === 8 && card.used === lowestCount(8), card);
      await page.waitForTimeout(200);
      await shot('profile-handicap');
      await setHandicap([-2.4, -1.0, 0.5]);
      await page.evaluate(() => window.__fw.ui.screens.registry.profile()); await page.waitForTimeout(500);
      const plus = await page.evaluate(() => (document.querySelector('[data-qa="handicap"]') || {}).innerText || '');
      check(`${size} a plus handicap shows as +${(-handicapIndex([-2.4, -1.0, 0.5])).toFixed(1)}`, plus.includes(`Handicap index ${formatIndex(handicapIndex([-2.4, -1.0, 0.5]))}`) && formatIndex(handicapIndex([-2.4, -1.0, 0.5])).startsWith('+'), plus);

      // Course select: each course card's course handicap for 18 and 9 holes, none for 3.
      await setHandicap(diffs);
      await menu();
      await tapText('Quick Play', true);
      const shown = async () => page.evaluate(() => [...document.querySelectorAll('.screen:not(.off) .cards .card')].map((c) => ({ name: c.querySelector('b').textContent, ch: (c.querySelector('[data-qa="course-handicap"]') || {}).textContent || null })));
      await tapText('18 holes');
      const s18 = await shown();
      const want18 = COURSES.map((c) => `Your course handicap: ${chText(courseHandicap(idx, courseRating(c.id), par(c.id, range(18)), 18))}`);
      check(`${size} course select: the 18-hole course handicap on every course`, s18.length === COURSES.length && s18.every((x, i) => x.ch === want18[i]), { s18, want18 });
      await page.evaluate(() => { const c = document.querySelector('[data-qa="course-handicap"]'); if (c) c.scrollIntoView({ block: 'center' }); });
      await shot('setup-course-handicap-18');
      await tapText('9 holes');
      const s9 = await shown();
      const want9 = COURSES.map((c) => `Your course handicap for 9 holes: ${chText(courseHandicap(idx, courseRating(c.id), par(c.id, range(9)), 9))}`);
      check(`${size} course select: the 9-hole course handicap (front nine)`, s9.every((x, i) => x.ch === want9[i]), { s9, want9 });
      await tapText('3 holes');
      check(`${size} course select: no course handicap for 3 holes`, (await shown()).every((x) => x.ch === null));
      await tapText('9 holes');

      // A friend's plus handicap on their card; the challenge offers Gross and Net.
      await menu();
      await tapText('Friends');
      await waitFor(() => document.querySelector('[data-qa="friend"]'));
      const ben = await page.evaluate(() => { const c = [...document.querySelectorAll('[data-qa="friend"]')].find((x) => /BenG/.test(x.textContent)); return c ? c.innerText : null; });
      check(`${size} a friend's plus handicap shows as +1.2`, /Handicap \+1\.2/.test(ben || ''), ben);
      const ch = await page.evaluate(() => { const c = [...document.querySelectorAll('[data-qa="friend"]')].find((x) => /Ana_1/.test(x.textContent)); const b = c && [...c.querySelectorAll('button')].find((x) => x.textContent === 'Challenge'); if (!b) return null; b.scrollIntoView({ block: 'center' }); const q = b.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 }; });
      await tapAt(ch);
      await waitFor(() => /Challenge Ana_1/.test(document.querySelector('.screen:not(.off)').innerText));
      await tapText('Net');
      check(`${size} the challenge's Net is on when both of you have a handicap`, await page.evaluate(() => { const b = [...document.querySelectorAll('.screen:not(.off) button')].find((x) => x.textContent === 'Net'); return b && !b.disabled && b.getAttribute('aria-pressed') === 'true'; }));
      await shot('challenge-net');
      // Without your handicap, Net is off.
      await setHandicap([12.0]);
      await menu(); await tapText('Friends'); await waitFor(() => document.querySelector('[data-qa="friend"]'));
      await tapAt(await page.evaluate(() => { const c = [...document.querySelectorAll('[data-qa="friend"]')].find((x) => /Ana_1/.test(x.textContent)); const b = c && [...c.querySelectorAll('button')].find((x) => x.textContent === 'Challenge'); b.scrollIntoView({ block: 'center' }); const q = b.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 }; }));
      await waitFor(() => /Challenge Ana_1/.test(document.querySelector('.screen:not(.off)').innerText));
      check(`${size} without your handicap the challenge's Net is off`, await page.evaluate(() => { const b = [...document.querySelectorAll('.screen:not(.off) button')].find((x) => x.textContent === 'Net'); return b && b.disabled; }));
      await setHandicap(diffs);
    }

    if (parts.has('major')) {
      const wk = out.week;
      // The tile: course, attempts left of 3, time left.
      await menu();
      const tileOk = await waitFor((c) => { const t = document.querySelector('[data-qa="major-tile"]'); return t && t.textContent.includes(c) && /3 of 3 attempts left/.test(t.textContent) && /left$/.test(t.textContent.trim()); }, courseById(wk.course).name, 30000);
      const tile = await page.evaluate(() => document.querySelector('[data-qa="major-tile"]').innerText);
      check(`${size} the major tile shows ${courseById(wk.course).name}, 3 of 3 attempts left and the time left`, tileOk, tile);
      await page.evaluate(() => document.querySelector('[data-qa="major-tile"]').scrollIntoView({ block: 'center' }));
      await shot('menu-major-tile');
      // Titles were checked from last week's results (2nd: Top 3) and the week before (Played).
      const titles = await page.evaluate(() => window.__fw.app.save().majorTitles);
      check(`${size} titles from finished weeks: Top 3 once, Played once`, titles && titles.top3 === 1 && titles.played === 1 && titles.champion === 0, titles);
      // The major screen.
      await tapText('Weekly major', true);
      check(`${size} the major screen shows the week's course and conditions with Play on`, await waitFor((w) => { const t = document.querySelector('.screen:not(.off)').innerText; const b = [...document.querySelectorAll('.screen:not(.off) button')].find((x) => x.textContent === 'Play this week\'s round'); return t.includes(w) && /firmness/.test(t) && /pin set/.test(t) && b && !b.disabled; }, wk.week, 30000), (await screenText()).slice(0, 300));
      await shot('major');
      // The leaderboard.
      await tapText('Leaderboard');
      await waitFor(() => document.querySelectorAll('.screen:not(.off) .list .item').length > 0);
      const rows = () => page.evaluate(() => [...document.querySelectorAll('.screen:not(.off) .list .item')].map((r) => r.innerText.replace(/\s+/g, ' ').trim()));
      const ev = await rows();
      check(`${size} Everyone: this week's 7 rounds by gross then the earliest, with titles`, ev.length === 7 && /^1\. Tess_w ?Champion 69$/.test(ev[0]) && /^2\. BenG/.test(ev[1]) && /^3\. Pat_k/.test(ev[2]) && /Ana_1 ?Top 3/.test(ev.join('|')), ev);
      check(`${size} the board says you have no round yet and that scores are not cheat-proof`, /You have no round on this board yet/.test(await screenText()) && /not cheat-proof/.test(await screenText()));
      await shot('board-everyone');
      await tapText('Friends');
      await page.waitForTimeout(800);
      const fr = await rows();
      check(`${size} Friends: only your friends' rounds`, fr.length === 2 && /BenG/.test(fr[0]) && /Ana_1/.test(fr[1]), fr);
      await shot('board-friends');
      await tapText('Last week');
      await waitFor(() => /Your rank: 2nd/.test(document.querySelector('.screen:not(.off)').innerText));
      const lw = await rows();
      check(`${size} Last week: the top results with you 2nd`, lw.length === 6 && /^2\. Casey_9/.test(lw[1]) && /Your rank: 2nd/.test(await screenText()), lw);
      await page.evaluate(() => { const e = document.querySelector('.screen:not(.off) .item.mine'); if (e) e.scrollIntoView({ block: 'center' }); });
      await shot('board-last-week');
      // Finishing last week once: entries and no results, the next look fills the results.
      const fin = await page.evaluate(async (w) => {
        const fw = window.__fw, t = fw.app.demoCloud.fake.tables;
        t.fairway_major_results.splice(0, t.fairway_major_results.length, ...t.fairway_major_results.filter((r) => r.week !== w));
        const n0 = fw.app.demoCloud.fake.calls.filter((c) => /fairway_major_finalize/.test(c.path)).length;
        await fw.ui.screens.registry.major();
        for (let i = 0; i < 50 && !t.fairway_major_results.some((r) => r.week === w); i++) await new Promise((ok) => setTimeout(ok, 200));
        return { calls: fw.app.demoCloud.fake.calls.filter((c) => /fairway_major_finalize/.test(c.path)).length - n0, results: t.fairway_major_results.filter((r) => r.week === w).map((r) => `${r.place} ${r.display_name}`) };
      }, wk.last);
      check(`${size} last week with entries and no results is finished once on opening`, fin.calls === 1 && fin.results.length === 6 && fin.results[1] === '2 Casey_9', fin);
      // Titles and rewards: equip the Top 3 frame and banner; Profile wears them.
      await waitFor(() => [...document.querySelectorAll('.screen:not(.off) button')].some((b) => b.textContent === 'Titles and rewards'));
      await tapText('Titles and rewards');
      const tt = await screenText();
      check(`${size} titles: Top 3 1 week, Played 1 week, the others not yet`, /Top 3\s+1 week/.test(tt) && /Played\s+1 week/.test(tt) && /Champion\s+Not yet/.test(tt), tt.slice(0, 300));
      const locked = await page.evaluate(() => [...document.querySelectorAll('.screen:not(.off) .swatch')].map((b) => `${b.getAttribute('aria-label')}${b.disabled ? ' (off)' : ''}`));
      check(`${size} rewards: Top 3 and Played frames and banners unlocked, Champion and Top 10 locked`, locked.filter((x) => !/off/.test(x)).length === 4 && locked.length === 8, locked);
      const swatch = (label) => page.evaluate((l) => { const b = [...document.querySelectorAll('.screen:not(.off) .swatch')].find((x) => x.getAttribute('aria-label') === l && !x.disabled); if (!b) return null; b.scrollIntoView({ block: 'center' }); const q = b.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 }; }, label);
      const names = await page.evaluate(() => [...document.querySelectorAll('.screen:not(.off) .swatch')].filter((b) => !b.disabled).map((b) => b.getAttribute('aria-label')));
      await tapAt(await swatch(names[0]));
      await tapAt(await swatch((await page.evaluate(() => [...document.querySelectorAll('.screen:not(.off) .swatch')].filter((b) => !b.disabled).map((b) => b.getAttribute('aria-label'))))[2]));
      const eq = await page.evaluate(() => { const c = window.__fw.app.save().cosmetics; return { frame: c.frame, banner: c.banner }; });
      check(`${size} a frame and a banner can be worn`, !!eq.frame && !!eq.banner, eq);
      await shot('major-titles');
      await page.evaluate(() => window.__fw.ui.screens.registry.profile()); await page.waitForTimeout(500);
      const prof = await page.evaluate(() => ({ golfer: !!document.querySelector('.golfer[data-frame][data-banner]'), card: (document.querySelector('[data-qa="major-titles"]') || {}).innerText || '' }));
      check(`${size} Profile wears the frame and banner and shows the title`, prof.golfer && /Major title: Top 3/.test(prof.card), prof);
      await shot('profile-major');
      // Race a friend's major ghost: BenG has none, Ana_1 has one.
      await menu(); await tapText('Weekly major', true);
      await waitFor(() => [...document.querySelectorAll('.screen:not(.off) button')].some((b) => b.textContent === 'Race a friend\'s ghost' && !b.disabled), null, 30000);
      await tapText('Race a friend\'s ghost');
      await waitFor(() => document.querySelectorAll('.screen:not(.off) .list .item button').length >= 2);
      const raceBtn = (n) => page.evaluate((nm) => { const r = [...document.querySelectorAll('.screen:not(.off) .list .item')].find((x) => x.textContent.startsWith(nm)); const b = r && r.querySelector('button'); if (!b) return null; b.scrollIntoView({ block: 'center' }); const q = b.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 }; }, n);
      await tapAt(await raceBtn('BenG'));
      check(`${size} a friend without a major round this week gets a plain message`, await waitFor(() => /BenG has not saved a round in this week's major yet/.test(document.querySelector('.screen:not(.off)').innerText)));
      await shot('major-race');
      await tapAt(await raceBtn('Ana_1'));
      check(`${size} the major race starts on the week's course`, await waitFor((c) => window.__fw.game.state.round && window.__fw.game.state.round.courseId === c, wk.course, 120000));
      if ((await waitPhase(page, ['intro', 'aim'])) === 'intro') await clickSel(page, pointer, '.intro-skip');
      await waitPhase(page, 'aim');
      const rd = await page.evaluate(() => { const r = window.__fw.game.state.round; return { seed: r.seed, tod: r.tod, pins: r.pinSet, wind: r.windBand, firm: r.firm, holes: r.holes.length, major: window.__fw.app.isMajorRound(r), trails: window.__fw.app.world.ghostTrails.count() }; });
      const cond = majorConditions(wk.week);
      check(`${size} the major round plays the week's conditions over 18 holes with Ana_1's trails`, rd.major && rd.holes === 18 && rd.trails > 0 && cond.seed === rd.seed && cond.tod === rd.tod && cond.pins === rd.pins && cond.wind === rd.wind && cond.firm === rd.firm, { rd, cond });
      check(`${size} the lower third shows Ana_1's ghost score`, await waitFor(() => /Ana_1 \(ghost\)/.test((document.querySelector('.shotcard') || {}).textContent || ''), null, 15000));
      await page.screenshot({ path: path.join(outDir, `${size}-major-race-hole1.jpg`), type: 'jpeg', quality: 82 });
      await page.evaluate(() => window.__fw.game.quit());
      await page.waitForTimeout(800);
      check(`${size} a round quit before the end uses no attempt`, await page.evaluate((w) => !window.__fw.app.demoCloud.fake.tables.fairway_major_entries.some((e) => e.week === w && e.display_name === 'Casey_9'), wk.week));
      // Offline: the remembered week, with the note that a finished round waits on the device.
      await page.evaluate(() => window.__fw.app.demoCloud.fake.setOffline(true));
      await page.evaluate(() => window.__fw.ui.screens.registry.major());
      check(`${size} offline: the remembered week and a plain note`, await waitFor(() => /Offline: a finished round is saved here and sent when you are back online/.test(document.querySelector('.screen:not(.off)').innerText)));
      await shot('major-offline');
      // Offline with the remembered week over: a plain message, no play.
      await page.evaluate(() => { const k = 'fairway-next.majorweek'; const c = JSON.parse(localStorage.getItem(k)); localStorage.setItem(k, JSON.stringify({ ...c, at: c.at - (c.secondsLeft + 60) * 1000 })); });
      await page.evaluate(() => window.__fw.ui.screens.registry.major());
      check(`${size} offline after the week ended: a plain message`, await waitFor(() => /The major needs a connection to find this week's course/.test(document.querySelector('.screen:not(.off)').innerText)));
      await page.evaluate(() => window.__fw.app.demoCloud.fake.setOffline(false));
    }
  } catch (e) { check(`${size} ran without an exception`, false, e.message.split('\n')[0]); }
  check(`${size} no console errors`, errors.length === 0, errors.slice(0, 3).map((e) => e.text.slice(0, 200)));
  writeFileSync(path.join(outDir, 'social.json'), JSON.stringify(out, null, 1));
  await ctx.close();
}
await browser.close();
await server.close();
const failed = out.checks.filter((c) => !c.pass).length;
console.log(`${out.checks.length - failed} of ${out.checks.length} checks passed`);
process.exit(failed ? 1 : 0);
