import * as THREE from 'three';
import { rand, randRange } from '../core/rng.js';
import { TECHS, createTribe } from './tribe.js';

// Four large land masses, three tribes, three gods. The player is the god of
// tribe 0; the other gods are run here (NPC), and they push their tribes toward
// trade or war on their own. The fourth island stays wild. Each tribe also has
// its own look (head shape and skin tone, see sim/people.js). The model follows
// Populous: belief earns mana, the god spends that mana on powers, and the
// god's stance bends the tribe.
//
//   mana   -- grows with believers and structures, pays for powers
//   powers -- Bless (own tribe) and Quake (a rival), the two Populous basics
//   stance -- warlike / balanced / trade first, set by the god
const START_PEOPLE = 20;
const DIPLO_EVERY = 6;   // seconds between trade/war checks
const MANA_CAP = 100;

// Colours are far apart on purpose, so three tribes read as three colours on
// the globe. One hex per tribe: the beacon uses it, and the clothes hue is read
// from it, so a tribe's colour lives in one place. The order of this list sets
// the tribe ids, and the looks in sim/people.js follow the same order.
export const TRIBE_DEFS = [
  { name: 'Ashari', god: 'Ember', color: 0xff7040, aggression: 0.25 },
  { name: 'Keltoi', god: 'Tide', color: 0x4aa8ff, aggression: 0.55 },
  { name: 'Norvin', god: 'Stone', color: 0xffd24a, aggression: 0.7 },
];

export const PLAYER_TRIBE = 0;

export const STANCES = [
  { key: 'war', value: -1, label: 'Warlike' },
  { key: 'balance', value: 0, label: 'Balanced' },
  { key: 'trade', value: 1, label: 'Trade first' },
];

export const POWERS = [
  { key: 'bless', label: 'Bless', cost: 20, hint: 'Good harvest and growth for your tribe' },
  { key: 'quake', label: 'Quake', cost: 30, hint: 'Shakes the strongest rival village' },
];

const clampStance = (v) => (v < -0.5 ? -1 : v > 0.5 ? 1 : 0);

