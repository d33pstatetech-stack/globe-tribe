import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// ---------- Constants ----------
const R = 1.0;
const SEG_W = 256;
const SEG_H = 128;
const LAND_THRESHOLD = 0.05;
const ELEV_SCALE = 0.12;
const MAX_PEOPLE = 140;
const UP = new THREE.Vector3(0, 1, 0);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

// ---------- Seeded RNG (world generation is deterministic) ----------
let seed = 12345;
function rand() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}
function randRange(a, b) { return a + (b - a) * rand(); }
function makeLocalRng(start) {
  let s = start >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}
// Uniform random unit vector written into `out` (no allocation, SEEDED —
// unlike THREE.Vector3.randomDirection(), which uses Math.random()).
function randomDirectionInto(out) {
  const u = rand() * 2 - 1;
  const theta = rand() * Math.PI * 2;
  const s = Math.sqrt(Math.max(0, 1 - u * u));
  out.set(s * Math.cos(theta), u, s * Math.sin(theta));
  return out;
}
// Random unit tangent at `normal`: projects a random direction onto the
// tangent plane, with a safe fallback if it lands parallel to the normal.
const _tanFallback = new THREE.Vector3();
function randomTangent(normal, out) {
  randomDirectionInto(out);
  out.addScaledVector(normal, -out.dot(normal));
  if (out.lengthSq() < 1e-8) {
    _tanFallback.set(1, 0, 0);
    if (Math.abs(normal.x) > 0.9) _tanFallback.set(0, 1, 0);
    out.copy(_tanFallback).addScaledVector(normal, -_tanFallback.dot(normal));
  }
  return out.normalize();
}

// ---------- Noise (integer hash — fast and stable at any coordinate) ----------
// The old sin-based hash was slow and loses precision for larger inputs.
function smoothstep01(t) { return t * t * (3 - 2 * t); }
function hash3(x, y, z) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1440662683);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function valueNoise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const u = smoothstep01(x - xi), v = smoothstep01(y - yi), w = smoothstep01(z - zi);
  const c000 = hash3(xi, yi, zi),     c100 = hash3(xi + 1, yi, zi);
  const c010 = hash3(xi, yi + 1, zi), c110 = hash3(xi + 1, yi + 1, zi);
  const c001 = hash3(xi, yi, zi + 1),     c101 = hash3(xi + 1, yi, zi + 1);
  const c011 = hash3(xi, yi + 1, zi + 1), c111 = hash3(xi + 1, yi + 1, zi + 1);
  const x00 = c000 + (c100 - c000) * u, x10 = c010 + (c110 - c010) * u;
  const x01 = c001 + (c101 - c001) * u, x11 = c011 + (c111 - c011) * u;
  const y0 = x00 + (x10 - x00) * v, y1 = x01 + (x11 - x01) * v;
  return y0 + (y1 - y0) * w;
}
function fbm(x, y, z, oct = 4) {
  let v = 0, amp = 0.5, freq = 1, total = 0;
  for (let i = 0; i < oct; i++) {
    v += valueNoise(x * freq, y * freq, z * freq) * amp;
    total += amp;
    amp *= 0.5;
    freq *= 2.1;
  }
  return v / total;
}

// ---------- Land masses ----------
function sph(lat, lon) {
  return new THREE.Vector3(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon));
}
function island(lat, lon, radius, height, warpScale) {
  return {
    c: sph(lat, lon), radius, height, warpScale,
    // If dot(normal, centre) is below cos(radius + maxWarp) the island cannot
    // possibly contribute — lets terrainElev() skip the acos() entirely.
    cosLimit: Math.cos(radius + 0.45 * warpScale + 0.002),
  };
}
const largeIslands = [
  island(0.4, 0.0, 0.55, 0.9, 0.06),
  island(-0.35, 2.2, 0.6, 0.85, 0.06),
  island(0.55, 4.0, 0.5, 0.95, 0.06),
  island(-0.1, 5.5, 0.45, 0.8, 0.06),
];
const smallIslands = [];
for (let i = 0; i < 18; i++) {
  smallIslands.push(island(
    randRange(-1.2, 1.2), randRange(0, Math.PI * 2),
    randRange(0.08, 0.16), randRange(0.4, 0.7), 0.02,
  ));
}
const ALL_ISLANDS = [...largeIslands, ...smallIslands];

// coastline warp keeps islands from reading as perfect circles
function coastWarp(x, y, z) {
  return (fbm(x * 5 + 11, y * 5 + 3, z * 5 + 7, 3) - 0.5) * 0.9;
}

// Elevation at unit direction (x, y, z). Numeric args + dot-product island
// culling make this cheap enough to call every frame for every person.
function terrainElev(x, y, z) {
  let e = -0.25;
  let warp = 0;
  let warpReady = false;
  for (const is of ALL_ISLANDS) {
    const dot = x * is.c.x + y * is.c.y + z * is.c.z;
    if (dot < is.cosLimit) continue; // cannot reach this island — skip acos
    if (!warpReady) { warp = coastWarp(x, y, z); warpReady = true; }
    const d = Math.acos(Math.max(-1, Math.min(1, dot))) + warp * is.warpScale;
    if (d < is.radius) { const t = 1 - d / is.radius; e += is.height * t * t; }
  }
  e += (fbm(x * 7, y * 7, z * 7, 4) - 0.5) * 0.3;
  e += (fbm(x * 19, y * 19, z * 19, 3) - 0.5) * 0.16;
  return e;
}

function radiusForElev(e) { return R + Math.max(0, e) * ELEV_SCALE; }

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
    // soften the waterline so the coastline does not stair-step
    if (e > LAND_THRESHOLD - 0.05) out.lerp(C_SAND, (e - (LAND_THRESHOLD - 0.05)) / 0.05);
  } else {
    const t = clamp01((e - LAND_THRESHOLD) / 0.09);
    out.copy(C_SAND).lerp(C_GRASS, t);
    if (e > 0.6) out.lerp(C_HIGH, clamp01((e - 0.6) / 0.35));
  }
  return out;
}

