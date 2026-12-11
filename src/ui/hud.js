import { TECHS } from '../sim/tribe.js';
import { SEASONS, WEATHER } from '../sim/weather.js';
import { POWERS, STANCES } from '../sim/tribes.js';

// HUD: player tribe stats and tech rows, plus the god panel (mana, powers and
// the tribe's stance) and a list of the other tribes and their gods. Elements
// are built once and updated in place.
// Seconds a god or tribe message stays on the panel.
const MESSAGE_SECONDS = 12;

// The figures the panel shows for a rival village, opened by a beacon click.
const FOCUS_ROWS = [
  ['people', 'People'], ['food', 'Food'], ['wood', 'Wood'],
  ['rock', 'Rock'], ['metal', 'Metal'], ['aim', 'Aim'], ['relation', 'With you'],
];

export function createHud({ tribes, weather, people }) {
  const me = tribes.player;
  const st = me.state;
  const ui = {
    people: document.getElementById('sPeople'),
    food: document.getElementById('sFood'),
    wood: document.getElementById('sWood'),
    rock: document.getElementById('sRock'),
    metal: document.getElementById('sMetal'),
    season: document.getElementById('sSeason'),
    weather: document.getElementById('sWeather'),
    tech: document.getElementById('tech'),
    research: document.getElementById('research'),
    loading: document.getElementById('loading'),
    god: document.getElementById('sGod'),
    mana: document.getElementById('sMana'),
    power: document.getElementById('sPower'),
    event: document.getElementById('sEvent'),
    powers: document.getElementById('powers'),
    stance: document.getElementById('stance'),
    rivals: document.getElementById('tribes'),
    focus: document.getElementById('focus'),
    focusName: document.getElementById('focusName'),
    focusRows: document.getElementById('focusRows'),
    focusBack: document.getElementById('focusBack'),
  };

  function setText(el, value) {
    if (el && el._v !== value) { el._v = value; el.textContent = value; }
  }

  const techRows = new Map();
  if (ui.tech) {
    for (const t of TECHS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'row locked';
      btn.dataset.tech = t.key;
      btn.setAttribute('aria-pressed', 'false');
      const label = document.createElement('span');
      label.textContent = t.label;
      const stateEl = document.createElement('span');
      stateEl.className = 'state';
      stateEl.textContent = 'locked';
      btn.append(label, stateEl);
      ui.tech.appendChild(btn);
      techRows.set(t.key, { btn, stateEl, cls: '', stateText: '' });
    }
    ui.tech.addEventListener('click', (e) => {
      const row = e.target.closest('[data-tech]');
      if (!row) return;
      const key = row.dataset.tech;
      if (st.techs[key]) return;
      st.focusTech = st.focusTech === key ? null : key;
      render();
    });
  }

  // ---- God powers ----
  const powerButtons = new Map();
  if (ui.powers) {
    for (const p of POWERS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.power = p.key;
      btn.title = `${p.hint} (${p.cost} mana)`;
      btn.textContent = `${p.label} ${p.cost}`;
      ui.powers.appendChild(btn);
      powerButtons.set(p.key, { btn, cost: p.cost });
    }
    ui.powers.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-power]');
      if (!btn) return;
      if (tribes.usePower(btn.dataset.power)) render();
    });
  }

  // ---- Tribe stance ----
  if (ui.stance) {
    for (const s of STANCES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.stance = String(s.value);
      btn.textContent = s.label;
      ui.stance.appendChild(btn);
    }
    ui.stance.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-stance]');
      if (!btn) return;
      tribes.setStance(Number(btn.dataset.stance));
      render();
    });
  }

  // ---- Other tribes ----
  const rivalRows = [];
  if (ui.rivals) {
    for (const t of tribes.list) {
      if (t.state.id === st.id) continue;
      const row = document.createElement('div');
      row.className = 'r';
      const name = document.createElement('span');
      name.className = 'name';
      const info = document.createElement('span');
      info.className = 'info';
      row.append(name, info);
      ui.rivals.appendChild(row);
      rivalRows.push({ tribe: t, name, info, nameText: '', infoText: '' });
    }
  }

  const playerPanel = document.getElementById('panel');
  const panelBody = document.getElementById('panelBody');

  // ---- Panel collapse: a thin rail keeps the planet in view on a phone ----
  // The rows are only hidden, not removed, so the rail still scrolls and the
  // panel opens at the same place. The button says what it does.
  const panelToggle = document.getElementById('panelToggle');
  // On a short screen the sheet starts at about one row. A tap on More lifts
  // it, so the rows are readable without covering the top half of the planet.
  const panelMore = document.getElementById('panelMore');

  function paintMore() {
    if (!panelMore) return;
    const raised = playerPanel.classList.contains('raised');
    const label = raised ? 'Show less of the tribe panel' : 'Show more of the tribe panel';
    panelMore.textContent = raised ? 'Less' : 'More';
    panelMore.setAttribute('aria-expanded', String(raised));
    panelMore.setAttribute('aria-label', label);
    panelMore.title = label;
  }

  if (playerPanel && panelBody && panelToggle) {
    panelToggle.addEventListener('click', () => {
      const collapsed = !playerPanel.classList.contains('collapsed');
      playerPanel.classList.toggle('collapsed', collapsed);
      // The bar has one button, so the sheet opens at its first height again.
      if (collapsed) playerPanel.classList.remove('raised');
      paintMore();
      panelToggle.setAttribute('aria-expanded', String(!collapsed));
      const label = collapsed ? 'Show the tribe panel' : 'Hide the tribe panel';
      panelToggle.setAttribute('aria-label', label);
      panelToggle.title = label;
    });
  }

  if (playerPanel && panelMore) {
    panelMore.addEventListener('click', () => {
      playerPanel.classList.toggle('raised');
      paintMore();
    });
  }

  // ---- Viewed village: a rival's numbers, opened by a click on its beacon ----
  // null means the panel shows only the player's tribe, as it always does.
  let viewed = null;
  const focusCells = [];
  if (ui.focusRows) {
    for (const [key, label] of FOCUS_ROWS) {
      const row = document.createElement('div');
      const head = document.createElement('span');
      head.textContent = label;
      const value = document.createElement('span');
      row.append(head, value);
      ui.focusRows.appendChild(row);
      focusCells.push({ key, value, text: '' });
    }
  }
  if (ui.focusBack) ui.focusBack.addEventListener('click', () => select(st.id));

  function select(id) {
    const t = tribes.list[id];
    viewed = t && t.state.id !== st.id ? t : null;
    // The section sits at the top of the panel; show it without a scroll hunt.
    if (viewed && panelBody) panelBody.scrollTop = 0;
    render();
  }

  function renderFocus() {
    if (!ui.focus) return;
    const show = !!viewed;
    if (ui.focus.hidden === show) ui.focus.hidden = !show;
    if (!show) return;
    const s = viewed.state;
    setText(ui.focusName, `${s.name} · ${s.god}`);
    for (const c of focusCells) {
      let v;
      if (c.key === 'aim') v = (STANCES.find((x) => x.value === s.stance) || STANCES[1]).label;
      else if (c.key === 'relation') v = tribes.relationWord(st.id, s.id);
      else if (c.key === 'people') v = String(people.countOf(s.id));
      else v = String(Math.floor(s[c.key]));
      if (c.text !== v) {
        c.text = v;
        c.value.textContent = v;
      }
    }
  }

  function renderTech() {
    for (const t of TECHS) {
      const row = techRows.get(t.key);
      if (!row) continue;
      const done = st.techs[t.key];
      const ready = me.isReady(t);
      const focused = st.focusTech === t.key;
      const cls = `row ${done ? 'done' : ready ? 'ready' : 'locked'}${focused ? ' focus' : ''}`;
      if (row.cls !== cls) {
        row.cls = cls;
        row.btn.className = cls;
        row.btn.setAttribute('aria-pressed', focused ? 'true' : 'false');
      }
      const stateText = done ? 'done' : ready ? 'ready' : 'locked';
      if (row.stateText !== stateText) {
        row.stateText = stateText;
        row.stateEl.textContent = stateText;
      }
    }
  }

  // A message drops off after MESSAGE_SECONDS, so neither line latches old news.
  // The status line is the player's own god only: a power result or a hint from
  // a click must not be pushed out by rival chatter. The event line shows the
  // freshest deed of any tribe, with the doer's name on rival ones.
  function playerStatus() {
    return st.lastPower && st.powerAge <= MESSAGE_SECONDS ? st.lastPower : '';
  }

  function latestEvent() {
    let best = null;
    for (const t of tribes.list) {
      const s = t.state;
      if (!s.lastEvent || s.eventAge > MESSAGE_SECONDS) continue;
      if (!best || s.eventAge < best.state.eventAge) best = t;
    }
    if (!best) return '';
    return best.state.isPlayer ? best.state.lastEvent : `${best.state.name}: ${best.state.lastEvent}`;
  }

  function renderGod() {
    setText(ui.god, `${st.god} of the ${st.name}`);
    setText(ui.mana, Math.floor(st.mana));
    setText(ui.power, playerStatus());
    // What the tribes last did with each other: a trade, a raid or a quake.
    setText(ui.event, latestEvent());
    for (const [key, row] of powerButtons) {
      const off = st.mana < row.cost;
      if (row.btn.disabled !== off) row.btn.disabled = off;
    }
    if (ui.stance) {
      for (const btn of ui.stance.children) {
        const on = Number(btn.dataset.stance) === st.stance;
        if (btn.getAttribute('aria-pressed') !== String(on)) {
          btn.setAttribute('aria-pressed', String(on));
        }
      }
    }
    for (const row of rivalRows) {
      const rs = row.tribe.state;
      const nameText = `${row.tribe.state.name} · ${rs.god}`;
      if (row.nameText !== nameText) {
        row.nameText = nameText;
        row.name.textContent = nameText;
      }
      const infoText = `${people.countOf(rs.id)} · ${tribes.relationWord(st.id, rs.id)}`;
      if (row.infoText !== infoText) {
        row.infoText = infoText;
        row.info.textContent = infoText;
      }
    }
  }

  function renderStats() {
    setText(ui.people, people.countOf(st.id));
    setText(ui.food, Math.floor(st.food));
    setText(ui.wood, Math.floor(st.wood));
    setText(ui.rock, Math.floor(st.rock));
    setText(ui.metal, Math.floor(st.metal));
    setText(ui.season, SEASONS[weather.season].label);
    setText(ui.weather, WEATHER[weather.state].label);
    if (ui.research) {
      const next = me.nextTech();
      setText(ui.research, next ? `Researching: ${next.label}` : 'Waiting on resources');
    }
  }

  function render() {
    renderTech();
    renderStats();
    renderGod();
    renderFocus();
  }

  function hideLoading() {
    if (ui.loading) {
      ui.loading.classList.add('hide');
      setTimeout(() => ui.loading.remove(), 700);
    }
  }

  return { render, hideLoading, select };
}
