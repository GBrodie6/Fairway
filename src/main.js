// Fairway Next entry point.
import { createEngine } from './render/engine.js';
import { createWorld } from './render/world.js';
import { createAssets } from './render/assets.js';
import { createLoop } from './core/loop.js';
import { loadSettings, readUrlParams } from './core/settings.js';
import { detectTier, readCaps, withShadows, tierById, tierKey, fpsCapValue, isDesktopGpu, otherHolesOn } from './core/quality.js';
import { COURSE_IDS } from './course/courses.js';
import { TOD_ORDER } from './render/timeOfDay.js';
import { createDebugOverlay } from './ui/debug.js';
import { runBench, loadBench } from './render/bench.js';
import { installHooks } from './tools/hooks.js';
import { createGame } from './game/controller.js';
import { createUI } from './ui/ui.js';
import { installMenus } from './ui/menus.js';
import { installAccount } from './ui/account.js';
import { installGear } from './ui/gearScreen.js';
import { installRange } from './ui/rangeUi.js';
import { installCampaign } from './ui/campaignUi.js';
import { installFun } from './ui/funUi.js';
import { installBroadcast } from './ui/broadcastUi.js';
import { installPros } from './ui/prosUi.js';
import { installProfile } from './ui/profileUi.js';
import { installLevels } from './ui/levelsUi.js';
import { installControls } from './ui/controlsUi.js';
import { installSocial } from './ui/socialUi.js';
import { installHandicap } from './ui/handicapUi.js';
import { installMajor } from './ui/majorUi.js';
import { createAudio } from './audio/audio.js';
import { saveSettings } from './core/settings.js';

