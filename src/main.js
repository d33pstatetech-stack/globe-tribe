import * as THREE from 'three';
// Imported early on purpose: it restores the saved seed before the world
// modules below generate terrain, nature and stars.
import { readSave, writeSave } from './core/save.js';
import { getWorldSeed } from './core/rng.js';
import { createEngine, createControls, createCameraDirector, updateCameraClip } from './render/engine.js';
import { clamp01, UP } from './core/shared.js';
import { createQualityManager } from './render/quality.js';
import { createTerrain, LARGE_ISLANDS, LAND_THRESHOLD } from './world/terrain.js';
import { createSky } from './world/sky.js';
import { createNature } from './world/nature.js';
import { createStructures } from './world/structures.js';
import { createLightning } from './world/lightning.js';
import { createLinks } from './world/links.js';
import { createWeather, SEASONS } from './sim/weather.js';
import { createPeople } from './sim/people.js';
import { createTribes } from './sim/tribes.js';
import { createBirds } from './sim/birds.js';
import { createThunder } from './audio/thunder.js';
import { createHud } from './ui/hud.js';
import { createVillageLabels } from './ui/labels.js';

// Bootstrap only: build systems, then run a decoupled loop — simulation in
// fixed 60 Hz steps, rendering (with interpolation) every frame.

const { renderer, scene, camera } = createEngine(LARGE_ISLANDS[0].c);
const terrain = createTerrain(scene);
// Ground level sits just above the tallest peaks; the far end is an orbital
// view with the whole planet in the frame and a readable haze rim.
const GROUND_DIST = terrain.maxRadius + 0.25;
// A fixed orbit distance leaves the planet small on a short phone screen, so
// the far end follows the room on screen: the planet grows until its names
// just fit in the clear space around it. Twelve stays the widest pull-back.
const MAX_SPACE_DIST = 12;
const NAME_ROOM = 30; // pixels a village name needs past the planet edge

// How far the camera must sit for the ground disc to fit the clear space.
// Only a short screen pulls the planet in closer; every other shape keeps the
// wide view it had. There the hint bar is at the top and the tribe sheet at
// the bottom, both the full width, so only their inner edges set the room.
function spaceDistance(width, height) {
  if (height >= 520) return MAX_SPACE_DIST;
  const top = document.getElementById('hint').getBoundingClientRect().bottom;
  const bottom = document.getElementById('panel').getBoundingClientRect().top;
  const clear = Math.min(height / 2 - top, bottom - height / 2, width / 2);
  const radiusPx = Math.max(18, clear - NAME_ROOM);
  const fovTan = Math.tan((camera.fov * Math.PI) / 360);
  const dist = (terrain.maxRadius * height) / (2 * radiusPx * fovTan);
  return Math.min(MAX_SPACE_DIST, Math.max(GROUND_DIST + 0.6, dist));
}

let SPACE_DIST = spaceDistance(window.innerWidth, window.innerHeight);
// Slow orbit turn, in radians per second: one full turn in about two minutes.
const ORBIT_TURN = 0.05;
let spaceT = 0; // 0 at ground level, 1 at full orbital pull-back
const controls = createControls(camera, renderer.domElement, GROUND_DIST, SPACE_DIST);
let orbitDragging = false;
controls.addEventListener('start', () => { orbitDragging = true; });
controls.addEventListener('end', () => { orbitDragging = false; });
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

// One tribe per large land mass, each with its own god. Tribe 0 belongs to the
// player; the other gods are run by sim/tribes.js inside the fixed sim step.
const tribes = createTribes({
  people,
  terrain,
  structures,
  onUnlock(id, key) {
    if (key === 'stoneTools') people.equipStoneTools();
    if (key === 'metalTools') people.equipMetalTools();
    const owner = tribes.list[id];
    const around = owner && owner.state.searchSpot ? owner.state.searchSpot : LARGE_ISLANDS[id % LARGE_ISLANDS.length].c;
    if (key === 'woodStructureBuilding') for (let i = 0; i < 3; i++) structures.placeHut('wood', around);
    if (key === 'rockStructureBuilding') for (let i = 0; i < 3; i++) structures.placeHut('rock', around);
    if (key === 'metalStructureBuilding') for (let i = 0; i < 2; i++) structures.placeHut('metal', around);
    if (key === 'boatBuilding') for (let i = 0; i < 2; i++) structures.placeBoat(around);
  },
});
const playerTribe = tribes.player;
// Lines between villages, drawn while the tribes trade or raid each other.
const links = createLinks(scene);
structures.setSearchMarker(playerTribe.state.searchSpot);
// One coloured beacon per tribe, so all three villages show from orbit. The
// first one belongs to the player and follows the search marker.
for (const t of tribes.list) structures.addVillageBeacon(t.state.searchSpot, t.state.color);
// Village names beside those beacons, and the screen spots a tap needs.
const labels = createVillageLabels({ list: tribes.list });