// ---------- Procedural canvas textures ----------
function makeGlowTexture(size = 128) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.12)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCloudTexture() {
  const W = 1024, H = 512;
  const rng = makeLocalRng(987654);
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  // Each blob is drawn at x, x-W and x+W so the texture wraps seamlessly
  // around the sphere with no visible seam.
  for (let i = 0; i < 260; i++) {
    const x = rng() * W;
    const y = H * 0.5 + (rng() - 0.5) * H * 0.92;
    const r = 18 + rng() * rng() * 90;
    const a = 0.05 + rng() * 0.13;
    for (const ox of [-W, 0, W]) {
      const g = ctx.createRadialGradient(x + ox, y, 0, x + ox, y, r);
      g.addColorStop(0, `rgba(255,255,255,${a})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x + ox, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// ---------- Scene / camera / renderer ----------
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a1024);

const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.01, 200);
// start the camera looking straight at the first large island
camera.position.copy(largeIslands[0].c.clone().multiplyScalar(3.4));

const renderer = new THREE.WebGLRenderer({ antialias: true, stencil: false, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

// ---------- Lights ----------
// Fixed sun direction (the old code re-aimed the sun at the camera every
// frame, which flattened all terrain modelling). SUN_DIR is angled off the
// starting island so the first view is lit with visible relief/shadows.
const SUN_DIR = largeIslands[0].c.clone().multiplyScalar(1.4)
  .add(new THREE.Vector3(0.55, 0.75, 1.1)).normalize();

const hemi = new THREE.HemisphereLight(0xbdd7ff, 0x3a2d1e, 0.55);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xffffff, 2.0);
sun.position.copy(SUN_DIR).multiplyScalar(6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 3;
sun.shadow.camera.far = 9;
sun.shadow.camera.left = -1.45;
sun.shadow.camera.right = 1.45;
sun.shadow.camera.top = 1.45;
sun.shadow.camera.bottom = -1.45;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.002;
scene.add(sun);
scene.add(sun.target);

// gentle fill from the anti-sun side so the night hemisphere stays readable
const fill = new THREE.DirectionalLight(0x88aaff, 0.3);
fill.position.copy(SUN_DIR).multiplyScalar(-5);
scene.add(fill);

// sun glow sprite (soft disc + halo, generated texture — no image assets)
const sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({
  map: makeGlowTexture(), color: 0xffeeaa, transparent: true,
  opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending,
}));
sunSprite.position.copy(SUN_DIR).multiplyScalar(18);
sunSprite.scale.set(5, 5, 1);
scene.add(sunSprite);

// ---------- Stars (custom shader points: per-star size, colour, twinkle) ----------
let starPoints = null;
const STAR_COUNT = 1800;
const starMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  uniforms: {
    uTime: { value: 0 },
    uPixelRatio: { value: renderer.getPixelRatio() },
  },
  vertexShader: /* glsl */`
    attribute float aSize;
    attribute float aPhase;
    attribute vec3 aColor;
    uniform float uTime;
    uniform float uPixelRatio;
    varying vec3 vColor;
    varying float vTw;
    void main() {
      vColor = aColor;
      vTw = 0.72 + 0.28 * sin(uTime * (0.6 + aPhase) + aPhase * 17.0);
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = aSize * uPixelRatio;
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: /* glsl */`
    varying vec3 vColor;
    varying float vTw;
    void main() {
      vec2 uv = gl_PointCoord - 0.5;
      float d = length(uv);
      float core = smoothstep(0.5, 0.0, d);
      gl_FragColor = vec4(vColor, 1.0) * core * vTw;
    }`,
});
{
  const positions = new Float32Array(STAR_COUNT * 3);
  const colors = new Float32Array(STAR_COUNT * 3);
  const sizes = new Float32Array(STAR_COUNT);
  const phases = new Float32Array(STAR_COUNT);
  const dir = new THREE.Vector3();
  const col = new THREE.Color();
  for (let i = 0; i < STAR_COUNT; i++) {
    randomDirectionInto(dir).multiplyScalar(25 + rand() * 35);
    positions[i * 3] = dir.x; positions[i * 3 + 1] = dir.y; positions[i * 3 + 2] = dir.z;
    const pick = rand();
    if (pick < 0.7) col.setHSL(0.6, rand() * 0.25, 0.75 + rand() * 0.25);      // blue-white
    else if (pick < 0.9) col.setHSL(0.11, 0.45, 0.72 + rand() * 0.2);          // warm
    else col.setHSL(0.0, 0.0, 0.8 + rand() * 0.2);                             // white
    colors[i * 3] = col.r; colors[i * 3 + 1] = col.g; colors[i * 3 + 2] = col.b;
    const bright = rand();
    sizes[i] = bright > 0.97 ? 4.0 : 1.3 + rand() * 2.0;
    phases[i] = rand();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('aColor', new THREE.Float32BufferAttribute(colors, 3));
  g.setAttribute('aSize', new THREE.Float32BufferAttribute(sizes, 1));
  g.setAttribute('aPhase', new THREE.Float32BufferAttribute(phases, 1));
  starPoints = new THREE.Points(g, starMat);
  starPoints.frustumCulled = false;
  scene.add(starPoints);
}

// ---------- Globe mesh ----------
const globeGeo = new THREE.SphereGeometry(R, SEG_W, SEG_H);
const globeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.02 });
// Ocean should glint and land should stay matte: vary roughness by the
// per-vertex elevation attribute instead of one compromise value.
globeMat.onBeforeCompile = (shader) => {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aElev;\nvarying float vElev;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvElev = aElev;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vElev;')
    .replace('#include <roughnessmap_fragment>',
      '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.38, 0.95, smoothstep(0.015, 0.10, vElev));');
};
globeMat.customProgramCacheKey = () => 'globe-elev-roughness';
let maxGlobeRadius = R;
{
  const posAttr = globeGeo.attributes.position;
  const count = posAttr.count;
  const colors = new Float32Array(count * 3);
  const elevations = new Float32Array(count);
  const col = new THREE.Color();
  let maxR = R;
  for (let i = 0; i < count; i++) {
    const x = posAttr.getX(i), y = posAttr.getY(i), z = posAttr.getZ(i);
    const inv = 1 / Math.hypot(x, y, z);
    const nx = x * inv, ny = y * inv, nz = z * inv;
    const e = terrainElev(nx, ny, nz);
    elevations[i] = e;
    const r = radiusForElev(e);
    if (r > maxR) maxR = r;
    posAttr.setXYZ(i, nx * r, ny * r, nz * r);
    colorForElev(e, col);
    // break up the flat ocean with a little depth mottling
    if (e <= LAND_THRESHOLD) col.offsetHSL(0, 0, (fbm(nx * 9, ny * 9, nz * 9, 3) - 0.5) * 0.06);
    colors[i * 3] = col.r; colors[i * 3 + 1] = col.g; colors[i * 3 + 2] = col.b;
  }
  globeGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  globeGeo.setAttribute('aElev', new THREE.Float32BufferAttribute(elevations, 1));
  globeGeo.computeVertexNormals();
  // Second pass using the finished normals: steep slopes read as rock,
  // flat high land gets snow, and polar seas grow broken ice.
  const normAttr = globeGeo.attributes.normal;
  for (let i = 0; i < count; i++) {
    const px = posAttr.getX(i), py = posAttr.getY(i), pz = posAttr.getZ(i);
    const inv = 1 / Math.hypot(px, py, pz);
    const rx = px * inv, ry = py * inv, rz = pz * inv;
    const dotN = rx * normAttr.getX(i) + ry * normAttr.getY(i) + rz * normAttr.getZ(i);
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
      if (polar > 0 && fbm(rx * 6 + 31, ry * 6 + 31, rz * 6 + 31, 3) > 0.46) {
        col.lerp(C_ICE, polar * 0.75);
      }
    }
    colors[i * 3] = col.r; colors[i * 3 + 1] = col.g; colors[i * 3 + 2] = col.b;
  }
  globeGeo.attributes.color.needsUpdate = true;
  maxGlobeRadius = maxR;
}
const globe = new THREE.Mesh(globeGeo, globeMat);
globe.castShadow = true;
globe.receiveShadow = true;
scene.add(globe);

// ---------- Controls ----------
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.enablePan = false; // panning loses the globe; keep the world centred
controls.rotateSpeed = 0.55;
controls.minDistance = maxGlobeRadius + 0.25;
controls.maxDistance = 9;

// ---------- Clouds ----------
const cloudMat = new THREE.MeshStandardMaterial({
  map: makeCloudTexture(), transparent: true, opacity: 0.5,
  depthWrite: false, roughness: 1, metalness: 0,
});
const clouds = new THREE.Mesh(new THREE.SphereGeometry(maxGlobeRadius + 0.05, 64, 40), cloudMat);
clouds.renderOrder = 2;
clouds.frustumCulled = false;
scene.add(clouds);

// ---------- Atmosphere (fresnel rim glow) ----------
const atmosphereMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  side: THREE.FrontSide,
  uniforms: {
    uColor: { value: new THREE.Color(0x4d9fff) },
    uIntensity: { value: 0.5 },
  },
  vertexShader: /* glsl */`
    varying vec3 vNormal;
    varying vec3 vViewDir;
    void main() {
      vec4 worldPos = modelMatrix * vec4(position, 1.0);
      vNormal = normalize(mat3(modelMatrix) * normal);
      vViewDir = normalize(cameraPosition - worldPos.xyz);
      gl_Position = projectionMatrix * viewMatrix * worldPos;
    }`,
  fragmentShader: /* glsl */`
    uniform vec3 uColor;
    uniform float uIntensity;
    varying vec3 vNormal;
    varying vec3 vViewDir;
    void main() {
      float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewDir))), 4.5);
      gl_FragColor = vec4(uColor, 1.0) * rim * uIntensity;
    }`,
});
const atmosphere = new THREE.Mesh(new THREE.SphereGeometry(maxGlobeRadius * 1.09, 64, 40), atmosphereMat);
atmosphere.renderOrder = 3;
atmosphere.frustumCulled = false;
scene.add(atmosphere);

