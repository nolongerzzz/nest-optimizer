#!/usr/bin/env node
/* Wall plate, the real card in the app (tools/nso_app_harness.js):
     node tools/nso_wallplate_drive_check.js        exit 0 = every gate held
     WALLPLATE_SHOTS=/some/dir node ...              also writes screenshots there

   1. the plate is the Plate part of the Wall mount card (left column), with its shape and body tiles, and opens on the Skadense default: a preview on the plate
   2. a click on a slot in the map turns it off (and a second click back on); Shift+click adds a screw, a click drops it
   3. Shell + a standoff previews and Add to plate drops ONE piece, 12 mm tall; Undo takes it away
   4. Modular: a 500 x 400 Skådis wall previews as 6 tiles, and Add to plate drops 6 pieces, one Undo
   5. an SVG outline is read (a path with a curve), scaled to Width, and made */
'use strict';

const fs = require('fs');
const { withApp } = require('./nso_app_harness');

let fails = 0;
const check = (name, cond, detail) => {
  console.log('  ' + (cond ? 'ok   ' : 'FAIL ') + name + (detail ? ' - ' + detail : ''));
  if (!cond) fails++;
};
const SHOTS = process.env.WALLPLATE_SHOTS || null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const shot = async (page, name, sel) => {
  if (!SHOTS) return;
  if (sel) { const el = await page.$(sel); if (el) { await el.screenshot({ path: SHOTS + '/' + name + '.png' }); return; } }
  await page.screenshot({ path: SHOTS + '/' + name + '.png' });
};
const ST = page => page.evaluate(() => nsoWallPlate.state());
const ready = page => page.waitForFunction(() => { const s = nsoWallPlate.state(); return s.last && (s.ok || s.last.reason) && !document.getElementById('wp-readout').textContent.startsWith('Building'); }, null, { timeout: 90000 });
const pieces = page => page.evaluate(() => state.placed.length);

