import * as THREE from 'three';
import { rand, randRange, randomDirectionInto } from '../core/rng.js';

export const SEASONS = [
  { key: 'spring', label: 'Spring', sun: 0xffffff, tint: new THREE.Color(0xffffff), foliage: new THREE.Color(0x4f9a43), growth: 1.0 },
  { key: 'summer', label: 'Summer', sun: 0xfff2c8, tint: new THREE.Color(0xfff6d8), foliage: new THREE.Color(0x529a3c), growth: 0.9 },
  { key: 'autumn', label: 'Autumn', sun: 0xffcf9a, tint: new THREE.Color(0xffe0bb), foliage: new THREE.Color(0xc47f36), growth: 0.85 },
  { key: 'winter', label: 'Winter', sun: 0xd8e6ff, tint: new THREE.Color(0xdfeaff), foliage: new THREE.Color(0x5e8070), growth: 0.5 },
];
export const WEATHER = {
  // rain: streak count, rainOpacity: streak alpha, fallSpeed: streak fall rate,
  // strikeRate/flashRate: lightning bolts and light flashes per second.
  sunny: { label: 'Sunny', sunInt: 2.1, ambInt: 0.9, rain: 0, rainOpacity: 0, fallSpeed: 0, strikeRate: 0, flashRate: 0, bg: 0x0a1024, wind: 0.15, cloudOp: 0.42, cloudCol: 0xffffff },
  rainy: { label: 'Rainy', sunInt: 1.15, ambInt: 0.85, rain: 800, rainOpacity: 0.65, fallSpeed: 0.35, strikeRate: 0.16, flashRate: 0.1, bg: 0x080c16, wind: 0.5, cloudOp: 0.78, cloudCol: 0x9fb0c4 },
  storm: { label: 'Stormy', sunInt: 0.85, ambInt: 0.8, rain: 1400, rainOpacity: 0.85, fallSpeed: 0.6, strikeRate: 0.55, flashRate: 0.35, bg: 0x05070d, wind: 1.0, cloudOp: 0.95, cloudCol: 0x5d6b82 },
};
// Seconds a lightning flash lasts. The renderer (world/sky.js) fades its own
// copy of this in real frame time, so the peak does not depend on frame rate.
export const FLASH_TIME = 0.12;

const seasonWeights = [
  { sunny: 0.55, rainy: 0.32, storm: 0.13 }, // spring
  { sunny: 0.68, rainy: 0.14, storm: 0.18 }, // summer
  { sunny: 0.40, rainy: 0.40, storm: 0.20 }, // autumn
  { sunny: 0.34, rainy: 0.24, storm: 0.42 }, // winter
];