// ---------- Weather & seasons ----------
const SEASONS = [
  { key: 'spring', label: 'Spring', sun: 0xffffff, tint: new THREE.Color(0xffffff), foliage: new THREE.Color(0x3e7d35), growth: 1.0 },
  { key: 'summer', label: 'Summer', sun: 0xfff2c8, tint: new THREE.Color(0xfff6d8), foliage: new THREE.Color(0x437d2e), growth: 0.9 },
  { key: 'autumn', label: 'Autumn', sun: 0xffcf9a, tint: new THREE.Color(0xffe0bb), foliage: new THREE.Color(0xb06a28), growth: 0.85 },
  { key: 'winter', label: 'Winter', sun: 0xd8e6ff, tint: new THREE.Color(0xdfeaff), foliage: new THREE.Color(0x4d6a58), growth: 0.5 },
];
const WEATHER = {
  sunny: { label: 'Sunny', sunInt: 2.1, ambInt: 0.6, rain: 0, bg: 0x0a1024, wind: 0.15, cloudOp: 0.42, cloudCol: 0xffffff },
  rainy: { label: 'Rainy', sunInt: 1.0, ambInt: 0.45, rain: 800, bg: 0x080c16, wind: 0.5, cloudOp: 0.78, cloudCol: 0x9fb0c4 },
  storm: { label: 'Stormy', sunInt: 0.7, ambInt: 0.34, rain: 1400, bg: 0x05070d, wind: 1.0, cloudOp: 0.95, cloudCol: 0x5d6b82 },
};

const weather = {
  season: 0,
  seasonT: 0,
  seasonLength: 55,
  state: 'sunny',
  stateT: 22,
  flash: 0,
  sunInt: WEATHER.sunny.sunInt,
  ambInt: WEATHER.sunny.ambInt,
  wind: WEATHER.sunny.wind,
  cloudOp: WEATHER.sunny.cloudOp,
  bg: new THREE.Color(WEATHER.sunny.bg),
  targetBg: new THREE.Color(WEATHER.sunny.bg),
  targetCloudCol: new THREE.Color(WEATHER.sunny.cloudCol),
};

// rain is drawn as short radial streaks that fall inward toward the globe
const RAIN_COUNT = 1400;
const RAIN_LEN = 0.035;
const rainDir = new Float32Array(RAIN_COUNT * 3);
const rainR = new Float32Array(RAIN_COUNT);
const rainPos = new Float32Array(RAIN_COUNT * 6);
const rainGeo = new THREE.BufferGeometry();
const _rainVec = new THREE.Vector3();

function resetDrop(i, rMin, rMax) {
  randomDirectionInto(_rainVec);
  rainDir[i * 3] = _rainVec.x; rainDir[i * 3 + 1] = _rainVec.y; rainDir[i * 3 + 2] = _rainVec.z;
  rainR[i] = randRange(rMin, rMax);
}
function writeDrop(i) {
  const i3 = i * 3, i6 = i * 6;
  const x = rainDir[i3], y = rainDir[i3 + 1], z = rainDir[i3 + 2];
  const r = rainR[i];
  rainPos[i6] = x * r; rainPos[i6 + 1] = y * r; rainPos[i6 + 2] = z * r;
  rainPos[i6 + 3] = x * (r + RAIN_LEN);
  rainPos[i6 + 4] = y * (r + RAIN_LEN);
  rainPos[i6 + 5] = z * (r + RAIN_LEN);
}
for (let i = 0; i < RAIN_COUNT; i++) { resetDrop(i, 1.05, 2.4); writeDrop(i); }
rainGeo.setAttribute('position', new THREE.Float32BufferAttribute(rainPos, 3));

const rain = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({
  color: 0x9fc4ff, transparent: true, opacity: 0.5, depthWrite: false,
}));
rain.visible = false;
rain.frustumCulled = false;
scene.add(rain);

const seasonWeights = [
  { sunny: 0.55, rainy: 0.32, storm: 0.13 }, // spring
  { sunny: 0.68, rainy: 0.14, storm: 0.18 }, // summer
  { sunny: 0.40, rainy: 0.40, storm: 0.20 }, // autumn
  { sunny: 0.34, rainy: 0.24, storm: 0.42 }, // winter
];

function pickWeather() {
  const w = seasonWeights[weather.season];
  const r = rand();
  if (r < w.sunny) return 'sunny';
  if (r < w.sunny + w.rainy) return 'rainy';
  return 'storm';
}

function applyWeather(state) {
  weather.state = state;
  weather.stateT = randRange(16, 34);
  weather.targetBg.setHex(WEATHER[state].bg);
  weather.targetCloudCol.setHex(WEATHER[state].cloudCol);
  rain.visible = state !== 'sunny';
  rain.material.opacity = state === 'storm' ? 0.85 : 0.65;
}

function updateWeather(dt) {
  weather.seasonT += dt;
  if (weather.seasonT >= weather.seasonLength) {
    weather.seasonT = 0;
    weather.season = (weather.season + 1) % SEASONS.length;
  }
  weather.stateT -= dt;
  if (weather.stateT <= 0) applyWeather(pickWeather());

  const tgt = WEATHER[weather.state];
  const k = 1 - Math.exp(-dt * 0.9);
  weather.sunInt += (tgt.sunInt - weather.sunInt) * k;
  weather.ambInt += (tgt.ambInt - weather.ambInt) * k;
  weather.wind += (tgt.wind - weather.wind) * k;
  weather.cloudOp += (tgt.cloudOp - weather.cloudOp) * k;
  weather.bg.lerp(weather.targetBg, k);

  // lightning during storms (flash fades smoothly instead of toggling)
  if (weather.state === 'storm' && weather.flash <= 0 && rand() < dt * 0.35) weather.flash = 0.12;
  if (weather.flash > 0) weather.flash = Math.max(0, weather.flash - dt);
  const flashAmt = weather.flash > 0 ? clamp01(weather.flash / 0.12) : 0;

  const season = SEASONS[weather.season];
  sun.intensity = weather.sunInt + flashAmt * 2.2;
  sun.color.setHex(season.sun);
  hemi.intensity = weather.ambInt + flashAmt * 0.8;
  hemi.color.setHex(weather.state === 'storm' ? 0x7787b8 : 0xbdd7ff);
  hemi.groundColor.setHex(weather.state === 'storm' ? 0x1c222e : 0x3a2d1e);
  sunSprite.visible = weather.state !== 'storm';
  sunSprite.material.color.setHex(season.sun);
  scene.background.copy(weather.bg);

  globeMat.color.lerp(season.tint, 1 - Math.exp(-dt * 0.4));
  foliageMat.color.lerp(season.foliage, 1 - Math.exp(-dt * 0.5));
  cloudMat.opacity = weather.cloudOp;
  cloudMat.color.lerp(weather.targetCloudCol, k);

  if (rain.visible) {
    const fall = (weather.state === 'storm' ? 0.6 : 0.35) * dt;
    const shown = Math.min(RAIN_COUNT, Math.floor(tgt.rain));
    const floorR = maxGlobeRadius + 0.02;
    for (let i = 0; i < shown; i++) {
      rainR[i] -= fall;
      if (rainR[i] < floorR) resetDrop(i, 1.9, 2.5);
      writeDrop(i);
    }
    rainGeo.attributes.position.needsUpdate = true;
    rainGeo.setDrawRange(0, shown * 2);
  }
}

