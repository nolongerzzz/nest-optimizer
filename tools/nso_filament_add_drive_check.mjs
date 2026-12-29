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
check('...its panel (Starts as, Temp range, Remove) is Calibrate\'s alone: hidden on the Print side', await page.evaluate(() => document.getElementById('filament-own').hidden), true);
check('...the PETG cooling steps for it are PETG\'s (20, 50, 80 %)', await page.evaluate(() => { const t = window.NSO_Calibrate.test('qfan'); return t.plan(window.NSO_Calibrate.card.context(), t.params(window.NSO_Calibrate.card.context())).bands.map((b) => b.value); }), [20, 50, 80]);

console.log('-- it slices as what it starts as (the slice runs in a worker, which has no localStorage)');
/* the owner's JAYO PETG (2026-12-04), added starting as ELEGOO PETG: its slice was the profile's PLA - 190 to 240 C, its tower refused */
const sliceCfg = async () => {
  await page.evaluate(() => { if (!state.placed.length) addModelFromZUpGeometry('cube', new THREE.BoxGeometry(10, 2, 10).toNonIndexed()); });
  await page.click('#btn-sup-all');
  await page.waitForFunction(() => window.NSO_Print.card.state().busy, null, { timeout: 10000 }).catch(() => {});
  await page.waitForFunction(() => !window.NSO_Print.card.state().busy && window.NSO_Print.card.fresh(), null, { timeout: 180000 });
  return page.evaluate(() => { const z = window.NSO3MFRead.openZip(window.NSO_Print.card.fileBytes()); return z.read('Metadata/project_settings.config').then((d) => { const c = JSON.parse(new TextDecoder().decode(d)); return [c.filament_type[0], c.nozzle_temperature_range_low[0], c.nozzle_temperature_range_high[0], c.nozzle_temperature[0]]; }); });
};
await page.evaluate(() => { document.getElementById('sup-on').checked = false; });
check('sliced: PETG, ELEGOO PETG\'s range and temperature (220 - 270, 245) - not the profile\'s PLA (190 - 240, 220)', await sliceCfg(), ['PETG', '220', '270', '245']);
await page.evaluate(() => window.NSO_Calibrate.card.mode('cal'));
check('its own panel in Calibrate: starts as ELEGOO PETG, its range 220 - 270', await page.evaluate(() => [!document.getElementById('filament-own').hidden, document.getElementById('filament-own-base').value, document.getElementById('filament-own-lo').value, document.getElementById('filament-own-hi').value]),
  [true, 'elegoo-petg', '220', '270']);
await page.waitForTimeout(100);
await page.evaluate(() => { document.getElementById('filament-own-lo').value = '220'; const h = document.getElementById('filament-own-hi'); h.value = '250'; h.dispatchEvent(new Event('change', { bubbles: true })); });
await page.waitForTimeout(150);
check('the spool\'s own range (220 - 250, the owner\'s JAYO\'s label) goes into the slice', await sliceCfg(), ['PETG', '220', '250', '245']);
await page.evaluate(() => window.NSO_Calibrate.card.store.put(window.NSO_Calibrate.card.context(), { firstFlow: 115 }));
await page.evaluate(() => { const s = document.getElementById('filament-own-base'); s.value = 'bambu-petg-basic'; s.dispatchEvent(new Event('change', { bubbles: true })); });   /* (its row is not shown) */
await page.waitForTimeout(150);
check('...starts as Bambu PETG Basic instead: its id and what was dialed in stay, its range is the new base\'s', [await val('slice-set-filament'), await page.evaluate(() => (window.NSO_Calibrate.card.store.get(window.NSO_Calibrate.card.context()) || {}).firstFlow), await val('filament-own-lo')],
  ['custom-petg-overture-petg', 115, '230']);

