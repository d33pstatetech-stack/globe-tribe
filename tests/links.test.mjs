// The trade and raid links: the sim marks one per deed, the renderer draws a
// faint arc for a trade and a hot one for a raid, only from the orbit view.
import * as THREE from 'three';
import { plainPage } from './helpers/page.mjs';
plainPage();

const { createTerrain, WORLD_R } = await import('../src/world/terrain.js');
const { createStructures } = await import('../src/world/structures.js');
const { createPeople } = await import('../src/sim/people.js');
const { createTribes } = await import('../src/sim/tribes.js');
const { createLinks } = await import('../src/world/links.js');

const scene = new THREE.Scene();
const terrain = createTerrain(scene);
const structures = createStructures(scene, terrain);
const people = createPeople(scene, terrain);
const tribes = createTribes({ people, terrain, structures, onUnlock() {} });
const links = createLinks(scene);
const out = { errors: [] };
const ok = (c, m) => { if (!c) out.errors.push(m); };
const sunny = { state: 'sunny', currentSeason: { growth: 1 } };
const step = (sec) => {
  for (let i = 0; i < Math.round(sec * 60); i++) { people.step(1 / 60, tribes.spots); tribes.step(1 / 60, sunny); }
};
const lines = () => scene.children.filter((c) => c.isLine);
// Checked in half-second bites: a link lives only 8-10 s, so the end state of a
// long run is not where the deed happened.
const runUntil = (pred, maxSec) => {
  for (let i = 1; i <= maxSec * 60; i++) {
    people.step(1 / 60, tribes.spots);
    tribes.step(1 / 60, sunny);
    if (i % 30 === 0 && pred()) return i / 60;
  }
  return -1;
};
// Renders one record and reads the line at that moment; the same pool line is
// reused for the next call, so the numbers must be copied out here.
const view = (rec, spaceT, camDir) => {
  links.update(tribes.list, [rec], spaceT, camDir);
  const vis = lines().filter((l) => l.visible)[0];
  return vis ? { line: vis, opacity: vis.material.opacity } : null;
};

// ---- the sim marks a link for each deed
for (const t of tribes.list) { t.state.stance = 1; t.state.thinkT = 1e9; }
const tradeAt = runUntil(() => tribes.links.some((r) => r.kind === 'trade'), 120);
const tradeRec = tribes.links.find((r) => r.kind === 'trade');
out.tradeAt = +tradeAt.toFixed(1);
out.trade = tradeRec ? { a: tradeRec.a, b: tradeRec.b, t: +tradeRec.t.toFixed(1), life: tradeRec.life } : null;
ok(!!tradeRec, 'two trade-first tribes leave a trade link');
ok(tradeRec && tradeRec.a !== tradeRec.b, 'the trade link joins two different tribes');
ok(tradeRec && tradeRec.life === 8 && tradeRec.t > 0 && tradeRec.t <= 8, 'a trade link has a short life: ' + JSON.stringify(out.trade));

tribes.list[1].state.stance = -1;
const raidAt = runUntil(() => tribes.links.some((r) => r.kind === 'raid'), 300);
const raidRec = tribes.links.find((r) => r.kind === 'raid');
out.raidAt = +raidAt.toFixed(1);
out.raid = raidRec ? { a: raidRec.a, b: raidRec.b, life: raidRec.life } : null;
ok(!!raidRec, 'a raid leaves a raid link');
ok(raidRec && raidRec.life === 10, 'a raid link lasts longer than a trade link');

// ---- the renderer draws them, and only from above the ground
out.pool = lines().length;
ok(out.pool >= 4, 'a small pool of lines is built once: ' + out.pool);
const ground = view({ a: 0, b: 1, kind: 'trade', t: 5, life: 8 }, 0, new THREE.Vector3(0, 0, 1));
ok(!ground, 'links stay hidden at ground level');

const home = tribes.list[0].state.searchSpot.clone();
const camPos = home.clone().multiplyScalar(24);
const tradeLine = view({ a: 0, b: 1, kind: 'trade', t: 5, life: 8 }, 1, camPos);
const raidLine = view({ a: 0, b: 1, kind: 'raid', t: 5, life: 8 }, 1, camPos);
ok(!!tradeLine && !!raidLine, 'links show from orbit');
out.opacity = { trade: tradeLine && +tradeLine.opacity.toFixed(3), raid: raidLine && +raidLine.opacity.toFixed(3) };
ok(raidLine.opacity > tradeLine.opacity * 1.5,
  'a raid link is stronger than a trade line: ' + JSON.stringify(out.opacity));

// a raid is drawn as three close arcs, so it reads thicker than a trade line
const countVisible = (kind) => {
  links.update(tribes.list, [{ a: 0, b: 1, kind, t: 5, life: 10 }], 1, camPos);
  return lines().filter((l) => l.visible).length;
};
out.thickness = { trade: countVisible('trade'), raid: countVisible('raid') };
ok(out.thickness.raid > out.thickness.trade, 'a raid link is drawn thicker: ' + JSON.stringify(out.thickness));

// ---- the arc runs village to village and lifts off the ground
const arr = raidLine.line.geometry.attributes.position.array;
const n = arr.length / 3;
const p0 = new THREE.Vector3(arr[0], arr[1], arr[2]);
const mid = new THREE.Vector3(arr[Math.floor(n / 2) * 3], arr[Math.floor(n / 2) * 3 + 1], arr[Math.floor(n / 2) * 3 + 2]);
const p1 = new THREE.Vector3(arr[(n - 1) * 3], arr[(n - 1) * 3 + 1], arr[(n - 1) * 3 + 2]);
out.ends = {
  start: +p0.clone().normalize().dot(home).toFixed(3),
  end: +p1.clone().normalize().dot(tribes.list[1].state.searchSpot).toFixed(3),
  midR: +(mid.length() - WORLD_R).toFixed(3),
};
ok(out.ends.start > 0.99 && out.ends.end > 0.99, 'the arc starts and ends at the two villages: ' + JSON.stringify(out.ends));
ok(out.ends.midR > 0.02, 'the arc lifts off the ground: ' + out.ends.midR);

// ---- the far side of the arc fades out instead of showing through the globe
const farLine = view({ a: 0, b: 1, kind: 'raid', t: 5, life: 8 }, 1, home.clone().negate());
const farCol = farLine.line.geometry.attributes.color.array;
out.farColour = +Math.max(farCol[0], farCol[1], farCol[2]).toFixed(3);
ok(out.farColour < 0.05, 'the far-side end goes dark: ' + out.farColour);

// ---- links expire when nobody is trading or raiding
for (const t of tribes.list) t.state.stance = 0;
step(20);
out.left = tribes.links.length;
ok(out.left === 0, 'links clear once the deeds stop: ' + out.left);

out.ok = out.errors.length === 0;
console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
