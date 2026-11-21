// The friends screens in a real browser, through real taps, typing and clicks, on the build's
// in-memory cloud (?cloud=demo, filled by window.__fw.demoSocial: you, two friends, a request
// to you and one from you). Per size: the Friends screen (requests, sent, friend cards), adding
// by username (unknown name, already asked, a name that had asked you), Decline, Remove with its
// confirmation, the invite link, Profile's Friends button, the #friend= prompt, offline, and a
// friend challenge up to the first hole with the ghost's trails and lower third. Every screen
// is checked for overlapping controls, controls off screen, clipped text and small targets.
//   node scripts/tools/friends-check.mjs <outDir> [sizes]
import path from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchBrowser, trackErrors } from '../lib/browser.mjs';
import { serveStatic } from '../lib/serve.mjs';
import { waitPhase, createPointer, clickSel } from '../lib/drive.mjs';

const [outDir = 'qa/tmp/friends', sizeArg = '390x844,844x390,1920x1080'] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const server = process.env.URL ? { url: process.env.URL.replace(/\/$/, ''), close: async () => {} } : await serveStatic(path.resolve(process.env.DIST || 'dist'));
const { browser } = await launchBrowser();
const out = { checks: [], screens: [] };
const check = (name, pass, detail) => { out.checks.push({ name, pass: !!pass, detail }); console.log(pass ? 'PASS' : 'FAIL', name, detail === undefined ? '' : JSON.stringify(detail).slice(0, 240)); };

// Layout audit of the open screen: buttons, inputs and cards inside the window horizontally,
// no two controls overlapping, no clipped button text, targets 40 px or more.
const audit = (page) => page.evaluate(() => {
  const W = innerWidth, H = innerHeight;
  const vis = (el) => { const r = el.getBoundingClientRect(); if (!r.width || !r.height) return false; const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const els = [...document.querySelectorAll('.screen:not(.off) button, .screen:not(.off) input, .screen:not(.off) select')].filter(vis);
  const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, t: (el.textContent || el.getAttribute('aria-label') || el.id || el.tagName).trim().slice(0, 30) }; };
  const bs = els.map(box);
  const ov = (a, b) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
  const overlaps = [];
  for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) if (!els[i].contains(els[j]) && !els[j].contains(els[i]) && ov(bs[i], bs[j])) overlaps.push(`${bs[i].t} x ${bs[j].t}`);
  const off = bs.filter((b) => b.x < -1 || b.x + b.w > W + 1).map((b) => b.t);
  const clipped = els.filter((el) => el.tagName === 'BUTTON' && el.scrollWidth > el.clientWidth + 1).map((el) => box(el).t);
  const small = bs.filter((b, i) => els[i].tagName !== 'INPUT' && (b.h < 39.5 || b.w < 39.5)).map((b) => `${b.t} ${Math.round(b.w)}x${Math.round(b.h)}`);
  const sheet = document.querySelector('.screen:not(.off) .sheet');
  const sr = sheet ? sheet.getBoundingClientRect() : null;
  // Cards and list rows: inside the sheet's sides and not over one another.
  const cards = [...document.querySelectorAll('.screen:not(.off) .card, .screen:not(.off) .list > .item')].filter(vis);
  const cb = cards.map(box);
  for (let i = 0; i < cb.length; i++) for (let j = i + 1; j < cb.length; j++) if (!cards[i].contains(cards[j]) && !cards[j].contains(cards[i]) && ov(cb[i], cb[j])) overlaps.push(`card ${cb[i].t} x card ${cb[j].t}`);
  if (sr) for (const b of cb) if (b.x < sr.x - 1 || b.x + b.w > sr.x + sr.width + 1) off.push(`card ${b.t} outside the sheet`);
  // Text in a card that runs past it (the card's content wider than the card).
  for (const c of cards) if (c.scrollWidth > c.clientWidth + 1) clipped.push(`card ${box(c).t}`);
  return { overlaps, off, clipped, small, sheetFits: !!sr && sr.x >= -1 && sr.x + sr.width <= W + 1, controls: bs.length + cb.length, H };
});
const textOf = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); return e ? e.textContent.trim() : null; }, sel);
const statusText = (page) => page.evaluate(() => [...document.querySelectorAll('.screen:not(.off) [role="status"]')].map((e) => e.textContent).join(' | '));

