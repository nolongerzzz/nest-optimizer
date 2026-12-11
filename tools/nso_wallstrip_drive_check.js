#!/usr/bin/env node
/* Wall strips, the real card in the app (tools/nso_app_harness.js):
     node tools/nso_wallstrip_drive_check.js        exit 0 = every gate held
     WALLSTRIP_SHOTS=/some/dir node ...              also writes screenshots there

   1. the card is in Generate and opens on the default: a preview of 4 pieces (foot piece, top piece, bracket, rail)
   2. the fields drive it: Bracket and Rail off leave 2 pieces and hide their rows; A1 mini cuts the strip in 3
   3. Fit Wall plate reads the Wall plate card's plate (a 300 x 200 one, 6 thick, screws 10 in, 7 mm posts) and sets Pitch,
      Spread, the plate's numbers and the rail's Across
   4. Add to plate drops the pieces - the strip pieces 16 tall on their backs, the bracket 24 tall on its side, the rail
      16 - Sets 2 drops them twice; one Undo takes them all away */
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
const shot = async (page, name, sel) => {
  if (!SHOTS) return;
  if (sel) { const el = await page.$(sel); if (el) { await el.screenshot({ path: SHOTS + '/' + name + '.png' }); return; } }
  await page.screenshot({ path: SHOTS + '/' + name + '.png' });
};
const ST = page => page.evaluate(() => nsoWallStrip.state());
const ready = page => page.waitForFunction(() => { const s = nsoWallStrip.state(); return s.last && (s.ok || s.last.reason) && !document.getElementById('ws-readout').textContent.startsWith('Building'); }, null, { timeout: 90000 });
const pieces = page => page.evaluate(() => state.placed.length);
const setField = (page, id, v) => page.evaluate(([i, val]) => { const el = document.getElementById(i); if (el.type === 'checkbox') el.checked = val; else el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); }, [id, v]);

withApp(async (page) => {
  await page.evaluate(() => { try { localStorage.removeItem('nso.wallstrip.v2'); localStorage.removeItem('nso.wallplate.v1'); } catch (e) { /* none */ } });

  console.log('1. the card');
  const card = await page.evaluate(() => { const m = document.getElementById('menu-wallstrip'); return { inGen: !!m && !!m.closest('#menu-gen'), after: !!m && m.previousElementSibling && m.previousElementSibling.id }; });
  check('Wall strips is a card in Generate, after Wall plate', card.inGen && card.after === 'menu-wallplate', JSON.stringify(card));
  await page.evaluate(() => { document.getElementById('menu-gen').open = true; document.getElementById('menu-wallstrip').open = true; });
  await page.evaluate(() => nsoWallStrip.setSpec({}));
  await ready(page);
  let st = await ST(page);
  check('the default previews 4 pieces', st.ok && st.ghosts === 4, st.last && (st.last.text || st.last.reason));
  check('2 strip pieces, 48 screw points, shelf top 470 up, plates to 459.5, a rail', st.last.info && st.last.info.pieces === 2 && st.last.info.screwPoints === 48 && st.last.info.shelfTop === 470 && st.last.info.rail && st.last.info.plateTop === 459.5, JSON.stringify(st.last.info));
  await shot(page, '1-card', '#menu-wallstrip');
  await shot(page, '1-page');

  console.log('2. the fields');
  await setField(page, 'chk-ws-bracket', false);
  await setField(page, 'chk-ws-rail', false);
  await ready(page);
  st = await ST(page);
  const hidden = await page.evaluate(() => document.getElementById('ws-row-bracket').hidden && document.getElementById('ws-row-bracket2').hidden && document.getElementById('ws-row-rail').hidden);
  check('Bracket and Rail off: 2 pieces, their rows hidden', st.ok && st.ghosts === 2 && hidden, st.last.text);
  await setField(page, 'chk-ws-bracket', true);
  await page.evaluate(() => { const el = document.getElementById('sel-ws-bed'); el.value = 'a1mini'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await setField(page, 'inp-ws-arm', '160');
  await setField(page, 'inp-ws-leg', '110');
  await ready(page);
  st = await ST(page);
  check('A1 mini: the strip in 3 pieces, no warning with a 160 arm, a 110 leg and no rail', st.ok && st.last.info.pieces === 3 && st.ghosts === 4 && !st.last.warnings.length, st.last.text + ' ' + st.last.warnings.join('; '));
  await shot(page, '2-a1mini', '#ws-map-wrap');

  console.log('3. Fit Wall plate');
  await page.evaluate(() => nsoWallPlate.setSpec({ w: 300, h: 200, thick: 6, screws: { inset: 10, standoff: 7 } }));
  const fit = await page.evaluate(() => nsoWallStrip.fitPlate());
  await ready(page);
  const sp = await page.evaluate(() => ({ h: nsoWallStrip.spec().holes, p: nsoWallStrip.spec().plate, across: nsoWallStrip.spec().rail.across, note: nsoWallStrip.state().fitNote, shown: !document.getElementById('ws-fit-note').hidden }));
  check('pitch 22.5 (180 between the rows is 8 of them; plates stack every 202.5), spread 21, strips 301 apart', fit.ok && sp.h.pitch === 22.5 && fit.up === 202.5 && sp.h.spread === 21 && fit.across === 301, JSON.stringify(fit));
  check('the plate is 6 thick on 7 mm posts, screws 10 in; the rail is for strips 301 apart', sp.p.thick === 6 && sp.p.standoff === 7 && sp.p.inset === 10 && sp.across === 301, JSON.stringify(sp.p) + ' ' + sp.across);
  check('and says so under the fields', sp.shown && /301 mm apart/.test(sp.note), sp.note);

  console.log('4. Add, Sets, Undo');
  await page.evaluate(() => nsoWallStrip.setSpec({}));
  await ready(page);
  const before = await pieces(page);
  const res = await page.evaluate(() => nsoWallStrip.add());
  await page.waitForTimeout(300);
  check('Add drops 4 pieces', res.ok && (await pieces(page)) === before + 4, JSON.stringify(res.names || res.reason));
  const sizes = await page.evaluate(n => state.models.slice(-n).map(m => ({ name: m.name, y: m.size && m.size.y })), 4);
  check('strip pieces stand 56 (the foot) and 16 tall, the bracket 24, the rail 16', sizes.length === 4 && Math.abs(sizes[0].y - 56) < 0.01 && Math.abs(sizes[1].y - 16) < 0.01 && Math.abs(sizes[2].y - 24) < 0.01 && Math.abs(sizes[3].y - 16) < 0.01, JSON.stringify(sizes));
  await shot(page, '4-added');
  await page.evaluate(() => undoLast());
  await page.waitForTimeout(300);
  check('Undo takes them away', (await pieces(page)) === before);
  await setField(page, 'inp-ws-count', '2');
  await ready(page);
  const r2 = await page.evaluate(() => nsoWallStrip.add());
  await page.waitForTimeout(300);
  check('Sets 2 drops 8', r2.ok && (await pieces(page)) === before + 8, JSON.stringify(r2.names || r2.reason));
  await page.evaluate(() => undoLast());
  await page.waitForTimeout(300);
  check('one Undo takes all 8', (await pieces(page)) === before);
}).then(() => {
  console.log(fails ? '\nFAIL: ' + fails + ' gate(s)' : '\nall gates held');
  process.exit(fails ? 1 : 0);
}).catch(err => { console.error(err); process.exit(1); });
