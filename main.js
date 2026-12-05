import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const R = 1.0;
const SEG_W = 256;
const SEG_H = 128;
const LAND_THRESHOLD = 0.05;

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

// coastline warp keeps islands from reading as perfect circles
function coastWarp(n) {
  return (fbm(n.x * 5 + 11, n.y * 5 + 3, n.z * 5 + 7, 3) - 0.5) * 0.9;
}

function terrainElev(n) {
  const w = coastWarp(n);
  let e = -0.25;
  for (const is of largeIslands) {
    const d = angDist(n, is.c) + w * 0.06;
    if (d < is.radius) { const t = 1 - d / is.radius; e += is.height * t * t; }
  }
  for (const is of smallIslands) {
    const d = angDist(n, is.c) + w * 0.02;
    if (d < is.radius) { const t = 1 - d / is.radius; e += is.height * t * t; }
  }
  e += (fbm(n.x * 7, n.y * 7, n.z * 7, 4) - 0.5) * 0.3;
  e += (fbm(n.x * 19, n.y * 19, n.z * 19, 3) - 0.5) * 0.16;
  return e;
}

function isLand(n) { return terrainElev(n) > LAND_THRESHOLD; }
function surfaceRadius(n) { return R + Math.max(0, terrainElev(n)) * ELEV_SCALE; }

const ELEV_SCALE = 0.12;
const C_DEEP = new THREE.Color().setHSL(0.58, 0.72, 0.21);
const C_SHALLOW = new THREE.Color().setHSL(0.50, 0.66, 0.47);
const C_SAND = new THREE.Color().setHSL(0.13, 0.42, 0.66);
const C_GRASS = new THREE.Color().setHSL(0.28, 0.50, 0.40);
const C_HIGH = new THREE.Color().setHSL(0.10, 0.26, 0.56);

function colorForElev(e) {
  const c = new THREE.Color();
  if (e <= LAND_THRESHOLD) {
    const t = Math.min(1, Math.max(0, (e + 0.25) / (LAND_THRESHOLD + 0.25)));
    c.copy(C_DEEP).lerp(C_SHALLOW, Math.pow(t, 2.2));
    // soften the waterline so the coastline does not stair-step
    if (e > LAND_THRESHOLD - 0.05) c.lerp(C_SAND, (e - (LAND_THRESHOLD - 0.05)) / 0.05);
  } else {
    const t = Math.min(1, (e - LAND_THRESHOLD) / 0.09);
    c.copy(C_SAND).lerp(C_GRASS, t);
    if (e > 0.6) c.lerp(C_HIGH, Math.min(1, (e - 0.6) / 0.35));
  }
  return c;
}

// ---------- Scene ----------
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a1024);

const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.01, 100);
// start the camera looking straight at the first large island
camera.position.copy(largeIslands[0].c.clone().multiplyScalar(3.4));

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
document.body.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 1.25;
controls.maxDistance = 8;

const ambient = new THREE.AmbientLight(0x8899bb, 0.55);
scene.add(ambient);
const sun = new THREE.DirectionalLight(0xffffff, 1.15);
sun.position.copy(camera.position).normalize().multiplyScalar(5);
scene.add(sun);
const sunMesh = new THREE.Mesh(new THREE.SphereGeometry(0.06, 16, 16), new THREE.MeshBasicMaterial({ color: 0xffeeaa }));
sunMesh.position.copy(sun.position).normalize().multiplyScalar(4);
scene.add(sunMesh);
// soft fill from the far side so the shadowed hemisphere stays readable
const fill = new THREE.DirectionalLight(0x88aaff, 0.35);
fill.position.set(-camera.position.x, -camera.position.y, -camera.position.z);
scene.add(fill);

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
  const r = R + Math.max(0, e) * ELEV_SCALE;
  pos.setXYZ(i, v.x * r, v.y * r, v.z * r);
  const c = colorForElev(e);
  // break up the flat ocean with a little depth mottling
  if (e <= LAND_THRESHOLD) c.offsetHSL(0, 0, (fbm(v.x * 9, v.y * 9, v.z * 9, 3) - 0.5) * 0.06);
  colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
}
globeGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
globeGeo.computeVertexNormals();
const globe = new THREE.Mesh(globeGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05 }));
scene.add(globe);

