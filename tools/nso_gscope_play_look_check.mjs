#!/usr/bin/env node
/* G-scope's Play, how it is shown (docs/GSCOPE.md item 18 on), in headless Chromium, with real pointer clicks. npm run gscope:play-look
   --only=show,follow,...: those groups alone (each starts from its own view), to run side by side.
   Opens a Studio slice and drives the toolpath bar's second row. Any page error fails it. Shots: tools/gscope-play-out/. */
import { chromium } from 'playwright';
import { readFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import plates from './nso_gscope_play_plates.js';
import { serveRoot, routeCdn, mkCheck, launchOpts, ROOT } from './cth-test/browser-lib.mjs';

const FILE = process.env.GSCOPE_FILE || join(ROOT, 'fixtures/supports/simple_overhang_p1s.gcode.3mf');
const OUT = join(ROOT, 'tools/gscope-play-out');
await mkdir(OUT, { recursive: true });
const ONLY = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const group = (n) => !ONLY.length || ONLY.includes(n);
const check = mkCheck();
const ok = (name, cond, detail) => check(name + (detail == null ? '' : ' - ' + (typeof detail === 'string' ? detail : JSON.stringify(detail))), !!cond, true);
const served = await serveRoot();
const browser = await chromium.launch(launchOpts());
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
routeCdn(page);
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(`${served.base}/index.html`, { waitUntil: 'load' });
await page.waitForFunction('window.state && window.state.ready && window.NSO_MICROSCOPE', null, { timeout: 30000 });
const open = async (file) => {
  const b64 = (await readFile(file)).toString('base64');
  await page.evaluate(async (b) => { await NSO_MICROSCOPE.openFile('slice.gcode.3mf', Uint8Array.from(atob(b), (c) => c.charCodeAt(0)).buffer); }, b64);
  await page.waitForFunction(() => NSO_MICROSCOPE.getDoc() && NSO_MICROSCOPE.getDoc().kind === 'toolpath');
};
if (group('show') || group('follow')) await open(FILE);

const settle = async () => { await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))); };
/* a real click, at the middle of the button as it stands on screen, and only if the button is what is there */
const press = async (sel) => {
  const at = await page.evaluate((q) => { const e = document.querySelector(q), r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, t = document.elementFromPoint(x, y); return { x, y, hit: !!t && (t === e || e.contains(t)) }; }, sel);
  if (!at.hit) throw new Error(sel + ' is covered or off the screen');
  await page.mouse.click(at.x, at.y); await settle();
};
/* a real drag of the scrubber to a share of its length */
const scrub = async (f) => { const r = await page.locator('#ms-play-scrub').boundingBox(); await page.mouse.click(r.x + 8 + (r.width - 16) * f, r.y + r.height / 2); await settle(); };
const pressed = (sel) => page.evaluate((q) => document.querySelector(q).getAttribute('aria-pressed') === 'true', sel);
const show = () => page.evaluate(() => NSO_MICROSCOPE.showState());
/* what is drawn of the slice: lines and beads with a material that draws, by colour */
const drawn = () => page.evaluate(() => {
  const v = NSO_MICROSCOPE._view(), o = { lines: 0, beads: 0, show: 0, colours: [] };
  v.overviewGroup.children.forEach((c) => { if (!c.visible) return; const m = [].concat(c.material); if (!m.some((x) => x.visible)) return;
    if (c.userData.show) { o.show++; (c.geometry.groups.length ? c.geometry.groups : [{ materialIndex: 0 }]).forEach((g) => o.colours.push((m[g.materialIndex] || m[0]).color.getHexString())); } else if (c.userData.bead) o.beads++; else o.lines++; });
  o.colours = [...new Set(o.colours)].sort(); return o; });

