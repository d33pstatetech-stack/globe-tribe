import * as THREE from 'three';
import { createEngine, createControls, createCameraDirector, updateCameraClip } from './render/engine.js';
import { clamp01 } from './core/shared.js';
import { createQualityManager } from './render/quality.js';
import { createTerrain, LARGE_ISLANDS, LAND_THRESHOLD } from './world/terrain.js';
import { createSky } from './world/sky.js';
import { createNature } from './world/nature.js';
import { createStructures } from './world/structures.js';
import { createLightning } from './world/lightning.js';
import { createWeather, SEASONS } from './sim/weather.js';
import { createPeople } from './sim/people.js';
import { createTribe } from './sim/tribe.js';
import { createBirds } from './sim/birds.js';
import { createThunder } from './audio/thunder.js';
import { createHud } from './ui/hud.js';

// Bootstrap only: build systems, then run a decoupled loop — simulation in
// fixed 60 Hz steps, rendering (with interpolation) every frame.

const { renderer, scene, camera } = createEngine(LARGE_ISLANDS[0].c);
const terrain = createTerrain(scene);
// Ground level sits just above the tallest peaks; the far end is an orbital
// view with the whole planet small in the frame.
const GROUND_DIST = terrain.maxRadius + 0.25;
const SPACE_DIST = 24;
let spaceT = 0; // 0 at ground level, 1 at full orbital pull-back
const controls = createControls(camera, renderer.domElement, GROUND_DIST, SPACE_DIST);
const director = createCameraDirector(camera, controls);
const sky = createSky(scene, terrain.maxRadius, LARGE_ISLANDS[0].c);
sky.starMat.uniforms.uPixelRatio.value = renderer.getPixelRatio();

const weather = createWeather(scene, terrain.maxRadius);
const lightning = createLightning(scene, terrain.maxRadius);
const nature = createNature(scene, terrain);
nature.foliageMat.color.copy(SEASONS[0].foliage);
// Built once: the render loop passes the same weather-driven materials each frame.
const skyMats = { globeMat: terrain.globeMat, foliageMat: nature.foliageMat };
const structures = createStructures(scene, terrain);
const people = createPeople(scene, terrain);
const birds = createBirds(scene, terrain);

const tribe = createTribe({
  people,
  terrain,
  onUnlock(key) {
    if (key === 'stoneTools') people.equipStoneTools();
    if (key === 'metalTools') people.equipMetalTools();
    const around = tribe.state.searchSpot || LARGE_ISLANDS[0].c;
    if (key === 'woodStructureBuilding') for (let i = 0; i < 4; i++) structures.placeHut('wood', around);
    if (key === 'rockStructureBuilding') for (let i = 0; i < 3; i++) structures.placeHut('rock', around);
    if (key === 'metalStructureBuilding') for (let i = 0; i < 2; i++) structures.placeHut('metal', around);
    if (key === 'boatBuilding') for (let i = 0; i < 2; i++) structures.placeBoat(around);
  },
});
tribe.setSearchSpot(LARGE_ISLANDS[0].c);
structures.setSearchMarker(LARGE_ISLANDS[0].c);

const hud = createHud({ tribe, weather: weather.state, people });
hud.render();

// ---------- Sound: thunder stays off until the player asks for it ----------
const thunder = createThunder();
const soundBtn = document.getElementById('sound');
soundBtn.addEventListener('click', () => {
  // This click is the user gesture that lets the audio context start.
  const on = thunder.toggle();
  soundBtn.textContent = on ? 'Thunder on' : 'Thunder off';
  soundBtn.setAttribute('aria-pressed', String(on));
});

const quality = createQualityManager({
  renderer,
  sun: sky.sun,
  onPixelRatioChange: (pr) => { sky.starMat.uniforms.uPixelRatio.value = pr; },
});

// ---------- Interaction (click land to send the tribe) ----------
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const canvas = renderer.domElement;
let downAt = null;

canvas.addEventListener('pointerdown', (e) => {
  if (!e.isPrimary || (e.button !== undefined && e.button !== 0)) return;
  director.cancel(); // let the player take over mid-flight
  downAt = { x: e.clientX, y: e.clientY, t: performance.now() };
});
canvas.addEventListener('pointerup', (e) => {
  if (!downAt || !e.isPrimary) return;
  const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
  const quick = performance.now() - downAt.t < 500;
  downAt = null;
  if (moved > 6 || !quick) return;
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObject(terrain.globe, false);
  if (hits.length === 0) return;
  const n = hits[0].point.clone().normalize();
  const isLand = terrain.sampleElevation(n.x, n.y, n.z) > LAND_THRESHOLD;
  // From orbit, clicking anywhere on the planet flies the camera down there;
  // on land it also sends the tribe to search that spot.
  if (spaceT > 0) director.flyTo(n, GROUND_DIST);
  if (!isLand) return;
  tribe.setSearchSpot(n);
  structures.setSearchMarker(n);
});
canvas.addEventListener('pointercancel', () => { downAt = null; });

// ---------- Loop: fixed-step simulation, interpolated rendering ----------
const STEP = 1 / 60;
const clock = new THREE.Clock();
let acc = 0;
let time = 0;
let uiTimer = 0;
let firstFrame = true;

function simStep(dt) {
  weather.update(dt);
  people.step(dt, tribe.state.searchSpot);
  tribe.step(dt, weather.state);
}

renderer.setAnimationLoop(() => {
  const rawDt = clock.getDelta();
  const dt = Math.min(rawDt, 0.25);
  quality.update(rawDt * 1000);
  time += dt;

  acc += dt;
  let steps = 0;
  while (acc >= STEP && steps < 5) {
    simStep(STEP);
    acc -= STEP;
    steps++;
  }
  if (steps === 5) acc = 0; // drop backlog instead of a death spiral
  const alpha = steps === 5 ? 1 : acc / STEP;

  director.update(dt);
  controls.update();

  // 0 at ground level, 1 at full orbital pull-back. Drives the atmospheric
  // layers and lets the planet slowly turn while the player is out in space.
  const camDist = camera.position.length();
  spaceT = clamp01((camDist - GROUND_DIST - 0.5) / (SPACE_DIST - GROUND_DIST - 0.5));
  controls.autoRotate = spaceT > 0.2 && !director.flying;
  updateCameraClip(camera, camDist, terrain.maxRadius);

  sky.update(dt, time, weather.state, skyMats, spaceT);
  lightning.update(weather.state.lightning);
  thunder.update(weather.state.lightning, camera.position, spaceT);

  // Rain streaks read as a shell of specks from orbit, so fade them out with
  // distance; lightning still flashes through the cloud cover up there.
  const rainOpacity = weather.state.rainOpacity * (1 - spaceT);
  weather.rain.visible = weather.state.rainOn && rainOpacity > 0.01;
  weather.rain.material.opacity = rainOpacity;
  nature.update(time, weather.state.wind);
  structures.updateVisuals(dt, time);
  birds.update(dt);
  people.render(alpha);

  uiTimer -= dt;
  if (uiTimer <= 0) {
    uiTimer = 0.25;
    hud.render();
  }

  renderer.render(scene, camera);

  if (firstFrame) {
    firstFrame = false;
    hud.hideLoading();
  }
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  sky.starMat.uniforms.uPixelRatio.value = renderer.getPixelRatio();
});
