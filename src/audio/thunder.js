import { makeLocalRng } from '../core/rng.js';
import { STRIKE_RADIUS } from '../world/lightning.js';

// Thunder is synthesized from noise: one filtered, enveloped burst per strike.
// It arrives after the flash because sound is slower than light, and both the
// delay and the level are normalized against the camera's altitude so a bolt
// and its thunder stay paired at every zoom — a sharp crack from the ground, a
// longer, quieter roll out at the orbital view. Nothing is created until the
// player turns sound on, so the AudioContext is always first unlocked inside
// that click and autoplay rules never bite.
const REACH = 0.9;         // distance (as a fraction of camera altitude) at which delay passes ~63% of its cap
const MAX_DELAY = 1.2;     // seconds; beyond this the thunder stops reading as cause and effect
const BUFFER_SECONDS = 5;  // longest rumble plus room to start somewhere random
// Peak of the loudest possible rumble: a bolt straight below the camera at
// ground level. A close strike's crack sits on top of it, so this stays well
// under 1.0 and the limiter below catches the rest.
const PEAK = 0.4;
const SILENT = 0.0001;     // exponential ramps cannot reach zero

export function createThunder() {
  // Isolated stream: audio variety must not consume the world-gen sequence.
  const rng = makeLocalRng(20260217);
  let ctx = null;
  let master = null;
  let noise = null;
  let enabled = false;
  let lastSeed = 0;

  function buildNoise() {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * BUFFER_SECONDS);
    noise = ctx.createBuffer(1, len, rate);
    const data = noise.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = (last + 0.02 * (rng() * 2 - 1)) / 1.02; // brown-ish rumble
      data[i] = last * 3.2;
    }
    // Taper both ends so any slice of the buffer starts and stops on silence.
    const fade = Math.floor(rate * 0.05);
    for (let i = 0; i < fade; i++) {
      const k = i / fade;
      data[i] *= k;
      data[len - 1 - i] *= k;
    }
  }

  function playStrike(strike, camPos, spaceT) {
    const dx = camPos.x - strike.dir.x * STRIKE_RADIUS;
    const dy = camPos.y - strike.dir.y * STRIKE_RADIUS;
    const dz = camPos.z - strike.dir.z * STRIKE_RADIUS;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const camDist = Math.sqrt(camPos.x * camPos.x + camPos.y * camPos.y + camPos.z * camPos.z);

    // 0 for a bolt straight below the camera, 1 for one on the far side of the
    // planet. Normalizing by the planet's diameter instead of a fixed world-unit
    // range is what keeps this working from the ground out to orbit.
    const nearest = camDist - STRIKE_RADIUS;
    const t = Math.min(1, Math.max(0, (dist - nearest) / (2 * STRIKE_RADIUS)));
    // Distant from orbit, but never silent: the mission's flashes have to stay
    // paired with sound in the space view.
    const spaceGain = 1 - 0.5 * spaceT;
    const peak = PEAK * (1 - t) * spaceGain;
    if (peak <= SILENT) return; // behind the planet, or exactly antipodal

    // A little jitter keeps simultaneous strikes from lining up sample-exactly.
    const t0 = ctx.currentTime + MAX_DELAY * (1 - Math.exp(-dist / (camDist * REACH))) + rng() * 0.1;
    const dur = (1.0 + rng() * 0.8) * (1 + spaceT); // longer roll when far away

    const src = ctx.createBufferSource();
    src.buffer = noise;
    const body = ctx.createBiquadFilter();
    body.type = 'lowpass';
    body.frequency.setValueAtTime(600 + 900 * (1 - t), t0);
    body.frequency.exponentialRampToValueAtTime(150, t0 + dur);
    body.Q.value = 0.6;
    const env = ctx.createGain();
    env.gain.setValueAtTime(SILENT, t0);
    env.gain.exponentialRampToValueAtTime(peak, t0 + 0.02 + t * 0.16);
    env.gain.exponentialRampToValueAtTime(SILENT, t0 + dur);
    src.connect(body).connect(env).connect(master);
    src.start(t0, rng() * Math.max(0, BUFFER_SECONDS - dur - 0.1));
    src.stop(t0 + dur + 0.05);
    src.onended = () => { src.disconnect(); body.disconnect(); env.disconnect(); };

    // Only a near, ground-level bolt cracks before its rumble.
    if (t > 0.4 || spaceT > 0.25) return;
    const crack = ctx.createBufferSource();
    crack.buffer = noise;
    const bright = ctx.createBiquadFilter();
    bright.type = 'highpass';
    bright.frequency.value = 1200;
    const crackEnv = ctx.createGain();
    crackEnv.gain.setValueAtTime(SILENT, t0);
    crackEnv.gain.exponentialRampToValueAtTime(peak * 0.5, t0 + 0.008);
    crackEnv.gain.exponentialRampToValueAtTime(SILENT, t0 + 0.16);
    crack.connect(bright).connect(crackEnv).connect(master);
    crack.start(t0, 0.4, 0.2);
    crack.onended = () => { crack.disconnect(); bright.disconnect(); crackEnv.disconnect(); };
  }

  function unlock() {
    if (ctx) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try { ctx = new AC(); } catch { return false; }
    master = ctx.createGain();
    master.gain.value = SILENT; // silent until the player enables sound
    // Brickwall-ish limiter: a storm can fire several strikes at once, and
    // their rumbles plus cracks would otherwise sum past 0 dBFS and clip.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -8;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.25;
    master.connect(limiter).connect(ctx.destination);
    buildNoise();
    return true;
  }

  function setEnabled(on) {
    enabled = on && unlock();
    if (!ctx) return;
    if (enabled && ctx.state === 'suspended') ctx.resume();
    // Ramping the master both unmutes and silences thunder that is still
    // waiting out its travel delay.
    master.gain.setTargetAtTime(enabled ? 1 : SILENT, ctx.currentTime, 0.05);
  }

  // Detects strikes by their per-strike seed, which the weather sim bumps for
  // every new bolt, and advances past them even while muted so turning sound on
  // never replays strikes the player already saw.
  function update(strikes, camPos, spaceT) {
    for (let i = 0; i < strikes.length; i++) {
      const strike = strikes[i];
      if (!strike.active || strike.seed <= lastSeed) continue;
      lastSeed = strike.seed;
      if (enabled) playStrike(strike, camPos, spaceT);
    }
  }

  return {
    update,
    // Only reached from a click, which is what lets the context start.
    toggle() { setEnabled(!enabled); return enabled; },
  };
}