// Trade/war model:
//   both trade first  -> relation rises, then both sides gain goods
//   either warlike    -> relation falls, then a raid takes people from the
//                        weaker side and gives the raider food
//   else              -> relation drifts back to neutral
export function createTribes({ people, terrain, structures, onUnlock }) {
  const islands = terrain.largeIslands;
  const count = Math.min(TRIBE_DEFS.length, islands.length);
  const list = [];
  const relations = new Float32Array(count * count);
  const raidCool = new Float32Array(count); // seconds until this tribe raids again
  // Short-lived links for the orbit view: a line between two villages while
  // they trade, a stronger one while one raids the other. The renderer draws
  // them and fades the last second; nothing here reaches the save file.
  const LINKS = [];
  const TRADE_LINK = 8;   // seconds a trade line stays up
  const RAID_LINK = 10;   // seconds a raid line stays up
  const _dir = new THREE.Vector3();
  const _hsl = { h: 0, s: 0, l: 0 };
  let diploT = DIPLO_EVERY;

  for (let i = 0; i < count; i++) {
    const def = TRIBE_DEFS[i];
    const home = islands[i].c.clone();
    const hue = new THREE.Color(def.color).getHSL(_hsl).h;
    const tribe = createTribe({
      people,
      terrain,
      id: i,
      name: def.name,
      hue,
      onUnlock: (key) => onUnlock(i, key),
    });
    const s = tribe.state;
    s.god = def.god;
    s.color = def.color;
    s.isPlayer = i === PLAYER_TRIBE;
    s.aggression = def.aggression;
    s.stance = i === PLAYER_TRIBE ? 0 : def.aggression > 0.45 ? -1 : 1;
    s.mana = 45;
    s.thinkT = randRange(12, 26);
    tribe.setSearchSpot(home);
    list.push(tribe);
  }

  // Each tribe starts as a small band on its own land mass.
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    for (let k = 0; k < START_PEOPLE; k++) {
      const e = terrain.pointNearLand(t.state.searchSpot, 0.3, 0.2, _dir);
      people.spawn(_dir, e, i, t.state.hue);
    }
  }

  const player = list[PLAYER_TRIBE];
  // One spot per tribe for people.step; the Vector3s mutate in place.
  const spots = list.map((t) => t.state.searchSpot);
  const relIndex = (a, b) => a * count + b;

  function setRelation(a, b, value) {
    const v = Math.max(-1, Math.min(1, value));
    relations[relIndex(a, b)] = v;
    relations[relIndex(b, a)] = v;
  }
  function relation(a, b) {
    if (a === b) return 1;
    return relations[relIndex(a, b)];
  }
  function relationWord(a, b) {
    const r = relation(a, b);
    if (r <= -0.25) return 'Rival';
    if (r >= 0.35) return 'Friend';
    return 'Wary';
  }

  function reputation(t) {
    return 0.45 + people.countOf(t.state.id) * 0.02
      + (t.state.techs.woodStructureBuilding ? 0.25 : 0)
      + (t.state.techs.agriculture ? 0.2 : 0);
  }

  function strongestRival(excludeId) {
    let best = null;
    let bestCount = -1;
    for (const t of list) {
      if (t.state.id === excludeId) continue;
      const n = people.countOf(t.state.id);
      if (n > bestCount) { best = t; bestCount = n; }
    }
    return bestCount > 0 ? best : null;
  }

  // Status and event lines for the HUD. Each write resets the message age, so
  // the panel can show the freshest one and drop old news on its own.
  function sayPower(state, text) {
    state.lastPower = text;
    state.powerAge = 0;
  }
  function sayEvent(state, text) {
    state.lastEvent = text;
    state.eventAge = 0;
  }

  // ---- God powers (Populous basics) ----
  function usePower(key) {
    const def = POWERS.find((p) => p.key === key);
    if (!def || player.state.mana < def.cost) return false;
    if (key === 'bless') {
      player.state.mana -= def.cost;
      player.state.food += 30;
      player.state.blessT = 20;
      sayPower(player.state, 'Blessing: food and growth up');
      return true;
    }
    if (key === 'quake') {
      const target = strongestRival(player.state.id);
      if (!target) return false;
      player.state.mana -= def.cost;
      const lost = target.removePeople(1 + Math.floor(target.peopleCount() / 12));
      setRelation(player.state.id, target.state.id, relation(player.state.id, target.state.id) - 0.3);
      sayEvent(target.state, `Quake from ${player.state.god}`);
      sayPower(player.state, `Quake hit ${target.state.name} (-${lost} people)`);
      return true;
    }
    return false;
  }

  function npcPower(t) {
    const s = t.state;
    // NPC gods spend mana the same way the player does.
    if (s.stance < 0 && s.mana >= 30) {
      const target = strongestRival(s.id);
      if (target) {
        s.mana -= 30;
        const lost = target.removePeople(1 + Math.floor(target.peopleCount() / 12));
        setRelation(s.id, target.state.id, relation(s.id, target.state.id) - 0.3);
        sayEvent(target.state, `Quake from ${s.god}`);
        sayPower(s, `Quake on ${target.state.name} (-${lost} people)`);
      }
    } else if (s.stance > 0 && s.mana >= 20) {
      s.mana -= 20;
      s.food += 30;
      s.blessT = 20;
      sayPower(s, 'Blessing');
    }
  }

  function setStance(value) {
    const next = clampStance(value);
    if (player.state.stance === next) return;
    player.state.stance = next;
    const label = STANCES.find((x) => x.value === next).label;
    sayPower(player.state, `Set to ${label.toLowerCase()}`);
  }

  // ---- Trade and war ----
  function raid(attacker, defender) {
    // A small guard band keeps a raid from erasing a tribe in one tick.
    if (attacker.peopleCount() < 6 || defender.peopleCount() <= 6) return;
    if (raidCool[attacker.state.id] > 0) return;
    raidCool[attacker.state.id] = 25;
    const dmg = Math.min(2, 1 + Math.floor(defender.peopleCount() / 24));
    const lost = defender.removePeople(dmg);
    if (lost === 0) return;
    attacker.state.food += lost * 2.5;
    setRelation(attacker.state.id, defender.state.id,
      relation(attacker.state.id, defender.state.id) - 0.2);
    sayEvent(attacker.state, `Raided ${defender.state.name} (-${lost})`);
    sayEvent(defender.state, `Raided by ${attacker.state.name} (-${lost})`);
    markLink(attacker, defender, 'raid');
  }

  // One record per pair: a fresh deed replaces the old one and restarts its
  // life, so a long trade run shows as one steady line, not a pile of them.
  function markLink(a, b, kind) {
    const lo = Math.min(a.state.id, b.state.id);
    const hi = Math.max(a.state.id, b.state.id);
    const life = kind === 'raid' ? RAID_LINK : TRADE_LINK;
    for (const rec of LINKS) {
      if (rec.a === lo && rec.b === hi) {
        rec.kind = kind;
        rec.life = life;
        rec.t = life;
        return;
      }
    }
    LINKS.push({ a: lo, b: hi, kind, t: life, life });
  }

  function trade(a, b) {
    for (const t of [a, b]) {
      t.state.food += 4;
      t.state.wood += 2;
      t.state.rock += 1;
    }
    setRelation(a.state.id, b.state.id, relation(a.state.id, b.state.id) + 0.04);
    sayEvent(a.state, `Traded with ${b.state.name}`);
    sayEvent(b.state, `Traded with ${a.state.name}`);
    markLink(a, b, 'trade');
  }

  // Each warlike god picks one rival to press: the one it likes least. That
  // keeps a war leader from raiding every neighbour on the same tick.
  function raidTargets() {
    const targets = new Map();
    for (const t of list) {
      if (t.state.stance >= 0) continue;
      let best = null;
      let worst = 2;
      for (const o of list) {
        if (o === t) continue;
        const r = relation(t.state.id, o.state.id);
        if (r < worst) { worst = r; best = o; }
      }
      if (best) targets.set(t.state.id, best);
    }
    return targets;
  }

  function diplomacy() {
    const targets = raidTargets();
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        const sa = a.state.stance, sb = b.state.stance;
        const r = relation(i, j);
        if (sa < 0 || sb < 0) {
          setRelation(i, j, r - 0.1);
          if (relation(i, j) <= -0.35) {
            if (targets.get(a.state.id) === b) raid(a, b);
            else if (targets.get(b.state.id) === a) raid(b, a);
          }
        } else if (sa > 0 && sb > 0) {
          setRelation(i, j, r + 0.08);
          if (relation(i, j) >= 0.35) trade(a, b);
        } else {
          setRelation(i, j, r * 0.98);
        }
      }
    }
  }

  function step(dt, weatherState) {
    for (let i = LINKS.length - 1; i >= 0; i--) {
      LINKS[i].t -= dt;
      if (LINKS[i].t <= 0) LINKS.splice(i, 1);
    }
    for (const t of list) {
      if (raidCool[t.state.id] > 0) raidCool[t.state.id] -= dt;
      t.step(dt, weatherState);
      const s = t.state;
      s.mana = Math.min(MANA_CAP, s.mana + reputation(t) * dt);
      s.blessT = Math.max(0, s.blessT - dt);
      s.powerAge += dt;
      s.eventAge += dt;
      if (s.isPlayer) continue;
      s.thinkT -= dt;
      if (s.thinkT <= 0) {
        s.thinkT = randRange(18, 34);
        // NPC gods change their aim now and then, by their own temper.
        if (rand() < 0.5) s.stance = rand() < s.aggression ? -1 : 1;
        npcPower(t);
      }
    }
    diploT -= dt;
    if (diploT <= 0) {
      diploT = DIPLO_EVERY;
      diplomacy();
    }
  }

  // ---- Save/load ----
  function capture() {
    return {
      tribes: list.map((t) => {
        const s = t.state;
        return {
          food: s.food,
          wood: s.wood,
          rock: s.rock,
          metal: s.metal,
          focusTech: s.focusTech,
          techs: Object.keys(s.techs).filter((key) => s.techs[key]),
          spot: s.searchSpot ? s.searchSpot.toArray() : null,
          stance: s.stance,
          mana: s.mana,
          blessT: s.blessT,
          people: people.countOf(s.id),
        };
      }),
      relations: Array.from(relations).map((v) => Math.round(v * 1000) / 1000),
    };
  }

  function numberOr(value, fallback) {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  }

  function restore(saved) {
    if (!saved || !Array.isArray(saved.tribes)) return;
    // A save from the four-tribe build holds a 4x4 table. Read it by its own
    // side length, so the three remaining tribes keep their real relations
    // instead of picking up cells from the wrong pairs.
    if (Array.isArray(saved.relations)) {
      const sides = Math.round(Math.sqrt(saved.relations.length));
      if (sides >= count && sides * sides === saved.relations.length) {
        for (let a = 0; a < count; a++) {
          for (let b = 0; b < count; b++) {
            const v = saved.relations[a * sides + b];
            if (Number.isFinite(v)) {
              relations[a * count + b] = Math.max(-1, Math.min(1, v));
            }
          }
        }
      }
    }
    const wanted = [];
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const s = t.state;
      const src = saved.tribes[i];
      if (!src) { wanted.push(people.countOf(i)); continue; }

      // Spot first: restored techs build their huts around the village spot.
      const spot = Array.isArray(src.spot) && src.spot.length === 3
        ? new THREE.Vector3().fromArray(src.spot)
        : null;
      if (spot && Number.isFinite(spot.x) && spot.lengthSq() > 1e-6) {
        spot.normalize();
        t.setSearchSpot(spot);
        if (s.isPlayer) structures.setSearchMarker(spot);
      }

      const techs = Array.isArray(src.techs) ? src.techs : [];
      for (const tech of TECHS) {
        if (!techs.includes(tech.key) || s.techs[tech.key]) continue;
        s.techs[tech.key] = true;
        t.applyUnlock(tech.key);
      }

      // Resources are absolute values, so they are set after the replay.
      s.food = numberOr(src.food, s.food);
      s.wood = numberOr(src.wood, s.wood);
      s.rock = numberOr(src.rock, s.rock);
      s.metal = numberOr(src.metal, s.metal);
      s.focusTech = TECHS.some((x) => x.key === src.focusTech) ? src.focusTech : null;
      s.stance = clampStance(numberOr(src.stance, s.stance));
      s.mana = Math.min(MANA_CAP, Math.max(0, numberOr(src.mana, s.mana)));
      s.blessT = Math.max(0, numberOr(src.blessT, 0));
      wanted.push(Math.max(0, Math.round(numberOr(src.people, people.countOf(i)))));
    }

    // Population: remove extras, and spawn the missing ones near each village.
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      let have = people.countOf(i);
      while (have > wanted[i]) {
        if (people.removeFrom(i, 1) === 0) break;
        have--;
      }
      while (have < wanted[i] && people.count < people.capacity) {
        const near = t.state.searchSpot || islands[i].c;
        const e = terrain.pointNearLand(near, 0.3, 0.2, _dir);
        people.spawn(_dir, e, i, t.state.hue);
        have++;
      }
    }
  }

  return {
    list,
    player,
    spots,
    count,
    step,
    usePower,
    setStance,
    relation,
    relationWord,
    // A short line for the player's status area, aged out like any other
    // message. Used when a click cannot be obeyed, so the panel can say why.
    sayPlayer(text) { sayPower(player.state, text); },
    links: LINKS,
    capture,
    restore,
  };
}
