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

- Full-sphere procedural terrain (value noise + fbm, with a warped coastline) holding 4 large islands, ~18 small islands, and ocean that shades with depth.
- Trees, rocks, and 40 tribe members who start together on one island and wander on their own.
- Resources: wood, rock, and metal. Bare hands gather slowly; woodworking, stone tools, and metal tools make it much faster.
- A small tech tree that progresses by itself once resources are banked, and can be steered by clicking a tech in the panel.
- Tech made visible: stone and metal tools appear in the tribe's hands, wooden then stone then metal structures rise at the gather site, and boats appear on the water.
- Weather and seasons: sunny, rainy, and stormy spells (with rain streaks, storm lightning, dimmed light) drifting through spring, summer, autumn, and winter. Seasons tint the land and foliage, and change growth rates and storm frequency.
- Population grows when food is plentiful and shrinks when it runs out.
- Drag to rotate the globe, scroll to zoom, click land to send the tribe there.

## Files

- `index.html` — page shell, HUD panel, import map.
- `main.js` — globe, terrain, props, tribe simulation, tech tree, and weather.

## Not built yet

- Per-tribe resource priorities and multiple tribes.
- Fishing and farming as actions in the world rather than just resource multipliers.
- Sound, save/load, and mobile input tuning.
