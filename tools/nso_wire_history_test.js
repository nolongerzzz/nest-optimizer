/* End-to-end evidence for the one history per piece (docs/HISTORY.md), driven through the real app by real
   clicks, drags and keys; the page is only read.

   node tools/nso_wire_history_test.js           exit 0 = every gate held
   node tools/nso_wire_history_test.js --shot    also writes tools/history-out/*.png

   B1  cut a box on the Router, Tip it 90 degrees (the pose is baked into the mesh), then edit the cut's depth:
       the history turned with the piece and the cut is still editable.
   B2  Mirror (a tool that cannot be replayed) rewrites the piece: the history is baked, the status line says so
       in one line, and Undo brings the cut back.
   B   a round piece: a Router cut on its rim, then a Lathe pull, then back to the Router - both listed, both
       editable, the Lathe step first in the order.
   B3  a Lathe pull that moves the rim under the cut: the cut's row is flagged with a hover note. */
'use strict';
const path = require('path');
const fs = require('fs');
const { withApp } = require('./nso_app_harness');

let fails = 0;
const check = (name, cond, detail) => {
  console.log('  ' + (cond ? 'ok   ' : 'FAIL ') + name + (detail ? ' - ' + detail : ''));
  if (!cond) fails++;
};
const SHOT = process.argv.includes('--shot');
const OUT = path.join(__dirname, 'history-out');

