#!/usr/bin/env node
/* Paint filament through the real app, in headless Chromium (docs/MULTICOLOR.md "Paint filament"). npm run paint:filament
   The owner's two-colour card (2026-12-14: "I have the lines I need printed in a second color painted here, but don't know how to setup a
   print to use two filament slots"): a card with ribs, the ribs' tops marked yellow, turned into filament 2 with Yellow -> filament; the
   colours on the piece, a P1S slice with its filament changes, the A1 mini's refusal, and a Studio project with the faces painted. */
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveRoot, routeCdn, mkCheck, launchOpts } from './cth-test/browser-lib.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const check = mkCheck();
const served = await serveRoot();
const browser = await chromium.launch(launchOpts());
const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
routeCdn(page);
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(`${served.base}/index.html`, { waitUntil: 'load' });
await page.waitForFunction('window.state && window.state.ready', null, { timeout: 30000 });

/* a 60 x 30 card 1.2 thick, five ribs 2 wide and 0.8 tall across it: binary STL */
const stl = await page.evaluate(() => {
  const tris = [];
  const box = (x0, y0, z0, x1, y1, z1) => {
    const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
    [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].forEach((f) => tris.push(f.map((i) => v[i])));
  };
  box(0, 0, 0, 60, 30, 1.2);
  for (let k = 0; k < 5; k++) box(6 + k * 11, 0, 1.2 - 0.001, 8 + k * 11, 30, 2.0);
  const buf = new ArrayBuffer(84 + tris.length * 50), dv = new DataView(buf);
  dv.setUint32(80, tris.length, true);
  tris.forEach((t, i) => { let o = 84 + i * 50 + 12; t.forEach((p) => p.forEach((c) => { dv.setFloat32(o, c, true); o += 4; })); });
  return Array.from(new Uint8Array(buf));
});
await page.evaluate((b) => handleFiles([new File([new Uint8Array(b)], 'ribbed_card.stl')]), stl);
await page.waitForFunction('state.models.length === 1 && state.placed.length === 1', null, { timeout: 20000 });
await page.waitForTimeout(500);

/* the Print card: P1S, a second filament (blue) */
await page.evaluate(() => { const m = document.getElementById('menu-supports'); m.open = true; m.dispatchEvent(new Event('toggle')); });
await page.waitForFunction(() => window.NSO_Print && window.NSO_Print.card && window.NSO_Print.card.state().template, null, { timeout: 30000 });
await page.selectOption('#print-printer', 'p1s'); await page.waitForTimeout(1500);
await page.waitForFunction(() => window.NSO_Print.card.state().template, null, { timeout: 30000 });
await page.click('#slice-fil-add'); await page.waitForTimeout(200);
await page.evaluate(() => { const c = document.querySelector('#slice-fil-list .print-fil-row input[type=color]'); c.value = '#1e5bd8'; c.dispatchEvent(new Event('input', { bubbles: true })); c.dispatchEvent(new Event('change', { bubbles: true })); });
const fils = await page.evaluate(() => window.nsoCardFilaments().map((f) => f.colour.toLowerCase()));
check('the card lists two filaments for Paint filament, the second blue', [fils.length, fils[1]], [2, '#1e5bd8']);

/* the ribs' tops marked yellow (Paint Excluded's entry: raw Z+ at 2.0), then Yellow -> filament with filament 2 chosen */
await page.evaluate(() => { const d = document.getElementById('menu-paint'); d.open = true; d.dispatchEvent(new Event('toggle')); });
const got = await page.evaluate(() => {
  const m = state.models[0];
  m.faceMask = { exclude: [{ n: [0, 0, 1], d: 2.0, axisIdx: 2, keepMin: false, dispAxis: 1, dispSign: 1, dispPlane: 0, inner: false }], select: [] };
  const sel = document.getElementById('sel-mask-fil');
  const opts = [...sel.options].map((o) => o.value + ':' + o.disabled);
  sel.value = '2';
  document.getElementById('btn-mask-fil-yellow').click();
  return { opts, filaments: m.paint ? NSO_Paint.filaments(m.paint) : null, painted: m.paint ? m.paint.codes.filter((c) => c === '8').length : 0,
           status: document.getElementById('status').textContent };
});
check('Yellow -> filament: the five rib tops (10 triangles) print in filament 2; the piece in filaments 1 and 2', [got.opts, got.painted, JSON.stringify(got.filaments)], [['1:false', '2:false'], 10, '[1,2]']);
check('...the status says so', /in filament 2 .*prints in 2 filaments \(1, 2\)/.test(got.status), true, got.status);
await page.waitForTimeout(300);
const ov = await page.evaluate(() => {
  const p = state.placed[0], o = p.mesh.children.find((c) => c.userData && c.userData.nsoPaintOverlay);
  const col = o ? o.geometry.attributes.color.array : null, seen = {};
  if (col) for (let i = 0; i < col.length; i += 9) seen[[col[i], col[i + 1], col[i + 2]].map((v) => Math.round(v * 255)).join(',')] = 1;
  return Object.keys(seen).length;
});
check('...and the piece is drawn in the two colours, the yellow taken off the ribs', [ov, await page.evaluate(() => state.models[0].faceMask.exclude.length)], [2, 0]);

