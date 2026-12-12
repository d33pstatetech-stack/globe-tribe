import * as THREE from 'three';
import { makeGlowTexture } from './sky.js';

// Strikes are scheduled by the weather simulation (sim/weather.js); this module
// only draws them. Each strike is a jagged bolt hanging from the cloud deck, an
// additive flash sprite at the surface, and a wider glow on the cloud tops. The
// bolt is hidden by the cloud veil from orbit, so the cloud-top glow is what
// reads as lightning up there.
const SEGS = 8;
const STRIKES = 8;
export const STRIKE_RADIUS = 1.002; // just above sea level
const frac = (v) => v - Math.floor(v);
// Deterministic per-strike jitter (no Math.random in the render path).
const hash = (a, b) => frac(Math.sin(a * 127.1 + b * 311.7) * 43758.5453);

// A strike can only whiten what it lights, so it has less room to show in pale
// rain haze than in a dark storm. Lighter haze gets a bigger cloud-top glow:
// 1 at storm haze, up to 1.45 at rain haze. The two ends are the linear
// luminance of the haze colours in WEATHER (0x5d6b82 and 0x9fb0c4), so the glow
// grows in step with how pale the haze has become.
const HAZE_DARK = 0.145;
const HAZE_LIGHT = 0.422;
function orbitalFlashGain(cloudCol) {
  const lin = cloudCol.r * 0.3 + cloudCol.g * 0.59 + cloudCol.b * 0.11;
  const pale = Math.min(1, Math.max(0, (lin - HAZE_DARK) / (HAZE_LIGHT - HAZE_DARK)));
  return 1 + pale * 0.45;
}

export function createLightning(scene, maxRadius) {
  const positions = new Float32Array(STRIKES * SEGS * 2 * 3);
  const geo = new THREE.BufferGeometry();
  const attr = new THREE.BufferAttribute(positions, 3);
  attr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', attr);
  geo.setDrawRange(0, 0);

  const boltMat = new THREE.LineBasicMaterial({
    color: 0xd8e6ff, transparent: true, opacity: 0.9,
    depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const bolts = new THREE.LineSegments(geo, boltMat);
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

  // Cloud-top glow: sits above the cloud deck and the high veil, so it stays
  // visible when the camera is pulled back to orbit and the bolt is not.
  const cloudTopR = maxRadius * 1.065;
  const topGlows = [];
  for (let i = 0; i < STRIKES; i++) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, color: 0xdfeaff, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    sprite.visible = false;
    sprite.renderOrder = 8;
    scene.add(sprite);
    topGlows.push(sprite);
  }

  const dir = new THREE.Vector3();
  const tan = new THREE.Vector3();
  const bit = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  const SIDE = new THREE.Vector3(1, 0, 0);
  const rTop = maxRadius * 1.14; // cloud deck

  // spaceT: 0 at ground level, 1 at full orbital pull-back. The cloud-top glow
  // grows and brightens with it, because the bolt under the clouds shrinks.
  // cloudCol: the current cloud colour, which sets how hard a flash must push
  // to stand out of the haze.
  function update(strikes, spaceT = 0, cloudCol = null) {
    const flashGain = cloudCol ? orbitalFlashGain(cloudCol) : 1;
    // Up close the jagged bolt is the strike. From orbit it is hidden by the
    // cloud deck, and a thin line over the disc reads as a scratch, so it fades
    // away and the cloud-top glow and the lit veil carry the flash instead.
    boltMat.opacity = 0.9 * (1 - Math.min(1, spaceT * 1.6));
    bolts.visible = boltMat.opacity > 0.02;
    let v = 0;
    const count = Math.min(strikes.length, STRIKES);
    for (let k = 0; k < count; k++) {
      const s = strikes[k];
      const glow = glows[k];
      const top = topGlows[k];
      if (!s.active) { glow.visible = false; top.visible = false; continue; }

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

      // The surface glows stay ground-sized: from orbit the cloud veil covers
      // them and the cloud-top glow below carries the strike.
      glow.visible = true;
      glow.position.copy(dir).multiplyScalar(STRIKE_RADIUS + 0.012);
      glow.scale.setScalar(0.2 + 0.16 * flicker);
      glow.material.opacity = fade * fade * 0.85;

      // Light spilling onto the cloud tops above the strike. Kept faint at
      // ground level so it reads as sky glow, not a floating ball.
      const orbit = spaceT * flashGain;
      top.visible = true;
      top.position.copy(dir).multiplyScalar(cloudTopR);
      top.scale.setScalar(0.12 + 0.1 * flicker + 0.5 * orbit);
      top.material.opacity = Math.min(1, fade * fade * (0.18 + 0.8 * orbit));
    }
    for (let k = count; k < glows.length; k++) {
      glows[k].visible = false;
      topGlows[k].visible = false;
    }

    geo.setDrawRange(0, v);
    if (v > 0) attr.needsUpdate = true;
  }

  return { update };
}
