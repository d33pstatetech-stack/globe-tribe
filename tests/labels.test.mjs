// Village names at orbit and the rival numbers panel: names follow the beacons,
// near names hide at ground level, far names show faded outside the planet's
// edge, a tap near a name finds that tribe, and the panel opens and closes for
// the right tribe.
import * as THREE from 'three';
import { pageWithMarkup } from './helpers/page.mjs';
pageWithMarkup();

const { createTerrain, WORLD_R } = await import('../src/world/terrain.js');
const { createStructures } = await import('../src/world/structures.js');
const { createPeople } = await import('../src/sim/people.js');
const { createTribes } = await import('../src/sim/tribes.js');
const { createWeather } = await import('../src/sim/weather.js');
const { createVillageLabels, labelLeft, farLabelSpot } = await import('../src/ui/labels.js');
const { createHud } = await import('../src/ui/hud.js');

const scene = new THREE.Scene();
const terrain = createTerrain(scene);
const structures = createStructures(scene, terrain);
const people = createPeople(scene, terrain);
const tribes = createTribes({ people, terrain, structures, onUnlock() {} });
const weather = createWeather(scene, 1);
const labels = createVillageLabels({ list: tribes.list });
const hud = createHud({ tribes, weather: weather.state, people });
const out = { errors: [] };
const ok = (c, m) => { if (!c) out.errors.push(m); };

const W = 432;
const H = 586;
const camera = new THREE.PerspectiveCamera(55, W / H, 0.01, 200);
const home = tribes.list[0].state.searchSpot.clone();
camera.position.copy(home).multiplyScalar(20);
camera.lookAt(0, 0, 0);

const nodes = () => [...document.querySelectorAll('#labels .v')];
const onNodes = () => nodes().filter((n) => n.classList.contains('on'));

// ---- one name per tribe, in the tribe's colour
out.names = nodes().map((n) => n.textContent);
ok(out.names.length === tribes.list.length, 'one label per tribe: ' + out.names);
ok(out.names[0] === tribes.list[0].state.name, 'the first label is the player village: ' + out.names[0]);
ok(nodes().every((n) => n.style.color && n.style.color !== 'rgba(0, 0, 0, 0)'), 'each name carries its tribe colour: ' + nodes().map((n) => n.style.color));

// ---- visible from orbit, on screen, and not on the far side
labels.update(camera, 1, W, H);
const first = nodes()[0];
out.first = { on: first.classList.contains('on'), transform: first.style.transform };
ok(out.first.on, 'the player name shows from orbit');
ok(/translate\(\d+px, \d+px\)/.test(out.first.transform), 'the name is moved to a screen spot: ' + out.first.transform);
const sc = out.first.transform.match(/translate\((-?[\d.]+)px, (-?[\d.]+)px\)/);
const lx = Number(sc[1]);
const ly = Number(sc[2]);
ok(lx >= 0 && lx <= W && ly >= 0 && ly <= H, 'the name lands inside the view: ' + lx + ',' + ly);

// ---- a resize re-measures the font, but must not hide a name that is showing
const shownBeforeResize = onNodes().length;
window.dispatchEvent(new window.Event('resize'));
labels.update(camera, 1, W, H);
out.afterResize = { before: shownBeforeResize, after: onNodes().length };
ok(shownBeforeResize > 0 && out.afterResize.after === shownBeforeResize,
  'names stay on after a resize: ' + shownBeforeResize + ' -> ' + out.afterResize.after);

// ---- a far-side name still reads, faded, and sits outside the planet's edge
const camDir = camera.position.clone().normalize();
const farId = tribes.list.findIndex((t) => t.state.searchSpot.dot(camDir) < 0);
const farNode = farId >= 0 ? nodes()[farId] : null;
out.far = farId >= 0 ? {
  on: farNode.classList.contains('on'),
  faded: farNode.classList.contains('far'),
  transform: farNode.style.transform,
} : 'no far tribe';
ok(farId < 0 || out.far.on === true, 'a far-side name still shows: ' + out.far);
ok(farId < 0 || out.far.faded === true, 'a far-side name is faded: ' + out.far);

