// Checks the village beacons: one sprite per tribe, sized for orbit, hidden at
// ground level, and left visible only for the near side.
import * as THREE from 'three';
import { plainPage } from './helpers/page.mjs';
plainPage();

const { createTerrain } = await import('../src/world/terrain.js');
const { createStructures } = await import('../src/world/structures.js');
const { createPeople } = await import('../src/sim/people.js');
const { createTribes } = await import('../src/sim/tribes.js');

const scene = new THREE.Scene();
const terrain = createTerrain(scene);
const structures = createStructures(scene, terrain);
const people = createPeople(scene, terrain);
const tribes = createTribes({ people, terrain, structures, onUnlock() {} });
const ids = tribes.list.map((t) => structures.addVillageBeacon(t.state.searchSpot, t.state.color));

const sprites = () => scene.children.filter((c) => c.isSprite);
const out = { errors: [], created: ids.length };
const snap = (label) => sprites().map((s) => ({
  label,
  visible: s.visible,
  opacity: +s.material.opacity.toFixed(3),
  scale: +s.scale.x.toFixed(3),
  color: s.material.color.getHexString(),
}));

structures.updateVisuals(0, 0, 3.4, new THREE.Vector3(0, 0, 3.4));
out.ground = snap('ground');
const cam = new THREE.Vector3(0, 0, 24);
structures.updateVisuals(0, 1, 24, cam);
out.orbit = snap('orbit');
out.facing = tribes.list.map((t, i) => ({ name: t.state.name, dot: +t.state.searchSpot.dot(cam.clone().normalize()).toFixed(2), visible: out.orbit[i].visible }));

const colors = out.orbit.map((s) => s.color);
out.colors = colors;
if (ids.length !== 3) out.errors.push('expected 3 beacons, got ' + ids.length);
if (out.ground.some((s) => s.visible)) out.errors.push('beacon visible at ground level');
if (!out.orbit.every((s) => s.visible)) out.errors.push('a tribe has no marker at orbit');
const near = out.orbit.filter((s, i) => out.facing[i].dot > 0.5);
const far = out.orbit.filter((s, i) => out.facing[i].dot < -0.5);
if (!near.every((s) => s.opacity > 0.7)) out.errors.push('near markers too faint');
if (far.some((s) => s.opacity < 0.3)) out.errors.push('far markers too faint to see: ' + far.map((s) => s.opacity));
if (near[0] && far[0] && !(near[0].opacity > far[0].opacity)) out.errors.push('far marker as strong as near marker');

if (new Set(colors).size !== 3) out.errors.push('beacon colours repeat: ' + colors);
// screen size at 24 units, 45 deg fov, 586 px tall
out.screenPx = Math.round(586 * (out.orbit[0].scale / 24) / (2 * Math.tan((45 / 2) * Math.PI / 180)));
if (out.screenPx < 8) out.errors.push('beacon is too small on screen: ' + out.screenPx + ' px');
out.ok = out.errors.length === 0;
console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
