#!/usr/bin/env node
/* Wall mount's plate library, in the real app (tools/nso_app_harness.js):
     node tools/nso_wallmount_drive_check.js        exit 0 = every gate held

   1. nothing locked: the note says parts follow the Plate part; Open in card and Delete are off
   2. Save card plate saves the Plate part's plate under the typed name and locks it; the note reads its pattern out;
      changing the Plate part afterwards does not change what is locked
   3. Import 3MF: a .3mf of a plate (written here from a plate the kernel made: 5.1 x 15.1 slots staggered 32 x 23, shell
      body, 5 mm posts) is read, measured, saved under its file name and locked; a .3mf of a block is refused in words and
      nothing is saved
   4. the strips' Fit the plate fits the LOCKED plate, not the Plate part
   5. Open in card puts the measured plate into the Plate part, and says the card lays the same slots
   6. the list picks which plate is locked (or none); Delete removes one; the library is still there after a reload */
'use strict';

const { withApp } = require('./nso_app_harness');

let fails = 0;
const check = (name, cond, detail) => {
  console.log('  ' + (cond ? 'ok   ' : 'FAIL ') + name + (detail ? ' - ' + detail : ''));
  if (!cond) fails++;
};
const view = page => page.evaluate(() => ({
  note: document.getElementById('wm-lock-note').textContent, bad: document.getElementById('wm-lock-note').classList.contains('is-bad'),
  opts: [...document.getElementById('sel-wm-plate').options].map(o => o.textContent), sel: document.getElementById('sel-wm-plate').selectedOptions[0].textContent,
  openOff: document.getElementById('btn-wm-open').disabled, delOff: document.getElementById('btn-wm-del').disabled,
  locked: nsoWallMount.lockedPlate(), n: nsoWallMount.plates().length }));
const boot = page => page.waitForFunction(() => window.nsoWallMount && window.nsoWallStrip && window.nsoWallPlate && window.NSO_WallPattern && typeof state !== 'undefined', null, { timeout: 90000 });