withApp(async (page, logs) => {
  const settle = ms => page.waitForTimeout(ms || 350);
  const undoN = () => page.evaluate(() => state.undoStack.length);
  const status = () => page.evaluate(() => document.getElementById('status').textContent);
  const undoTo = async n => { await page.waitForFunction(k => state.undoStack.length === k && !NSO_routerUI.busy(), n, { timeout: 60000 }); await settle(200); };
  const hist = () => page.evaluate(() => {
    const m = getActiveModel(), h = m.history;
    return h ? { kinds: h.steps.map(s => s.kind), holds: h.soup === m.rawTris, baked: h.baked || null,
                 op: (h.steps.find(s => s.kind === 'router') || {}).op || null, lathe: (h.steps.find(s => s.kind === 'lathe') || {}).recipe || null } : null;
  });
  const vol = () => page.evaluate(() => {
    const s = getActiveModel().rawTris; let v = 0;
    for (let i = 0; i < s.length; i += 9) v += (s[i] * (s[i + 4] * s[i + 8] - s[i + 5] * s[i + 7]) - s[i + 1] * (s[i + 3] * s[i + 8] - s[i + 5] * s[i + 6]) + s[i + 2] * (s[i + 3] * s[i + 7] - s[i + 4] * s[i + 6])) / 6;
    const st = NSO_edgeStats(s);
    return { v, open: st.open, nm: st.nm };
  });
  const openMenu = async id => {
    const open = await page.evaluate(i => document.getElementById(i).open, id);
    if (!open) await page.click('#' + id + ' > summary');
    await settle(400);
  };
  const shot = async n => { if (SHOT) { fs.mkdirSync(OUT, { recursive: true }); await page.screenshot({ path: path.join(OUT, n + '.png') }); } };
  /* drag a range input with the mouse from its thumb to v */
  const drag = async (id, v) => {
    const g = await page.evaluate(i => { const el = document.getElementById(i), r = el.getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2, w: r.width, min: +el.min, max: +el.max, val: +el.value }; }, id);
    const T = 16, at = x => g.x + T / 2 + (Math.min(g.max, Math.max(g.min, x)) - g.min) / (g.max - g.min) * (g.w - T);
    await page.mouse.move(at(g.val), g.y); await page.mouse.down();
    for (let k = 1; k <= 6; k++) await page.mouse.move(at(g.val + (v - g.val) * k / 6), g.y);
    await settle(200); await page.mouse.up();
    return page.evaluate(i => +document.getElementById(i).value, id);
  };
  const look = (dx, dy, dz) => page.evaluate(([a, b, c]) => {    // set-up: aim the camera at the active piece
    const e = state.placed.find(p => p.sourceId === getActiveModel().id);
    e.mesh.updateMatrixWorld();
    const ctr = new THREE.Vector3(); new THREE.Box3().setFromObject(e.mesh).getCenter(ctr);
    state.camera.position.set(ctr.x + a, ctr.y + b, ctr.z + c);
    if (state.controls) { state.controls.target.copy(ctr); state.controls.update(); }
    state.camera.lookAt(ctr); state.camera.updateMatrixWorld();
  }, [dx, dy, dz]);
  const addPiece = (kind) => page.evaluate(k => {    // set-up: a piece on the plate, selected
    const a = [];
    if (k === 'box') {
      const L = 40, W = 20, H = 10;
      const v = [[0, 0, 0], [L, 0, 0], [L, W, 0], [0, W, 0], [0, 0, H], [L, 0, H], [L, W, H], [0, W, H]];
      [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].forEach(t => t.forEach(i => a.push(...v[i])));
    } else {
      const n = 48, r = 15, h = 30, p = (q, z) => [r * Math.cos(q), r * Math.sin(q), z];
      for (let i = 0; i < n; i++) {
        const a0 = 2 * Math.PI * i / n, a1 = 2 * Math.PI * (i + 1) / n;
        a.push(...p(a0, 0), ...p(a1, 0), ...p(a1, h), ...p(a0, 0), ...p(a1, h), ...p(a0, h), 0, 0, 0, ...p(a1, 0), ...p(a0, 0), 0, 0, h, ...p(a0, h), ...p(a1, h));
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3));
    addModelFromZUpGeometry(k === 'box' ? 'history box' : 'history spindle', g);
    const m = state.models[state.models.length - 1];
    selectPlaced(state.placed.findIndex(p => p.sourceId === m.id));
    return m.id;
  }, kind);
  const clickTop = async (p) => {
    const s = await page.evaluate(q => NSO_routerUI.screenOf(q), p);
    await page.mouse.click(s.x, s.y); await settle();
    return s;
  };

  console.log('\n=== B1. cut, Tip 90 degrees (baked), edit the cut ===');
  await addPiece('box');
  await look(25, 55, 50);
  await openMenu('menu-router');
  await page.click('#router-bits .router-bit[data-bit="roundover-r4"]');
  await clickTop([16, 12, 10]);
  let sides = await page.evaluate(() => NSO_routerUI.sides());
  sides.sort((a, b) => (b.a.y + b.b.y) - (a.a.y + a.b.y));
  await page.mouse.click((sides[0].a.x + sides[0].b.x) / 2, (sides[0].a.y + sides[0].b.y) / 2);
  await settle();
  await drag('rng-router-depth', 4);
  await page.waitForFunction(() => NSO_routerUI.previewing(), null, { timeout: 20000 });
  let u = await undoN();
  await page.click('#btn-router-apply');
  await undoTo(u + 1);
  let h = await hist();
  const n0 = h.op.target.n, len = await page.evaluate(() => { const c = NSO_routerUI.ops()[0].path.chains[0]; return Math.hypot(c.pts[1][0] - c.pts[0][0], c.pts[1][1] - c.pts[0][1]); });
  check('the cut is one Router step in the piece\'s history, which made its mesh', h.kinds.join() === 'router' && h.holds);
  await openMenu('menu-tip');
  u = await undoN();
  await page.click('#btn-tip');
  await page.waitForFunction(k => state.undoStack.length > k, u, { timeout: 15000 });
  await settle(500);
  check('Tip is one Undo step that bakes the pose into the mesh', await page.evaluate(() => state.undoStack[state.undoStack.length - 1].type === 'poseBake'));
  h = await hist();
  check('...and the history turned with it: it still made the mesh, the cut still in it', h && h.holds && h.kinds.join() === 'router', JSON.stringify(h && h.kinds));
  check('...the cut\'s face frame turned (its normal is no longer +Z)', h && Math.abs(h.op.target.n[2] - n0[2]) > 0.5, JSON.stringify(h && h.op.target.n));
  check('...no "baked in" notice', !/baked in and no longer editable/.test(await status()), await status());
  await openMenu('menu-router');
  await page.click('#router-list .router-op[data-index="0"] .lathe-name');
  await settle(600);
  check('back on the Router the cut is listed, and a click selects it', (await page.evaluate(() => NSO_routerUI.selected())) === 0);
  const before = await vol();
  u = await undoN();
  const dep = await drag('rng-router-depth', 2);
  await undoTo(u + 1);
  const after = await vol();
  // the depth-2 roundover along a 40 mm edge removes 14.362 mm3 (tools/nso_history_test.js); per mm of edge:
  const want = 14.362 / 40 * len;
  check('editing its depth after the turn recomputes it in the turned frame: the same depth-2 roundover', dep === 2 && Math.abs((8000 - after.v) - want) < 0.05 && after.open === 0 && after.nm === 0,
    (8000 - after.v).toFixed(3) + ' removed vs ' + want.toFixed(3) + ' (was ' + (8000 - before.v).toFixed(3) + ')');
  check('...and the piece stayed on its side (the cut is on the turned piece, not the upright one)', await page.evaluate(() => { const m = getActiveModel(); return Math.abs(m.size.y - 20) < 0.01 || Math.abs(m.size.y - 40) < 0.01; }),
    JSON.stringify(await page.evaluate(() => getActiveModel().size)));
  await shot('b1-tipped-edited');

  console.log('\n=== B2. a tool that cannot be replayed bakes the history, and says so ===');
  await page.evaluate(() => { const d = document.getElementById('menu-router'); d.open = false; d.dispatchEvent(new Event('toggle')); });
  await openMenu('menu-surface');
  await page.evaluate(() => { for (let d = document.getElementById('btn-mirror').closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) d.open = true; });
  const vMir = await vol();
  u = await undoN();
  await page.fill('#inp-mirror-plane', '0');           // X -> -X: always an exact mirror
  await page.click('#btn-mirror');
  await page.waitForFunction(k => state.undoStack.length > k, u, { timeout: 15000 });
  await settle(300);
  const mirrored = await page.evaluate(() => state.undoStack[state.undoStack.length - 1].type === 'mirrorReplace');
  h = await hist();
  check('Mirror rewrites the piece; its history is baked: no steps, the mesh is the new base', mirrored && h && h.kinds.length === 0 && h.holds && h.baked && h.baked.steps === 1, JSON.stringify(h));
  check('...and the status line says so, in one line, naming the tool', /Mirror rewrote .*1 Router cut is baked in and no longer editable/.test(await status()), await status());
  await page.click('#btn-undo');
  await settle(600);
  h = await hist();
  check('Undo of the Mirror brings the cut back, editable', h && h.kinds.join() === 'router' && h.holds && Math.abs((await vol()).v - vMir.v) < 1e-3, JSON.stringify(h && h.kinds));

  console.log('\n=== B. a round piece: Router cut, then Lathe, then back to the Router ===');
  await page.evaluate(() => { const d = document.getElementById('menu-surface'); d.open = false; });
  await addPiece('spindle');
  await look(20, 55, 45);
  await openMenu('menu-router');
  await page.click('#router-bits .router-bit[data-bit="chamfer-45"]');
  await clickTop([2, 3, 30]);
  check('the spindle\'s flat top is a face with one round edge loop', await page.evaluate(() => { const d = NSO_routerUI.draft(); return !!d.face && d.face.face.loops[0].pts.length === 48; }));
  await page.click('#btn-router-all');
  await drag('rng-router-depth', 1.5);
  await page.waitForFunction(() => NSO_routerUI.previewing(), null, { timeout: 30000 });
  u = await undoN();
  await page.click('#btn-router-apply');
  await undoTo(u + 1);
  const rimCut = (await hist()).op.removed;
  check('the rim is chamfered all round: one Router step that records what it removed', (await hist()).kinds.join() === 'router' && rimCut > 1, 'removed ' + rimCut);
  await openMenu('menu-lathe');
  await page.waitForFunction(() => /On the Lathe/.test(document.getElementById('lathe-readout').textContent) || /Router cut/.test(document.getElementById('status').textContent), null, { timeout: 15000 });
  check('opening the Lathe keeps the cut and says so', /1 Router cut is kept/.test(await status()), await status());
  u = await undoN();
  await page.click('#btn-lathe-add');
  await settle(400);
  await drag('rng-lathe-wide', 10);
  await drag('rng-lathe-dr', -1.5);
  await page.waitForFunction(k => state.undoStack.length > k && !NSO_routerUI.busy(), u, { timeout: 60000 });
  await page.waitForFunction(() => { const h = getActiveModel().history; return h && h.steps.length === 2 && h.soup === getActiveModel().rawTris; }, null, { timeout: 60000 });
  await settle(800);
  h = await hist();
  check('a Lathe pull: the history is [lathe, router] - the turning first, the cut after it', h.kinds.join() === 'lathe,router' && h.holds && h.lathe.pulls.length === 1, JSON.stringify(h.kinds));
  const sp = await page.evaluate(async () => {
    const s = getActiveModel().rawTris, w = await NSO_CSG.load();
    const man = NSO_CSG.soupToManifold(w, weldSoupVerts(s, NSO_weldEpsFor(s, 0.08)));
    const ex = NSO_manifoldStats(man); man.delete();
    let zLo = Infinity, zHi = -Infinity;
    for (let i = 2; i < s.length; i += 3) { zLo = Math.min(zLo, s[i]); zHi = Math.max(zHi, s[i]); }
    let open = 0;
    NSO_Slicer.sliceMesh(s, NSO_Slicer.slicePlanes(zLo, zHi, NSO_Slicer.defaultsFor(0.4)), {}).sections.forEach(x => { open += x.openChains || 0; });
    return { open: NSO_edgeStats(s).open, exactNm: ex.nm, parts: ex.parts, sliceOpen: open };
  });
  /* exact topology (the kernel's own): the cut's old 48-sided rim path now meets a 96-facet turning, which leaves pinch
     points a weld by rounded position counts as non-manifold (NSO_edgeStats); the kernel's indexed mesh and the slicer do not */
  check('...the piece is turned and still chamfered: closed, one part, clean exact topology, slices clean', sp.open === 0 && sp.exactNm === 0 && sp.parts === 1 && sp.sliceOpen === 0, JSON.stringify(sp));
  check('...a pull at the middle does not move the rim: the cut is not flagged', !h.op.drift, JSON.stringify(h.op.drift || null));
  await shot('b-lathe-after-cut');
  await openMenu('menu-router');
  await settle(600);
  check('back on the Router: the cut is listed', await page.evaluate(() => document.querySelectorAll('#router-list .router-op').length === 1));
  await page.click('#router-list .router-op[data-index="0"] .lathe-name');
  await settle(800);
  u = await undoN();
  await drag('rng-router-depth', 2.5);
  await undoTo(u + 1);
  h = await hist();
  check('...and editable: its depth changes, the Lathe step stays first', h.kinds.join() === 'lathe,router' && h.op.depth === 2.5 && h.lathe.pulls.length === 1, JSON.stringify({ k: h.kinds, d: h.op.depth }));
  await openMenu('menu-lathe');
  await settle(600);
  check('back on the Lathe: its pull is listed', await page.evaluate(() => document.querySelectorAll('#lathe-list .lathe-pull').length === 1));

  console.log('\n=== B3. a Lathe change that moves the surface under a cut flags it ===');
  u = await undoN();
  await page.click('#btn-lathe-add');
  await settle(400);
  await drag('rng-lathe-z', 100);
  await drag('rng-lathe-wide', 12);
  await drag('rng-lathe-dr', -1);
  await page.waitForFunction(() => { const h = getActiveModel().history; return h && h.soup === getActiveModel().rawTris && h.steps[0].recipe.pulls.length === 2 && !NSO_routerUI.busy(); }, null, { timeout: 60000 });
  await settle(800);
  h = await hist();
  check('a pull at the rim brings it in: the chamfer now removes a different amount, and its op says so', !!h.op.drift && Math.abs(h.op.drift.now - h.op.drift.was) > 0.05 * h.op.drift.was, JSON.stringify(h.op.drift || null));
  await openMenu('menu-router');
  await settle(800);
  const row = await page.evaluate(() => { const r = document.querySelector('#router-list .router-op'); return r ? { warn: !!r.querySelector('.lathe-dot.warn'), drift: r.classList.contains('router-drift'), tip: r.querySelector('.lathe-info').title } : null; });
  check('the cut\'s row has a warning dot and a hover note saying what changed', row && row.warn && row.drift && /now removes .* before a change under it/.test(row.tip), JSON.stringify(row));
  await shot('b3-drift');

  check('no page errors', !logs.some(l => /pageerror/.test(l)), logs.filter(l => /pageerror/.test(l)).join(' | '));
  console.log(fails ? '\nFAILED: ' + fails + ' gate(s)' : '\nPASSED: every gate held');
  return fails;
}).then(f => process.exit(f ? 1 : 0)).catch(e => { console.error(e); process.exit(2); });
