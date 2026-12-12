import * as THREE from 'three';
import { rand, randomDirectionInto, makeLocalRng } from '../core/rng.js';
import { FLASH_TIME } from '../sim/weather.js';
import { UP, X_AXIS } from '../core/shared.js';

export function makeGlowTexture(size = 128) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.12)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// strength scales the per-puff alpha, so the orbital veil can be denser than
// the ground cloud layer without changing that one.
function makeCloudTexture(seed = 987654, strength = 1) {
  const W = 1024, H = 512;
  const rng = makeLocalRng(seed);
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  // Drawn at x, x-W, x+W so the texture wraps seamlessly around the sphere.
  for (let i = 0; i < 260; i++) {
    const x = rng() * W;
    const y = H * 0.5 + (rng() - 0.5) * H * 0.92;
    const r = 18 + rng() * rng() * 90;
    const a = Math.min(1, (0.05 + rng() * 0.13) * strength);
    for (const ox of [-W, 0, W]) {
      const g = ctx.createRadialGradient(x + ox, y, 0, x + ox, y, r);
      g.addColorStop(0, `rgba(255,255,255,${a})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x + ox, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

const _sunDir = new THREE.Vector3();

export function createSky(scene, maxRadius, focusDir) {
  // Fixed base sun direction, angled off the focus island so the first view
  // is lit with visible relief/shadows. It slowly orbits (see update()).
  const sunBaseDir = focusDir.clone().multiplyScalar(1.4)
    .add(new THREE.Vector3(0.55, 0.75, 1.1)).normalize();

  // The ground bounce is warm and not too dark: the shadow side of a tree
  // must still read as green, not as a black shape.
  const hemi = new THREE.HemisphereLight(0xcfe4ff, 0x6b5a44, 0.55);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xffffff, 2.0);
  sun.position.copy(sunBaseDir).multiplyScalar(6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 3;
  sun.shadow.camera.far = 9;
  sun.shadow.camera.left = -1.45;
  sun.shadow.camera.right = 1.45;
  sun.shadow.camera.top = 1.45;
  sun.shadow.camera.bottom = -1.45;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.002;
  scene.add(sun);
  scene.add(sun.target);

  const fill = new THREE.DirectionalLight(0x9cc0ff, 0.45);
  fill.position.copy(sunBaseDir).multiplyScalar(-5);
  scene.add(fill);

  // Kept well beyond the orbital camera distance (24): a nearer sprite would
  // sit between the camera and the planet and smear across the whole screen.
  const SUN_SPRITE_DIST = 90;
  // Sized per frame so the glow keeps the same apparent size on screen as the
  // camera pulls back; the old near sprite grew to half the screen up there.
  const SUN_SPRITE_SIZE = 27;
  const sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: makeGlowTexture(), color: 0xffeeaa, transparent: true,
    opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  sunSprite.position.copy(sunBaseDir).multiplyScalar(SUN_SPRITE_DIST);
  sunSprite.scale.set(SUN_SPRITE_SIZE, SUN_SPRITE_SIZE, 1);
  scene.add(sunSprite);

  // ---- Stars: shader points with per-star size/colour/twinkle ----
  const STAR_COUNT = 1800;
  const starMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
    },
    vertexShader: /* glsl */`
      attribute float aSize;
      attribute float aPhase;
      attribute vec3 aColor;
      uniform float uTime;
      uniform float uPixelRatio;
      varying vec3 vColor;
      varying float vTw;
      void main() {
        vColor = aColor;
        vTw = 0.72 + 0.28 * sin(uTime * (0.6 + aPhase) + aPhase * 17.0);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * uPixelRatio;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vColor;
      varying float vTw;
      void main() {
        vec2 uv = gl_PointCoord - 0.5;
        float d = length(uv);
        float core = smoothstep(0.5, 0.0, d);
        gl_FragColor = vec4(vColor, 1.0) * core * vTw;
      }`,
  });
  let starPoints;
  {
    const positions = new Float32Array(STAR_COUNT * 3);
    const colors = new Float32Array(STAR_COUNT * 3);
    const sizes = new Float32Array(STAR_COUNT);
    const phases = new Float32Array(STAR_COUNT);
    const dir = new THREE.Vector3();
    const col = new THREE.Color();
    for (let i = 0; i < STAR_COUNT; i++) {
      randomDirectionInto(dir).multiplyScalar(25 + rand() * 35);
      positions[i * 3] = dir.x; positions[i * 3 + 1] = dir.y; positions[i * 3 + 2] = dir.z;
      const pick = rand();
      if (pick < 0.7) col.setHSL(0.6, rand() * 0.25, 0.75 + rand() * 0.25);
      else if (pick < 0.9) col.setHSL(0.11, 0.45, 0.72 + rand() * 0.2);
      else col.setHSL(0.0, 0.0, 0.8 + rand() * 0.2);
      colors[i * 3] = col.r; colors[i * 3 + 1] = col.g; colors[i * 3 + 2] = col.b;
      sizes[i] = rand() > 0.97 ? 4.0 : 1.3 + rand() * 2.0;
      phases[i] = rand();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('aColor', new THREE.Float32BufferAttribute(colors, 3));
    g.setAttribute('aSize', new THREE.Float32BufferAttribute(sizes, 1));
    g.setAttribute('aPhase', new THREE.Float32BufferAttribute(phases, 1));
    starPoints = new THREE.Points(g, starMat);
    starPoints.frustumCulled = false;
    scene.add(starPoints);
  }

  // ---- Clouds ----
  const cloudMat = new THREE.MeshStandardMaterial({
    map: makeCloudTexture(), transparent: true, opacity: 0.5,
    depthWrite: false, roughness: 1, metalness: 0,
  });
  const clouds = new THREE.Mesh(new THREE.SphereGeometry(maxRadius + 0.05, 64, 40), cloudMat);
  clouds.renderOrder = 2;
  clouds.frustumCulled = false;
  scene.add(clouds);

  // ---- High cloud veil: a second, slower sheet that fades in from orbit ----
  // Unlit on purpose: from orbit the scene light is dim in storms, and the veil
  // has to read as pale haze over the planet, not as a dark shell.
  const cloudHighMat = new THREE.MeshBasicMaterial({
    map: makeCloudTexture(246813, 2.4),
    transparent: true, opacity: 0,
    depthWrite: false,
  });
  const cloudsHigh = new THREE.Mesh(new THREE.SphereGeometry(maxRadius * 1.045, 64, 40), cloudHighMat);
  cloudsHigh.renderOrder = 3;
  cloudsHigh.frustumCulled = false;
  scene.add(cloudsHigh);

  // ---- Atmosphere fresnel rim ----
  const atmosphereMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    uniforms: {
      uColor: { value: new THREE.Color(0x4d9fff) },
      uIntensity: { value: 0.5 },
    },
    vertexShader: /* glsl */`
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor;
      uniform float uIntensity;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewDir))), 4.5);
        gl_FragColor = vec4(uColor, 1.0) * rim * uIntensity;
      }`,
  });
  const atmosphere = new THREE.Mesh(new THREE.SphereGeometry(maxRadius * 1.09, 64, 40), atmosphereMat);
  atmosphere.renderOrder = 3;
  atmosphere.frustumCulled = false;
  scene.add(atmosphere);

  // ---- Scattering halo: only visible once pulled back toward orbit ----
  // The old shell shaded a bright rim at its own silhouette, which drew a hard
  // blue ring around the planet. This one fades out with the distance from the
  // planet's centre to the line of sight, so the glow has no edge and reads as
  // air rather than a sprite. It is drawn on the far side of the shell, where
  // the planet does not cover it, so the disc keeps its own colours.
  const haloMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
    uniforms: {
      uColor: { value: new THREE.Color(0x9fc4ff) },
      uOpacity: { value: 0 },
      uPlanetR: { value: maxRadius },
      uShellR: { value: maxRadius * 1.24 },
    },
    vertexShader: /* glsl */`
      varying vec3 vWorld;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorld = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uPlanetR;
      uniform float uShellR;
      varying vec3 vWorld;
      void main() {
        // How far the view ray passes from the planet's centre: the planet
        // radius at the rim, the shell radius where the glow ends.
        vec3 ray = normalize(vWorld - cameraPosition);
        float t = max(0.0, dot(-cameraPosition, ray));
        float b = length(cameraPosition + ray * t);
        float outside = 1.0 - smoothstep(uPlanetR, uShellR, b);
        // Squared falloff keeps the brightest air at the limb and lets the
        // outside fade to nothing.
        float glow = outside * outside;
        // A narrow brighter band just above the ground, where the air is
        // thickest. Kept thin and faint: a wide band reads as a drawn hoop.
        float band = smoothstep(uPlanetR * 0.985, uPlanetR * 1.01, b)
          * (1.0 - smoothstep(uPlanetR * 1.05, uPlanetR * 1.14, b));
        gl_FragColor = vec4(uColor, 1.0) * (glow * uOpacity + band * uOpacity * 0.4);
      }`,
  });
  const halo = new THREE.Mesh(new THREE.SphereGeometry(maxRadius * 1.24, 64, 40), haloMat);
  halo.renderOrder = 4;
  halo.frustumCulled = false;
  scene.add(halo);
  const _hazeCol = new THREE.Color();
  const HAZE_BLUE = new THREE.Color(0x8fbcff);
  const WHITE = new THREE.Color(0xffffff);
  const smooth01 = (x) => {
    const t = x < 0 ? 0 : x > 1 ? 1 : x;
    return t * t * (3 - 2 * t);
  };

  // Flash envelope: full on the first frame that draws a new flash, then fading
  // over FLASH_TIME of real frame time. A slow frame runs several sim steps
  // before it draws, and decaying the flash in those steps painted it already
  // half gone, so storm lightning looked weaker on slow machines.
  let flashSeq = 0;
  let flashAmt = 0;

  // Visual application of weather state. Runs at render rate with render dt;
  // the weather state itself advances in fixed sim steps (see sim/weather.js).
  function update(dt, time, w, mats, spaceT = 0) {
    // Slow sun orbit: shadows sweep gently without ever going full night.
    _sunDir.copy(sunBaseDir)
      .applyAxisAngle(UP, Math.sin(time * 0.026) * 0.4)
      .applyAxisAngle(X_AXIS, Math.sin(time * 0.017 + 1.3) * 0.1);
    sun.position.copy(_sunDir).multiplyScalar(6);
    sunSprite.position.copy(_sunDir).multiplyScalar(SUN_SPRITE_DIST);
    const sunSize = SUN_SPRITE_SIZE - 4 * spaceT;
    sunSprite.scale.set(sunSize, sunSize, 1);
    fill.position.copy(_sunDir).multiplyScalar(-5);

    const season = w.currentSeason;
    if (w.flashSeq !== flashSeq) {
      flashSeq = w.flashSeq;
      flashAmt = 1;
    } else if (flashAmt > 0) {
      flashAmt = Math.max(0, flashAmt - dt / FLASH_TIME);
    }
    sun.intensity = w.sunInt + flashAmt * 2.2;
    sun.color.setHex(season.sun);
    hemi.intensity = w.ambInt + flashAmt * 0.8 + spaceT * 0.4;
    hemi.color.setHex(w.state === 'storm' ? 0x9fb2cc : 0xcfe4ff);
    hemi.groundColor.setHex(w.state === 'storm' ? 0x5f5748 : 0x6b5a44);
    fill.intensity = 0.45 + spaceT * 0.22;
    sunSprite.visible = w.state !== 'storm';
    sunSprite.material.color.setHex(season.sun);
    scene.background.copy(w.bg);

    mats.globeMat.color.lerp(season.tint, 1 - Math.exp(-dt * 0.4));
    mats.foliageMat.color.lerp(season.foliage, 1 - Math.exp(-dt * 0.5));
    // The cloud shell sits just above the ground, so from close up it would
    // veil the whole island in grey. Keep it faint down there and bring it in
    // fully as the camera pulls back.
    const nearGround = 0.35 + 0.65 * Math.min(1, spaceT * 2.5);
    cloudMat.opacity = Math.min(1, (w.cloudOp + flashAmt * 0.18) * nearGround);
    cloudMat.color.copy(w.cloudCol).lerp(WHITE, flashAmt * 0.5);

    // Orbital atmosphere: hazy cloud veil plus limb scattering, scaled by how
    // far the camera has pulled back. Ground level is left untouched. A strike
    // lights the whole veil for a moment, which is what reads as lightning
    // from orbit when the bolt itself is smaller than a pixel.
    // Alpha is clamped at 1: a value above 1 is not a colour, and three would
    // blend it as an over-bright source. The flash light comes from the
    // whitened veil colour, the additive haze over the disc and the cloud-top
    // strike glow, so clamping costs brightness but keeps blending honest.
    // The veil stays below full white, so the land and the sea still read
    // through the cloud cover instead of the planet turning into a pale ball.
    cloudHighMat.opacity = Math.min(0.65, spaceT * (0.3 + w.cloudOp * 0.4 + flashAmt * 0.45));
    cloudHighMat.color.copy(w.cloudCol).lerp(WHITE, flashAmt * 0.85);
    cloudsHigh.visible = cloudHighMat.opacity > 0.005;
    _hazeCol.copy(w.cloudCol).lerp(HAZE_BLUE, 0.6);
    haloMat.uniforms.uColor.value.copy(_hazeCol).lerp(WHITE, flashAmt * 0.7);
    haloMat.uniforms.uOpacity.value = Math.min(0.75, spaceT * (0.22 + w.cloudOp * 0.22 + flashAmt * 0.35));
    halo.visible = haloMat.uniforms.uOpacity.value > 0.002;

    clouds.rotation.y += dt * (0.004 + w.wind * 0.008);
    cloudsHigh.rotation.y -= dt * (0.006 + w.wind * 0.004);
    starPoints.rotation.y += dt * 0.0015;
    starMat.uniforms.uTime.value = time;
    // The near-view rim is a ring in its own right; let it go by the halfway
    // pull-back, where the soft halo is bright enough to carry the atmosphere.
    const rimFade = 1 - smooth01((spaceT - 0.08) / 0.34);
    atmosphereMat.uniforms.uIntensity.value = (0.12 + w.sunInt * 0.13) * rimFade;
    atmosphere.visible = rimFade > 0.01;
  }

  return { sun, starMat, update };
}
