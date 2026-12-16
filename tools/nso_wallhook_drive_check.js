#!/usr/bin/env node
/* The Hook part of the Wall mount card, in the real app (tools/nso_app_harness.js):
     node tools/nso_wallhook_drive_check.js        exit 0 = every gate held

   1. Hook is the sixth part tile; picking it opens its panel alone and previews one piece, made for the Plate part as it
      stands (nothing locked) - a solid plate, so the click rubs
   2. locking a shell plate remakes the hook for it: the click goes under the slot's wall, a peg 46 down, and the panel names
      the locked plate; changing
      the Plate part afterwards does not change the hook
   3. the fields drive it: Second slot off makes it shorter; a Catch too long for the slot is refused in words
   4. Add hook drops one piece lying on its side (as thick as the blade); Count 4 drops four; one Undo takes them away */
'use strict';

const { withApp } = require('./nso_app_harness');

let fails = 0;
const check = (name, cond, detail) => {
  console.log('  ' + (cond ? 'ok   ' : 'FAIL ') + name + (detail ? ' - ' + detail : ''));
  if (!cond) fails++;
};
const ST = page => page.evaluate(() => nsoWallHook.state());
const ready = page => page.waitForFunction(() => { const s = nsoWallHook.state(); return s.last && !document.getElementById('wh-readout').textContent.startsWith('Building'); }, null, { timeout: 90000 });
const setField = (page, id, v) => page.evaluate(([i, val]) => { const el = document.getElementById(i); if (el.type === 'checkbox') el.checked = val; else el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); }, [id, v]);
const pieces = page => page.evaluate(() => state.placed.length);

