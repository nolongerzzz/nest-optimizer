#!/usr/bin/env node
/* Wall mount, the real card in the app (tools/nso_app_harness.js) - the part picker and the strip system's parts:
     node tools/nso_wallstrip_drive_check.js        exit 0 = every gate held
     WALLSTRIP_SHOTS=/some/dir node ...              also writes screenshots there

   1. WALL MOUNT is a button in the left column between SCULPT and ASSEMBLE; it is no longer in Generate. It opens on Plate
      (the plate's panel and preview); the part tiles
   2. picking a part shows that part's fields and previews that part alone: Strip 2 pieces, Foot 1, Bracket 1, Rail 1; the
      plate's panel shuts and its preview goes. Back on Plate the plate's preview returns
   3. the fields drive it: Foot off - the Foot part says so, the strip runs from the floor and Tab below is free to set;
      A1 mini cuts the strip in 3
   4. Fit the plate reads the Plate part's plate (a 300 x 200 one, 6 thick, screws 10 in, 7 mm posts) and sets Pitch,
      Spread, the plate's numbers and the rail's Across
   5. Add foot drops one piece (the foot, 56 tall on its back), Count 3 drops three; Add set drops all five parts; one Undo
      takes each lot away
   5b. Print Shoe on the Foot part: Add foot drops the TPU shoe alone, 7 tall
   6. shutting the card takes the preview away */
'use strict';

const fs = require('fs');
const { withApp } = require('./nso_app_harness');

let fails = 0;
const check = (name, cond, detail) => {
  console.log('  ' + (cond ? 'ok   ' : 'FAIL ') + name + (detail ? ' - ' + detail : ''));
  if (!cond) fails++;
};
const SHOTS = process.env.WALLSTRIP_SHOTS || null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: SHOTS + '/' + name + '.png' }); };
const ST = page => page.evaluate(() => nsoWallStrip.state());
const ready = page => page.waitForFunction(() => { const s = nsoWallStrip.state(); return s.last && s.last.part === s.part && !document.getElementById('ws-readout').textContent.startsWith('Building'); }, null, { timeout: 90000 });
const pick = async (page, part) => { await page.click('#wm-part-row [data-part="' + part + '"]'); if (part !== 'plate') await ready(page); };
const pieces = page => page.evaluate(() => state.placed.length);
const setField = (page, id, v) => page.evaluate(([i, val]) => { const el = document.getElementById(i); if (el.type === 'checkbox') el.checked = val; else el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); }, [id, v]);
const shown = (page, part) => page.evaluate(p => [...document.querySelectorAll('#menu-wallstrip [data-ws-part]')].filter(el => !el.hidden).map(el => el.getAttribute('data-ws-part')).join() === p, part);

