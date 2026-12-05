import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const R = 1.0;
const SEG_W = 192;
const SEG_H = 96;

// ---------- Seeded RNG ----------
let seed = 12345;
function rand() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}
function randRange(a, b) { return a + (b - a) * rand(); }

// ---------- Noise ----------
function smoothstep(t) { return t * t * (3 - 2 * t); }
function hash3(x, y, z) {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return n - Math.floor(n);
}
function valueNoise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = smoothstep(xf), v = smoothstep(yf), w = smoothstep(zf);
  const c000 = hash3(xi, yi, zi), c100 = hash3(xi + 1, yi, zi);
  const c010 = hash3(xi, yi + 1, zi), c110 = hash3(xi + 1, yi + 1, zi);
  const c001 = hash3(xi, yi, zi + 1), c101 = hash3(xi + 1, yi, zi + 1);
  const c011 = hash3(xi, yi + 1, zi + 1), c111 = hash3(xi + 1, yi + 1, zi + 1);
  const x00 = c000 * (1 - u) + c100 * u, x10 = c010 * (1 - u) + c110 * u;
  const x01 = c001 * (1 - u) + c101 * u, x11 = c011 * (1 - u) + c111 * u;
  const y0 = x00 * (1 - v) + x10 * v, y1 = x01 * (1 - v) + x11 * v;
  return y0 * (1 - w) + y1 * w;
}
function fbm(x, y, z, oct = 4) {
  let v = 0, amp = 0.5, freq = 1, total = 0;
  for (let i = 0; i < oct; i++) {
    v += valueNoise(x * freq, y * freq, z * freq) * amp;
    total += amp;
    amp *= 0.5;
    freq *= 2.1;
  }
  return v / total;
}

// ---------- Land masses ----------
function sph(lat, lon) {
  return new THREE.Vector3(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon));
}
const largeIslands = [
  { c: sph(0.4, 0.0), radius: 0.55, height: 0.9 },
  { c: sph(-0.35, 2.2), radius: 0.6, height: 0.85 },
  { c: sph(0.55, 4.0), radius: 0.5, height: 0.95 },
  { c: sph(-0.1, 5.5), radius: 0.45, height: 0.8 },
];
const smallIslands = [];
for (let i = 0; i < 18; i++) {
  smallIslands.push({
    c: sph(randRange(-1.2, 1.2), randRange(0, Math.PI * 2)),
    radius: randRange(0.08, 0.16),
    height: randRange(0.4, 0.7),
  });
}

function angDist(a, b) {
  return Math.acos(Math.max(-1, Math.min(1, a.dot(b))));
}

function terrainElev(n) {
  let e = -0.25;
  for (const is of largeIslands) {
    const d = angDist(n, is.c);
    if (d < is.radius) { const t = 1 - d / is.radius; e += is.height * t * t; }
  }
  for (const is of smallIslands) {
    const d = angDist(n, is.c);
    if (d < is.radius) { const t = 1 - d / is.radius; e += is.height * t * t; }
  }
  e += (fbm(n.x * 3, n.y * 3, n.z * 3, 4) - 0.5) * 0.25;
  return e;
}

const LAND_THRESHOLD = 0.05;
function isLand(n) { return terrainElev(n) > LAND_THRESHOLD; }

function colorForElev(e) {
  const c = new THREE.Color();
  if (e <= LAND_THRESHOLD) {
    const t = (e + 0.25) / (LAND_THRESHOLD + 0.25);
    c.setHSL(0.62, 0.7, 0.25 + t * 0.25);
  } else {
    if (e < 0.2) c.setHSL(0.12, 0.4, 0.55);
    else if (e < 0.5) c.setHSL(0.28, 0.5, 0.32 + (e - 0.2) * 0.3);
    else c.setHSL(0.1, 0.25, 0.45 + (e - 0.5) * 0.3);
  }
  return c;
}

// ---------- Scene ----------
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x050816);

const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.01, 100);
camera.position.set(0, 0, 3.2);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
document.body.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 1.25;
controls.maxDistance = 8;
controls.screenSpacePanning = false;

