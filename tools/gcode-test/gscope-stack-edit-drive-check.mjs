#!/usr/bin/env node
/**
 * nest-optimizer / tools/gcode-test / gscope-stack-edit-drive-check.mjs
 *
 * G-scope's STACK EDIT (the owner, 2026-12-26: "click on this green rectilinear line ... an editor window pops up, and gives me the options
 * of swapping out pattern ... speed/line width ... to customize stacks of layers"; docs/GSCOPE-STACK-EDIT.md). Driven through the real app in
 * headless Chromium on a box sliced by the Print card:
 *
 *   1  Preview has no Stack edit; All G-scope tools does. Armed, a real click on a sparse infill line opens the window on that line's
 *      type and its run of layers; Apply waits for a change.
 *   2  Gyroid, flow 85 %, speed 60 %, only Sparse infill lines, Apply: the plate is sliced again, the window stays on the stack, the run's
 *      sparse infill is another pattern at 0.85 of its extrusion and 0.6 of its speed; its walls and the layer above the run are as they were.
 *   3  The stack's edit is found again: the boxes show it, flow to 110 % and Apply CHANGES it (one edit in the plate's list, not two).
 *   4  Reset, Apply: the edit is gone and the run is as it was sliced.
 *   5  A WAVE TEST (the Calibrate card's Waves piece on the plate): a click on a wave front opens the window with the Wave test group -
 *      the Waves card's own boxes, mirrored. Spacing 0.35 -> 0.5 here is 0.5 on the card; Rebuild and slice makes the test again, the
 *      fronts are further apart (0.7 of the wave line), and the window is still open on the wave.
 *   6  THE LEVELS INSIDE A LAYER: the wave's layer holds lines at more than one height (the wave, the floors tied over it). The bar's
 *      level row shows one alone, then up to it, then all again; a layer of one height has no row.
 *
 * Usage: node tools/gcode-test/gscope-stack-edit-drive-check.mjs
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

const shown = (id) => page.evaluate((id) => { const e = document.getElementById(id); return !!e && !!e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'; }, id);
const stack = () => page.evaluate(() => window.NSO_MICROSCOPE.stackEdit());
const edits = () => page.evaluate(() => window.NSO_Print.card.layerEdits());
const settled = () => page.waitForFunction(() => !window.NSO_MICROSCOPE.layerEdit().busy && window.NSO_Print.card.fresh() && (window.NSO_MICROSCOPE.getDoc() || {}).kind === 'toolpath', null, { timeout: 180000 })
  .then(() => page.waitForTimeout(500));
/** A line type on one layer (1-based): its moves, its extrusion a mm, its speed (mm/min, by length). */
const lines = (layer, feature) => page.evaluate(([layer, feature]) => {
  const d = window.NSO_MICROSCOPE.getDoc(), o = { n: 0, len: 0, e: 0, f: 0 };
  d.segments.forEach((s) => { if (s.zi !== layer - 1 || s.feature !== feature) return; const L = Math.hypot(s.x1 - s.x0, s.y1 - s.y0); o.n++; o.len += L; o.e += s.mv.e; o.f += s.mv.f * L; });
  return o.n ? { n: o.n, ePerMm: o.e / o.len, f: o.f / o.len } : null;
}, [layer, feature]);
const near = (a, b, tol) => Math.abs(a - b) <= tol;

