import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { UP } from '../core/shared.js';

export function createEngine(focusDir) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, stencil: false, powerPreference: 'high-performance' });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  // A little brighter than the physical default: at ground level the island
  // used to read as dusk rather than daylight.
  renderer.toneMappingExposure = 1.32;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  document.body.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a1024);

  const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.01, 200);
  camera.position.copy(focusDir.clone().multiplyScalar(3.4));

  return { renderer, scene, camera };
}

export function createControls(camera, domElement, minDistance, maxDistance) {
  const controls = new OrbitControls(camera, domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = false; // panning loses the globe; keep the world centred
  controls.rotateSpeed = 0.55;
  controls.minDistance = minDistance;
  controls.maxDistance = maxDistance;
  return controls;
}

// Smooth camera flight to a point above `targetDir`, used when the player
// clicks a spot on the planet from orbit. Keeps the globe centred because the
// path is a slerp of the camera direction plus a distance lerp.
export function createCameraDirector(camera, controls) {
  const fromDir = new THREE.Vector3();
  const toDir = new THREE.Vector3();
  const qFrom = new THREE.Quaternion();
  const qTo = new THREE.Quaternion();
  const qCur = new THREE.Quaternion();
  const dir = new THREE.Vector3();
  const DURATION = 1.15;
  let fromDist = 0;
  let toDist = 0;
  let t = 0;
  let flying = false;

  function flyTo(targetDir, distance) {
    fromDir.copy(camera.position).normalize();
    toDir.copy(targetDir).normalize();
    qFrom.setFromUnitVectors(UP, fromDir);
    qTo.setFromUnitVectors(UP, toDir);
    fromDist = camera.position.length();
    toDist = distance;
    t = 0;
    flying = true;
    controls.enabled = false; // main.js drives the slow turn
  }

  function cancel() {
    if (!flying) return;
    flying = false;
    controls.enabled = true;
  }

  function update(dt) {
    if (!flying) return;
    t = Math.min(1, t + dt / DURATION);
    const k = t * t * (3 - 2 * t);
    qCur.slerpQuaternions(qFrom, qTo, k);
    dir.set(0, 1, 0).applyQuaternion(qCur);
    camera.position.copy(dir).multiplyScalar(fromDist + (toDist - fromDist) * k);
    camera.lookAt(0, 0, 0);
    if (t >= 1) {
      flying = false;
      controls.enabled = true;
    }
  }

  return {
    flyTo,
    cancel,
    update,
    get flying() { return flying; },
  };
}

// Near plane follows the zoom: tight at ground level so close geometry is not
// clipped, pulled out at orbital scale to keep depth precision over 200 units.
export function updateCameraClip(camera, distance, surfaceRadius) {
  const near = Math.min(2.5, Math.max(0.004, (distance - surfaceRadius - 0.4) * 0.8));
  if (camera.near === near) return;
  camera.near = near;
  camera.updateProjectionMatrix();
}