// Simulation only: advances weather/season state in fixed steps and animates
// the rain streaks. Applying the state to lights/materials is sky.update().
export function createWeather(scene, maxRadius) {
  // Pooled lightning strikes, recorded here and drawn by world/lightning.js.
  const LIGHTNING_POOL = 8;
  const lightning = Array.from({ length: LIGHTNING_POOL },
    () => ({ active: false, dir: new THREE.Vector3(), age: 0, life: 0, seed: 1 }));
  const state = {
    season: 0,
    currentSeason: SEASONS[0],
    seasonT: 0,
    seasonLength: 55,
    state: 'sunny',
    stateT: 22,
    flash: 0,
    flashSeq: 0, // bumped when a flash starts; the renderer peaks on the change
    sunInt: WEATHER.sunny.sunInt,
    ambInt: WEATHER.sunny.ambInt,
    wind: WEATHER.sunny.wind,
    cloudOp: WEATHER.sunny.cloudOp,
    bg: new THREE.Color(WEATHER.sunny.bg),
    targetBg: new THREE.Color(WEATHER.sunny.bg),
    cloudCol: new THREE.Color(WEATHER.sunny.cloudCol),
    targetCloudCol: new THREE.Color(WEATHER.sunny.cloudCol),
    // Rain fall-out, smoothed toward the table like sunInt and cloudOp so a
    // shower fades in and out with the weather instead of snapping when the
    // state flips. The table stays the only place the numbers are set.
    rainCount: WEATHER.sunny.rain,
    rainOpacity: WEATHER.sunny.rainOpacity,
    lightning,
  };
  let strikeCursor = 0;
  let strikeSeq = 0;

  // Rain: short radial streaks falling inward toward the globe.
  const RAIN_COUNT = 1400;
  const RAIN_LEN = 0.035;
  const rainDir = new Float32Array(RAIN_COUNT * 3);
  const rainR = new Float32Array(RAIN_COUNT);
  const rainPos = new Float32Array(RAIN_COUNT * 6);
  const rainGeo = new THREE.BufferGeometry();
  const _rainVec = new THREE.Vector3();
  const floorR = maxRadius + 0.02;

  function resetDrop(i, rMin, rMax) {
    randomDirectionInto(_rainVec);
    rainDir[i * 3] = _rainVec.x; rainDir[i * 3 + 1] = _rainVec.y; rainDir[i * 3 + 2] = _rainVec.z;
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

  function pickWeather() {
    const w = seasonWeights[state.season];
    const r = rand();
    if (r < w.sunny) return 'sunny';
    if (r < w.sunny + w.rainy) return 'rainy';
    return 'storm';
  }
  function applyWeather(next) {
    state.state = next;
    state.stateT = randRange(16, 34);
    state.targetBg.setHex(WEATHER[next].bg);
    state.targetCloudCol.setHex(WEATHER[next].cloudCol);
  }

  // Put back a saved season and weather, with the smoothed light/cloud values
  // snapped so the loaded weather shows at once instead of fading in.
  function restore(saved) {
    if (!saved) return;
    const seasonIndex = Math.floor(Number(saved.season));
    if (seasonIndex >= 0 && seasonIndex < SEASONS.length) {
      state.season = seasonIndex;
      state.currentSeason = SEASONS[seasonIndex];
    }
    if (Number.isFinite(saved.seasonT)) {
      state.seasonT = Math.min(Math.max(saved.seasonT, 0), state.seasonLength);
    }
    const key = typeof saved.state === 'string' && WEATHER[saved.state] ? saved.state : state.state;
    applyWeather(key); // rewrites the targets and a random stateT
    if (Number.isFinite(saved.stateT)) state.stateT = Math.max(saved.stateT, 0);
    const tgt = WEATHER[key];
    state.sunInt = tgt.sunInt;
    state.ambInt = tgt.ambInt;
    state.wind = tgt.wind;
    state.cloudOp = tgt.cloudOp;
    state.rainCount = tgt.rain;
    state.rainOpacity = tgt.rainOpacity;
    state.bg.copy(state.targetBg);
    state.cloudCol.copy(state.targetCloudCol);
    state.flash = 0;
  }

  function update(dt) {
    state.seasonT += dt;
    if (state.seasonT >= state.seasonLength) {
      state.seasonT = 0;
      state.season = (state.season + 1) % SEASONS.length;
      state.currentSeason = SEASONS[state.season];
    }
    state.stateT -= dt;
    if (state.stateT <= 0) applyWeather(pickWeather());

    const tgt = WEATHER[state.state];
    const k = 1 - Math.exp(-dt * 0.9);
    state.sunInt += (tgt.sunInt - state.sunInt) * k;
    state.ambInt += (tgt.ambInt - state.ambInt) * k;
    state.wind += (tgt.wind - state.wind) * k;
    state.cloudOp += (tgt.cloudOp - state.cloudOp) * k;
    state.rainCount += (tgt.rain - state.rainCount) * k;
    state.rainOpacity += (tgt.rainOpacity - state.rainOpacity) * k;
    state.bg.lerp(state.targetBg, k);
    state.cloudCol.lerp(state.targetCloudCol, k);

    // Lightning: both rain and storms throw strikes; the flash brightness is
    // applied to the lights by sky.update().
    if (tgt.strikeRate > 0 && rand() < dt * tgt.strikeRate) {
      const strike = state.lightning[strikeCursor];
      strikeCursor = (strikeCursor + 1) % LIGHTNING_POOL;
      randomDirectionInto(strike.dir);
      strike.age = 0;
      strike.life = randRange(0.18, 0.34);
      strike.seed = ++strikeSeq;
      strike.active = true;
    }
    for (let i = 0; i < LIGHTNING_POOL; i++) {
      const strike = state.lightning[i];
      if (!strike.active) continue;
      strike.age += dt;
      if (strike.age >= strike.life) strike.active = false;
    }

    if (tgt.flashRate > 0 && state.flash <= 0 && rand() < dt * tgt.flashRate) {
      state.flash = FLASH_TIME;
      state.flashSeq++;
    }
    if (state.flash > 0) state.flash = Math.max(0, state.flash - dt);

    // Streaks keep falling while any are still visible, so a shower thins out
    // and fades instead of vanishing on the weather change. A fading shower
    // falls at the lightest rain speed: a speed that drops to zero would leave
    // the drops hanging in the air.
    if (state.rainOpacity > 0.005) {
      const fall = Math.max(tgt.fallSpeed, WEATHER.rainy.fallSpeed) * dt;
      const shown = Math.min(RAIN_COUNT, Math.round(state.rainCount));
      for (let i = 0; i < shown; i++) {
        rainR[i] -= fall;
        if (rainR[i] < floorR) resetDrop(i, 1.9, 2.5);
        writeDrop(i);
      }
      rainGeo.attributes.position.needsUpdate = true;
      rainGeo.setDrawRange(0, shown * 2);
    }
  }

  return { state, rain, update, restore };
}
