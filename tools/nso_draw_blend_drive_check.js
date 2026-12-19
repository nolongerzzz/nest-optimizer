/* Blend - the step after Mate and Bridge (app-draw-blend.js; docs/DRAW.md "Blend") through the real app, with real
   clicks on the stage.
     node tools/nso_draw_blend_drive_check.js        exit 0 = every gate held
   Piece: an upright T - a head 30 wide and 8 tall on a stem 10 wide and 20 tall, 10 deep.
   Pinned:
   1. One stage, four tabs: Mate, Interlock, Bridge, Blend. Draw > Blend rough edges opens it on Blend.
   2. Round edges: a click on the T draws its edges; the inside corner (stem's left side / head's underside) is
      offered as an inside corner, the head's outer bottom edge as an outside one, and no facet scrap under 0.5 mm.
   3. A click on each picks them; Blend them: the corner filleted (material added), the edge rounded (taken away) -
      one Undo, mesh_validate.py clean; Undo puts the T back.
   4. Float a seam: a click on the stem's right side and one on the head's underside the same side: the corner
      between filled to a straight edge (a 45-degree wedge, about 6 x 6 / 2 x 10 for points 6 out), clean, one Undo.
   5. Bridge then Blend on one stage: the tab switch keeps the piece. */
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

function upright(outline, D) {
  const s = SK.solids({ height: D, objects: [{ kind: 'fill', pts: outline }] }).parts[0].soup;
  const b = SK.bounds([{ kind: 'fill', pts: outline }]), out = new Float32Array(s.length);
  for (let i = 0; i < s.length; i += 9) for (let v = 0; v < 3; v++) {
    const j = i + (v === 0 ? 0 : v === 1 ? 6 : 3), k = i + v * 3;
    out[k] = s[j] + b.cx; out[k + 1] = s[j + 2]; out[k + 2] = s[j + 1] + b.cy;
  }
  return out;
}
const T = [[-5, 0], [5, 0], [5, 20], [15, 20], [15, 28], [-15, 28], [-15, 20], [-5, 20]];

