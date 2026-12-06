import { TECHS } from '../sim/tribe.js';
import { SEASONS, WEATHER } from '../sim/weather.js';

// HUD: tech rows are real <button>s built once and updated in place;
// stat text writes are skipped when unchanged.
export function createHud({ tribe, weather, people }) {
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
  };
  const st = tribe.state;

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

  function renderTech() {
    for (const t of TECHS) {
      const row = techRows.get(t.key);
      if (!row) continue;
      const done = st.techs[t.key];
      const ready = tribe.isReady(t);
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

  function renderStats() {
    setText(ui.people, people.count);
    setText(ui.food, Math.floor(st.food));
    setText(ui.wood, Math.floor(st.wood));
    setText(ui.rock, Math.floor(st.rock));
    setText(ui.metal, Math.floor(st.metal));
    setText(ui.season, SEASONS[weather.season].label);
    setText(ui.weather, WEATHER[weather.state].label);
    if (ui.research) {
      const next = tribe.nextTech();
      setText(ui.research, next ? `Researching: ${next.label}` : 'Waiting on resources');
    }
  }

  function render() {
    renderTech();
    renderStats();
  }

  function hideLoading() {
    if (ui.loading) {
      ui.loading.classList.add('hide');
      setTimeout(() => ui.loading.remove(), 700);
    }
  }

  return { render, hideLoading };
}
