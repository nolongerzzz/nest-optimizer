#!/usr/bin/env node
/*
 * plate:exclude - the printer's no-print area on the plate (the owner, 2026-12-11: a 230 x 240 sheet "stays out of the no-print area" in
 * Studio and "spans the entire plate" in NSO, which would not slice it).
 *
 *   node tools/nso_plate_exclude_check.mjs
 *
 * The P1S plate draws its 18 x 28 front-left corner (app-core.js PLATES exclude, buildPlateExclude); the A1 mini has none. A one-object 3MF
 * comes in where the file has it (import3MF, savedPlacements3MF). Optimize (app-nest.js) keeps every piece - the sheet, and a fill of small
 * copies - clear of the corner by the gap.
 */
import { chromium } from 'playwright';
import { serveRoot, routeCdn, mkCheck, launchOpts } from './cth-test/browser-lib.mjs';

const check = mkCheck();
const served = await serveRoot();
const browser = await chromium.launch(launchOpts());
const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
routeCdn(page);
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(served.base + '/index.html', { waitUntil: 'load' });
await page.waitForFunction('window.state && window.state.ready', null, { timeout: 30000 });
const plateTo = (id) => page.evaluate((v) => { const ps = document.getElementById('plate-select'); ps.value = v; ps.dispatchEvent(new Event('change', { bubbles: true })); }, id);

await plateTo('p1s');
const mark = await page.evaluate(() => { const g = state.plateExclude; if (!g || !state.scene.children.includes(g)) return null; const b = new THREE.Box3().setFromObject(g);
  return [b.min.x + 128, b.max.x + 128, 128 - b.max.z, 128 - b.min.z].map((v) => Math.round(v * 100) / 100); });
check('the P1S plate draws its no-print area: printer X 0-18, Y 0-28 (the front-left corner)', mark, [0, 18, 0, 28]);
await plateTo('a1mini');
check('...the A1 mini has none', await page.evaluate(() => state.plateExclude), null);
await plateTo('p1s');

/* a one-object file, Studio's layout: a 230 x 240 sheet at X 20.4, Y 8.5 (the owner's P1S file) */
const sheet = await page.evaluate(async () => {
  const x = 20.4, y = 8.5, w = 230, d = 240, h = 0.2, v = [], t = [];
  [[0, 0, 0], [w, 0, 0], [w, d, 0], [0, d, 0], [0, 0, h], [w, 0, h], [w, d, h], [0, d, h]].forEach((c) => v.push(c[0] + x, c[1] + y, c[2]));
  [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].forEach((f) => t.push(f[0], f[1], f[2]));
  const out = await window.NSO3MF.build3MF({ objects: [{ name: 'Sheet', vertices: v, triangles: t }], plateName: 'P1S' });
  return Array.from(out.bytes);
});
await page.setInputFiles('#file-input', { name: 'sheet.3mf', mimeType: 'application/octet-stream', buffer: Buffer.from(sheet) });
await page.waitForFunction(() => state.placed.length > 0, null, { timeout: 60000 });
await page.waitForTimeout(500);
const boxes = () => page.evaluate(() => state.placed.map((p) => { const b = new THREE.Box3().setFromObject(p.mesh); return [b.min.x + 128, b.max.x + 128, 128 - b.max.z, 128 - b.min.z]; }));
const near = (a, b) => Math.abs(a - b) < 0.05;
let bx = (await boxes())[0];
check('a one-object 3MF comes in where the file has it: X 20.4-250.4, Y 8.5-248.5 (clear of the corner, as in Studio)', [near(bx[0], 20.4), near(bx[1], 250.4), near(bx[2], 8.5), near(bx[3], 248.5)], [true, true, true, true]);

/* moved into the corner, then Optimize: clear of it by the gap */
await page.evaluate(() => { const p = state.placed[0]; p.x = 0; p.z = 0; p.mesh.position.x = 0; p.mesh.position.z = 0; });
const clear = (b) => b[0] >= 18 + 0.9 || b[2] >= 28 + 0.9;
check('...moved to the middle it reaches into the corner', clear((await boxes())[0]), false);
await page.evaluate(() => window.nsoNestOptimize({ sync: true }));
bx = (await boxes())[0];
check('Optimize: the sheet clear of the corner by the gap, still on the plate', [clear(bx), bx[0] >= 0.4 && bx[1] <= 255.6 && bx[2] >= 0.4 && bx[3] <= 255.6], [true, true]);
check('...and it says so', /clear of the printer's no-print corner/.test(await page.evaluate(() => document.getElementById('status') ? document.getElementById('status').textContent : '')), true);

/* a fill of small copies: none in the corner */
await page.evaluate(() => { if (typeof clearPlaced === 'function') clearPlaced(); });
const cube = await page.evaluate(async () => {
  const s = 12, v = [], t = [];
  [[0, 0, 0], [s, 0, 0], [s, s, 0], [0, s, 0], [0, 0, s], [s, 0, s], [s, s, s], [0, s, s]].forEach((c) => v.push(c[0] + 120, c[1] + 120, c[2]));
  [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].forEach((f) => t.push(f[0], f[1], f[2]));
  return Array.from((await window.NSO3MF.build3MF({ objects: [{ name: 'Cube', vertices: v, triangles: t }], plateName: 'P1S' })).bytes);
});
await page.setInputFiles('#file-input', { name: 'cube.3mf', mimeType: 'application/octet-stream', buffer: Buffer.from(cube) });
await page.waitForFunction(() => state.placed.length === 1, null, { timeout: 60000 });
await page.evaluate(() => { const f = document.getElementById('opt-fill'); if (f) { f.value = 'all'; f.dispatchEvent(new Event('change', { bubbles: true })); } });
await page.evaluate(() => window.nsoNestOptimize({ sync: true }));
const all = await boxes();
check('Fill with 12 mm cubes: the plate filled (over 200), none in the corner', [all.length > 200, all.filter((b) => !clear(b)).length], [true, 0]);
check('no page error', errors, []);
await browser.close(); await served.close?.();
process.exit(check.report() ? 1 : 0);
