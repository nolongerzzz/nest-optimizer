#!/usr/bin/env node
/**
 * nest-optimizer / tools/gcode-test / gscope-layout-drive-check.mjs
 *
 * G-scope's LAYOUT - a guard (the owner, 2026-12-17, after a drive through
 * the reworked G-scope: preview mode, the toolpath bar in the head, Print
 * settings, web tools under the slider, Watch beside the Features list).
 * Driven through the real app in headless Chromium, at 1280 x 800, 1440 x 900
 * and 1920 x 1040:
 *
 *   1  FULL G-SCOPE, A SLICE. Nothing that stands over the view covers
 *      another: the card, BACK, the head (with the toolpath bar in it), the
 *      corner row, Print settings (summary, and the Full card / All settings
 *      view that runs top to bottom), the layer slider, web tools, the
 *      Features list and Watch's log. All of it inside the window. web tools
 *      directly under the slider; Watch comes in collapsed, and opened sits
 *      at the bottom, just right of the Features list.
 *   2  PREVIEW MODE (the Print card's Preview). The card, BACK and the corner
 *      Export are gone; the Preview card stands top-left, Watch on the left
 *      wall between it and the Features list; again nothing covers anything,
 *      and only the previewed plate stands; a drag on a piece turns the view and
 *      moves nothing; Watch collapses to its bar. The Full card view lists the
 *      card's settings itemized, one row each, grouped by its sections.
 *   3  WATCH ON THE MAIN PAGE, AND DRAGGED. Open, it stands just right of the
 *      open Print card; dragged by its head it floats where it was put (and
 *      stays there, per place, across the card shutting); a double-click on
 *      its head docks it again. In G-scope too.
 *
 * Usage: node tools/gcode-test/gscope-layout-drive-check.mjs
 */
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { serveRoot, routeCdn, mkCheck, launchOpts, ROOT } from '../cth-test/browser-lib.mjs';

const check = mkCheck();
const SLICE = 'fixtures/3mf/supportwithinsupport.gcode.3mf';   // 2,895 moves, 50 layers
const BOX = 'library/box_closed.stl';
const SIZES = [[1280, 800], [1440, 900], [1920, 1040]];

/** The boxes that stand over the view, as rectangles; a hidden one is left out. */
const boxes = (page) => page.evaluate(() => {
  const ids = ['ms-main-card', 'ms-step-back-hold', 'ms-head', 'ms-corner', 'ms-settings', 'ms-zr', 'ms-webtools', 'ms-legend-float',
               'nso-watch-panel', 'ms-preview-card'];
  const out = {};
  ids.forEach((id) => {
    const e = document.getElementById(id) || document.querySelector('.' + id);
    if (!e || !e.getClientRects().length || getComputedStyle(e).display === 'none' || getComputedStyle(e).visibility === 'hidden') return;
    const b = e.getBoundingClientRect();
    if (b.width < 1 || b.height < 1) return;
    out[id] = { x: b.left, y: b.top, r: b.right, b: b.bottom };
  });
  return { W: innerWidth, H: innerHeight, R: out,
           barInHead: !!document.querySelector('#ms-head #ms-mv:not([hidden])'),
           watchCollapsed: !!document.querySelector('#nso-watch-panel.is-collapsed'),
           live: window.NSO_MICROSCOPE.livePlates(), preview: window.NSO_MICROSCOPE.previewMode() };
});
const r4 = (b) => b && [b.x, b.y, b.r, b.b].map(Math.round);
/** Every pair that overlaps by more than half a pixel. */
function overlapping(R) {
  const ids = Object.keys(R), bad = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const a = R[ids[i]], b = R[ids[j]];
    if (a.x < b.r - 0.5 && b.x < a.r - 0.5 && a.y < b.b - 0.5 && b.y < a.b - 0.5) bad.push(ids[i] + ' x ' + ids[j]);
  }
  return bad;
}
const outside = (L) => Object.keys(L.R).filter((id) => { const b = L.R[id]; return b.x < -0.5 || b.y < -0.5 || b.r > L.W + 0.5 || b.b > L.H + 0.5; });

