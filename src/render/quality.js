// Adaptive quality: measures average frame time over 1.5s windows and steps
// down through render-scale reductions, then shadow casting. Restores
// automatically when headroom returns. Fed the RAW frame dt from main.
// Render scale drops below 1, because many machines run at a device pixel
// ratio of 1 and a DPR floor of 1 would leave the step with nothing to cut.
const SCALES = [1, 0.85, 0.72, 0.72];
const DOWN_MS = 26; // slower than this: drop a level
const UP_MS = 18;   // faster than this with a level lost: take one back

export function createQualityManager({ renderer, sun, onPixelRatioChange }) {
  const maxPixelRatio = Math.min(window.devicePixelRatio, 1.75);
  let pixelRatio = maxPixelRatio;
  let level = 0; // 0 full, 1 render scale 0.85, 2 render scale 0.72, 3 shadows off
  let shadowsAllowed = true;
  let accMs = 0;
  let frames = 0;

  function applyLevel() {
    sun.castShadow = shadowsAllowed && level < 3;
    const target = maxPixelRatio * SCALES[level];
    if (target !== pixelRatio) {
      pixelRatio = target;
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(window.innerWidth, window.innerHeight);
      if (onPixelRatioChange) onPixelRatioChange(pixelRatio);
    }
  }

  function update(rawDtMs) {
    accMs += rawDtMs;
    frames++;
    if (accMs < 1500) return;
    const avg = accMs / frames;
    accMs = 0;
    frames = 0;
    if (avg > DOWN_MS && level < 3) {
      level++;
      applyLevel();
    } else if (avg < UP_MS && level > 0) {
      level--;
      applyLevel();
    }
  }

  return {
    update,
    // Orbit views do not need a shadow map: nothing on the ground is visible
    // and the map still costs a full depth pass of the world.
    get shadowsAllowed() { return shadowsAllowed; },
    set shadowsAllowed(v) {
      if (v === shadowsAllowed) return;
      shadowsAllowed = v;
      applyLevel();
    },
    get level() { return level; },
    get pixelRatio() { return pixelRatio; },
  };
}
