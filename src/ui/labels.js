import * as THREE from 'three';
import { WORLD_R } from '../world/terrain.js';

// Village names beside their orbit beacons. Each name is a plain DOM label,
// moved to its beacon's spot on screen every frame: text stays crisp at any
// zoom. A village on the far side keeps its name, faded, just outside the
// planet's round edge, so all villages read at once and no name is drawn over
// the planet. The same screen spots let a click tell a beacon tap from a tap
// on bare land.
const BEACON_R = WORLD_R + 0.02;
const HIT_PX = 20;          // a tap this close to a beacon counts as on it
const NAME_PAD = 8;         // a tap this far past the text still counts (a finger)
const SHOW_ABOVE = 0.18;    // spaceT needed before names appear with beacons
const GAP = 10;             // pixels between a beacon and its name
const EDGE = 6;             // keep names this far from the screen edge
const NEAR_DOT = 0.05;      // a village this far toward the camera is in front
const HALO_R = 1.24;        // the haze shell reaches this far past the ground

// Rows to try for a name beside its beacon, nearest first, in pixels. A name
// keeps its beacon's row when that row is clear, and climbs over a card when
// the card covers the row (the panel on a narrow window).
const ROWS = [0, 16, -16, 32, -32, 48, -48, 64, -64, 80, -80, 96, -96, 112, -112];
// Small steps round the planet edge to try for a far name, in radians.
const TURNS = [0, 0.21, -0.21, 0.42, -0.42, 0.63, -0.63, 0.84, -0.84, 1.05, -1.05];

// Where a name sits beside a beacon that is in front: to the right, or to the
// left when the right side would run off the screen. Kept in view either way.
export function labelLeft(dotX, textWidth, viewWidth) {
  let left = dotX + GAP;
  if (left + textWidth > viewWidth - EDGE) left = dotX - GAP - textWidth;
  return Math.max(EDGE, Math.round(left));
}

// Where a far-side name sits: outside the planet's edge, pushed out along the
// line from the planet's centre to that village's own spot on screen. The push
// grows with the text, so the whole name box stays clear of the planet.
// turn slides the name a little round that edge, so it can step past a card.
export function farLabelSpot(cx, cy, limbR, textWidth, textHeight, spotX, spotY, turn = 0) {
  let ux = spotX - cx;
  let uy = spotY - cy;
  const len = Math.hypot(ux, uy);
  if (len < 1) { ux = 0; uy = 1; } else { ux /= len; uy /= len; }
  const a = Math.atan2(uy, ux) + turn;
  ux = Math.cos(a);
  uy = Math.sin(a);
  const d = limbR + GAP + Math.abs(ux) * (textWidth / 2) + Math.abs(uy) * (textHeight / 2);
  return { x: cx + ux * d, y: cy + uy * d, left: cx + ux * d - textWidth / 2 };
}