const served = await serveRoot();
const browser = await chromium.launch(launchOpts());
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
routeCdn(page);
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(served.base + '/index.html', { waitUntil: 'load' });
await page.waitForFunction('window.state && window.state.ready', null, { timeout: 30000 });
await page.evaluate(() => { try { localStorage.setItem('nso.watch.collapsed', '0'); } catch (e) { /* */ } window.NSOWatch.start(); });
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

// ---------------------------------------------------------------------------
console.log('\n--- 1. full G-scope, a slice ---');
await page.setInputFiles('#file-input', join(ROOT, SLICE));
await page.waitForFunction(() => window.NSO_MICROSCOPE.isOpen() && (window.NSO_MICROSCOPE.getDoc() || {}).kind === 'toolpath', null, { timeout: 60000 });
await page.waitForTimeout(400);
let L = await boxes(page);
check('Watch was open on the main page and comes into G-scope collapsed to its bar', [L.watchCollapsed, L.preview], [true, false]);
await page.click('#nso-watch-collapse');
for (const [w, h] of SIZES) {
  await page.setViewportSize({ width: w, height: h });
  await page.waitForTimeout(250); await frames();
  L = await boxes(page);
  const want = ['ms-main-card', 'ms-head', 'ms-corner', 'ms-settings', 'ms-zr', 'ms-webtools', 'ms-legend-float', 'nso-watch-panel'];
  check(w + 'x' + h + ': the card, the head (the toolpath bar in it), the corner, Print settings, the slider, web tools, Features and Watch all stand',
    [want.filter((id) => !L.R[id]), L.barInHead], [[], true]);
  check(w + 'x' + h + ': none of them covers another', overlapping(L.R), []);
  check(w + 'x' + h + ': all inside the window', outside(L), []);
  const zr = L.R['ms-zr'], web = L.R['ms-webtools'], lg = L.R['ms-legend-float'], wt = L.R['nso-watch-panel'];
  check(w + 'x' + h + ': web tools directly under the slider (its column, below it, at the bottom)',
    [Math.abs((web.x + web.r) / 2 - (zr.x + zr.r) / 2) <= 2, web.y >= zr.b - 0.5, web.b > h - 20], [true, true, true]);
  check(w + 'x' + h + ': Watch at the bottom, just right of the Features list', [wt.x >= lg.r - 0.5 && wt.x - lg.r <= 12, wt.b > h - 20], [true, true]);
  await page.click('#ms-settings-full'); await page.waitForTimeout(150);
  L = await boxes(page);
  const st = L.R['ms-settings'];
  check(w + 'x' + h + ': All settings runs top to bottom beside the slider and covers nothing', [overlapping(L.R), st.b > h - 20, st.r <= zr.x + 0.5], [[], true, true]);
  await page.click('#ms-settings-full'); await page.waitForTimeout(100);
}
await page.click('#ms-close');
await page.waitForFunction(() => !window.NSO_MICROSCOPE.isOpen());

// ---------------------------------------------------------------------------
console.log('\n--- 2. preview mode, the Print card\'s Preview ---');
await page.setViewportSize({ width: 1440, height: 900 });
const bytes = Array.from(await readFile(join(ROOT, BOX)));
await page.evaluate((b) => handleFiles([new File([new Uint8Array(b)], 'box.stl')]), bytes);
await page.waitForFunction(() => state.models.length === 1);
await page.click('#menu-supports > summary'); await page.waitForTimeout(500);
console.log('\n--- 3. Watch on the main page: beside the open Print card, dragged, docked ---');
const rectOf = (sel) => page.evaluate((q) => { const b = document.querySelector(q).getBoundingClientRect(); return { x: b.left, y: b.top, r: b.right, b: b.bottom }; }, sel);
let card = await rectOf('#menu-supports > .vp-menu-body'), wp = await rectOf('#nso-watch-panel');
check('the Print card open: Watch stands just right of it, at the bottom, inside the window',
  [wp.x >= card.r - 0.5 && wp.x - card.r <= 12, wp.b > 900 - 20, wp.r <= 1440], [true, true, true]);