withApp(async (page) => {
  await page.evaluate(() => { try { localStorage.removeItem('nso.wallplate.v1'); } catch (e) { /* none */ } });

  console.log('1. the card');
  const card = await page.evaluate(() => {
    const m = document.getElementById('menu-wallplate');
    return { inMount: !!m && !!m.closest('#menu-wallmount') && !m.closest('#menu-gen'), shapes: document.querySelectorAll('#wp-shape-row [data-shape]').length, bodies: document.querySelectorAll('#wp-body-row [data-body]').length };
  });
  check('Wall plate is the Plate part of the Wall mount card', card.inMount);
  check('5 shape tiles, 3 body tiles', card.shapes === 5 && card.bodies === 3, card.shapes + ' / ' + card.bodies);
  await page.evaluate(() => { document.getElementById('menu-wallmount').open = true; nsoWallMount.setPart('plate'); });
  await page.evaluate(() => nsoWallPlate.setSpec({}));
  await ready(page);
  let st = await ST(page);
  check('the default previews', st.ok && st.ghosts === 1, st.last && (st.last.text || st.last.reason));
  check('275 Skadense slots less the 8 by the screws', st.last.info && st.last.info.slots === 267, st.last.info && st.last.info.slots + '');
  await shot(page, '1-card', '#menu-wallplate');
  await shot(page, '1-page');

  console.log('2. map clicks');
  await page.evaluate(() => nsoWallPlate.click(0, 0, false));
  let L = await page.evaluate(() => ({ off: nsoWallPlate.spec().holes.off, live: nsoWallPlate.layout().live }));
  check('a click turns the middle slot off', L.off.length === 1 && L.live === 266, JSON.stringify(L));
  await page.evaluate(() => nsoWallPlate.click(0, 0, false));
  L = await page.evaluate(() => ({ off: nsoWallPlate.spec().holes.off, live: nsoWallPlate.layout().live }));
  check('a second click turns it back on', L.off.length === 0 && L.live === 267, JSON.stringify(L));
  await page.evaluate(() => nsoWallPlate.click(5, 10, true));
  L = await page.evaluate(() => ({ extra: nsoWallPlate.spec().screws.extra, screws: nsoWallPlate.layout().screws.filter(s => s.on).length }));
  check('Shift+click adds a screw', L.extra.length === 1 && L.screws === 5, JSON.stringify(L));
  await page.evaluate(() => { const e = nsoWallPlate.spec().screws.extra[0]; nsoWallPlate.click(e[0], e[1], false); });
  L = await page.evaluate(() => ({ extra: nsoWallPlate.spec().screws.extra, screws: nsoWallPlate.layout().screws.filter(s => s.on).length }));
  check('a click on it drops it', L.extra.length === 0 && L.screws === 4, JSON.stringify(L));

  console.log('3. shell + standoff, Add, Undo');
  await page.evaluate(() => document.querySelector('#wp-body-row [data-body="shell"]').click());
  await page.evaluate(() => { const el = document.getElementById('inp-wp-standoff'); el.value = '7'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await ready(page);
  st = await ST(page);
  check('shell previews', st.ok && /shell/.test(st.last.text), st.last.text || st.last.reason);
  const before = await pieces(page);
  const res = await page.evaluate(() => nsoWallPlate.add());
  await page.waitForTimeout(300);
  check('Add drops one piece', res.ok && (await pieces(page)) === before + 1, JSON.stringify(res));
  const h = await page.evaluate(() => { const m = state.models[state.models.length - 1]; return m && m.size ? m.size : null; });
  check('it is 250 x 220, 12 tall (5 + the 7 mm posts)', h && Math.abs(Math.max(h.x, h.z) - 250) < 0.01 && Math.abs(Math.min(h.x, h.z) - 220) < 0.01 && Math.abs(h.y - 12) < 0.01, JSON.stringify(h));
  await shot(page, '3-added');
  await page.evaluate(() => undoLast());
  await page.waitForTimeout(300);
  check('Undo takes it away', (await pieces(page)) === before);

  console.log('4. modular');
  /* after the Add above the ghost rests until the next click in the card (app-wallmount.js) - click a field, as the user would */
  await page.click('#inp-wp-w');
  await page.evaluate(() => nsoWallPlate.setSpec({ w: 500, h: 400, body: 'shell', modular: { on: true }, holes: { px: 40, py: 20, layout: 'stagger' } }));
  await ready(page);
  st = await ST(page);
  check('6 tiles preview', st.ok && st.last.info.tiles === 6 && st.ghosts === 6, st.last.text || st.last.reason);
  await shot(page, '4-map', '#wp-map-wrap');
  const b4 = await pieces(page);
  const r4 = await page.evaluate(() => nsoWallPlate.add());
  await page.waitForTimeout(300);
  check('Add drops 6 pieces', r4.ok && (await pieces(page)) === b4 + 6, JSON.stringify(r4.names || r4.reason));
  await shot(page, '4-added');
  await page.evaluate(() => undoLast());
  await page.waitForTimeout(300);
  check('one Undo takes all 6', (await pieces(page)) === b4);

  console.log('5. SVG import');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="200mm" height="120mm" viewBox="0 0 200 120"><path d="M10 10 H190 V80 Q100 140 10 80 Z"/></svg>';
  await page.evaluate(() => nsoWallPlate.setSpec({ w: 200 }));
  await ready(page);
  await page.evaluate(t => nsoWallPlate.importText('arch.svg', t), svg);
  await page.waitForFunction(() => nsoWallPlate.spec().shape === 'outline', null, { timeout: 10000 });
  await ready(page);
  st = await ST(page);
  const lay = await page.evaluate(() => nsoWallPlate.layout().size);
  check('the arch is read and made', st.ok && st.last.info.slots > 20, st.last.text || st.last.reason);
  check('scaled to 200 wide, its own height', Math.abs(lay.w - 200) < 0.01 && Math.abs(lay.h - 200 * 100 / 180) < 0.2, JSON.stringify(lay));
  await shot(page, '5-svg', '#wp-map-wrap');
}).then(() => {
  console.log(fails ? '\nFAIL: ' + fails + ' gate(s)' : '\nall gates held');
  process.exit(fails ? 1 : 0);
}).catch(err => { console.error(err); process.exit(1); });
