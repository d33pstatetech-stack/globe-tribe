# globe-tribe

A browser-based tribal god-simulator set on a small floating globe.

A condensed world of four large islands and a scattering of small ones floats in space. A tribe of directionless humanoids wanders the land on their own — you don't control them, you guide them. Click the ground to point the tribe at a place worth searching, and they'll drift toward it and gather what they find. The tribe researches a small tech tree on its own; click a tech to steer what they work on next. Unlocked tech shows up in the world as tools, huts, and boats.

## Running it

No build step. Any static file server works:

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000>. Three.js is loaded from a CDN via an import map, so no `npm install` is needed.

## What's in the world

- Full-sphere procedural terrain (value noise + fbm, with a warped coastline) holding 4 large islands, ~18 small islands, and ocean that shades with depth. Slope-based rock, highland snowfall, and polar sea ice are baked into the vertex colours; ocean glints in the sun while land stays matte.
- Instanced pine and broadleaf forests, grass tufts, and rocks — plus 40 tribe members (growing to 140) who start together on one island and wander on their own.
- Resources: wood, rock, and metal. Bare hands gather slowly; woodworking, stone tools, and metal tools make it much faster.
- A small tech tree that progresses by itself once resources are banked, and can be steered by clicking a tech in the panel. Ready techs are highlighted in the panel.
- Tech made visible: stone and metal tools appear in the tribe's hands, wooden then stone then metal structures rise at the gather site, and sailing boats appear on the water.
- Weather and seasons: sunny, rainy, and stormy spells (with rain streaks, storm lightning, dimmed light, and cloud cover that thickens) drifting through spring, summer, autumn, and winter. Seasons tint the land and foliage, and change growth rates and storm frequency.
- Population grows when food is plentiful and shrinks when it runs out.
- Drag to rotate the globe, scroll or pinch to zoom, click land to send the tribe there.

## Rendering & performance

- Three.js 0.180 with ACES tone mapping, a fixed sun with soft shadows, a fresnel atmosphere rim, a drifting procedural cloud layer, and twinkling shader stars.
- Nature and people are `InstancedMesh`es with shared geometry/materials — forests, rocks, and the whole tribe are a handful of draw calls instead of ~1,000+ meshes, and births/deaths allocate nothing.
- The per-frame simulation reuses scratch vectors/quaternions (no per-person allocation), terrain elevation is sampled once per query with dot-product island culling (verified identical to brute force), and the value-noise hash is integer-based instead of `Math.sin`.
- World generation is fully seeded/deterministic; the HUD updates in place at 4 Hz instead of rebuilding DOM.

## Files

- `index.html` — page shell, HUD panel, import map.
- `main.js` — globe, terrain, instanced props and people, tribe simulation, tech tree, weather, clouds, and atmosphere.

## Not built yet

- Per-tribe resource priorities and multiple tribes.
- Fishing and farming as actions in the world rather than just resource multipliers.
- Sound, save/load, and mobile input tuning.