// ---------- Shared prop materials ----------
const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5a3a1a, roughness: 0.9 });
const foliageMat = new THREE.MeshStandardMaterial({ color: 0x3f8a3a, roughness: 0.85 });
const rockMat = new THREE.MeshStandardMaterial({ color: 0x7a7a7a, roughness: 0.9 });
const skinMat = new THREE.MeshStandardMaterial({ color: 0xd4a373, roughness: 0.8 });
const headMat = new THREE.MeshStandardMaterial({ color: 0xe8c39e, roughness: 0.8 });
const stoneToolMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.7 });
const metalToolMat = new THREE.MeshStandardMaterial({ color: 0xc8ccd2, roughness: 0.35, metalness: 0.8 });

// ---------- Trees ----------
const trees = new THREE.Group();
const trunkGeo = new THREE.CylinderGeometry(0.0018, 0.0026, 0.018, 5);
const foliageGeo = new THREE.ConeGeometry(0.011, 0.033, 6);
for (let i = 0; i < 900; i++) {
  const n = new THREE.Vector3().randomDirection();
  if (!isLand(n) || terrainElev(n) < 0.12) continue;
  const trunk = new THREE.Mesh(trunkGeo, trunkMat);
  const foliage = new THREE.Mesh(foliageGeo, foliageMat);
  foliage.position.y = 0.024;
  const g = new THREE.Group();
  g.add(trunk); g.add(foliage);
  g.position.copy(n.clone().multiplyScalar(surfaceRadius(n)));
  g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n.clone());
  g.scale.setScalar(0.7 + rand() * 0.7);
  trees.add(g);
}
scene.add(trees);

// ---------- Rocks ----------
const rocks = new THREE.Group();
for (let i = 0; i < 300; i++) {
  const n = new THREE.Vector3().randomDirection();
  if (!isLand(n)) continue;
  const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.005 + rand() * 0.004, 0), rockMat);
  rock.position.copy(n.clone().multiplyScalar(surfaceRadius(n)));
  rock.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n.clone());
  rocks.add(rock);
}
scene.add(rocks);

// ---------- Weather ----------
const SEASONS = [
  { key: 'spring', label: 'Spring', sun: 0xffffff, tint: new THREE.Color(0xffffff), foliage: new THREE.Color(0x2f6b2f), growth: 1.0 },
  { key: 'summer', label: 'Summer', sun: 0xfff2c8, tint: new THREE.Color(0xfff6d8), foliage: new THREE.Color(0x336f2a), growth: 0.9 },
  { key: 'autumn', label: 'Autumn', sun: 0xffcf9a, tint: new THREE.Color(0xffe0bb), foliage: new THREE.Color(0xa8622a), growth: 0.85 },
  { key: 'winter', label: 'Winter', sun: 0xd8e6ff, tint: new THREE.Color(0xdfeaff), foliage: new THREE.Color(0x3d5a4a), growth: 0.5 },
];
const WEATHER = {
  sunny: { label: 'Sunny', sunInt: 1.3, ambInt: 0.62, rain: 0, bg: 0x0a1024, wind: 0.15 },
  rainy: { label: 'Rainy', sunInt: 0.62, ambInt: 0.45, rain: 800, bg: 0x080c16, wind: 0.5 },
  storm: { label: 'Stormy', sunInt: 0.45, ambInt: 0.34, rain: 1400, bg: 0x05070d, wind: 1.0 },
};

const weather = {
  season: 0,
  seasonT: 0,
  seasonLength: 55,
  state: 'sunny',
  stateT: 0,
  stateLength: 22,
  flash: 0,
  sunInt: WEATHER.sunny.sunInt,
  ambInt: WEATHER.sunny.ambInt,
  wind: WEATHER.sunny.wind,
  bg: new THREE.Color(WEATHER.sunny.bg),
  targetBg: new THREE.Color(WEATHER.sunny.bg),
};

