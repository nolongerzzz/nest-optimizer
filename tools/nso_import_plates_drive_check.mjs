#!/usr/bin/env node
/*
 * import:plates-drive - an import that does not fit one plate fills as many as it needs (docs/BEDS.md "An import over
 * several plates"), and the Print card opens at once on a plate of many pieces with Supports off.
 *
 *   node tools/nso_import_plates_drive_check.mjs
 *
 * The owner's stars (2026-12-02): 36 pieces from a Studio project over three plates came in on one, the ones past the
 * first set down in a row off to the right - off the screen, and into the slice (G-code out at X 1705, Print greyed out
 * in Studio); and the Print card took ~10 s to open, reading every piece's overhangs with Supports off.
 */
import { chromium } from 'playwright';
import { serveRoot, routeCdn, mkCheck, launchOpts } from './cth-test/browser-lib.mjs';

const check = mkCheck();

async function main() {
  const served = await serveRoot();
  const browser = await chromium.launch(launchOpts());
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  routeCdn(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(served.base + '/index.html', { waitUntil: 'load' });
  await page.waitForFunction('window.state && window.state.ready', null, { timeout: 30000 });
  await page.evaluate(() => { state.plate = 'a1mini'; const ps = document.getElementById('plate-select'); if (ps) { ps.value = 'a1mini'; ps.dispatchEvent(new Event('change', { bubbles: true })); } });

  console.log('-- forty 40 mm cubes, one after another');
  const r = await page.evaluate(() => {
    for (let i = 0; i < 40; i++) addModelFromZUpGeometry('cube ' + i, new THREE.BoxGeometry(40, 40, 40).toNonIndexed());
    const pl = getCurrentPlate();
    const off = state.placed.filter((p) => Math.abs(p.x) + p.width / 2 > pl.w / 2 || Math.abs(p.z) + p.depth / 2 > pl.d / 2).length;
    return { beds: NSO_BEDS.info().map((b) => b.placed), off, active: NSO_BEDS.activeNumber() };
  });
  check('they fill three plates, every one on its bed, the last plate active', [r.beds.length, r.beds.reduce((a, b) => a + b, 0), r.off, r.active], [3, 40, 0, 3]);
  const overlap = await page.evaluate(() => {
    let n = 0;
    for (let i = 0; i < state.placed.length; i++) for (let j = i + 1; j < state.placed.length; j++) {
      const a = state.placed[i], b = state.placed[j];
      if (Math.abs(a.x - b.x) < (a.width + b.width) / 2 && Math.abs(a.z - b.z) < (a.depth + b.depth) / 2) n++;
    }
    return n;
  });
  check('...none overlapping on the last plate', overlap, 0);
  const full = await page.evaluate(() => {
    for (let i = 0; i < 200; i++) addModelFromZUpGeometry('more ' + i, new THREE.BoxGeometry(40, 40, 40).toNonIndexed());
    return NSO_BEDS.count();
  });
  check('six plates is the most: past that, pieces still come in (beside the last plate, as before)', full, 6);

  console.log('-- the Print card on a plate of many pieces, Supports off');
  await page.evaluate(() => { NSO_BEDS.activate(0); document.getElementById('sup-on').checked = false; });
  const ms = await page.evaluate(async () => {
    const t0 = performance.now();
    const m = document.getElementById('menu-supports'); m.open = true; m.dispatchEvent(new Event('toggle'));
    await new Promise((go) => requestAnimationFrame(() => setTimeout(go, 0)));
    return performance.now() - t0;
  });
  console.log('   opened in ' + ms.toFixed(0) + ' ms');
  check('it opens in under 2 s (it read every piece\'s overhangs: ~10 s on the owner\'s 36 stars)', ms < 2000, true);

  console.log('-- the Supports box remembers');
  await page.evaluate(() => { const b = document.getElementById('sup-on'); b.checked = false; b.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction('window.state && window.state.ready', null, { timeout: 30000 });
  check('unticked, it is still unticked after a reload (it came back ticked: ~10 s to open the card on a plate of stars)', await page.evaluate(() => document.getElementById('sup-on').checked), false);
  await page.evaluate(() => { const b = document.getElementById('sup-on'); b.checked = true; b.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction('window.state && window.state.ready', null, { timeout: 30000 });
  check('...and ticked, ticked', await page.evaluate(() => document.getElementById('sup-on').checked), true);

  check('no page error', errors, []);
  await browser.close(); if (served.srv && served.srv.close) served.srv.close();
  process.exit(check.report() ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