export function createVillageLabels({ list, container }) {
  const root = container || document.getElementById('labels');
  const items = [];
  for (const t of list) {
    const el = document.createElement('div');
    el.className = 'v';
    el.textContent = t.state.name;
    el.style.color = `#${t.state.color.toString(16).padStart(6, '0')}`;
    if (root) root.appendChild(el);
    items.push({ el, tribe: t, on: false, far: false, x: 0, y: 0, w: 46, h: 14, box: null });
  }

  // The text never changes, but the font does: it is bigger on a phone. So the
  // size is measured again when the window size changes. Each label is shown
  // for the measure and then put back the way it was: a hidden div reports no
  // size, and update() only touches the class when a label's state changes.
  function measure() {
    if (!root) return;
    for (const it of items) it.el.classList.add('on');
    for (const it of items) {
      if (it.el.offsetWidth) it.w = it.el.offsetWidth;
      if (it.el.offsetHeight) it.h = it.el.offsetHeight;
    }
    for (const it of items) it.el.classList.toggle('on', it.on);
  }
  measure();
  window.addEventListener('resize', measure);

  const _p = new THREE.Vector3();
  const _cam = new THREE.Vector3();
  const _center = new THREE.Vector3();
  const _rim = new THREE.Vector3();

  // Fixed cards the names must not slide under: the panel, the title and the
  // hint bar. A hidden card has no box and costs nothing.
  const cards = ['panel', 'info', 'hint']
    .map((id) => document.getElementById(id))
    .filter(Boolean);
  const fixed = [];
  function readCards() {
    fixed.length = 0;
    for (const card of cards) {
      const c = card.getBoundingClientRect();
      if (c.width && c.height) fixed.push(c);
    }
  }
  function blocked(l, t, r, b) {
    for (const c of fixed) {
      if (l < c.right && r > c.left && t < c.bottom && b > c.top) return true;
    }
    return false;
  }
  function inside(l, t, w, h, width, height) {
    return l >= EDGE && l + w <= width - EDGE && t >= EDGE && t + h <= height - EDGE;
  }
  // Names keep off each other when they can. This is the softer test: a spot
  // that touches another name is still better than no name at all.
  function hitsName(l, t, r, b, self) {
    for (const other of items) {
      if (other === self || !other.on || !other.box) continue;
      const o = other.box;
      if (l < o.r + 2 && r > o.l - 2 && t < o.b + 2 && b > o.t - 2) return true;
    }
    return false;
  }

  function update(camera, spaceT, width, height) {
    camera.updateMatrixWorld();
    _cam.copy(camera.position).normalize();
    const show = spaceT > SHOW_ABOVE;

    // The planet's spot and round edge on screen, for the far-side names. The
    // edge is the haze shell, not the ground, so no name sits on the glow.
    // Nothing is measured or laid out while the names are at ground level.
    let cx = 0;
    let cy = 0;
    let rimR = 0;
    if (show) {
      readCards();
      _center.set(0, 0, 0).project(camera);
      cx = (_center.x * 0.5 + 0.5) * width;
      cy = (-_center.y * 0.5 + 0.5) * height;
      _rim.setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(WORLD_R * HALO_R).project(camera);
      rimR = Math.hypot((_rim.x * 0.5 + 0.5) * width - cx, (-_rim.y * 0.5 + 0.5) * height - cy);
    }

    for (const it of items) {
      // Read the spot live: the player's village moves on a click.
      const spot = it.tribe.state.searchSpot;
      let on = false;
      let far = false;
      if (show && spot) {
        _p.copy(spot).multiplyScalar(BEACON_R).project(camera);
        const x = (_p.x * 0.5 + 0.5) * width;
        const y = (-_p.y * 0.5 + 0.5) * height;
        if (_p.z < 1 && x > -60 && x < width + 60 && y > -20 && y < height + 20) {
          it.x = x;
          it.y = y;
          far = spot.dot(_cam) <= NEAR_DOT;
          // No round edge on screen means no safe spot for a far name.
          on = !far || rimR > 20;
        }
      }
      if (on) {
        const { w, h } = it;
        let pos = null;
        let first = null;
        if (far) {
          const base = farLabelSpot(cx, cy, rimR, w, h, it.x, it.y);
          first = { left: base.left, top: base.y };
          for (const turn of TURNS) {
            const c = farLabelSpot(cx, cy, rimR, w, h, it.x, it.y, turn);
            const l = c.left;
            const t = c.y - h / 2;
            if (!inside(l, t, w, h, width, height) || blocked(l, t, l + w, t + h)) continue;
            if (!first) first = { left: l, top: c.y };
            if (!hitsName(l, t, l + w, t + h, it)) { pos = { left: l, top: c.y }; break; }
          }
        } else {
          // Beside the beacon: right, then left, on the nearest rows first. If
          // no row is clear, try again just outside a card beside the beacon:
          // that is what a tall side panel needs.
          const escapes = [];
          for (const c of fixed) escapes.push(c.left - GAP - w, c.right + GAP);
          for (let pass = 0; pass < 2 && !pos; pass++) {
            const xs = pass ? escapes : [it.x + GAP, it.x - GAP - w];
            for (const dy of ROWS) {
              const t = it.y + dy;
              for (const l of xs) {
                if (!inside(l, t - h / 2, w, h, width, height) || blocked(l, t - h / 2, l + w, t + h / 2)) continue;
                if (!first) first = { left: l, top: t };
                if (!hitsName(l, t - h / 2, l + w, t + h / 2, it)) { pos = { left: l, top: t }; break; }
              }
              if (pos) break;
            }
          }
        }
        // Every spot was taken: keep the nearest one, clamped to the screen,
        // so a name still shows. Only a card over that spot hides it.
        if (!pos) {
          const l = Math.min(Math.max(first ? first.left : labelLeft(it.x, w, width), EDGE), Math.max(EDGE, width - w - EDGE));
          const t = Math.min(Math.max(first ? first.top : it.y, h / 2 + EDGE), Math.max(h / 2 + EDGE, height - h / 2 - EDGE));
          if (!blocked(l, t - h / 2, l + w, t + h / 2)) pos = { left: l, top: t };
        }
        if (pos) {
          const left = Math.round(pos.left);
          const top = Math.round(pos.top);
          it.el.style.transform = `translate(${left}px, ${top}px) translateY(-50%)`;
          // The whole name is a target, not only the dot. The box follows the
          // CSS transform, so no layout read is needed for each name.
          it.box = { l: left, t: top - h / 2, r: left + w, b: top + h / 2 };
        } else {
          on = false;
        }
      }
      if (on !== it.on) {
        it.on = on;
        it.el.classList.toggle('on', on);
      }
      if (far !== it.far) {
        it.far = far;
        it.el.classList.toggle('far', far);
      }
      if (!on) it.box = null;
    }
  }

  // The tribe whose beacon or name is under a canvas point, or null. A name box
  // wins over a dot; a far name has no dot on screen to aim at.
  function hitTest(x, y) {
    let best = null;
    let bestD = Infinity;
    for (const it of items) {
      if (!it.on) continue;
      const b = it.box;
      const onName = b && x >= b.l - NAME_PAD && x <= b.r + NAME_PAD && y >= b.t - NAME_PAD && y <= b.b + NAME_PAD;
      const d = onName ? 0 : it.far ? Infinity : Math.hypot(x - it.x, y - it.y);
      if (d > HIT_PX) continue;
      if (d < bestD) {
        bestD = d;
        best = it.tribe;
      }
    }
    return best;
  }

  return { update, hitTest };
}
