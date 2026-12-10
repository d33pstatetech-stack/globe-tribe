// Save/load for the world state, kept in localStorage.
//
// Import this module before the world modules in main.js. ES modules evaluate
// their imports in order, so the saved seed is applied here while terrain,
// nature and stars are still building — the whole world then regenerates from
// the same seed it was saved with.
import { setWorldSeed } from './rng.js';

export const SAVE_KEY = 'globeTribe.save';
export const SAVE_VERSION = 2; // 2: several tribes with gods

function read() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || data.v !== SAVE_VERSION) return null;
    return data;
  } catch {
    // Storage can be blocked (private mode) or hold bad JSON: start fresh.
    return null;
  }
}

// Read once per page load, before the world is generated.
const savedGame = read();
if (savedGame && Number.isFinite(savedGame.seed)) setWorldSeed(savedGame.seed);

export function readSave() {
  return savedGame;
}

export function writeSave(snapshot) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({ ...snapshot, v: SAVE_VERSION }));
    return true;
  } catch {
    return false; // not saved; the game keeps playing
  }
}
