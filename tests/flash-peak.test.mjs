// A storm (and rain) flash must paint at full strength whether the frame that
// draws it ran one sim step or five before drawing.
import * as THREE from 'three';
import { plainPage } from './helpers/page.mjs';
plainPage();

const { createSky } = await import('../src/world/sky.js');
const { createWeather } = await import('../src/sim/weather.js');

const STEP = 1 / 60;
const lum = (c) => c.r * 0.3 + c.g * 0.59 + c.b * 0.11;

function build(weatherKey) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const mats = { globeMat: new THREE.MeshStandardMaterial(), foliageMat: new THREE.MeshStandardMaterial() };
  const sky = createSky(scene, 1, new THREE.Vector3(0, 0, 1));
  const weather = createWeather(scene, 1);
  weather.restore({ season: 0, seasonT: 1, state: weatherKey, stateT: 1e6 });
  const meshes = scene.children.filter((o) => o.isMesh);
  const veil = meshes.find((o) => o.material.isMeshBasicMaterial && o.material.map);
  const haze = meshes.find((o) => o.material.isShaderMaterial && o.material.uniforms.uOpacity);
  sky.update(STEP, 0, weather.state, mats, 1); // prime: no flash yet
  return { sky, weather, mats, veil, haze };
}

// Light the veil and haze add over the planet: what the eye reads as the flash.
function shellLight({ veil, haze }) {
  return lum(veil.material.color) * veil.material.opacity
    + lum(haze.material.uniforms.uColor.value) * haze.material.uniforms.uOpacity.value;
}

function peak(weatherKey, stepsInFrame) {
  const b = build(weatherKey);
  const before = b.weather.state.flashSeq;
  let guard = 0;
  while (b.weather.state.flashSeq === before && guard++ < 4000) b.weather.update(STEP);
  if (b.weather.state.flashSeq === before) return null;
  for (let i = 1; i < stepsInFrame; i++) b.weather.update(STEP);
  const simFlash = b.weather.state.flash;
  b.sky.update(stepsInFrame * STEP, 1, b.weather.state, b.mats, 1);
  return { light: shellLight(b), simFlash: +simFlash.toFixed(4), veil: +b.veil.material.opacity.toFixed(3) };
}

const out = { errors: [] };
for (const key of ['storm', 'rainy']) {
  const one = peak(key, 1);
  const five = peak(key, 5);
  if (!one || !five) { out.errors.push(key + ': no flash started'); continue; }
  const diff = Math.abs(one.light - five.light) / Math.max(one.light, five.light);
  out[key] = {
    oneStep: { light: +one.light.toFixed(4), veil: one.veil, simFlashLeft: one.simFlash },
    fiveSteps: { light: +five.light.toFixed(4), veil: five.veil, simFlashLeft: five.simFlash },
    diffPercent: +(diff * 100).toFixed(2),
  };
  if (diff > 0.03) out.errors.push(`${key}: flash peak differs by ${(diff * 100).toFixed(1)}% between 1 and 5 steps`);
}
out.ok = out.errors.length === 0;
console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