const hd = await rectOf('#nso-watch-head');
await page.mouse.move(hd.x + 30, hd.y + 10); await page.mouse.down();
await page.mouse.move(hd.x + 230, hd.y - 290, { steps: 8 }); await page.mouse.up();
wp = await rectOf('#nso-watch-panel');
check('dragged by its head, it floats where it was put (and remembers it, for the main page)',
  [Math.abs(wp.x - (hd.x + 200)) <= 1.5, Math.abs(wp.y - (hd.y - 300)) <= 1.5,   /* within the pointer's whole-pixel rounding */ await page.evaluate(() => !!(window.NSOWatch.floating() && JSON.parse(localStorage.getItem('nso.watch.pos')).main))],
  [true, true, true]);
await page.click('#menu-supports > summary'); await page.waitForTimeout(300);
const wp2 = await rectOf('#nso-watch-panel');
check('the card shut: it stays where it was put', [Math.round(wp2.x - wp.x), Math.round(wp2.y - wp.y)], [0, 0]);
await page.click('#menu-supports > summary'); await page.waitForTimeout(400);
await page.dblclick('#nso-watch-head b');
wp = await rectOf('#nso-watch-panel'); card = await rectOf('#menu-supports > .vp-menu-body');
check('a double-click on its head docks it again, beside the card', [await page.evaluate(() => window.NSOWatch.floating()), wp.x >= card.r - 0.5 && wp.x - card.r <= 12], [null, true]);
await page.evaluate(() => document.getElementById('btn-sup-slice').click());   // Watch's log sits over the card on the main page
await page.waitForFunction(() => { const M = window.NSO_MICROSCOPE, d = M.isOpen() && M.getDoc(); return d && d.kind === 'toolpath' && M.previewMode(); }, null, { timeout: 180000 });
await page.waitForTimeout(400);
L = await boxes(page);
check('Preview opens preview mode with Watch collapsed, only the previewed plate standing', [L.preview, L.watchCollapsed, L.live.length], [true, true, 1]);
await page.click('#nso-watch-collapse');
for (const [w, h] of SIZES) {
  await page.setViewportSize({ width: w, height: h });
  await page.waitForTimeout(250); await frames();
  L = await boxes(page);
  check(w + 'x' + h + ': no card, no BACK; the Preview card, the head, Print settings, the slider, web tools, Features and Watch stand',
    [['ms-main-card', 'ms-step-back-hold'].filter((id) => L.R[id]), ['ms-preview-card', 'ms-head', 'ms-settings', 'ms-zr', 'ms-webtools', 'ms-legend-float', 'nso-watch-panel'].filter((id) => !L.R[id])],
    [[], []]);
  check(w + 'x' + h + ': none of them covers another', overlapping(L.R), []);
  check(w + 'x' + h + ': all inside the window', outside(L), []);
  const pv = L.R['ms-preview-card'], wt = L.R['nso-watch-panel'], lg = L.R['ms-legend-float'];
  check(w + 'x' + h + ': Watch on the left wall, between the Preview card and the Features list',
    { left: Math.abs(wt.x - pv.x) <= 2, belowCard: wt.y >= pv.b - 0.5, aboveFeatures: wt.b <= lg.y + 0.5, at: [r4(pv), r4(wt), r4(lg)] },
    { left: true, belowCard: true, aboveFeatures: true, at: [r4(pv), r4(wt), r4(lg)] });
}
await page.setViewportSize({ width: 1440, height: 900 }); await page.waitForTimeout(250);
// 2026-12-19: preview is a look, not a workbench - a drag on the piece orbits and takes nothing to another plate
const cam0 = await page.evaluate(() => window.NSO_MICROSCOPE.getView().camera.position.toArray().map((v) => +v.toFixed(2)));
await page.mouse.move(720, 470); await page.mouse.down(); await page.mouse.move(900, 420, { steps: 10 }); await page.mouse.up(); await page.waitForTimeout(300);
const pv = await page.evaluate(() => ({ live: window.NSO_MICROSCOPE.livePlates(), take: !!window.NSO_MICROSCOPE.plateDoc('take'), preview: window.NSO_MICROSCOPE.previewMode(),
  cam: window.NSO_MICROSCOPE.getView().camera.position.toArray().map((v) => +v.toFixed(2)) }));
