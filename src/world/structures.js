import * as THREE from 'three';
import { rand } from '../core/rng.js';
import { T, UP } from '../core/shared.js';
import { WORLD_R, LAND_THRESHOLD, radiusForElev } from './terrain.js';
// Filled disc with a soft edge, drawn here so the village markers need no
// helper from another module. Normal blending keeps the tribe colour readable
// over bright land and cloud.
function makeDotTexture(size = 128) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.55, 'rgba(255,255,255,1)');
  g.addColorStop(0.78, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Huts, boats, and the search marker share geometries/materials (created
// once). Boat bobbing and arrow pulsing are visual-only, updated per frame.
export function createStructures(scene, terrain) {
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x8a5a2b, roughness: 0.85 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x4a2f16, roughness: 0.9 });
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x8b8b8b, roughness: 0.95 });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x8a9099, roughness: 0.6, metalness: 0.5 });
  const sailMat = new THREE.MeshStandardMaterial({ color: 0xe8dcc0, roughness: 0.9, side: THREE.DoubleSide });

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

  function placeHut(kind, around) {
    const e = terrain.pointNearRange(around, 0.012, 0.11, LAND_THRESHOLD + 0.05, T.place);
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
    g.position.copy(T.place).multiplyScalar(radiusForElev(e) + 0.001);
    g.scale.setScalar(1.5); // huts were shorter than a person at authored size
    T.q1.setFromUnitVectors(UP, T.place);
    T.q2.setFromAxisAngle(UP, rand() * Math.PI * 2);
    g.quaternion.copy(T.q1).multiply(T.q2);
    structures.add(g);
    return true;
  }

  function placeBoat(around) {
    for (let t = 0; t < 200; t++) {
      const ang = 0.12 + Math.sqrt(rand()) * 0.38;
      terrain.nearPoint(around, ang, T.place);
      const e = terrain.sampleElevation(T.place.x, T.place.y, T.place.z);
      if (e > LAND_THRESHOLD - 0.03 || e < -0.18) continue;
      const g = new THREE.Group();
      g.add(shadowed(new THREE.Mesh(hullGeo, woodMat)));
      g.add(shadowed(new THREE.Mesh(deckGeo, roofMat)));
      g.add(shadowed(new THREE.Mesh(mastGeo, roofMat)));
      g.add(shadowed(new THREE.Mesh(sailGeo, sailMat), false));
      g.position.copy(T.place).multiplyScalar(WORLD_R + 0.008);
      T.q1.setFromUnitVectors(UP, T.place);
      T.q2.setFromAxisAngle(UP, rand() * Math.PI * 2);
      g.quaternion.copy(T.q1).multiply(T.q2);
      g.userData.dir = T.place.clone();
      g.userData.base = Math.PI * 2 * rand();
      g.userData.yaw = rand() * Math.PI * 2;
      boats.add(g);
      return true;
    }
    return false;
  }

  // ---- search marker ----
  const arrowMat = new THREE.MeshStandardMaterial({ color: 0xffdd77, emissive: 0x886600, emissiveIntensity: 0.8 });
  const searchArrow = new THREE.Group();
  {
    const shaftGeo = new THREE.CylinderGeometry(0.0022, 0.0022, 0.1, 6);
    shaftGeo.translate(0, 0.05, 0);
    const tipGeo = new THREE.ConeGeometry(0.008, 0.024, 8);
    tipGeo.translate(0, 0.112, 0);
    searchArrow.add(new THREE.Mesh(shaftGeo, arrowMat), new THREE.Mesh(tipGeo, arrowMat));
  }
  searchArrow.visible = false;
  scene.add(searchArrow);
  const marker = { spot: new THREE.Vector3(), radius: 1, active: false };

  // ---- village beacons: one coloured dot per tribe, drawn above the clouds so
  // each tribe shows on its own land mass from orbit. Hidden at ground level.
  const villages = [];
  // Markers sit on the ground so they line up with the village, and skip the
  // depth test so no hill or cloud hides them. Far-side markers are faded out
  // by hand instead (see updateVisuals), so they never show through the globe.
  const BEACON_R = WORLD_R + 0.02;
  const dotTex = makeDotTexture();
  const _camDir = new THREE.Vector3();
  function addVillageBeacon(dir, color) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: dotTex, color, transparent: true, opacity: 0, depthWrite: false, depthTest: false,
    }));
    sprite.visible = false;
    sprite.renderOrder = 6;
    sprite.position.copy(dir).setLength(BEACON_R);
    scene.add(sprite);
    villages.push({ sprite, dir: dir.clone() });
    return villages.length - 1;
  }
  // The first beacon belongs to the player, and marks the player's village.
  // The search marker sits on that same village, so one call moves both and a
  // restored spot can never leave the beacon behind.
  function setSearchMarker(dir) {
    const mine = villages[0];
    if (mine) {
      mine.dir.copy(dir).normalize();
      mine.sprite.position.copy(mine.dir).setLength(BEACON_R);
    }
    marker.spot.copy(dir).normalize();
    const e = terrain.sampleElevation(marker.spot.x, marker.spot.y, marker.spot.z);
    marker.radius = radiusForElev(e);
    marker.active = true;
    searchArrow.visible = true;
    searchArrow.position.copy(marker.spot).multiplyScalar(marker.radius);
    searchArrow.quaternion.setFromUnitVectors(UP, marker.spot);
  }

  function updateVisuals(time, spaceT, camDist, camPos) {
    // Beacons appear once the camera is well above the ground, and pulse a
    // little so they read as villages rather than dirt. Size follows the
    // camera distance, so a beacon keeps roughly the same size on screen as
    // the player pulls back to orbit and the planet shrinks.
    const beaconK = Math.max(0, Math.min(1, (spaceT - 0.1) / 0.6));
    _camDir.copy(camPos).normalize();
    for (const v of villages) {
      // Near-side markers are full strength; markers on the far side stay dim
      // but visible, so the whole tribe map reads in one look from orbit.
      const facing = v.dir.dot(_camDir);
      const near = Math.max(0, Math.min(1, (facing + 0.2) / 0.7));
      const pulse = 0.85 + 0.15 * Math.sin(time * 2.2);
      v.sprite.visible = beaconK > 0.01;
      v.sprite.material.opacity = beaconK * (0.38 + 0.62 * near) * pulse;
      v.sprite.scale.setScalar((0.004 + 0.017 * beaconK) * camDist);
    }
    if (marker.active) {
      searchArrow.scale.setScalar(1 + Math.sin(time * 3) * 0.12);
      searchArrow.position.copy(marker.spot)
        .multiplyScalar(marker.radius + 0.003 * (1 + Math.sin(time * 2)));
      arrowMat.emissiveIntensity = 0.65 + 0.3 * Math.sin(time * 3);
    }
    for (const b of boats.children) {
      const u = b.userData;
      const bob = Math.sin(time * 1.5 + u.base) * 0.0015;
      b.position.copy(u.dir).multiplyScalar(WORLD_R + 0.008 + bob);
      T.q1.setFromUnitVectors(UP, u.dir);
      T.q2.setFromAxisAngle(UP, u.yaw + Math.sin(time * 0.4 + u.base) * 0.25);
      T.q1.multiply(T.q2);
      T.q2.setFromAxisAngle(T.v1.set(1, 0, 0), Math.sin(time * 1.1 + u.base) * 0.07);
      T.q1.multiply(T.q2);
      b.quaternion.copy(T.q1);
    }
  }

  return { placeHut, placeBoat, setSearchMarker, addVillageBeacon, updateVisuals };
}