const ambient = new THREE.AmbientLight(0x8899bb, 0.5);
scene.add(ambient);
const sun = new THREE.DirectionalLight(0xffffff, 1.1);
sun.position.set(3, 2, 2);
scene.add(sun);
const sunMesh = new THREE.Mesh(new THREE.SphereGeometry(0.06, 16, 16), new THREE.MeshBasicMaterial({ color: 0xffeeaa }));
sunMesh.position.copy(sun.position).normalize().multiplyScalar(4);
scene.add(sunMesh);

const starGeo = new THREE.BufferGeometry();
const starPos = [];
for (let i = 0; i < 1500; i++) {
  const v = new THREE.Vector3().randomDirection().multiplyScalar(20 + rand() * 30);
  starPos.push(v.x, v.y, v.z);
}
starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 0.08, sizeAttenuation: true })));

// ---------- Globe mesh ----------
const globeGeo = new THREE.SphereGeometry(R, SEG_W, SEG_H);
const pos = globeGeo.attributes.position;
const colors = new Float32Array(pos.count * 3);
for (let i = 0; i < pos.count; i++) {
  const v = new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)).normalize();
  const e = terrainElev(v);
  const r = R + Math.max(0, e) * 0.05;
  pos.setXYZ(i, v.x * r, v.y * r, v.z * r);
  const c = colorForElev(e);
  colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
}
globeGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
globeGeo.computeVertexNormals();
const globe = new THREE.Mesh(globeGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05 }));
scene.add(globe);

// ---------- Raycaster for click-to-direct ----------
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
function groundPointFromPointer(e) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObject(globe, false);
  if (hits.length === 0) return null;
  const p = hits[0].point.clone();
  const n = p.clone().normalize();
  const e0 = terrainElev(n);
  if (e0 <= LAND_THRESHOLD) return null;
  const r0 = R + Math.max(0, e0) * 0.05;
  return n.clone().multiplyScalar(r0);
}

// forward face for globe pick
const globeInverse = new THREE.Matrix4().copy(globe.matrixWorld).invert();
globeGeo.computeBoundingSphere();

// ---------- Trees ----------
const trees = new THREE.Group();
for (let i = 0; i < 260; i++) {
  const n = new THREE.Vector3().randomDirection();
  if (!isLand(n)) continue;
  const eT = terrainElev(n);
  const rT = R + Math.max(0, eT) * 0.05;
  const posv = n.clone().multiplyScalar(rT);
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.006, 0.05, 6), new THREE.MeshStandardMaterial({ color: 0x5a3a1a }));
  const foliage = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.09, 7), new THREE.MeshStandardMaterial({ color: 0x2f6b2f }));
  foliage.position.y = 0.07;
  const g = new THREE.Group();
  g.add(trunk); g.add(foliage);
  g.position.copy(posv);
  const up = n.clone();
  g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
  g.scale.setScalar(0.7 + rand() * 0.8);
  trees.add(g);
}
scene.add(trees);

// ---------- Rocks ----------
const rocks = new THREE.Group();
for (let i = 0; i < 120; i++) {
  const n = new THREE.Vector3().randomDirection();
  if (!isLand(n)) continue;
  const e3 = terrainElev(n);
  const r3 = R + Math.max(0, e3) * 0.05;
  const posv = n.clone().multiplyScalar(r3);
  const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.018 + rand() * 0.012, 0), new THREE.MeshStandardMaterial({ color: 0x7a7a7a, roughness: 0.9 }));
  rock.position.copy(posv);
  rock.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n.clone());
  rock.rotation.y = rand() * Math.PI * 2;
  rock.rotation.y = rand() * Math.PI * 2;
  rocks.add(rock);
}
scene.add(rocks);

// ---------- Tribe ----------
const tribe = {
  people: 40,
  food: 25,
  wood: 12,
  rock: 8,
  metal: 0,
  techPoints: 0,
  techs: {
    fishing: false,
    pastoralism: false,
    agriculture: false,
    woodworking: false,
    stoneTools: false,
    metalTools: false,
    woodStructureBuilding: false,
    rockStructureBuilding: false,
    metalStructureBuilding: false,
    boatBuilding: false,
    wheel: false,
  },
  searchSpot: null,         // unit normal
  searchSpotMesh: null,    // arrow
  gatherCooldown: 0,
  // per-tech multipliers
};

