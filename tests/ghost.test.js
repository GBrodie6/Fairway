import { describe, it, expect } from 'vitest';
import { buildGhost, validateGhost, encodeShot, samplePoints, ghostBytes, createGhostRecorder, ghostThrough, GHOST_MAX_BYTES } from '../src/game/ghost.js';

// A shot's simulated points: a parabola from (x0, z0) to (x1, z1) over 4 s, [t, x, y, z] rows.
function flight(x0, z0, x1, z1, apex = 30, rows = 240) {
  const p = new Float32Array(rows * 4);
  for (let i = 0; i < rows; i++) {
    const f = i / (rows - 1);
    p.set([f * 4, x0 + (x1 - x0) * f, 10 + apex * 4 * f * (1 - f), z0 + (z1 - z0) * f], i * 4);
  }
  return p;
}
const shot = (club, x0, z0, x1, z1) => ({ club, from: { x: x0, z: z0 }, end: { x: x1, z: z1 }, points: flight(x0, z0, x1, z1) });
const round = (strokesPerHole, holes = 18) => ({
  course: 'parkland', seed: 12345, tod: 'morning', wind: null, pins: 0, firm: null,
  holes: Array.from({ length: holes }, (_, h) => ({ h, s: strokesPerHole, shots: Array.from({ length: strokesPerHole }, (_, k) => shot(k === strokesPerHole - 1 ? 'PT' : 'I7', -2.37 * k, -150.21 * k, 3.1, -150.21 * (k + 1))) })),
});

describe('ghosts', () => {
  it('samples 8 points between launch and rest and quantizes to 0.1 m', () => {
    const p = samplePoints(flight(0, 0, 0, -200), 8);
    expect(p.length).toBe(24);
    expect(p[2]).toBeLessThan(0); // z moving down the hole
    const e = encodeShot(shot('DR', 1.234, -0.06, 5.55, -230.04));
    expect(e.slice(0, 5)).toEqual(['DR', 12, -1, 56, -2300]);
    expect(e.length).toBe(5 + 24);
    expect(e.slice(1).every(Number.isInteger)).toBe(true);
  });

  it('a normal round keeps full detail under 20 KB and round-trips', () => {
    const g = buildGhost(round(4));
    expect(g.bytes).toBeLessThan(GHOST_MAX_BYTES);
    expect(g.detail.every((d) => d === 8)).toBe(true);
    const v = validateGhost(JSON.parse(JSON.stringify(g.data)));
    expect(v.ok).toBe(true);
    expect(v.ghost.gross).toBe(72);
    expect(v.ghost.holes[0].shots[0].points.length).toBe(8);
    expect(v.ghost.holes[3].shots[1].from).toEqual({ x: -2.4, z: -150.2 });
  });

  it('a very long round drops detail on the later holes first and still fits', () => {
    const g = buildGhost(round(12));
    expect(g.bytes).toBeLessThanOrEqual(GHOST_MAX_BYTES);
    expect(g.detail[0]).toBe(8);
    expect(g.detail[17]).toBeLessThan(8);
    // Detail never increases toward the end of the round.
    for (let i = 1; i < 18; i++) expect(g.detail[i]).toBeLessThanOrEqual(g.detail[i - 1]);
    expect(validateGhost(g.data).ok).toBe(true);
    expect(ghostBytes(g.data)).toBe(g.bytes);
  });

  it('rejects malformed or oversized data', () => {
    const good = buildGhost(round(4)).data;
    const bad = (patch) => validateGhost({ ...JSON.parse(JSON.stringify(good)), ...patch }).ok;
    expect(bad({ v: 2 })).toBe(false);
    expect(bad({ course: 'Park<script>' })).toBe(false);
    expect(bad({ tod: 'noon' })).toBe(false);
    expect(bad({ gross: 71 })).toBe(false);
    expect(bad({ wind: 'gale' })).toBe(false);
    expect(bad({ firm: 3 })).toBe(false);
    const h = JSON.parse(JSON.stringify(good));
    h.holes[0].shots[0][0] = 'XX';
    expect(validateGhost(h).ok).toBe(false);
    const big = JSON.parse(JSON.stringify(good));
    big.holes[0].shots.push(...Array.from({ length: 20 }, () => big.holes[0].shots[0]));
    expect(validateGhost(big).ok).toBe(false);
    expect(validateGhost(null).ok).toBe(false);
    expect(validateGhost('text').ok).toBe(false);
  });

  it('the recorder keeps player 0 shots per hole and undoes a mulligan', () => {
    const r = createGhostRecorder();
    const rec = (player, club) => ({ player, club: { id: club }, from: { x: 0, z: 0 }, result: { end: { x: 1, z: -100 }, points: flight(0, 0, 1, -100) } });
    r.shot(rec(0, 'DR')); r.shot(rec(1, 'DR')); r.shot(rec(0, 'I7'));
    r.mulligan(); r.shot(rec(0, 'I8')); r.shot(rec(0, 'PT'));
    r.holeDone(0, 3);
    expect(r.holes()).toHaveLength(1);
    expect(r.holes()[0].shots.map((s) => s.club)).toEqual(['DR', 'I8', 'PT']);
    expect(r.holes()[0].s).toBe(3);
    const ghost = validateGhost(buildGhost({ course: 'links', seed: 1, tod: 'dusk', holes: r.holes() }).data).ghost;
    expect(ghostThrough(ghost, [0, 1], [4, 5])).toEqual({ strokes: 3, toPar: -1, played: 1 });
  });
});
