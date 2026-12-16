#!/usr/bin/env node
/* The Cradle part of the Wall mount card, in the real app (tools/nso_app_harness.js):
     node tools/nso_wallcradle_drive_check.js        exit 0 = every gate held

   1. Cradle is the seventh part tile; picking it opens its panel alone and previews a pair: four halves and two spines,
      36.7 thick, fourteen hooks a cradle, the first rib 35 down the arm, no rear fin
   2. it is made for the locked plate, with the Hook part's fit: a tighter Fit on the Hook part gives the cradle a thicker
      blade
   3. the fields drive it: Make One is two halves and a spine; Comb off hides its rows and leaves the spine without teeth;
      Span 2 is a 68.7 cradle; a third tooth does not fit the arm and is refused in words
   4. Add cradle drops the six pieces - half A 23.8 tall with its pegs, half B 18.35, spines 4.7 - and one Undo takes
      them away */
'use strict';

const { withApp } = require('./nso_app_harness');

let fails = 0;
const check = (name, cond, detail) => {
  console.log('  ' + (cond ? 'ok   ' : 'FAIL ') + name + (detail ? ' - ' + detail : ''));
  if (!cond) fails++;
};
const ST = page => page.evaluate(() => nsoWallCradle.state());
const settled = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 90000 });
const setField = (page, id, v) => page.evaluate(([i, val]) => { const el = document.getElementById(i); if (el.type === 'checkbox') el.checked = val; else el.value = val; el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); }, [id, v]);
const pieces = page => page.evaluate(() => state.placed.length);

