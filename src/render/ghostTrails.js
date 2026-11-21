// A friend's ghost on the hole in play: each of their shots as a thin translucent tube in its
// own color (violet, unlike any ball trail or tracer), from where it started through its saved
// flight points to where it stopped, with a small marker where it came to rest. Built when a
// hole starts, cleared when it ends. Shots saved without flight points (a long round's later
// holes) are drawn as a low arc, putts along the ground.
import * as THREE from 'three';

export const GHOST_COLOR = 0xc28dff;

export function createGhostTrails() {
  const group = new THREE.Group();
  group.name = 'ghostTrails';
  // Per-vertex alpha: each trail fades in over its first 12 m, so the start of a shot played
  // from the same spot as yours (the tee) does not sit over your ball and aim.
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, transparent: true, opacity: 1, depthWrite: false });
  const ghostRgb = new THREE.Color(GHOST_COLOR);
  function fadeIn(geo, len, radial = 6) {
    const pos = geo.attributes.position, n = pos.count, ring = radial + 1, rings = n / ring;
    const col = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const along = (Math.floor(i / ring) / Math.max(1, rings - 1)) * len;
      const a = 0.5 * Math.min(1, Math.max(0, (along - 2) / 10));
      col.set([ghostRgb.r, ghostRgb.g, ghostRgb.b, a], i * 4);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
    return geo;
  }
  const dotMat = new THREE.MeshBasicMaterial({ color: GHOST_COLOR, transparent: true, opacity: 0.8, depthWrite: false });
  const dotGeo = new THREE.SphereGeometry(0.22, 12, 8);
  let meshes = [];
  const trails = {
    group,
    count: () => meshes.length,
    clear() {
      for (const m of meshes) { group.remove(m); if (m.geometry !== dotGeo) m.geometry.dispose(); }
      meshes = [];
    },
    // shots: the ghost's shots on this hole (game/ghost.js, decoded), heightAt(x, z) the ground.
    show(shots, heightAt) {
      trails.clear();
      for (const s of shots || []) {
        const putt = s.club === 'PT';
        const y0 = heightAt(s.from.x, s.from.z) + 0.05, y1 = heightAt(s.end.x, s.end.z) + 0.05;
        const pts = [new THREE.Vector3(s.from.x, y0, s.from.z)];
        // Never below the ground (positions are saved in 0.1 m steps).
        if (s.points.length) for (const p of s.points) { const g = heightAt(p.x, p.z) + 0.05; pts.push(new THREE.Vector3(p.x, putt ? g : Math.max(p.y, g), p.z)); }
        else if (!putt) {
          // No saved flight: a low arc a tenth of the shot's length high.
          const d = Math.hypot(s.end.x - s.from.x, s.end.z - s.from.z);
          for (const f of [0.25, 0.5, 0.75]) pts.push(new THREE.Vector3(s.from.x + (s.end.x - s.from.x) * f, y0 + (y1 - y0) * f + d * 0.1 * 4 * f * (1 - f), s.from.z + (s.end.z - s.from.z) * f));
        }
        pts.push(new THREE.Vector3(s.end.x, y1, s.end.z));
        if (pts.length < 2 || pts[0].distanceTo(pts[pts.length - 1]) < 0.05) continue;
        const len = pts.reduce((a, p, i) => (i ? a + p.distanceTo(pts[i - 1]) : 0), 0);
        const curve = new THREE.CatmullRomCurve3(pts);
        const radius = putt ? 0.035 : Math.min(0.16, Math.max(0.05, len * 0.0007));
        const tube = new THREE.Mesh(fadeIn(new THREE.TubeGeometry(curve, Math.min(64, Math.max(8, Math.round(len / 4))), radius, 6, false), len), mat);
        tube.renderOrder = 4; tube.frustumCulled = false;
        group.add(tube); meshes.push(tube);
        const dot = new THREE.Mesh(dotGeo, dotMat);
        dot.position.set(s.end.x, y1 + 0.1, s.end.z);
        if (putt) dot.scale.setScalar(0.5);
        group.add(dot); meshes.push(dot);
      }
    },
    unloadHole() { trails.clear(); },
    dispose() { trails.clear(); mat.dispose(); dotMat.dispose(); dotGeo.dispose(); },
  };
  return trails;
}