async function boot() {
  const params = readUrlParams();
  const settings = loadSettings();
  const view = document.getElementById('view');
  const ui = document.getElementById('ui');
  const bootEl = document.getElementById('boot');

  // Resolution scale: the URL's (QA runs) or the setting's.
  const engine = createEngine({ container: view, tierId: 'low', renderScale: params.scale || settings.renderScale || 1, lowLatency: settings.vsync === 'off' });
  const caps = readCaps(engine.renderer.getContext());
  // A desktop GPU (a dedicated card, Apple silicon, a strong integrated GPU) starts on High or
  // Ultra; the Settings choice overrides it.
  caps.desktopGpu = isDesktopGpu(caps);
  const autoTier = detectTier(caps);
  const wantTier = () => params.tier || (settings.tier !== 'auto' ? settings.tier : autoTier);
  // The other holes around the one in play (render/scenery.js): the setting, or the URL for QA.
  const wantScenery = (tierId) => (params.scenery !== undefined ? params.scenery : otherHolesOn(settings.otherHoles, tierId));
  engine.setTier(wantTier(), settings.shadowQuality);

  const loop = createLoop({ timescale: params.timescale || 1 });
  const assets = createAssets(params.noassets ? { enabled: false } : {});
  const app = { engine, loop, params, settings, caps, assets, world: null, debug: null, autoTier };
  app.saveSettings = () => saveSettings(settings);

  const courseId = COURSE_IDS.includes(params.course) ? params.course : COURSE_IDS[0];
  const todId = TOD_ORDER.includes(params.tod) ? params.tod : 'morning';
  app.world = createWorld(engine, { courseId, todId, hole: params.hole || 1, assets, otherHoles: wantScenery(engine.tier.id) });
  engine.listeners.resize.add(() => app.world && app.world.resize());

  app.setTimeOfDay = async (id) => { app.world.setTimeOfDay(id); };
  app.setCourse = async (id, hole = 1) => { await app.world.loadHole(id, hole); };
  // A tier change rebuilds the world: shadow cascades, material variants, and instance
  // counts are all baked into it.
  // Showing the other holes changes the ground around the hole too, so it rebuilds the world.
  app.setTier = async (id, shadows = settings.shadowQuality) => {
    const scenery = wantScenery(id);
    if (tierKey(withShadows(tierById(id), shadows)) === tierKey(engine.tier) && scenery === app.world.otherHoles) return;
    const prev = app.world;
    engine.setTier(id, shadows);
    const next = createWorld(engine, { courseId: prev.courseId, todId: prev.todId, hole: prev.hole, assets, otherHoles: scenery });
    if (prev.wind) next.wind = { ...prev.wind };
    await next.loadHole(prev.courseId, prev.hole);
    app.world = next;
    prev.dispose();
    for (const fn of app.onWorld || []) fn(next);
  };

  // Settings, Graphics: the tier, shadow quality, resolution scale and frame rate cap.
  app.applyGraphics = async () => {
    if (!params.scale && Math.abs(engine.renderScale - settings.renderScale) > 1e-6) engine.setRenderScale(settings.renderScale);
    loop.setMaxFps(fpsCapValue(settings.fpsCap));
    await app.setTier(wantTier(), settings.shadowQuality);
  };
  loop.setMaxFps(fpsCapValue(settings.fpsCap));

  await app.world.loadHole(courseId, params.hole || 1);

  app.game = createGame(app);
  app.onWorld = [() => { app.game.onWorldChanged(); if (app.ui) app.ui.applySettings(); }];
  app.audio = createAudio(settings);
  app.ui = createUI(app);
  installMenus(app, app.ui);
  installAccount(app, app.ui);
  installGear(app, app.ui);
  installRange(app, app.ui);
  installCampaign(app, app.ui);
  installFun(app, app.ui);
  installBroadcast(app, app.ui);
  installPros(app, app.ui);
  installProfile(app, app.ui);
  installLevels(app, app.ui);
  installControls(app, app.ui);
  installHandicap(app, app.ui);
  installSocial(app, app.ui);
  installMajor(app, app.ui);
  app.audio.attach(app.game, () => app.world);
  // Browsers only allow audio after a user gesture.
  for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, () => app.audio.unlock(), { passive: true });
  app.ui.applySettings();

  // Order matters: the game advances the ball, the rig follows it, the world animates, then
  // the HUD reads the settled state and the frame renders.
  loop.add('game', (dt) => app.game.update(dt));
  loop.add('camera', (dt) => { if (app.world.rig.enabled) app.world.rig.update(dt); });
  loop.add('world', (dt, t) => app.world.update(dt, t));
  loop.add('ui', (dt) => app.ui.update(dt));
  loop.add('audio', (dt) => app.audio.update(dt, app.world, app.game));
  loop.add('render', (dt, t, realDt) => engine.render(app.world.scene, app.world.camera, t, realDt));
  // Frame time by tier at 1080p and 1440p (the ?debug overlay; ?debug&bench runs it on load).
  app.bench = async (opts) => { app.benchResult = await runBench(app, opts); return app.benchResult; };
  app.benchResult = loadBench();
  if (params.debug) {
    app.debug = createDebugOverlay(ui, { engine, loop, app, getExtra: () => `terrain build ${app.world.buildMs.toFixed(0)} ms  terrain tris ${(app.world.terrainView.triangles / 1000).toFixed(0)}k\ntrees ${app.world.vegetation.counts.trees} (lod0 ${app.world.vegetation.drawn.lod0} lod1 ${app.world.vegetation.drawn.lod1} impostor ${app.world.vegetation.drawn.impostor})  plants ${app.world.vegetation.drawn.small}/${app.world.vegetation.counts.plants}  veg tris ${(app.world.vegetation.triangles / 1000).toFixed(0)}k\n  assets ${(assets.stats.bytes / 1048576).toFixed(1)} MB in ${assets.stats.requests} req` });
    loop.add('debug', (dt, t, realDt) => app.debug.update(realDt), { profile: false });
  }

  const fw = installHooks(app);
  loop.start();
  // Two frames so the first real image is on screen before the boot veil lifts.
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  bootEl.classList.add('hide');
  fw.readyAt = performance.now();
  fw.ready = true;
  // A round can start straight from the URL (used by the QA bot and for shared links),
  // otherwise the main menu shows over the course.
  if (params.mode) await app.ui.screens.startQuick({ courseId, mode: params.mode, holes: params.holes || 9, startHole: params.hole || 1, tod: todId, seed: params.seed });
  else if (!app.openChallengeFromHash()) { app.ui.screens.menu(); openLevelFromHash(app); app.openFriendFromHash(); }
  // Offline support: the service worker precaches the app shell and caches assets as they are
  // used. Not in QA runs, so every run measures a cold network load.
  if ('serviceWorker' in navigator && import.meta.env.PROD && !params.smoke && !params.bot && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('[fairway] service worker not registered:', e && e.message));
  }
  // A challenge link pasted into an open tab only changes the hash.
  window.addEventListener('hashchange', () => { if (!app.game.state.round && !app.openChallengeFromHash() && !app.openFriendFromHash()) openLevelFromHash(app); });
  // The heavy assets arrive after first paint.
  app.world.whenSettled().then(() => {
    fw.settled = true;
    if (params.debug && params.bench && app.debug) app.debug.runBench();
  });
}

// A shared community hole: #level=<id>.
function openLevelFromHash(app) {
  const m = /(?:^#|&)level=([0-9a-fA-F-]{36})/.exec(location.hash || '');
  if (m && app.openLevelLink) app.openLevelLink(m[1].toLowerCase());
}

boot().catch((err) => {
  console.error('[fairway] boot failed:', err);
  const msg = document.getElementById('boot-msg');
  if (msg) msg.textContent = 'Something went wrong while starting. Please reload.';
});
