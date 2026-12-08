import * as THREE from 'three';
import { makeGlowTexture } from './sky.js';

// Strikes are scheduled by the weather simulation (sim/weather.js); this module
// only draws them. Each strike is a jagged bolt hanging from the cloud deck plus
// an additive flash sprite, so a storm reads from ground level as nearby flashes
// and from orbit as pinpricks of light on the cloud cover.
const SEGS = 8;
const STRIKES = 8;
export const STRIKE_RADIUS = 1.002; // just above sea level
const frac = (v) => v - Math.floor(v);
// Deterministic per-strike jitter (no Math.random in the render path).
const hash = (a, b) => frac(Math.sin(a * 127.1 + b * 311.7) * 43758.5453);

export function createLightning(scene, maxRadius) {
  const positions = new Float32Array(STRIKES * SEGS * 2 * 3);
  const geo = new THREE.BufferGeometry();
  const attr = new THREE.BufferAttribute(positions, 3);
  attr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', attr);
  geo.setDrawRange(0, 0);

  const bolts = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
    color: 0xd8e6ff, transparent: true, opacity: 0.9,
    depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  bolts.frustumCulled = false;
  bolts.renderOrder = 6;
  scene.add(bolts);

  const glowTex = makeGlowTexture();
  const glows = [];
  for (let i = 0; i < STRIKES; i++) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, color: 0xdbe8ff, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    sprite.visible = false;
    sprite.renderOrder = 7;
    scene.add(sprite);
    glows.push(sprite);
  }

  const dir = new THREE.Vector3();
  const tan = new THREE.Vector3();
  const bit = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  const SIDE = new THREE.Vector3(1, 0, 0);
  const rTop = maxRadius * 1.14; // cloud deck

  function update(strikes) {
    let v = 0;
    const count = Math.min(strikes.length, STRIKES);
    for (let k = 0; k < count; k++) {
      const s = strikes[k];
      const glow = glows[k];
      if (!s.active) { glow.visible = false; continue; }

      const life01 = s.age / s.life;
      const fade = Math.max(0, 1 - Math.abs(life01 * 2 - 1)); // 0 -> 1 -> 0
      const flicker = 0.55 + 0.45 * Math.sin(s.age * 90 + s.seed);

      dir.copy(s.dir);
      tan.crossVectors(dir, Math.abs(dir.y) > 0.9 ? SIDE : UP).normalize();
      bit.crossVectors(dir, tan);

      let ax = 0, ay = 0;
      let px = 0, py = 0, pz = 0;
      for (let i = 0; i <= SEGS; i++) {
        const t = i / SEGS;
        const taper = Math.sin(Math.PI * t); // anchored at both ends
        ax += (hash(s.seed, i) - 0.5) * 0.05;
        ay += (hash(s.seed + 17, i) - 0.5) * 0.05;
        const r = rTop + (STRIKE_RADIUS - rTop) * t;
        const latA = ax * taper;
        const latB = ay * taper;
        const x = dir.x * r + tan.x * latA + bit.x * latB;
        const y = dir.y * r + tan.y * latA + bit.y * latB;
        const z = dir.z * r + tan.z * latA + bit.z * latB;
        if (i > 0) {
          const o = v * 3;
          positions[o] = px; positions[o + 1] = py; positions[o + 2] = pz;
          positions[o + 3] = x; positions[o + 4] = y; positions[o + 5] = z;
          v += 2;
        }
        px = x; py = y; pz = z;
      }

      glow.visible = true;
      glow.position.copy(dir).multiplyScalar(STRIKE_RADIUS + 0.012);
      glow.scale.setScalar(0.2 + 0.16 * flicker);
      glow.material.opacity = fade * fade * 0.85;
    }
    for (let k = count; k < glows.length; k++) glows[k].visible = false;

    geo.setDrawRange(0, v);
    if (v > 0) attr.needsUpdate = true;
  }

  return { update };
}
