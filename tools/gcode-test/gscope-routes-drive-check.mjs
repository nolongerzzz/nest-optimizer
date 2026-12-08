#!/usr/bin/env node
/**
 * nest-optimizer / tools/gcode-test / gscope-routes-drive-check.mjs
 *
 * G-scope's ROUTES - a guard (docs/GSCOPE-CHECKS-TRIAGE.md, 2026-12-08). It
 * replaces gcode:scope-drive, gcode:scope-overlay and gcode:gscope, which each
 * imported every file kind, isolated and exported. Three rules, driven through
 * the real app in headless Chromium:
 *
 *   1  EACH FILE KIND LANDS IN THE RIGHT PLACE. A slice (.gcode.3mf) - through
 *      the app's Import, renamed to a plain .3mf, dropped on the viewport, or
 *      picked from the empty plate's G-scope button - opens in G-scope and puts
 *      nothing on the plate. A plain 3MF goes to the plate and does not open
 *      G-scope. G-scope's own Import reads an STL as one whole part and a plain
 *      3MF as one part per build object. With a piece on the plate, the
 *      G-scope button opens the plate, with no file dialog.
 *   2  LOOKING CHANGES NOTHING. On the plate: a capture box, Isolate, Whole
 *      part, soloing a piece, clearing one from view and the slider leave the
 *      models, their placement and the undo stack as they were, and download
 *      nothing.
 *   3  BOTH EXPORTS ARE THE SAME TRIANGLES. From a slice's layer and from a
 *      plate piece: Export as STL writes a file whose triangles are exactly
 *      the ones Export to plate adds, as one model, with one Undo step that
 *      takes it back.
 *
 * Usage: node tools/gcode-test/gscope-routes-drive-check.mjs
 */
import { chromium } from 'playwright';
import { readFile, mkdtemp, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { serveRoot, routeCdn, mkCheck, launchOpts, ROOT } from '../cth-test/browser-lib.mjs';
import gscopeCards from '../nso_gscope_cards.js';        // opens the card a G-scope control lives in, before the click

const check = mkCheck();
const SLICE = 'fixtures/3mf/supportwithinsupport.gcode.3mf';   // 2,895 moves, 50 layers
const PLAIN_3MF = 'fixtures/3mf/flowrate-test-pass2.3mf';       // 10 build objects
const CUBE = 'fixtures/box-20mm.stl';                           // one object, ASCII

function stlTriangles(buf) {
  const n = buf.readUInt32LE(80), out = [];
  for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) out.push(buf.readFloatLE(84 + i * 50 + 12 + k * 4));
  return out;
}

/** Everything on the plate that looking must not change. */
const plateSnapshot = (page) => page.evaluate(() => ({
  models: state.models.map((m) => [m.id, m.name, m.rawTris ? m.rawTris.length : 0]),
  placed: state.placed.map((p) => [p.sourceId, +p.mesh.position.x.toFixed(5), +p.mesh.position.y.toFixed(5),
    +p.mesh.position.z.toFixed(5), +p.mesh.rotation.y.toFixed(5), p.mesh.visible]),
  undo: state.undoStack.length,
}));

const docIs = (page) => page.evaluate(() => {
  const M = window.NSO_MICROSCOPE, d = M.getDoc();
  return d ? { open: M.isOpen(), kind: d.kind, name: d.name, source: d.source || null, parts: d.objects ? d.objects.length : 0,
    moves: d.segments ? d.segments.length : 0, plate: state.models.length } : null;
});

async function closeScope(page) {
  if (await page.evaluate(() => window.NSO_MICROSCOPE.isOpen())) await page.click('#ms-close');
  await page.evaluate(() => window.NSO_MICROSCOPE.reset());
}

/** Export as STL, then Export to plate, of what is selected now: are they the same triangles, one model, one Undo? */
async function bothExports(page, label) {
  const want = await page.evaluate(() => window.NSO_MICROSCOPE.geometry().attributes.position.count / 3);
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('#ms-btn-export-stl')]);
  const file = stlTriangles(await readFile(await dl.path()));
  const before = await page.evaluate(() => ({ models: state.models.length, undo: state.undoStack.length }));
  await page.click('#ms-btn-export-plate');
  await page.waitForFunction((n) => state.models.length === n + 1, before.models, { timeout: 30000 });
  const added = await page.evaluate(() => {
    const m = state.models[state.models.length - 1];
    return { tris: Array.from(m.rawTris), undo: state.undoStack.length };
  });
  const same = file.length === added.tris.length && file.every((v, i) => Math.abs(v - added.tris[i]) < 1e-3);
  check(label + ': Export as STL and Export to plate are the same ' + want + ' triangles',
    [file.length / 9, added.tris.length / 9, same], [want, want, true]);
  check(label + ': ... added as one model with one Undo step', [added.undo - before.undo], [1]);
  await page.click('#btn-undo');
  await page.waitForFunction((n) => state.models.length === n, before.models, { timeout: 15000 });
  check(label + ': ... and Undo takes it off again', await page.evaluate(() => state.models.length), before.models);
}

