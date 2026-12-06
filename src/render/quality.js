// Adaptive quality: measures average frame time over 1.5s windows and steps
// down/up through pixel-ratio reductions, then shadow casting. Restores
// automatically when headroom returns. Fed the RAW frame dt from main.
export function createQualityManager({ renderer, sun, onPixelRatioChange }) {
  const maxPixelRatio = Math.min(window.devicePixelRatio, 2);
  let pixelRatio = maxPixelRatio;
  let level = 0; // 0 full, 1 reduced DPR, 2 DPR 1.0, 3 shadows off
  let accMs = 0;
  let frames = 0;

  function applyLevel() {
    sun.castShadow = level < 3;
    const target = level === 0 ? maxPixelRatio
      : level === 1 ? Math.max(1, maxPixelRatio * 0.75)
      : 1;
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
    if (accMs < 1500 || frames === 0) return;
    const avg = accMs / frames;
    accMs = 0;
    frames = 0;
    if (avg > 26 && level < 3) {
      level++;
      applyLevel();
    } else if (avg < 11 && level > 0) {
      level--;
      applyLevel();
    }
  }

  return {
    update,
    get level() { return level; },
    get pixelRatio() { return pixelRatio; },
  };
}
