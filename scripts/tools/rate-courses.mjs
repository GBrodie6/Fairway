// Course scratch ratings for the handicap (data/courseRatings.js): the mean 18-hole strokes of
// the balance runs' skilled baseline golfer (skill 0.9, Common clubs, standard setting, each
// course's own wind and real lies) over many rounds per course. Round i uses the same seeds on
// every course. Prints the ratings with a 95 percent interval and writes qa/proof/handicap/.
//   node scripts/tools/rate-courses.mjs [rounds=400] [workers=4]
import { Worker } from 'node:worker_threads';
import { mkdirSync, writeFileSync } from 'node:fs';
import { COURSE_IDS, courseById } from '../../src/course/courses.js';

const N = Number(process.argv[2] || 400), W = Number(process.argv[3] || 4), SKILL = 0.9;
const t0 = Date.now();
const out = { method: `Mean 18-hole strokes of the balance runs' skilled baseline golfer (skill ${SKILL}, Common clubs, standard setting, no archetype perks) in normal conditions (each course's own wind, real lies), ${N} rounds per course, round i with the same seeds on every course; rating rounded to 0.1.`, rounds: N, skill: SKILL, courses: {} };
for (const id of COURSE_IDS) {
  const idx = Array.from({ length: N }, (_, i) => i);
  const parts = Array.from({ length: W }, (_, w) => idx.filter((i) => i % W === w));
  const res = (await Promise.all(parts.map((rounds) => new Promise((ok, bad) => {
    const wk = new Worker(new URL('./rate-worker.mjs', import.meta.url), { workerData: { courseId: id, rounds, skill: SKILL } });
    wk.on('message', (m) => { if (m.done) ok(m.done); });
    wk.on('error', bad);
  })))).flat();
  const s = res.map((r) => r.strokes);
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  const sd = Math.sqrt(s.reduce((a, b) => a + (b - mean) ** 2, 0) / (s.length - 1));
  const par = courseById(id).pars.reduce((a, b) => a + b, 0);
  out.courses[id] = { par, mean: +mean.toFixed(3), sd: +sd.toFixed(2), ci95: [+(mean - 1.96 * sd / Math.sqrt(s.length)).toFixed(2), +(mean + 1.96 * sd / Math.sqrt(s.length)).toFixed(2)], rating: Math.round(mean * 10) / 10 };
  console.log(`${id}: par ${par}, rating ${out.courses[id].rating} (mean ${mean.toFixed(2)}, sd ${sd.toFixed(2)}, 95% ${out.courses[id].ci95.join(' to ')}), ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
mkdirSync('qa/proof/handicap', { recursive: true });
writeFileSync('qa/proof/handicap/ratings.json', JSON.stringify(out, null, 1));
