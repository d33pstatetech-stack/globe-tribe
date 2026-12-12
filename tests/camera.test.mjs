// The landing flight must carry the camera from orbit to a far-side spot:
// a smooth arc at a steady turn, a shrinking distance, and no jump through
// the planet or past the ground. This guards the click-to-land path that the
// browser checks cover by hand.
import * as THREE from 'three';
import { plainPage } from './helpers/page.mjs';
plainPage();

const { createCameraDirector } = await import('../src/render/engine.js');

const out = { errors: [] };
const ok = (c, m) => { if (!c) out.errors.push(m); };
const angle = (a, b) => Math.acos(Math.min(1, Math.max(-1, a.dot(b) / (a.length() * b.length()))));

// Start high over one side, land on the other side.
const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 200);
const controls = { enabled: true };
const director = createCameraDirector(camera, controls);
const from = new THREE.Vector3(0.34, 0.2, 1).normalize();
const to = new THREE.Vector3(-0.4, -0.12, -0.9).normalize();
const ORBIT = 12;
const GROUND = 1.34;
camera.position.copy(from).multiplyScalar(ORBIT);
camera.lookAt(0, 0, 0);

director.flyTo(to, GROUND);
out.started = { flying: director.flying, controls: controls.enabled };
ok(director.flying, 'the flight starts');
ok(controls.enabled === false, 'the player controls pause during the flight');

const samples = [];
for (let i = 0; i < 90 && director.flying; i++) {
  director.update(1 / 60);
  samples.push({
    dist: camera.position.length(),
    dir: camera.position.clone().normalize(),
    dot: camera.position.clone().normalize().dot(to),
  });
}

const last = samples[samples.length - 1];
const ordered = samples.every((s, i) => i === 0 || s.dist <= samples[i - 1].dist + 1e-9);
const smallSteps = samples.every((s, i) => i === 0 || angle(s.dir, samples[i - 1].dir) < 0.12);
const aboveGround = samples.every((s) => s.dist >= GROUND - 1e-9);

out.flight = {
  frames: samples.length,
  endDist: +last.dist.toFixed(4),
  endAngleOff: +(angle(last.dir, to) * 180 / Math.PI).toFixed(3),
  firstStepDeg: +(angle(samples[1].dir, samples[0].dir) * 180 / Math.PI).toFixed(2),
};
ok(samples.length > 60 && samples.length < 80, 'the flight lasts about 1.15 s: ' + samples.length + ' frames');
ok(!director.flying, 'the flight ends on its own');
ok(controls.enabled, 'the player controls come back');
ok(Math.abs(last.dist - GROUND) < 1e-6, 'the flight ends at ground level: ' + last.dist);
ok(last.dot > 0.99999, 'the flight ends over the far-side target: ' + last.dot);
ok(ordered, 'the distance falls every frame, with no bounce');
ok(smallSteps, 'the direction turns smoothly, with no snap');
ok(aboveGround, 'the camera never dips below the landing height');

// A player grabbing the globe mid-flight takes over at once.
camera.position.copy(from).multiplyScalar(ORBIT);
director.flyTo(to, GROUND);
director.update(0.2);
director.cancel();
const held = camera.position.clone();
director.update(0.5);
out.cancel = {
  flying: director.flying,
  controls: controls.enabled,
  moved: +camera.position.distanceTo(held).toFixed(6),
};
ok(!director.flying && controls.enabled, 'cancel hands control back');
ok(out.cancel.moved === 0, 'a cancelled flight stops moving the camera');

out.ok = out.errors.length === 0;
console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
