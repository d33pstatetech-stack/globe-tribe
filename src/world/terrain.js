import * as THREE from 'three';
import { randRange, randomDirectionInto, randomTangent } from '../core/rng.js';
import { fbm } from '../core/noise.js';
import { T, clamp01 } from '../core/shared.js';

export const WORLD_R = 1.0;
const SEG_W = 256;
const SEG_H = 128;
export const LAND_THRESHOLD = 0.05;
export const ELEV_SCALE = 0.12;

export function radiusForElev(e) {
  return WORLD_R + Math.max(0, e) * ELEV_SCALE;
}

// ---------- Land masses (module-level so camera/sky can use island 0) ----------
function sph(lat, lon) {
  return new THREE.Vector3(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon));
}
function island(lat, lon, radius, height, warpScale) {
  return {
    c: sph(lat, lon), radius, height, warpScale,
    // If dot(normal, centre) is below cos(radius + maxWarp) the island cannot
    // possibly contribute — lets terrainElevExact() skip the acos() entirely.
    cosLimit: Math.cos(radius + 0.45 * warpScale + 0.002),
  };
}
export const LARGE_ISLANDS = [
  island(0.4, 0.0, 0.55, 0.9, 0.06),
  island(-0.35, 2.2, 0.6, 0.85, 0.06),
  island(0.55, 4.0, 0.5, 0.95, 0.06),
  island(-0.1, 5.5, 0.45, 0.8, 0.06),
];
export const SMALL_ISLANDS = [];
for (let i = 0; i < 18; i++) {
  SMALL_ISLANDS.push(island(
    randRange(-1.2, 1.2), randRange(0, Math.PI * 2),
    randRange(0.08, 0.16), randRange(0.4, 0.7), 0.02,
  ));
}
const ALL_ISLANDS = [...LARGE_ISLANDS, ...SMALL_ISLANDS];

// coastline warp keeps islands from reading as perfect circles
function coastWarp(x, y, z) {
  return (fbm(x * 5 + 11, y * 5 + 3, z * 5 + 7, 3) - 0.5) * 0.9;
}

// Exact elevation at unit direction (x, y, z). World generation only —
// runtime queries go through the heightfield sampler built below.
export function terrainElevExact(x, y, z) {
  let e = -0.25;
  let warp = 0;
  let warpReady = false;
  for (const is of ALL_ISLANDS) {
    const dot = x * is.c.x + y * is.c.y + z * is.c.z;
    if (dot < is.cosLimit) continue;
    if (!warpReady) { warp = coastWarp(x, y, z); warpReady = true; }
    const d = Math.acos(Math.max(-1, Math.min(1, dot))) + warp * is.warpScale;
    if (d < is.radius) { const t = 1 - d / is.radius; e += is.height * t * t; }
  }
  e += (fbm(x * 7, y * 7, z * 7, 4) - 0.5) * 0.3;
  e += (fbm(x * 19, y * 19, z * 19, 3) - 0.5) * 0.16;
  return e;
}

// ---------- Terrain colours ----------
const C_DEEP = new THREE.Color().setHSL(0.58, 0.72, 0.16);
const C_SHALLOW = new THREE.Color().setHSL(0.53, 0.62, 0.36);
const C_SAND = new THREE.Color().setHSL(0.13, 0.42, 0.66);
const C_GRASS = new THREE.Color().setHSL(0.28, 0.48, 0.33);
const C_HIGH = new THREE.Color().setHSL(0.10, 0.26, 0.56);
const C_ROCK = new THREE.Color(0x6b6259);
const C_SNOW = new THREE.Color(0xeef2f5);
const C_ICE = new THREE.Color(0xd8e6ee);

function colorForElev(e, out) {
  if (e <= LAND_THRESHOLD) {
    const t = clamp01((e + 0.25) / (LAND_THRESHOLD + 0.25));
    out.copy(C_DEEP).lerp(C_SHALLOW, Math.pow(t, 2.2));
    if (e > LAND_THRESHOLD - 0.05) out.lerp(C_SAND, (e - (LAND_THRESHOLD - 0.05)) / 0.05);
  } else {
    const t = clamp01((e - LAND_THRESHOLD) / 0.09);
    out.copy(C_SAND).lerp(C_GRASS, t);
    if (e > 0.6) out.lerp(C_HIGH, clamp01((e - 0.6) / 0.35));
  }
  return out;
}

