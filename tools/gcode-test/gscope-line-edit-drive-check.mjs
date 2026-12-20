#!/usr/bin/env node
/**
 * nest-optimizer / tools/gcode-test / gscope-line-edit-drive-check.mjs
 *
 * G-scope's LINE EDIT (the owner, 2026-12-20: "an easy to use full-scale editor into g-scope" - hand edits to the slice's lines,
 * docs/GSCOPE-EDIT.md). Driven through the real app in headless Chromium, with the mouse, on a box sliced by the Print card:
 *
 *   1  Preview has no Line edit; All G-scope tools does. Opened, it reads the file's lines.
 *   2  A click on a line of the slider's top layer picks it (drawn over the slice, its start and end dotted); a drag moves it; a drag
 *      of its end dot puts its end somewhere else; Speed 50 and First are added from the box. Nothing is in the file yet.
 *   3  Apply: the file's G-code holds the edits, G-scope is back on the same layer, the line is where it was dragged, at half speed,
 *      laid first; the Print card's file is the edited one (its MD5 right) and the card says so.
 *   4  Undo takes the round back out: the line where it was, the card's file as sliced.
 *   5  Shift-click picks two lines; Delete and Apply: two lines fewer on the layer; Revert puts them back.
 *
 * Usage: node tools/gcode-test/gscope-line-edit-drive-check.mjs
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

const MS = (f, ...a) => page.evaluate(([f, a]) => window.NSO_MICROSCOPE[f](...a), [f, a]);
const shown = (id) => page.evaluate((id) => { const e = document.getElementById(id); return !!e && !!e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'; }, id);
const settled = () => page.waitForFunction(() => { const s = window.NSO_MICROSCOPE.lineEdit(); return s.ready && !s.busy && (window.NSO_MICROSCOPE.getDoc() || {}).kind === 'toolpath'; }, null, { timeout: 120000 }).then(() => page.waitForTimeout(400));
const near = (a, b, t = 0.05) => Math.abs(a - b) <= t;
const samePts = (a, b, t = 0.05) => a.length === b.length && a.every((p, k) => near(p[0], b[k][0], t) && near(p[1], b[k][1], t));
/** The card's file: is its plate G-code's MD5 the one it carries, and does the G-code hold hand edits? */
const cardFile = () => page.evaluate(async () => {
  const b = window.NSO_Print.card.fileBytes(), zip = window.NSO3MFRead.openZip(b), dec = new TextDecoder();
  const g = await zip.read('Metadata/plate_1.gcode'), m = dec.decode(await zip.read('Metadata/plate_1.gcode.md5'));
  return { md5Ok: window.NSO_Gcode3mf.md5(g) === m.trim(), edited: /NSO_EDIT/.test(dec.decode(g)), card: document.getElementById('slice-profile').textContent };
});

console.log('\n--- 1. preview: none; All G-scope tools: Line edit ---');
check('Preview mode shows no Line edit', await shown('ms-xedit-toggle'), false);
await page.click('#ms-pv-tools'); await page.waitForTimeout(400);
check('All G-scope tools: the main card has Line edit', await shown('ms-xedit-toggle'), true);
await page.click('#ms-xedit-toggle');
await settled();
await MS('setZRange', 5, 5);
await page.waitForTimeout(300);
const L0 = await MS('lineEditLines'), st0 = await MS('lineEdit');
check('opened: the file\'s lines are read (' + st0.lines + '), layer 6 has ' + L0.length + ' of them, nothing picked, nothing waiting',
  [st0.open, st0.ready, st0.lines > 300, L0.length > 5, st0.picked, st0.pending, st0.rounds], [true, true, true, true, [], [], 0]);
const infill = L0.filter((l) => l.feature === 'Sparse infill'), T = infill.slice().sort((a, b) => b.len - a.len)[0];

console.log('\n--- 2. pick, drag, drag an end, speed, first ---');
const mid = await MS('lineEditScreen', T.id, 'mid');
await page.mouse.click(mid[0], mid[1]);
await page.waitForTimeout(200);
const st1 = await MS('lineEdit');
check('a click on a line picks it: drawn over the slice with its two dots, said in the box', [st1.picked, st1.drawn, /Sparse infill - .* mm.*laid \d+ of \d+/.test(await page.textContent('#ms-xedit-sel')), await page.isDisabled('#ms-xedit-reverse')],
  [[T.id], 3, true, false]);
await page.mouse.move(mid[0], mid[1]); await page.mouse.down(); await page.mouse.move(mid[0] + 20, mid[1] + 6, { steps: 4 }); await page.mouse.move(mid[0] + 40, mid[1] + 12, { steps: 4 }); await page.mouse.up();
await page.waitForTimeout(200);
const st2 = await MS('lineEdit'), mv = st2.pending[0] || {};
check('a drag moves it: one edit waiting, a move by what was dragged (X ' + mv.dx + ', Y ' + mv.dy + '), the line drawn there',
  [st2.pending.length, mv.op, Math.hypot(mv.dx || 0, mv.dy || 0) > 0.5, samePts((await MS('lineEditLines')).find((l) => l.id === T.id).pts, T.pts.map((p) => [p[0] + mv.dx, p[1] + mv.dy]))], [1, 'move', true, true]);