// --- Show look ---------------------------------------------------------------------
if (group('show')) {
  const mid = await page.evaluate(() => { const n = NSO_MICROSCOPE.zRange().steps; NSO_MICROSCOPE.setZRange(0, Math.floor(n / 2)); return Math.floor(n / 2); }); await settle();
  const before = await drawn();
  ok('Show is off by default: lines and true-width beads as ever', !(await pressed('#ms-play-show')) && !(await show()).on && before.lines > 0 && before.beads > 0 && !before.show, before);
  await scrub(0.5);
  ok('the nozzle stands where the marker stood, in the normal view too', (await show()).nozzle && await page.evaluate(() => { let n = 0; NSO_MICROSCOPE._view().scene.traverse((o) => { if (o.userData.nozzle) n = o.children.length; }); return n === 3; }));
  await page.screenshot({ path: join(OUT, 'normal.png') });
  await press('#ms-play-show');
  let d = await drawn(), s = await show();
  ok('a click turns it on: no lines and no line-type beads drawn, one mesh of beads', (await pressed('#ms-play-show')) && !d.lines && !d.beads && d.show >= 1, d);
  ok('...tan, and cyan on the strand being laid', d.colours.join() === '12b0d0,b89b74' && s.strand > 0 && s.laid > 0, [d.colours, s.laid, s.strand]);
  await page.screenshot({ path: join(OUT, 'show.png') });
  const truth = await page.evaluate(() => {          // the strand, read off the file again: back from the move under the nozzle while nothing stops it
    const M = NSO_MICROSCOPE, out = [];
    const G = window.NSOGcodeLines, D = M.getDoc(), by = G.motionsByAfter(D.parsed), list = D.segments.filter((q) => q.zi === M.zRange().hi), T = G.playTimeline(list, by);
    for (let i = 1; i < 40; i++) {
      const t = T.T * i / 40; M.playSeekTime(t); M.flushView();
      const k = T.items.findIndex((x) => t <= x.t0 + x.dur + 1e-12), it = T.items[k], st = M.showState();
      let want = 0;
      if (it.kind === 'print') for (let q = k; q >= 0 && T.items[q].kind === 'print'; q--) want++;
      out.push([it.kind, want, st.strand, st.laid + st.strand]);
    }
    return out;
  });
  const bad = truth.filter((q) => q[1] !== q[2]);
  ok('at 39 places along the layer the cyan is the lines since the last travel, retraction or stop, and none on a travel', !bad.length && truth.some((q) => q[0] !== 'print') && truth.some((q) => q[1] > 1), bad.slice(0, 4));
  const grows = truth.every((q, i) => !i || q[3] >= truth[i - 1][3]);
  ok('...and what is laid only grows', grows);
  const cost = await page.evaluate(async () => {
    const M = NSO_MICROSCOPE, n = M.zRange().steps, run = (show) => { M.setShowLook(show); M.flushView(); const r = M._view().renderer; let cross = 0, inside = 0;
      for (let k = 0; k < 12; k++) { const z = Math.floor(n / 2) + k % Math.floor(n / 3);
        let t0 = performance.now(); M.setZRange(0, z, 0.3); M.flushView(); cross += performance.now() - t0;
        t0 = performance.now(); for (let j = 1; j <= 5; j++) { M.setZRange(0, z, 0.3 + j * 0.1); M.flushView(); } inside += (performance.now() - t0) / 5; }
      return { cross: +(cross / 12).toFixed(1), inside: +(inside / 12).toFixed(1) }; };
    run(false); run(true); return { off: run(false), on: run(true) };
  });
  ok('a layer crossed and a step inside one cost no more than in the normal view (ms)', cost.on.cross <= cost.off.cross * 1.1 + 1 && cost.on.inside <= cost.off.inside * 1.1 + 1, cost);
  await page.evaluate((m) => { NSO_MICROSCOPE.setShowLook(true); NSO_MICROSCOPE.setZRange(0, m); }, mid); await settle();
  await scrub(0.1);
  const t0 = await page.evaluate(() => NSO_MICROSCOPE.playState().t);
  await press('#ms-play-run'); await page.waitForTimeout(600); const run = await page.evaluate(() => NSO_MICROSCOPE.playState());
  ok('Play runs in the show look', run.t > t0 && run.drawn, [t0, run.t]);
  await page.evaluate(() => NSO_MICROSCOPE.playRun(false));
  await press('#ms-play-show');
  d = await drawn();
  ok('a second click: the inspection view back as it was', !(await pressed('#ms-play-show')) && d.lines > 0 && d.beads > 0 && !d.show, d);
  await press('#ms-btn-step-back'); ok('BACK undoes it', (await show()).on);
  await press('#ms-play-show');
}

