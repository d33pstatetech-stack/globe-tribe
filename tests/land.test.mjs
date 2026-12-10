// Each tribe's people must stand on its own land mass, near its own village.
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
const sunny = { state: 'sunny', currentSeason: { growth: 1 } };
for (let i = 0; i < 60 * 20; i++) { people.step(1 / 60, tribes.spots); tribes.step(1 / 60, sunny); }

const out = { errors: [], perTribe: [] };
for (let i = 0; i < tribes.list.length; i++) {
  const t = tribes.list[i];
  const own = t.state.searchSpot;
  const ownNear = people.countNear(own, Math.cos(0.4), i);
  const elsewhere = [];
  for (let j = 0; j < tribes.list.length; j++) {
    if (j === i) continue;
    elsewhere.push(people.countNear(tribes.list[j].state.searchSpot, Math.cos(0.4), i));
  }
  out.perTribe.push({
    name: t.state.name,
    color: t.state.color.toString(16),
    people: people.countOf(i),
    nearOwnVillage: ownNear,
    nearOtherVillages: elsewhere,
  });
  if (people.countOf(i) === 0) out.errors.push(t.state.name + ' has no people');
  if (ownNear < people.countOf(i) * 0.9) out.errors.push(t.state.name + ' people are not near its own village');
  if (elsewhere.some((n) => n > 0)) out.errors.push(t.state.name + ' has people on another tribe\'s village');
}
const hues = new Set(tribes.list.map((t) => new THREE.Color(t.state.color).getHSL({}).h.toFixed(2)));
out.colours = [...hues];
if (hues.size !== 4) out.errors.push('tribe colours are not distinct');
out.ok = out.errors.length === 0;
console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