// rain is drawn as short radial streaks that fall inward toward the globe
const RAIN_COUNT = 1400;
const RAIN_LEN = 0.035;
const rainDir = new Float32Array(RAIN_COUNT * 3);
const rainR = new Float32Array(RAIN_COUNT);
const rainPos = new Float32Array(RAIN_COUNT * 6);
const rainGeo = new THREE.BufferGeometry();

function resetDrop(i, rMin, rMax) {
  const d = new THREE.Vector3().randomDirection();
  rainDir[i * 3] = d.x; rainDir[i * 3 + 1] = d.y; rainDir[i * 3 + 2] = d.z;
  rainR[i] = randRange(rMin, rMax);
}
function writeDrop(i) {
  const i3 = i * 3, i6 = i * 6;
  const x = rainDir[i3], y = rainDir[i3 + 1], z = rainDir[i3 + 2];
  const r = rainR[i];
  rainPos[i6] = x * r; rainPos[i6 + 1] = y * r; rainPos[i6 + 2] = z * r;
  rainPos[i6 + 3] = x * (r + RAIN_LEN);
  rainPos[i6 + 4] = y * (r + RAIN_LEN);
  rainPos[i6 + 5] = z * (r + RAIN_LEN);
}
for (let i = 0; i < RAIN_COUNT; i++) { resetDrop(i, 1.05, 2.4); writeDrop(i); }
rainGeo.setAttribute('position', new THREE.Float32BufferAttribute(rainPos, 3));

const rain = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({
  color: 0x9fc4ff, transparent: true, opacity: 0.5, depthWrite: false,
}));
rain.visible = false;
rain.frustumCulled = false;
scene.add(rain);

const seasonWeights = [
  { sunny: 0.55, rainy: 0.32, storm: 0.13 }, // spring
  { sunny: 0.68, rainy: 0.14, storm: 0.18 }, // summer
  { sunny: 0.40, rainy: 0.40, storm: 0.20 }, // autumn
  { sunny: 0.34, rainy: 0.24, storm: 0.42 }, // winter
];

function pickWeather() {
  const w = seasonWeights[weather.season];
  const r = rand();
  if (r < w.sunny) return 'sunny';
  if (r < w.sunny + w.rainy) return 'rainy';
  return 'storm';
}

function applyWeather(state) {
  weather.state = state;
  weather.stateT = randRange(16, 34);
  weather.targetBg.setHex(WEATHER[state].bg);
  rain.visible = state !== 'sunny';
  rain.material.opacity = state === 'storm' ? 0.85 : 0.65;
}

function updateWeather(dt) {
  weather.seasonT += dt;
  if (weather.seasonT >= weather.seasonLength) {
    weather.seasonT = 0;
    weather.season = (weather.season + 1) % SEASONS.length;
  }
  weather.stateT -= dt;
  if (weather.stateT <= 0) applyWeather(pickWeather());

  const tgt = WEATHER[weather.state];
  const k = 1 - Math.exp(-dt * 0.9);
  weather.sunInt += (tgt.sunInt - weather.sunInt) * k;
  weather.ambInt += (tgt.ambInt - weather.ambInt) * k;
  weather.wind += (tgt.wind - weather.wind) * k;
  weather.bg.lerp(weather.targetBg, k);

  // lightning during storms
  if (weather.state === 'storm' && weather.flash <= 0 && rand() < dt * 0.35) weather.flash = 0.1;
  if (weather.flash > 0) weather.flash = Math.max(0, weather.flash - dt);

  const season = SEASONS[weather.season];
  const flashBoost = weather.flash > 0 ? 0.9 : 0;
  sun.intensity = weather.sunInt + flashBoost * 2;
  sun.color.setHex(season.sun);
  ambient.intensity = weather.ambInt + flashBoost;
  ambient.color.setHex(weather.state === 'storm' ? 0x6677aa : 0x8899bb);
  sunMesh.visible = weather.state !== 'storm';
  sunMesh.material.color.setHex(season.sun);
  renderer.setClearColor(weather.bg);
  scene.background.copy(weather.bg);

  globe.material.color.lerp(season.tint, 1 - Math.exp(-dt * 0.4));
  foliageMat.color.lerp(season.foliage, 1 - Math.exp(-dt * 0.5));

  if (rain.visible) {
    const fall = (weather.state === 'storm' ? 0.6 : 0.35) * dt;
    const shown = Math.min(RAIN_COUNT, Math.floor(tgt.rain));
    for (let i = 0; i < shown; i++) {
      rainR[i] -= fall;
      if (rainR[i] < 1.02) resetDrop(i, 1.9, 2.5);
      writeDrop(i);
    }
    rainGeo.attributes.position.needsUpdate = true;
    rainGeo.setDrawRange(0, shown * 2);
  }
}