// ---------- Shared materials & instanced nature ----------
// Trees/rocks/grass used to be ~1,300 individual Meshes (and one geometry
// per rock!). They are now a handful of InstancedMesh draw calls with
// shared geometry. foliageMat is near-white and tinted per instance, so the
// seasonal foliage lerp in updateWeather() still drives the final colour.
const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5a3a1a, roughness: 0.9 });
const foliageMat = new THREE.MeshStandardMaterial({ color: SEASONS[0].foliage.clone(), roughness: 0.9 });
const rockMat = new THREE.MeshStandardMaterial({ color: 0x7a766e, roughness: 0.95, flatShading: true });
const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 });
const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
const stoneToolMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.7 });
const metalToolMat = new THREE.MeshStandardMaterial({ color: 0xc8ccd2, roughness: 0.35, metalness: 0.8 });
const woodMat = new THREE.MeshStandardMaterial({ color: 0x8a5a2b, roughness: 0.85 });
const roofMat = new THREE.MeshStandardMaterial({ color: 0x4a2f16, roughness: 0.9 });
const stoneMat = new THREE.MeshStandardMaterial({ color: 0x8b8b8b, roughness: 0.95 });
const metalMat = new THREE.MeshStandardMaterial({ color: 0x8a9099, roughness: 0.6, metalness: 0.5 });
const sailMat = new THREE.MeshStandardMaterial({ color: 0xe8dcc0, roughness: 0.9, side: THREE.DoubleSide });

// Shared scratch objects (the per-frame loops below allocate nothing).
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3();
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
const _tan = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _m1 = new THREE.Matrix4();
const _col = new THREE.Color();
const _scale = new THREE.Vector3();
const PERSON_SCALE = new THREE.Vector3(1.25, 1.25, 1.25);
const ZERO = new THREE.Vector3(0, 0, 0);

// --- tree geometries: two-tier pines and blobby broadleaf, merged once ---
const trunkGeo = new THREE.CylinderGeometry(0.0018, 0.0026, 0.018, 5);
trunkGeo.translate(0, 0.008, 0);
const pineGeo = mergeGeometries([
  new THREE.ConeGeometry(0.010, 0.026, 7).translate(0, 0.024, 0),
  new THREE.ConeGeometry(0.0075, 0.019, 7).translate(0, 0.036, 0),
]);
const leafyGeo = mergeGeometries([
  new THREE.IcosahedronGeometry(0.0105, 1).scale(1, 0.82, 1).translate(0, 0.027, 0),
  new THREE.IcosahedronGeometry(0.007, 1).scale(1, 0.8, 1).translate(0.006, 0.021, 0.003),
  new THREE.IcosahedronGeometry(0.0058, 1).scale(1, 0.8, 1).translate(-0.006, 0.023, -0.002),
]);
const grassGeo = new THREE.ConeGeometry(0.0028, 0.009, 5);
grassGeo.translate(0, 0.0045, 0);
// one jittered rock shape, varied per instance by the matrix
const rockGeo = new THREE.IcosahedronGeometry(1, 1);
{
  const p = rockGeo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const h = hash3(Math.round(x * 128), Math.round(y * 128), Math.round(z * 128));
    const s = 0.78 + h * 0.45;
    p.setXYZ(i, x * s, y * s * 0.75, z * s);
  }
  rockGeo.computeVertexNormals();
}

function makeInstanced(geo, mat, count, castShadow) {
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, count));
  mesh.count = 0;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false; // instances are spread over the whole globe
  scene.add(mesh);
  return mesh;
}
function setInstance(mesh, index, dir, elev, scale, yaw, ySquash = 1) {
  _q1.setFromUnitVectors(UP, dir);
  _q2.setFromAxisAngle(UP, yaw);
  _q1.multiply(_q2);
  _v4.copy(dir).multiplyScalar(radiusForElev(elev));
  _scale.set(scale.x, scale.y * ySquash, scale.z);
  mesh.setMatrixAt(index, _m1.compose(_v4, _q1, _scale));
}

// --- scatter placement (each sample pays for ONE terrainElev call) ---
const TARGET_PINES = 260;
const TARGET_LEAFY = 230;
const TARGET_GRASS = 1400;
const TARGET_ROCKS = 340;
const pineXforms = [], leafyXforms = [], grassXforms = [], rockXforms = [];
{
  let attempts = 0;
  while ((pineXforms.length < TARGET_PINES || leafyXforms.length < TARGET_LEAFY) && attempts < 60000) {
    attempts++;
    randomDirectionInto(_dir);
    const e = terrainElev(_dir.x, _dir.y, _dir.z);
    if (e < 0.14 || e > 0.66) continue;
    const moisture = fbm(_dir.x * 3 + 40, _dir.y * 3 + 40, _dir.z * 3 + 40, 3);
    const density = e > 0.36 ? 0.3 + 0.5 * (1 - moisture) : 0.12 + 0.8 * moisture;
    if (rand() > density) continue;
    const isPine = e > 0.36 || rand() < 0.3;
    const list = isPine ? pineXforms : leafyXforms;
    if (list.length >= (isPine ? TARGET_PINES : TARGET_LEAFY)) continue;
    const s = 0.65 + rand() * 0.75;
    list.push({
      dir: _dir.clone(), elev: e, scale: s, yaw: rand() * Math.PI * 2,
      tint: 0.8 + rand() * 0.35, warm: 0.92 + rand() * 0.16,
    });
  }
  attempts = 0;
  while (grassXforms.length < TARGET_GRASS && attempts < 60000) {
    attempts++;
    randomDirectionInto(_dir);
    const e = terrainElev(_dir.x, _dir.y, _dir.z);
    if (e < LAND_THRESHOLD + 0.02 || e > 0.62) continue;
    const s = 0.6 + rand() * 1.1;
    grassXforms.push({
      dir: _dir.clone(), elev: e,
      scaleVec: new THREE.Vector3(s, s * (0.8 + rand() * 0.6), s),
      yaw: rand() * Math.PI * 2, tint: 0.75 + rand() * 0.4,
    });
  }
  attempts = 0;
  while (rockXforms.length < TARGET_ROCKS && attempts < 30000) {
    attempts++;
    randomDirectionInto(_dir);
    const e = terrainElev(_dir.x, _dir.y, _dir.z);
    if (e <= LAND_THRESHOLD) continue;
    const s = 0.004 + rand() * 0.006;
    rockXforms.push({
      dir: _dir.clone(), elev: e,
      scaleVec: new THREE.Vector3(s * (0.8 + rand() * 0.7), s * (0.55 + rand() * 0.6), s * (0.8 + rand() * 0.7)),
      yaw: rand() * Math.PI * 2,
    });
  }
}

