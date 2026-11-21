// Worker for rate-courses.mjs: plays full 18-hole rounds on one course with the balance runs'
// skilled baseline golfer (scripts/sim/worker.mjs, the "skilled" swing: skill 0.9, Common
// clubs, standard setting, no archetype) in normal conditions (the course's own wind and the
// real lies), and posts the strokes of each round.
import { parentPort, workerData } from 'node:worker_threads';
import { courseById } from '../../src/course/courses.js';
import { getHole } from '../../src/course/layout.js';
import { buildTerrain } from '../../src/course/terrain.js';
import { createRng } from '../../src/core/rng.js';
import { createWind, rollWind } from '../../src/physics/wind.js';
import { playHoleGolfer } from '../../src/game/simGolfer.js';
import { golferProfile, newGolfer } from '../../src/game/campaign.js';

const { courseId, rounds, skill } = workerData;
const course = courseById(courseId);
const terrains = Array.from({ length: 18 }, (_, i) => buildTerrain(course, getHole(course, i)));
const g = newGolfer(null, 0);
const golfer = { profile: golferProfile(g), perks: () => ({}), gearFor: () => ({ rarity: 'common' }), setting: 'standard' };
const out = [];
for (const i of rounds) {
  const seed = (i * 7919 + 17) >>> 0;
  const rng = createRng(seed), strikeRng = createRng((seed ^ 0x9e3779b9) >>> 0);
  let strokes = 0;
  for (let h = 0; h < 18; h++) {
    const wind = createWind(rollWind(createRng((seed * 31 + h * 977) >>> 0), course.wind));
    const r = playHoleGolfer(terrains[h], { ...golfer, skill, rng, strikeRng, windAt: (tt, hh, o) => wind.sample(tt, hh, o), lies: null });
    strokes += r.strokes;
  }
  out.push({ round: i, strokes });
}
parentPort.postMessage({ done: out });