// ---------- Tech tree ----------
const TECHS = [
  { key: 'woodworking', label: 'Woodworking', cost: { wood: 30 }, needs: [] },
  { key: 'stoneTools', label: 'Stone tools', cost: { wood: 20, rock: 15 }, needs: ['woodworking'] },
  { key: 'metalTools', label: 'Metal tools', cost: { wood: 25, rock: 35, metal: 15 }, needs: ['stoneTools'] },
  { key: 'fishing', label: 'Fishing', cost: { wood: 25 }, needs: ['woodworking'] },
  { key: 'pastoralism', label: 'Pastoralism', cost: { wood: 35, food: 45 }, needs: ['fishing'] },
  { key: 'agriculture', label: 'Agriculture', cost: { wood: 45, rock: 25, food: 90 }, needs: ['pastoralism'] },
  { key: 'woodStructureBuilding', label: 'Wood structures', cost: { wood: 60 }, needs: ['woodworking'] },
  { key: 'rockStructureBuilding', label: 'Rock structures', cost: { wood: 30, rock: 60 }, needs: ['stoneTools', 'woodStructureBuilding'] },
  { key: 'metalStructureBuilding', label: 'Metal structures', cost: { wood: 40, rock: 40, metal: 50 }, needs: ['metalTools', 'rockStructureBuilding'] },
  { key: 'boatBuilding', label: 'Boat building', cost: { wood: 55 }, needs: ['stoneTools'] },
  { key: 'wheel', label: 'Wheel', cost: { wood: 45, rock: 20 }, needs: ['stoneTools'] },
];
const TECH_BY_KEY = Object.fromEntries(TECHS.map((t) => [t.key, t]));

// ---------- Tribe ----------
const tribe = {
  food: 25,
  wood: 12,
  rock: 8,
  metal: 0,
  techs: {},
  focusTech: null,
  searchSpot: null,
  gatherTick: 0,
  researchTick: 0,
  growthTick: 0,
};
for (const t of TECHS) tribe.techs[t.key] = false;

// ---------- People ----------
const people = [];
const NUM_PEOPLE = 40;

function makePerson() {
  const g = new THREE.Group();
  const cloth = new THREE.Color().setHSL(randRange(0.02, 0.12), randRange(0.35, 0.6), randRange(0.22, 0.4));
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.0032, 0.006, 3, 6), new THREE.MeshStandardMaterial({ color: cloth, roughness: 0.9 }));
  body.position.y = 0.0062;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.0031, 6, 6), headMat);
  head.position.y = 0.0132;
  g.add(body); g.add(head);
  g.userData.hasTool = false;
  return g;
}