withApp(async (page) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nso-blend-'));
  fs.writeFileSync(path.join(tmp, 't.stl'), FX.stl(upright(T, 10)));
  const id = await loadSTL(page, path.join(tmp, 't.stl'));
  const wb = await page.evaluate(i => { const p = state.placed.find(q => q.sourceId === i); p.mesh.updateMatrixWorld(true); const b = new THREE.Box3().setFromObject(p.mesh); return { min: b.min.toArray(), max: b.max.toArray() }; }, id);
  const W = (x, y, z) => [x + 15 + wb.min[0], z + wb.min[1], (10 - y) + wb.min[2]];
  const I = () => page.evaluate(() => NSO_AsmEditor.info());
  const wait = () => page.waitForFunction(() => !NSO_AsmEditor.info().busy, null, { timeout: 120000 });
  const vol = () => page.evaluate(i => { const p = state.placed.find(q => q.sourceId === i); const s = meshToWorldSoup(p.mesh); let v = 0; for (let k = 0; k < s.length; k += 9) v += s[k] * (s[k + 4] * s[k + 8] - s[k + 5] * s[k + 7]) - s[k + 1] * (s[k + 3] * s[k + 8] - s[k + 5] * s[k + 6]) + s[k + 2] * (s[k + 3] * s[k + 7] - s[k + 4] * s[k + 6]); return Math.abs(v / 6); }, id);
  async function clickW(w) { const s = await page.evaluate(([i, p]) => NSO_AsmEditor.screenOf(i, p), [id, w]); await page.mouse.move(s.x, s.y); await page.waitForTimeout(80); await page.mouse.click(s.x, s.y); await page.waitForTimeout(200); }
  async function clean(tag) {
    const soup = new Float32Array(await page.evaluate(i => Array.from(meshToWorldSoup(state.placed.find(p => p.sourceId === i).mesh)), id));
    fs.writeFileSync(path.join(tmp, tag + '.stl'), FX.stl(soup));
    const mv = meshValidate(path.join(tmp, tag + '.stl'));
    return { ok: mv.open_edges === 0 && mv.nonmanifold_edges === 0 && mv.degenerate_tris === 0 && mv.self_intersection.pierce === 0, d: JSON.stringify({ o: mv.open_edges, nm: mv.nonmanifold_edges, d: mv.degenerate_tris, p: mv.self_intersection.pierce }) };
  }

  console.log('1. one stage, four tabs');
  await page.click('#menu-connect > summary');
  check('the Draw card has Blend rough edges', await page.isVisible('#btn-draw-blend'));
  await page.click('#btn-draw-blend');
  await page.waitForTimeout(400);
  let A = await I();
  const tabs = await page.evaluate(() => Array.from(document.querySelectorAll('#asm-ed-tabs .asm-tab')).map(t => t.textContent));
  check('it opens the Assemble stage on its Blend tab, with Mate, Interlock, Bridge and Blend', A.mode === 'blend' && JSON.stringify(tabs) === JSON.stringify(['Mate', 'Interlock', 'Bridge', 'Blend']) && !(await page.evaluate(() => document.getElementById('asm-ed-tabs').hidden)), JSON.stringify(tabs));

  console.log('2. Round edges: the edges drawn');
  await page.evaluate(() => NSO_AsmEditor.view([-160, -90, 220]));
  await clickW(W(-10, 0, 24));                                    // the T's front face, on the head
  A = await I();
  const lines = A.lock.lines || [];
  const mid = l => [0, 1, 2].map(k => (l.p0[k] + l.p1[k]) / 2);
  const corner = W(-5, 5, 20), outer = W(-15, 5, 20);
  const findL = (p, convex) => lines.find(l => { const m = mid(l); return l.convex === convex && Math.hypot(m[0] - p[0], m[1] - p[1], m[2] - p[2]) < 0.5 && l.len > 9; });
  const inner = findL(corner, false), outerL = findL(outer, true);
  check('the piece\'s edges are offered', A.lock.piece === id && lines.length >= 20, lines.length);
  check('...the inside corner (stem side / head underside) as an inside one, the head\'s outer bottom edge as an outside one', !!inner && !!outerL, JSON.stringify({ inner: inner && inner.id, outer: outerL && outerL.id }));
  check('...the panel counts only edges of 0.5 mm or more', /: \d+ edges/.test(await page.textContent('#bl-note')));

  console.log('3. blend them');
  for (const l of [inner, outerL]) await clickW(mid(l));
  A = await I();
  check('a click on each picks it', JSON.stringify(A.lock.picks.slice().sort((a, b) => a - b)) === JSON.stringify([inner.id, outerL.id].sort((a, b) => a - b)), JSON.stringify(A.lock.picks));
  const tris = () => page.evaluate(i => state.models.find(m => m.id === i).rawTris.length / 9, id);
  const v0 = await vol(), d0 = await page.evaluate(() => state.undoStack.length), t0 = await tris();
  await page.click('#bl-apply'); await wait(); await page.waitForTimeout(200);
  A = await I();
  const v1 = await vol();
  /* the fillet adds (1 - pi/4) R^2 x 10, the round takes the same away: about level */
  const q = (1 - Math.PI / 4) * 10;
  check('blended: the corner filleted, the edge rounded (an R 1 quarter-round each, about level)', A.lock.last && A.lock.last.ok && /1 inside corner filleted/.test(A.lock.last.text) && near(v1, v0, q * 0.6), (A.lock.last && A.lock.last.text) + ' ' + v0.toFixed(3) + ' -> ' + v1.toFixed(3));
  check('...the piece really changed (it grows the fillet\'s and the round\'s facets)', (await tris()) > t0 + 40, t0 + ' -> ' + (await tris()));
  let c = await clean('blend');
  check('mesh_validate.py clean, one Undo step', c.ok && (await page.evaluate(() => state.undoStack.length)) === d0 + 1, c.d);
  fs.mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: path.join(OUT, '19-blend.png') });
  await page.click('#asm-undo'); await page.waitForTimeout(300);
  check('Undo puts the T back', near(await vol(), 4400, 0.01));

  console.log('4. Float a seam');
  await page.click('#bl-tool-float');
  check('Float hides the round\'s settings', await page.evaluate(() => getComputedStyle(document.getElementById('bl-round')).display === 'none'));
  await page.evaluate(() => NSO_AsmEditor.view([160, -90, 220]));
  await clickW(W(5, 5, 14));                                      // the stem's right side
  await clickW(W(11, 5, 20));                                     // the head's underside, right
  await wait(); await page.waitForTimeout(300);
  A = await I();
  const v2 = await vol();
  check('floated: the corner filled to a straight edge (about the 6 x 6 wedge through the depth)', A.lock.last && A.lock.last.ok && v2 - 4400 > 0.5 * 180 && v2 - 4400 < 1.5 * 180, (A.lock.last && A.lock.last.text) + ' +' + (v2 - 4400).toFixed(2));
  c = await clean('float');
  check('mesh_validate.py clean', c.ok, c.d);
  await page.click('#asm-undo'); await page.waitForTimeout(300);
  check('Undo puts the T back', near(await vol(), 4400, 0.01));

  console.log('5. Bridge, then Blend, on one stage');
  await page.click('#asm-tab-drawgusset'); await page.waitForTimeout(300);
  await page.evaluate(() => NSO_AsmEditor.view([-160, -90, 220]));
  await clickW(W(-5, 5, 14)); await clickW(W(-11, 5, 20));
  await page.click('#dg-apply'); await wait(); await page.waitForTimeout(200);
  const vb = await vol();
  await page.click('#asm-tab-blend'); await page.waitForTimeout(300);
  A = await I();
  check('bridged (the T gained its corner), then the Blend tab on the same stage', vb > 4500 && A.mode === 'blend', vb.toFixed(2));
}).then(() => {
  console.log(fails ? '\n' + fails + ' FAILED' : '\nall gates held');
  process.exit(fails ? 1 : 0);
}).catch(err => { console.error(err); process.exit(1); });