// --- Follow ------------------------------------------------------------------------
if (group('follow')) {
  const cam = () => page.evaluate(() => { const v = NSO_MICROSCOPE._view(), r = (q) => q.toArray().map((x) => +x.toFixed(3)); return { p: r(v.camera.position), t: r(v.controls.target) }; });
  const fol = () => page.evaluate(() => NSO_MICROSCOPE.followState());
  const near = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  await page.evaluate(() => { NSO_MICROSCOPE.playRun(false); NSO_MICROSCOPE.setZRange(0, 20); NSO_MICROSCOPE.clearSteps(); }); await scrub(0.2);
  await page.waitForTimeout(300);
  const c0 = await cam();
  ok('Follow is off by default, and the camera stays put while scrubbing', !(await fol()).on && (await scrub(0.5), near(c0, await cam())));
  await press('#ms-play-follow'); await page.waitForTimeout(1400);
  let f = await fol();
  ok('a click on Follow: Wide, the nozzle in the middle', f.on && f.at === 'wide' && Math.abs(f.dist - 62) < 1 && Math.hypot(...f.screen) < 0.02, f);
  await press('#ms-play-close'); await page.waitForTimeout(1500);
  f = await fol();
  ok('Close: a few mm from the tip, low over the layer', f.on && f.at === 'close' && f.dist < 10 && f.dist > 3 && f.up > 5 && f.up < 25 && Math.hypot(...f.screen) < 0.02, f);
  let worst = 0; for (const x of [0.05, 0.9, 0.3, 0.7, 0.15]) { await scrub(x); const q = (await fol()).screen; worst = Math.max(worst, Math.abs(q[0]), Math.abs(q[1])); }
  ok('scrubbed about, the nozzle never leaves the frame', worst < 0.6, +worst.toFixed(3));
  await scrub(0.02); await page.selectOption('#ms-play-speed', '2'); await press('#ms-play-run');
  const played = await page.evaluate(() => new Promise((done) => {          // every frame as it is drawn, for a second
    const M = NSO_MICROSCOPE, r = M._view().renderer, was = r.render, out = { frames: 0, worst: 0 }, t0 = performance.now();
    r.render = function (s, cam) { if (M.playState().running) { const q = M.followState().screen; out.frames++; out.worst = Math.max(out.worst, Math.abs(q[0]), Math.abs(q[1])); } was.call(r, s, cam);
      if (performance.now() - t0 > 1000) { r.render = was; done(out); } };
  }));
  ok('...nor in any frame drawn while playing', played.frames > 3 && played.worst < 0.6, played);
  await page.evaluate(() => NSO_MICROSCOPE.playRun(false)); await scrub(0.5); await page.waitForTimeout(900);
  await press('#ms-play-show'); await page.waitForTimeout(200); await page.screenshot({ path: join(OUT, 'close.png') }); await press('#ms-play-show');
  const floor = await page.evaluate(() => { const c = NSO_MICROSCOPE._view().renderer.domElement.getBoundingClientRect(); return [c.x + c.width * 0.6, c.y + c.height * 0.85]; });
  await page.mouse.move(floor[0], floor[1]); await page.mouse.wheel(0, 120); await settle();
  ok('a zoom by hand lets go', !(await fol()).on && !(await pressed('#ms-play-follow')));
  const c1 = await cam(); await scrub(0.1); await page.waitForTimeout(200);
  ok('...and the camera is the hand\'s again', near(c1, await cam()));
  await page.evaluate(() => { NSO_MICROSCOPE.frame(); NSO_MICROSCOPE.clearSteps(); }); await page.waitForTimeout(400);
  const c2 = await cam();
  await press('#ms-play-wide'); ok('Wide alone turns Follow on', (await fol()).on && (await fol()).at === 'wide'); await page.waitForTimeout(1000);
  await page.mouse.click(700, 830); await settle(); ok('a click on the floor that stays put does not let go', (await fol()).on);
  await scrub(0.6);                                           // (the slider's own step goes under Follow's)
  await page.mouse.move(700, 800); await page.mouse.down({ button: 'right' }); await page.mouse.move(740, 790, { steps: 4 }); await page.mouse.up({ button: 'right' }); await settle();
  ok('a pan by hand lets go', !(await fol()).on);
  await page.waitForTimeout(500);
  await press('#ms-btn-step-back'); await page.waitForTimeout(300);
  const c3 = await cam();
  ok('BACK gives the view back as it was before Follow', near(c2, c3) && !(await fol()).on, [c2, c3]);
}

