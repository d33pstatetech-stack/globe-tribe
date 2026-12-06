import * as THREE from 'three';

// Shared constants and scratch objects. Hot loops across every system reuse
// these instead of allocating Vector3/Quaternion/Matrix4 per entity per frame.
// Callers must not hold values across a call into another system that also
// uses the same scratch slot.
export const UP = new THREE.Vector3(0, 1, 0);
export const X_AXIS = new THREE.Vector3(1, 0, 0);
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export const T = {
  v1: new THREE.Vector3(),
  v2: new THREE.Vector3(),
  v3: new THREE.Vector3(),
  v4: new THREE.Vector3(),
  n: new THREE.Vector3(),      // surface normal / unit position
  vel: new THREE.Vector3(),
  face: new THREE.Vector3(),
  cand: new THREE.Vector3(),   // movement candidate
  x: new THREE.Vector3(),      // basis side
  y: new THREE.Vector3(),      // basis up
  z: new THREE.Vector3(),      // basis backward
  tan: new THREE.Vector3(),
  dir: new THREE.Vector3(),
  place: new THREE.Vector3(),
  swingDir: new THREE.Vector3(),
  shoulderR: new THREE.Vector3(),
  q1: new THREE.Quaternion(),
  q2: new THREE.Quaternion(),
  qArmR: new THREE.Quaternion(),
  m1: new THREE.Matrix4(),
  col: new THREE.Color(),
  scale: new THREE.Vector3(),
};