const endAt = await MS('lineEditScreen', T.id, 'end');
await page.mouse.move(endAt[0], endAt[1]); await page.mouse.down(); await page.mouse.move(endAt[0] + 15, endAt[1] - 10, { steps: 5 }); await page.mouse.up();
await page.waitForTimeout(200);
const st3 = await MS('lineEdit'), en = st3.pending[1] || {};
check('a drag of its end dot puts its end somewhere else: a second edit, the end', [st3.pending.length, en.op, Array.isArray(en.to) && Math.hypot(en.to[0] - (T.pts[T.pts.length - 1][0] + mv.dx), en.to[1] - (T.pts[T.pts.length - 1][1] + mv.dy)) > 0.3], [2, 'end', true]);
await page.fill('#ms-xedit-speed', '50'); await page.click('#ms-xedit-set'); await page.click('#ms-xedit-first');
const st4 = await MS('lineEdit'), shape = (await MS('lineEditLines')).find((l) => l.id === T.id);
check('Speed 50 and First from the box: four edits waiting, listed; the line would be laid 1st; Apply says 4; the file is untouched so far',
  [st4.pending.map((e) => e.op), await page.locator('#ms-xedit-list .ms-ledit-item').count(), shape.laid, await page.textContent('#ms-xedit-apply'), (await cardFile()).edited],
  [['move', 'end', 'speed', 'order'], 4, 1, 'Apply 4 edits', false]);

console.log('\n--- 3. Apply ---');
await page.click('#ms-xedit-apply');
await page.waitForFunction(() => window.NSO_MICROSCOPE.lineEdit().rounds === 1, null, { timeout: 120000 });
await settled();
const L1 = await MS('lineEditLines'), st5 = await MS('lineEdit'), zr1 = await MS('zRange'), got = L1.find((l) => samePts(l.pts, shape.pts)), cf1 = await cardFile();
check('Apply: written, G-scope back in full mode on layer 6, nothing waiting, one round of edits in the file', [st5.pending, st5.rounds, [zr1.lo, zr1.hi], await MS('previewMode'), L1.length], [[], 1, [5, 5], false, L0.length]);
check('...the line is where it was dragged, its end where its dot was put, at half its speed (' + T.f + ' -> ' + (got && got.f) + '), laid first',
  [!!got, got && near(got.f, T.f / 2, 0.5), got && got.laid], [true, true, 1]);
check('...the Print card\'s file is the edited one, its MD5 right, and the card says so', [cf1.md5Ok, cf1.edited, /lines edited by hand \(G-scope\)/.test(cf1.card)], [true, true, true]);
check('...every other line of the layer is where it was', L0.filter((l) => l.id !== T.id).every((l) => L1.some((q) => q.feature === l.feature && samePts(q.pts, l.pts))), true);

console.log('\n--- 4. Undo ---');
await page.click('#ms-xedit-undo');
await page.waitForFunction(() => window.NSO_MICROSCOPE.lineEdit().rounds === 0, null, { timeout: 120000 });
await settled();
const L2 = await MS('lineEditLines'), cf2 = await cardFile();
check('Undo: the line where it was, at its own speed and place in the order; the card\'s file as sliced, and the card no longer says edited',
  [L2.length, L2.some((l) => samePts(l.pts, T.pts) && near(l.f, T.f, 0.5) && l.laid === T.laid), cf2.md5Ok, cf2.edited, /edited by hand/.test(cf2.card)], [L0.length, true, true, false, false]);

console.log('\n--- 5. two lines, Delete, Revert ---');
const two = L2.filter((l) => l.feature === 'Sparse infill').sort((a, b) => b.len - a.len).slice(0, 2);
const m1 = await MS('lineEditScreen', two[0].id, 'mid'), m2 = await MS('lineEditScreen', two[1].id, 'mid');
await page.mouse.click(m1[0], m1[1]);
await page.keyboard.down('Shift'); await page.mouse.click(m2[0], m2[1]); await page.keyboard.up('Shift');
await page.waitForTimeout(200);
check('Shift-click adds a second line: two picked', [(await MS('lineEdit')).picked.slice().sort(), await page.textContent('#ms-xedit-sel')], [[two[0].id, two[1].id].sort(), '2 lines picked']);
await page.click('#ms-xedit-delete');
await page.click('#ms-xedit-apply');
await page.waitForFunction(() => window.NSO_MICROSCOPE.lineEdit().rounds === 1, null, { timeout: 120000 });
await settled();
const L3 = await MS('lineEditLines');
check('Delete and Apply: two lines fewer on the layer, the two gone', [L3.length, two.some((t) => L3.some((l) => samePts(l.pts, t.pts)))], [L0.length - 2, false]);
await page.click('#ms-xedit-revert');
await page.waitForFunction(() => window.NSO_MICROSCOPE.lineEdit().rounds === 0, null, { timeout: 120000 });
await settled();
const L4 = await MS('lineEditLines'), same = await page.evaluate(async () => {
  const b = window.NSO_Print.card.fileBytes(), g = new TextDecoder().decode(await window.NSO3MFRead.openZip(b).read('Metadata/plate_1.gcode'));
  return g === window.NSO_MICROSCOPE.lineEditText() && !/NSO_EDIT/.test(g);
});
check('Revert: the file as it came - both lines back, no hand edit left in its G-code', [L4.length, two.every((t) => L4.some((l) => samePts(l.pts, t.pts))), same], [L0.length, true, true]);
check('no page errors', errors, []);

await browser.close();
served.srv.close();
process.exit(check.report() ? 1 : 0);
