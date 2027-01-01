#!/usr/bin/env node
/*
 * print:calibrate-supports - THE SUPPORT TESTS PRINT WHAT THEIR TABS SAY (the owner, 2026-12-31: "Need a test or tests to dial in Top Z
 * distance, Bottom Z distance, and Support/object xy distance"; tree supports, free numbers). In the real page: each of the three tests is
 * put on the plate, Slice builds the tree supports and slices, and the G-code is read back piece by piece - where each support's top stands
 * under its shelf, where its foot starts over its slab, and how near it comes to its wall - against the value on the piece's tab.
 */
import { chromium } from 'playwright';
import { serveRoot, routeCdn, launchOpts } from './cth-test/browser-lib.mjs';

let passed = 0, failed = 0;
const check = (name, ok, got) => { if (ok) passed++; else failed++; console.log((ok ? '  ok    ' : '  FAIL  ') + name + (ok ? '' : '  ' + got)); };
/* (the top distance's piece has no slab: its shelf's underside is 10 mm over the plate, its support on the plate) */
const HEIGHTS = { suptop: [0, 10], supbot: [2, 12], supxy: [0, 10] };   /* (the XY piece: a pocket on the plate, three walls round its support) */

function read(g) {
  const out = []; let x = 0, y = 0, z = 0, lh = 0.2, lw = 0.42, ft = '', body = false, m;
  for (const l of g.split('\n')) {
    if (l.includes('MACHINE_END_GCODE_START')) break;
    if (l.includes('MACHINE_START_GCODE_END')) body = true;
    if ((m = /^; Z_HEIGHT: ([\d.]+)/.exec(l))) z = +m[1];
    if ((m = /^; LAYER_HEIGHT: ([\d.]+)/.exec(l))) lh = +m[1];
    if ((m = /^; LINE_WIDTH: ([\d.]+)/.exec(l))) lw = +m[1];
    if (l.startsWith('; FEATURE:')) ft = l.slice(11);
    if (!body || !/^G[0123] /.test(l)) continue;
    const X = /X([-\d.]+)/.exec(l), Y = /Y([-\d.]+)/.exec(l), E = / E(-?[\d.]+)/.exec(l);
    const nx = X ? +X[1] : x, ny = Y ? +Y[1] : y;
    if (E && +E[1] > 0 && (X || Y)) out.push({ x0: x, y0: y, x: nx, y: ny, z, lh, lw, ft });
    x = nx; y = ny;
  }
  return out;
}

const served = await serveRoot();
const browser = await chromium.launch(launchOpts());
const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
routeCdn(page); page.on('dialog', (d) => d.accept());
const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
await page.goto(served.base + '/index.html', { waitUntil: 'load' });
await page.waitForFunction('window.state && window.state.ready');
await page.evaluate(() => { localStorage.clear(); });
await page.reload({ waitUntil: 'load' });
await page.waitForFunction('window.state && window.state.ready');
await page.evaluate(() => { const m = document.getElementById('menu-supports'); m.open = true; m.dispatchEvent(new Event('toggle')); });
await page.waitForFunction(() => window.NSO_Print && window.NSO_Calibrate && window.NSO_Print.card.state().template);
await page.click('#print-mode-cal');
await page.waitForTimeout(500);
await page.evaluate(() => document.querySelectorAll('details.cal-sec').forEach((d) => { d.open = true; }));