// trunks shared across both tree types
const trunkMesh = makeInstanced(trunkGeo, trunkMat, pineXforms.length + leafyXforms.length, false);
const pineMesh = makeInstanced(pineGeo, foliageMat, pineXforms.length, true);
const leafyMesh = makeInstanced(leafyGeo, foliageMat, leafyXforms.length, true);
const grassMesh = makeInstanced(grassGeo, foliageMat, grassXforms.length, false);
grassMesh.receiveShadow = false;
const rockMesh = makeInstanced(rockGeo, rockMat, rockXforms.length, true);

{
  let idx = 0;
  for (const t of [...pineXforms, ...leafyXforms]) {
    setInstance(trunkMesh, idx++, t.dir, t.elev, _v1.set(t.scale, t.scale, t.scale), t.yaw);
  }
  trunkMesh.count = idx;
  trunkMesh.instanceMatrix.needsUpdate = true;

  const fillFoliage = (mesh, list) => {
    list.forEach((t, i) => {
      setInstance(mesh, i, t.dir, t.elev, _v1.set(t.scale, t.scale, t.scale), t.yaw);
      _col.setRGB(t.tint, t.tint * t.warm, t.tint * (2 - t.warm) * 0.9);
      mesh.setColorAt(i, _col);
    });
    mesh.count = list.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  };
  fillFoliage(pineMesh, pineXforms);
  fillFoliage(leafyMesh, leafyXforms);

  grassXforms.forEach((t, i) => {
    setInstance(grassMesh, i, t.dir, t.elev, t.scaleVec, t.yaw);
    _col.setRGB(t.tint, t.tint * 1.02, t.tint * 0.92);
    grassMesh.setColorAt(i, _col);
  });
  grassMesh.count = grassXforms.length;
  grassMesh.instanceMatrix.needsUpdate = true;
  if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;

  rockXforms.forEach((t, i) => setInstance(rockMesh, i, t.dir, t.elev, t.scaleVec, t.yaw));
  rockMesh.count = rockXforms.length;
  rockMesh.instanceMatrix.needsUpdate = true;
}

// ---------- Area sampling helpers ----------
// A point at a random angle (uniform over the disc) from `centre`, reached by
// rotating toward a random tangent — replaces the old biased
// `centre + randomDirection()*k` trick, which clumped toward the centre.
function nearPoint(centre, angle, out) {
  randomTangent(centre, _tan);
  return out.copy(centre).multiplyScalar(Math.cos(angle))
    .addScaledVector(_tan, Math.sin(angle)).normalize();
}
// Land point within maxAngle of centre; falls back to a global search and
// finally island 0 so callers NEVER get an ocean point (the old landNear()
// could return the ocean centre, stranding people at sea).
function pointNearLand(centre, maxAngle, minElev, out) {
  for (let t = 0; t < 400; t++) {
    nearPoint(centre, Math.sqrt(rand()) * maxAngle, out);
    const e = terrainElev(out.x, out.y, out.z);
    if (e > minElev) return e;
  }
  for (let t = 0; t < 400; t++) {
    randomDirectionInto(out);
    const e = terrainElev(out.x, out.y, out.z);
    if (e > minElev) return e;
  }
  out.copy(largeIslands[0].c);
  return terrainElev(out.x, out.y, out.z);
}
function pointNearRange(centre, minAngle, maxAngle, minElev, out, attempts = 200) {
  for (let t = 0; t < attempts; t++) {
    const ang = minAngle + Math.sqrt(rand()) * (maxAngle - minAngle);
    nearPoint(centre, ang, out);
    const e = terrainElev(out.x, out.y, out.z);
    if (e > minElev) return e;
  }
  return -1;
}

// ---------- Tech tree ----------
const TECHS = [
  { key: 'woodworking', label: 'Woodworking', cost: { wood: 30 }, needs: [] },
  { key: 'stoneTools', label: 'Stone tools', cost: { wood: 20, rock: 15 }, needs: ['woodworking'] },
  { key: 'metalTools', label: 'Metal tools', cost: { wood: 25, rock: 35, metal: 15 }, needs: ['stoneTools'] },
  { key: 'fishing', label: 'Fishing', cost: { wood: 25 }, needs: ['woodworking'] },
  { key: 'pastoralism', label: 'Pastoralism', cost: { wood: 35, food: 45 }, needs: ['fishing'] },
  { key: 'agriculture', label: 'Agriculture', cost: { wood: 45, rock: 25, food: 90 }, needs: ['pastoralism'] },
  { key: 'woodStructureBuilding', label: 'Wood structures', cost: { wood: 60 }, needs: ['woodworking'] },
  { key: 'rockStructureBuilding', label: 'Rock structures', cost: { wood: 30, rock: 60 }, needs: ['stoneTools', 'woodStructureBuilding'] },
  { key: 'metalStructureBuilding', label: 'Metal structures', cost: { wood: 40, rock: 40, metal: 50 }, needs: ['metalTools', 'rockStructureBuilding'] },
  { key: 'boatBuilding', label: 'Boat building', cost: { wood: 55 }, needs: ['stoneTools'] },
  { key: 'wheel', label: 'Wheel', cost: { wood: 45, rock: 20 }, needs: ['stoneTools'] },
];
// ---------- Tribe ----------
const tribe = {
  food: 25,
  wood: 12,
  rock: 8,
  metal: 0,
  techs: {},
  focusTech: null,
  searchSpot: null,
  gatherAcc: 0,
  researchTick: 0,
  growthTick: 0,
};
for (const t of TECHS) tribe.techs[t.key] = false;

// ---------- People (instanced: 3 draw calls for the whole tribe) ----------
const people = [];
const NUM_PEOPLE = 40;
let toolsEquipped = false;

const bodyGeo = new THREE.CapsuleGeometry(0.0032, 0.006, 3, 8);
const headGeo = new THREE.SphereGeometry(0.0031, 10, 8);
const toolGeo = new THREE.BoxGeometry(0.0012, 0.007, 0.0012);

const bodyMesh = new THREE.InstancedMesh(bodyGeo, bodyMat, MAX_PEOPLE);
const headMesh = new THREE.InstancedMesh(headGeo, headMat, MAX_PEOPLE);
const toolMesh = new THREE.InstancedMesh(toolGeo, stoneToolMat, MAX_PEOPLE);
for (const m of [bodyMesh, headMesh, toolMesh]) {
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  m.frustumCulled = false;
  m.count = 0;
  scene.add(m);
}
bodyMesh.castShadow = true;
headMesh.castShadow = true;

function spawnPerson(dir, elev) {
  const index = people.length;
  _col.setHSL(randRange(0.02, 0.12), randRange(0.35, 0.6), randRange(0.22, 0.4));
  bodyMesh.setColorAt(index, _col);
  _col.setHSL(randRange(0.05, 0.1), randRange(0.3, 0.55), randRange(0.35, 0.62));
  headMesh.setColorAt(index, _col);
  if (bodyMesh.instanceColor) bodyMesh.instanceColor.needsUpdate = true;
  if (headMesh.instanceColor) headMesh.instanceColor.needsUpdate = true;
  randomTangent(dir, _v1);
  const p = {
    pos: dir.clone(),
    vel: _v1.clone(),
    face: _v1.clone(),
    // radians/second on the globe (was "per frame at 60fps" units)
    speed: 0.05 + rand() * 0.045,
    turnTimer: rand() * 2,
    bob: rand() * Math.PI * 2,
    elev: elev !== undefined ? elev : terrainElev(dir.x, dir.y, dir.z),
  };
  people.push(p);
  return p;
}

