#!/usr/bin/env node
/**
 * nest-optimizer / tools/gcode-test / gscope-slice-drive-check.mjs
 *
 * G-scope's Slice action (app-gscope-slice.js) - the Slice side of the card's
 * Normal | Slice switch (round 2c) - driven through the real app in headless
 * Chromium with real clicks.
 * (The Normal / Slice round trip itself is gscope-slice-view-drive-check.mjs.)
 *
 *   1  THE ACTION IS THERE for a mesh document - the plate, and an STL opened
 *      straight into G-scope. The card is on its Normal side: the Slice row
 *      is not shown there. G-scope SETS NOTHING (docs/PRINT-CARD.md): no
 *      settings field of its own; a file opened here is sliced at the plate's
 *      printer profile (0.4 nozzle, 0.2 layers on the A1 mini).
 *   2  A REAL CLICK SLICES THE PLATE and opens the result as a toolpath
 *      document, on the card's Slice side. It is the plate's one slice - the
 *      Print card's file, the one Preview and Export have, made with the
 *      card's settings; G-scope slices nothing of its own for the plate. The
 *      Slice row says so. A row changed on the Print card is in the next
 *      Slice (Wall loops 2 -> 3 -> 2).
 *   3  IT IS THE SAME KIND OF DOCUMENT an imported .gcode.3mf is: the same
 *      document keys, the same per-segment schema as tabletop.gcode.3mf opened
 *      through the import route, the slicer's own feature names coloured by
 *      the slicer table. An imported slice is the Slice side too, with nothing
 *      to slice and no mesh to go back to: Slice changes nothing, Normal is off.
 *      IMPORT ▾ > Read plate brings the plate back as a mesh.
 *   4  G-SCOPE'S OWN TOOLS WORK ON IT unchanged: the legend's "only" (a real
 *      click), a whole layer, Pick a line + Isolate (the API: the UI's
 *      isolate-one-move is dropped in 2c), the layer-range slider, the solid view.
 *   5  THE REPORT names the support-need region on the mushroom and none on
 *      the plain box; a non-solid piece is sliced with its chains left open.
 *   6  NOTHING IS WRITTEN: no model, no plate piece, no undo step.
 *   7  NORMAL (the switch) re-opens the plate; an STL opened into G-scope slices too.
 *   8  THE PIECE STAYS EXPORTABLE while its slice is shown, with nothing
 *      selected: Export piece as STL downloads the piece's exact triangles,
 *      Export piece to plate adds them as a new piece with one Undo step.
 *   9  A PRINTER OR FILAMENT CHANGE REACHES THE NEXT PREVIEW (a guard): on the
 *      Print card, by hand - Filament, then Nozzle, then Printer - each followed
 *      by the card's Preview (it slices first); the file G-scope then shows names the new choice
 *      (and draws a 0.6 nozzle's wider lines). The card opened after a G-scope
 *      Slice offers every nozzle (it offered 0.4 alone until 2026-12-08).
 *
 * Usage: node tools/gcode-test/gscope-slice-drive-check.mjs
 */
import { chromium } from 'playwright';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { serveRoot, routeCdn, mkCheck, launchOpts, ROOT } from '../cth-test/browser-lib.mjs';
import gscopeCards from '../nso_gscope_cards.js';        // opens the card a G-scope control lives in, before the click

const check = mkCheck();
const SHOTS = join(ROOT, 'tools', 'gscope-slice-out');

function box(lo, hi) {
  const v = [[lo[0], lo[1], lo[2]], [hi[0], lo[1], lo[2]], [hi[0], hi[1], lo[2]], [lo[0], hi[1], lo[2]],
             [lo[0], lo[1], hi[2]], [hi[0], lo[1], hi[2]], [hi[0], hi[1], hi[2]], [lo[0], hi[1], hi[2]]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4],
             [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  const o = [];
  for (const t of f) for (const i of t) o.push(...v[i]);
  return o;
}
function stl(soup) {
  const n = soup.length / 9, b = Buffer.alloc(84 + n * 50);
  b.writeUInt32LE(n, 80);
  for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) b.writeFloatLE(soup[t * 9 + k], 84 + t * 50 + 12 + k * 4);
  return Array.from(b);
}
/* A 4 mm stem under a 14 mm cap: one overhang, on the plate. And a plain block. */
const MUSHROOM = stl([...box([-2, -2, 0], [2, 2, 5]), ...box([-7, -7, 5], [7, 7, 7])]);
const PLAIN = stl(box([0, 0, 0], [10, 8, 6]));

