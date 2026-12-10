import * as THREE from 'three';
import { WORLD_R } from './terrain.js';

// Lines between villages, so the orbit view shows what the tribes are doing:
// a faint arc while two tribes trade, a hot one while one raids the other.
// Each arc runs along the great circle between the two villages and lifts off
// the ground, so it curves over the planet instead of cutting through it.
// Additive blending plus a dark colour on far-side points means the half that
// sits behind the globe fades to nothing, so no line shows through the planet.
const SEGS = 40;
const POOL = 12;                // lines drawn at once; each one is built once
const TRADE_RGB = new THREE.Color(0.5, 0.75, 1.0);
const RAID_RGB = new THREE.Color(1.0, 0.34, 0.18);
const TRADE_LIFT = 0.025;
const RAID_LIFT = 0.06;

export function createLinks(scene) {
  const items = [];
  for (let i = 0; i < POOL; i++) {
    const pos = new Float32Array((SEGS + 1) * 3);
    const col = new Float32Array((SEGS + 1) * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0,
      depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
    });
    const line = new THREE.Line(geo, mat);
    line.visible = false;
    line.frustumCulled = false;   // the points move every frame
    line.renderOrder = 5;         // under the village beacons
    scene.add(line);
    items.push({ line, mat, geo, pos, col });
  }

  const _p = new THREE.Vector3();
  const _cam = new THREE.Vector3();

  // Draws one arc from village a to village b in item's buffers.
  function draw(item, a, b, rgb, lift, strength, camDir) {
    const ang = Math.acos(Math.max(-1, Math.min(1, a.dot(b))));
    const sin = Math.sin(ang) || 1e-6;
    for (let k = 0; k <= SEGS; k++) {
      const s = k / SEGS;
      if (ang < 1e-4) _p.copy(a);
      else {
        _p.copy(a).multiplyScalar(Math.sin((1 - s) * ang) / sin)
          .addScaledVector(b, Math.sin(s * ang) / sin).normalize();
      }
      const r = WORLD_R + 0.012 + Math.sin(Math.PI * s) * lift;
      const i3 = k * 3;
      item.pos[i3] = _p.x * r;
      item.pos[i3 + 1] = _p.y * r;
      item.pos[i3 + 2] = _p.z * r;
      // Points on the far side go dark, which additive blending turns into
      // nothing; points near the camera keep the full colour.
      const facing = Math.max(0, Math.min(1, (_p.dot(camDir) + 0.12) / 0.4));
      item.col[i3] = rgb.r * facing;
      item.col[i3 + 1] = rgb.g * facing;
      item.col[i3 + 2] = rgb.b * facing;
    }
    item.geo.attributes.position.needsUpdate = true;
    item.geo.attributes.color.needsUpdate = true;
    item.mat.opacity = strength;
    item.line.visible = strength > 0.01;
  }

  // list: the tribes, for each village's live spot. links: records from the
  // sim ({ a, b, kind, t, life }). Links belong to the orbit view, like the
  // beacons: they fade in with the pull-back and out at the end of their life.
  function update(list, links, spaceT, camPos) {
    _cam.copy(camPos).normalize();
    const show = Math.max(0, Math.min(1, (spaceT - 0.1) / 0.35));
    let n = 0;
    for (let i = 0; i < links.length && n < POOL; i++) {
      const rec = links[i];
      const ta = list[rec.a];
      const tb = list[rec.b];
      if (!ta || !tb) continue;
      const a = ta.state.searchSpot;
      const b = tb.state.searchSpot;
      if (!a || !b) continue;
      const raid = rec.kind === 'raid';
      const fade = Math.min(1, rec.t * 1.5);
      const strength = show * fade * (raid ? 0.95 : 0.42);
      if (strength <= 0.01) continue;
      if (raid) {
        // A line is one pixel wide on every desktop driver, so a raid is drawn
        // as three arcs a hair apart: a bright core with a softer glow either
        // side. That reads as a thick, hot link next to a thin trade line.
        const lifts = [RAID_LIFT, RAID_LIFT + 0.006, RAID_LIFT + 0.012];
        const strengths = [strength, strength * 0.45, strength * 0.22];
        for (let k = 0; k < 3 && n < POOL; k++) {
          draw(items[n++], a, b, RAID_RGB, lifts[k], strengths[k], _cam);
        }
      } else {
        draw(items[n++], a, b, TRADE_RGB, TRADE_LIFT, strength, _cam);
      }
    }
    for (let i = n; i < POOL; i++) items[i].line.visible = false;
  }

  return { update };
}
