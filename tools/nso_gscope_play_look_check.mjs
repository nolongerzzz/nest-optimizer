#!/usr/bin/env node
/* G-scope's Play, how it is shown (docs/GSCOPE.md item 18 on), in headless Chromium, with real pointer clicks. npm run gscope:play-look
   Opens a Studio slice and drives the toolpath bar's second row. Any page error fails it. Shots: tools/gscope-play-out/. */
import { chromium } from 'playwright';
import { readFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { serveRoot, routeCdn, mkCheck, launchOpts, ROOT } from './cth-test/browser-lib.mjs';

const FILE = process.env.GSCOPE_FILE || join(ROOT, 'fixtures/supports/simple_overhang_p1s.gcode.3mf');
const OUT = join(ROOT, 'tools/gscope-play-out');
await mkdir(OUT, { recursive: true });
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
const b64 = (await readFile(FILE)).toString('base64');
await page.evaluate(async (b) => { await NSO_MICROSCOPE.openFile('slice.gcode.3mf', Uint8Array.from(atob(b), (c) => c.charCodeAt(0)).buffer); }, b64);
await page.waitForFunction(() => NSO_MICROSCOPE.getDoc() && NSO_MICROSCOPE.getDoc().kind === 'toolpath');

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
{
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

ok('no page errors', !errors.length, errors);
await browser.close();
served.srv.close();
process.exit(check.report() ? 1 : 0);