function spawnPerson(normal) {
  const mesh = makePerson();
  mesh.position.copy(normal.clone().multiplyScalar(surfaceRadius(normal)));
  let vel = new THREE.Vector3().randomDirection();
  vel.sub(normal.clone().multiplyScalar(vel.dot(normal)));
  if (vel.lengthSq() < 1e-8) vel.set(1, 0, 0);
  scene.add(mesh);
  const p = {
    mesh,
    pos: normal.clone(),
    vel: vel.normalize(),
    speed: 0.0009 + rand() * 0.0007,
    turnTimer: rand() * 2,
    bob: rand() * Math.PI * 2,
  };
  people.push(p);
  return p;
}

function randomLandPoint(minElev) {
  for (let t = 0; t < 400; t++) {
    const n = new THREE.Vector3().randomDirection();
    if (isLand(n) && terrainElev(n) > (minElev ?? 0.15)) return n;
  }
  return largeIslands[0].c.clone();
}

// a point on land within a short walk of a given spot
function landNear(center, maxAngle, minElev = 0.15) {
  for (let t = 0; t < 400; t++) {
    const dir = center.clone()
      .add(new THREE.Vector3().randomDirection().multiplyScalar(randRange(0, maxAngle)))
      .normalize();
    if (isLand(dir) && terrainElev(dir) > minElev) return dir;
  }
  return center.clone();
}

// the tribe starts together on the first large island
for (let i = 0; i < NUM_PEOPLE; i++) spawnPerson(landNear(largeIslands[0].c, 0.3, 0.2));

// ---------- Search arrow ----------
function makeSearchArrow() {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0xffdd77, emissive: 0x886600, emissiveIntensity: 0.8 });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0022, 0.1, 6), mat);
  shaft.position.y = 0.05;
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.008, 0.024, 8), mat);
  tip.position.y = 0.112;
  g.add(shaft); g.add(tip);
  return g;
}
const searchArrow = makeSearchArrow();
scene.add(searchArrow);

function setSearchSpot(normal) {
  tribe.searchSpot = normal.clone().normalize();
  searchArrow.position.copy(tribe.searchSpot.clone().multiplyScalar(surfaceRadius(tribe.searchSpot)));
  searchArrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tribe.searchSpot.clone());
}

// ---------- Structures & boats ----------
const structures = new THREE.Group();
scene.add(structures);
const boats = new THREE.Group();
scene.add(boats);

const woodMat = new THREE.MeshStandardMaterial({ color: 0x8a5a2b, roughness: 0.85 });
const roofMat = new THREE.MeshStandardMaterial({ color: 0x4a2f16, roughness: 0.9 });
const stoneMat = new THREE.MeshStandardMaterial({ color: 0x8b8b8b, roughness: 0.95 });
const metalMat = new THREE.MeshStandardMaterial({ color: 0x8a9099, roughness: 0.6, metalness: 0.5 });

// the village grows where the tribe is told to gather, not at the average of
// everyone's position (which is often open ocean between islands)
function villageAnchor() {
  if (tribe.searchSpot) return tribe.searchSpot.clone();
  if (people.length > 0) return people[0].pos.clone();
  return largeIslands[0].c.clone();
}

function placeHut(kind, around) {
  for (let t = 0; t < 200; t++) {
    const dir = around.clone()
      .add(new THREE.Vector3().randomDirection().multiplyScalar(randRange(0.012, 0.11)))
      .normalize();
    if (!isLand(dir) || terrainElev(dir) < LAND_THRESHOLD + 0.05) continue;

    const g = new THREE.Group();
    if (kind === 'wood') {
      const walls = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.008, 0.009, 7), woodMat);
      walls.position.y = 0.0045;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(0.011, 0.013, 7), roofMat);
      roof.position.y = 0.0155;
      g.add(walls); g.add(roof);
    } else if (kind === 'rock') {
      const walls = new THREE.Mesh(new THREE.BoxGeometry(0.013, 0.009, 0.013), stoneMat);
      walls.position.y = 0.0045;
      const roof = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.003, 0.016), stoneMat);
      roof.position.y = 0.0105;
      g.add(walls); g.add(roof);
    } else {
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.008, 0.014), stoneMat);
      base.position.y = 0.004;
      g.add(base);
      for (const [dx, dz] of [[-0.005, -0.005], [0.005, -0.005], [-0.005, 0.005], [0.005, 0.005]]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.0016, 0.014, 0.0016), metalMat);
        post.position.set(dx, 0.012, dz);
        g.add(post);
      }
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.0016, 0.016), metalMat);
      frame.position.y = 0.019;
      g.add(frame);
    }
    g.position.copy(dir.clone().multiplyScalar(surfaceRadius(dir) + 0.001));
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    structures.add(g);
    return true;
  }
  return false;
}

