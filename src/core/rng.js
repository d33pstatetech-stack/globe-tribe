// Seeded RNG: world generation is fully deterministic for a given seed.
export const DEFAULT_SEED = 12345;
// The seed the world was generated from, kept apart from the running sequence
// so a save can record it and a reload can regenerate the same world.
let worldSeed = DEFAULT_SEED;
let seed = DEFAULT_SEED;

export function getWorldSeed() {
  return worldSeed;
}

// Must run before the world modules generate anything (see core/save.js).
export function setWorldSeed(next) {
  worldSeed = next >>> 0;
  seed = worldSeed;
}

export function rand() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}

export function randRange(a, b) {
  return a + (b - a) * rand();
}

// Isolated RNG stream (for canvas textures etc. so they don't consume the
// world-generation sequence).
export function makeLocalRng(start) {
  let s = start >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// Uniform random unit vector written into `out` (no allocation, SEEDED —
// unlike THREE.Vector3.randomDirection(), which uses Math.random()).
export function randomDirectionInto(out) {
  const u = rand() * 2 - 1;
  const theta = rand() * Math.PI * 2;
  const s = Math.sqrt(Math.max(0, 1 - u * u));
  out.set(s * Math.cos(theta), u, s * Math.sin(theta));
  return out;
}

// Random unit tangent at `normal`: projects a random direction onto the
// tangent plane, with a safe fallback if it lands parallel to the normal.
export function randomTangent(normal, out) {
  randomDirectionInto(out);
  out.addScaledVector(normal, -out.dot(normal));
  if (out.lengthSq() < 1e-8) {
    if (Math.abs(normal.x) > 0.9) out.set(0, 1, 0);
    else out.set(1, 0, 0);
    out.addScaledVector(normal, -out.dot(normal));
  }
  return out.normalize();
}