/* Undo puts the colours back off; redo by clicking again */
await page.evaluate(() => { if (typeof undoLast === 'function') undoLast(); });
check('Undo: no filament paint, the yellow back', await page.evaluate(() => [state.models[0].paint, state.models[0].faceMask.exclude.length]), [null, 1]);
await page.evaluate(() => document.getElementById('btn-mask-fil-yellow').click());

/* the P1S slice: filament changes at the ribs' top layers */
await mkdir(join(ROOT, 'tools/paint-out'), { recursive: true });
await page.evaluate(() => { const d = document.getElementById('menu-supports'); d.open = true; });
await page.click('#btn-sup-all');
await page.waitForFunction(() => window.NSO_Print.card.state().busy, null, { timeout: 10000 }).catch(() => {});
await page.waitForFunction(() => !window.NSO_Print.card.state().busy, null, { timeout: 240000 });
const sl = await page.evaluate(async () => {
  const st = window.NSO_Print.card.state(), b = window.NSO_Print.card.fileBytes && window.NSO_Print.card.fileBytes();
  if (!b) return { ok: false, text: document.getElementById('slice-readout').textContent };
  const g = new TextDecoder().decode(await window.NSO3MFRead.openZip(b).read('Metadata/plate_1.gcode'));
  return { ok: true, changes: (g.match(/^M620 S1A$/mg) || []).length, toolOne: /^T1$/m.test(g), filament: (g.match(/^; filament: (.*)$/m) || [])[1] };
});
check('the P1S slice changes to filament 2 for the ribs\' tops and back, its header listing both', [sl.ok, sl.toolOne, sl.filament, sl.changes > 0], [true, true, '1,2', true], JSON.stringify(sl));

/* the A1 mini: one filament on the card is refused in words, two slice */
await page.selectOption('#print-printer', 'a1mini'); await page.waitForTimeout(1500);
await page.waitForFunction(() => window.NSO_Print.card.state().template, null, { timeout: 30000 });
const miniFirst = await page.evaluate(() => window.nsoCardFilaments().length);
await page.click('#btn-sup-all');
await page.waitForFunction(() => window.NSO_Print.card.state().busy, null, { timeout: 10000 }).catch(() => {});
await page.waitForFunction(() => !window.NSO_Print.card.state().busy, null, { timeout: 120000 });
const miniOne = await page.evaluate(() => document.getElementById('slice-readout').textContent);
check('the A1 mini with one filament on the card: the slice says the paint needs two and where to add one', [miniFirst, /painted in 2 filaments, but the Print card has 1/.test(miniOne)], [1, true], miniOne);
await page.click('#slice-fil-add'); await page.waitForTimeout(200);
await page.click('#btn-sup-all');
await page.waitForFunction(() => window.NSO_Print.card.state().busy, null, { timeout: 10000 }).catch(() => {});
await page.waitForFunction(() => !window.NSO_Print.card.state().busy, null, { timeout: 120000 });
const mini = await page.evaluate(async () => {
  const b = window.NSO_Print.card.fileBytes && window.NSO_Print.card.fileBytes();
  if (!b) return { ok: false, text: document.getElementById('slice-readout').textContent };
  const g = new TextDecoder().decode(await window.NSO3MFRead.openZip(b).read('Metadata/plate_1.gcode'));
  return { ok: true, changes: (g.match(/^M620 S1A$/mg) || []).length, filament: (g.match(/^; filament: (.*)$/m) || [])[1] };
});
check('the A1 mini slices it too, changing to filament 2 and back (its change block matched to Studio\'s, 2026-12-31)', [mini.ok, mini.filament, mini.changes > 0], [true, '1,2', true], JSON.stringify(mini));

/* the Studio project: the painted triangles carry paint_color, the second filament listed */
const proj = await page.evaluate(async () => {
  const objs = buildPlacedObjects3MF();
  const res = await NSO3MF.build3MF({ objects: objs, projectSettings: (window.nsoProjectSettingsNow([]) || {}).config, template: 'a1mini-0.4' });
  const z = NSO3MFRead.openZip(res.bytes), names = z.names();
  const modelName = names.find((n) => /3D\/Objects\/.*\.model$/.test(n)) || '3D/3dmodel.model';
  const xml = new TextDecoder().decode(await z.read(modelName));
  const ps = JSON.parse(new TextDecoder().decode(await z.read('Metadata/project_settings.config')));
  return { painted: (xml.match(/paint_color="8"/g) || []).length, colours: ps.filament_colour };
});
check('the Studio project: the 10 rib-top triangles painted (paint_color 8, filament 2), two filaments listed', [proj.painted, (proj.colours || []).length], [10, 2], JSON.stringify(proj));

await page.evaluate(() => { if (typeof frameAll === 'function') frameAll(); });
await page.waitForTimeout(400);
await page.screenshot({ path: join(ROOT, 'tools/paint-out/ribbed-card.png') });
check('no page errors', errors, []);
await browser.close();
served.close && served.close();
process.exit(check.report() ? 1 : 0);