withApp(async (page) => {
  await page.evaluate(() => { try { ['nso.wallhook.v1', 'nso.wallstrip.v3', 'nso.wallplate.v1', 'nso.wallmount.part.v1', 'nso.wallmount.plates.v1'].forEach(k => localStorage.removeItem(k)); } catch (e) { /* none */ } });
  await page.reload();
  await page.waitForFunction(() => window.nsoWallMount && window.nsoWallHook && window.nsoWallPlate && typeof state !== 'undefined', null, { timeout: 90000 });
  await page.evaluate(() => { document.getElementById('menu-wallmount').open = true; });

  console.log('1. the Hook part');
  const tiles = await page.evaluate(() => [...document.querySelectorAll('#wm-part-row .fs-tile')].map(b => b.getAttribute('data-part')).join());
  check('Hook is the sixth part tile', tiles.split(',')[5] === 'hook', tiles);
  await page.click('#wm-part-row [data-part="hook"]');
  await ready(page);
  let st = await ST(page);
  const open = await page.evaluate(() => [...document.querySelectorAll('#menu-wallmount .wm-panel')].filter(d => d.open).map(d => d.id).join());
  check('its panel alone is open, one piece previewed', open === 'menu-wallhook' && st.open && st.ok && st.ghosts === 1, open + ' ' + (st.last.text || st.last.reason));
  check('made for the Plate part (nothing locked): its solid plate, so a 4.7 blade and a click that rubs', st.source && st.source.locked === false && Math.abs(st.last.info.blade - 4.7) < 1e-9 && st.last.info.click === 'rub' && /Plate part as it is set now/.test(await page.evaluate(() => document.getElementById('wh-for').textContent)), JSON.stringify(st.last.info));
  check('the plate\'s and strips\' previews are not showing', await page.evaluate(() => nsoWallPlate.state().ghosts === 0 && nsoWallStrip.state().ghosts === 0));

  console.log('2. a locked plate');
  await page.evaluate(() => { nsoWallPlate.setSpec({ w: 250, h: 220, body: 'shell', holes: { w: 5.1, l: 15.1, px: 32, py: 23, layout: 'stagger' }, screws: { inset: 8, standoff: 5 } }); });
  await page.fill('#inp-wm-name', 'Shop plate');
  await page.click('#btn-wm-save');
  await page.waitForFunction(() => { const s = nsoWallHook.state(); return s.source && s.source.locked && s.last && s.last.ok && s.last.info.click === 'under'; }, null, { timeout: 60000 });
  st = await ST(page);
  check('locking a plate remakes the hook for it: a 4.7 blade, a peg 46 down, a click under the slot\'s wall', st.ok && st.last.info.peg && st.last.info.click === 'under' && /a peg in the slot 46 mm below/.test(st.last.text), st.last.text);
  check('the panel names the locked plate', /Made for the locked plate, Shop plate\./.test(await page.evaluate(() => document.getElementById('wh-for').textContent)));
  await page.evaluate(() => nsoWallPlate.setSpec({ holes: { w: 8, l: 20 } }));
  await page.evaluate(() => nsoWallHook.refresh());
  await ready(page);
  st = await ST(page);
  check('changing the Plate part to an 8 mm slot leaves the hook at 4.7', Math.abs(st.last.info.blade - 4.7) < 1e-9, st.last.info.blade + '');
  await page.screenshot({ path: process.env.WALLHOOK_SHOTS ? process.env.WALLHOOK_SHOTS + '/hook.png' : '/dev/null' }).catch(() => {});

  console.log('3. the fields');
  const tall = await page.evaluate(() => nsoWallHook.plan().size.b);
  await setField(page, 'chk-wh-two', false);
  await ready(page);
  await page.waitForFunction(() => nsoWallHook.state().last.info && nsoWallHook.state().last.info.peg === false, null, { timeout: 30000 });
  check('Second slot off: no peg, a shorter hook', await page.evaluate(t => nsoWallHook.plan().size.b < t - 20, tall));
  await setField(page, 'inp-wh-catch', '10');
  await page.waitForFunction(() => /catch is too long/.test(document.getElementById('wh-readout').textContent), null, { timeout: 30000 });
  check('a 10 mm catch is refused in words, Add is off', await page.evaluate(() => document.getElementById('btn-wh-add').disabled && document.getElementById('wh-readout').classList.contains('is-bad')), await page.evaluate(() => document.getElementById('wh-readout').textContent));
  await page.click('#btn-wh-reset');
  await page.waitForFunction(() => nsoWallHook.state().ok && nsoWallHook.spec().catch === 5.5, null, { timeout: 30000 });

  console.log('4. Add hook, Count, Undo');
  const before = await pieces(page);
  await page.click('#btn-wh-add');
  await page.waitForFunction(n => state.placed.length === n + 1, before, { timeout: 60000 });
  const one = await page.evaluate(() => { const m = state.models[state.models.length - 1]; return { name: m.name, y: +(m.size.y).toFixed(2) }; });
  check('one piece, Hook 1, 4.7 tall lying on its side', one.name === 'Hook 1' && one.y === 4.7, JSON.stringify(one));
  await page.evaluate(() => undoLast());
  await page.waitForTimeout(300);
  await setField(page, 'inp-wh-count', '4');
  await page.waitForFunction(() => nsoWallHook.state().ok && nsoWallHook.spec().count === 4, null, { timeout: 30000 });
  const r4 = await page.evaluate(() => nsoWallHook.add());
  await page.waitForTimeout(300);
  /* what has no room on this plate goes onto the next (app-beds.js spill): count every plate's pieces */
  const all4 = await page.evaluate(() => ({ n: NSO_BEDS.info().reduce((s, b) => s + b.placed, 0), beds: NSO_BEDS.count(), here: state.placed.length,
    st: document.getElementById('status').textContent }));
  check('Count 4 drops four (those with no room here onto the next plate)', r4.ok && all4.n === before + 4 && (all4.beds === 1 || /on Plate 2/.test(all4.st)),
    JSON.stringify(r4.names || r4.reason) + ' ' + JSON.stringify(all4));
  await page.evaluate(() => undoLast());
  await page.waitForTimeout(300);
  check('one Undo takes off the ones on this plate', (await pieces(page)) === all4.here - (all4.here - before) &&
    (await page.evaluate(() => !state.placed.some(p => /^Hook \d+$/.test(p.name)))));
}).then(() => {
  console.log(fails ? '\nFAIL: ' + fails + ' gate(s)' : '\nall gates held');
  process.exit(fails ? 1 : 0);
}).catch(err => { console.error(err); process.exit(1); });