// the tribe starts together on the first large island
{
  const startDir = new THREE.Vector3();
  for (let i = 0; i < NUM_PEOPLE; i++) {
    const e = pointNearLand(largeIslands[0].c, 0.3, 0.2, startDir);
    spawnPerson(startDir, e);
  }
}

// ---------- Search arrow ----------
const arrowMat = new THREE.MeshStandardMaterial({ color: 0xffdd77, emissive: 0x886600, emissiveIntensity: 0.8 });
const searchArrow = new THREE.Group();
{
  const shaftGeo = new THREE.CylinderGeometry(0.0022, 0.0022, 0.1, 6);
  shaftGeo.translate(0, 0.05, 0);
  const tipGeo = new THREE.ConeGeometry(0.008, 0.024, 8);
  tipGeo.translate(0, 0.112, 0);
  searchArrow.add(new THREE.Mesh(shaftGeo, arrowMat), new THREE.Mesh(tipGeo, arrowMat));
  searchArrow.userData.radius = R;
}
scene.add(searchArrow);

function setSearchSpot(normal) {
  tribe.searchSpot = normal.clone().normalize();
  const e = terrainElev(tribe.searchSpot.x, tribe.searchSpot.y, tribe.searchSpot.z);
  searchArrow.userData.radius = radiusForElev(e);
  searchArrow.position.copy(tribe.searchSpot).multiplyScalar(searchArrow.userData.radius);
  searchArrow.quaternion.setFromUnitVectors(UP, tribe.searchSpot);
}

// ---------- Structures & boats (shared geometries, one per type) ----------
const structures = new THREE.Group();
scene.add(structures);
const boats = new THREE.Group();
scene.add(boats);

const woodWallGeo = new THREE.CylinderGeometry(0.007, 0.008, 0.009, 7);
woodWallGeo.translate(0, 0.0045, 0);
const woodRoofGeo = new THREE.ConeGeometry(0.011, 0.013, 7);
woodRoofGeo.translate(0, 0.0155, 0);
const doorGeo = new THREE.BoxGeometry(0.0035, 0.006, 0.0008);
const rockWallGeo = new THREE.BoxGeometry(0.013, 0.009, 0.013);
rockWallGeo.translate(0, 0.0045, 0);
const rockRoofGeo = new THREE.ConeGeometry(0.016, 0.007, 4);
rockRoofGeo.rotateY(Math.PI / 4);
rockRoofGeo.translate(0, 0.0125, 0);
const metalBaseGeo = new THREE.BoxGeometry(0.014, 0.008, 0.014);
metalBaseGeo.translate(0, 0.004, 0);
const metalPostGeo = new THREE.BoxGeometry(0.0016, 0.014, 0.0016);
metalPostGeo.translate(0, 0.012, 0);
const metalFrameGeo = new THREE.BoxGeometry(0.016, 0.0016, 0.016);
metalFrameGeo.translate(0, 0.019, 0);
const metalRoofGeo = new THREE.BoxGeometry(0.017, 0.0012, 0.017);
metalRoofGeo.translate(0, 0.0205, 0);

const hullGeo = new THREE.SphereGeometry(0.011, 12, 8);
hullGeo.scale(1, 0.45, 2.1);
const deckGeo = new THREE.BoxGeometry(0.012, 0.0015, 0.032);
deckGeo.translate(0, 0.0035, 0);
const mastGeo = new THREE.CylinderGeometry(0.001, 0.001, 0.02, 5);
mastGeo.translate(0, 0.012, 0);
const sailGeo = new THREE.BufferGeometry();
sailGeo.setAttribute('position', new THREE.Float32BufferAttribute([
  0, 0.020, 0.002,
  0, 0.006, 0.002,
  0, 0.007, -0.015,
], 3));
sailGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0], 2));
sailGeo.computeVertexNormals();

function shadowed(mesh, cast = true, receive = true) {
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  return mesh;
}

// the village grows where the tribe is told to gather, not at the average of
// everyone's position (which is often open ocean between islands)
function villageAnchor() {
  if (tribe.searchSpot) return tribe.searchSpot;
  if (people.length > 0) return people[0].pos;
  return largeIslands[0].c;
}

const _placeDir = new THREE.Vector3();
function placeHut(kind, around) {
  const e = pointNearRange(around, 0.012, 0.11, LAND_THRESHOLD + 0.05, _placeDir);
  if (e < 0) return false;

  const g = new THREE.Group();
  if (kind === 'wood') {
    g.add(shadowed(new THREE.Mesh(woodWallGeo, woodMat)));
    g.add(shadowed(new THREE.Mesh(woodRoofGeo, roofMat)));
    const door = shadowed(new THREE.Mesh(doorGeo, roofMat), false);
    door.position.set(0, 0.003, 0.0076);
    g.add(door);
  } else if (kind === 'rock') {
    g.add(shadowed(new THREE.Mesh(rockWallGeo, stoneMat)));
    g.add(shadowed(new THREE.Mesh(rockRoofGeo, stoneMat)));
    const door = shadowed(new THREE.Mesh(doorGeo, roofMat), false);
    door.position.set(0, 0.003, 0.0066);
    g.add(door);
  } else {
    g.add(shadowed(new THREE.Mesh(metalBaseGeo, stoneMat)));
    for (const dx of [-0.005, 0.005]) {
      for (const dz of [-0.005, 0.005]) {
        const post = shadowed(new THREE.Mesh(metalPostGeo, metalMat));
        post.position.set(dx, 0, dz);
        g.add(post);
      }
    }
    g.add(shadowed(new THREE.Mesh(metalFrameGeo, metalMat)));
    g.add(shadowed(new THREE.Mesh(metalRoofGeo, metalMat)));
  }
  g.position.copy(_placeDir).multiplyScalar(radiusForElev(e) + 0.001);
  g.scale.setScalar(1.5); // huts were shorter than a person at authored size
  _q1.setFromUnitVectors(UP, _placeDir);
  _q2.setFromAxisAngle(UP, rand() * Math.PI * 2);
  g.quaternion.copy(_q1).multiply(_q2);
  structures.add(g);
  return true;
}

function placeBoat(around) {
  for (let t = 0; t < 200; t++) {
    const ang = 0.12 + Math.sqrt(rand()) * 0.38;
    nearPoint(around, ang, _placeDir);
    const e = terrainElev(_placeDir.x, _placeDir.y, _placeDir.z);
    if (e > LAND_THRESHOLD - 0.03 || e < -0.18) continue;
    const g = new THREE.Group();
    g.add(shadowed(new THREE.Mesh(hullGeo, woodMat)));
    g.add(shadowed(new THREE.Mesh(deckGeo, roofMat)));
    g.add(shadowed(new THREE.Mesh(mastGeo, roofMat)));
    g.add(shadowed(new THREE.Mesh(sailGeo, sailMat), false));
    g.position.copy(_placeDir).multiplyScalar(R + 0.008);
    _q1.setFromUnitVectors(UP, _placeDir);
    _q2.setFromAxisAngle(UP, rand() * Math.PI * 2);
    g.quaternion.copy(_q1).multiply(_q2);
    g.userData.dir = _placeDir.clone();
    g.userData.base = Math.PI * 2 * rand();
    g.userData.yaw = rand() * Math.PI * 2;
    boats.add(g);
    return true;
  }
  return false;
}

function equipTools(material) {
  toolsEquipped = true;
  toolMesh.material = material;
}

