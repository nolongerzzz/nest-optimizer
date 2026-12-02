#!/usr/bin/env node
/*
 * print:calibrate-drive - the Print card's Calibrate section in the real page (app-calibrate.js, docs/CALIBRATION.md).
 *
 *   node tools/nso_calibrate_drive_check.mjs      (screenshots in tools/calibrate-out/)
 *
 * Print / Calibrate at the top of the card: Calibrate hides the print rows and keeps the printer and Slice. "The first layers fail" marks
 * the first layer flow print; its five tagged squares slice, the tag picked goes into First layer flow, and a second run centres on it; the
 * short tower replaces them on the plate,
 * slices with its bands and is read from a list; the filament picked in the panel is the card's; the record comes back with its spool; a
 * full test; Done testing; the mode is remembered. No page error.
 */
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { serveRoot, routeCdn, mkCheck, launchOpts, ROOT } from './cth-test/browser-lib.mjs';

const SHOTS = join(ROOT, 'tools', 'calibrate-out');
const check = mkCheck();

async function main() {
  await mkdir(SHOTS, { recursive: true });
  const served = await serveRoot();
  const browser = await chromium.launch(launchOpts());
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  routeCdn(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => d.accept());
  await page.goto(served.base + '/index.html', { waitUntil: 'load' });
  await page.waitForFunction('window.state && window.state.ready', null, { timeout: 30000 });
  await page.waitForFunction(() => !!window.NSO_Calibrate && !!window.NSO_Print && !!window.NSO_Print.card, null, { timeout: 30000 });
  await page.evaluate(() => { localStorage.removeItem('nso.calibration.v1'); localStorage.removeItem('nso.print.mode'); localStorage.removeItem('nso.calibration.nozzle'); localStorage.removeItem('nso.calibration.spool'); state.plate = 'a1mini'; const ps = document.getElementById('plate-select'); if (ps) { ps.value = 'a1mini'; ps.dispatchEvent(new Event('change', { bubbles: true })); } });
  await page.evaluate(() => { const m = document.getElementById('menu-supports'); m.open = true; m.dispatchEvent(new Event('toggle')); });
  await page.waitForFunction(() => window.NSO_Print.card.state().template, null, { timeout: 30000 });
  const val = (id) => page.evaluate((i) => { const e = document.getElementById(i); return e ? (e.type === 'checkbox' ? e.checked : e.value) : null; }, id);
  const text = (id) => page.evaluate((i) => (document.getElementById(i) || {}).textContent || '', id);
  const shown = (id) => page.evaluate((i) => { const e = document.getElementById(i); return !!e && !!(e.offsetWidth || e.offsetHeight); }, id);
  const set = (id, v) => page.evaluate(([i, x]) => { const e = document.getElementById(i); e.value = String(x); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, [id, v]);
  const sliceNow = async () => {
    await page.click('#btn-sup-all');
    await page.waitForFunction(() => window.NSO_Print.card.state().busy, null, { timeout: 10000 }).catch(() => {});
    await page.waitForFunction(() => !window.NSO_Print.card.state().busy && window.NSO_Print.card.fresh(), null, { timeout: 180000 });
    return text('slice-readout');
  };

  console.log('-- the switch');
  check('the card opens on Print: the print rows shown, the panel hidden', [await shown('slice-set-filament'), await shown('cal-panel'), await shown('print-mode-cal')], [true, false, true]);
  await page.click('#print-mode-cal');
  check('Calibrate: the panel; the printer, its nozzle and Slice stay; the print rows and sections go',
    [await shown('cal-panel'), await shown('print-printer'), await shown('slice-set-nozzle'), await shown('btn-sup-all'), await shown('slice-readout'),
     await shown('slice-set-filament'), await shown('sup-on'), await shown('print-sec-printer'), await shown('sup-preset')], [true, true, true, true, true, false, false, false, false]);
  check('it says what it is for: the A1 mini, its 0.4 stainless nozzle, the profile\'s PLA', await text('cal-for'), 'For A1 mini, 0.4 mm stainless, Profile (PLA).');
  check('Quick start is open; What\'s wrong?, Full tests and the notes are shut',
    await page.evaluate(() => ['quick', 'wrong', 'fine', 'notes'].map((g) => document.getElementById('cal-group-' + g).open)), [true, false, false, false]);
  check('the filament is picked here too, the same choice as Print\'s', await page.evaluate(() => [...document.getElementById('cal-filament').options].map((o) => o.value)), ['profile', 'cr-tpu', 'elegoo-petg', 'bambu-pla-basic', 'bambu-pla-glow', 'bambu-pla-matte', 'bambu-pla-silk', 'bambu-petg-basic', 'bambu-petg-matte']);
  await set('cal-nozzle-material', 'hardened');
  await set('cal-spool', 'PLA Glow');
  check('hardened steel and a glow spool: their notes', [/Hardened steel moves heat/.test(await text('cal-advice')), /glow and carbon fibre also wear/.test(await text('cal-advice'))], [true, true]);
  await page.locator('#supports-card').screenshot({ path: join(SHOTS, 'calibrate.png') });

  console.log('-- What\'s wrong? -> the first layer');
  await page.evaluate(() => { document.getElementById('cal-group-wrong').open = true; });
  await page.selectOption('#cal-symptom', 'firstlayer');
  check('"The first layers fail" marks First layer, then the short Temperature and Flow ratio', await page.evaluate(() => [...document.querySelectorAll('.cal-test.is-suggested')].map((e) => e.id)),
    ['cal-test-first', 'cal-test-qtemp', 'cal-test-qflow']);
  await page.click('#cal-first-put');
  check('First layer flow: ten tagged squares on the plate, named for their values', await page.evaluate(() => state.models.map((m) => m.name.replace(/.*\((\d+)\)$/, '$1'))),
    ['90', '95', '100', '105', '110', '115', '120', '125', '130', '135']);
  /* where they landed, in the slicer's frame: 90 - 110 the front row, 115 - 135 behind, none touching */
  const rowsAt = await page.evaluate(() => {
    const box = (p) => { let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (let i = 0; i < p.soup.length; i += 3) { x0 = Math.min(x0, p.soup[i]); x1 = Math.max(x1, p.soup[i]); y0 = Math.min(y0, p.soup[i + 1]); y1 = Math.max(y1, p.soup[i + 1]); } return { x0, x1, y0, y1, v: +p.name.replace(/.*\((\d+)\)$/, '$1') }; };
    const B = window.NSO_Print.card.readPieces().map(box);
    const overlap = B.some((a, i) => B.some((b, j) => j > i && a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1));
    const front = B.filter((b) => b.v <= 110), back = B.filter((b) => b.v > 110);
    return { overlap, frontInFront: Math.max(...front.map((b) => b.y1)) < Math.min(...back.map((b) => b.y0)), onPlate: B.every((b) => Math.abs(b.x0) < 90 && Math.abs(b.x1) < 90 && Math.abs(b.y0) < 90 && Math.abs(b.y1) < 90) };
  });
  check('...two rows, 90 - 110 in front, none touching, all on the plate', rowsAt, { overlap: false, frontInFront: true, onPlate: true });
  await page.screenshot({ path: join(SHOTS, 'first-layer-plate.png') });
  /* the tag as it goes to the slicer: in front of its square (-y, the printer's front) and reading left to right from there - "90": the 9's
     full middle row on the left, the 0's two single pixels on the right */
  const tagRead = await page.evaluate(() => {
    const p = window.NSO_Print.card.readPieces().find((x) => /\(90\)$/.test(x.name)), s = p.soup;
    let z0 = Infinity, ay = 0, an = 0;
    for (let i = 0; i < s.length; i += 3) { z0 = Math.min(z0, s[i + 2]); ay += s[i + 1]; an++; }
    /* the digits' top faces: triangles wholly 0.5 mm or more over the plate */
    const top = [];
    for (let t = 0; t < s.length; t += 9) if (s[t + 2] > z0 + 0.5 && s[t + 5] > z0 + 0.5 && s[t + 8] > z0 + 0.5) top.push([(s[t] + s[t + 3] + s[t + 6]) / 3, (s[t + 1] + s[t + 4] + s[t + 7]) / 3]);
    const ys = top.map((v) => v[1]), xs = top.map((v) => v[0]);
    const midY = (Math.min(...ys) + Math.max(...ys)) / 2, midX = (Math.min(...xs) + Math.max(...xs)) / 2;
    const row = top.filter((v) => Math.abs(v[1] - midY) < 0.6);
    /* "9" has its middle row whole (one box, two triangles), "0" two single pixels (four) */
    return { front: ys.reduce((a, b) => a + b, 0) / ys.length < ay / an, left: row.filter((v) => v[0] < midX).length, right: row.filter((v) => v[0] > midX).length };
  });
  check('the tag goes to the printer in front of its square and reads left to right ("90")', tagRead, { front: true, left: 2, right: 4 });
  const above = await page.evaluate(() => { const y = (id) => document.getElementById(id).getBoundingClientRect().top; return [y('print-printer') < y('cal-filament'), y('cal-filament') < y('btn-sup-all')]; });
  check('in Calibrate the printer is above the panel, the slice rows under it', above, [true, true]);
  await page.click('#cal-first-slice');
  await page.waitForFunction(() => /^Sliced: /.test(document.getElementById('cal-status').textContent), null, { timeout: 180000 });
  const ro = await text('slice-readout');
  check('the test\'s own Slice: one first layer and the tags\' two, five flow squares, and it says so in the panel', [/^3 layers/.test(ro), /flow squares 9/.test(ro), (await text('cal-status')).indexOf(ro) > 0], [true, true, true]);
  console.log('   ' + ro);
  check('its result: the squares\' tags', await page.evaluate(() => [...document.getElementById('cal-first-result').options].map((o) => o.textContent)), ['Which looked best?', '90 %', '95 %', '100 %', '105 %', '110 %', '115 %', '120 %', '125 %', '130 %', '135 %']);
  await page.selectOption('#cal-first-result', '105');
  await page.click('#cal-first-save');
  check('Save 105: the First layer flow row holds 105, as the tag said', await val('slice-set-first-flow'), '105');
  check('...the test is marked done', [await page.evaluate(() => document.getElementById('cal-test-first').classList.contains('is-done')), await text('cal-first-done')], [true, 'Done: 105 %']);
  await page.click('#cal-first-put');
  check('again: the squares from 105 (95 ... 142), the old ones off', await page.evaluate(() => state.models.map((m) => m.name.replace(/.*\((\d+)\)$/, '$1'))), ['95', '100', '105', '110', '116', '121', '126', '131', '137', '142']);

  console.log('-- the short temperature tower');
  await page.click('#cal-qtemp-put');
  check('the first layer squares come off, the tower goes on', await page.evaluate(() => state.models.map((m) => m.name)), ['Temperature tower 230-220']);
  check('...the rows set (230, -5 a 5 mm band), supports off', [await val('slice-set-nozzle-temp'), await val('slice-set-temp-step'), await val('slice-set-temp-band'), await val('sup-on')], ['230', '-5', '5', false]);
  const ro2 = await sliceNow();
  check('Slice: 15 mm, its three temperatures', /75 layers/.test(ro2) && /230, 225, 220/.test(ro2), true);
  console.log('   ' + ro2);
  check('pick a band from the list', await page.evaluate(() => [...document.getElementById('cal-qtemp-result').options].map((o) => o.textContent)), ['Which looked best?', '230 °C', '225 °C', '220 °C']);
  await page.selectOption('#cal-qtemp-result', '225');
  await page.click('#cal-qtemp-save');
  check('Save: 225 in the rows (the first layer with it), the steps off', [await val('slice-set-nozzle-temp'), await val('slice-set-temp-step'), await val('slice-set-first-temp')], ['225', '0', '225']);
  check('the record', await text('cal-record'), 'Dialed in: 225 °C, first layer flow 105 %.');

  console.log('-- another filament and back');
  await page.selectOption('#cal-filament', 'elegoo-petg');
  await page.waitForTimeout(100);
  check('PETG from the panel: the Print side follows, its own rows, nothing dialed in', [await val('slice-set-filament'), await val('slice-set-nozzle-temp'), /Nothing dialed in/.test(await text('cal-record'))], ['elegoo-petg', '245', true]);
  check('...PETG\'s fan swing in the notes', /40 % on layers that take more than 30 s, rising to 90 %/.test(await text('cal-advice')), true);
  await page.selectOption('#cal-filament', 'profile');
  await page.waitForTimeout(100);
  await set('cal-spool', 'PLA Glow');
  check('back to PLA Glow: the record fills the rows again', [await val('slice-set-nozzle-temp'), await val('slice-set-first-flow')], ['225', '105']);

  console.log('-- Bambu PLA Glow');
  await page.selectOption('#cal-filament', 'bambu-pla-glow');
  await page.waitForTimeout(100);
  check('Bambu PLA Glow from the panel: its own rows (220 C, 18 mm\u00b3/s)', [await val('slice-set-filament'), await val('slice-set-nozzle-temp'), await val('slice-set-max-flow')], ['bambu-pla-glow', '220', '18']);
  await set('cal-nozzle-material', 'stainless');
  check('...on a nozzle set as stainless, the Print side says it asks for hardened steel', /asks for a hardened steel nozzle/.test(await text('slice-filament-note')), true);
  await set('cal-nozzle-material', 'hardened');
  check('...set hardened: the line goes', /asks for a hardened steel nozzle/.test(await text('slice-filament-note')), false);
  check('...and the slice settings carry it', await page.evaluate(() => window.NSO_Print.card.settings().nozzleMat), 'hardened');
  await page.selectOption('#cal-filament', 'profile');
  await page.waitForTimeout(100);
  await set('cal-spool', 'PLA Glow');

  console.log('-- a full test, and Done testing');
  await page.evaluate(() => { document.getElementById('cal-group-fine').open = true; });
  await set('cal-flow-bands', 3);
  await page.click('#cal-flow-put');
  check('the full flow squares, tagged with their ratios, the tower off', await page.evaluate(() => state.models.map((m) => m.name)), ['Flow ratio test -10.2 % (0.88)', 'Flow ratio test -5.1 % (0.93)', 'Flow ratio test 0 % (0.98)']);
  await page.selectOption('#cal-flow-result', '0.93');
  await page.click('#cal-flow-save');
  check('Save 0.93: the flow ratio row is 0.93, as the tag said', await val('slice-set-flow-ratio'), '0.93');
  await set('slice-set-fan-test', '0, 20, 5');
  await page.click('#cal-done');
  check('Done testing: the test rows off', [await val('slice-set-fan-test'), await val('slice-set-flow-test'), await val('slice-set-pa-test'), await val('slice-set-temp-step')], ['', '', '', '0']);
  check('the record is in localStorage under its combination', await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('nso.calibration.v1') || '{}')).sort()),
    ['a1mini|0.4|hardened|profile|pla glow']);
  await page.locator('#supports-card').screenshot({ path: join(SHOTS, 'calibrate-done.png') });
  await page.click('#print-mode-print');
  check('back to Print: the print rows, the panel hidden', [await shown('slice-set-filament'), await shown('cal-panel')], [true, false]);
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => !!window.NSO_Calibrate && !!window.NSO_Calibrate.card, null, { timeout: 30000 });
  check('the mode is remembered (Print)', await page.evaluate(() => window.NSO_Calibrate.card.mode()), 'print');

  check('no page error', errors, []);
  await browser.close(); if (served.srv && served.srv.close) served.srv.close();
  process.exit(check.report() ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