// ---------- Save/load: a reload keeps the world the player left ----------
const SAVE_EVERY = 5; // seconds between autosaves
const savedGame = readSave();
let saveTimer = SAVE_EVERY;

function captureGame() {
  return {
    seed: getWorldSeed(),
    season: weather.state.season,
    seasonT: weather.state.seasonT,
    weather: weather.state.state,
    weatherT: weather.state.stateT,
    ...tribes.capture(),
    camera: camera.position.toArray(),
  };
}

function restoreGame(data) {
  if (!data) return;

  // Weather and season first: growth rates and the HUD labels follow them.
  weather.restore({ season: data.season, seasonT: data.seasonT, state: data.weather, stateT: data.weatherT });

  // Every tribe gets its spot, tech, resources, god state and people back.
  tribes.restore(data);

  // Camera: same point, clamped to the zoom range the controls allow.
  if (Array.isArray(data.camera) && data.camera.length === 3) {
    const px = data.camera[0];
    const py = data.camera[1];
    const pz = data.camera[2];
    const len = Math.hypot(px, py, pz);
    if (Number.isFinite(len) && len > 1e-6) {
      const dist = Math.min(Math.max(len, controls.minDistance), controls.maxDistance);
      camera.position.set(px, py, pz).setLength(dist);
      camera.lookAt(0, 0, 0);
      controls.update();
    }
  }
}

restoreGame(savedGame);

const hud = createHud({ tribes, weather: weather.state, people });
hud.render();

// ---------- Sound: thunder stays off until the player asks for it ----------
const THUNDER_PREF = 'globeTribe.thunder';
const thunder = createThunder();
const soundBtn = document.getElementById('sound');
let isOn = false;      // what the audio engine is doing right now
let pendingOn = false; // saved "on" that is waiting for the first gesture

function paintSound() {
  const shown = isOn || pendingOn;
  soundBtn.textContent = shown ? 'Thunder on' : 'Thunder off';
  soundBtn.setAttribute('aria-pressed', String(shown));
}

function setSound(on, save) {
  isOn = thunder.set(on);
  paintSound();
  if (!save) return;
  // Storage can be blocked (private mode); the game must still play without it.
  try { localStorage.setItem(THUNDER_PREF, isOn ? 'on' : 'off'); } catch { /* not saved */ }
}

// This click is the user gesture that lets the audio context start.
soundBtn.addEventListener('click', () => {
  pendingOn = false;
  setSound(!isOn, true);
});

try { pendingOn = localStorage.getItem(THUNDER_PREF) === 'on'; } catch { /* nothing saved */ }
paintSound();
if (pendingOn) {
  // A saved "on" cannot start audio by itself: browsers only allow that from a
  // gesture. So the first click or key press anywhere turns thunder back on.
  const resume = () => {
    window.removeEventListener('pointerdown', resume, true);
    window.removeEventListener('keydown', resume, true);
    pendingOn = false;
    setSound(true, false);
  };
  window.addEventListener('pointerdown', resume, true);
  window.addEventListener('keydown', resume, true);
}

// ---------- Thunder note: it follows the sky ----------
// The note sits beside the sound button while the weather is wet, so a storm
// that starts on its own still points at the thunder. It goes away when the
// sun returns. The weather alone decides: the note stays while thunder is on,
// because the sky is still stormy. Only a change of state touches the DOM, so
// the note costs nothing on a dry frame.
const soundHint = document.getElementById('soundHint');
let soundHintShown = false;

function paintSoundHint() {
  if (!soundHint) return;
  const wet = weather.state.state !== 'sunny';
  if (wet === soundHintShown) return;
  soundHintShown = wet;
  soundHint.hidden = !wet;
}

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
  // A tap on a beacon flies to that village and opens its numbers. Do this
  // first: the beacon sits above the ground, so the ray misses it.
  const tapped = labels.hitTest(e.clientX - rect.left, e.clientY - rect.top);
  if (tapped) {
    director.flyTo(tapped.state.searchSpot, GROUND_DIST);
    hud.select(tapped.state.id);
    return;
  }
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObject(terrain.globe, false);
  if (hits.length === 0) return;
  const n = hits[0].point.clone().normalize();
  const isLand = terrain.sampleElevation(n.x, n.y, n.z) > LAND_THRESHOLD;
  // From orbit, clicking anywhere on the planet flies the camera down there;
  // on land it also sends the tribe to search that spot. Flat water has no
  // landmark at ground level, so a sea tap comes down on the nearest shore of
  // that part of the planet instead of staring at an empty blue screen.
  if (spaceT > 0) director.flyTo(isLand ? n : (terrain.nearestLand(n) || n), GROUND_DIST);
  if (!isLand) return;
  // The tribe only walks its own island; land elsewhere is a camera target only.
  if (!playerTribe.ownsIsland(n)) {
    tribes.sayPlayer("Another tribe's island. Your tribe stays on its own land.");
    return;
  }
  playerTribe.setSearchSpot(n);
  structures.setSearchMarker(n);
  hud.select(playerTribe.state.id); // moving your own tribe closes a rival panel
});
canvas.addEventListener('pointercancel', () => { downAt = null; });

