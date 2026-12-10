// The player's beacon must follow the village: after a click, and after a
// restore that moves the saved spot.
import * as THREE from 'three';
import { plainPage } from './helpers/page.mjs';
plainPage();

const { createTerrain, LARGE_ISLANDS } = await import('../src/world/terrain.js');
const { createStructures } = await import('../src/world/structures.js');
const { createPeople } = await import('../src/sim/people.js');
const { createTribes } = await import('../src/sim/tribes.js');

const scene = new THREE.Scene();
const terrain = createTerrain(scene);
const structures = createStructures(scene, terrain);
const people = createPeople(scene, terrain);
const tribes = createTribes({ people, terrain, structures, onUnlock() {} });
for (const t of tribes.list) structures.addVillageBeacon(t.state.searchSpot, t.state.color);
structures.setSearchMarker(tribes.player.state.searchSpot);

const out = { errors: [] };
const beacons = () => scene.children.filter((c) => c.isSprite && c.material.depthTest === false);
const player = beacons()[0];

// 1. a click on the player's island moves spot, marker and beacon together
const click = LARGE_ISLANDS[0].c.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.12).normalize();
out.ownsHome = tribes.player.ownsIsland(click);
out.ownsFar = tribes.player.ownsIsland(new THREE.Vector3(0, 0, -1));
if (!out.ownsHome) out.errors.push('own island not accepted');
if (out.ownsFar) out.errors.push('a far island was accepted');
tribes.player.setSearchSpot(click);
structures.setSearchMarker(click);
out.beaconAfterClick = +player.position.clone().normalize().dot(click).toFixed(3);
if (out.beaconAfterClick < 0.999) out.errors.push('beacon did not follow the click: ' + out.beaconAfterClick);

// 2. a restore that moves the saved spot moves the beacon too
const save = tribes.capture();
const moved = LARGE_ISLANDS[0].c.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), -0.15).normalize();
save.tribes[0].spot = moved.toArray();
tribes.restore(save);
out.beaconAfterRestore = +player.position.clone().normalize().dot(moved).toFixed(3);
if (out.beaconAfterRestore < 0.999) out.errors.push('beacon stayed behind after restore: ' + out.beaconAfterRestore);

out.ok = out.errors.length === 0;
console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
