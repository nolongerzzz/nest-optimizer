#!/usr/bin/env node
/*
 * print:calibrate-drive - the Print card's Calibrate section in the real page (app-calibrate.js, docs/CALIBRATION.md).
 *
 *   node tools/nso_calibrate_drive_check.mjs      (screenshots in tools/calibrate-out/)
 *
 * Print / Calibrate at the top of the card: Calibrate hides the print rows and keeps the printer and Slice. "The first layers fail" marks
 * the first layer print; it slices to two layers and its outcome moves the bed and first layer; the short tower replaces it on the plate,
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
  check('the filament is picked here too, the same choice as Print\'s', await page.evaluate(() => [...document.getElementById('cal-filament').options].map((o) => o.value)), ['profile', 'cr-tpu', 'elegoo-petg']);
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
  check('First layer: five squares on the plate', await page.evaluate(() => state.models.filter((m) => /^First layer test/.test(m.name)).length), 5);
  const above = await page.evaluate(() => { const y = (id) => document.getElementById(id).getBoundingClientRect().top; return [y('print-printer') < y('cal-filament'), y('cal-filament') < y('btn-sup-all')]; });
  check('in Calibrate the printer is above the panel, the slice rows under it', above, [true, true]);
  await page.click('#cal-first-slice');
  await page.waitForFunction(() => /^Sliced: /.test(document.getElementById('cal-status').textContent), null, { timeout: 180000 });
  const ro = await text('slice-readout');
  check('the test\'s own Slice: two layers, and it says so in the panel', [/^2 layers/.test(ro), (await text('cal-status')).indexOf(ro) > 0], [true, true]);
  console.log('   ' + ro);
  check('its result is a list of what it can look like', await page.evaluate(() => [...document.getElementById('cal-first-result').options].map((o) => o.value)), ['', 'good', 'gaps', 'rough', 'lift', 'nostick', 'uneven']);
  await page.selectOption('#cal-first-result', 'nostick');
  await page.click('#cal-first-save');
  check('"Did not stick": the bed and the first layer 5 C warmer, in the rows (PLA: 65 -> 70, 220 -> 225)', [await val('slice-set-bed-temp'), await val('slice-set-first-temp')], ['70', '225']);
  check('...and it says what to do (wash the plate)', /dish soap/.test(await text('cal-status')), true);
  check('...the test is marked done', [await page.evaluate(() => document.getElementById('cal-test-first').classList.contains('is-done')), await text('cal-first-done')], [true, 'Done: Did not stick, or came loose']);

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
  check('Save: 225 in the rows, the steps off; the first layer keeps the 5 C the first test gave it', [await val('slice-set-nozzle-temp'), await val('slice-set-temp-step'), await val('slice-set-first-temp')], ['225', '0', '225']);
  check('the record', await text('cal-record'), 'Dialed in: 225 °C, bed 70 °C.');

  console.log('-- another filament and back');
  await page.selectOption('#cal-filament', 'elegoo-petg');
  await page.waitForTimeout(100);
  check('PETG from the panel: the Print side follows, its own rows, nothing dialed in', [await val('slice-set-filament'), await val('slice-set-nozzle-temp'), /Nothing dialed in/.test(await text('cal-record'))], ['elegoo-petg', '245', true]);
  check('...PETG\'s fan swing in the notes', /40 % on layers that take more than 30 s, rising to 90 %/.test(await text('cal-advice')), true);
  await page.selectOption('#cal-filament', 'profile');
  await page.waitForTimeout(100);
  await set('cal-spool', 'PLA Glow');
  check('back to PLA Glow: the record fills the rows again', [await val('slice-set-nozzle-temp'), await val('slice-set-bed-temp')], ['225', '70']);

  console.log('-- a full test, and Done testing');
  await page.evaluate(() => { document.getElementById('cal-group-fine').open = true; });
  await set('cal-flow-bands', 3);
  await page.click('#cal-flow-put');
  check('the full flow squares, the tower off', await page.evaluate(() => state.models.map((m) => m.name)), ['Flow ratio test -10 %', 'Flow ratio test -5 %', 'Flow ratio test 0 %']);
  await page.selectOption('#cal-flow-result', '-5');
  await page.click('#cal-flow-save');
  check('Save -5 %: the flow ratio row is 0.98 x 0.95', await val('slice-set-flow-ratio'), '0.931');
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