// ---------- Loop: fixed-step simulation, interpolated rendering ----------
const STEP = 1 / 60;
// Read-only frame stats, only with ?stats in the URL, for measuring cost.
const wantStats = new URLSearchParams(window.location.search).has('stats');
let avgMs = 0;
const clock = new THREE.Clock();
let acc = 0;
let time = 0;
let uiTimer = 0;
let firstFrame = true;

function simStep(dt) {
  weather.update(dt);
  people.step(dt, tribes.spots);
  tribes.step(dt, weather.state);
}

renderer.setAnimationLoop(() => {
  const rawDt = clock.getDelta();
  const dt = Math.min(rawDt, 0.25);
  quality.update(rawDt * 1000);
  const ms = rawDt * 1000;
  avgMs = avgMs ? avgMs * 0.92 + ms * 0.08 : ms;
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
  // The slow planet turn is applied here, in real time, and not through
  // controls.autoRotate: that adds a fixed angle per update, so on a slow
  // machine the planet would look frozen and on a fast one it would race.
  if (spaceT > 0.2 && !director.flying && !orbitDragging) {
    camera.position.applyAxisAngle(UP, ORBIT_TURN * dt);
    camera.lookAt(0, 0, 0);
  }
  // Shadows are ground detail; past the halfway zoom they only cost a depth pass.
  quality.shadowsAllowed = spaceT < 0.45;
  updateCameraClip(camera, camDist, terrain.maxRadius);

  sky.update(dt, time, weather.state, skyMats, spaceT);
  // The strike glow is told the haze colour, so it knows how hard to push to
  // stand out of the haze.
  lightning.update(weather.state.lightning, spaceT, weather.state.cloudCol);
  thunder.update(weather.state.lightning, camera.position, spaceT);
  paintSoundHint();

  // Rain streaks are drops in a shell around the planet, so from orbit they
  // read as specks of noise on the sky. Fade them out fast with distance, so
  // none survive past the halfway pull-back; lightning still flashes through
  // the cloud cover up there. The sim smooths state.rainOpacity, so this fades
  // with the rest of the weather.
  const rainOpacity = weather.state.rainOpacity * Math.max(0, 1 - spaceT * 2.2);
  weather.rain.visible = rainOpacity > 0.01;
  weather.rain.material.opacity = rainOpacity;
  nature.update(time, weather.state.wind);
  structures.updateVisuals(time, spaceT, camDist, camera.position);
  links.update(tribes.list, tribes.links, spaceT, camera.position);
  labels.update(camera, spaceT, window.innerWidth, window.innerHeight);
  birds.update(dt);
  people.render(alpha);

  saveTimer -= dt;
  if (saveTimer <= 0) {
    saveTimer = SAVE_EVERY;
    writeSave(captureGame());
  }

  uiTimer -= dt;
  if (uiTimer <= 0) {
    uiTimer = 0.25;
    hud.render();
  }

  renderer.render(scene, camera);

  if (wantStats) {
    window.__globeWeather = weather.state; // for flash tests only
    window.__globeStats = {
      get ms() { return avgMs; },
      get dist() { return camera.position.length(); },
      get spaceT() { return spaceT; },
      get spaceDist() { return SPACE_DIST; },
      // Camera direction, for the orbit checks: it turns with the slow spin.
      get camDir() { return [+camera.position.x.toFixed(4), +camera.position.y.toFixed(4), +camera.position.z.toFixed(4)]; },
      get planetPx() { return (terrain.maxRadius / (camera.position.length() * Math.tan((camera.fov * Math.PI) / 360))) * (window.innerHeight / 2); },
      get level() { return quality.level; },
      get dpr() { return renderer.getPixelRatio(); },
      get calls() { return renderer.info.render.calls; },
      get tris() { return renderer.info.render.triangles; },
      get geometries() { return renderer.info.memory.geometries; },
      get links() { return tribes.links.map((l) => l.kind); },
    };
  }

  if (firstFrame) {
    firstFrame = false;
    hud.hideLoading();
  }
});

// Last write when the page is closed or reloaded, between autosaves.
window.addEventListener('pagehide', () => { writeSave(captureGame()); });

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  sky.starMat.uniforms.uPixelRatio.value = renderer.getPixelRatio();
  // A new window shape moves the free space, so the orbit end moves with it.
  SPACE_DIST = spaceDistance(window.innerWidth, window.innerHeight);
  controls.maxDistance = SPACE_DIST;
  if (camera.position.length() > SPACE_DIST) {
    camera.position.setLength(SPACE_DIST);
    controls.update();
  }
});