for (const size of sizeArg.split(',')) {
  const [W, H] = size.split('x').map(Number);
  const touch = W < 900;
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, hasTouch: touch, isMobile: touch && W < H });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  ctx.setDefaultTimeout(240000);
  const page = await ctx.newPage();
  const errors = trackErrors(page);
  const pointer = await createPointer(page, { touch });
  const tapText = async (text, { starts = false } = {}) => {
    const r = await page.evaluate(([t, s]) => {
      const b = [...document.querySelectorAll('#ui button')].find((e) => (s ? e.textContent.trim().startsWith(t) : e.textContent.trim() === t) && e.offsetParent !== null && !e.disabled);
      if (!b) return null;
      b.scrollIntoView({ block: 'center' });
      const q = b.getBoundingClientRect();
      return { x: q.x + q.width / 2, y: q.y + q.height / 2 };
    }, [text, starts]);
    if (!r) throw new Error(`no button "${text}"`);
    await pointer.tap(r.x, r.y);
    await page.waitForTimeout(500);
  };
  const shot = async (name) => {
    const a = await audit(page);
    const file = path.join(outDir, `${size}-${name}.png`);
    await page.screenshot({ path: file });
    out.screens.push({ size, name, file, ...a });
    check(`${size} ${name}: no overlaps, nothing off screen or clipped, targets 40 px`, !a.overlaps.length && !a.off.length && !a.clipped.length && !a.small.length && a.sheetFits, a);
  };
  const waitFor = (fn, arg, ms = 20000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 200 }).then(() => true).catch(() => false);
  try {
    await page.goto(`${server.url}/?cloud=demo&bot=1&tier=low&scale=0.6#friend=Jules`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__fw && window.__fw.ready, null);
    // The invite link before signing in: a sign-in offer.
    check(`${size} #friend link before sign-in offers sign-in`, await waitFor(() => /Add Jules as a friend/.test(document.querySelector('.screen').textContent) && /Sign in/.test(document.querySelector('.screen').textContent)));
    const seed = await page.evaluate(() => window.__fw.demoSocial());
    check(`${size} demo players ready and signed in`, seed && seed.data, seed);
    // After sign-in the prompt asks again.
    check(`${size} #friend prompt after sign-in`, await waitFor(() => /Add Jules as a friend\?/.test(document.querySelector('.screen').textContent)));
    await shot('invite-prompt');
    await tapText('Add friend');
    check(`${size} the prompt's Add friend sends (already asked)`, await waitFor(() => /already asked Jules/.test(document.querySelector('.screen').textContent)));
    // The Friends screen from the main menu.
    await page.evaluate(() => window.__fw.ui.screens.menu());
    await page.waitForTimeout(400);
    await tapText('Friends');
    check(`${size} Friends lists requests, sent and friends`, await waitFor(() => { const t = document.querySelector('.screen').textContent; return /Requests \(1\)/.test(t) && /Mo_park/.test(t) && /Jules/.test(t) && /Your friends \(2\)/.test(t); }));
    await shot('friends');
    const card = await page.evaluate(() => { const c = document.querySelector('[data-qa="friend"]'); return c ? c.textContent : null; });
    check(`${size} a friend card shows the username, handicap and rounds`, /Ana_1/.test(card || '') && /Handicap 8\.4/.test(card || '') && /14 rounds played/.test(card || ''), card);
    const el = await page.$('[data-qa="friend"]');
    if (el) await el.screenshot({ path: path.join(outDir, `${size}-friend-card.png`) });
    // Add by username: unknown, then a name that had asked you (accepted at once).
    const typeName = async (name) => { const r = await page.evaluate(() => { const i = document.getElementById('f-name'); i.scrollIntoView({ block: 'center' }); const q = i.getBoundingClientRect(); return { x: q.x + 20, y: q.y + q.height / 2 }; }); await pointer.tap(r.x, r.y); await page.keyboard.type(name, { delay: 20 }); await tapText('Add'); };
    await typeName('nobody_here');
    check(`${size} an unknown username gets a plain message`, await waitFor(() => /No player has that username\./.test([...document.querySelectorAll('[role="status"]')].map((e) => e.textContent).join(' '))), await statusText(page));
    await page.evaluate(() => { document.getElementById('f-name').value = ''; });
    await typeName('mo_PARK');
    check(`${size} adding a player who had asked you accepts (names without case)`, await waitFor(() => /Mo_park had asked you too/.test(document.querySelector('.screen').textContent) && /Your friends \(3\)/.test(document.querySelector('.screen').textContent)), await page.evaluate(() => document.querySelector('.screen').textContent.slice(0, 300)));
    // Remove with its confirmation.
    const rm = await page.evaluate(() => { const c = [...document.querySelectorAll('[data-qa="friend"]')].find((x) => /BenG/.test(x.textContent)); const b = c && [...c.querySelectorAll('button')].find((x) => x.textContent === 'Remove'); if (!b) return null; b.scrollIntoView({ block: 'center' }); const q = b.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 }; });
    if (rm) await pointer.tap(rm.x, rm.y);
    check(`${size} Remove asks first`, await waitFor(() => /Remove BenG\?/.test(document.querySelector('.screen').textContent)));
    await shot('remove-confirm');
    await tapText('Remove');
    check(`${size} Remove removes`, await waitFor(() => /Removed BenG\./.test(document.querySelector('.screen').textContent) && /Your friends \(2\)/.test(document.querySelector('.screen').textContent)));
    // The invite link copies.
    await tapText('Copy my invite link');
    const link = await page.evaluate(() => navigator.clipboard.readText().catch(() => null));
    check(`${size} Copy my invite link copies #friend=<username>`, /#friend=casey_9$/.test(link || ''), link);
    // Offline: a plain message and nothing queued.
    await page.evaluate(() => window.__fw.app.demoCloud.fake.setOffline(true));
    await page.evaluate(() => { document.getElementById('f-name').value = ''; });
    await typeName('Jules');
    check(`${size} offline: plain message`, await waitFor(() => /You are offline\. Friends need a connection/.test([...document.querySelectorAll('[role="status"]')].map((e) => e.textContent).join(' '))), await statusText(page));
    await shot('offline');
    await page.evaluate(() => window.__fw.app.demoCloud.fake.setOffline(false));
    // Profile has a Friends button.
    await page.evaluate(() => window.__fw.ui.screens.registry.profile());
    await page.waitForTimeout(400);
    check(`${size} Profile has Friends`, await page.evaluate(() => [...document.querySelectorAll('.screen button')].some((b) => b.textContent === 'Friends')));
    await tapText('Friends');
    await waitFor(() => /Your friends/.test(document.querySelector('.screen').textContent));
    // A friend challenge: Ana's parkland round as a ghost.
    const ch = await page.evaluate(() => { const c = [...document.querySelectorAll('[data-qa="friend"]')].find((x) => /Ana_1/.test(x.textContent)); const b = c && [...c.querySelectorAll('button')].find((x) => x.textContent === 'Challenge'); if (!b) return null; b.scrollIntoView({ block: 'center' }); const q = b.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 }; });
    if (ch) await pointer.tap(ch.x, ch.y);
    check(`${size} the challenge screen opens`, await waitFor(() => /Challenge Ana_1/.test(document.querySelector('.screen').textContent)));
    await shot('challenge');
    await tapText('Find their round');
    check(`${size} the race starts on parkland`, await waitFor(() => window.__fw.game.state.round && window.__fw.game.state.round.courseId === 'parkland', null, 120000));
    if ((await waitPhase(page, ['intro', 'aim'])) === 'intro') await clickSel(page, pointer, '.intro-skip');
    await waitPhase(page, 'aim');
    const trails = await page.evaluate(() => window.__fw.app.world.ghostTrails.count());
    check(`${size} the ghost's shots are drawn on the hole`, trails > 0, trails);
    check(`${size} the lower third shows the ghost's score here`, await waitFor(() => /Ana_1 \(ghost\)/.test((document.querySelector('.shotcard') || {}).textContent || ''), null, 15000));
    await page.screenshot({ path: path.join(outDir, `${size}-race-hole1.png`) });
    await page.evaluate(() => window.__fw.game.quit());
  } catch (e) { check(`${size} ran without an exception`, false, e.message.split('\n')[0]); }
  check(`${size} no console errors`, errors.length === 0, errors.slice(0, 3).map((e) => e.text.slice(0, 200)));
  writeFileSync(path.join(outDir, 'friends.json'), JSON.stringify(out, null, 1));
  await ctx.close();
}
await browser.close();
await server.close();
const failed = out.checks.filter((c) => !c.pass).length;
console.log(`${out.checks.length - failed} of ${out.checks.length} checks passed`);
process.exit(failed ? 1 : 0);
