#!/usr/bin/env node
/*
 * print:calibrate-quality - THE Z OFFSET DISCS AND THE SHRINKAGE PIECE (the owner, 2026-12-31: "Z-Offset test (40mm flat disc)", "a set of
 * discs each with their own z offset", "Shrinkage test (20mmX40mmX10mm piece) ... measured by calipers, and noted for shrinkage
 * compensation"). In the real page: the discs are put on the plate and sliced, and the G-code read back - every line of each disc at the
 * height its tab says; the Z offset row moves a whole print; the shrinkage piece prints at its drawn size with waves across its top, a
 * Shrinkage row grows it, and its two caliper boxes lock the row.
 */
import { chromium } from 'playwright';
import { serveRoot, routeCdn, launchOpts } from './cth-test/browser-lib.mjs';

let passed = 0, failed = 0;
const check = (name, ok, got) => { if (ok) passed++; else failed++; console.log((ok ? '  ok    ' : '  FAIL  ') + name + (ok ? '' : '  ' + got)); };
const VERBOSE = process.argv.includes('--verbose');

/* every extruding move of the body: where, the height the head is really at, the layer's own height (its comment), the Z offset said last */
function read(g) {
  const out = [], marks = []; let x = 0, y = 0, z = 0, zn = 0, ft = '', body = false, off = null, m, minTravel = Infinity, f = 0;
  const lines = g.split('\n'); let head = [], tail = [], inTail = false;
  for (const l of lines) {
    if (l.includes('MACHINE_END_GCODE_START')) inTail = true;
    if (inTail) { tail.push(l); continue; }
    if (!body) head.push(l);
    if (l.includes('MACHINE_START_GCODE_END')) body = true;
    if ((m = /^; Z_HEIGHT: ([\d.]+)/.exec(l))) zn = +m[1];
    if ((m = /^; NSO Z offset: ([-+\d.]+) mm/.exec(l))) { off = +m[1]; marks.push(off); }
    if (l.startsWith('; FEATURE:')) ft = l.slice(11);
    if (!body || !/^G[0123] /.test(l)) continue;
    const code = l.split(';')[0], X = /X([-\d.]+)/.exec(code), Y = /Y([-\d.]+)/.exec(code), Z = /Z([-\d.]+)/.exec(code), E = / E(-?[\d.]+)/.exec(code), F = / F([\d.]+)/.exec(code);
    if (Z) z = +Z[1];
    if (F) f = +F[1];
    const nx = X ? +X[1] : x, ny = Y ? +Y[1] : y;
    if (E && +E[1] > 0 && (X || Y)) out.push({ x0: x, y0: y, x: nx, y: ny, z, zn, ft, off, e: +E[1], f });
    else if ((X || Y) && out.length) minTravel = Math.min(minTravel, z - out[out.length - 1].z);      /* (a travel, against the line laid last) */
    x = nx; y = ny;
  }
  return { moves: out, marks, head: head.join('\n'), tail: tail.join('\n'), minTravel };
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

const put = async (id) => { const r = await page.evaluate(async (i) => { const q = await window.NSO_Calibrate.card.putOnPlate(i); return q && { ok: q.ok, reason: q.reason }; }, id); await page.waitForFunction(() => !window.NSO_Calibrate.card.busy(), null, { timeout: 60000 }); return r; };
const slice = async (id) => {
  await page.click('#cal-' + id + '-slice'); await page.waitForTimeout(1200);
  await page.waitForFunction(() => { const s = window.NSO_SUPPORTS_CARD; return !window.NSO_Print.card.state().busy && !(s && (s.busy() || (s.sliceBusy && s.sliceBusy()))); }, null, { timeout: 300000 });
  await page.waitForTimeout(400);
  if (!(await page.evaluate(() => window.NSO_Print.card.fresh()))) return null;
  return read(await page.evaluate(async () => new TextDecoder().decode(await window.NSO3MFRead.openZip(window.NSO_Print.card.fileBytes()).read('Metadata/plate_1.gcode'))));
};
const setRow = async (id, v) => { await page.evaluate(([i, val]) => { const e = document.getElementById(i); e.value = String(val); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, [id, v]); await page.waitForTimeout(500); };

console.log('-- the Z offset discs');
{
  const r = await put('zoff');
  const pcs = await page.evaluate(() => window.state.models.filter((m) => /^Z offset disc/.test(m.name)).map((m) => ({ name: m.name, over: m.nsoPrintOver || null })));
  const vals = [-0.08, -0.06, -0.04, -0.02, 0, 0.02, 0.04, 0.06, 0.08];
  check('the Z offset test on an A1 mini plate: nine 40 mm discs, -0.08 to +0.08 mm by 0.02, each with its own Z offset', !!r && r.ok && pcs.length === 9 && pcs.every((p, i) => p.over && Math.abs(p.over.zOffset - vals[i]) < 1e-9), JSON.stringify([r, pcs]));
  const g = await slice('zoff');
  if (!g) check('the discs slice', false, await page.evaluate(() => document.getElementById('slice-readout').textContent));
  else {
    const by = {}; g.moves.forEach((m) => { (by[m.off] = by[m.off] || []).push(m); });
    const keys = Object.keys(by).map(Number).sort((a, b) => a - b);
    const rep = keys.map((k) => { const ms = by[k], xs = ms.flatMap((m) => [m.x0, m.x]).slice(2), ys = ms.flatMap((m) => [m.y0, m.y]).slice(2);
      return { off: k, n: ms.length, wrong: ms.filter((m) => Math.abs(m.z - (m.zn + k)) > 0.0011).length, w: +(Math.max(...xs) - Math.min(...xs)).toFixed(1), d: +(Math.max(...ys) - Math.min(...ys)).toFixed(1) }; });
    if (VERBOSE) console.log('   ' + JSON.stringify(rep));
    check('in the G-code: nine discs, every line of each at its layer\'s height plus the offset on its tab (' + keys.join(', ') + ')',
      JSON.stringify(keys) === JSON.stringify(vals) && rep.every((q) => q.n > 50 && q.wrong === 0), JSON.stringify(rep));
    check('...each offset is one disc of its own (40 mm across, its tab in front), and the head never travels lower than the line it laid last (from a high disc to a low one it comes down only at the low one)',
      rep.every((q) => q.w > 39 && q.w < 41 && q.d > 44 && q.d < 48) && g.minTravel > -0.0011, JSON.stringify([rep.map((q) => [q.w, q.d]), g.minTravel]));
  }
  /* tick one, Lock: the row */
  await page.evaluate(() => { const b = [...document.querySelectorAll('#cal-zoff-pick input')].find((e) => e.value === '-0.04'); b.checked = true; b.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.click('#cal-zoff-lock'); await page.waitForTimeout(600);
  check('a disc ticked and locked: the Z offset row holds it, and the test says so', [await page.evaluate(() => document.getElementById('slice-set-z-offset').value), /Z offset -0\.04 mm/.test(await page.evaluate(() => document.getElementById('cal-zoff-done').textContent))].join() === '-0.04,true',
    await page.evaluate(() => document.getElementById('slice-set-z-offset').value + ' | ' + document.getElementById('cal-zoff-done').textContent));
  await page.click('#cal-zoff-unlock'); await page.waitForTimeout(400);
}

console.log('-- the Z offset row, a whole print');
{
  await put('efoot');
  await setRow('slice-set-z-offset', 0);      /* (after the put: an unlocked value stays in its row until another is locked) */
  const a = await slice('efoot');
  await setRow('slice-set-z-offset', 0.05);
  const b = await slice('efoot');
  const ok = a && b && a.moves.length === b.moves.length && a.moves.every((m, i) => Math.abs(b.moves[i].z - m.z - 0.05) < 0.0011 && b.moves[i].x === m.x && b.moves[i].y === m.y) && a.moves.filter((m) => m.zn > 0.3).every((m) => Math.abs(m.z - m.zn) < 0.0011);
  const strip = (s) => s.split('\n').filter((l) => !/^; (nso_z_offset|.*different_settings|HEADER|total|model printing|estimated)/i.test(l) && !/nso_z_offset/.test(l)).join('\n');
  check('the Z offset row at 0.05: every line of the print 0.05 mm higher, the same lines otherwise; at 0 the heights are the layers\' own', !!ok, a && b ? JSON.stringify([a.moves.length, b.moves.length, a.moves.find((m, i) => Math.abs(b.moves[i].z - m.z - 0.05) >= 0.0011), a.moves.find((m) => m.zn > 0.3 && Math.abs(m.z - m.zn) >= 0.0011)]) : 'no slice');
  check('...the start and end blocks are as without it', !!a && !!b && strip(a.head) === strip(b.head) && a.tail === b.tail, a && b ? (() => { const x = strip(a.head).split('\n'), y = strip(b.head).split('\n'); const i = x.findIndex((l, k) => l !== y[k]); return JSON.stringify([x[i], y[i], a.tail === b.tail]); })() : '');
  await setRow('slice-set-z-offset', 0);
}

console.log('-- the shrinkage piece');
{
  const span = (g, z) => { const ms = g.moves.filter((m) => Math.abs(m.zn - z) < 0.11 && /wall/i.test(m.ft)); const xs = ms.flatMap((m) => [m.x0, m.x]), ys = ms.flatMap((m) => [m.y0, m.y]); return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)]; };
  await setRow('slice-set-shrink', 99);
  const r = await put('shrink');
  const rows = await page.evaluate(() => [document.getElementById('slice-set-shrink').value, document.getElementById('slice-set-wave').checked, document.getElementById('slice-set-wave-bridges').checked]);
  check('the shrinkage test: one piece on the plate, the Shrinkage row put to 100 for it (what is measured is the filament\'s own), waves on', !!r && r.ok && JSON.stringify(rows) === JSON.stringify(['100', true, true]) &&
    (await page.evaluate(() => window.state.models.filter((m) => /^Shrinkage piece/.test(m.name)).length)) === 1, JSON.stringify([r, rows]));
  const g = await slice('shrink');
  if (!g) check('the piece slices', false, await page.evaluate(() => document.getElementById('slice-readout').textContent));
  else {
    const s5 = span(g, 5), top = Math.max(...g.moves.map((m) => m.zn)), feats = [...new Set(g.moves.filter((m) => m.zn > 8).map((m) => m.ft))];
    const midGap = g.moves.filter((m) => Math.abs(m.zn - 5) < 0.11).every((m) => { const cx = (Math.min(...g.moves.map((q) => q.x)) + Math.max(...g.moves.map((q) => q.x))) / 2; return Math.abs((m.x + m.x0) / 2 - cx) > 9.5; });
    const cxAll = (Math.min(...g.moves.map((q) => q.x)) + Math.max(...g.moves.map((q) => q.x))) / 2;
    const inGap = g.moves.filter((m) => m.zn > 8 && Math.abs((m.x + m.x0) / 2 - cxAll) < 9), zBand = Math.min(...inGap.map((m) => m.zn));
    const first = inGap.filter((m) => Math.abs(m.zn - zBand) < 0.01), firstFeats = [...new Set(first.map((m) => m.ft))];
    const perLayer = {}; inGap.forEach((m) => { const k = m.zn.toFixed(2); perLayer[k] = perLayer[k] || {}; perLayer[k][m.ft] = (perLayer[k][m.ft] || 0) + 1; });
    if (VERBOSE) console.log('   ' + JSON.stringify([s5, top, zBand, firstFeats, perLayer]));
    check('in the G-code: 40 x 20 mm over its outer walls half way up (two pillars, nothing between them there), 10 mm tall',
      Math.abs(s5[0] - (40 - 0.42)) < 0.06 && Math.abs(s5[1] - (20 - 0.42)) < 0.06 && Math.abs(top - 10) < 0.01 && midGap, JSON.stringify([s5, top, midGap]));
    check('...the band across the top starts 8 mm up, its first layer over the gap laid as waves (Overhang wall strands), not a bridge', Math.abs(zBand - 8.2) < 0.01 && firstFeats.includes('Overhang wall') && !firstFeats.includes('Bridge') && first.length > 40, JSON.stringify([zBand, firstFeats, first.length]));
    await setRow('slice-set-shrink', 99);
    const g2 = await slice('shrink');
    const t5 = g2 ? span(g2, 5) : [0, 0];
    check('the Shrinkage row at 99: the same piece grown by 100/99 in X and Y (40.40 x 20.20), its height as drawn',
      !!g2 && Math.abs(t5[0] + 0.42 - 40 / 0.99) < 0.06 && Math.abs(t5[1] + 0.42 - 20 / 0.99) < 0.06 && Math.abs(Math.max(...g2.moves.map((m) => m.zn)) - 10) < 0.01, JSON.stringify(t5));
    await setRow('slice-set-shrink', 100);
  }
  /* the calipers' boxes */
  const lockWas = await page.evaluate(() => document.getElementById('cal-shrink-lock').disabled);
  await setRow('cal-shrink-mlen', 39.8); await setRow('cal-shrink-mwid', 19.9);
  const st = await page.evaluate(() => [document.getElementById('cal-shrink-lock').disabled, document.getElementById('cal-shrink-calc').textContent, document.getElementById('cal-shrink-slice').disabled, !!document.getElementById('cal-shrink-pick')]);
  check('its two caliper boxes: Lock dead until one holds a length; 39.8 and 19.9 read as 99.5 % under them - and typing a measurement does not grey Slice (they are readings, not the piece\'s boxes); no ticks',
    lockWas === true && st[0] === false && /length 39\.8 of 40 mm \(99\.5 %\), width 19\.9 of 20 mm \(99\.5 %\)\. Shrinkage 99\.5 %/.test(st[1]) && st[2] === false && st[3] === false, JSON.stringify([lockWas, st]));
  await page.click('#cal-shrink-lock'); await page.waitForTimeout(600);
  check('Lock: the Shrinkage row holds 99.5, and the test says so', [await page.evaluate(() => document.getElementById('slice-set-shrink').value), /shrinkage 99\.5 %/.test(await page.evaluate(() => document.getElementById('cal-shrink-done').textContent))].join() === '99.5,true',
    await page.evaluate(() => document.getElementById('slice-set-shrink').value + ' | ' + document.getElementById('cal-shrink-done').textContent));
  await page.click('#cal-shrink-unlock'); await page.waitForTimeout(300);
}
console.log('-- the bridge flow frames');
{
  const r = await put('bridgeflow');
  const pcs = await page.evaluate(() => window.state.models.filter((m) => /^Bridge flow frame/.test(m.name)).map((m) => ({ name: m.name, over: m.nsoPrintOver || null })));
  const vals = [0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6];
  const rows = await page.evaluate(() => [document.getElementById('slice-set-bridge-speed').value, document.getElementById('sup-on').checked, document.getElementById('slice-set-bridge-flow').max]);
  check('the bridge flow test on an A1 mini plate: nine frames, 0.8 to 1.6 by 0.1, each with its own bridge flow; the Bridge speed row at 10 mm/s for it, supports off; the Bridge flow row takes up to 1.75',
    !!r && r.ok && pcs.length === 9 && pcs.every((p, i) => p.over && Math.abs(p.over.bridgeFlow - vals[i]) < 1e-9) && JSON.stringify(rows) === JSON.stringify(['10', false, '1.75']), JSON.stringify([r, pcs, rows]));
  const g = await slice('bridgeflow');
  if (!g) check('the frames slice', false, await page.evaluate(() => document.getElementById('slice-readout').textContent));
  else {
    /* the roof's first layer (5.2 mm): each frame's bridge lines over its opening - plastic per mm, and the speed */
    const br = g.moves.filter((m) => m.ft === 'Bridge' && Math.abs(m.zn - 5.2) < 0.01 && Math.hypot(m.x - m.x0, m.y - m.y0) > 10);
    const xs = [...new Set(br.map((m) => Math.round((m.x + m.x0) / 2 / 42)))].sort((a, b) => a - b), ys = [...new Set(br.map((m) => Math.round((m.y + m.y0) / 2 / 42)))].sort((a, b) => b - a);
    const cell = {}; br.forEach((m) => { const k = ys.indexOf(Math.round((m.y + m.y0) / 2 / 42)) * 3 + xs.indexOf(Math.round((m.x + m.x0) / 2 / 42)); (cell[k] = cell[k] || []).push(m); });
    const per = Object.keys(cell).map(Number).sort((a, b) => a - b).map((k) => { const ms = cell[k], len = ms.reduce((a, m) => a + Math.hypot(m.x - m.x0, m.y - m.y0), 0); return { n: ms.length, epm: ms.reduce((a, m) => a + m.e, 0) / len, f: [...new Set(ms.map((m) => m.f))] }; });
    const base = per[2] ? per[2].epm : 1, ratio = per.map((q) => +(q.epm / base).toFixed(3));
    if (VERBOSE) console.log('   ' + JSON.stringify([xs, ys, per, ratio]));
    check('in the G-code: nine roofs bridged over their 30 mm openings, each frame\'s bridge lines with its own flow\'s plastic (' + ratio.join(', ') + ' of the 1.0 frame\'s), every one at 10 mm/s (F600)',
      per.length === 9 && per.every((q) => q.n >= 20 && q.f.length === 1 && q.f[0] === 600) && ratio.every((v, i) => Math.abs(v - vals[i]) < 0.006), JSON.stringify([per, ratio]));
  }
  await page.evaluate(() => { const b = [...document.querySelectorAll('#cal-bridgeflow-pick input')].find((e) => e.value === '1.3'); b.checked = true; b.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.click('#cal-bridgeflow-lock'); await page.waitForTimeout(600);
  check('a frame ticked and locked: the Bridge flow row holds 1.3', (await page.evaluate(() => document.getElementById('slice-set-bridge-flow').value)) === '1.3' && /bridge flow 1\.3/.test(await page.evaluate(() => document.getElementById('cal-bridgeflow-done').textContent)),
    await page.evaluate(() => document.getElementById('slice-set-bridge-flow').value + ' | ' + document.getElementById('cal-bridgeflow-done').textContent));
  await page.click('#cal-bridgeflow-unlock'); await page.waitForTimeout(300);
}
check('no page errors', errs.length === 0, errs.join(' | '));
console.log(passed + ' passed, ' + failed + ' failed');
await browser.close(); served.close && served.close();
process.exit(failed ? 1 : 0);