withApp(async (page) => {
  await page.evaluate(() => { try { ['nso.wallstrip.v3', 'nso.wallplate.v1', 'nso.wallmount.part.v1', 'nso.wallmount.plates.v1'].forEach(k => localStorage.removeItem(k)); } catch (e) { /* none */ } });
  await page.reload();
  await page.waitForFunction(() => window.nsoWallMount && window.nsoWallStrip && window.nsoWallPlate && typeof state !== 'undefined', null, { timeout: 90000 });

  console.log('1. the card');
  const card = await page.evaluate(() => {
    const m = document.getElementById('menu-wallmount'), col = [...document.querySelectorAll('.vp-col-menu')].map(d => d.id), i = col.indexOf('menu-wallmount');
    return { before: col[i - 1], after: col[i + 1], label: m.querySelector('summary').textContent.trim(), inGen: !!document.querySelector('#menu-gen #menu-wallplate, #menu-gen #menu-wallstrip'),
      holds: !!m.querySelector('#menu-wallplate') && !!m.querySelector('#menu-wallstrip'), tiles: [...document.querySelectorAll('#wm-part-row .fs-tile')].map(b => b.getAttribute('data-part')).join() };
  });
  check('WALL MOUNT sits between SCULPT and ASSEMBLE', card.before === 'menu-sculpt' && card.after === 'menu-assemble' && card.label === 'Wall mount', JSON.stringify(card));
  check('it holds the plate and the strip parts; neither is in Generate any more', card.holds && !card.inGen);
  check('the part tiles start plate, strip, foot, bracket, rail', card.tiles.indexOf('plate,strip,foot,bracket,rail') === 0, card.tiles);
  await page.evaluate(() => { document.getElementById('menu-wallmount').open = true; });
  await page.waitForFunction(() => nsoWallPlate.state().ok, null, { timeout: 90000 });
  let v = await page.evaluate(() => ({ part: nsoWallMount.part(), plate: nsoWallPlate.state(), strip: nsoWallStrip.state().open, pressed: document.querySelector('#wm-part-row [aria-pressed="true"]').getAttribute('data-part') }));
  check('it opens on Plate: the plate\'s panel and preview, the strip panel shut', v.part === 'plate' && v.pressed === 'plate' && v.plate.open && v.plate.ghosts >= 1 && !v.strip, JSON.stringify({ part: v.part, ghosts: v.plate.ghosts }));
  await shot(page, '1-plate');

  console.log('2. picking a part');
  const want = { strip: 2, foot: 1, bracket: 1, rail: 1 };
  for (const part of Object.keys(want)) {
    await pick(page, part);
    const st = await ST(page), only = await shown(page, part), label = await page.evaluate(() => document.getElementById('btn-ws-add').textContent);
    check(part + ': its fields alone, ' + want[part] + ' piece(s) previewed, the button says Add ' + part, st.open && st.ok && st.ghosts === want[part] && only && label === 'Add ' + part, JSON.stringify({ ghosts: st.ghosts, only, label }));
    await shot(page, '2-' + part);
  }
  check('the plate\'s panel is shut and its preview gone', await page.evaluate(() => !nsoWallPlate.state().open && nsoWallPlate.state().ghosts === 0));
  await pick(page, 'bracket');
  const brText = await page.evaluate(() => document.getElementById('ws-readout').textContent);
  check('the bracket says where its heel screws go', /2 heel screws through the plates at 247.5 mm/.test(brText), brText);
  await pick(page, 'plate');
  await page.waitForFunction(() => nsoWallPlate.state().ghosts >= 1, null, { timeout: 90000 });
  check('back on Plate the plate\'s preview returns and the strip\'s is gone', await page.evaluate(() => nsoWallPlate.state().open && !nsoWallStrip.state().open && nsoWallStrip.state().ghosts === 0));

  console.log('3. the fields');
  await pick(page, 'foot');
  await setField(page, 'chk-ws-foot', false);
  await ready(page);
  let st = await ST(page);
  check('Foot off: the Foot part says so, nothing to add', !st.ok && st.ghosts === 0 && /does not stand on a foot/.test(st.last.reason || '') && await page.evaluate(() => document.getElementById('btn-ws-add').disabled && document.getElementById('ws-row-foot').hidden), st.last.reason);
  await pick(page, 'strip');
  const ends = await page.evaluate(() => ({ tabFree: !document.getElementById('chk-ws-tab').disabled, base: nsoWallStrip.plan().base, tongue: nsoWallStrip.plan().segs[0].tongue }));
  check('the strip now runs from the floor with a plain end, and Tab below is free to set', ends.tabFree && ends.base === 0 && !ends.tongue, JSON.stringify(ends));
  await setField(page, 'chk-ws-tab', true);
  await ready(page);
  check('Tab below gives it the tab', await page.evaluate(() => nsoWallStrip.plan().segs[0].tongue));
  await setField(page, 'chk-ws-foot', true);   // hidden with the Foot part, but the field is the same one
  await ready(page);
  check('Foot back on: the tab is forced and locked', await page.evaluate(() => document.getElementById('chk-ws-tab').disabled && document.getElementById('chk-ws-tab').checked && nsoWallStrip.plan().base === 48));
  await page.evaluate(() => { const el = document.getElementById('sel-ws-bed'); el.value = 'a1mini'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await ready(page);
  st = await ST(page);
  check('A1 mini: the strip in 3 pieces', st.ok && st.ghosts === 3 && st.last.info.pieces === 3, JSON.stringify(st.last.info));
  await shot(page, '3-a1mini');

  console.log('4. Fit the plate');
  await page.evaluate(() => nsoWallPlate.setSpec({ w: 300, h: 200, thick: 6, screws: { inset: 10, standoff: 7 } }));
  const fit = await page.evaluate(() => nsoWallStrip.fitPlate());
  await ready(page);
  const sp = await page.evaluate(() => ({ h: nsoWallStrip.spec().holes, p: nsoWallStrip.spec().plate, across: nsoWallStrip.spec().rail.across, note: nsoWallStrip.state().fitNote, shown: !document.getElementById('ws-fit-note').hidden }));
  check('pitch 22.5 (180 between the rows is 8 of them; plates stack every 202.5), spread 21, strips 301 apart', fit.ok && sp.h.pitch === 22.5 && fit.up === 202.5 && sp.h.spread === 21 && fit.across === 301, JSON.stringify(fit));
  check('the plate is 6 thick on 7 mm posts, screws 10 in and 180 apart; the rail is for strips 301 apart', sp.p.thick === 6 && sp.p.standoff === 7 && sp.p.inset === 10 && sp.p.rows === 180 && sp.across === 301, JSON.stringify(sp.p) + ' ' + sp.across);
  check('and says so under the fields', sp.shown && /301 mm apart/.test(sp.note), sp.note);

  console.log('5. Add part, Count, Add set, Undo');
  await page.evaluate(() => nsoWallStrip.setSpec({}));
  await pick(page, 'foot');
  const before = await pieces(page);
  await page.click('#btn-ws-add');
  await page.waitForFunction(n => state.placed.length === n + 1, before, { timeout: 60000 });
  const one = await page.evaluate(() => { const m = state.models[state.models.length - 1]; return { name: m.name, y: m.size && m.size.y }; });
  check('Add foot drops one piece: Foot 1, 56 tall on its back', one.name === 'Foot 1' && Math.abs(one.y - 56) < 0.01, JSON.stringify(one));
  await page.evaluate(() => undoLast());
  await page.waitForTimeout(300);
  check('Undo takes it away', (await pieces(page)) === before);
  await setField(page, 'inp-ws-count', '3');
  await ready(page);
  const r3 = await page.evaluate(() => nsoWallStrip.add());
  await page.waitForTimeout(300);
  check('Count 3 drops three feet', r3.ok && (await pieces(page)) === before + 3, JSON.stringify(r3.names || r3.reason));
  await page.evaluate(() => undoLast());
  await page.waitForTimeout(300);
  check('one Undo takes all 3', (await pieces(page)) === before);
  await setField(page, 'inp-ws-count', '1');
  await ready(page);
  await page.click('#btn-ws-addset');
  await page.waitForFunction(n => state.placed.length === n + 5, before, { timeout: 60000 });
  const sizes = await page.evaluate(n => state.models.slice(-n).map(m => ({ name: m.name, y: +(m.size && m.size.y).toFixed(2) })), 5);
  /* the rail is made for the plate the card fits (a pad and tabs: it lies on its back, taller than the strip's 16) */
  check('Add set drops the five: foot 56, strip base and top 16, bracket 28 on its side, the rail made for the plate on its back', sizes.slice(0, 4).map(s => s.y).join() === '56,16,16,28' && sizes[4].y > 16 && /^Foot/.test(sizes[0].name) && /^Shelf bracket/.test(sizes[3].name) && /^Header rail/.test(sizes[4].name), JSON.stringify(sizes));
  await shot(page, '5-set');
  await page.evaluate(() => undoLast());
  await page.waitForTimeout(300);
  check('one Undo takes the set away', (await pieces(page)) === before);

  console.log('5b. the TPU shoe');
  await pick(page, 'foot');
  await page.evaluate(() => { const el = document.getElementById('sel-ws-footmake'); el.value = 'shoe'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForFunction(() => /TPU shoe/.test(document.getElementById('ws-readout').textContent), null, { timeout: 90000 });
  check('Print Shoe: the readout says how it goes under the foot', /open on the wall side/.test(await page.evaluate(() => document.getElementById('ws-readout').textContent)));
  await page.click('#btn-ws-add');
  await page.waitForFunction(n => state.placed.length === n + 1, before, { timeout: 60000 });
  check('Add foot drops the shoe alone: 7 tall, flat', await page.evaluate(() => { const m = state.models[state.models.length - 1]; return /^Foot shoe/.test(m.name) && Math.abs(m.size.y - 7) < 0.01; }), await page.evaluate(() => state.models[state.models.length - 1].name));
  await page.evaluate(() => undoLast());
  await page.evaluate(() => { const el = document.getElementById('sel-ws-footmake'); el.value = 'foot'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await ready(page);

  console.log('6. shutting the card');
  await page.evaluate(() => { document.getElementById('menu-wallmount').open = false; });
  await page.waitForTimeout(300);
  check('the preview goes with it', await page.evaluate(() => !nsoWallStrip.state().open && nsoWallStrip.state().ghosts === 0 && nsoPiecePreview.state().count === 0));
}).then(() => {
  console.log(fails ? '\nFAIL: ' + fails + ' gate(s)' : '\nall gates held');
  process.exit(fails ? 1 : 0);
}).catch(err => { console.error(err); process.exit(1); });