console.log('\n--- 1. armed, a click on a line opens the window on its stack ---');
check('Preview mode shows no Stack edit', await shown('ms-stack-toggle'), false);
await page.click('#ms-pv-tools'); await page.waitForTimeout(400);
check('All G-scope tools: the main card has Stack edit, the window is closed', [await shown('ms-stack-toggle'), await shown('ms-stack')], [true, false]);
await page.evaluate(() => window.NSO_MICROSCOPE.setZRange(0, 5)); await page.waitForTimeout(600);
await page.click('#ms-stack-toggle');
check('...armed', (await stack()).armed, true);
const pt = await page.evaluate(() => {
  const M = window.NSO_MICROSCOPE, d = M.getDoc();
  const s = d.segments.filter((s) => s.zi === 5 && s.feature === 'Sparse infill').sort((a, b) => Math.hypot(b.x1 - b.x0, b.y1 - b.y0) - Math.hypot(a.x1 - a.x0, a.y1 - a.y0))[0];
  return M.layerEditScreen((s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2);
});
await page.mouse.click(pt[0], pt[1]); await page.waitForTimeout(400);
const s1 = await stack();
const run = s1.range;
check('a click on a sparse infill line of layer 6: the window, on Sparse infill, layer 6, its run of layers (' + (run && run.map((x) => x + 1).join(' - ')) + ')',
  [await shown('ms-stack'), s1.open, s1.feature, s1.layer, !!run && run[0] <= 5 && run[1] >= 5, await page.textContent('#ms-stack-title')], [true, true, 'Sparse infill', 6, true, 'Sparse infill']);
check('...the window is whole on the screen', await page.evaluate(() => { const r = document.getElementById('ms-stack').getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }), true);
check('...Apply waits for a change', [s1.any, await page.isDisabled('#ms-stack-apply')], [false, true]);
const lo = run[0] + 1, hi = run[1] + 1;
const before = { sparse: await lines(lo, 'Sparse infill'), wall: await lines(lo, 'Inner wall'), over: await lines(hi + 2, 'Sparse infill') || await lines(hi + 2, 'Inner wall') };

console.log('\n--- 2. gyroid, flow 85 %, speed 60 %, only Sparse infill ---');
await page.selectOption('#ms-stack-sparse', 'gyroid');
await page.fill('#ms-stack-flow', '85');
await page.fill('#ms-stack-speed', '60');
const d2 = (await stack()).draft;
check('the window holds the edit', [d2.feature, d2.sparsePattern, d2.flowPct, d2.speedPct, await page.isDisabled('#ms-stack-apply')], ['Sparse infill', 'gyroid', 85, 60, false]);
await page.click('#ms-stack-apply');
await settled();
const a2 = { sparse: await lines(lo, 'Sparse infill'), wall: await lines(lo, 'Inner wall'), over: await lines(hi + 2, 'Sparse infill') || await lines(hi + 2, 'Inner wall') };
const e2 = await edits();
check('sliced again: one edit in the plate\'s list, the window still open on the stack', [e2.length, e2[0] && e2[0].sparsePattern, e2[0] && e2[0].feature, (await stack()).open, (await stack()).range], [1, 'gyroid', 'Sparse infill', true, run]);
check('the run\'s sparse infill is another pattern (' + before.sparse.n + ' -> ' + a2.sparse.n + ' moves)', a2.sparse.n > before.sparse.n * 2, true);
check('...at 0.85 of its extrusion a mm (' + before.sparse.ePerMm.toFixed(5) + ' -> ' + a2.sparse.ePerMm.toFixed(5) + ')', near(a2.sparse.ePerMm / before.sparse.ePerMm, 0.85, 0.005), true);
check('...and 0.6 of its speed (' + Math.round(before.sparse.f) + ' -> ' + Math.round(a2.sparse.f) + ' mm/min)', near(a2.sparse.f / before.sparse.f, 0.6, 0.01), true);
check('the run\'s inner walls are as they were (only Sparse infill)', [a2.wall.n, near(a2.wall.ePerMm, before.wall.ePerMm, 1e-6), near(a2.wall.f, before.wall.f, 1)], [before.wall.n, true, true]);
check('the layer two over the run is as it was', [a2.over.n, near(a2.over.ePerMm, before.over.ePerMm, 1e-6)], [before.over.n, true]);

console.log('\n--- 3. the stack\'s edit is found again and changed, not piled on ---');
check('the boxes show the stack\'s edit; the button says Change', [await page.inputValue('#ms-stack-flow'), await page.inputValue('#ms-stack-speed'), await page.inputValue('#ms-stack-sparse'), await page.textContent('#ms-stack-apply')], ['85', '60', 'gyroid', 'Change and slice']);
await page.fill('#ms-stack-flow', '110');
await page.click('#ms-stack-apply');
await settled();
const a3 = await lines(lo, 'Sparse infill'), e3 = await edits();
check('still one edit, its flow 110 %', [e3.length, e3[0] && e3[0].flowPct, e3[0] && e3[0].speedPct], [1, 110, 60]);
check('...the sparse infill at 1.1 of its extrusion a mm', near(a3.ePerMm / before.sparse.ePerMm, 1.1, 0.005), true);

console.log('\n--- 4. Reset, Apply: as sliced ---');
await page.click('#ms-stack-reset');
check('Reset empties the boxes; the button says Remove', [await page.inputValue('#ms-stack-flow'), await page.inputValue('#ms-stack-sparse'), await page.textContent('#ms-stack-apply')], ['', '', 'Remove and slice']);
await page.click('#ms-stack-apply');
await settled();
const a4 = await lines(lo, 'Sparse infill');
check('no edits left; the run\'s sparse infill as it was sliced', [(await edits()).length, a4.n, near(a4.ePerMm, before.sparse.ePerMm, 1e-6), near(a4.f, before.sparse.f, 1)], [0, before.sparse.n, true, true]);
await page.keyboard.press('Escape'); await page.waitForTimeout(200);
check('Escape closes the window', (await stack()).open, false);

console.log('\n--- 5. a wave test: the Waves card\'s levers in the window ---');
await page.click('#ms-btn-close').catch(() => {});
await page.evaluate(() => { if (window.NSO_MICROSCOPE.isOpen()) window.NSO_MICROSCOPE.close(); clearPlaced();
  state.plate = 'a1mini'; const ps = document.getElementById('plate-select'); if (ps) { ps.value = 'a1mini'; ps.dispatchEvent(new Event('change', { bubbles: true })); } });
await page.waitForFunction(() => window.NSO_Print.card.state().template, null, { timeout: 30000 });
await page.evaluate(() => window.NSO_Calibrate.card.mode('cal')); await page.waitForTimeout(400);      /* (the Calibrate card open: its Waves boxes hold the test's values) */
const put = await page.evaluate(() => window.NSO_Calibrate.card.putOnPlate('waves').then((r) => !!r.ok));
await page.waitForFunction(() => !window.NSO_Calibrate.card.busy(), null, { timeout: 60000 });
await page.evaluate(() => document.getElementById('btn-sup-slice').click());
await page.waitForFunction(() => { const M = window.NSO_MICROSCOPE, d = M.isOpen() && M.getDoc(); return d && d.kind === 'toolpath' && /^Wave band/.test(d.name) && M.previewMode(); }, null, { timeout: 180000 });
await page.click('#ms-pv-tools'); await page.waitForTimeout(400);
/** The wave layer (0-based: the one with the most wave line) and the length of wave line on it, mm. */
const fronts = () => page.evaluate(() => { const c = {}; window.NSO_MICROSCOPE.getDoc().segments.forEach((s) => { if (s.feature === 'Overhang wall') c[s.zi] = (c[s.zi] || 0) + Math.hypot(s.x1 - s.x0, s.y1 - s.y0); });
  const zi = +Object.keys(c).sort((a, b) => c[b] - c[a])[0]; return [zi, Math.round(c[zi])]; });
const [wz, n0] = await fronts();
await page.evaluate((z) => window.NSO_MICROSCOPE.setZRange(0, z), wz); await page.waitForTimeout(600);
await page.click('#ms-stack-toggle');
const wp = await page.evaluate((wz) => {
  const M = window.NSO_MICROSCOPE, s = M.getDoc().segments.filter((s) => s.zi === wz && s.feature === 'Overhang wall').sort((a, b) => Math.hypot(b.x1 - b.x0, b.y1 - b.y0) - Math.hypot(a.x1 - a.x0, a.y1 - a.y0));
  const m = s[Math.floor(s.length / 3)];
  return M.layerEditScreen((m.x0 + m.x1) / 2, (m.y0 + m.y1) / 2);
}, wz);
await page.mouse.click(wp[0], wp[1]); await page.waitForTimeout(400);
const w1 = await stack();
const mirror = (k) => '#ms-stack-wave-fields [data-of="cal-waves-' + k + '"]';
check('the wave test is on the plate and sliced; a click on a front opens the window with the Wave test group, on Wave', [put, w1.open, w1.feature, w1.wave, w1.waveTab, await shown('ms-stack-wave')], [true, true, 'Overhang wall', true, 'wave', true]);
check('...its rows are the Waves card\'s boxes (spacing ' + await page.inputValue('#cal-waves-spacing') + '); Rebuild waits for a change',
  [await page.inputValue(mirror('spacing')) === await page.inputValue('#cal-waves-spacing'), await page.inputValue(mirror('speed')) === await page.inputValue('#cal-waves-speed'), await page.isDisabled('#ms-stack-wave-apply')], [true, true, true]);
await page.click('#ms-stack-wave-tabs button[data-tab="floors"]');
check('Floors: the floor layers and a pattern box for each floor', [await page.locator(mirror('floors')).count(), await page.locator(mirror('floor-1')).count()], [1, 1]);
await page.click('#ms-stack-wave-tabs button[data-tab="wave"]');
await page.fill(mirror('spacing'), '0.5'); await page.keyboard.press('Tab');
check('spacing 0.5 here is 0.5 on the card; Rebuild is ready', [await page.inputValue('#cal-waves-spacing'), (await stack()).waveDirty, await page.isDisabled('#ms-stack-wave-apply')], ['0.5', true, false]);
await page.click('#ms-stack-wave-apply');
await page.waitForFunction(() => { const s = window.NSO_MICROSCOPE.stackEdit(); return !s.busy && !s.waveDirty && window.NSO_Print.card.fresh(); }, null, { timeout: 180000 });
await page.waitForTimeout(800);
const [, n1] = await fronts(), w2 = await stack();
check('rebuilt and sliced: the fronts further apart - about 0.35 / 0.5 of the wave line (' + n0 + ' -> ' + n1 + ' mm), the piece named for 0.5, the window still open on the wave', [Math.abs(n1 / n0 - 0.7) < 0.08, /0\.5 /.test(await page.evaluate(() => window.NSO_MICROSCOPE.getDoc().name)), w2.open, w2.feature, w2.wave], [true, true, true, 'Overhang wall', true]);

console.log('\n--- 6. the levels inside the wave\'s layer ---');
await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.waitForTimeout(200);
const [wz2] = await fronts();
await page.evaluate((z) => window.NSO_MICROSCOPE.setZRange(0, z), wz2); await page.waitForTimeout(600);
const levels = () => page.evaluate(() => window.NSO_MICROSCOPE.subLevels());
const l0 = await levels();
check('the wave\'s layer holds more than one level (' + l0.levels.map((l) => l.z.toFixed(2)).join(', ') + '), the lowest the wave; the row is shown, every level drawn',
  [l0.levels.length > 1, l0.levels[0].feature, l0.on, await shown('ms-lv')], [true, 'Overhang wall', false, true]);
await page.click('#ms-lv-next'); await page.waitForTimeout(500);
const l1 = await levels();
check('up from All: the lowest level alone - only its lines drawn and played (' + l1.shown + ' of ' + l0.shown + ')', [l1.on, l1.k, l1.mode, l1.shown, /^Level 1 of /.test(await page.textContent('#ms-lv-read'))], [true, 0, 'only', l0.levels[0].n, true]);
await page.click('#ms-lv-next'); await page.click('#ms-lv-upto'); await page.waitForTimeout(500);
const l2 = await levels();
check('the next level, Up to: the two lowest', [l2.k, l2.mode, l2.shown], [1, 'upto', l0.levels[0].n + l0.levels[1].n]);
await page.click('#ms-lv-all'); await page.waitForTimeout(500);
check('All: the whole layer again', [(await levels()).on, (await levels()).shown], [false, l0.shown]);
await page.evaluate((z) => window.NSO_MICROSCOPE.setZRange(0, z - 2), wz2); await page.waitForTimeout(500);
check('a layer laid at one height has no level row', [(await levels()).levels.length, await shown('ms-lv')], [1, false]);
check('no page errors', errors, []);

await browser.close();
served.srv.close();
process.exit(check.report() ? 1 : 0);