// Techs: a star per tech + a list in panel
function renderTechUI() {
  const el = document.getElementById('tech');
  if (!el) return;
  const techs = tribe.techs;
  const order = [
    ['woodworking', 'Woodworking'],
    ['stoneTools', 'Stone tools'],
    ['metalTools', 'Metal tools'],
    ['woodStructureBuilding', 'Wood structures'],
    ['rockStructureBuilding', 'Rock structures'],
    ['metalStructureBuilding', 'Metal structures'],
    ['fishing', 'Fishing'],
    ['pastoralism', 'Pastoralism'],
    ['agriculture', 'Agriculture'],
    ['boatBuilding', 'Boat building'],
    ['wheel', 'Wheel'],
  ];
  let html = '';
  for (const [k, label] of order) {
    const unlocked = techs[k];
    html += `<div class="row${unlocked ? '' : ' locked'}"><div>${label}</div><div>${unlocked ? 'done' : 'locked'}</div></div>`;
  }
  el.innerHTML = html;
}

// The initial tribe starts without tools. Give a first tech implicitly?
// Keep simple: start with woodworking unlocked so they gather wood/rock.
// Actually keep locked so player must research first via gaze.
tribe.techs.woodworking = false;

// solar shaped "search arrow"
function makeSearchArrow() {
  const g = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.25, 6), new THREE.MeshStandardMaterial({ color: 0xffcc66 }));
  shaft.position.y = 0.125;
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.05, 8), new THREE.MeshStandardMaterial({ color: 0xffcc66 }));
  tip.position.y = 0.275;
  g.add(shaft); g.add(tip);
  return g;
}
const searchArrow = makeSearchArrow();
scene.add(searchArrow);

function surfaceRadius(n) {
  return R + Math.max(0, terrainElev(n)) * 0.05;
}

function setSearchSpot(normal) {
  tribe.searchSpot = normal.clone().normalize();
  const r = surfaceRadius(tribe.searchSpot);
  searchArrow.position.copy(tribe.searchSpot.clone().multiplyScalar(r));
  const up = tribe.searchSpot.clone().normalize();
  searchArrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
  searchArrow.scale.setScalar(1);
}

// ---------- People ----------
const people = [];
function makePerson() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.012, 0.03, 4, 8), new THREE.MeshStandardMaterial({ color: 0xd4a373 }));
  body.position.y = 0.03;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.013, 8, 8), new THREE.MeshStandardMaterial({ color: 0xe8c39e }));
  head.position.y = 0.075;
  g.add(body); g.add(head);
  return g;
}

const NUM_PEOPLE = 40;
for (let i = 0; i < NUM_PEOPLE; i++) {
  let n;
  let tries = 0;
  do {
    n = new THREE.Vector3().randomDirection();
    tries++;
  } while ((!isLand(n) || terrainElev(n) < 0.15) && tries < 200);
  if (!n) n = new THREE.Vector3(1, 0, 0);
  const r = surfaceRadius(n);
  const mesh = makePerson();
  mesh.position.copy(n.clone().multiplyScalar(r));
  let vel = new THREE.Vector3().randomDirection();
  const normal = n.clone();
  vel = vel.clone().sub(normal.clone().multiplyScalar(vel.dot(normal))).normalize();
  if (vel.length() < 1e-6) vel.set(1, 0, 0);
  scene.add(mesh);
  people.push({ mesh, pos: n.clone(), vel, speed: 0.0008 + rand() * 0.0006, turnTimer: rand() * 2 });
}

// ---------- Stats UI ----------
const statsUI = {
  people: document.getElementById('sPeople'),
  food: document.getElementById('sFood'),
  wood: document.getElementById('sWood'),
  rock: document.getElementById('sRock'),
  metal: document.getElementById('sMetal'),
};

function updateStatsUI() {
  if (statsUI.people) statsUI.people.textContent = tribe.people;
  if (statsUI.food) statsUI.food.textContent = Math.floor(tribe.food);
  if (statsUI.wood) statsUI.wood.textContent = Math.floor(tribe.wood);
  if (statsUI.rock) statsUI.rock.textContent = Math.floor(tribe.rock);
  if (statsUI.metal) statsUI.metal.textContent = Math.floor(tribe.metal);
}