// The planet's screen spot and round edge, as the labels work them out.
const cp = new THREE.Vector3(0, 0, 0).project(camera);
const ccx = (cp.x * 0.5 + 0.5) * W;
const ccy = (-cp.y * 0.5 + 0.5) * H;
// The labels keep clear of the haze shell, not only the ground.
const rp = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(WORLD_R * 1.24).project(camera);
const rimR = Math.hypot((rp.x * 0.5 + 0.5) * W - ccx, (-rp.y * 0.5 + 0.5) * H - ccy);
out.rim = { cx: Math.round(ccx), cy: Math.round(ccy), r: Math.round(rimR) };
if (farId >= 0) {
  const m = farNode.style.transform.match(/translate\((-?[\d.]+)px, (-?[\d.]+)px\)/);
  const fx = Number(m[1]);
  const fy = Number(m[2]);
  const d = Math.hypot(fx + 23 - ccx, fy - ccy);
  out.farDist = Math.round(d);
  ok(d > rimR + 9, 'the far name is pushed outside the planet: ' + Math.round(d) + ' > ' + Math.round(rimR));
  ok(fx >= 0 && fx <= W && fy >= 0 && fy <= H, 'the far name stays inside the view: ' + fx + ',' + fy);
  // A far name has no dot on screen, so its text is the whole target.
  out.farTap = labels.hitTest(fx + 30, fy) === tribes.list[farId];
  ok(out.farTap, 'a tap on a far-side name finds its tribe');
}

// A far name is pushed clear of the planet in every direction, not only sideways.
out.farSpot = [0, 90, 180, 270].map((deg) => {
  const a = (deg * Math.PI) / 180;
  const p = farLabelSpot(400, 300, 150, 60, 14, 400 + 150 * Math.cos(a), 300 + 150 * Math.sin(a));
  const dx = Math.max(0, Math.abs(400 - (p.left + 30)) - 30);
  const dy = Math.max(0, Math.abs(300 - p.y) - 7);
  return { deg, gap: Math.round(Math.hypot(dx, dy) - 150) };
});
ok(out.farSpot.every((s) => s.gap >= 9), 'far names clear the planet at all four sides: ' + JSON.stringify(out.farSpot));

// ---- a name near the right edge moves to the left of its beacon, never clipped
out.place = {
  inside: labelLeft(300, 46, 1400),
  nearEdge: labelLeft(1380, 46, 1400),
  offLeft: labelLeft(2, 46, 1400),
};
ok(out.place.inside === 310, 'the name sits to the right of its beacon: ' + out.place.inside);
ok(out.place.nearEdge === 1324 && out.place.nearEdge + 46 <= 1400, 'a name near the right edge flips to the left: ' + out.place.nearEdge);
ok(out.place.offLeft === 12, 'a name at the left edge stays on screen: ' + out.place.offLeft);

// ---- the tap test finds the right tribe
out.hitMine = labels.hitTest(lx - 8, ly);
ok(out.hitMine === tribes.list[0], 'a tap on the player name finds the player');
// The last letter of the name is part of the target too.
out.letterTap = labels.hitTest(lx + 44, ly) === tribes.list[0];
ok(out.letterTap, 'a tap on the last letter of a name finds its tribe');
ok(labels.hitTest(4, 4) === null, 'a tap on empty sky finds nothing');

// ---- a name a card would cover moves to the other side of its beacon
const own = nodes()[0];
const at = (el) => {
  const m = el.style.transform.match(/translate\((-?[\d.]+)px, (-?[\d.]+)px\)/);
  return { left: Number(m[1]), top: Number(m[2]) };
};
// The labels are 46 x 14 in jsdom, which reports no text size.
const boxOf = (n) => { const p = at(n); return { l: p.left, t: p.top - 7, r: p.left + 46, b: p.top + 7 }; };
const apart = (a, b) => a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t;
const asBox = (c) => ({ l: c.left, t: c.top, r: c.right, b: c.bottom });
const otherBoxes = (self) => [...document.querySelectorAll('#labels .v')]
  .filter((n) => n !== self && n.classList.contains('on'))
  .map(boxOf);
const panelEl = document.getElementById('panel');
const plain = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
const start = at(own);
const card = { left: start.left, top: start.top - 10, right: start.left + 46, bottom: start.top + 10, width: 46, height: 20, x: start.left, y: start.top - 10 };
panelEl.getBoundingClientRect = () => card;
labels.update(camera, 1, W, H);
const moved = at(own);
const myBox = boxOf(own);
out.flip = {
  from: start.left,
  to: moved.left,
  top: moved.top,
  on: own.classList.contains('on'),
  onCard: !apart(myBox, asBox(card)),
  onName: otherBoxes(own).filter((o) => !apart(myBox, o)).length,
};
ok(out.flip.on, 'a name behind the panel still shows: ' + JSON.stringify(out.flip));
ok(moved.left < start.left - 40, 'the name moves to the other side of its beacon: ' + JSON.stringify(out.flip));
ok(!out.flip.onCard, 'the moved name is clear of the panel: ' + JSON.stringify(out.flip));
ok(out.flip.onName === 0, 'the moved name does not cover another name: ' + JSON.stringify(out.flip));
panelEl.getBoundingClientRect = () => plain;
labels.update(camera, 1, W, H);
ok(at(own).left === start.left, 'the name returns when the card is gone');

