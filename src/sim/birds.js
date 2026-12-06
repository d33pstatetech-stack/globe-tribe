import * as THREE from 'three';
import { rand, randRange, randomTangent } from '../core/rng.js';
import { T, UP } from '../core/shared.js';
import { WORLD_R } from '../world/terrain.js';

const Z_AXIS = new THREE.Vector3(0, 0, 1);
const BIRD_SCALE = new THREE.Vector3(1.0, 1.0, 1.0);

// Ambient wildlife: birds circle island anchors at altitude with flapping
// wings. Visual-only entities (no gameplay effect), updated once per frame
// from accumulated phase — positions are cheap closed-form orbits.
export function createBirds(scene, terrain) {
  const COUNT = 24;
  const bodyGeo = new THREE.ConeGeometry(0.0035, 0.018, 6);
  bodyGeo.rotateX(-Math.PI / 2); // tip toward local -Z (forward)
  const wingGeo = new THREE.BoxGeometry(0.02, 0.0006, 0.007);
  wingGeo.translate(0.01, 0, 0); // pivot at body, extends +X

  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
  const wingMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, side: THREE.DoubleSide });
  const bodyMesh = new THREE.InstancedMesh(bodyGeo, bodyMat, COUNT);
  const wingMesh = new THREE.InstancedMesh(wingGeo, wingMat, COUNT * 2);
  for (const m of [bodyMesh, wingMesh]) {
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    scene.add(m);
  }

  const _qSwing = new THREE.Quaternion();
  const _qMirror = new THREE.Quaternion().setFromAxisAngle(UP, Math.PI);
  const birds = [];
  const _tmpDir = new THREE.Vector3();
  const _tmpTan = new THREE.Vector3();
  for (let i = 0; i < COUNT; i++) {
    const island = terrain.largeIslands[i % terrain.largeIslands.length];
    terrain.pointNearLand(island.c, 0.5, 0.08, _tmpDir);
    const anchor = _tmpDir.clone();
    randomTangent(anchor, _tmpTan);
    const t1 = _tmpTan.clone();
    const t2 = new THREE.Vector3().crossVectors(anchor, t1).normalize();
    birds.push({
      anchor, t1, t2,
      r: randRange(0.12, 0.4),
      phase: rand() * Math.PI * 2,
      speed: randRange(0.15, 0.35) * (rand() < 0.5 ? -1 : 1),
      alt: 0.06 + rand() * 0.1,
    });
    T.col.setHSL(0.08, randRange(0.15, 0.3), randRange(0.3, 0.52));
    bodyMesh.setColorAt(i, T.col);
    wingMesh.setColorAt(i * 2, T.col);
    wingMesh.setColorAt(i * 2 + 1, T.col);
  }
  if (bodyMesh.instanceColor) bodyMesh.instanceColor.needsUpdate = true;
  if (wingMesh.instanceColor) wingMesh.instanceColor.needsUpdate = true;

  let time = 0;
  function update(dt) {
    time += dt;
    for (let i = 0; i < COUNT; i++) {
      const b = birds[i];
      b.phase += b.speed * dt;
      const cosP = Math.cos(b.phase), sinP = Math.sin(b.phase);
      T.tan.copy(b.t1).multiplyScalar(cosP).addScaledVector(b.t2, sinP);
      T.n.copy(b.anchor).multiplyScalar(Math.cos(b.r))
        .addScaledVector(T.tan, Math.sin(b.r)).normalize();
      const alt = WORLD_R + b.alt + Math.sin(time * 2 + b.phase * 3) * 0.004;
      T.v3.copy(T.n).multiplyScalar(alt);

      const dirSign = b.speed >= 0 ? 1 : -1;
      T.face.copy(b.t1).multiplyScalar(-sinP).addScaledVector(b.t2, cosP)
        .multiplyScalar(dirSign);
      T.face.addScaledVector(T.n, -T.face.dot(T.n)).normalize();

      T.z.copy(T.face).multiplyScalar(-1);
      T.x.crossVectors(T.n, T.z).normalize();
      T.y.crossVectors(T.z, T.x);
      T.q1.setFromRotationMatrix(T.m1.makeBasis(T.x, T.y, T.z));
      bodyMesh.setMatrixAt(i, T.m1.compose(T.v3, T.q1, BIRD_SCALE));

      const flap = Math.sin(time * 9 + b.phase * 7) * 0.75;
      _qSwing.setFromAxisAngle(Z_AXIS, -flap);
      T.q2.copy(T.q1).multiply(_qSwing);
      wingMesh.setMatrixAt(i * 2, T.m1.compose(T.v3, T.q2, BIRD_SCALE));
      _qSwing.setFromAxisAngle(Z_AXIS, flap);
      T.q2.copy(T.q1).multiply(_qSwing).multiply(_qMirror);
      wingMesh.setMatrixAt(i * 2 + 1, T.m1.compose(T.v3, T.q2, BIRD_SCALE));
    }
    bodyMesh.instanceMatrix.needsUpdate = true;
    wingMesh.instanceMatrix.needsUpdate = true;
  }

  return { update };
}