// --- Height graph ------------------------------------------------------------------
if (group('height')) {
  const ht = () => page.evaluate(() => NSO_MICROSCOPE.heightState());
  for (const [name, cap] of [['phased-a1mini', 18], ['phased-p1s', 10]]) {
    await open(await plates.plate(name));
    /* the layer the cascade is in, and what it climbs, read off the file */
    const truth = await page.evaluate(() => { const D = NSO_MICROSCOPE.getDoc(); let zi = 0, up = 0; D.segments.forEach((s) => { const d = s.z - D.zLevels[s.zi]; if (d > up) { up = d; zi = s.zi; } });
      const list = D.segments.filter((s) => s.zi === zi); let p = null, top = 0, drop = 0; list.forEach((s) => { if (p != null && s.z < p - 0.02) { drop = Math.max(drop, top - s.z); top = s.z; } else top = Math.max(top, s.z); p = s.z; });
      let wave = 0, q0 = null, run = []; list.forEach((s) => { const q = Math.round((s.z - D.zLevels[zi]) / 0.2); if (q0 != null && q < q0) { if (q === 0 && Math.max(...run) > wave) wave = Math.max(...run); run = []; } run.push(q); q0 = q; });      // the climbs the nozzle comes back to the wave from
      NSO_MICROSCOPE.setZRange(0, zi); return { zi, base: D.zLevels[zi], top: D.zLevels[zi] + up, drop: Math.round(drop / 0.2), wave }; }); await settle();
    if (name === 'phased-a1mini') ok('the graph is off by default', !(await ht()).on && await page.evaluate(() => document.getElementById('ms-height').hidden));
    if (!(await ht()).on) await press('#ms-play-height');
    await scrub(0.45);
    let s = await ht(), n = (await show()).nozzle;
    ok(name + ': inside one layer it spans every level of the cascade', s.on && s.shown.zMin <= truth.base + 1e-6 && s.shown.zMax >= truth.top - 1e-6 && truth.top - truth.base > 5, [truth, s.shown.zMin, s.shown.zMax]);
    ok('...the value is the nozzle\'s height', Math.abs(s.shown.z - n.z) < 1e-6 && await page.evaluate((z) => document.getElementById('ms-height-val').textContent === 'Z ' + z.toFixed(2) + ' mm', n.z), [s.shown.z, n.z]);
    ok('...the cap is the printer\'s, ' + cap + ' layers, and the climbs over the wave run right up to it; the most it comes down is the file\'s', s.shown.cap === cap && s.shown.most === truth.drop && truth.wave === cap, [s.shown.cap, s.shown.most, truth]);
    const lines = await page.evaluate((base) => { const M = NSO_MICROSCOPE, T = M.playState().T, out = {}; for (let i = 1; i < 60; i++) { M.playSeekTime(T * i / 60); const q = M.heightState().shown.line; out[Math.round((q - base) / 0.2)] = 1; } return Object.keys(out).map(Number); }, truth.base);
    ok('...the cap line stands over what the nozzle comes down to: the wave, then the second phase\'s own floor', lines.includes(cap) && lines.some((q) => q >= 2 * cap), lines);
    await scrub(0.45);
    const box = await page.locator('#ms-height-cv').boundingBox(), bar = await page.locator('#ms-mv').boundingBox(), read = await page.locator('#ms-play-read').boundingBox();
    ok('...it is at the lower right of the bar, beside the readout', box.x > read.x + read.width - 1 && box.x + box.width <= bar.x + bar.width + 1 && box.y > bar.y + 40, [box, bar]);
    await page.mouse.move(box.x + 30, box.y + 30); await settle();
    ok('...pointed at, it says the height there', / at \d/.test(await page.evaluate(() => document.getElementById('ms-height-val').textContent)));
    await page.mouse.move(640, 600); await settle(); ok('...and left, the height now again', !/ at /.test(await page.evaluate(() => document.getElementById('ms-height-val').textContent)));
    await page.screenshot({ path: join(OUT, 'height-' + name + '.png') });
  }
  await page.selectOption('#ms-play-span', 'print'); await settle(); await scrub(0.5);
  const s = await ht(), D = await page.evaluate(() => NSO_MICROSCOPE.getDoc().zLevels.slice(-1)[0]);
  ok('Whole print: bed to top', s.shown.zMin < 0.21 && s.shown.zMax >= D - 1e-6, [s.shown.zMin, s.shown.zMax, D]);
  await page.selectOption('#ms-play-span', 'layer'); await settle();
  await press('#ms-play-height'); ok('a second click shuts it', !(await ht()).on);
}

