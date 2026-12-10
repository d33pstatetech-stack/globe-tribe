// Runs the real HUD against the real index.html markup in jsdom: checks the god
// panel, power and stance buttons, and the rival tribe rows.
import { pageWithMarkup } from './helpers/page.mjs';
pageWithMarkup();

const { createHud } = await import('../src/ui/hud.js');

const calls = [];
const st = {
  id: 0, name: 'Ashari', god: 'Ember', food: 12.3, wood: 30, rock: 8, metal: 4,
  techs: { woodworking: true }, focusTech: null, mana: 55, stance: 1, lastPower: 'Blessing',
};
const player = { state: st, isReady: () => false, nextTech: () => null };
const rival = { state: { id: 1, name: 'Keltoi', god: 'Tide' } };
const tribes = {
  player,
  list: [player, rival],
  relationWord: () => 'Rival',
  usePower(k) { calls.push(['power', k]); return true; },
  setStance(v) { calls.push(['stance', v]); st.stance = v; },
};
const people = { countOf: (id) => (id === 0 ? 18 : 12) };
const weather = { season: 0, state: 'sunny' };

const out = { errors: [] };
const ok = (c, m) => { if (!c) out.errors.push(m); };
const hud = createHud({ tribes, weather, people });
hud.render();

const $ = (s) => document.querySelector(s);
const text = (s) => ($(s) ? $(s).textContent : null);
out.people = text('#sPeople');
out.god = text('#sGod');
out.mana = text('#sMana');
out.powerText = text('#sPower');
out.stanceButtons = [...document.querySelectorAll('#stance button')].map((b) => `${b.textContent}:${b.getAttribute('aria-pressed')}`);
out.powerButtons = [...document.querySelectorAll('#powers button')].map((b) => b.textContent);
out.rivalRows = [...document.querySelectorAll('#tribes .r')].map((r) => r.textContent);
out.techRows = document.querySelectorAll('#tech .row').length;

ok(out.people === '18', 'player people count from people.countOf: ' + out.people);
ok(out.god === 'Ember of the Ashari', 'god name line: ' + out.god);
ok(out.mana === '55', 'mana line: ' + out.mana);
ok(out.techRows === 11, 'all tech rows built: ' + out.techRows);
ok(out.stanceButtons.length === 3 && out.stanceButtons[2] === 'Trade first:true', 'stance row shows the current stance: ' + out.stanceButtons);
ok(out.powerButtons.length === 2 && out.powerButtons[0] === 'Bless 20', 'power buttons show their cost: ' + out.powerButtons);
ok(out.rivalRows.length === 1 && out.rivalRows[0].includes('Keltoi') && out.rivalRows[0].includes('12'), 'rival row: ' + out.rivalRows);

$('#powers [data-power="bless"]').click();
ok(calls.some((c) => c[0] === 'power' && c[1] === 'bless'), 'clicking Bless calls usePower');
$('#stance [data-stance="-1"]').click();
ok(st.stance === -1, 'clicking Warlike sets the stance');

st.mana = 5;
hud.render();
out.blessDisabled = $('#powers [data-power="bless"]').disabled;
ok(out.blessDisabled === true, 'Bless is disabled when mana is low');

st.mana = 90;
hud.render();
ok($('#powers [data-power="bless"]').disabled === false, 'Bless is enabled again with mana');

out.ok = out.errors.length === 0;
console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