function onTechUnlocked(key) {
  const around = villageAnchor();
  if (key === 'stoneTools') equipTools(stoneToolMat);
  if (key === 'metalTools') equipTools(metalToolMat);
  if (key === 'woodStructureBuilding') for (let i = 0; i < 4; i++) placeHut('wood', around);
  if (key === 'rockStructureBuilding') for (let i = 0; i < 3; i++) placeHut('rock', around);
  if (key === 'metalStructureBuilding') for (let i = 0; i < 2; i++) placeHut('metal', around);
  if (key === 'boatBuilding') for (let i = 0; i < 2; i++) placeBoat(around);
}

// ---------- UI (rows are built once and updated in place) ----------
const ui = {
  people: document.getElementById('sPeople'),
  food: document.getElementById('sFood'),
  wood: document.getElementById('sWood'),
  rock: document.getElementById('sRock'),
  metal: document.getElementById('sMetal'),
  season: document.getElementById('sSeason'),
  weather: document.getElementById('sWeather'),
  tech: document.getElementById('tech'),
  research: document.getElementById('research'),
  loading: document.getElementById('loading'),
};

function setText(el, value) {
  if (el && el._v !== value) { el._v = value; el.textContent = value; }
}

const techRows = new Map();
if (ui.tech) {
  for (const t of TECHS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'row locked';
    btn.dataset.tech = t.key;
    btn.setAttribute('aria-pressed', 'false');
    const label = document.createElement('span');
    label.textContent = t.label;
    const state = document.createElement('span');
    state.className = 'state';
    state.textContent = 'locked';
    btn.append(label, state);
    ui.tech.appendChild(btn);
    techRows.set(t.key, { btn, state, cls: '', stateText: '' });
  }
  ui.tech.addEventListener('click', (e) => {
    const row = e.target.closest('[data-tech]');
    if (!row) return;
    const key = row.dataset.tech;
    if (tribe.techs[key]) return;
    tribe.focusTech = tribe.focusTech === key ? null : key;
    renderAllUI();
  });
}

function canAfford(cost) {
  for (const [k, v] of Object.entries(cost)) if ((tribe[k] ?? 0) < v) return false;
  return true;
}
function needsMet(tech) { return tech.needs.every((n) => tribe.techs[n]); }

function renderTechUI() {
  for (const t of TECHS) {
    const row = techRows.get(t.key);
    if (!row) continue;
    const done = tribe.techs[t.key];
    const ready = !done && needsMet(t) && canAfford(t.cost);
    const focused = tribe.focusTech === t.key;
    // Bug fix: ready techs were previously painted with the greyed-out
    // "locked" class because the condition only tested `done`.
    const cls = `row ${done ? 'done' : ready ? 'ready' : 'locked'}${focused ? ' focus' : ''}`;
    if (row.cls !== cls) {
      row.cls = cls;
      row.btn.className = cls;
      row.btn.setAttribute('aria-pressed', focused ? 'true' : 'false');
    }
    const stateText = done ? 'done' : ready ? 'ready' : 'locked';
    if (row.stateText !== stateText) {
      row.stateText = stateText;
      row.state.textContent = stateText;
    }
  }
}

function renderStatsUI() {
  setText(ui.people, people.length);
  setText(ui.food, Math.floor(tribe.food));
  setText(ui.wood, Math.floor(tribe.wood));
  setText(ui.rock, Math.floor(tribe.rock));
  setText(ui.metal, Math.floor(tribe.metal));
  setText(ui.season, SEASONS[weather.season].label);
  setText(ui.weather, WEATHER[weather.state].label);
  if (ui.research) {
    const next = nextTech();
    setText(ui.research, next ? `Researching: ${next.label}` : 'Waiting on resources');
  }
}

function renderAllUI() {
  renderTechUI();
  renderStatsUI();
}

// ---------- Research ----------
function nextTech() {
  const ready = TECHS.filter((t) => !tribe.techs[t.key] && needsMet(t) && canAfford(t.cost));
  if (ready.length === 0) return null;
  const focused = ready.find((t) => t.key === tribe.focusTech);
  return focused || ready[0];
}

function tryResearch() {
  const t = nextTech();
  if (!t) return;
  for (const [k, v] of Object.entries(t.cost)) tribe[k] -= v;
  tribe.techs[t.key] = true;
  if (tribe.focusTech === t.key) tribe.focusTech = null;
  onTechUnlocked(t.key);
  renderAllUI();
}

// ---------- Gathering ----------
const GATHER_DOT = Math.cos(0.32); // dot(p, spot) > cos(0.32)  <=>  angle < 0.32
function gather(dt) {
  if (!tribe.searchSpot) return;
  const spot = tribe.searchSpot;
  let near = 0;
  for (const p of people) if (p.pos.dot(spot) > GATHER_DOT) near++;
  if (near === 0) return;

  const season = SEASONS[weather.season];
  const exposure = weather.state === 'storm' ? 0.55 : weather.state === 'rainy' ? 0.85 : 1.0;
  const effort = near * exposure;

  // bare hands can still pick up loose stone and deadwood, tools just make it far faster
  const woodFactor = tribe.techs.woodworking ? 2.0 : 1.0;
  const rockFactor = tribe.techs.stoneTools ? 1.6 : 0.45;
  const metalFactor = tribe.techs.stoneTools ? (tribe.techs.metalTools ? 1.6 : 0.7) : 0;

  tribe.wood += near * 0.045 * woodFactor * exposure * dt;
  tribe.rock += near * 0.028 * rockFactor * exposure * dt;
  tribe.metal += near * 0.010 * metalFactor * exposure * dt;

  // food: foraging plus agriculture/pastoralism/fishing boosts
  const foodFactor = 1.0
    + (tribe.techs.fishing ? 0.5 : 0)
    + (tribe.techs.pastoralism ? 0.7 : 0)
    + (tribe.techs.agriculture ? 1.2 : 0);
  tribe.food += effort * 0.010 * foodFactor * season.growth * dt;

  // upkeep
  tribe.food -= people.length * 0.006 * dt;
  if (tribe.food < 0) {
    tribe.food = 0;
    tribe.growthTick -= dt;
    if (tribe.growthTick <= -12 && people.length > 6) {
      tribe.growthTick = 0;
      people.pop(); // instanced meshes reuse the slot — nothing to dispose
    }
  } else if (tribe.food > 55) {
    tribe.growthTick += dt;
    if (tribe.growthTick > 14 && people.length < MAX_PEOPLE) {
      tribe.growthTick = 0;
      tribe.food -= 30;
      const e = pointNearLand(villageAnchor(), 0.25, 0.18, _placeDir);
      spawnPerson(_placeDir, e);
    }
  } else {
    // in the comfortable middle band, let any stale starvation/growth
    // credit decay back to zero instead of carrying over indefinitely
    tribe.growthTick *= Math.exp(-dt * 0.5);
  }
}

// ---------- People movement + instanced matrix writes (zero allocation) ----------
const GUIDE_INNER_DOT = Math.cos(0.14);
const GUIDE_OUTER_DOT = Math.cos(1.2);

