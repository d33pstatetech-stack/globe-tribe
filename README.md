# globe-tribe

A browser-based tribal god-simulator set on a small floating globe.

A condensed world of four large islands and a scattering of small ones floats in space. A tribe of directionless humanoids wanders the land on their own — you don't control them, you guide them. Click the ground to point the tribe at a place worth searching, and they'll drift toward it and gather what they find.

## Running it

No build step. Any static file server works:

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000>. Three.js is loaded from a CDN via an import map, so no `npm install` is needed.

## What's in the world

- Full-sphere procedural terrain (value noise + fbm) with 4 large islands, ~18 small islands, and ocean that shades with depth.
- ~260 trees, ~120 rocks, and 40 wandering tribe members who stay on land.
- Resources: wood, rock, and metal. Wood is gathered from the start; rock needs stone tools, metal needs metal tools.
- Small tech tree that unlocks on its own once enough resources are banked: woodworking, stone tools, metal tools, wooden/rock/metal structure building, fishing, pastoralism, agriculture, boat building, and the wheel.
- Drag to rotate the globe, scroll to zoom.

## Files

- `index.html` — page shell, HUD panel, import map.
- `main.js` — globe, terrain, props, tribe simulation, and tech tree.

## Not built yet

- Weather (sunny / rainy / stormy) and seasons.
- Visible effects from unlocked tech — structures, boats, tools on the people.
- Per-tribe resource priorities.
