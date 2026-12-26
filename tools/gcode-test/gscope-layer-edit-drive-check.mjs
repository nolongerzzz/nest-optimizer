#!/usr/bin/env node
/**
 * nest-optimizer / tools/gcode-test / gscope-layer-edit-drive-check.mjs
 *
 * G-scope's LAYER EDIT (the owner, 2026-12-19: "turn a layer of solid infill into sparse infill, or change the direction of line path of
 * a layer, so I can experiment" - in the main card, not preview). Driven through the real app in headless Chromium on a box sliced by
 * the Print card:
 *
 *   1  Preview shows no Layer edit; All G-scope tools does, on the plate's slice.
 *   2  The slider on layers 2 - 3 (solid infill as sliced), All sparse at 30 %, Apply and slice: the plate is sliced again, G-scope
 *      comes back in full mode on layers 2 - 3, and they are sparse infill now; layer 4 is as it was. The edit is listed, the Print
 *      card says so, and its settings hold it (nso_layer_edits in the slice).
 *   3  Top layer, lines 90 deg: the top layer's solid lines all run at 90 deg (they ran one other way).
 *   4  The first edit's remove slices again without it; Clear all takes the rest - layers 2 - 3 solid again.
 *
 * Usage: node tools/gcode-test/gscope-layer-edit-drive-check.mjs
 */
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { serveRoot, routeCdn, mkCheck, launchOpts, ROOT } from '../cth-test/browser-lib.mjs';

const check = mkCheck();
const served = await serveRoot();
const browser = await chromium.launch(launchOpts());
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
routeCdn(page);
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(served.base + '/index.html', { waitUntil: 'load' });
await page.waitForFunction('window.state && window.state.ready', null, { timeout: 30000 });
const bytes = Array.from(await readFile(join(ROOT, 'library/box_closed.stl')));
await page.evaluate((b) => handleFiles([new File([new Uint8Array(b)], 'box.stl')]), bytes);
await page.waitForFunction(() => state.models.length === 1);
await page.click('#menu-supports > summary'); await page.waitForTimeout(400);
await page.evaluate(() => document.getElementById('btn-sup-slice').click());
await page.waitForFunction(() => { const M = window.NSO_MICROSCOPE, d = M.isOpen() && M.getDoc(); return d && d.kind === 'toolpath' && M.previewMode(); }, null, { timeout: 180000 });

/** Infill features drawn at each Z, with each one's long lines' angles (deg, 0-179). */
const fill = (zs) => page.evaluate((zs) => {
  const d = window.NSO_MICROSCOPE.getDoc(), o = {};
  zs.forEach((z) => {
    const f = {};
    d.segments.filter((s) => Math.abs(s.z - z) < 1e-3 && /infill|surface/i.test(s.feature)).forEach((s) => {
      const e = f[s.feature] = f[s.feature] || { n: 0, angles: [] };
      e.n++;
      if (Math.hypot(s.x1 - s.x0, s.y1 - s.y0) > 3) { const a = Math.round(((Math.atan2(s.y1 - s.y0, s.x1 - s.x0) * 180 / Math.PI) + 360) % 180); if (e.angles.indexOf(a) < 0) e.angles.push(a); }
    });
    o[z] = f;
  });
  return o;
}, zs);
const settled = () => page.waitForFunction(() => !window.NSO_MICROSCOPE.layerEdit().busy && window.NSO_Print.card.fresh() && (window.NSO_MICROSCOPE.getDoc() || {}).kind === 'toolpath', null, { timeout: 180000 })
  .then(() => page.waitForTimeout(500));
