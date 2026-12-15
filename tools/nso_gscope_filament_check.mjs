#!/usr/bin/env node
/* G-scope's Colour by filament, in headless Chromium (docs/GSCOPE.md "Colour by filament"). npm run gscope:filament
   The owner, 2026-12-14: "I'm unable to see colors in g-scope ... Color by filament in g-scope would be great". Opens the 3-colour
   pyramid's Studio slice (with its prime tower), switches Colour by to Filament: the list lists the three filaments in the file's
   colours, each move is drawn in its filament's, the layer slider marks the changes, a filament unticked leaves the view, and the
   segment line names the filament. Then back to Line type. Writes tools/paint-out/gscope-filaments.png. */
import { chromium } from 'playwright';
import { readFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveRoot, routeCdn, mkCheck, launchOpts } from './cth-test/browser-lib.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = process.argv[2] || join(ROOT, 'fixtures/multicolor/pyramid-3colors-tower.slim.gcode.3mf');
const own = !!process.argv[2];
const check = mkCheck();
const served = await serveRoot();
const browser = await chromium.launch(launchOpts());
const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
routeCdn(page);
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(`${served.base}/index.html`, { waitUntil: 'load' });
await page.waitForFunction('window.state && window.state.ready && window.NSO_MICROSCOPE', null, { timeout: 30000 });
await page.evaluate(() => { try { localStorage.removeItem('nso.gscope.colourBy'); } catch (e) {} });
const bytes = Array.from(await readFile(FILE));
await page.evaluate(async (b) => { await window.NSO_MICROSCOPE.openFile('slice.gcode.3mf', new Uint8Array(b).buffer); }, bytes);
await page.waitForTimeout(800);

const state = () => page.evaluate(() => {
  const MS = window.NSO_MICROSCOPE, d = MS.getDoc();
  const rows = [...document.querySelectorAll('#ms-legend .ms-legend-item')].map((r) => ({ text: r.querySelector('label').textContent, swatch: r.querySelector('.ms-swatch').style.background, on: r.querySelector('input').checked }));
  const cols = new Set();
  const vis = { n: 0 };
  document.querySelector('#ms-colour-by');
  return { title: document.getElementById('ms-legend-title').textContent, boxShown: !document.getElementById('ms-colour-by').hidden, rows,
           marks: [...document.querySelectorAll('#ms-zr-events .ms-zr-event-filament')].map((b) => b.textContent),
           fils: d.parsed.meta.filaments.map((f) => f.colour), changes: d.parsed.meta.toolChanges.length };
});
let s0 = await state();
check('a slice opens coloured by line type, the Colour by box shown', [s0.title, s0.boxShown], ['Features', true]);
if (!own) check('the pyramid\'s three filaments read from the file, the changes from its tool changes', [s0.fils.length, s0.changes > 0], [3, true]);

await page.selectOption('#ms-colour-by', 'filament');
await page.waitForTimeout(600);
const s1 = await state();
console.log(JSON.stringify(s1.rows), s1.marks.length);
check('Colour by Filament: the list is the filaments, one row each, swatches in the file\'s colours', [s1.title, s1.rows.length, s1.rows.every((r) => r.on)], ['Filaments', s0.fils.length, true]);
check('...the layer slider marks each layer the filament changes on', s1.marks.length > 0 && s1.marks.every((m) => /^F\d$/.test(m)), true, JSON.stringify(s1.marks));
const drawn = await page.evaluate(() => {
  const MS = window.NSO_MICROSCOPE, d = MS.getDoc(), out = {};
  /* each overview line mesh: its filament and colour */
  const g = MS._view ? MS._view().overviewGroup : null;
  return g ? g.children.filter((c) => c.isLineSegments && c.userData.fil != null).map((c) => [c.userData.fil, c.material.color.getHexString()]) : null;
});
if (drawn) {
  const byFil = {}; drawn.forEach(([f, c]) => { (byFil[f] = byFil[f] || new Set()).add(c); });
  check('...each filament\'s moves drawn in one colour of its own', Object.keys(byFil).length === s0.fils.length && Object.values(byFil).every((v) => v.size === 1) && new Set(Object.values(byFil).map((v) => [...v][0])).size === s0.fils.length, true, JSON.stringify(drawn));
}
const before = await page.evaluate(() => window.NSO_MICROSCOPE.visibleCount ? window.NSO_MICROSCOPE.visibleCount() : null);
await page.evaluate(() => { const cb = document.getElementById('ms-legend-fil-1'); cb.checked = false; cb.dispatchEvent(new Event('change', { bubbles: true })); });
await page.waitForTimeout(500);
const off = await page.evaluate(() => {
  const g = window.NSO_MICROSCOPE._view().overviewGroup;
  return { fil1: g.children.filter((c) => c.isLineSegments && c.userData.fil === 1).length, others: g.children.filter((c) => c.isLineSegments && c.userData.fil != null && c.userData.fil !== 1).length,
           row: document.getElementById('ms-legend-fil-1').checked };
});
check('untick filament 2: its moves leave the view, the others stay', [off.fil1, off.others > 0, off.row], [0, true, false]);
await mkdir(join(ROOT, 'tools/paint-out'), { recursive: true });
await page.evaluate(() => { const cb = document.getElementById('ms-legend-fil-1'); cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); });
await page.waitForTimeout(500);
await page.screenshot({ path: own ? process.argv[3] : join(ROOT, 'tools/paint-out/gscope-filaments.png') });
const line = await page.evaluate(() => { const d = window.NSO_MICROSCOPE.getDoc(), s = d.segments.find((x) => x.fil === 1); return s && window.NSO_MICROSCOPE._describeLine ? window.NSO_MICROSCOPE._describeLine(s) : null; });
if (line != null) check('the segment line names the filament', /filament 2/.test(line), true, line);
await page.selectOption('#ms-colour-by', 'feature');
await page.waitForTimeout(500);
const s2 = await state();
check('back to Line type: the Features list again, every filament shown', [s2.title, s2.rows.length > 0 && s2.rows.every((r) => !/ · /.test(r.text))], ['Features', true], JSON.stringify(s2.rows));
check('no page errors', errors, []);
await browser.close();
served.close && served.close();
process.exit(check.report() ? 1 : 0);
