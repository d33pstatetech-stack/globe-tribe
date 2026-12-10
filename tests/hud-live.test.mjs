// The status and event lines must follow the game: the current weather, the
// freshest god event anywhere (rivals included), then clear once stale.
import * as THREE from 'three';
import { pageWithMarkup } from './helpers/page.mjs';
pageWithMarkup();

const { createTerrain } = await import('../src/world/terrain.js');
const { createStructures } = await import('../src/world/structures.js');
const { createPeople } = await import('../src/sim/people.js');
const { createTribes } = await import('../src/sim/tribes.js');
const { createWeather } = await import('../src/sim/weather.js');
const { createHud } = await import('../src/ui/hud.js');

const scene = new THREE.Scene();
const terrain = createTerrain(scene);
const structures = createStructures(scene, terrain);
const people = createPeople(scene, terrain);
const tribes = createTribes({ people, terrain, structures, onUnlock() {} });
const weather = createWeather(scene, 1);
const hud = createHud({ tribes, weather: weather.state, people });

const text = (s) => (document.querySelector(s) ? document.querySelector(s).textContent : null);
const out = { errors: [], steps: {} };
const snap = (label) => {
  hud.render();
  out.steps[label] = { weather: text('#sWeather'), power: text('#sPower'), event: text('#sEvent') };
  return out.steps[label];
};
const ok = (c, m) => { if (!c) out.errors.push(m); };

// 1. weather line follows the weather
const sunny = snap('sunny');
ok(sunny.weather === 'Sunny', 'weather line should read Sunny, got ' + sunny.weather);
weather.restore({ season: 0, seasonT: 1, state: 'storm', stateT: 1e6 });
const storm = snap('storm');
ok(storm.weather === 'Stormy', 'weather line should follow to Stormy, got ' + storm.weather);

// 2. a rival event shows while it is fresh, with the rival named
tribes.player.state.mana = 100;
const quakeOk = tribes.usePower('quake');
ok(quakeOk, 'quake should fire so a rival event exists');
const quaked = snap('quake');
const target = tribes.list.find((t) => t.state.lastEvent.startsWith('Quake from'));
ok(!!target, 'a rival should hold the quake event');
ok(quaked.power.includes('Quake hit'), 'status line shows the player power: ' + quaked.power);
ok(quaked.event.includes('Quake from') && quaked.event.startsWith(target.state.name + ':'),
  'event line shows the rival event with its name: ' + quaked.event);

// 3. the newest message wins: the player's own line drops the name prefix
tribes.usePower('bless');
const blessed = snap('bless');
ok(blessed.power.startsWith('Blessing') && !blessed.power.startsWith(tribes.player.state.name + ':'), 'player status has no name prefix: ' + blessed.power);

// 3b. a hint from the click handler shows on the status line too
const hint = 'Another tribe\'s island. Your tribe stays on its own land.';
tribes.sayPlayer(hint);
const hinted = snap('hint');
ok(hinted.power === hint, 'status line shows a click hint: ' + hinted.power);

// 4. messages age out instead of latching
for (const t of tribes.list) { t.state.stance = 0; t.state.thinkT = 1e9; }
for (let i = 0; i < 30; i++) tribes.step(0.5, weather.state); // 15 s
const stale = snap('after15s');
ok(stale.power === '', 'status line should clear after 15 s, got ' + stale.power);
ok(stale.event === '', 'event line should clear after 15 s, got ' + stale.event);

// 5. weather still tracked at the end
weather.restore({ season: 0, seasonT: 1, state: 'rainy', stateT: 1e6 });
const rainy = snap('rainy');
ok(rainy.weather === 'Rainy', 'weather line should follow to Rainy, got ' + rainy.weather);

out.ok = out.errors.length === 0;
console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