// ---------- Terrain factory ----------
export function createTerrain(scene) {
  const geo = new THREE.SphereGeometry(WORLD_R, SEG_W, SEG_H);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.02 });
  // Ocean glints, land stays matte: roughness varies by per-vertex elevation.
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aElev;\nvarying float vElev;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvElev = aElev;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vElev;')
      .replace('#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.38, 0.95, smoothstep(0.015, 0.10, vElev));');
  };
  mat.customProgramCacheKey = () => 'globe-elev-roughness';

  const posAttr = geo.attributes.position;
  const count = posAttr.count;
  const colors = new Float32Array(count * 3);
  const elevations = new Float32Array(count); // doubles as the heightfield grid
  const col = new THREE.Color();
  let maxRadius = WORLD_R;

  for (let i = 0; i < count; i++) {
    const x = posAttr.getX(i), y = posAttr.getY(i), z = posAttr.getZ(i);
    const inv = 1 / Math.hypot(x, y, z);
    const nx = x * inv, ny = y * inv, nz = z * inv;
    const e = terrainElevExact(nx, ny, nz);
    elevations[i] = e;
    const r = radiusForElev(e);
    if (r > maxRadius) maxRadius = r;
    posAttr.setXYZ(i, nx * r, ny * r, nz * r);
    colorForElev(e, col);
    if (e <= LAND_THRESHOLD) col.offsetHSL(0, 0, (fbm(nx * 9, ny * 9, nz * 9, 3) - 0.5) * 0.06);
    colors[i * 3] = col.r; colors[i * 3 + 1] = col.g; colors[i * 3 + 2] = col.b;
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('aElev', new THREE.Float32BufferAttribute(elevations, 1));
  geo.computeVertexNormals();

  // Second pass with finished normals: steep = rock, flat high land = snow,
  // polar seas grow broken ice.
  const normAttr = geo.attributes.normal;
  for (let i = 0; i < count; i++) {
    const px = posAttr.getX(i), py = posAttr.getY(i), pz = posAttr.getZ(i);
    const inv = 1 / Math.hypot(px, py, pz);
    const ry = py * inv;
    const dotN = (px * normAttr.getX(i) + py * normAttr.getY(i) + pz * normAttr.getZ(i)) * inv;
    const e = elevations[i];
    col.setRGB(colors[i * 3], colors[i * 3 + 1], colors[i * 3 + 2]);
    if (e > LAND_THRESHOLD) {
      const steep = clamp01((0.965 - dotN) / 0.10);
      if (steep > 0) col.lerp(C_ROCK, steep * 0.8);
      const snowAmt = clamp01((e - 0.70) / 0.25) * clamp01((dotN - 0.90) / 0.08);
      if (snowAmt > 0) col.lerp(C_SNOW, snowAmt * 0.75);
      const polar = clamp01((Math.abs(ry) - 0.84) / 0.12);
      if (polar > 0) col.lerp(C_SNOW, polar * 0.6);
    } else {
      const polar = clamp01((Math.abs(ry) - 0.84) / 0.14);
      if (polar > 0 && fbm(px * inv * 6 + 31, ry * 6 + 31, pz * inv * 6 + 31, 3) > 0.46) {
        col.lerp(C_ICE, polar * 0.75);
      }
    }
    colors[i * 3] = col.r; colors[i * 3 + 1] = col.g; colors[i * 3 + 2] = col.b;
  }
  geo.attributes.color.needsUpdate = true;

  const globe = new THREE.Mesh(geo, mat);
  globe.castShadow = true;
  globe.receiveShadow = true;
  scene.add(globe);

  // ---- Heightfield sampling ----
  // SphereGeometry vertex order is (SEG_H+1) rows of (SEG_W+1) vertices, so
  // `elevations` IS a lat/lon grid: bilinear sample it instead of re-running
  // fbm noise for every runtime query.
  const STRIDE = SEG_W + 1;
  function sampleElevation(x, y, z) {
    const lat = Math.asin(Math.max(-1, Math.min(1, y)));
    const lon = Math.atan2(z, x);
    // SphereGeometry vertex order: row 0 is the NORTH pole (+Y), and its
    // longitude phi runs opposite ours: point = (-cos(phi)*sin(theta), ...,
    // sin(phi)*sin(theta))  =>  phi = PI - lon (wrapped to [0, 2PI)).
    let gy = ((Math.PI / 2 - lat) / Math.PI) * SEG_H;
    let phi = Math.PI - lon;
    if (phi < 0) phi += Math.PI * 2;
    else if (phi >= Math.PI * 2) phi -= Math.PI * 2;
    let gx = (phi / (Math.PI * 2)) * SEG_W;
    if (gy < 0) gy = 0; else if (gy > SEG_H - 1e-4) gy = SEG_H - 1e-4;
    if (gx >= SEG_W) gx = SEG_W - 1e-4;
    const iy = Math.floor(gy), ix = Math.floor(gx);
    const fy = gy - iy, fx = gx - ix;
    const a = elevations[iy * STRIDE + ix], b = elevations[iy * STRIDE + ix + 1];
    const c = elevations[(iy + 1) * STRIDE + ix], d = elevations[(iy + 1) * STRIDE + ix + 1];
    return (a + (b - a) * fx) + ((c + (d - c) * fx) - (a + (b - a) * fx)) * fy;
  }

  // ---- Area sampling helpers (runtime, heightfield-backed) ----
  function nearPoint(centre, angle, out) {
    randomTangent(centre, T.tan);
    return out.copy(centre).multiplyScalar(Math.cos(angle))
      .addScaledVector(T.tan, Math.sin(angle)).normalize();
  }
  // Land point within maxAngle of centre. The global fallback guarantees a
  // land point, so callers never receive ocean (which strands people).
  function pointNearLand(centre, maxAngle, minElev, out) {
    for (let t = 0; t < 400; t++) {
      nearPoint(centre, Math.sqrt(randRange(0, 1)) * maxAngle, out);
      const e = sampleElevation(out.x, out.y, out.z);
      if (e > minElev) return e;
    }
    for (let t = 0; t < 400; t++) {
      randomDirectionInto(out);
      const e = sampleElevation(out.x, out.y, out.z);
      if (e > minElev) return e;
    }
    out.copy(LARGE_ISLANDS[0].c);
    return sampleElevation(out.x, out.y, out.z);
  }
  function pointNearRange(centre, minAngle, maxAngle, minElev, out, attempts = 200) {
    for (let t = 0; t < attempts; t++) {
      const ang = minAngle + Math.sqrt(randRange(0, 1)) * (maxAngle - minAngle);
      nearPoint(centre, ang, out);
      const e = sampleElevation(out.x, out.y, out.z);
      if (e > minElev) return e;
    }
    return -1;
  }

  // Nearest dry land to a direction, for a tap on open sea from orbit. It
  // marches from each island's centre out along the line to the tap and keeps
  // the first point above the water, so the answer is the shore closest to the
  // tap. Without it a sea landing would drop the camera on flat water with
  // nothing in view. Returns a shared vector, or null if no coast is found.
  const _coastAxis = new THREE.Vector3();
  const _coastProbe = new THREE.Vector3();
  const _coastBest = new THREE.Vector3();
  const _coastOut = new THREE.Vector3();
  function nearestLand(dir) {
    let bestGap = Infinity;
    let found = false;
    for (const is of ALL_ISLANDS) {
      const ang = Math.acos(Math.max(-1, Math.min(1, is.c.dot(dir))));
      if (ang < 0.01) continue;
      _coastAxis.crossVectors(is.c, dir);
      if (_coastAxis.lengthSq() < 1e-12) continue;
      _coastAxis.normalize();
      for (let t = ang - 0.01; t > 0; t -= 0.02) {
        _coastProbe.copy(is.c).applyAxisAngle(_coastAxis, t);
        if (sampleElevation(_coastProbe.x, _coastProbe.y, _coastProbe.z) > LAND_THRESHOLD) {
          const gap = ang - t;
          if (gap < bestGap) {
            bestGap = gap;
            _coastBest.copy(_coastProbe);
            found = true;
          }
          break;
        }
      }
    }
    return found ? _coastOut.copy(_coastBest) : null;
  }

  return {
    globe,
    globeMat: mat,
    maxRadius,
    nearestLand,
    largeIslands: LARGE_ISLANDS,
    smallIslands: SMALL_ISLANDS,
    sampleElevation,
    nearPoint,
    pointNearLand,
    pointNearRange,
  };
}