const shown = (id) => page.evaluate((id) => { const e = document.getElementById(id); return !!e && !!e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'; }, id);

console.log('\n--- 1. preview: none; All G-scope tools: Layer edit ---');
check('Preview mode shows no Layer edit', await shown('ms-ledit-toggle'), false);
await page.click('#ms-pv-tools'); await page.waitForTimeout(400);
check('All G-scope tools: the main card has Layer edit, on the plate\'s slice', [await shown('ms-ledit-toggle'), await page.evaluate(() => window.NSO_MICROSCOPE.layerEdit().onCardSlice)], [true, true]);
const top = await page.evaluate(() => window.NSO_MICROSCOPE.zRange().steps - 1), topZ = await page.evaluate((t) => window.NSO_MICROSCOPE.getDoc().zLevels[t], top);
const before = await fill([0.4, 0.6, 0.8, topZ]);
/** The angles of a layer's long infill lines, all features together. */
const angles = (L) => [...new Set(Object.values(L).flatMap((e) => e.angles))].sort((x, y) => x - y);
const topAs = angles(before[topZ]);
check('as sliced: layers 2 - 3 solid infill, layer 4 sparse, the top layer\'s lines one way, not 90 deg (' + topAs + ')',
  [Object.keys(before[0.4]), Object.keys(before[0.6]), Object.keys(before[0.8]), topAs.length, topAs.indexOf(90) < 0],
  [['Internal solid infill'], ['Internal solid infill'], ['Sparse infill'], 1, true]);

console.log('\n--- 2. layers 2 - 3 all sparse at 30 % ---');
await page.click('#ms-ledit-toggle');
await page.evaluate(() => window.NSO_MICROSCOPE.setZRange(1, 2));
check('Apply waits for a change', await page.isDisabled('#ms-ledit-apply'), true);
await page.selectOption('#ms-ledit-fill', 'sparse');
await page.fill('#ms-ledit-density', '30');
check('...the box reads the slider\'s layers and holds the edit', [await page.textContent('#ms-ledit-layers'), await page.evaluate(() => window.NSO_MICROSCOPE.layerEdit().draft), await page.isDisabled('#ms-ledit-apply')],
  ['Layers 2 - 3, Z 0.40 - 0.60 - move the layer slider to choose', { fromZ: 0.4, toZ: 0.6, fill: 'sparse', density: 30, angleDeg: null }, false]);
await page.click('#ms-ledit-apply');
await settled();
const a1 = await fill([0.4, 0.6, 0.8]);
const st1 = await page.evaluate(() => ({ zr: [window.NSO_MICROSCOPE.zRange().lo, window.NSO_MICROSCOPE.zRange().hi], preview: window.NSO_MICROSCOPE.previewMode(),
  edits: window.NSO_Print.card.layerEdits(), sig: window.NSO_Print.card.state().result && !!window.NSO_Print.card.state().result.ok, card: document.getElementById('slice-profile').textContent,
  rows: document.querySelectorAll('#ms-ledit-list .ms-ledit-item').length }));
check('Apply and slice: sliced again, G-scope back in full mode on layers 2 - 3', [st1.sig, st1.preview, st1.zr], [true, false, [1, 2]]);
check('...layers 2 - 3 are sparse infill now (twice layer 4\'s lines: 30 % against 15 %); layer 4 as it was',
  [Object.keys(a1[0.4]), Object.keys(a1[0.6]), a1[0.4]['Sparse infill'].n > 1.5 * a1[0.8]['Sparse infill'].n, a1[0.8]['Sparse infill'].n === before[0.8]['Sparse infill'].n],
  [['Sparse infill'], ['Sparse infill'], true, true]);
check('...the edit is listed, and the Print card holds it and says so', [st1.rows, st1.edits, /1 layer edit \(G-scope\)/.test(st1.card)],
  [1, [{ fromZ: 0.4, toZ: 0.6, fill: 'sparse', density: 30, angleDeg: null, startAt: null, waveFrom: null, speedPct: null, feature: null, flowPct: null, sparsePattern: null, solidPattern: null, widthMm: null }], true]);

console.log('\n--- 3. the top layer, lines at 90 deg ---');
await page.evaluate(() => window.NSO_MICROSCOPE.setZRange(0, 99999));
await page.click('#ms-ledit-top');
await page.selectOption('#ms-ledit-fill', ''); await page.fill('#ms-ledit-density', ''); await page.selectOption('#ms-ledit-angle', '90');
await page.click('#ms-ledit-apply');
await settled();
const a2 = await fill([topZ, 0.4]);
check('the top layer\'s solid lines all run at 90 deg now; layers 2 - 3 still sparse',
  [angles(a2[topZ]), Object.keys(a2[0.4])], [[90], ['Sparse infill']]);
check('...two edits listed, the card says 2', [await page.evaluate(() => document.querySelectorAll('#ms-ledit-list .ms-ledit-item').length), /2 layer edits/.test(await page.textContent('#slice-profile'))], [2, true]);

console.log('\n--- 4. remove one, clear all ---');
await page.click('#ms-ledit-list .ms-ledit-item button');
await settled();
const a3 = await fill([0.4, topZ]);
check('the first edit\'s remove: sliced without it - layers 2 - 3 solid again, the top layer still at 90',
  [Object.keys(a3[0.4]), angles(a3[topZ]), await page.evaluate(() => window.NSO_Print.card.layerEdits().length)],
  [['Internal solid infill'], [90], 1]);
await page.click('#ms-ledit-clear');
await settled();
const a4 = await fill([topZ]);
check('Clear all: no edits, the top layer\'s lines as sliced again, the card says none',
  [await page.evaluate(() => window.NSO_Print.card.layerEdits().length), angles(a4[topZ]), /layer edit/.test(await page.textContent('#slice-profile'))],
  [0, topAs, false]);

console.log('\n--- 5. layer 4: fill starts at a picked point, half speed ---');
/** The first sparse line of a layer: where it starts; and its feed rates. */
const firstFill = (z) => page.evaluate((z) => {
  const s = window.NSO_MICROSCOPE.getDoc().segments.filter((q) => Math.abs(q.z - z) < 1e-3 && q.feature === 'Sparse infill');
  return s.length ? { at: [s[0].x0, s[0].y0], f: Math.max(...s.map((q) => q.mv.f || 0)) } : null;
}, z);
await page.evaluate(() => window.NSO_MICROSCOPE.setZRange(3, 3));
await page.waitForTimeout(300);
const f0 = await firstFill(0.8);
const corner = await page.evaluate(() => { const d = window.NSO_MICROSCOPE.getDoc(), s = d.segments.filter((q) => Math.abs(q.z - 0.8) < 1e-3 && q.feature === 'Sparse infill');
  const xs = s.flatMap((q) => [q.x0, q.x1]), ys = s.flatMap((q) => [q.y0, q.y1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; });
/* the corner of layer 4's sparse infill furthest from where it starts now */
const want = [[corner[0], corner[1]], [corner[2], corner[1]], [corner[0], corner[3]], [corner[2], corner[3]]]
  .sort((p, q) => Math.hypot(q[0] - f0.at[0], q[1] - f0.at[1]) - Math.hypot(p[0] - f0.at[0], p[1] - f0.at[1]))[0];
await page.click('#ms-ledit-top');
await page.click('#ms-ledit-pick');
check('Pick on layer: armed, the read says to click', [await page.evaluate(() => window.NSO_MICROSCOPE.layerEdit().picking), await page.textContent('#ms-ledit-start-read')], [true, 'Click where the infill should begin (Esc: never mind).']);
const sp = await page.evaluate((w) => window.NSO_MICROSCOPE.layerEditScreen(w[0], w[1]), want);
await page.mouse.click(sp[0], sp[1]);
await page.waitForTimeout(200);
const le5 = await page.evaluate(() => window.NSO_MICROSCOPE.layerEdit());
check('...a click on the layer sets the start point there (within 0.5 mm), the green ball shows, the pick disarms',
  [le5.picking, !!le5.startAt && Math.hypot(le5.startAt[0] - want[0], le5.startAt[1] - want[1]) < 0.5, le5.mark, await page.isVisible('#ms-ledit-unpick')], [false, true, true, true]);
await page.fill('#ms-ledit-speed', '50');
await page.click('#ms-ledit-apply');
await settled();
const f1 = await firstFill(0.8), f2 = await firstFill(1.0);
check('sliced: layer 4\'s sparse infill starts by the picked corner now (it started ' + f0.at.map((v) => v.toFixed(1)) + ', now ' + f1.at.map((v) => v.toFixed(1)) + ')',
  Math.hypot(f1.at[0] - want[0], f1.at[1] - want[1]) < Math.hypot(f0.at[0] - want[0], f0.at[1] - want[1]) / 2, true);
check('...at half its speed (' + f0.f + ' -> ' + f1.f + '); layer 5 as fast as before (' + f2.f + ')', [f1.f > 0 && f1.f < 0.6 * f0.f, f2.f >= 0.95 * f0.f], [true, true]);
check('...the edit lists both; the start point is cleared for the next edit, the ball gone',
  [/fill starts near/.test(await page.textContent('#ms-ledit-list')) && /speed 50 %/.test(await page.textContent('#ms-ledit-list')), await page.evaluate(() => window.NSO_MICROSCOPE.layerEdit().startAt), await page.evaluate(() => window.NSO_MICROSCOPE.layerEdit().mark)],
  [true, null, false]);
await page.click('#ms-ledit-clear');
await settled();

console.log('\n--- 6. Waves start: a point picked on the layer ---');
await page.click('#ms-ledit-wave-pick');
check('Waves start, Pick on layer: armed for the waves (the fill\'s pick is not), the read says to click',
  [await page.evaluate(() => window.NSO_MICROSCOPE.layerEdit().pickingWhat), await page.getAttribute('#ms-ledit-pick', 'aria-pressed'), await page.textContent('#ms-ledit-wave-read')],
  ['wave', 'false', 'Click on the pillar where the waves should begin (Esc: never mind).']);
await page.mouse.click(sp[0], sp[1]);
await page.waitForTimeout(200);
const le6 = await page.evaluate(() => window.NSO_MICROSCOPE.layerEdit());
check('...a click sets the point (within 0.5 mm): a pink ball, no green one, the edit in the box carries it; the x forgets it',
  [le6.picking, !!le6.waveFrom && Math.hypot(le6.waveFrom[0] - want[0], le6.waveFrom[1] - want[1]) < 0.5, le6.waveMark, le6.mark, !!(le6.draft && le6.draft.waveFrom) && !le6.draft.startAt,
    await page.click('#ms-ledit-wave-unpick').then(() => page.evaluate(() => { const l = window.NSO_MICROSCOPE.layerEdit(); return [l.waveFrom, l.waveMark, !!(l.draft && l.draft.waveFrom)]; }))],
  [false, true, true, false, true, [null, false, false]]);

console.log('\n--- 7. the way back to the Preview ---');
check('the full tools on the plate\'s slice have Back to Preview', await page.isVisible('#ms-to-preview'), true);
await page.click('#ms-to-preview');
await page.waitForTimeout(400);
check('...it is the Preview again: its card with Back to Print card, no Layer edit, no Back to Preview',
  [await page.evaluate(() => window.NSO_MICROSCOPE.previewMode()), await page.isVisible('#ms-pv-tools'), await page.isVisible('#ms-ledit-toggle'), await page.isVisible('#ms-to-preview')], [true, true, false, false]);

check('no page errors', errors, []);

await browser.close();
served.srv.close();
process.exit(check.report() ? 1 : 0);