async function main() {
  const TMP = await mkdtemp(join(tmpdir(), 'gscope-routes-'));
  const RENAMED = join(TMP, 'plate-renamed.3mf');
  await copyFile(join(ROOT, SLICE), RENAMED);
  const served = await serveRoot();
  const browser = await chromium.launch(launchOpts());
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  gscopeCards.install(page);
  routeCdn(page);
  const errors = [];
  let downloads = 0;
  page.on('download', () => { downloads++; });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(served.base + '/index.html', { waitUntil: 'load' });
  await page.waitForFunction('window.state && window.state.ready', null, { timeout: 30000 });
  await page.waitForFunction(() => !!window.NSO_MICROSCOPE, null, { timeout: 30000 });
  const slice = (d) => d && d.kind === 'toolpath' && d.moves === 2895;

  // =======================================================================
  console.log('\n--- 1. each file kind lands in the right place ---');
  // =======================================================================
  let chooser = page.waitForEvent('filechooser', { timeout: 5000 }).catch(() => null);
  await page.click('#btn-microscope');
  const fc = await chooser;
  check('G-scope on an empty plate asks for a file', !!fc, true);
  await fc.setFiles(join(ROOT, SLICE));
  await page.waitForFunction(() => (window.NSO_MICROSCOPE.getDoc() || {}).kind === 'toolpath', null, { timeout: 30000 });
  let d = await docIs(page);
  check('... a slice picked there opens in G-scope, and the plate stays empty', [slice(d), d.plate], [true, 0]);
  await closeScope(page);

  await page.setInputFiles('#file-input', join(ROOT, SLICE));
  await page.waitForFunction(() => window.NSO_MICROSCOPE.isOpen() && (window.NSO_MICROSCOPE.getDoc() || {}).kind === 'toolpath', null, { timeout: 30000 });
  d = await docIs(page);
  check('a .gcode.3mf through the app\'s Import opens in G-scope, nothing on the plate', [slice(d), d.open, d.plate], [true, true, 0]);
  await closeScope(page);

  await page.setInputFiles('#file-input', RENAMED);
  await page.waitForFunction(() => (window.NSO_MICROSCOPE.getDoc() || {}).kind === 'toolpath', null, { timeout: 30000 });
  d = await docIs(page);
  check('a slice renamed to .3mf is known by its content: G-scope, nothing on the plate', [slice(d), d.plate], [true, 0]);
  await closeScope(page);

  const sliceBytes = Array.from(await readFile(join(ROOT, SLICE)));
  await page.evaluate((b) => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(b)], 'dropped.gcode.3mf'));
    document.getElementById('viewport').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, sliceBytes);
  await page.waitForFunction(() => (window.NSO_MICROSCOPE.getDoc() || {}).kind === 'toolpath', null, { timeout: 30000 });
  d = await docIs(page);
  check('a slice dropped on the viewport opens in G-scope, nothing on the plate', [slice(d), d.plate], [true, 0]);
  await closeScope(page);

  await page.setInputFiles('#file-input', join(ROOT, PLAIN_3MF));
  await page.waitForFunction(() => state.models.length > 0, null, { timeout: 30000 });
  const onPlate = await page.evaluate(() => [state.models.length > 0, window.NSO_MICROSCOPE.isOpen()]);
  check('a plain 3MF goes to the plate and does not open G-scope', onPlate, [true, false]);

  chooser = page.waitForEvent('filechooser', { timeout: 2500 }).catch(() => null);
  await page.click('#btn-microscope');
  d = await docIs(page);
  check('with a piece on the plate, G-scope opens the plate, with no file dialog', [!!(await chooser), d.kind, d.source], [false, 'mesh', 'plate']);

  for (const [rel, parts] of [[CUBE, 1], [PLAIN_3MF, 10], [SLICE, null]]) {
    const name = rel.split('/').pop();
    const [c] = await Promise.all([page.waitForEvent('filechooser', { timeout: 20000 }), page.click('#ms-btn-open')]);
    await c.setFiles(join(ROOT, rel));
    await page.waitForFunction((n) => (window.NSO_MICROSCOPE.getDoc() || {}).name === n, name, { timeout: 60000 });
    d = await docIs(page);
    if (parts) check('G-scope\'s own Import: ' + name + ' is a mesh of ' + parts + ' whole part' + (parts > 1 ? 's (one a build object)' : ''), [d.kind, d.parts], ['mesh', parts]);
    else check('G-scope\'s own Import: a slice is a toolpath', slice(d), true);
  }
  await closeScope(page);

  // =======================================================================
  console.log('\n--- 2. looking changes nothing on the plate ---');
  // =======================================================================
  await page.evaluate(() => { state.undoStack.length = 0; });
  for (const n of ['cube-a.stl', 'cube-b.stl']) {
    const bytes = Array.from(await readFile(join(ROOT, CUBE)));
    const before = await page.evaluate(() => state.models.length);
    await page.evaluate(([b, nm]) => handleFiles([new File([new Uint8Array(b)], nm)]), [bytes, n]);
    await page.waitForFunction((k) => state.models.length === k + 1, before, { timeout: 30000 });
  }
  await page.click('#btn-microscope');
  await page.waitForFunction(() => (window.NSO_MICROSCOPE.getDoc() || {}).source === 'plate', null, { timeout: 30000 });
  const snap0 = await plateSnapshot(page), dl0 = downloads;
  await page.evaluate(() => {
    const M = window.NSO_MICROSCOPE, o = M.getDoc().objects[0], b = o.bounds;
    M.clearBoxes();
    M.addBoxAt((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, (b.minZ + b.maxZ) / 2, (b.maxX - b.minX) / 2 + 0.1, (b.maxZ - b.minZ) / 2 + 0.1);
  });
  await page.click('#ms-mode-select');
  await page.click('#ms-btn-isolate');
  check('a box over a plate piece isolates it', await page.evaluate(() => window.NSO_MICROSCOPE.isIsolated()), true);
  await page.focus('#microscope');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  check('... and Escape makes it whole again', await page.evaluate(() => window.NSO_MICROSCOPE.isIsolated()), false);
  const looked = await page.evaluate(() => {
    const M = window.NSO_MICROSCOPE, objs = M.getDoc().objects, keep = objs[0].name, gone = objs[1].name, b = objs[1].bounds;
    M.clearBoxes();
    M.addBoxAt((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, (b.minZ + b.maxZ) / 2, (b.maxX - b.minX) / 2 + 0.1, (b.maxZ - b.minZ) / 2 + 0.1);
    const cleared = M.clearFromView() >= 1 && M.hidden().includes(gone) && !M.hidden().includes(keep);
    M.clearBoxes();
    const solo = M.soloGroup(keep) && !M.hidden().includes(keep) && M.hidden().length === M.groups().length - 1;
    return [cleared, solo];
  });
  check('clear a piece from view, then solo another: each did what it says', looked, [true, true]);
  await page.click('#ms-zr-all').catch(() => {});
  check('box, Isolate, Whole part, solo, clear from view and the slider changed nothing on the plate',
    await plateSnapshot(page), snap0);
  check('... and downloaded nothing', downloads - dl0, 0);

  // =======================================================================
  console.log('\n--- 3. both exports are the same triangles ---');
  // =======================================================================
  await page.evaluate(() => {
    const M = window.NSO_MICROSCOPE, o = M.getDoc().objects[0], b = o.bounds;
    M.clearBoxes();
    M.addBoxAt((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, (b.minZ + b.maxZ) / 2, (b.maxX - b.minX) / 2 + 0.1, (b.maxZ - b.minZ) / 2 + 0.1);
  });
  await bothExports(page, 'a plate piece');

  await page.evaluate(() => { if (window.NSO_MICROSCOPE.isOpen()) document.getElementById('ms-close').click(); });
  await closeScope(page);
  await page.setInputFiles('#file-input', join(ROOT, SLICE));
  await page.waitForFunction(() => window.NSO_MICROSCOPE.isOpen() && (window.NSO_MICROSCOPE.getDoc() || {}).kind === 'toolpath', null, { timeout: 30000 });
  const layer = await page.evaluate(() => { const M = window.NSO_MICROSCOPE; M.selectLayer(0); return M.selection().length; });
  check('a slice\'s first layer selected', layer > 0, true);
  await bothExports(page, 'a slice\'s layer (' + layer + ' moves, 12 triangles a move)');

  check('no page errors', errors, []);
  await browser.close();
  served.srv.close();
  process.exit(check.report() ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(1); });