async function frames(page) {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}
/* G-scope's own settings fields (the rows the Print card took over): none may be on the page */
function ownFields(page) {
  return page.evaluate(() => Array.from(document.querySelectorAll('#ms-main-card input, #ms-main-card select'))
    .map((el) => el.id).filter((id) => /^ms-slice-/.test(id)));
}
/* the Print card's Wall loops row, changed as a hand would (the card listens for change) */
function setCardWalls(page, v) {
  return page.evaluate((v) => { const el = document.getElementById('slice-set-walls'); el.value = String(v); el.dispatchEvent(new Event('change', { bubbles: true })); }, v);
}
async function sliced(page) {
  await page.waitForFunction(() => {
    const d = window.NSO_MICROSCOPE.getDoc();
    return !window.NSO_GSCOPE_SLICE.busy() && d && d.kind === 'toolpath' && !!d.nsoSlice;
  }, null, { timeout: 120000 });
}

async function main() {
  await mkdir(SHOTS, { recursive: true });
  const served = await serveRoot();
  const browser = await chromium.launch(launchOpts());
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  gscopeCards.install(page);
  const cdn = routeCdn(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(served.base + '/index.html', { waitUntil: 'load' });
  await page.waitForFunction('window.state && window.state.ready', null, { timeout: 30000 });
  await page.waitForFunction(() => !!window.NSO_GSCOPE_SLICE && !!window.NSO_Slicer, null, { timeout: 30000 });

  await page.evaluate(([a, b]) => handleFiles([new File([new Uint8Array(a)], 'mushroom.stl'),
    new File([new Uint8Array(b)], 'plain.stl')]), [MUSHROOM, PLAIN]);
  await page.waitForFunction(() => state.models.length === 2, null, { timeout: 30000 });
  const before = await page.evaluate(() => ({ models: state.models.length, placed: state.placed.length, undo: state.undoStack.length }));
  await page.click('#btn-microscope');

  // =======================================================================
  console.log('\n--- 1. the action is there for a mesh document ---');
  // =======================================================================
  check('the plate opened as a mesh document, the card on its Normal side',
    await page.evaluate(() => [window.NSO_MICROSCOPE.getDoc().kind, window.NSO_MICROSCOPE.cardSide(),
      document.getElementById('ms-main-card').dataset.side, window.NSO_GSCOPE_SLICE.viewMode()]),
    ['mesh', 'normal', 'normal', 'normal']);
  // round 2c: the settings are a Slice-side row of the one card (no VIEW card any more)
  check('the Slice settings row is not shown on the Normal side (it lives in the card)',
    [await page.isVisible('#ms-slice-row'),
     await page.evaluate(() => !!document.getElementById('ms-slice-row').closest('#ms-main-card'))], [false, true]);
  check('the switch\'s Slice is offered', [await page.isVisible('#ms-cam-slice'), await page.isEnabled('#ms-cam-slice'),
    await page.textContent('#ms-cam-slice')], [true, true, 'Slice']);
  const prof = await page.evaluate(() => [state.plate, window.NSO_GSCOPE_SLICE.profileDefaults()]);
  check('G-scope sets nothing: no settings field of its own in the card (the Print card has them)', await ownFields(page), []);
  check('... a file opened here slices at the plate\'s printer profile: A1 mini, 0.4 nozzle, 0.2 layers',
    prof, ['a1mini', { printer: 'a1mini', nozzle: 0.4, layer: 0.2 }]);

  // =======================================================================
  console.log('\n--- 2. a real click slices the plate ---');
  // =======================================================================
  const plateObjs = await page.evaluate(() => window.NSO_MICROSCOPE.getDoc().objects.map((o) => o.name));
  await page.click('#ms-cam-slice');
  await sliced(page);
  const doc = await page.evaluate(() => {
    const d = window.NSO_MICROSCOPE.getDoc();
    return { name: d.nsoSlice ? d.nsoSlice.name : d.name, kind: d.kind, moves: d.parsed.moves.length, layers: d.parsed.layers.length,
      assumed: d.parsed.meta.assumed, segs: d.segments.length, groups: Object.keys(d.groups).sort() };
  });
  check('the slice opened as a toolpath document (the plate\'s one slice), named for its source and the profile\'s settings',
    [doc.kind, /^Plate - NSO slice \(0\.4 mm nozzle, 0\.2 mm layers\)$/.test(doc.name)], ['toolpath', true]);
  check('... and the card is on its Slice side, the switch showing it',
    await page.evaluate(() => [window.NSO_MICROSCOPE.cardSide(), window.NSO_GSCOPE_SLICE.viewMode(),
      document.getElementById('ms-cam-slice').classList.contains('active'),
      document.getElementById('ms-cam-slice').getAttribute('aria-pressed'), document.getElementById('ms-cam-normal').disabled]),
    ['slice', 'slice', true, 'true', false]);
  check('parsed with nothing assumed', doc.assumed, false);
  /* ONE SLICE (the owner: "It needs to be one slice"): the switch opens the plate's slice - the Supports card's, the file Preview and
     Export have - and slices nothing of its own */
  const direct = await page.evaluate(async (names) => {
    const d = window.NSO_MICROSCOPE.getDoc(), P = window.NSO_Print.card, src = window.NSO_GSCOPE_SLICE.last().source;
    return { same: !!d.nsoPlateSlice && P.fresh() && d.nsoSlice.result === P.report() && P.state().result.objects === d.nsoPlateSlice.labels.length,
             srcNames: src.objects.map((o) => o.name), names };
  }, plateObjs);
  check('it is the plate\'s one slice: the Supports card\'s file, fresh for the plate, the one Preview and Export have', direct.same, true);
  check('it sliced the pieces the plate document held', direct.srcNames, plateObjs);
  // The Slice row, on the Slice side: a note of whose settings made what is shown - no fields.
  check('on the Slice side the Slice row is there and says whose slice it is: the Print card\'s, with its settings',
    [await page.evaluate(() => document.getElementById('ms-slice-row').offsetParent !== null),
     await page.textContent('#ms-slice-settings-note'), await ownFields(page)],
    [true, 'A view of the plate\'s slice: the Print card\'s, made with its settings.', []]);
  // ...and the card's settings ARE the preview's: a row changed on the Print card is in the next Slice
  const wallsOf = () => page.evaluate(() => window.NSO_Print.card.state().result.settings.walls);
  check('the slice shown was made with the card\'s Wall loops (2, the profile\'s)', await wallsOf(), 2);
  await page.click('#ms-cam-normal');
  await page.waitForFunction(() => window.NSO_MICROSCOPE.getDoc().kind === 'mesh');
  await setCardWalls(page, 3);
  await page.click('#ms-cam-slice');
  await sliced(page);
  const w3 = await page.evaluate(() => ({ walls: window.NSO_Print.card.state().result.settings.walls,
    inner: window.NSO_MICROSCOPE.getDoc().parsed.moves.filter((m) => m.feature === 'Inner wall').length }));
  check('Wall loops 3 on the Print card: the next Slice is made with 3, and has more inner wall', [w3.walls, w3.inner > 0], [3, true]);
  await page.click('#ms-cam-normal');
  await page.waitForFunction(() => window.NSO_MICROSCOPE.getDoc().kind === 'mesh');
  await setCardWalls(page, 2);
  await page.click('#ms-cam-slice');
  await sliced(page);
  const w2 = await page.evaluate(() => ({ walls: window.NSO_Print.card.state().result.settings.walls,
    inner: window.NSO_MICROSCOPE.getDoc().parsed.moves.filter((m) => m.feature === 'Inner wall').length }));
  check('... and back to 2: fewer inner wall moves than with 3', [w2.walls, w2.inner < w3.inner], [2, true]);

  check('the legend is the slicer\'s features', doc.groups.filter((g) => g !== 'Travel'),
    // Gap infill: Classic's strip between walls (docs/SLICER.md, "Gap infill", 2026-11-20)
    ['Bottom surface', 'Bridge', 'Gap infill', 'Inner wall', 'Internal solid infill', 'Outer wall', 'Overhang wall', 'Sparse infill', 'Top surface']);
  await frames(page);
  await page.locator('#microscope').screenshot({ path: join(SHOTS, 'slice-01-plate.png') });

  // =======================================================================
  console.log('\n--- 3. the same kind of document an imported .gcode.3mf is ---');
  // =======================================================================
  const bytes = Array.from(await readFile(join(ROOT, 'fixtures', '3mf', 'supportwithinsupport.gcode.3mf')));
  const shape = await page.evaluate(async (b) => {
    const M = window.NSO_MICROSCOPE;
    const ours = M.getDoc();
    // nsoSlice / groups are the slice's own bookkeeping, importOf the plate copy's link back to the
    // imported file (app-microscope.js importCopy) - none of them is the document's schema
    const keysOf = (d) => Object.keys(d).filter((k) => k !== 'nsoSlice' && k !== 'nsoPlateSlice' && k !== 'groups' && k !== 'importOf').sort();
    const segKeys = (d) => Object.keys(d.segments[0]).sort();
    const a = { doc: keysOf(ours), seg: segKeys(ours), mv: Object.keys(ours.segments[0].mv).sort() };
    const saved = window.NSO_GSCOPE_SLICE.last();
    await M.load('supportwithinsupport.gcode.3mf', new Uint8Array(b).buffer);
    const real = M.getDoc();
    const r = { doc: keysOf(real), seg: segKeys(real), mv: Object.keys(real.segments[0].mv).sort(), name: real.name, kind: real.kind };
    return { a, r, saved: !!saved };
  }, bytes);
  check('the imported real slice opened through the import route', [shape.r.kind, shape.r.name], ['toolpath', 'supportwithinsupport.gcode.3mf']);
  check('same document keys as the imported real slice', shape.a.doc, shape.r.doc);
  check('same per-segment schema', shape.a.seg, shape.r.seg);
  check('same per-move schema (the parser\'s own)', shape.a.mv, shape.r.mv);
  // round 2c: an imported slice is the Slice side (it used to read Normal with Slice view disabled).
  // There is nothing to slice: Slice is on and changes nothing; no mesh to go back to: Normal is off.
  check('an imported slice is the card\'s Slice side: Slice on and enabled, Normal off',
    await page.evaluate(() => [window.NSO_MICROSCOPE.cardSide(), window.NSO_GSCOPE_SLICE.viewMode(),
      document.getElementById('ms-cam-slice').classList.contains('active'),
      document.getElementById('ms-cam-normal').classList.contains('active')]), ['slice', 'slice', true, false]);
  check('... Slice enabled, Normal disabled (there is no mesh)',
    [await page.isEnabled('#ms-cam-slice'), await page.isDisabled('#ms-cam-normal')], [true, true]);
  await page.evaluate(() => { window.__impDoc = window.NSO_MICROSCOPE.getDoc(); window.__lastSlice = window.NSO_GSCOPE_SLICE.last(); });
  await page.click('#ms-cam-slice');
  await page.click('#ms-camera-row .ms-switch-track');
  await frames(page);
  check('... a click on Slice, or on the switch\'s track, changes nothing (nothing is sliced)',
    await page.evaluate(() => [window.NSO_MICROSCOPE.getDoc() === window.__impDoc, window.NSO_GSCOPE_SLICE.busy(),
      window.NSO_GSCOPE_SLICE.last() === window.__lastSlice]), [true, false, true]);
  check('... and no Slice report for it (it is not a slice made here)', await page.isVisible('#ms-slice-readout'), false);

  // back to the plate (IMPORT ▾ > Read plate - the helper opens the ▾ menu first), slice again for section 4
  await page.click('#ms-btn-plate');
  await page.waitForFunction(() => window.NSO_MICROSCOPE.getDoc().kind === 'mesh');
  check('Read plate brings the plate back as a mesh, the menu shut, the Normal side',
    await page.evaluate(() => [window.NSO_MICROSCOPE.getDoc().source, !!document.querySelector('.ms-card.is-open'),
      window.NSO_MICROSCOPE.cardSide()]), ['plate', false, 'normal']);
  await page.click('#ms-cam-slice');
  await sliced(page);

  // =======================================================================
  console.log('\n--- 4. G-scope\'s own tools, unchanged ---');
  // =======================================================================
  check('a slice opens on its one list, Features: no tab strip, and the detector rows are gone from G-scope',
    [await page.textContent('#ms-legend-title'), await page.isVisible('#ms-legend'),
     await page.evaluate(() => !!document.querySelector('#ms-tab-legend, #ms-tab-detected, .ms-legend-tabs')),
     await page.evaluate(() => !document.getElementById('ms-detected') && !document.querySelector('#ms-legend .ms-legend-only'))],
    ['Features', true, false, true]);
  const only = await page.evaluate(() => {
    const items = Array.from(document.querySelectorAll('#ms-legend .ms-legend-item, #ms-legend > *'));
    return items.map((el) => el.textContent.trim()).filter(Boolean).length;
  });
  check('the legend lists the features', only > 5, true);
  const onlyBtn = page.locator('#ms-legend').getByText('only').first();
  const hasOnly = await onlyBtn.count();
  if (hasOnly) {
    // the legend's "only" for Outer wall: find the row and click its button
    const clicked = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll('#ms-legend > *'));
      const row = rows.find((r) => /Outer wall/.test(r.textContent));
      const btn = row && Array.from(row.querySelectorAll('button, span, a')).find((x) => /only/i.test(x.textContent));
      if (!btn) return false;
      btn.click();
      return true;
    });
    check('legend "only" on Outer wall (a real click on its control)', clicked, true);
    const hidden = await page.evaluate(() => window.NSO_MICROSCOPE.hidden().sort());
    check('... every other feature is hidden', hidden.includes('Sparse infill') && !hidden.includes('Outer wall'), true);
    await page.evaluate(() => window.NSO_MICROSCOPE.showAll());
  }
  const ops = await page.evaluate(() => {
    const M = window.NSO_MICROSCOPE, d = M.getDoc();
    const out = {};
    M.selectLayer(10);
    const sel = M.selection();
    out.layer = { n: sel.length, oneLayer: new Set(sel.map((s) => s.layer)).size, want: d.parsed.moves.filter((m) => m.layer === 10).length };
    const seg = d.segments.find((s) => s.feature === 'Outer wall' && s.layer === 10);
    M.pickLine(seg.mv.index);
    out.pick = M.selection().map((s) => s.mv.index);
    out.pickWant = seg.mv.index;
    M.isolate();
    const reg = M.selectionRegion();
    out.region = reg && reg.moves ? reg.moves.length : -1;
    M.back();
    M.setZRangeMm(1.0, 2.0);
    out.zr = M.zRange();
    out.shown = M.shownCount();
    M.setZRangeMm(0, 99);
    M.setRenderMode('solid');
    out.solid = !!M.shownSolid();
    M.setRenderMode('toolpath');
    return out;
  });
  check('a whole layer: every move of layer 10, one layer only', [ops.layer.n === ops.layer.want, ops.layer.oneLayer], [true, 1]);
  check('Pick a line: exactly the picked move', ops.pick, [ops.pickWant]);
  check('Isolate: the selection region carries the one move', ops.region, 1);
  check('the layer-range slider narrows what is shown', ops.shown > 0 && ops.shown < doc.segs, true);
  check('the solid view builds a solid of the slice', ops.solid, true);
  await frames(page);
  await page.locator('#microscope').screenshot({ path: join(SHOTS, 'slice-02-tools.png') });

  // =======================================================================
  console.log('\n--- 5. the report ---');
  // =======================================================================
  const read = await page.textContent('#ms-slice-read');
  console.log('       ' + read);
  const rep = await page.evaluate(() => window.NSO_GSCOPE_SLICE.last().result.objects.map((o) => ({
    name: o.name, regions: o.overhang.map((g) => ({ z: g.firstZ, on: g.standsOn, a: g.footprintMm2 })) })));
  const mush = rep.find((o) => /mushroom/.test(o.name)), plain = rep.find((o) => /plain/.test(o.name));
  check('the mushroom\'s cap needs support, at z 5, standing on the plate',
    [mush.regions.length, Math.abs(mush.regions[0].z - 5) < 1e-6, mush.regions[0].on], [1, true, 'plate']);
  check('the plain block needs none', plain.regions.length, 0);
  check('the panel says so',
    [/mushroom: .*needs support at z 5\.00/.test(read), /plain: .*no support needed/.test(read)], [true, true]);
  await page.evaluate(() => window.NSO_MICROSCOPE.setSelectionMoves([]));
  check('on the plate\'s slice, both piece exports are there with nothing selected',
    [await page.isVisible('#ms-btn-slice-export-plate'), await page.isVisible('#ms-btn-slice-export-stl'),
     await page.evaluate(() => window.NSO_MICROSCOPE.selection().length)], [true, true, 0]);
  // non-solid: flag the plain block, slice again
  await page.click('#ms-cam-normal');
  await page.waitForFunction(() => window.NSO_MICROSCOPE.getDoc().kind === 'mesh');
  check('Normal re-opens the plate, the Normal side', await page.evaluate(() => [window.NSO_MICROSCOPE.getDoc().source,
    window.NSO_MICROSCOPE.cardSide()]), ['plate', 'normal']);
  await page.evaluate(() => { state.models.find((m) => /plain/.test(m.name)).nonSolid = true; });
  await page.click('#ms-cam-slice');
  await sliced(page);
  const ns = await page.evaluate(() => ({ read: document.getElementById('ms-slice-read').textContent,
    flags: window.NSO_GSCOPE_SLICE.last().result.objects.map((o) => o.nonSolid) }));
  check('a non-solid piece is read through nsoNonSolid and sliced without closing chords', ns.flags, [false, true]);
  check('... and the report names it', /Non-solid \(open by design\): plain/.test(ns.read), true);
  await page.evaluate(() => { state.models.find((m) => /plain/.test(m.name)).nonSolid = false; });

  // =======================================================================
  console.log('\n--- 6. nothing written ---');
  // =======================================================================
  const after = await page.evaluate(() => ({ models: state.models.length, placed: state.placed.length, undo: state.undoStack.length }));
  check('no model, plate piece or undo step added by slicing', after, before);

  // =======================================================================
  console.log('\n--- 7. an STL opened straight into G-scope slices too ---');
  // =======================================================================
  await page.evaluate(async (b) => {
    const a = new Uint8Array(b).buffer;
    await window.NSO_MICROSCOPE.load('mushroom.stl', a);
  }, MUSHROOM);
  check('the STL is a mesh document', await page.evaluate(() => [window.NSO_MICROSCOPE.getDoc().kind, window.NSO_MICROSCOPE.getDoc().source || 'file']), ['mesh', 'file']);
  check('Slice is offered on it', await page.isEnabled('#ms-cam-slice'), true);
  await page.click('#ms-cam-slice');
  await sliced(page);
  check('it slices into a toolpath document', await page.evaluate(() => /^mushroom\.stl - NSO slice/.test(window.NSO_MICROSCOPE.getDoc().name)), true);
  await frames(page);
  await page.locator('#microscope').screenshot({ path: join(SHOTS, 'slice-03-stl.png') });

  // =======================================================================
  console.log('\n--- 8. the piece stays exportable while its slice is shown ---');
  // =======================================================================
  const srcSoup = await page.evaluate(() => Array.from(window.NSO_GSCOPE_SLICE.last().source.objects[0].positions));
  check('nothing is selected in the slice view', await page.evaluate(() => window.NSO_MICROSCOPE.selection().length), 0);
  check('Export piece to plate and Export piece as STL are both visible',
    [await page.isVisible('#ms-btn-slice-export-plate'), await page.isVisible('#ms-btn-slice-export-stl')], [true, true]);
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#ms-btn-slice-export-stl')]);
  const file = await readFile(await dl.path());
  const n = file.readUInt32LE(80);
  const got = [];
  for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) got.push(file.readFloatLE(84 + t * 50 + 12 + k * 4));
  check('Export piece as STL downloads the piece, named for it', dl.suggestedFilename(), 'mushroom_-_mushroom.stl');
  check('... carrying the piece\'s exact triangles', [n, got.every((v, i) => v === Math.fround(srcSoup[i]))], [srcSoup.length / 9, true]);
  const pre = await page.evaluate(() => ({ models: state.models.length, undo: state.undoStack.length }));
  await page.click('#ms-btn-slice-export-plate');
  await page.waitForFunction((m) => state.models.length === m + 1, pre.models, { timeout: 15000 });
  const added = await page.evaluate(() => {
    const m = state.models[state.models.length - 1];
    return { name: m.name, tris: m.rawTris.length / 9, undo: state.undoStack.length,
             top: state.undoStack[state.undoStack.length - 1].type };
  });
  check('Export piece to plate adds the piece as its own model with the same triangle count, one addModels undo step',
    [added.name, added.tris, added.undo - pre.undo, added.top], ['mushroom - mushroom', srcSoup.length / 9, 1, 'addModels']);
  await page.click('#btn-undo');
  await page.waitForFunction((m) => state.models.length === m, pre.models, { timeout: 15000 });
  check('... and Undo takes it off again', await page.evaluate(() => state.models.length), pre.models);

  // =======================================================================
  console.log('\n--- 9. a printer or filament change reaches the next preview ---');
  // =======================================================================
  /* the file the shown preview was read from: its header, and the outer wall's line width as G-scope draws it */
  const shown = () => page.evaluate(async () => {
    const d = window.NSO_MICROSCOPE.getDoc(), z = window.NSO3MFRead.openZip(new Uint8Array(d.nsoPlateSlice.bytes));
    const text = new TextDecoder().decode(await z.read(window.NSOGcodeLines.listPlateGcode(z)[0].name));
    const key = (k) => { const m = new RegExp('^; ' + k + ' = (.*)$', 'm').exec(text); return m ? m[1] : null; };
    const w = d.parsed.moves.filter((m) => m.feature === 'Outer wall').map((m) => m.width).sort((a, b) => a - b);
    return { filament: key('filament_type'), nozzle: key('nozzle_diameter'), printer: key('printer_model'), area: key('printable_area'),
      temp: key('nozzle_temperature'), heats: (text.match(/^M109 S(\d+)\s*$/gm) || []).map((l) => +l.slice(6)), wall: w[w.length >> 1] };
  });
  /* G-scope shut, a row changed on the card as a hand would, then the card's Preview (which slices first) */
  async function previewAfter(id, value) {
    if (await page.evaluate(() => window.NSO_MICROSCOPE.isOpen())) await page.click('#ms-close');
    await page.waitForFunction(() => !window.NSO_MICROSCOPE.isOpen());
    if (!(await page.evaluate(() => document.getElementById('menu-supports').open))) await page.click('#menu-supports > summary');   // Preview shuts the card
    await page.selectOption('#' + id, value);
    await page.evaluate(() => { window.__shownBefore = window.NSO_MICROSCOPE.getDoc(); });
    await page.click('#btn-sup-slice');                  // Preview: slices first when a setting changed, then opens G-scope
    await page.waitForFunction(() => { const d = window.NSO_MICROSCOPE.isOpen() && window.NSO_MICROSCOPE.getDoc();
      return d && d !== window.__shownBefore && d.kind === 'toolpath' && !!d.nsoPlateSlice && window.NSO_Print.card.fresh(); }, null, { timeout: 180000 });
    return shown();
  }
  if (await page.evaluate(() => window.NSO_MICROSCOPE.isOpen())) await page.click('#ms-close');   // Export piece to plate shuts it
  await page.waitForFunction(() => !window.NSO_MICROSCOPE.isOpen());
  if (!(await page.evaluate(() => document.getElementById('menu-supports').open))) await page.click('#menu-supports > summary');
  await page.waitForFunction(() => document.getElementById('slice-set-nozzle').options.length > 1, null, { timeout: 30000 }).catch(() => {});
  check('the Print card, opened after a G-scope Slice, offers every nozzle of the A1 mini',
    await page.evaluate(() => [...document.getElementById('slice-set-nozzle').options].map((o) => o.value)), ['0.2', '0.4', '0.6', '0.8']);

  const petg = await previewAfter('slice-set-filament', 'bambu-petg-basic');
  check('Filament PETG: the preview\'s file is PETG\'s, heated to its 245 C', [/^PETG(;PETG)*$/.test(petg.filament), petg.temp.split(',')[0], petg.heats.includes(245)], [true, '245', true]);
  const n6 = await previewAfter('slice-set-nozzle', '0.6');
  check('Nozzle 0.6: the preview\'s file is for a 0.6 nozzle, still PETG, and G-scope draws its wider lines',
    [n6.nozzle, /^PETG/.test(n6.filament), n6.wall > 0.55], ['0.6', true, true]);
  const p1s = await previewAfter('print-printer', 'p1s');
  check('Printer P1S: the preview\'s file is the P1S\'s, on its 256 mm bed', [p1s.printer, p1s.area], ['Bambu Lab P1S', '0x0,256x0,256x256,0x256']);

  check('the kernel came from the vendored copy (no network)', cdn.includes('manifold-3d@3.5.3/manifold.wasm'), true);
  check('no page errors', errors, []);

  await browser.close();
  served.srv.close();
  process.exit(check.report() ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(1); });