function renderAllUI() {
  renderTechUI();
  updateStatsUI();
}

// ---------- Click handlers ----------
renderer.domElement.addEventListener('click', (e) => {
  const p = groundPointFromPointer(e);
  if (!p) return;
  setSearchSpot(p.normalize());
});

renderAllUI();
if (tribe.searchSpot === null) {
  // default search spot: first big island center
  setSearchSpot(largeIslands[0].c);
}

// ---------- Animation ----------
const clock = new THREE.Clock();

function updatePeople(dt) {
  for (const p of people) {
    p.turnTimer -= dt;
    if (p.turnTimer <= 0) {
      p.turnTimer = 0.8 + rand() * 2.5;
      const normal = p.pos.clone().normalize();
      let newDir = p.vel.clone().add(new THREE.Vector3((rand() - 0.5) * 0.6, (rand() - 0.5) * 0.6, (rand() - 0.5) * 0.6));
      newDir = newDir.clone().sub(normal.clone().multiplyScalar(newDir.dot(normal)));
      if (newDir.length() > 1e-6) p.vel.copy(newDir.normalize());
    }
    const normal = p.pos.clone().normalize();
    p.vel = p.vel.clone().sub(normal.clone().multiplyScalar(p.vel.dot(normal)));
    if (p.vel.length() < 1e-6) p.vel.set(1, 0, 0);
    p.vel.normalize();

    const step = p.vel.clone().multiplyScalar(p.speed * dt * 60);
    const newPos = p.pos.clone().add(step);
    const newN = newPos.clone().normalize();
    if (!isLand(newN) || terrainElev(newN) < LAND_THRESHOLD) {
      p.vel.negate();
      continue;
    }
    p.pos.copy(newN);
    p.mesh.position.copy(p.pos.clone().multiplyScalar(surfaceRadius(p.pos)));
    const up = p.pos.clone().normalize();
    p.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
  }
}

function gather() {
  if (!tribe.searchSpot) return;
  const spot = tribe.searchSpot;
  // how close the tribe is to the search spot
  let minDist = Infinity;
  for (const p of people) {
    const d = angDist(p.pos, spot);
    if (d < minDist) minDist = d;
  }
  // gather only if some people within reach
  const reach = 0.4;
  if (minDist > reach) return;

  const hasWood = tribe.techs.woodworking;
  const hasStone = tribe.techs.stoneTools;
  const hasMetal = tribe.techs.metalTools;

  // wood: always, boosted by woodworking
  const woodRate = hasWood ? (hasStone ? 0.06 : 0.04) : 0.02;
  // rock: requires stone tools
  let rockRate = 0;
  if (hasStone) rockRate = hasMetal ? 0.05 : 0.03;
  // metal: requires metal tools
  const metalRate = hasMetal ? 0.03 : 0;

  tribe.wood += woodRate * tribe.people * 0.02;
  tribe.rock += rockRate * tribe.people * 0.02;
  tribe.metal += metalRate * tribe.people * 0.02;

  // food from search spot too (small base; no fishing/agri techs yet)
  tribe.food += 0.05 * tribe.people * 0.015;

  // tech accumulation: research happens from gathered resources
  // each tech needs a threshold
  const techCost = {
    woodworking: 40, stoneTools: 60, metalTools: 90,
    woodStructureBuilding: 110, rockStructureBuilding: 150, metalStructureBuilding: 200,
    fishing: 50, pastoralism: 80, agriculture: 120,
    boatBuilding: 70, wheel: 60,
  };

  for (const [key, cost] of Object.entries(techCost)) {
    if (tribe.techs[key]) continue;
    if (tribe.wood + tribe.rock + tribe.metal >= cost) {
      tribe.techs[key] = true;
      // deduct some
      const useWood = Math.min(tribe.wood, 20);
      const useRock = Math.min(tribe.rock, 20);
      tribe.wood -= useWood;
      tribe.rock -= useRock;
    }
  }

  renderAllUI();
}

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  controls.update();
  updatePeople(dt);

  tribe.gatherCooldown -= dt;
  if (tribe.gatherCooldown <= 0) {
    gather();
    tribe.gatherCooldown = 0.4;
  }

  renderer.render(scene, camera);
}
animate();

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
