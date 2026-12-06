import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rand, randomDirectionInto } from '../core/rng.js';
import { fbm, hash3 } from '../core/noise.js';
import { T, UP } from '../core/shared.js';
import { LAND_THRESHOLD, radiusForElev } from './terrain.js';

// Instanced forests/grass/rocks: each type is one draw call with shared
// geometry. Placement samples the terrain heightfield (no per-sample noise).
export function createNature(scene, terrain) {
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5a3a1a, roughness: 0.9 });
  const foliageMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x7a766e, roughness: 0.95, flatShading: true });

  // Wind sway injected into the foliage vertex shader. Every foliage user is
  // an InstancedMesh, so instanceMatrix is always available. Amount grows
  // with local height (position.y) so roots stay planted.
  const sway = { uTime: { value: 0 }, uWind: { value: 0.15 } };
  foliageMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = sway.uTime;
    shader.uniforms.uWind = sway.uWind;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWind;')
      .replace('#include <begin_vertex>', /* glsl */`#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 iPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          float swayPhase = dot(iPos, vec3(11.0, 17.0, 13.0));
          float swayAmt = smoothstep(0.0, 0.045, position.y);
          float swayWave = sin(uTime * (1.2 + uWind * 1.5) + swayPhase)
                         + 0.5 * sin(uTime * 2.7 + swayPhase * 1.7);
          transformed.x += swayWave * 0.0011 * (0.4 + uWind) * swayAmt;
          transformed.z += cos(uTime * 1.7 + swayPhase) * 0.0008 * (0.4 + uWind) * swayAmt;
        #endif`);
  };
  foliageMat.customProgramCacheKey = () => 'foliage-sway';

  // ---- geometries (shared, transforms baked) ----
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
    mesh.frustumCulled = false; // instances span the whole globe
    scene.add(mesh);
    return mesh;
  }
  function setInstance(mesh, index, dir, elev, scaleVec, yaw) {
    T.q1.setFromUnitVectors(UP, dir);
    T.q2.setFromAxisAngle(UP, yaw);
    T.q1.multiply(T.q2);
    T.v4.copy(dir).multiplyScalar(radiusForElev(elev));
    mesh.setMatrixAt(index, T.m1.compose(T.v4, T.q1, scaleVec));
  }

  // ---- scatter placement (heightfield samples, moisture-clustered forest) ----
  const TARGET_PINES = 260, TARGET_LEAFY = 230, TARGET_GRASS = 1400, TARGET_ROCKS = 340;
  const pineXforms = [], leafyXforms = [], grassXforms = [], rockXforms = [];
  {
    let attempts = 0;
    while ((pineXforms.length < TARGET_PINES || leafyXforms.length < TARGET_LEAFY) && attempts < 60000) {
      attempts++;
      randomDirectionInto(T.dir);
      const e = terrain.sampleElevation(T.dir.x, T.dir.y, T.dir.z);
      if (e < 0.14 || e > 0.66) continue;
      const moisture = fbm(T.dir.x * 3 + 40, T.dir.y * 3 + 40, T.dir.z * 3 + 40, 3);
      const density = e > 0.36 ? 0.3 + 0.5 * (1 - moisture) : 0.12 + 0.8 * moisture;
      if (rand() > density) continue;
      const isPine = e > 0.36 || rand() < 0.3;
      const list = isPine ? pineXforms : leafyXforms;
      if (list.length >= (isPine ? TARGET_PINES : TARGET_LEAFY)) continue;
      const s = 0.65 + rand() * 0.75;
      list.push({
        dir: T.dir.clone(), elev: e, scale: s, yaw: rand() * Math.PI * 2,
        tint: 0.8 + rand() * 0.35, warm: 0.92 + rand() * 0.16,
      });
    }
    attempts = 0;
    while (grassXforms.length < TARGET_GRASS && attempts < 60000) {
      attempts++;
      randomDirectionInto(T.dir);
      const e = terrain.sampleElevation(T.dir.x, T.dir.y, T.dir.z);
      if (e < LAND_THRESHOLD + 0.02 || e > 0.62) continue;
      const s = 0.6 + rand() * 1.1;
      grassXforms.push({
        dir: T.dir.clone(), elev: e,
        scaleVec: new THREE.Vector3(s, s * (0.8 + rand() * 0.6), s),
        yaw: rand() * Math.PI * 2, tint: 0.75 + rand() * 0.4,
      });
    }
    attempts = 0;
    while (rockXforms.length < TARGET_ROCKS && attempts < 30000) {
      attempts++;
      randomDirectionInto(T.dir);
      const e = terrain.sampleElevation(T.dir.x, T.dir.y, T.dir.z);
      if (e <= LAND_THRESHOLD) continue;
      const s = 0.004 + rand() * 0.006;
      rockXforms.push({
        dir: T.dir.clone(), elev: e,
        scaleVec: new THREE.Vector3(s * (0.8 + rand() * 0.7), s * (0.55 + rand() * 0.6), s * (0.8 + rand() * 0.7)),
        yaw: rand() * Math.PI * 2,
      });
    }
  }

  const trunkMesh = makeInstanced(trunkGeo, trunkMat, pineXforms.length + leafyXforms.length, false);
  const pineMesh = makeInstanced(pineGeo, foliageMat, pineXforms.length, true);
  const leafyMesh = makeInstanced(leafyGeo, foliageMat, leafyXforms.length, true);
  const grassMesh = makeInstanced(grassGeo, foliageMat, grassXforms.length, false);
  grassMesh.receiveShadow = false;
  const rockMesh = makeInstanced(rockGeo, rockMat, rockXforms.length, true);

  {
    const one = new THREE.Vector3();
    let idx = 0;
    for (const t of [...pineXforms, ...leafyXforms]) {
      setInstance(trunkMesh, idx++, t.dir, t.elev, one.set(t.scale, t.scale, t.scale), t.yaw);
    }
    trunkMesh.count = idx;
    trunkMesh.instanceMatrix.needsUpdate = true;

    const fillFoliage = (mesh, list) => {
      list.forEach((t, i) => {
        setInstance(mesh, i, t.dir, t.elev, one.set(t.scale, t.scale, t.scale), t.yaw);
        T.col.setRGB(t.tint, t.tint * t.warm, t.tint * (2 - t.warm) * 0.9);
        mesh.setColorAt(i, T.col);
      });
      mesh.count = list.length;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    };
    fillFoliage(pineMesh, pineXforms);
    fillFoliage(leafyMesh, leafyXforms);

    grassXforms.forEach((t, i) => {
      setInstance(grassMesh, i, t.dir, t.elev, t.scaleVec, t.yaw);
      T.col.setRGB(t.tint, t.tint * 1.02, t.tint * 0.92);
      grassMesh.setColorAt(i, T.col);
    });
    grassMesh.count = grassXforms.length;
    grassMesh.instanceMatrix.needsUpdate = true;
    if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;

    rockXforms.forEach((t, i) => setInstance(rockMesh, i, t.dir, t.elev, t.scaleVec, t.yaw));
    rockMesh.count = rockXforms.length;
    rockMesh.instanceMatrix.needsUpdate = true;
  }

  function update(time, wind) {
    sway.uTime.value = time;
    sway.uWind.value = wind;
  }

  return { foliageMat, update };
}
