import * as THREE from 'three';
import { rand, randRange, randomTangent } from '../core/rng.js';
import { T, UP, X_AXIS } from '../core/shared.js';
import { createSphericalGrid } from '../core/spatial.js';
import { LAND_THRESHOLD, radiusForElev } from '../world/terrain.js';

export const PEOPLE_CAPACITY = 220;
const PERSON_SCALE = new THREE.Vector3(1.25, 1.25, 1.25);
const ZERO_SCALE = new THREE.Vector3(0, 0, 0);
const GUIDE_INNER_DOT = Math.cos(0.14);
const GUIDE_OUTER_DOT = Math.cos(1.2);

// People are struct-of-arrays state (Float32Array per component) advanced in
// fixed sim steps, rendered as instanced body parts (body, head, swinging
// arms/legs, tool) with transform interpolation between steps. A spherical
// spatial hash rebuilt each step answers radius queries (gathering) with
// zero allocation.
export function createPeople(scene, terrain) {
  const CAP = PEOPLE_CAPACITY;
  const pos = new Float32Array(CAP * 3);
  const prevPos = new Float32Array(CAP * 3);
  const vel = new Float32Array(CAP * 3);
  const face = new Float32Array(CAP * 3);
  const elev = new Float32Array(CAP);
  const prevElev = new Float32Array(CAP);
  const speed = new Float32Array(CAP);   // radians/second
  const turn = new Float32Array(CAP);
  const bob = new Float32Array(CAP);     // walk phase
  const tribeOf = new Uint8Array(CAP);  // which tribe owns each person
  let count = 0;
  let toolsEquipped = false;

  const grid = createSphericalGrid({ capacity: CAP });

  const stoneToolMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.7 });
  const metalToolMat = new THREE.MeshStandardMaterial({ color: 0xc8ccd2, roughness: 0.35, metalness: 0.8 });
  const bodyGeo = new THREE.CapsuleGeometry(0.0032, 0.006, 3, 8);
  const headGeo = new THREE.SphereGeometry(0.0031, 10, 8);
  const armGeo = new THREE.BoxGeometry(0.0018, 0.0075, 0.0018);
  armGeo.translate(0, -0.00375, 0); // pivot at shoulder
  const legGeo = new THREE.BoxGeometry(0.0022, 0.0075, 0.0022);
  legGeo.translate(0, -0.00375, 0); // pivot at hip
  const toolGeo = new THREE.BoxGeometry(0.0012, 0.007, 0.0012);

  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 });
  const legMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });

  function makePart(geo, mat, castShadow) {
    const m = new THREE.InstancedMesh(geo, mat, CAP);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    m.count = 0;
    m.castShadow = castShadow;
    scene.add(m);
    return m;
  }
  const bodyMesh = makePart(bodyGeo, bodyMat, true);
  const headMesh = makePart(headGeo, headMat, true);
  const armMesh = makePart(armGeo, skinMat, false);
  const legMesh = makePart(legGeo, legMat, false);
  const toolMesh = makePart(toolGeo, stoneToolMat, false);
  const partMeshes = [bodyMesh, headMesh, armMesh, legMesh];
  const allMeshes = [...partMeshes, toolMesh];
  const _qSwing = new THREE.Quaternion();

  function markColorsDirty() {
    for (const m of partMeshes) if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }

  // tribeId groups people into tribes; hueBase gives each tribe its own
  // clothes colour, so tribes read apart on the globe.
  function spawn(dir, elevVal, tribeId = 0, hueBase = 0.07) {
    if (count >= CAP) return -1;
    const i = count++;
    const i3 = i * 3;
    tribeOf[i] = tribeId;
    pos[i3] = dir.x; pos[i3 + 1] = dir.y; pos[i3 + 2] = dir.z;
    prevPos[i3] = dir.x; prevPos[i3 + 1] = dir.y; prevPos[i3 + 2] = dir.z;
    randomTangent(dir, T.vel);
    vel[i3] = T.vel.x; vel[i3 + 1] = T.vel.y; vel[i3 + 2] = T.vel.z;
    face[i3] = T.vel.x; face[i3 + 1] = T.vel.y; face[i3 + 2] = T.vel.z;
    speed[i] = 0.05 + rand() * 0.045;
    turn[i] = rand() * 2;
    bob[i] = rand() * Math.PI * 2;
    elev[i] = prevElev[i] = elevVal !== undefined ? elevVal : terrain.sampleElevation(dir.x, dir.y, dir.z);

    // Bright, saturated clothes so a tribe reads as one colour, even from orbit.
    const hue = hueBase + randRange(-0.015, 0.015), sat = randRange(0.6, 0.82), lit = randRange(0.38, 0.52);
    T.col.setHSL(hue, sat, lit);
    bodyMesh.setColorAt(i, T.col);
    T.col.setHSL(randRange(0.05, 0.1), randRange(0.3, 0.55), randRange(0.35, 0.62));
    headMesh.setColorAt(i, T.col);
    armMesh.setColorAt(i, T.col);
    T.col.setHSL(hue, sat * 0.8, lit * 0.55);
    legMesh.setColorAt(i, T.col);
    markColorsDirty();
    return i;
  }

  function copyColors(from, to) {
    for (const m of partMeshes) {
      m.getColorAt(from, T.col);
      m.setColorAt(to, T.col);
    }
    markColorsDirty();
  }

  function removeAt(index) {
    if (index < 0 || index >= count) return;
    const last = count - 1;
    if (index !== last) {
      const i3 = index * 3, l3 = last * 3;
      for (let k = 0; k < 3; k++) {
        pos[i3 + k] = pos[l3 + k];
        prevPos[i3 + k] = prevPos[l3 + k];
        vel[i3 + k] = vel[l3 + k];
        face[i3 + k] = face[l3 + k];
      }
      elev[index] = elev[last]; prevElev[index] = prevElev[last];
      speed[index] = speed[last]; turn[index] = turn[last]; bob[index] = bob[last];
      tribeOf[index] = tribeOf[last];
      copyColors(last, index);
    }
    count--;
  }

  function getPosition(i, out) {
    if (i < 0 || i >= count) return out.set(0, 1, 0);
    return out.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
  }

  // Counts people near a direction. tribeId -1 counts every tribe.
  function countNear(dir, dotLimit, tribeId = -1) {
    const ang = Math.acos(Math.max(-1, Math.min(1, dotLimit)));
    let n = 0;
    grid.queryRadius(dir.x, dir.y, dir.z, ang, (i) => {
      if (tribeId >= 0 && tribeOf[i] !== tribeId) return;
      const i3 = i * 3;
      if (pos[i3] * dir.x + pos[i3 + 1] * dir.y + pos[i3 + 2] * dir.z > dotLimit) n++;
    });
    return n;
  }

  function countOf(tribeId) {
    let n = 0;
    for (let i = 0; i < count; i++) if (tribeOf[i] === tribeId) n++;
    return n;
  }

  // Removes up to n people of one tribe (raids, quakes, famine).
  function removeFrom(tribeId, n) {
    let left = n;
    for (let i = count - 1; i >= 0 && left > 0; i--) {
      if (tribeOf[i] !== tribeId) continue;
      removeAt(i);
      left--;
    }
    return n - left;
  }

  // Fixed-step simulation. spots: one unit Vector3 search target per tribe
  // (index = tribe id), or null. Each person walks toward its own tribe's spot.
  function step(dt, spots) {
    prevPos.set(pos.subarray(0, count * 3));
    prevElev.set(elev.subarray(0, count));
    const guideK = 1 - Math.exp(-dt * 5.5);
    const faceK = 1 - Math.exp(-dt * 5);

    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      const spot = spots ? spots[tribeOf[i]] : null;
      T.n.set(pos[i3], pos[i3 + 1], pos[i3 + 2]);
      T.vel.set(vel[i3], vel[i3 + 1], vel[i3 + 2]);
      T.face.set(face[i3], face[i3 + 1], face[i3 + 2]);

      turn[i] -= dt;
      if (turn[i] <= 0) {
        turn[i] = 0.7 + rand() * 2.2;
        T.v1.copy(T.vel);
        T.v1.x += (rand() - 0.5) * 0.7;
        T.v1.y += (rand() - 0.5) * 0.7;
        T.v1.z += (rand() - 0.5) * 0.7;
        T.v1.addScaledVector(T.n, -T.v1.dot(T.n));
        if (T.v1.lengthSq() > 1e-8) T.vel.copy(T.v1.normalize());
      }

      if (spot) {
        const d = T.n.dot(spot);
        if (d < GUIDE_INNER_DOT && d > GUIDE_OUTER_DOT) {
          T.v1.copy(spot).addScaledVector(T.n, -d);
          if (T.v1.lengthSq() > 1e-10) T.vel.lerp(T.v1.normalize(), guideK);
        }
      }

      T.vel.addScaledVector(T.n, -T.vel.dot(T.n));
      if (T.vel.lengthSq() < 1e-10) randomTangent(T.n, T.vel);
      else T.vel.normalize();

      T.cand.copy(T.n).addScaledVector(T.vel, speed[i] * dt).normalize();
      const e = terrain.sampleElevation(T.cand.x, T.cand.y, T.cand.z);
      if (e > LAND_THRESHOLD) {
        pos[i3] = T.cand.x; pos[i3 + 1] = T.cand.y; pos[i3 + 2] = T.cand.z;
        elev[i] = e;
        bob[i] += dt * 8;
      } else {
        T.vel.multiplyScalar(-1);
        if (turn[i] > 0.4) turn[i] = 0.4;
      }
      vel[i3] = T.vel.x; vel[i3 + 1] = T.vel.y; vel[i3 + 2] = T.vel.z;

      T.face.addScaledVector(T.n, -T.face.dot(T.n));
      if (T.face.lengthSq() < 1e-10) T.face.copy(T.vel);
      else T.face.normalize().lerp(T.vel, faceK);
      T.face.addScaledVector(T.n, -T.face.dot(T.n));
      if (T.face.lengthSq() < 1e-10) T.face.copy(T.vel);
      else T.face.normalize();
      face[i3] = T.face.x; face[i3 + 1] = T.face.y; face[i3 + 2] = T.face.z;
    }
    grid.rebuild(pos, count);
  }

  function partMatrix(mesh, i, upOff, sideOff, angle, bobY, surfR) {
    T.v3.copy(T.n).multiplyScalar(surfR + upOff + bobY)
      .addScaledVector(T.x, sideOff);
    _qSwing.setFromAxisAngle(X_AXIS, angle);
    T.q2.copy(T.q1).multiply(_qSwing);
    mesh.setMatrixAt(i, T.m1.compose(T.v3, T.q2, PERSON_SCALE));
  }

  // Interpolated write of all instanced parts. alpha: 0..1 between sim steps.
  function render(alpha = 1) {
    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      const a = alpha;
      T.n.set(
        prevPos[i3] + (pos[i3] - prevPos[i3]) * a,
        prevPos[i3 + 1] + (pos[i3 + 1] - prevPos[i3 + 1]) * a,
        prevPos[i3 + 2] + (pos[i3 + 2] - prevPos[i3 + 2]) * a,
      ).normalize();
      T.face.set(face[i3], face[i3 + 1], face[i3 + 2]);
      T.face.addScaledVector(T.n, -T.face.dot(T.n));
      if (T.face.lengthSq() < 1e-10) T.face.set(1, 0, 0);
      else T.face.normalize();

      T.z.copy(T.face).multiplyScalar(-1);
      T.x.crossVectors(T.n, T.z).normalize();
      T.y.crossVectors(T.z, T.x);
      T.q1.setFromRotationMatrix(T.m1.makeBasis(T.x, T.y, T.z));

      const surfR = radiusForElev(prevElev[i] + (elev[i] - prevElev[i]) * a);
      const bobY = Math.abs(Math.sin(bob[i])) * 0.0006;
      const swing = Math.sin(bob[i]);

      T.v3.copy(T.n).multiplyScalar(surfR + 0.0078 + bobY);
      bodyMesh.setMatrixAt(i, T.m1.compose(T.v3, T.q1, PERSON_SCALE));
      T.v3.copy(T.n).multiplyScalar(surfR + 0.0165 + bobY);
      headMesh.setMatrixAt(i, T.m1.compose(T.v3, T.q1, PERSON_SCALE));

      // swinging limbs (legs opposite, arms counter-swing like a walk cycle)
      partMatrix(legMesh, i, 0.0094, -0.0023, swing * 0.55, bobY * 0.6, surfR);
      partMatrix(legMesh, i, 0.0094, 0.0023, -swing * 0.55, bobY * 0.6, surfR);
      partMatrix(armMesh, i, 0.0131, -0.0048, -swing * 0.45, bobY * 0.6, surfR);

      // right arm + tool (tool continues the arm line when equipped)
      T.shoulderR.copy(T.n).multiplyScalar(surfR + 0.0131 + bobY * 0.6)
        .addScaledVector(T.x, 0.0048);
      _qSwing.setFromAxisAngle(X_AXIS, toolsEquipped ? swing * 0.18 : swing * 0.45);
      T.qArmR.copy(T.q1).multiply(_qSwing);
      armMesh.setMatrixAt(i, T.m1.compose(T.shoulderR, T.qArmR, PERSON_SCALE));
      if (toolsEquipped) {
        T.swingDir.set(0, -1, 0).applyQuaternion(T.qArmR);
        T.v3.copy(T.shoulderR).addScaledVector(T.swingDir, 0.0094);
        toolMesh.setMatrixAt(i, T.m1.compose(T.v3, T.qArmR, PERSON_SCALE));
      } else {
        T.v3.copy(T.n).multiplyScalar(surfR);
        toolMesh.setMatrixAt(i, T.m1.compose(T.v3, T.q1, ZERO_SCALE));
      }
    }
    for (const m of allMeshes) {
      m.count = count;
      m.instanceMatrix.needsUpdate = true;
    }
  }

  function equipStoneTools() { toolsEquipped = true; toolMesh.material = stoneToolMat; }
  function equipMetalTools() { toolsEquipped = true; toolMesh.material = metalToolMat; }

  // People are spawned per tribe by sim/tribes.js after the world is built.

  return {
    get count() { return count; },
    capacity: CAP,
    spawn,
    removeAt,
    removeFrom,
    countOf,
    getPosition,
    countNear,
    step,
    render,
    equipStoneTools,
    equipMetalTools,
  };
}
