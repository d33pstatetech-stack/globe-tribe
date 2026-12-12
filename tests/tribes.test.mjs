// One tribe per land mass: starting bands, mana, powers, trade, war, and the
// save/restore round trip.
import * as THREE from 'three';
import { plainPage } from './helpers/page.mjs';
plainPage();

const { createTerrain } = await import('../src/world/terrain.js');
const { createStructures } = await import('../src/world/structures.js');
const { createPeople, TRIBE_LOOKS } = await import('../src/sim/people.js');
const { createTribes } = await import('../src/sim/tribes.js');

const scene = new THREE.Scene();
const terrain = createTerrain(scene);
const structures = createStructures(scene, terrain);
const people = createPeople(scene, terrain);
const unlocks = [];
const tribes = createTribes({ people, terrain, structures, onUnlock(id, key) { unlocks.push([id, key]); } });
const out = { errors: [] };
const ok = (cond, msg) => { if (!cond) out.errors.push(msg); };
const sunny = { state: 'sunny', currentSeason: { growth: 1 } };
const step = (sec) => { for (let i = 0; i < Math.round(sec * 60); i++) { people.step(1 / 60, tribes.spots); tribes.step(1 / 60, sunny); } };

out.tribeCount = tribes.list.length;
out.startCounts = tribes.list.map((t) => people.countOf(t.state.id));
out.gods = tribes.list.map((t) => t.state.god);
out.looks = {
  count: TRIBE_LOOKS.length,
  skins: TRIBE_LOOKS.map((l) => l.skin.toString(16)),
  heads: TRIBE_LOOKS.map((l) => l.head().type),
};
out.stances = tribes.list.map((t) => t.state.stance);
ok(out.tribeCount === 3 && out.tribeCount <= terrain.largeIslands.length, 'three tribes, one land mass each');
ok(out.startCounts.every((n) => n === 20), 'each tribe starts with 20: ' + out.startCounts);
ok(people.count === 60, 'people total 60: ' + people.count);
ok(new Set(out.gods).size === 3, 'each tribe has its own god');
ok(out.looks.count === tribes.list.length, 'one look row per tribe: ' + out.looks.count);
ok(new Set(out.looks.heads).size === 3, 'each tribe has its own head shape: ' + out.looks.heads.join(', '));
ok(new Set(out.looks.skins).size === 3, 'each tribe has its own skin tone: ' + out.looks.skins.join(', '));
ok(out.looks.heads.join() === 'SphereGeometry,ConeGeometry,BoxGeometry', 'heads go round, pyramid, square: ' + out.looks.heads.join(', '));
ok(out.looks.skins.join() === 'f3d9c6,f2c53d,8a5a34', 'skins go pale, yellow, brown: ' + out.looks.skins.join(', '));

// The table must reach the drawn people: one head mesh per tribe, each holding
// only that tribe's heads in one skin colour.
people.render(1);
const heads = scene.children.filter((c) => c.isInstancedMesh && c.name === 'head');
const slotColor = (m, slot) => Array.from(m.instanceColor.array.slice(slot * 3, slot * 3 + 3))
  .map((v) => +v.toFixed(4)).join();
out.headDraw = heads.map((m) => ({ type: m.geometry.type, count: m.count, skin: slotColor(m, 0) }));
ok(heads.length === 3, 'one head mesh per tribe');
ok(heads.every((m, i) => m.count === people.countOf(i)), 'each head mesh draws the people of its tribe: ' + out.headDraw.map((h) => h.count).join(', '));
ok(heads.every((m) => m.count > 1 && slotColor(m, 0) === slotColor(m, m.count - 1)), 'each head mesh holds one skin colour: ' + out.headDraw.map((h) => h.skin).join(' | '));
ok(new Set(heads.map((m) => slotColor(m, 0))).size === 3, 'the three head skins differ');
const spots = tribes.list.map((t) => t.state.searchSpot);
let minDot = 1;
for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) minDot = Math.min(minDot, spots[i].dot(spots[j]));
out.closestTribeDot = +minDot.toFixed(3);
ok(minDot < 0.5, 'tribe homes are separate');

const before = tribes.list.map((t) => t.state.food);
step(180);
out.mana = tribes.list.map((t) => +t.state.mana.toFixed(1));
out.food = tribes.list.map((t) => +t.state.food.toFixed(1));
out.techsLearned = tribes.list.map((t) => Object.keys(t.state.techs).filter((k) => t.state.techs[k]).length);
ok(out.mana[0] > 50 && out.mana.every((m) => m >= 0 && m <= 100), 'player mana grows, all stay in range');
ok(out.food.some((f, i) => f > before[i]), 'tribes gather food');
ok(out.techsLearned.some((n) => n > 0), 'tribes research: ' + out.techsLearned);

tribes.player.state.mana = 100;
tribes.player.state.food = 10;
const blessOk = tribes.usePower('bless');
out.bless = { ok: blessOk, food: Math.round(tribes.player.state.food), blessT: tribes.player.state.blessT, mana: Math.round(tribes.player.state.mana), msg: tribes.player.state.lastPower };
ok(blessOk && out.bless.blessT > 0 && out.bless.mana === 80, 'bless costs 20 mana');