function updatePeople(dt) {
  const spot = tribe.searchSpot;
  // Frame-rate independent smoothing (the old fixed 0.09/frame lerp made
  // guidance strength depend on the display's refresh rate).
  const guideK = 1 - Math.exp(-dt * 5.5);
  const faceK = 1 - Math.exp(-dt * 5);

  for (let i = 0; i < people.length; i++) {
    const p = people[i];
    const normal = p.pos; // unit vector; never mutated through this alias

    p.turnTimer -= dt;
    if (p.turnTimer <= 0) {
      p.turnTimer = 0.7 + rand() * 2.2;
      _v1.copy(p.vel);
      _v1.x += (rand() - 0.5) * 0.7;
      _v1.y += (rand() - 0.5) * 0.7;
      _v1.z += (rand() - 0.5) * 0.7;
      _v1.addScaledVector(normal, -_v1.dot(normal));
      if (_v1.lengthSq() > 1e-8) p.vel.copy(_v1.normalize());
    }

    // guidance: drift toward the search spot when it is on the same landmass
    if (spot) {
      const d = normal.dot(spot);
      if (d < GUIDE_INNER_DOT && d > GUIDE_OUTER_DOT) {
        _v1.copy(spot).addScaledVector(normal, -d);
        if (_v1.lengthSq() > 1e-10) {
          p.vel.lerp(_v1.normalize(), guideK);
        }
      }
    }

    // keep velocity on the tangent plane (the old (1,0,0) fallback was not
    // tangent to the sphere at all and could point through the planet)
    p.vel.addScaledVector(normal, -p.vel.dot(normal));
    if (p.vel.lengthSq() < 1e-10) randomTangent(normal, p.vel);
    else p.vel.normalize();

    _v2.copy(normal).addScaledVector(p.vel, p.speed * dt).normalize();
    const e = terrainElev(_v2.x, _v2.y, _v2.z);
    if (e > LAND_THRESHOLD) {
      p.pos.copy(_v2);
      p.elev = e;
      p.bob += dt * 8;
    } else {
      // water ahead: reverse and re-jitter soon rather than jittering
      // against the shoreline every single frame
      p.vel.multiplyScalar(-1);
      if (p.turnTimer > 0.4) p.turnTimer = 0.4;
    }

    // smoothed facing for the body's orientation/tool side
    p.face.addScaledVector(normal, -p.face.dot(normal));
    if (p.face.lengthSq() < 1e-10) p.face.copy(p.vel);
    else p.face.normalize().lerp(p.vel, faceK);
    p.face.addScaledVector(normal, -p.face.dot(normal));
    if (p.face.lengthSq() < 1e-10) p.face.copy(p.vel);
    else p.face.normalize();

    // basis: Y = up (surface normal), Z = backward, X = side
    _z.copy(p.face).multiplyScalar(-1);
    _x.crossVectors(normal, _z).normalize();
    _y.crossVectors(_z, _x);
    _q1.setFromRotationMatrix(_m1.makeBasis(_x, _y, _z));

    const surfR = radiusForElev(p.elev);
    const bobY = Math.abs(Math.sin(p.bob)) * 0.0006;

    _v3.copy(normal).multiplyScalar(surfR + 0.0078 + bobY);
    bodyMesh.setMatrixAt(i, _m1.compose(_v3, _q1, PERSON_SCALE));
    _v3.copy(normal).multiplyScalar(surfR + 0.0165 + bobY);
    headMesh.setMatrixAt(i, _m1.compose(_v3, _q1, PERSON_SCALE));
    if (toolsEquipped) {
      _v3.copy(normal).multiplyScalar(surfR + 0.010 + bobY)
        .addScaledVector(_x, 0.0052)
        .addScaledVector(p.face, 0.001);
      toolMesh.setMatrixAt(i, _m1.compose(_v3, _q1, PERSON_SCALE));
    } else {
      _v3.copy(normal).multiplyScalar(surfR);
      toolMesh.setMatrixAt(i, _m1.compose(_v3, _q1, ZERO));
    }
  }

  bodyMesh.count = people.length;
  headMesh.count = people.length;
  toolMesh.count = people.length;
  bodyMesh.instanceMatrix.needsUpdate = true;
  headMesh.instanceMatrix.needsUpdate = true;
  toolMesh.instanceMatrix.needsUpdate = true;
}

// ---------- Interaction ----------
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const canvas = renderer.domElement;

function groundPointFromPointer(e) {
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObject(globe, false);
  if (hits.length === 0) return null;
  const n = hits[0].point.clone().normalize();
  if (terrainElev(n.x, n.y, n.z) <= LAND_THRESHOLD) return null;
  return n;
}

let downAt = null;
canvas.addEventListener('pointerdown', (e) => {
  if (!e.isPrimary || (e.button !== undefined && e.button !== 0)) return;
  downAt = { x: e.clientX, y: e.clientY, t: performance.now() };
});
canvas.addEventListener('pointerup', (e) => {
  if (!downAt || !e.isPrimary) return;
  const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
  const quick = performance.now() - downAt.t < 500;
  downAt = null;
  if (moved > 6 || !quick) return;
  const n = groundPointFromPointer(e);
  if (n) setSearchSpot(n);
});
canvas.addEventListener('pointercancel', () => { downAt = null; });

// ---------- Boot ----------
setSearchSpot(largeIslands[0].c);
renderAllUI();

// ---------- Loop ----------
const clock = new THREE.Clock();
let uiTimer = 0;
let time = 0;
let firstFrame = true;

renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  time += dt;

  controls.update();
  updateWeather(dt);
  updatePeople(dt);

  // accumulate real elapsed time so gathering stays accurate at any fps
  // (the old code always simulated a fixed 0.1s per tick)
  tribe.gatherAcc += dt;
  if (tribe.gatherAcc >= 0.1) {
    gather(tribe.gatherAcc);
    tribe.gatherAcc = 0;
  }

  tribe.researchTick -= dt;
  if (tribe.researchTick <= 0) {
    tribe.researchTick = 0.5;
    tryResearch();
  }

  // clouds drift with the wind; stars twinkle and crawl very slowly
  clouds.rotation.y += dt * (0.004 + weather.wind * 0.008);
  starPoints.rotation.y += dt * 0.0015;
  starMat.uniforms.uTime.value = time;
  atmosphereMat.uniforms.uIntensity.value = 0.12 + weather.sunInt * 0.13;

  // search arrow pulses and hovers
  if (tribe.searchSpot) {
    const pulse = 1 + Math.sin(time * 3) * 0.12;
    searchArrow.scale.setScalar(pulse);
    searchArrow.position.copy(tribe.searchSpot)
      .multiplyScalar(searchArrow.userData.radius + 0.003 * (1 + Math.sin(time * 2)));
    arrowMat.emissiveIntensity = 0.65 + 0.3 * Math.sin(time * 3);
  }

  // boats bob, roll gently, and hold an oscillating heading (the old code
  // spun them continuously around their masts and cloned vectors per frame)
  for (const b of boats.children) {
    const u = b.userData;
    const bob = Math.sin(time * 1.5 + u.base) * 0.0015;
    b.position.copy(u.dir).multiplyScalar(R + 0.008 + bob);
    _q1.setFromUnitVectors(UP, u.dir);
    _q2.setFromAxisAngle(UP, u.yaw + Math.sin(time * 0.4 + u.base) * 0.25);
    _q1.multiply(_q2);
    _q2.setFromAxisAngle(_v1.set(1, 0, 0), Math.sin(time * 1.1 + u.base) * 0.07);
    _q1.multiply(_q2);
    b.quaternion.copy(_q1);
  }

  uiTimer -= dt;
  if (uiTimer <= 0) {
    uiTimer = 0.25;
    renderAllUI();
  }

  renderer.render(scene, camera);

  if (firstFrame) {
    firstFrame = false;
    if (ui.loading) {
      ui.loading.classList.add('hide');
      setTimeout(() => ui.loading.remove(), 700);
    }
  }
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  starMat.uniforms.uPixelRatio.value = renderer.getPixelRatio();
});
