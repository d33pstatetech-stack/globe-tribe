// Boots the real page (main.js) in jsdom with the real index.html, a stub
// renderer and a file-backed localStorage. Phase "first" plays and autosaves;
// phase "second" reloads from that save in a fresh process.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { indexHtml, ctx2d } from './helpers/page.mjs';

const phase = process.argv[2] === 'second' ? 'second' : process.argv[2] === 'first' ? 'first' : null;

// No phase given: run both phases as child processes, so each boots main.js
// with a fresh module registry, as a page reload would.
if (!phase) {
  const self = fileURLToPath(import.meta.url);
  const first = spawnSync(process.execPath, [self, 'first'], { stdio: 'inherit' });
  if (first.status !== 0) process.exit(first.status || 1);
  const second = spawnSync(process.execPath, [self, 'second'], { stdio: 'inherit' });
  process.exit(second.status === 0 ? 0 : 1);
}

const STORE = path.join(os.tmpdir(), 'globe-tribe-boot-store.json');
if (phase === 'first') { try { fs.unlinkSync(STORE); } catch { /* no old save */ } }
const data = fs.existsSync(STORE) ? JSON.parse(fs.readFileSync(STORE, 'utf8')) : {};
const localStorage = {
  getItem: (k) => (k in data ? data[k] : null),
  setItem: (k, v) => { data[k] = String(v); fs.writeFileSync(STORE, JSON.stringify(data)); },
  removeItem: (k) => { delete data[k]; fs.writeFileSync(STORE, JSON.stringify(data)); },
};

const dom = new JSDOM(indexHtml(), { url: 'https://example.test/' });
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
globalThis.localStorage = localStorage;

window.HTMLCanvasElement.prototype.getContext = () => ctx2d;
Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true });
let now = 0;
globalThis.performance = { now: () => (now += 16.7) };

const errors = [];
window.addEventListener('error', (e) => errors.push(String(e.message)));
process.on('uncaughtException', (e) => { errors.push(String(e)); });

await import('../src/main.js');
const loop = globalThis.__animationLoop;
if (!loop) { console.log(JSON.stringify({ ok: false, errors: ['no animation loop set'] })); process.exit(1); }

const frames = phase === 'first' ? 400 : 4;
for (let i = 0; i < frames; i++) loop();

const $ = (s) => document.querySelector(s);
const text = (s) => ($(s) ? $(s).textContent : null);
const out = {
  phase,
  frames,
  people: text('#sPeople'),
  god: text('#sGod'),
  mana: text('#sMana'),
  food: text('#sFood'),
  season: text('#sSeason'),
  weather: text('#sWeather'),
  rivals: [...document.querySelectorAll('#tribes .r')].map((r) => r.textContent),
  stancePressed: [...document.querySelectorAll('#stance button')].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent),
  powerButtons: [...document.querySelectorAll('#powers button')].map((b) => b.textContent),
  techRows: document.querySelectorAll('#tech .row').length,
  errors,
};

const saved = data['globeTribe.save'] ? JSON.parse(data['globeTribe.save']) : null;
out.saveVersion = saved ? saved.v : null;
out.savedTribes = saved ? saved.tribes.length : 0;
out.savedPeople = saved ? saved.tribes.map((t) => t.people) : null;
out.savedCameraDist = saved ? +Math.hypot(...saved.camera).toFixed(2) : null;

out.ok = errors.length === 0;
if (phase === 'first') {
  out.ok = out.ok && out.techRows === 11 && out.rivals.length === 3;
  out.ok = out.ok && out.saveVersion === 2 && out.savedTribes === 4;
  out.ok = out.ok && Number(out.people) > 0;
} else {
  out.ok = out.ok && out.people === String(saved.tribes[0].people);
  out.ok = out.ok && out.food === String(Math.floor(saved.tribes[0].food));
  out.ok = out.ok && out.mana === String(Math.floor(saved.tribes[0].mana));
  out.ok = out.ok && out.season === ['Spring', 'Summer', 'Autumn', 'Winter'][saved.season];
  out.ok = out.ok && out.weather === ['Sunny', 'Rainy', 'Stormy'][['sunny', 'rainy', 'storm'].indexOf(saved.weather)];
}
console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