tribes.player.state.mana = 100;
const rivalBefore = tribes.list.map((t) => people.countOf(t.state.id));
const quakeOk = tribes.usePower('quake');
const rivalAfter = tribes.list.map((t) => people.countOf(t.state.id));
const dmg = rivalBefore.reduce((s, n, i) => s + (n - rivalAfter[i]), 0);
out.quake = { ok: quakeOk, lost: dmg, mana: Math.round(tribes.player.state.mana), msg: tribes.player.state.lastPower };
ok(quakeOk && dmg > 0 && out.quake.mana === 70, 'quake costs 30 mana and takes rival people');
tribes.player.state.mana = 5;
ok(!tribes.usePower('bless'), 'a power fails without mana');

tribes.setStance(1);
ok(tribes.player.state.stance === 1, 'player sets trade-first stance');
// freeze the NPC gods so the trade test sees one clean direction
for (const t of tribes.list) if (t.state.id !== 0) { t.state.thinkT = 9999; t.state.stance = 1; }
const relA = tribes.relation(0, 1);
step(60);
const relB = tribes.relation(0, 1);
out.tradeRelation = { from: +relA.toFixed(2), to: +relB.toFixed(2) };
ok(relB > relA, 'trade-first tribes grow friendlier');
out.events = tribes.list.map((t) => t.state.lastEvent).filter(Boolean);

tribes.list[1].state.stance = -1;
tribes.list[1].state.mana = 100;
const warBefore = people.countOf(0);
step(90);
out.war = { relation: +tribes.relation(0, 1).toFixed(2), playerBefore: warBefore, playerAfter: people.countOf(0), lastEvent: tribes.player.state.lastEvent };
ok(out.war.relation < relB, 'a warlike god cools the relation: ' + out.war.relation + ' < ' + relB);
ok(tribes.list.some((t) => t.state.lastEvent.includes('Raided')) || out.war.playerAfter < out.war.playerBefore, 'war leads to a raid');

const snap = tribes.capture();
out.snapshot = { tribes: snap.tribes.length, relations: snap.relations.length, people: snap.tribes.map((t) => t.people) };
ok(snap.tribes.length === 3 && snap.relations.length === 9, 'snapshot holds all tribes');
for (const t of tribes.list) { t.state.food = 0; t.state.wood = 0; t.state.rock = 0; t.state.metal = 0; t.state.mana = 0; t.state.stance = 0; }
people.removeFrom(0, people.countOf(0));
people.removeFrom(1, people.countOf(1));
tribes.restore(snap);
const back = tribes.list.map((t) => ({ food: Math.round(t.state.food), mana: Math.round(t.state.mana), stance: t.state.stance, people: people.countOf(t.state.id) }));
out.restored = back;
ok(back.every((b, i) => b.food === Math.round(snap.tribes[i].food)), 'food comes back');
ok(back.every((b, i) => b.people === snap.tribes[i].people), 'people come back: ' + back.map((b) => b.people));
ok(back.every((b, i) => b.mana === Math.round(snap.tribes[i].mana)), 'mana comes back');
ok(back.every((b, i) => b.stance === snap.tribes[i].stance), 'stance comes back');

// A save from the four-tribe build holds a 4x4 relations table. The three
// remaining tribes must keep their own values, not cells from other pairs.
const four = { tribes: snap.tribes, relations: new Array(16).fill(0) };
four.relations[1 * 4 + 2] = -0.9;
four.relations[2 * 4 + 1] = -0.9;
four.relations[0 * 4 + 3] = 0.8;
tribes.restore(four);
out.oldSave = { keltoiNorvin: +tribes.relation(1, 2).toFixed(2), ashariKeltoi: +tribes.relation(0, 1).toFixed(2) };
const near = (a, b) => Math.abs(a - b) < 1e-5; // the table is float32
ok(near(tribes.relation(1, 2), -0.9) && near(tribes.relation(2, 1), -0.9), 'a four-tribe save keeps its relations on the right pairs');
ok(near(tribes.relation(0, 1), 0), 'a four-tribe save does not shift a relation onto another pair');

const mark = unlocks.length;
const techSnap = tribes.capture();
techSnap.tribes[2].techs = ['woodworking', 'woodStructureBuilding'];
for (const k in tribes.list[2].state.techs) tribes.list[2].state.techs[k] = false;
tribes.restore(techSnap);
out.techRestore = { newUnlocks: unlocks.slice(mark).filter((u) => u[0] === 2), groupChildren: scene.children.length };
ok(out.techRestore.newUnlocks.some((u) => u[1] === 'woodStructureBuilding'), 'rival tech rebuilds its huts');
ok(tribes.list[2].state.techs.woodStructureBuilding === true, 'restored tech stays done');

out.ok = out.errors.length === 0;
console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