function placeBoat(around) {
  for (let t = 0; t < 200; t++) {
    const dir = around.clone()
      .add(new THREE.Vector3().randomDirection().multiplyScalar(randRange(0.12, 0.5)))
      .normalize();
    const e = terrainElev(dir);
    if (e > LAND_THRESHOLD - 0.03 || e < -0.18) continue;
    const hull = new THREE.Mesh(new THREE.SphereGeometry(0.011, 10, 8), woodMat);
    hull.scale.set(1, 0.45, 2.1);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.001, 0.001, 0.02, 5), roofMat);
    mast.position.y = 0.009;
    const g = new THREE.Group();
    g.add(hull); g.add(mast);
    g.position.copy(dir.clone().multiplyScalar(R + 0.008));
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    g.userData.base = Math.PI * 2 * rand();
    boats.add(g);
    return true;
  }
  return false;
}

function equipTools(material) {
  for (const p of people) {
    if (p.mesh.userData.hasTool) {
      const prop = p.mesh.userData.tool;
      if (prop) prop.material = material;
      continue;
    }
    const tool = new THREE.Mesh(new THREE.BoxGeometry(0.0012, 0.006, 0.0012), material);
    tool.position.set(0.004, 0.008, 0.0008);
    p.mesh.add(tool);
    p.mesh.userData.hasTool = true;
    p.mesh.userData.tool = tool;
  }
}

function onTechUnlocked(key) {
  const around = villageAnchor();
  if (key === 'stoneTools') equipTools(stoneToolMat);
  if (key === 'metalTools') equipTools(metalToolMat);
  if (key === 'woodStructureBuilding') for (let i = 0; i < 4; i++) placeHut('wood', around);
  if (key === 'rockStructureBuilding') for (let i = 0; i < 3; i++) placeHut('rock', around);
  if (key === 'metalStructureBuilding') for (let i = 0; i < 2; i++) placeHut('metal', around);
  if (key === 'boatBuilding') for (let i = 0; i < 2; i++) placeBoat(around);
}

// ---------- UI ----------
const ui = {
  people: document.getElementById('sPeople'),
  food: document.getElementById('sFood'),
  wood: document.getElementById('sWood'),
  rock: document.getElementById('sRock'),
  metal: document.getElementById('sMetal'),
  season: document.getElementById('sSeason'),
  weather: document.getElementById('sWeather'),
  tech: document.getElementById('tech'),
  research: document.getElementById('research'),
};

function canAfford(cost) {
  for (const [k, v] of Object.entries(cost)) if ((tribe[k] ?? 0) < v) return false;
  return true;
}
function needsMet(tech) { return tech.needs.every((n) => tribe.techs[n]); }

function renderTechUI() {
  if (!ui.tech) return;
  let html = '';
  for (const t of TECHS) {
    const done = tribe.techs[t.key];
    const focused = tribe.focusTech === t.key;
    const stateText = done ? 'done' : canAfford(t.cost) && needsMet(t) ? 'ready' : 'locked';
    html += `<div class="row${done ? '' : ' locked'}${focused ? ' focus' : ''}" data-tech="${t.key}">` +
      `<span>${t.label}</span><span class="state">${stateText}</span></div>`;
  }
  ui.tech.innerHTML = html;
}