withApp(async (page) => {
  await page.evaluate(() => { try { ['nso.wallstrip.v3', 'nso.wallplate.v1', 'nso.wallmount.part.v1', 'nso.wallmount.plates.v1'].forEach(k => localStorage.removeItem(k)); } catch (e) { /* none */ } });
  await page.reload();
  await boot(page);
  await page.evaluate(() => { document.getElementById('menu-wallmount').open = true; });
  await page.waitForFunction(() => nsoWallPlate.state().ok, null, { timeout: 90000 });

  console.log('1. nothing locked');
  let v = await view(page);
  check('the note says parts follow the Plate part; Open in card and Delete are off', /No plate locked/.test(v.note) && v.openOff && v.delOff && v.n === 0 && v.opts.length === 1, v.note);
  const live = await page.evaluate(() => nsoWallMount.pattern());
  check('pattern() is the Plate part as it stands, not locked', live && live.locked === false && live.pattern.source === 'card' && live.pattern.w === 250 && live.pattern.slots.length > 0);

  console.log('2. Save card plate');
  await page.fill('#inp-wm-name', 'Desk plate');
  await page.click('#btn-wm-save');
  v = await view(page);
  check('saved as Desk plate and locked; the name box is cleared', v.n === 1 && v.locked && v.locked.name === 'Desk plate' && v.locked.kind === 'card' && v.sel === 'Desk plate' && !v.openOff && await page.evaluate(() => document.getElementById('inp-wm-name').value === ''), v.sel);
  check('the note reads its pattern out', /Locked: Desk plate - 250 x 220 x 5 mm, \d+ slots 5\.1 x 15\.1 every 10 across and 20 up, 4 screws/.test(v.note), v.note);
  await page.evaluate(() => nsoWallPlate.setSpec({ w: 300, h: 200 }));
  const after = await page.evaluate(() => ({ locked: nsoWallMount.pattern().pattern.w, card: nsoWallPlate.spec().w }));
  check('changing the Plate part to 300 wide leaves the locked plate 250', after.locked === 250 && after.card === 300, JSON.stringify(after));
  await page.click('#btn-wm-save');
  v = await view(page);
  check('saving with no name: "Plate", locked', v.n === 2 && v.locked.name === 'Plate' && v.locked.pattern.w === 300);

  console.log('3. Import 3MF');
  const made = await page.evaluate(async () => {
    const wasm = await NSO_CSG.load();
    const mk = async (soup, name) => { const verts = Array.from(soup), tris = verts.slice(0, soup.length / 3).map((_, i) => i); return Array.from((await NSO3MF.build3MF({ objects: [{ name, vertices: verts, triangles: tris }], plateName: 'x' })).bytes); };
    const r = NSO_WallPlate.make(wasm, { w: 250, h: 220, thick: 5, edge: 'round', body: 'shell', face: 1.5, holes: { w: 5.1, l: 15.1, px: 32, py: 23, layout: 'stagger' }, screws: { inset: 8, standoff: 5 } });
    const m = wasm.Manifold.cube([40, 40, 40]).getMesh(), cube = new Float32Array(m.triVerts.length * 3);
    for (let i = 0; i < m.triVerts.length; i++) for (let k = 0; k < 3; k++) cube[i * 3 + k] = m.vertProperties[m.triVerts[i] * m.numProp + k];
    window.__plate3mf = new Uint8Array(await mk(r.parts[0].soup, 'Wall plate 1'));
    window.__block3mf = new Uint8Array(await mk(cube, 'Block'));
    return { slots: r.info.slots, bytes: window.__plate3mf.length };
  });
  /* through the real file input, as a click on Import 3MF does */
  const bytes = await page.evaluate(() => Array.from(window.__plate3mf));
  await page.setInputFiles('#file-wm-plate', { name: 'printed_plate.3mf', mimeType: 'model/3mf', buffer: Buffer.from(bytes) });
  await page.waitForFunction(() => nsoWallMount.plates().length === 3, null, { timeout: 60000 });
  v = await view(page);
  const lp = v.locked.pattern;
  check('read, measured, saved under the file\'s name and locked', v.locked.name === 'printed_plate' && v.locked.kind === 'measured' && v.sel === 'printed_plate (measured)', v.sel);
  check('measured off the mesh: 250 x 220 x 5, slot 5.1 x 15.1, 32 x 23 staggered, all ' + made.slots + ' slots', lp.w === 250 && lp.h === 220 && lp.thick === 5 && Math.abs(lp.slot.w - 5.1) < 0.011 && Math.abs(lp.slot.l - 15.1) < 0.011 && lp.px === 32 && lp.py === 23 && lp.layout === 'stagger' && lp.slots.length === made.slots, JSON.stringify(lp.slot) + ' ' + lp.slots.length);
  check('its screws 8 in and 204 apart, 5 mm posts', lp.screws.length === 4 && lp.inset === 8 && lp.rows === 204 && lp.standoff === 5);
  check('the note says so', /Locked: printed_plate - 250 x 220 x 5 mm, \d+ slots 5\.1 x 15\.1 every 32 across and 23 up, staggered/.test(v.note) && !v.bad, v.note);
  const blk = await page.evaluate(() => nsoWallMount.importPlate('block.3mf', window.__block3mf));
  v = await view(page);
  check('a block is refused in words, nothing saved, the lock stays', !blk.ok && /does not look like a plate/.test(v.note) && v.bad && v.n === 3 && v.locked.name === 'printed_plate', v.note);
  const junk = await page.evaluate(() => nsoWallMount.importPlate('junk.3mf', new Uint8Array([1, 2, 3, 4])));
  check('a file that is no 3MF is refused in words', !junk.ok && /could not be read/.test((await view(page)).note), (await view(page)).note);

  console.log('4. Fit the plate fits the locked plate');
  await page.click('#wm-part-row [data-part="strip"]');
  await page.evaluate(() => { nsoWallStrip.setSpec({ holes: { pitch: 20, spread: 30 } }); });
  const fit = await page.evaluate(() => { const f = nsoWallStrip.fitPlate(); return { f, h: nsoWallStrip.spec().holes, p: nsoWallStrip.spec().plate, across: nsoWallStrip.spec().rail.across, note: nsoWallStrip.state().fitNote, card: nsoWallPlate.spec().w }; });
  check('pitch 17, spread 17, strips 251 apart - the locked 250 plate, though the Plate part is 300 wide', fit.f.ok && fit.h.pitch === 17 && fit.h.spread === 17 && fit.across === 251 && fit.card === 300, JSON.stringify(fit.h));
  check('the plate\'s 5 thick, 5 mm posts, 8 inset, 204 rows; the note names the locked plate', fit.p.thick === 5 && fit.p.standoff === 5 && fit.p.inset === 8 && fit.p.rows === 204 && /the locked plate, printed_plate \(250 x 220\)/.test(fit.note), fit.note);

  console.log('5. Open in card');
  await page.click('#btn-wm-open');
  const op = await page.evaluate(() => ({ part: nsoWallMount.part(), s: nsoWallPlate.spec(), note: document.getElementById('wm-lock-note').textContent, plateOpen: nsoWallPlate.state().open }));
  check('the Plate part is picked and set to the measured plate', op.part === 'plate' && op.plateOpen && op.s.w === 250 && op.s.h === 220 && op.s.holes.px === 32 && op.s.holes.py === 23 && op.s.holes.layout === 'stagger' && op.s.screws.inset === 8 && op.s.screws.standoff === 5, JSON.stringify(op.s.holes));
  check('and the note says the card lays the same slots', new RegExp('the card lays the same ' + made.slots + ' slots').test(op.note), op.note);

  console.log('6. the list, Delete, a reload');
  await page.selectOption('#sel-wm-plate', { label: 'Desk plate' });
  v = await view(page);
  check('picking Desk plate locks it', v.locked.name === 'Desk plate' && /Locked: Desk plate/.test(v.note));
  await page.selectOption('#sel-wm-plate', '');
  v = await view(page);
  check('picking None unlocks: pattern() follows the Plate part again', !v.locked && /No plate locked/.test(v.note) && v.openOff && await page.evaluate(() => nsoWallMount.pattern().locked === false));
  await page.selectOption('#sel-wm-plate', { label: 'Plate' });
  await page.click('#btn-wm-del');
  v = await view(page);
  check('Delete takes the locked one out of the list', v.n === 2 && !v.locked && v.opts.join('|') === 'None - follow the Plate part|Desk plate|printed_plate (measured)', v.opts.join('|'));
  await page.selectOption('#sel-wm-plate', { label: 'printed_plate (measured)' });
  await page.reload();
  await boot(page);
  await page.evaluate(() => { document.getElementById('menu-wallmount').open = true; });
  v = await view(page);
  check('after a reload the two plates are still there and printed_plate is still locked', v.n === 2 && v.locked && v.locked.name === 'printed_plate' && v.sel === 'printed_plate (measured)' && /Locked: printed_plate/.test(v.note), v.sel);
}).then(() => {
  console.log(fails ? '\nFAIL: ' + fails + ' gate(s)' : '\nall gates held');
  process.exit(fails ? 1 : 0);
}).catch(err => { console.error(err); process.exit(1); });