withApp(async (page) => {
  await page.evaluate(() => { try { ['nso.wallcradle.v3', 'nso.wallhook.v1', 'nso.wallstrip.v3', 'nso.wallplate.v1', 'nso.wallmount.part.v1', 'nso.wallmount.plates.v1'].forEach(k => localStorage.removeItem(k)); } catch (e) { /* none */ } });
  await page.reload();
  await page.waitForFunction(() => window.nsoWallMount && window.nsoWallCradle && window.nsoWallHook && window.nsoWallPlate && typeof state !== 'undefined', null, { timeout: 90000 });
  await page.evaluate(() => { document.getElementById('menu-wallmount').open = true; });
  await page.evaluate(() => { nsoWallPlate.setSpec({ w: 250, h: 220, body: 'shell', holes: { w: 5.1, l: 15.1, px: 32, py: 23, layout: 'stagger' }, screws: { inset: 8, standoff: 5 } }); });
  await page.fill('#inp-wm-name', 'Shop plate');
  await page.click('#btn-wm-save');

  console.log('1. the Cradle part');
  const tiles = await page.evaluate(() => [...document.querySelectorAll('#wm-part-row .fs-tile')].map(b => b.getAttribute('data-part')).join());
  check('seven part tiles, Cradle last', tiles === 'plate,strip,foot,bracket,rail,hook,cradle', tiles);
  await page.click('#wm-part-row [data-part="cradle"]');
  await settled(page, () => nsoWallCradle.state().ok);
  let st = await ST(page);
  const open = await page.evaluate(() => ['menu-wallplate', 'menu-wallstrip', 'menu-wallhook', 'menu-wallcradle'].map(id => document.getElementById(id).open).join());
  check('its panel alone is open; a pair previewed: four halves and two spines', open === 'false,false,false,true' && st.ghosts === 6 && st.last.info.cradles === 2 && st.last.info.teeth === 2 && st.last.info.pieces === 6, open + ' ' + st.ghosts);
  check('5 hooks down each edge and 4 on the spine, 36.7 thick, leaning 18°', st.last.info.hooks === 5 && st.last.info.hookCount === 14 && Math.abs(st.last.info.thick - 36.7) < 1e-9 && /leaning 18°/.test(st.last.text), st.last.text);
  check('the first rib 35 down the arm, no rear fin, and the drawing says 14 hooks', await page.evaluate(() => nsoWallCradle.plan().comb.ribs[0] === 35 && !nsoWallCradle.plan().polys.some(q => q.n === 'fin') && /36\.7 mm · 14 hooks/.test(document.getElementById('wc-size').textContent)), await page.evaluate(() => document.getElementById('wc-size').textContent));

  console.log('2. the locked plate and the Hook part\'s fit');
  check('made for the locked plate, and it says whose fit the hooks use', st.source.locked && /Made for the locked plate, Shop plate\. The hooks use the Hook part/.test(await page.evaluate(() => document.getElementById('wc-for').textContent)));
  const blade0 = await page.evaluate(() => nsoWallCradle.plan().blade);
  await page.evaluate(() => nsoWallHook.setSpec({ fit: 0.1 }));
  await page.evaluate(() => nsoWallCradle.setSpec(nsoWallCradle.spec()));
  await settled(page, () => nsoWallCradle.state().ok && Math.abs(nsoWallCradle.plan().blade - 4.9) < 1e-9);
  check('Fit 0.1 on the Hook part: the cradle\'s hooks go from 4.7 to 4.9', Math.abs(blade0 - 4.7) < 1e-9, blade0 + '');
  await page.evaluate(() => nsoWallHook.setSpec({}));

  console.log('3. the fields');
  await setField(page, 'sel-wc-make', 'one');
  await settled(page, () => nsoWallCradle.state().ok && nsoWallCradle.state().last.info.pieces === 3);
  check('Make One: two halves and a spine', (await ST(page)).last.info.cradles === 1);
  await setField(page, 'chk-wc-comb', false);
  await settled(page, () => nsoWallCradle.state().ok && nsoWallCradle.state().last.info.comb === false);
  check('Comb off: its rows hidden, the spine still there with its hooks and no teeth', await page.evaluate(() => document.getElementById('wc-row-comb').hidden && document.getElementById('wc-row-comb2').hidden && nsoWallCradle.plan().spine.teeth.length === 0 && nsoWallCradle.state().last.info.pieces === 3 && nsoWallCradle.state().last.info.midHooks === 4));
  await setField(page, 'chk-wc-comb', true);
  await setField(page, 'inp-wc-span', '2');
  await settled(page, () => nsoWallCradle.state().ok && Math.abs(nsoWallCradle.state().last.info.thick - 68.7) < 1e-9);
  check('Span 2: a 68.7 cradle, fifteen hooks', (await ST(page)).last.info.hookCount === 15);
  await setField(page, 'inp-wc-span', '0');
  await setField(page, 'inp-wc-teeth', '3');
  await settled(page, () => /need an arm of 266 mm/.test(document.getElementById('wc-readout').textContent));
  check('a third tooth needs a 266 arm: refused in words, Add is off', await page.evaluate(() => document.getElementById('btn-wc-add').disabled && document.getElementById('wc-readout').classList.contains('is-bad')));
  await page.click('#btn-wc-reset');
  await settled(page, () => nsoWallCradle.state().ok && nsoWallCradle.state().last.info.pieces === 6);

  console.log('4. Add cradle, Undo');
  const before = await pieces(page);
  await page.click('#btn-wc-add');
  await page.waitForFunction(n => state.placed.length === n + 6, before, { timeout: 60000 });
  const made = await page.evaluate(() => state.models.slice(-6).map(m => ({ name: m.name, y: +(m.size.y).toFixed(2) })));
  check('six pieces: half A 1 and 2 (23.8 tall with pegs), half B 1 and 2 (18.35), spine 1 and 2 (4.7)', made.map(m => m.name).join() === 'Cradle half A 1,Cradle half B 1,Cradle half A 2,Cradle half B 2,Cradle spine 1,Cradle spine 2' && made.map(m => m.y).join() === '23.8,18.35,23.8,18.35,4.7,4.7', JSON.stringify(made));
  await page.evaluate(() => undoLast());
  await page.waitForTimeout(300);
  check('one Undo takes all six', (await pieces(page)) === before);
}).then(() => {
  console.log(fails ? '\nFAIL: ' + fails + ' gate(s)' : '\nall gates held');
  process.exit(fails ? 1 : 0);
}).catch(err => { console.error(err); process.exit(1); });