function renderStatsUI() {
  if (ui.people) ui.people.textContent = people.length;
  if (ui.food) ui.food.textContent = Math.floor(tribe.food);
  if (ui.wood) ui.wood.textContent = Math.floor(tribe.wood);
  if (ui.rock) ui.rock.textContent = Math.floor(tribe.rock);
  if (ui.metal) ui.metal.textContent = Math.floor(tribe.metal);
  if (ui.season) ui.season.textContent = SEASONS[weather.season].label;
  if (ui.weather) ui.weather.textContent = WEATHER[weather.state].label;
  if (ui.research) {
    const next = nextTech();
    ui.research.textContent = next ? `Researching: ${next.label}` : 'Waiting on resources';
  }
}

if (ui.tech) {
  ui.tech.addEventListener('click', (e) => {
    const row = e.target.closest('[data-tech]');
    if (!row) return;
    const key = row.dataset.tech;
    if (tribe.techs[key]) return;
    tribe.focusTech = tribe.focusTech === key ? null : key;
    renderAllUI();
  });
}

function renderAllUI() {
  renderTechUI();
  renderStatsUI();
}

// ---------- Research ----------
function nextTech() {
  const ready = TECHS.filter((t) => !tribe.techs[t.key] && needsMet(t) && canAfford(t.cost));
  if (ready.length === 0) return null;
  const focused = ready.find((t) => t.key === tribe.focusTech);
  return focused || ready[0];
}

function tryResearch() {
  const t = nextTech();
  if (!t) return;
  for (const [k, v] of Object.entries(t.cost)) tribe[k] -= v;
  tribe.techs[t.key] = true;
  if (tribe.focusTech === t.key) tribe.focusTech = null;
  onTechUnlocked(t.key);
  renderAllUI();
}

// ---------- Gathering ----------
function gatherWithin(spot, radius) {
  let count = 0;
  for (const p of people) if (angDist(p.pos, spot) < radius) count++;
  return count;
}

function gather(dt) {
  if (!tribe.searchSpot) return;
  const near = gatherWithin(tribe.searchSpot, 0.32);
  if (near === 0) return;

  const w = WEATHER[weather.state];
  const season = SEASONS[weather.season];
  const exposure = weather.state === 'storm' ? 0.55 : weather.state === 'rainy' ? 0.85 : 1.0;
  const effort = near * exposure;

  // bare hands can still pick up loose stone and deadwood, tools just make it far faster
  const woodFactor = tribe.techs.woodworking ? 2.0 : 1.0;
  const rockFactor = tribe.techs.stoneTools ? 1.6 : 0.45;
  const metalFactor = tribe.techs.stoneTools ? (tribe.techs.metalTools ? 1.6 : 0.7) : 0;

  tribe.wood += near * 0.045 * woodFactor * exposure * dt;
  tribe.rock += near * 0.028 * rockFactor * exposure * dt;
  tribe.metal += near * 0.010 * metalFactor * exposure * dt;

  // food: foraging plus agriculture/pastoralism/fishing boosts
  const foodFactor = 1.0
    + (tribe.techs.fishing ? 0.5 : 0)
    + (tribe.techs.pastoralism ? 0.7 : 0)
    + (tribe.techs.agriculture ? 1.2 : 0);
  tribe.food += effort * 0.010 * foodFactor * season.growth * dt;

  // upkeep
  tribe.food -= people.length * 0.006 * dt;
  if (tribe.food < 0) {
    tribe.food = 0;
    tribe.growthTick -= dt;
    if (tribe.growthTick <= -12 && people.length > 6) {
      tribe.growthTick = 0;
      const p = people.pop();
      scene.remove(p.mesh);
    }
  } else if (tribe.food > 55) {
    tribe.growthTick += dt;
    if (tribe.growthTick > 14 && people.length < 140) {
      tribe.growthTick = 0;
      tribe.food -= 30;
      spawnPerson(landNear(villageAnchor(), 0.25, 0.18));
    }
  }
}

// ---------- People movement ----------
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

