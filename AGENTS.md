# Globe Tribe — agent instructions

## Engine pin (read first)
- **three@0.180.0 exactly** (see import map in `index.html`). Vanilla `WebGLRenderer`, plain ES modules, **no build step, no React Three Fiber, no WebGPU/TSL**.
- Do not apply guidance from the `webgpu-threejs-tsl` skill or the R3F parts of other skill packs in this repo — they target a different renderer/major version. The WebGPU skill is installed for future reference only; revisit only on an explicit migration decision.
- Some installed Three.js skills target r186 — treat their API examples as "check against 0.180" and verify import paths/chunk names before use.

## Skills to use
- Broad game work: `threejs-game-director` (phase-gated; load specialists only when that phase starts).
- Simulation/architecture work: `world-sim-architecture` (custom skill: fixed timestep, SoA state, instancing, spherical spatial hash, disposal, screenshot verification). It complements the director; invoke both for sim/render changes.
- Targeted: `threejs-performance` (measure with `renderer.info` / frame-time EMA before optimizing), `threejs-geometry`, `threejs-lighting`, `threejs-animation`, `threejs-game-ui-designer`, `threejs-debug-profiler`, `threejs-qa-release`.
- No paid asset APIs (Tripo/Gemini/ElevenLabs): stay procedural/local. Do not add API keys to the repo or browser code.

## Architecture
- `src/main.js` — bootstrap + fixed-timestep loop only.
- `src/core/` — seeded RNG, integer-hash noise, shared scratch objects, spherical spatial hash.
- `src/world/` — terrain + elevation heightfield, sky/lighting/stars/clouds, instanced nature, structures/boats.
- `src/sim/` — weather, tribe/tech/gathering, people (struct-of-arrays + instanced limb animation), birds.
- `src/render/` — engine/camera/controls, adaptive quality manager.
- `src/ui/` — HUD (DOM built once, updated in place).
- Simulation advances only in fixed 60 Hz steps; rendering interpolates entity transforms. No per-frame allocations in sim/render loops. Entities render via `InstancedMesh` with shared geometry/materials.

## Run & verify
- Serve: `python3 -m http.server 8000` from the repo root, open http://localhost:8000.
- Tests: `npm install` once, then `npm test` runs every `tests/*.test.mjs` in Node with jsdom (boot, beacons, land, tribes, HUD, rain fade, flash peak).
- Rendering changes require a headless-browser screenshot check (console errors + visual inspection at globe scale and close-up) before reporting done.
- Keep world generation deterministic (seeded RNG only; no `Math.random()` in gen or sim).
