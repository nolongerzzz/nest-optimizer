/* Draw > Bridge two walls (app-draw-gusset.js, NSO_Sketch.bridge; docs/DRAW.md "Bridge two walls") through the
   real app, with real clicks on the stage.
     node tools/nso_draw_gusset_drive_check.js        exit 0 = every gate held
   Screenshots go to tools/draw-out/ (git-ignored).

   Pieces: an upright T - a head 30 wide and 8 tall on a stem 10 wide and 20 tall, 10 deep (the owner's pipe
   straddle: two clips merged, the head's underside meeting the stem's side in an inside corner); and two blocks
   with a gap between them.
   Pinned:
   1. A click on the stem's side and one on the head's underside: the ghost is the corner filled - a triangle
      whose legs are the two points' distances from the corner (6 and 6), through the T's whole depth.
   2. Weld it in (2b: Out to the edge - the second point run on to the face's edge, nothing past it): one piece, its volume the T's and the triangle's (and the flush-face 0.02s), mesh_validate.py
      clean, one Undo puts it back.
   3. Ribbon: a web 1 mm thick behind the line - less than the fill.
   4. Two blocks, a ribbon across the gap between their facing walls: one piece. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { withApp, loadSTL, openMenuFor, ROOT } = require('./nso_app_harness');
const FX = require('./nso_feature_fixture.js');
global.NSO_CDT = require(path.join(ROOT, 'nso_cdt.js'));
const SK = require(path.join(ROOT, 'nso_sketch.js'));

let fails = 0;
const check = (name, cond, detail) => { console.log('  ' + (cond ? 'ok   ' : 'FAIL ') + name + (detail !== undefined ? ' - ' + detail : '')); if (!cond) fails++; };
const near = (a, b, t) => Number.isFinite(a) && Math.abs(a - b) <= (t == null ? 1e-6 : t);
const meshValidate = file => JSON.parse(execFileSync('python3', [path.join(ROOT, 'tools', 'mesh_validate.py'), file, '--json'], { encoding: 'utf8', maxBuffer: 64 << 20 }));
const OUT = path.join(__dirname, 'draw-out');

/* an outline in (x, z), stood up: depth along y 0..D (the STL is z up) */
function upright(outline, D) {
  const s = SK.solids({ height: D, objects: [{ kind: 'fill', pts: outline }] }).parts[0].soup;   // x, y(=z), z(=depth), centred
  const b = SK.bounds([{ kind: 'fill', pts: outline }]);
  const out = new Float32Array(s.length);
  for (let i = 0; i < s.length; i += 9) for (let v = 0; v < 3; v++) {
    const j = i + (v === 0 ? 0 : v === 1 ? 6 : 3) , k = i + v * 3;   // swap two corners: (x,y,z) -> (x,z,y) is a mirror
    out[k] = s[j] + b.cx; out[k + 1] = s[j + 2]; out[k + 2] = s[j + 1] + b.cy;
  }
  return out;
}
const T = [[-5, 0], [5, 0], [5, 20], [15, 20], [15, 28], [-15, 28], [-15, 20], [-5, 20]];
const box = (x0, x1) => [[x0, 0], [x1, 0], [x1, 12], [x0, 12]];
const volOf = s => Math.abs(FX.volume(s));