function updatePeople(dt) {
  const spot = tribe.searchSpot;
  for (const p of people) {
    p.turnTimer -= dt;
    const normal = p.pos.clone();

    if (p.turnTimer <= 0) {
      p.turnTimer = 0.7 + rand() * 2.2;
      tmpA.copy(p.vel).add(new THREE.Vector3((rand() - 0.5) * 0.7, (rand() - 0.5) * 0.7, (rand() - 0.5) * 0.7));
      tmpA.sub(normal.clone().multiplyScalar(tmpA.dot(normal)));
      if (tmpA.lengthSq() > 1e-8) p.vel.copy(tmpA.normalize());
    }

    // guidance: drift toward the search spot when it is on the same landmass
    if (spot) {
      const d = angDist(p.pos, spot);
      if (d > 0.14 && d < 1.2) {
        tmpB.copy(spot).sub(p.pos);
        tmpB.sub(normal.clone().multiplyScalar(tmpB.dot(normal)));
        if (tmpB.lengthSq() > 1e-8) {
          tmpB.normalize();
          p.vel.lerp(tmpB, 0.09).normalize();
        }
      }
    }

    p.vel.sub(normal.clone().multiplyScalar(p.vel.dot(normal)));
    if (p.vel.lengthSq() < 1e-8) p.vel.set(1, 0, 0);
    p.vel.normalize();

    const step = p.vel.clone().multiplyScalar(p.speed * dt * 60);
    const newPos = p.pos.clone().add(step);
    const newN = newPos.clone().normalize();
    if (!isLand(newN)) {
      p.vel.negate();
      continue;
    }
    p.pos.copy(newN);
    p.mesh.position.copy(p.pos.clone().multiplyScalar(surfaceRadius(p.pos)));
    p.mesh.quaternion.setFromUnitVectors(UP, p.pos.clone());

    // small walk bob
    p.bob += dt * 8;
    p.mesh.position.addScaledVector(p.pos.clone(), Math.abs(Math.sin(p.bob)) * 0.0006);
  }
}

// ---------- Interaction ----------
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const canvas = renderer.domElement;

function groundPointFromPointer(e) {
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObject(globe, false);
  if (hits.length === 0) return null;
  const n = hits[0].point.clone().normalize();
  if (!isLand(n)) return null;
  return n;
}

let downAt = null;
canvas.addEventListener('pointerdown', (e) => { downAt = { x: e.clientX, y: e.clientY, t: performance.now() }; });
canvas.addEventListener('pointerup', (e) => {
  if (!downAt) return;
  const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
  const quick = performance.now() - downAt.t < 500;
  downAt = null;
  if (moved > 6 || !quick) return;
  const n = groundPointFromPointer(e);
  if (n) setSearchSpot(n);
});

// ---------- Boot ----------
setSearchSpot(largeIslands[0].c);
renderAllUI();

// ---------- Loop ----------
const clock = new THREE.Clock();
let uiTick = 0;

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);

  controls.update();
  // keep the world lit from the viewer's side so the near hemisphere reads clearly
  sun.position.copy(camera.position).normalize().multiplyScalar(5);
  sunMesh.position.copy(sun.position).normalize().multiplyScalar(4);
  fill.position.copy(camera.position).normalize().multiplyScalar(-4);
  updateWeather(dt);
  updatePeople(dt);

  tribe.gatherTick -= dt;
  if (tribe.gatherTick <= 0) {
    tribe.gatherTick = 0.1;
    gather(0.1);
  }

  tribe.researchTick -= dt;
  if (tribe.researchTick <= 0) {
    tribe.researchTick = 0.5;
    tryResearch();
  }

  // boats bob on the water
  for (const b of boats.children) {
    b.rotateY(dt * 0.15);
    b.position.copy(b.position.clone().normalize().multiplyScalar(R + 0.008 + Math.sin(clock.elapsedTime * 1.5 + b.userData.base) * 0.0015));
  }

  uiTick -= dt;
  if (uiTick <= 0) {
    uiTick = 0.25;
    renderAllUI();
  }

  renderer.render(scene, camera);
}
animate();

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