// ---- a card over the beacon's whole row makes the name climb to a clear row
const rowCard = { left: 140, top: start.top - 10, right: 400, bottom: start.top + 10, width: 260, height: 20, x: 140, y: start.top - 10 };
panelEl.getBoundingClientRect = () => rowCard;
labels.update(camera, 1, W, H);
const climbed = at(own);
out.climb = {
  on: own.classList.contains('on'),
  from: start.top,
  to: climbed.top,
  onCard: !apart(boxOf(own), asBox(rowCard)),
  onName: otherBoxes(own).filter((o) => !apart(boxOf(own), o)).length,
};
ok(out.climb.on, 'a name over the panel row still shows: ' + JSON.stringify(out.climb));
ok(climbed.top >= start.top + 20, 'the name climbs clear of the panel row: ' + JSON.stringify(out.climb));
ok(!out.climb.onCard, 'the climbed name is clear of the panel: ' + JSON.stringify(out.climb));
ok(out.climb.onName === 0, 'the climbed name does not cover another name: ' + JSON.stringify(out.climb));
panelEl.getBoundingClientRect = () => plain;
labels.update(camera, 1, W, H);

// ---- a tall card beside the beacon: the name slides left of the card
const sideCard = { left: 200, top: start.top - 40, right: 400, bottom: start.top + 40, width: 200, height: 80, x: 200, y: start.top - 40 };
panelEl.getBoundingClientRect = () => sideCard;
labels.update(camera, 1, W, H);
const slid = at(own);
out.slide = { on: own.classList.contains('on'), left: slid.left, top: slid.top, onCard: !apart(boxOf(own), asBox(sideCard)) };
ok(out.slide.on, 'a name beside a tall card still shows: ' + JSON.stringify(out.slide));
ok(!out.slide.onCard, 'the name clears the tall card: ' + JSON.stringify(out.slide));
ok(Math.abs(slid.left - start.left) < 120 && Math.abs(slid.top - start.top) < 120, 'the name stays near its beacon: ' + JSON.stringify(out.slide));
panelEl.getBoundingClientRect = () => plain;
labels.update(camera, 1, W, H);

// ---- two villages at one spot keep their names apart
const other = tribes.list[1];
const keepSpot = other.state.searchSpot.clone();
other.state.searchSpot.copy(tribes.list[0].state.searchSpot);
labels.update(camera, 1, W, H);
const m0 = nodes()[0].style.transform.match(/translate\((-?[\d.]+)px, (-?[\d.]+)px\)/);
const m1 = nodes()[1].style.transform.match(/translate\((-?[\d.]+)px, (-?[\d.]+)px\)/);
const box0 = { l: Number(m0[1]), t: Number(m0[2]) - 7, r: Number(m0[1]) + 46, b: Number(m0[2]) + 7 };
const box1 = { l: Number(m1[1]), t: Number(m1[2]) - 7, r: Number(m1[1]) + 46, b: Number(m1[2]) + 7 };
out.pair = { on: onNodes().length, box0, box1 };
ok(nodes()[0].classList.contains('on') && nodes()[1].classList.contains('on'), 'both names still show at one spot');
ok(box0.r <= box1.l || box1.r <= box0.l || box0.b <= box1.t || box1.b <= box0.t, 'two names at one spot do not overlap: ' + JSON.stringify(out.pair));
other.state.searchSpot.copy(keepSpot);
labels.update(camera, 1, W, H);

// ---- nothing at ground level
labels.update(camera, 0, W, H);
out.ground = onNodes().length;
ok(out.ground === 0, 'names stay hidden at ground level: ' + out.ground);
ok(labels.hitTest(lx - 8, ly) === null, 'no beacon tap at ground level');

// ---- the panel opens a rival's numbers and closes again
const focus = document.getElementById('focus');
const focusName = document.getElementById('focusName');
ok(focus && focus.hidden, 'the rival panel starts closed');
hud.select(tribes.list[1].state.id);
out.open = {
  hidden: focus.hidden,
  name: focusName.textContent,
  rows: [...document.querySelectorAll('#focusRows div')].map((r) => r.textContent),
};
ok(focus.hidden === false, 'a rival beacon opens the panel');
ok(out.open.name.includes(tribes.list[1].state.name), 'the panel names the rival: ' + out.open.name);
ok(out.open.rows.length === 7, 'the panel lists seven figures: ' + out.open.rows.length);
ok(out.open.rows.some((r) => r.startsWith('People') && r.includes(String(people.countOf(1)))), 'the panel shows the rival people: ' + out.open.rows[0]);
ok(out.open.rows.some((r) => r.startsWith('Aim')), 'the panel shows the rival aim');
document.getElementById('focusBack').click();
out.closed = focus.hidden;
ok(out.closed, 'the back button closes the panel');
hud.select(tribes.list[1].state.id);
hud.select(tribes.list[0].state.id);
ok(focus.hidden, 'choosing the player closes the panel again');

out.ok = out.errors.length === 0;
console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