/* the owner's JAYO PETG (2026-12-04): in Calibrate the panel was under the Print side's list, hidden there - its range never showed */
await page.evaluate(() => window.NSO_Calibrate.card.mode('cal'));
await page.waitForTimeout(100);
check('in Calibrate its panel is under Calibrate\'s list, shown', await page.evaluate(() => { const o = document.getElementById('filament-own'); return [!o.hidden, !!o.closest('#cal-panel'), !!(o.offsetWidth || o.offsetHeight)]; }), [true, true, true]);
await page.waitForTimeout(100);
await page.evaluate(() => { document.getElementById('filament-own-lo').value = '220'; const h = document.getElementById('filament-own-hi'); h.value = '250'; h.dispatchEvent(new Event('change', { bubbles: true })); });
await page.waitForTimeout(150);
await page.waitForFunction(() => { const b = window.NSO_Calibrate.card.context().base; return b && b.rangeHigh === 250; }, null, { timeout: 5000 }).catch(() => {});
check('...its range set there is the temperature test\'s: the tower from 250 down to 220', await page.evaluate(() => { const t = window.NSO_Calibrate.test('temp'), c = window.NSO_Calibrate.card.context(); const p = t.params(c); return [p.start, p.start + (p.bands - 1) * p.step]; }), [250, 220]);
await page.evaluate(() => window.NSO_Calibrate.card.mode('print'));
await page.waitForTimeout(100);
check('...and back in Print it is hidden', await page.evaluate(() => document.getElementById('filament-own').hidden), true);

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
check('a calibration file carries the filaments its records name', JSON.parse(exported).filaments.map((c) => c.id), ['custom-petg-overture-petg', 'custom-pla-sunlu-pla']);
await page.reload({ waitUntil: 'load' });
await ready();
check('after a reload both are still on the lists, before Add filament...', await page.evaluate(() => [...document.getElementById('slice-set-filament').options].slice(-3).map((o) => o.value)),
  ['custom-petg-overture-petg', 'custom-pla-sunlu-pla', '__add']);
await page.evaluate(() => { localStorage.removeItem('nso.filaments.custom'); localStorage.removeItem('nso.calibration.v1'); });
await page.reload({ waitUntil: 'load' });
await ready();
const taken = await page.evaluate((t) => window.NSO_Calibrate.card.takeFile(JSON.parse(t), 'nso-calibration.json'), exported);
check('Import of that file into an emptied browser: the filaments come back with their records', [taken && taken.added, await page.evaluate(() => window.nsoCustomFilaments.list().map((c) => c.id))], [2, ['custom-petg-overture-petg', 'custom-pla-sunlu-pla']]);

console.log('-- a clear filament: stamped tags');
/* the owner's JAYO PETG - Clear (2026-12-04): raised digits vanish in clear plastic */
await page.evaluate(() => { const id = window.nsoCustomFilaments.add('JAYO PETG- Clear', 'elegoo-petg'); window.NSO_Calibrate.card.mode('cal'); const e = document.getElementById('slice-set-filament'); e.value = id; e.dispatchEvent(new Event('change', { bubbles: true })); });
await page.waitForTimeout(150);
check('a filament named Clear: Tags starts Stamped, and its flow squares\' tabs are 1.2 mm with the digits sunk', await page.evaluate(() => {
  const c = window.NSO_Calibrate.card.context(), t = window.NSO_Calibrate.test('qflow'), so = t.plan(c, t.params(c)).pieces[0].soup;
  let top = 0; for (let k = 2; k < so.length; k += 3) if (so[k - 1] < -0.01) top = Math.max(top, so[k]);
  return [document.getElementById('cal-tags').value, c.tagStyle, +top.toFixed(3)]; }), ['stamped', 'stamped', 1.2]);
await page.selectOption('#cal-tags', 'raised');
await page.waitForTimeout(100);
check('...set Raised for it, it stays raised for that filament', await page.evaluate(() => window.NSO_Calibrate.card.context().tagStyle), 'raised');
await page.evaluate(() => window.NSO_Calibrate.card.mode('print'));

console.log('-- Remove');
await page.evaluate(() => { window.NSO_Calibrate.card.mode('cal'); const e = document.getElementById('slice-set-filament'); e.value = 'custom-pla-sunlu-pla'; e.dispatchEvent(new Event('change', { bubbles: true })); });
await page.waitForTimeout(100);
await page.click('#filament-remove');
await page.waitForTimeout(150);
check('Remove: off both lists, the list back on what it started as', [await val('slice-set-filament'), await page.evaluate(() => [...document.getElementById('cal-filament').options].some((o) => o.value === 'custom-pla-sunlu-pla'))], ['bambu-pla-basic', false]);

check('no page error', errors, []);
await browser.close(); if (served.srv && served.srv.close) served.srv.close();
process.exit(check.report() ? 1 : 0);