withApp(async (page) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nso-gusset-'));
  const tSoup = upright(T, 10);
  check('the fixture: a closed T, 4400 mm³', FX.topology(tSoup).bad === 0 && near(volOf(tSoup), 4400, 1e-2), volOf(tSoup));
  fs.writeFileSync(path.join(tmp, 't.stl'), FX.stl(tSoup));
  const id = await loadSTL(page, path.join(tmp, 't.stl'));
  const wb = await page.evaluate(i => { const p = state.placed.find(q => q.sourceId === i); p.mesh.updateMatrixWorld(true); const b = new THREE.Box3().setFromObject(p.mesh); return { min: b.min.toArray(), max: b.max.toArray() }; }, id);
  /* the T's own (x, depth y, height z) -> world: x, up = z, toward the viewer = -y */
  const W = (x, y, z) => [x + 15 + wb.min[0], z + wb.min[1], (10 - y) + wb.min[2]];
  const info = () => page.evaluate(() => NSO_AsmEditor.info().lock);
  async function clickW(w) { const s = await page.evaluate(([i, p]) => NSO_AsmEditor.screenOf(i, p), [id, w]); await page.mouse.move(s.x, s.y); await page.waitForTimeout(80); await page.mouse.click(s.x, s.y); await page.waitForTimeout(150); }

  console.log('1. two clicks, the corner filled');
  await page.click('#menu-connect > summary');
  check('the Draw card has Bridge two walls', await page.isVisible('#btn-draw-gusset'));
  await page.click('#btn-draw-gusset');
  await page.waitForTimeout(400);
  check('it opens the Assemble stage on its Bridge tab (Mate, Bridge and Blend are one stage)', (await page.evaluate(() => NSO_AsmEditor.info())).mode === 'drawgusset' && await page.evaluate(() => document.getElementById('asm-tab-drawgusset').classList.contains('is-on')));
  await page.evaluate(() => NSO_AsmEditor.view([-160, -90, 220]));
  await clickW(W(-5, 5, 14));                                     // the stem's left side
  let L = await info();
  check('the first click is on the stem\'s side (its normal -x)', L.step === 'b' && L.a && near(L.a.n[0], -1, 1e-6), JSON.stringify(L.a));
  await clickW(W(-11, 5, 20));                                    // the head's underside
  L = await info();
  check('the second on the head\'s underside (its normal down)', L.step === 'set' && L.b && near(L.b.n[1], -1, 1e-6), JSON.stringify(L.b));
  check('the ghost: the triangle 6 x 6 (18 mm², and its 0.1 bite into the walls)', L.plan && L.plan.ghost && L.plan.area > 18 && L.plan.area < 19.6, JSON.stringify(L.plan));
  check('...through the T\'s whole depth (10, and 0.02 past each face)', near(L.plan.depth, 10.04, 1e-6), L.plan.depth);
  const bx = L.plan.box, c = W(-5, 0, 20);
  check('...in the corner: from the stem\'s side out 6, from the underside down 6 (to the bite)', near(bx.max[0], c[0] + 0.1, 0.02) && near(bx.min[0], c[0] - 6, 0.15) && near(bx.max[1], c[1] + 0.1, 0.02) && near(bx.min[1], c[1] - 6, 0.15), JSON.stringify(bx));
  fs.mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: path.join(OUT, '17-bridge-ghost.png') });

  console.log('2. weld it in');
  const d0 = await page.evaluate(() => state.undoStack.length);
  await page.click('#dg-apply');
  await page.waitForFunction(() => !NSO_AsmEditor.info().busy, null, { timeout: 120000 });
  await page.waitForTimeout(200);
  L = await info();
  check('it worked', L.last && L.last.ok, JSON.stringify(L.last));
  const soup = new Float32Array(await page.evaluate(i => Array.from(meshToWorldSoup(state.placed.find(p => p.sourceId === i).mesh)), id));
  const v = volOf(soup), want = 4400 + 18 * 10 + 18 * 0.04 + Math.hypot(6, 6) * 0.02 * 10.04;
  check('volume: the T and the triangle through its depth (and the 0.02s past its faces and the line)', near(v, want, 0.3), v.toFixed(3) + ' vs ' + want.toFixed(3));
  fs.writeFileSync(path.join(tmp, 'g.stl'), FX.stl(soup));
  const mv = meshValidate(path.join(tmp, 'g.stl'));
  check('mesh_validate.py clean', mv.open_edges === 0 && mv.nonmanifold_edges === 0 && mv.degenerate_tris === 0 && mv.self_intersection.pierce === 0,
        JSON.stringify({ o: mv.open_edges, nm: mv.nonmanifold_edges, d: mv.degenerate_tris, p: mv.self_intersection && mv.self_intersection.pierce }));
  check('one Undo step', (await page.evaluate(() => state.undoStack.length)) === d0 + 1);
  await page.evaluate(() => NSO_AsmEditor.view([-160, -90, 220]));
  await page.screenshot({ path: path.join(OUT, '18-bridge-welded.png') });
  await page.click('#asm-undo');
  await page.waitForTimeout(300);
  const v2 = volOf(new Float32Array(await page.evaluate(i => Array.from(meshToWorldSoup(state.placed.find(p => p.sourceId === i).mesh)), id)));
  check('one Undo puts the T back', near(v2, 4400, 0.01), v2);

  console.log('2b. out to the edge');
  /* the owner's straddle: the bridge stopped short of the outside edge; "Out to the edge" runs the second point on
     along its wall to the face's edge - here the head's end, x -15 - and nothing passes it */
  await page.click('#dg-reach-edge');
  await page.evaluate(() => NSO_AsmEditor.view([-160, -90, 220]));
  await clickW(W(-5, 5, 14)); await clickW(W(-11, 5, 20));
  L = await info();
  const ex = L.plan && L.plan.box;
  check('the second point runs on to the head\'s end (4 mm)', L.plan && near(L.plan.reached, 4, 0.05), JSON.stringify(L.plan && L.plan.reached));
  check('...and the bridge reaches the end, not past it', ex && ex.min[0] >= wb.min[0] - 1e-3 && ex.min[0] < wb.min[0] + 0.1, JSON.stringify(ex) + ' vs ' + wb.min[0]);
  await page.click('#dg-apply');
  await page.waitForFunction(() => !NSO_AsmEditor.info().busy, null, { timeout: 120000 });
  await page.waitForTimeout(200);
  L = await info();
  const se = new Float32Array(await page.evaluate(i => Array.from(meshToWorldSoup(state.placed.find(p => p.sourceId === i).mesh)), id));
  const ve = volOf(se), lo = [0, 1, 2].map(k => { let m = Infinity; for (let i = k; i < se.length; i += 3) m = Math.min(m, se[i]); return m; });
  check('welded: the T and a 6 x 10 triangle through its depth (4700)', L.last && L.last.ok && near(ve, 4700, 3), (L.last && L.last.text) + ' ' + ve.toFixed(2));
  check('...nothing past the T\'s outline (across and up; front to back it stands its usual 0.02 past)', lo[0] >= wb.min[0] - 1e-3 && lo[1] >= wb.min[1] - 1e-3, JSON.stringify(lo) + ' vs ' + JSON.stringify(wb.min));
  fs.writeFileSync(path.join(tmp, 'ge.stl'), FX.stl(se));
  const mve = meshValidate(path.join(tmp, 'ge.stl'));
  check('mesh_validate.py clean', mve.open_edges === 0 && mve.nonmanifold_edges === 0 && mve.self_intersection.pierce === 0, JSON.stringify({ o: mve.open_edges, nm: mve.nonmanifold_edges, p: mve.self_intersection.pierce }));
  await page.click('#asm-undo'); await page.waitForTimeout(300);

  console.log('2c. trim to the round');
  /* the owner's straddle: the bridge's square tip against the clip's rounded upright edges. Trimmed to the second
     wall's outline (read 1.5 inside it), biting that deep so it fills the coves the wall's edge rounds leave; on the
     T's square head the outline is the head itself: the same bridge, nothing past the head, its ends 0.01 inside */
  await clickW(W(-5, 5, 14)); await clickW(W(-11, 5, 20));
  await page.click('#dg-corners-round'); await page.waitForTimeout(150);
  await page.click('#dg-apply');
  await page.waitForFunction(() => !NSO_AsmEditor.info().busy, null, { timeout: 120000 });
  await page.waitForTimeout(200);
  L = await info();
  const sr = new Float32Array(await page.evaluate(i => Array.from(meshToWorldSoup(state.placed.find(p => p.sourceId === i).mesh)), id));
  const vr = volOf(sr), lr = [0, 1, 2].map(k => { let m = Infinity; for (let i = k; i < sr.length; i += 3) m = Math.min(m, sr[i]); return m; });
  check('welded: the T and the 6 x 10 triangle, Out to the edge still on (4700, less the trim\'s and the tip\'s hundredths)', L.last && L.last.ok && near(vr, 4700, 8), (L.last && L.last.text) + ' ' + vr.toFixed(2));
  check('...nothing past the T, front to back too (trimmed to the head)', lr.every((m, k) => m >= wb.min[k] - 1e-3), JSON.stringify(lr) + ' vs ' + JSON.stringify(wb.min));
  fs.writeFileSync(path.join(tmp, 'gr.stl'), FX.stl(sr));
  const mvr = meshValidate(path.join(tmp, 'gr.stl'));
  check('mesh_validate.py PASS', mvr.verdict === 'PASS', JSON.stringify(mvr.verdict_fails));
  await page.click('#asm-undo'); await page.waitForTimeout(300);
  await clickW(W(-5, 5, 14)); await clickW(W(-11, 5, 20));
  await page.click('#dg-corners-square'); await page.click('#dg-reach-click');
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');

  console.log('3. a ribbon');
  await page.evaluate(() => NSO_AsmEditor.view([-160, -90, 220]));
  await clickW(W(-5, 5, 14));
  await clickW(W(-11, 5, 20));
  await page.click('#dg-mode-ribbon');
  await page.fill('#dg-thickness', '1'); await page.dispatchEvent('#dg-thickness', 'change');
  L = await info();
  /* behind a line at 45 degrees to both walls, the web's ends are cut square by the walls: length x t - t^2, and the bite */
  const ribArea = Math.hypot(6, 6) * 1 - 1;
  check('Ribbon 1 mm: a web behind the line (length x 1 less the two corners the walls cut, and the bite), far less than the fill', L.plan && L.plan.area > ribArea && L.plan.area < ribArea + 1, JSON.stringify(L.plan));
  await page.click('#dg-mode-fill');
  await page.click('#asm-return');
  await page.waitForTimeout(200);

  console.log('4. a ribbon across a gap joins two pieces');
  await page.evaluate(i => { const p = state.placed.find(q => q.sourceId === i); if (p) deletePlacedEntry ? deletePlacedEntry(state.placed.indexOf(p)) : null; }, id).catch(() => {});
  fs.writeFileSync(path.join(tmp, 'b1.stl'), FX.stl(upright(box(0, 10), 10)));
  fs.writeFileSync(path.join(tmp, 'b2.stl'), FX.stl(upright(box(0, 10), 10)));
  const b1 = await loadSTL(page, path.join(tmp, 'b1.stl')), b2 = await loadSTL(page, path.join(tmp, 'b2.stl'));
  await page.evaluate(([a, b]) => { state.placed.forEach(p => { if (p.sourceId === a) applyPlacedXZ(p, 60, 0); if (p.sourceId === b) applyPlacedXZ(p, 76, 0); }); }, [b1, b2]);
  const n0 = await page.evaluate(() => state.placed.length);
  const bb = await page.evaluate(([a, b]) => [a, b].map(i => { const p = state.placed.find(q => q.sourceId === i); p.mesh.updateMatrixWorld(true); const x = new THREE.Box3().setFromObject(p.mesh); return { min: x.min.toArray(), max: x.max.toArray() }; }), [b1, b2]);
  await openMenuFor(page, '#btn-draw-gusset');
  await page.click('#btn-draw-gusset');
  await page.waitForTimeout(400);
  await page.click('#dg-mode-ribbon');
  await page.fill('#dg-thickness', '2'); await page.dispatchEvent('#dg-thickness', 'change');
  await page.evaluate(() => NSO_AsmEditor.view([0, 60, 300]));
  const zMid = (bb[0].min[2] + bb[0].max[2]) / 2;
  async function clickOn(pid, w) { const s = await page.evaluate(([i, p]) => NSO_AsmEditor.screenOf(i, p), [pid, w]); await page.mouse.move(s.x, s.y); await page.waitForTimeout(80); await page.mouse.click(s.x, s.y); await page.waitForTimeout(150); }
  await page.evaluate(() => NSO_AsmEditor.view([0, 300, 1]));
  await clickOn(b1, [bb[0].max[0] - 0.001, bb[0].max[1], zMid]);  // b1's top, by its right edge
  await clickOn(b2, [bb[1].min[0] + 0.001, bb[1].max[1], zMid]);  // b2's top, by its left edge
  L = await info();
  check('two tops across the gap: a ribbon planned over both', L.plan && !L.plan.error && L.plan.pieces.length === 2, JSON.stringify(L.plan));
  if (L.plan && !L.plan.error) {
    await page.click('#dg-apply');
    await page.waitForFunction(() => !NSO_AsmEditor.info().busy, null, { timeout: 120000 });
    await page.waitForTimeout(200);
    L = await info();
    check('welded: the two blocks are one piece', L.last && L.last.ok && (await page.evaluate(() => state.placed.length)) === n0 - 1, JSON.stringify(L.last));
  }
}).then(() => {
  console.log(fails ? '\n' + fails + ' FAILED' : '\nall gates held');
  process.exit(fails ? 1 : 0);
}).catch(err => { console.error(err); process.exit(1); });
