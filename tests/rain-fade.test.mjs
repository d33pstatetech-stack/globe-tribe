// Rain must fade with the weather, not snap: the streak count and alpha are
// smoothed toward the WEATHER table, and nothing stores a rain flag.
import * as THREE from 'three';
import { createWeather, WEATHER } from '../src/sim/weather.js';

const scene = new THREE.Scene();
const weather = createWeather(scene, 1);
const out = { errors: [], samples: [] };
const s = weather.state;

// steady rain, restored so the values start at the table
weather.restore({ season: 0, seasonT: 1, state: 'rainy', stateT: 900 });
for (let i = 0; i < 180; i++) weather.update(1 / 60);
out.rainy = { count: Math.round(s.rainCount), alpha: +s.rainOpacity.toFixed(3) };
if (Math.abs(s.rainCount - WEATHER.rainy.rain) > 30) out.errors.push('rain count did not settle on the table: ' + s.rainCount);
if (Math.abs(s.rainOpacity - WEATHER.rainy.rainOpacity) > 0.02) out.errors.push('rain alpha did not settle on the table: ' + s.rainOpacity);

// weather flips to sunny with a long timer, so update() only eases the values
s.state = 'sunny';
s.stateT = 1e6;
for (let i = 0; i < 12; i++) { weather.update(0.1); out.samples.push(+s.rainOpacity.toFixed(3)); }
out.faded = { count: Math.round(s.rainCount), alpha: +s.rainOpacity.toFixed(3) };
const falling = out.samples.every((v, i) => i === 0 || v < out.samples[i - 1]);
if (!falling) out.errors.push('rain alpha did not fall every step: ' + out.samples.join(','));
if (out.samples[0] >= WEATHER.rainy.rainOpacity) out.errors.push('rain alpha snapped instead of fading');
if (out.faded.count > 300) out.errors.push('rain streaks stayed dense: ' + out.faded.count);

out.ok = out.errors.length === 0;
console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