check('preview: a drag on the piece turns the view and moves nothing - no Plate 2, still preview', [pv.live, pv.take, pv.preview, String(pv.cam) !== String(cam0)], [['lens'], false, true, true]);
// ...and Watch collapses to its bar in preview, docked and dragged off (the preview's min-height held it open)
const wsz = () => page.evaluate(() => Math.round(document.getElementById('nso-watch-panel').getBoundingClientRect().height));
await page.click('#nso-watch-collapse'); const hDock = await wsz(); await page.click('#nso-watch-collapse');
const wh = await rectOf('#nso-watch-head');
await page.mouse.move(wh.x + 20, wh.y + 8); await page.mouse.down(); await page.mouse.move(700, 560, { steps: 6 }); await page.mouse.up();
await page.click('#nso-watch-collapse'); const hFloat = await wsz(); await page.click('#nso-watch-collapse');
await page.dblclick('#nso-watch-head b');
check('preview: Watch collapses to its bar alone, docked and floating', [hDock < 50, hFloat < 50], [true, true]);
await page.click('#ms-settings-full'); await page.waitForTimeout(200);
const ro = await page.evaluate(() => {
  const st = document.getElementById('ms-settings');
  const groups = [...st.querySelectorAll('.ms-set-group')].map((g) => g.querySelectorAll('dl.ms-ro-all dt').length);
  const dt = [...st.querySelectorAll('dl.ms-ro-all dt')].map((e) => e.textContent);
  return { copy: !!st.querySelector('#ms-ro-card, .vp-bend-field, details.print-sec'), groups: groups.length, rows: dt.length, empty: dt.filter((t) => !t.trim()).length,
           printer: dt.includes('Printer'), filter: !!st.querySelector('.ms-ro-filter') };
});
check('the Full card view: the card\'s settings itemized - one row each, label and value, grouped by its sections; no copy of the card',
  [ro.copy, ro.groups >= 5, ro.rows > 100, ro.empty, ro.printer, ro.filter], [false, true, true, 0, true, true]);
await page.fill('#ms-settings .ms-ro-filter', 'nozzle temp');
const hits = await page.evaluate(() => [...document.querySelectorAll('#ms-settings dl.ms-ro-all dt')].filter((e) => !e.hidden && e.offsetParent).map((e) => e.textContent));
check('...its filter narrows the rows', [hits.length >= 1, hits.every((t) => /nozzle temp/i.test(t))], [true, true]);
await page.click('#ms-settings-full'); await page.waitForTimeout(100);
const gh = await rectOf('#nso-watch-head');
await page.mouse.move(gh.x + 30, gh.y + 10); await page.mouse.down();
await page.mouse.move(700, 160, { steps: 8 }); await page.mouse.up();
L = await boxes(page);
const fw = L.R['nso-watch-panel'];
check('in G-scope Watch drags too: it floats where it was put, at its G-scope size, inside the window',
  [Math.abs(fw.x - (700 - 30)) <= 1.5, Math.round(fw.r - fw.x) <= 410, outside(L).includes('nso-watch-panel'),
   await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('nso.watch.pos'))))], [true, true, false, ['gscope']]);
await page.dblclick('#nso-watch-head b');
check('...and a double-click docks it again', await page.evaluate(() => window.NSOWatch.floating()), null);
check('no page errors', errors, []);

await browser.close();
served.srv.close();
process.exit(check.report() ? 1 : 0);
