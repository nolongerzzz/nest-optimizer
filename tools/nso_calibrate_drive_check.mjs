#!/usr/bin/env node
/*
 * print:calibrate-drive - the Print card's Calibrate section in the real page (app-calibrate.js, docs/CALIBRATION.md).
 *
 *   node tools/nso_calibrate_drive_check.mjs      (screenshots in tools/calibrate-out/)
 *
 * The section opens with what the card is set to; Put on plate drops the temperature tower and sets the rows (supports off); Slice prints
 * it with its bands; a result saved goes into the rows and the record; another filament and back brings the record into the rows again; a
 * spool is its own record; the flow squares slice with their own extrusion; Done testing turns the test rows off. No page error.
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
  await page.evaluate(() => { localStorage.removeItem('nso.calibration.v1'); state.plate = 'a1mini'; const ps = document.getElementById('plate-select'); if (ps) { ps.value = 'a1mini'; ps.dispatchEvent(new Event('change', { bubbles: true })); } });
  await page.evaluate(() => { const m = document.getElementById('menu-supports'); m.open = true; m.dispatchEvent(new Event('toggle')); });
  await page.waitForFunction(() => window.NSO_Print.card.state().template, null, { timeout: 30000 });
  await page.evaluate(() => { const s = document.getElementById('print-sec-calibrate'); s.open = true; s.dispatchEvent(new Event('toggle')); });
  const val = (id) => page.evaluate((i) => { const e = document.getElementById(i); return e ? (e.type === 'checkbox' ? e.checked : e.value) : null; }, id);
  const text = (id) => page.evaluate((i) => (document.getElementById(i) || {}).textContent || '', id);
  const set = (id, v) => page.evaluate(([i, x]) => { const e = document.getElementById(i); e.value = String(x); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, [id, v]);
  const sliceNow = async () => {
    await page.click('#btn-sup-all');
    await page.waitForFunction(() => window.NSO_Print.card.state().busy, null, { timeout: 10000 }).catch(() => {});
    await page.waitForFunction(() => !window.NSO_Print.card.state().busy && window.NSO_Print.card.fresh(), null, { timeout: 180000 });
    return text('slice-readout');
  };

  console.log('-- the section');
  check('it says what it is for: the A1 mini, its 0.4 stainless nozzle, the profile\'s PLA', await text('cal-for'), 'For A1 mini, 0.4 mm stainless, Profile (PLA).');
  check('nothing dialed in yet', /Nothing dialed in yet/.test(await text('cal-record')), true);
  check('five tests, numbered', await page.evaluate(() => [...document.querySelectorAll('.cal-test .cal-n')].map((e) => e.textContent).join('')), '12345');
  check('the tower starts at 230 C (PLA\'s 220 + 10), 5 C a band', [await val('cal-temp-start'), await val('cal-temp-step')], ['230', '-5']);
  await set('cal-nozzle-material', 'hardened');
  check('hardened steel: the tower starts 10 C hotter, and the section says why', [await val('cal-temp-start'), /Hardened steel moves heat/.test(await text('cal-advice'))], ['240', true]);
  await page.locator('#print-sec-calibrate').screenshot({ path: join(SHOTS, 'section.png') });

  console.log('-- the temperature tower');
  await set('cal-temp-bands', 3);
  await page.click('#cal-temp-put');
  check('Put on plate: one piece, the tower', await page.evaluate(() => state.placed.length), 1);
  check('...the rows set to print it (240, -5 a band of 8 mm) and supports off', [await val('slice-set-nozzle-temp'), await val('slice-set-temp-step'), await val('slice-set-temp-band'), await val('sup-on')], ['240', '-5', '8', false]);
  check('...its bands listed', await text('cal-temp-bands-list'), '0-8 mm: 240 °C · 8-16 mm: 235 °C · 16-24 mm: 230 °C');
  const ro = await sliceNow();
  check('Slice: it prints with its temperature bands', /240/.test(ro) && /230/.test(ro), true);
  console.log('   ' + ro);
  await page.fill('#cal-temp-result', '235');
  await page.click('#cal-temp-save');
  check('Save: the rows hold 235 (first layer too: the profile prints its first layer at the nozzle\'s), the steps off', [await val('slice-set-nozzle-temp'), await val('slice-set-first-temp'), await val('slice-set-temp-step')], ['235', '235', '0']);
  check('...and the record says so', await text('cal-record'), 'Dialed in: 235 °C.');
  await page.selectOption('#slice-set-filament', 'elegoo-petg');
  await page.waitForTimeout(100);
  check('another filament: its own rows, nothing dialed in', [await val('slice-set-nozzle-temp'), /Nothing dialed in/.test(await text('cal-record'))], ['245', true]);
  check('...and PETG\'s fan swing is spelled out', /40 % on layers that take more than 30 s, rising to 90 %/.test(await text('cal-advice')), true);
  await page.selectOption('#cal-symptom', 'bonding');
  check('"Layers split" marks Temperature and Cooling', await page.evaluate(() => [...document.querySelectorAll('.cal-test.is-suggested')].map((e) => e.id)), ['cal-test-temp', 'cal-test-fan']);
  await page.selectOption('#slice-set-filament', 'profile');
  await page.waitForTimeout(100);
  check('back to the PLA: the record fills the row again', await val('slice-set-nozzle-temp'), '235');
  await set('cal-spool', 'PLA Glow');
  check('a named spool is its own record (nothing dialed in for it yet)', /Nothing dialed in/.test(await text('cal-record')), true);
  check('...and a glow spool gets its line', /glow and carbon fibre also wear/.test(await text('cal-advice')), true);
  await page.locator('#print-sec-calibrate').screenshot({ path: join(SHOTS, 'section-saved.png') });

  console.log('-- the flow squares');
  await page.evaluate(() => { document.getElementById('btn-clear-plate').click(); });
  await page.evaluate(() => { const m = document.getElementById('menu-supports'); m.open = true; m.dispatchEvent(new Event('toggle')); const s = document.getElementById('print-sec-calibrate'); s.open = true; });
  await set('cal-flow-bands', 3);
  await page.click('#cal-flow-put');
  check('three squares on the plate, named for their share', await page.evaluate(() => state.models.filter((m) => /^Flow ratio test/.test(m.name)).map((m) => m.name)), ['Flow ratio test -10 %', 'Flow ratio test -5 %', 'Flow ratio test 0 %']);
  const ro2 = await sliceNow();
  check('Slice: the readout counts the squares with their own flow', /flow squares 2/.test(ro2), true);
  console.log('   ' + ro2);
  await page.fill('#cal-flow-result', '-5');
  await page.click('#cal-flow-save');
  check('Save -5 %: the flow ratio row is 0.98 x 0.95', await val('slice-set-flow-ratio'), '0.931');
  await set('slice-set-fan-test', '0, 20, 5');
  await page.click('#cal-done');
  check('Done testing: the test rows off', [await val('slice-set-fan-test'), await val('slice-set-flow-test'), await val('slice-set-pa-test'), await val('slice-set-temp-step')], ['', '', '', '0']);
  check('the record is in localStorage, one per combination', await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('nso.calibration.v1') || '{}')).sort()),
    ['a1mini|0.4|hardened|profile|', 'a1mini|0.4|hardened|profile|pla glow']);
  await page.screenshot({ path: join(SHOTS, 'page.png') });

  check('no page error', errors, []);
  await browser.close(); if (served.srv && served.srv.close) served.srv.close();
  process.exit(check.report() ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
