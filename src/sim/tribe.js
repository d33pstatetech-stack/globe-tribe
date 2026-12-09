import * as THREE from 'three';
import { PEOPLE_CAPACITY } from './people.js';

export const TECHS = [
  { key: 'woodworking', label: 'Woodworking', cost: { wood: 30 }, needs: [] },
  { key: 'stoneTools', label: 'Stone tools', cost: { wood: 20, rock: 15 }, needs: ['woodworking'] },
  { key: 'metalTools', label: 'Metal tools', cost: { wood: 25, rock: 35, metal: 15 }, needs: ['stoneTools'] },
  { key: 'fishing', label: 'Fishing', cost: { wood: 25 }, needs: ['woodworking'] },
  { key: 'pastoralism', label: 'Pastoralism', cost: { wood: 35, food: 45 }, needs: ['fishing'] },
  { key: 'agriculture', label: 'Agriculture', cost: { wood: 45, rock: 25, food: 90 }, needs: ['pastoralism'] },
  { key: 'woodStructureBuilding', label: 'Wood structures', cost: { wood: 60 }, needs: ['woodworking'] },
  { key: 'rockStructureBuilding', label: 'Rock structures', cost: { wood: 30, rock: 60 }, needs: ['stoneTools', 'woodStructureBuilding'] },
  { key: 'metalStructureBuilding', label: 'Metal structures', cost: { wood: 40, rock: 40, metal: 50 }, needs: ['metalTools', 'rockStructureBuilding'] },
  { key: 'boatBuilding', label: 'Boat building', cost: { wood: 55 }, needs: ['stoneTools'] },
  { key: 'wheel', label: 'Wheel', cost: { wood: 45, rock: 20 }, needs: ['stoneTools'] },
];

const GATHER_DOT = Math.cos(0.32);

// Tribe resources, research, gathering, population. Advances in fixed sim
// steps; world effects of unlocks are delegated via onUnlock(key).
export function createTribe({ people, terrain, onUnlock }) {
  const state = {
    food: 25,
    wood: 12,
    rock: 8,
    metal: 0,
    techs: {},
    focusTech: null,
    searchSpot: null,
    gatherAcc: 0,
    researchTick: 0,
    growthTick: 0,
  };
  for (const t of TECHS) state.techs[t.key] = false;

  const _anchorDir = new THREE.Vector3();
  const _spawnDir = new THREE.Vector3();

  function canAfford(cost) {
    for (const [k, v] of Object.entries(cost)) if ((state[k] ?? 0) < v) return false;
    return true;
  }
  function needsMet(tech) { return tech.needs.every((n) => state.techs[n]); }
  function isReady(tech) {
    return !state.techs[tech.key] && needsMet(tech) && canAfford(tech.cost);
  }
  function nextTech() {
    const ready = TECHS.filter(isReady);
    if (ready.length === 0) return null;
    return ready.find((t) => t.key === state.focusTech) || ready[0];
  }

  function setSearchSpot(dir) {
    if (!state.searchSpot) state.searchSpot = new THREE.Vector3();
    state.searchSpot.copy(dir).normalize();
  }

  function tryResearch() {
    const t = nextTech();
    if (!t) return false;
    for (const [k, v] of Object.entries(t.cost)) state[k] -= v;
    state.techs[t.key] = true;
    if (state.focusTech === t.key) state.focusTech = null;
    onUnlock(t.key);
    return true;
  }

  function villageAnchor(out) {
    if (state.searchSpot) return out.copy(state.searchSpot);
    if (people.count > 0) return people.getPosition(0, out);
    return out.copy(terrain.largeIslands[0].c);
  }

  function gather(dt, weatherState) {
    if (!state.searchSpot) return;
    const near = people.countNear(state.searchSpot, GATHER_DOT);
    if (near === 0) return;

    const exposure = weatherState.state === 'storm' ? 0.55 : weatherState.state === 'rainy' ? 0.85 : 1.0;
    const effort = near * exposure;

    const woodFactor = state.techs.woodworking ? 2.0 : 1.0;
    const rockFactor = state.techs.stoneTools ? 1.6 : 0.45;
    const metalFactor = state.techs.stoneTools ? (state.techs.metalTools ? 1.6 : 0.7) : 0;

    state.wood += near * 0.045 * woodFactor * exposure * dt;
    state.rock += near * 0.028 * rockFactor * exposure * dt;
    state.metal += near * 0.010 * metalFactor * exposure * dt;

    const foodFactor = 1.0
      + (state.techs.fishing ? 0.5 : 0)
      + (state.techs.pastoralism ? 0.7 : 0)
      + (state.techs.agriculture ? 1.2 : 0);
    state.food += effort * 0.010 * foodFactor * weatherState.currentSeason.growth * dt;

    state.food -= people.count * 0.006 * dt;
    if (state.food < 0) {
      state.food = 0;
      state.growthTick -= dt;
      if (state.growthTick <= -12 && people.count > 6) {
        state.growthTick = 0;
        people.removeLast();
      }
    } else if (state.food > 55) {
      state.growthTick += dt;
      if (state.growthTick > 14 && people.count < PEOPLE_CAPACITY) {
        state.growthTick = 0;
        state.food -= 30;
        const e = terrain.pointNearLand(villageAnchor(_anchorDir), 0.25, 0.18, _spawnDir);
        people.spawn(_spawnDir, e);
      }
    } else {
      state.growthTick *= Math.exp(-dt * 0.5);
    }
  }

  function step(dt, weatherState) {
    state.gatherAcc += dt;
    if (state.gatherAcc >= 0.1) {
      gather(state.gatherAcc, weatherState);
      state.gatherAcc = 0;
    }
    state.researchTick -= dt;
    if (state.researchTick <= 0) {
      state.researchTick = 0.5;
      tryResearch();
    }
  }

  // Called again on load for saved techs, so their tools, huts and boats are
  // put back into the world.
  return { state, step, nextTech, isReady, canAfford, needsMet, setSearchSpot, applyUnlock: onUnlock };
}
