#!/usr/bin/env node
/*
 * print:filament-add - Add filament... on the Filament lists (app-print.js filamentAdder; docs/FILAMENTS.md "Your own filaments").
 *
 * The owner, 2026-12-04: "an off brand PETG on the mini right now - can you make an 'add filament' option to the filament dropdown, so I can
 * add filaments and go into calibration?" A name and the filament it starts as: it prints as that one until Calibrate dials it in, under its
 * own id, on both lists, kept across a reload; a calibration file carries it.
 */
import { chromium } from 'playwright';
import { serveRoot, routeCdn, mkCheck, launchOpts } from './cth-test/browser-lib.mjs';

const check = mkCheck();
const served = await serveRoot();
const browser = await chromium.launch(launchOpts());
const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
routeCdn(page);
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('dialog', (d) => d.accept());
const ready = async () => {
  await page.waitForFunction('window.state && window.state.ready', null, { timeout: 30000 });
  await page.evaluate(() => { const m = document.getElementById('menu-supports'); if (!m.open) { m.open = true; m.dispatchEvent(new Event('toggle')); } });
  await page.waitForFunction(() => window.NSO_Print.card.state().template, null, { timeout: 30000 });
};
await page.goto(served.base + '/index.html', { waitUntil: 'load' });
await page.evaluate(() => { localStorage.removeItem('nso.filaments.custom'); localStorage.removeItem('nso.calibration.v1'); });
await page.reload({ waitUntil: 'load' });
await ready();
const val = (id) => page.evaluate((i) => document.getElementById(i).value, id);

check('both lists end in + Add filament...', await page.evaluate(() => ['slice-set-filament', 'cal-filament'].map((i) => { const o = document.getElementById(i).options; return o[o.length - 1].value; })), ['__add', '__add']);
await page.selectOption('#slice-set-filament', 'elegoo-petg');
await page.selectOption('#slice-set-filament', '__add');
await page.waitForTimeout(100);
check('picked: the form opens, the list goes back to ELEGOO PETG, and the new one starts as it',
  [await page.evaluate(() => !document.getElementById('filament-add').hidden), await val('slice-set-filament'), await val('filament-add-base')], [true, 'elegoo-petg', 'elegoo-petg']);
await page.fill('#filament-add-name', 'Overture PETG');
await page.click('#filament-add-ok');
await page.waitForTimeout(150);
check('Add: on both lists and picked, its own id (PETG in it, so the tests read it as PETG), printing as ELEGOO PETG (245 C on the A1 mini)',
  [await val('slice-set-filament'), await val('cal-filament'), await val('slice-set-nozzle-temp'), await page.evaluate(() => window.NSO_Print.card.settings().filament)],
  ['custom-petg-overture-petg', 'custom-petg-overture-petg', '245', 'custom-petg-overture-petg']);
check('...Remove is offered for it', await page.evaluate(() => { const b = document.getElementById('filament-remove'); return !b.hidden && b.textContent; }), 'Remove Overture PETG');
check('...the PETG cooling steps for it are PETG\'s (20, 50, 80 %)', await page.evaluate(() => { const t = window.NSO_Calibrate.test('qfan'); return t.plan(window.NSO_Calibrate.card.context(), t.params(window.NSO_Calibrate.card.context())).bands.map((b) => b.value); }), [20, 50, 80]);

console.log('-- from the Calibrate panel\'s list, and a reload');
await page.evaluate(() => window.NSO_Calibrate.card.mode('cal'));
await page.selectOption('#cal-filament', '__add');
await page.waitForTimeout(100);
check('Add filament... on Calibrate\'s list opens the form there', await page.evaluate(() => { const f = document.getElementById('filament-add'); return !f.hidden && !!f.closest('#cal-panel'); }), true);
await page.fill('#filament-add-name', 'Sunlu PLA');
await page.selectOption('#filament-add-base', 'bambu-pla-basic');
await page.click('#filament-add-ok');
await page.waitForTimeout(150);
check('...picked on both lists, starting as Bambu PLA Basic', [await val('cal-filament'), await val('slice-set-filament')], ['custom-pla-sunlu-pla', 'custom-pla-sunlu-pla']);
await page.evaluate(() => window.NSO_Calibrate.card.store.put(window.NSO_Calibrate.card.context(), { nozzleTemp: 215 }));
const exported = await page.evaluate(() => window.NSO_Calibrate.card.exportCal());
check('a calibration file carries the filament its record names', JSON.parse(exported).filaments.map((c) => c.id), ['custom-pla-sunlu-pla']);
await page.reload({ waitUntil: 'load' });
await ready();
check('after a reload both are still on the lists, before Add filament...', await page.evaluate(() => [...document.getElementById('slice-set-filament').options].slice(-3).map((o) => o.value)),
  ['custom-petg-overture-petg', 'custom-pla-sunlu-pla', '__add']);
await page.evaluate(() => { localStorage.removeItem('nso.filaments.custom'); localStorage.removeItem('nso.calibration.v1'); });
await page.reload({ waitUntil: 'load' });
await ready();
const taken = await page.evaluate((t) => window.NSO_Calibrate.card.takeFile(JSON.parse(t), 'nso-calibration.json'), exported);
check('Import of that file into an emptied browser: the filament comes back with its record', [taken && taken.added, await page.evaluate(() => window.nsoCustomFilaments.list().map((c) => c.id))], [1, ['custom-pla-sunlu-pla']]);

console.log('-- Remove');
await page.evaluate(() => { window.NSO_Calibrate.card.mode('print'); const e = document.getElementById('slice-set-filament'); e.value = 'custom-pla-sunlu-pla'; e.dispatchEvent(new Event('change', { bubbles: true })); });
await page.waitForTimeout(100);
await page.click('#filament-remove');
await page.waitForTimeout(150);
check('Remove: off both lists, the list back on what it started as', [await val('slice-set-filament'), await page.evaluate(() => [...document.getElementById('cal-filament').options].some((o) => o.value === 'custom-pla-sunlu-pla'))], ['bambu-pla-basic', false]);

check('no page error', errors, []);
await browser.close(); if (served.srv && served.srv.close) served.srv.close();
process.exit(check.report() ? 1 : 0);