const VERBOSE = process.argv.includes('--verbose');
for (const [id, key, tol] of [['suptop', 'supTopZ', 0.012], ['supbot', 'supBottomZ', 0.012], ['supxy', 'supXy', 0.03]]) {
  const [SLAB, SHELF] = HEIGHTS[id], onPart = SLAB > 0;
  const put = await page.evaluate(async (i) => { const r = await window.NSO_Calibrate.card.putOnPlate(i); return r && { ok: r.ok, reason: r.reason }; }, id);
  await page.waitForFunction(() => !window.NSO_Calibrate.card.busy(), null, { timeout: 60000 });
  if (!put || !put.ok) { check(id + ': goes on the plate', false, put && put.reason); continue; }
  const rows = await page.evaluate(() => ['sup-on', 'sup-rest', 'slice-set-sup-indep', 'slice-set-sup-exact', 'slice-set-sup-zover'].map((i) => document.getElementById(i).checked).concat(document.getElementById('sup-style').value));
  check(id + ': supports on for it - Tree, ' + (onPart ? 'may rest on the part' : 'on the plate') + ', own layers, exact gaps, Z not over XY', JSON.stringify(rows) === JSON.stringify([true, onPart, true, true, false, 'tree']), JSON.stringify(rows));
  await page.click('#cal-' + id + '-slice'); await page.waitForTimeout(1500);
  await page.waitForFunction(() => { const s = window.NSO_SUPPORTS_CARD; return !window.NSO_Print.card.state().busy && !(s && (s.busy() || (s.sliceBusy && s.sliceBusy()))); }, null, { timeout: 540000 });
  await page.waitForTimeout(500);
  if (!(await page.evaluate(() => window.NSO_Print.card.fresh()))) { check(id + ': slices', false, await page.evaluate(() => document.getElementById('slice-readout').textContent + ' | ' + document.getElementById('cal-msg')?.textContent)); continue; }
  const out = await page.evaluate(async () => {
    const d = await window.NSO3MFRead.openZip(window.NSO_Print.card.fileBytes()).read('Metadata/plate_1.gcode');
    const ms = window.state.models.map((m) => ({ name: m.name, sup: !!m.nsoSupport, landing: m.nsoSupport && m.nsoSupport.landing, brim: !!(m.nsoSupport && m.nsoSupport.brim), over: m.nsoPrintOver || null }));
    return { g: new TextDecoder().decode(d), ms, say: document.getElementById('cal-' + 'msg') ? document.getElementById('cal-msg').textContent : '' };
  });
  const parts = out.ms.filter((m) => !m.sup), sups = out.ms.filter((m) => m.sup && !m.brim);
  { /* the shelves' undersides: the bridge lines over the supports straight along X (the owner, 2027-01-01: "Straighten the lines") */
    const br = read(out.g).filter((m) => m.ft === 'Bridge' && Math.hypot(m.x - m.x0, m.y - m.y0) > 3 && Math.abs(m.z - (SHELF + 0.2)) < 0.11)      /* (the shelf's first layer: the bridge inside it, over its infill, is the layer's own) */, worst = Math.max(0, ...br.map((m) => Math.abs(Math.atan2(m.y - m.y0, m.x - m.x0) * 180 / Math.PI)).map((a) => Math.min(a, 180 - a)));
    check(id + ': the undersides over the supports are laid straight along the piece, not at 3.6 degrees (' + br.length + ' bridge lines, the most off ' + worst.toFixed(2) + ' deg)', br.length > 50 && worst < 0.2, JSON.stringify([br.length, worst]));
  }
  check(id + ': a tree support for each of the ' + parts.length + ' pieces, every one standing on ' + (onPart ? 'its slab' : 'the plate'), parts.length >= 5 && parts.every((p) => sups.some((s) => s.name.startsWith(p.name))) && sups.every((s) => (s.landing === 'rest') === onPart),
    JSON.stringify(sups.map((s) => [s.name.slice(0, 40), s.landing])));
  /* each piece by where its wall stands: the part's outer wall between the slab and the shelf is the wall alone */
  const mv = read(out.g), wallMv = mv.filter((m) => m.z > SLAB + 1 && m.z < SHELF - 1 && /wall/i.test(m.ft)), supMv = mv.filter((m) => /^Support/.test(m.ft) && m.z > SLAB + 0.01 && m.z < SHELF + 0.01);
  const walls = [];
  /* (a move belongs to the piece whose walls so far it lies within 4 mm of: the pieces stand 6 mm apart) */
  wallMv.forEach((m) => { let w = walls.find((q) => m.x > q.x0 - 4 && m.x < q.x1 + 4 && m.y > q.y0 - 4 && m.y < q.y1 + 4); if (!w) { w = { cx: m.x, cy: m.y, x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9 }; walls.push(w); }
    w.x0 = Math.min(w.x0, m.x, m.x0); w.x1 = Math.max(w.x1, m.x, m.x0); w.y0 = Math.min(w.y0, m.y, m.y0); w.y1 = Math.max(w.y1, m.y, m.y0); });
  /* (...and two runs of one piece's walls that began apart are one piece) */
  for (let again = true; again;) { again = false;
    for (let i = 0; i < walls.length && !again; i++) for (let j = i + 1; j < walls.length; j++) { const p = walls[i], q = walls[j];
      if (p.x0 < q.x1 + 4 && q.x0 < p.x1 + 4 && p.y0 < q.y1 + 4 && q.y0 < p.y1 + 4) { p.x0 = Math.min(p.x0, q.x0); p.x1 = Math.max(p.x1, q.x1); p.y0 = Math.min(p.y0, q.y0); p.y1 = Math.max(p.y1, q.y1); walls.splice(j, 1); again = true; break; } } }
  /* the plate's rows run back to front and each row left to right, as the plan's pieces do */
  walls.sort((a, b) => Math.abs(a.y0 - b.y0) > 10 ? b.y0 - a.y0 : a.x0 - b.x0);
  const vals = parts.map((p) => +p.over[key]);
  const got = walls.map((w, i) => {
    const s = id === 'supxy' ? supMv.filter((m) => m.x > w.x0 && m.x < w.x1 && m.y < w.y1 && m.y > w.y0 - 3) : supMv.filter((m) => m.x > w.x0 - 6 && m.x < w.x1 + 6 && m.y < w.y0 + 2 && m.y > w.y0 - 22);
    if (!s.length) return null;
    const zTop = Math.max(...s.map((m) => m.z)), low = s.reduce((a, m) => (m.z - m.lh < a.z - a.lh ? m : a));
    /* the support beside the wall, up to its top under the shelf (the wall runs up to the shelf): its nearest bead's edge to the wall's outer bead's edge */
    const mid = s.filter((m) => m.z > SLAB + 1.5), near = Math.max(...mid.map((m) => Math.max(m.y, m.y0)));
    const nb = mid.find((m) => Math.max(m.y, m.y0) === near);
    if (id === 'supxy') {
      /* THE POCKET: the walls' outer beads run 0.21 inside its outside (w: their centrelines), the walls 3 mm thick - the support's nearest
         bead edge to the left wall, the right wall and the back wall */
      const h = (m) => m.lw / 2, L = Math.min(...mid.map((m) => Math.min(m.x, m.x0) - h(m))) - (w.x0 - 0.21 + 3), R = (w.x1 + 0.21 - 3) - Math.max(...mid.map((m) => Math.max(m.x, m.x0) + h(m))),
        B = (w.y1 + 0.21 - 3) - Math.max(...mid.map((m) => Math.max(m.y, m.y0) + h(m)));
      return { top: +(SHELF - zTop).toFixed(3), foot: 0, xy: +Math.min(L, R, B).toFixed(3), sides: [L, R, B].map((v) => +v.toFixed(3)) };
    }
    return { top: +(SHELF - zTop).toFixed(3), foot: onPart ? +(low.z - low.lh - SLAB).toFixed(3) : 0, xy: +(w.y0 - 0.21 - near - (nb ? nb.lw / 2 : 0.21)).toFixed(3) };
  });
  if (VERBOSE) console.log('   ' + id + ' ' + JSON.stringify(vals) + '\n   ' + JSON.stringify(got));
  const k = key === 'supTopZ' ? 'top' : key === 'supBottomZ' ? 'foot' : 'xy';
  check(id + ': ' + vals.length + ' pieces, each as its tab says - ' + vals.join(', ') + ' mm (printed ' + got.map((q) => q && q[k]).join(', ') + ')',
    walls.length === vals.length && got.every((q, i) => q && Math.abs(q[k] - vals[i]) <= tol && (!q.sides || q.sides.every((v) => Math.abs(v - vals[i]) <= tol))), JSON.stringify(got));
  const others = k === 'top' ? ['foot', 'xy'] : k === 'foot' ? ['top', 'xy'] : ['top', 'foot'];
  check('   ...and the other two distances the same on every piece (' + others.map((o) => o + ' ' + [...new Set(got.map((q) => q && q[o]))].join('/')).join(', ') + ')',
    others.every((o) => { const v = got.map((q) => q && q[o]); return Math.max(...v) - Math.min(...v) <= (o === 'xy' ? 0.06 : 0.012); }), JSON.stringify(got));
}
check('no page errors', !errs.length, errs.join(' | '));
console.log(passed + ' passed, ' + failed + ' failed');
await browser.close(); served.close && served.close();
process.exit(failed ? 1 : 0);