// --- Clearance ---------------------------------------------------------------------
if (group('clear')) {
  const cl = () => page.evaluate(() => NSO_MICROSCOPE.clearState());
  const done = () => page.waitForFunction(() => { const s = NSO_MICROSCOPE.clearState(); return s.state === 'done' || s.state === 'none'; }, null, { timeout: 20000 });
  const text = (id) => page.evaluate((i) => { const e = document.getElementById(i); return e.offsetParent ? e.textContent : null; }, id);
  const marks = () => page.evaluate(() => ({ scrub: document.querySelectorAll('#ms-scrub-marks i').length, layer: [...document.querySelectorAll('#ms-zr-clear button')].map((b) => +b.dataset.zi) }));
  const red = () => page.evaluate(() => { const c = document.getElementById('ms-clear-cv'); if (!c.offsetParent) return -1; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] === 239 && d[i + 1] === 68 && d[i + 2] === 68) n++; return n; });
  await open(await plates.plate('stairs20-a1mini'));
  ok('off by default: no line, no marks', !(await cl()).on && (await text('ms-clear-sum')) === null && !(await marks()).scrub);
  await press('#ms-play-clear'); await done(); await settle();
  let s = await cl();
  ok('the Step-back stairs at the cap, 20 levels: passed', s.hits.length === 0 && (await text('ms-clear-sum')) === 'Clearance: passed', await text('ms-clear-sum'));
  ok('...it says whose toolhead, and that it is approximate', /A1 mini, approximate/.test(await text('ms-clear-env')), await text('ms-clear-env'));
  await open(await plates.plate('stairs24-a1mini')); await done(); await settle();
  s = await cl(); let m = await marks();
  ok('24 levels, opened with the check on: hits, in the summary', s.hits.length > 0 && (await text('ms-clear-sum')).startsWith('Clearance: ' + s.hits.length + ' hits'), await text('ms-clear-sum'));
  ok('...a red mark on the scrubber and on the layer slider, on the layer they are in', m.scrub > 0 && m.layer.join() === [...new Set(s.hits.map((h) => h.zi))].join(), m);
  await press('#ms-clear-next'); s = await cl();
  const first = s.here, T = await page.evaluate(() => { const q = NSO_MICROSCOPE.playState(); return { t: q.t, T: q.T }; });
  ok('Next hit goes there: the first, and not before the 21st level', first && first.on.z > 0.6 + 4.2 - 1e-6 && first.on.z < 0.6 + 4.2 + 1e-3, first && [first.part, first.over, first.on.z]);
  const rd = await text('ms-play-read');
  ok('...the readout names the move and the overlap in mm', rd.includes('Clearance - ') && rd.includes('line ' + first.line) && rd.includes(first.part) && rd.includes(first.over.toFixed(2) + ' mm'), rd.split('\n').pop());
  ok('...a side view, with the overlap in red', (await red()) > 20, await red());
  await page.screenshot({ path: join(OUT, 'clear-hit.png') });
  const n = (await show()).nozzle; ok('...the nozzle stands at the hit', Math.hypot(n.x - first.at.x, n.y - first.at.y, n.z - first.at.z) < 0.3, [n, first.at]);
  // Play, from a little before it
  await page.evaluate((t) => { NSO_MICROSCOPE.playSeekTime(t); }, T.t - 1); await settle();          // (a pixel of the scrubber is 8 s here)
   await page.selectOption('#ms-play-speed', '25');
  const before = await page.evaluate(() => NSO_MICROSCOPE.playState().t);
  await press('#ms-play-run'); await page.waitForFunction(() => !NSO_MICROSCOPE.playState().running, null, { timeout: 15000 }); await settle();
  let p = await page.evaluate(() => NSO_MICROSCOPE.playState()); s = await cl();
  ok('Play stops at it', before < T.t && Math.abs(p.t - T.t) < 1e-3 && s.here && s.here.line === first.line, [before, p.t, T.t]);
  await press('#ms-play-run'); await page.waitForFunction((t) => NSO_MICROSCOPE.playState().t > t + 0.5 || !NSO_MICROSCOPE.playState().running, T.t, { timeout: 15000 });
  p = await page.evaluate(() => { NSO_MICROSCOPE.playRun(false); return NSO_MICROSCOPE.playState(); });
  ok('...once: pressed again it goes on', p.t > T.t + 0.4, [T.t, p.t]);
  await page.evaluate(() => NSO_MICROSCOPE.setZRange(0, 0)); await settle();
  const b = await page.locator('#ms-zr-clear button').first().boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await settle();
  s = await cl(); ok('a click on the slider\'s mark goes to the first hit of that layer', s.here && s.here.zi === m.layer[0], s.here && s.here.zi);
  await open(await plates.plate('phased-a1mini')); await done(); await settle(); s = await cl();
  ok('a phased cascade: every hit it has is inside the 0.5 mm allowance, and Play has only the few that say something new', s.hits.every((h) => h.over <= 0.5) && s.hits.filter((h) => h.stop).length <= 6 && /all inside the 0.5 mm allowance$/.test(await text('ms-clear-sum')), [s.hits.length, s.hits.filter((h) => h.stop).length, s.summary]);
  await open(await plates.plate('tiles-a1mini')); await done(); await settle();
  ok('the cooling tiles, a tile at a time: passed', (await text('ms-clear-sum')) === 'Clearance: passed', await text('ms-clear-sum'));
  await open(await plates.plate('stairs20-p1s')); await done(); await settle(); s = await cl();
  ok('a P1S slice: not available, and why', s.state === 'none' && (await text('ms-clear-sum')) === 'Clearance: not available' && /P1S.*not been measured/.test(await text('ms-clear-env')) && !(await marks()).layer.length, await text('ms-clear-env'));
  await page.screenshot({ path: join(OUT, 'clear-p1s.png') });
  await press('#ms-play-clear'); ok('a second click: off, the line gone', !(await cl()).on && (await text('ms-clear-sum')) === null);
}

ok('no page errors', !errors.length, errors);
await browser.close();
served.srv.close();
process.exit(check.report() ? 1 : 0);
