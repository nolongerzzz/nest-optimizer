/* End-to-end evidence for the Router, Step 1, driven through the real app.
   node tools/nso_wire_router_test.js            exit 0 = every gate held
   node tools/nso_wire_router_test.js --shot     also writes tools/router-out/*.png

   The headless proofs are tools/nso_router_test.js. This proves, on the page: the card is on the
   bar with five bits drawn as silhouettes; a real click on a box picks its top face and a click on
   an edge picks the edge; a roundover and a chamfer each preview (the piece untouched, no Undo
   step), apply (one Undo step, watertight, slicing clean) and undo; the cut is stored on the piece
   and editing its depth or bit rebuilds the piece; Undo rewinds the stored cuts with the piece. */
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
const OUT = path.join(__dirname, 'router-out');

withApp(async (page, logs) => {
  const open = o => page.evaluate(v => { const d = document.getElementById('menu-router'); d.open = v; d.dispatchEvent(new Event('toggle')); }, o);
  const readout = () => page.evaluate(() => document.getElementById('router-readout').textContent);
  const undoN = () => page.evaluate(() => state.undoStack.length);
  const settle = (ms) => page.waitForTimeout(ms || 400);
  const piece = () => page.evaluate(() => {
    const m = getActiveModel(), s = m.rawTris;
    let v = 0;
    for (let i = 0; i < s.length; i += 9) {
      v += (s[i] * (s[i + 4] * s[i + 8] - s[i + 5] * s[i + 7]) - s[i + 1] * (s[i + 3] * s[i + 8] - s[i + 5] * s[i + 6]) +
            s[i + 2] * (s[i + 3] * s[i + 7] - s[i + 4] * s[i + 6])) / 6;
    }
    const st = NSO_edgeStats(s);
    let zLo = Infinity, zHi = -Infinity;
    for (let i = 2; i < s.length; i += 3) { zLo = Math.min(zLo, s[i]); zHi = Math.max(zHi, s[i]); }
    const planes = NSO_Slicer.slicePlanes(zLo, zHi, NSO_Slicer.defaultsFor(0.4));
    let openCh = 0;
    NSO_Slicer.sliceMesh(s, planes, {}).sections.forEach(x => { openCh += x.openChains || 0; });
    return { vol: v, open: st.open, nm: st.nm, sliceOpen: openCh, layers: planes.length, tris: s.length / 9 };
  });
  const sideLen = () => page.evaluate(() => {
    const op = NSO_routerUI.ops().slice(-1)[0], c = op.path.chains[0];
    let L = 0; for (let i = 0; i + 1 < c.pts.length; i++) L += Math.hypot(c.pts[i + 1][0] - c.pts[i][0], c.pts[i + 1][1] - c.pts[i][1]);
    return L;
  });

  console.log('\n=== 1. the Router is on the bar ===');
  check('Router card on the bar', await page.evaluate(() => { const d = document.getElementById('menu-router'); return !!d && /Router/.test(d.querySelector('summary').textContent); }));
  check('the Router modules loaded', await page.evaluate(() => typeof NSO_routerBuild === 'function' && !!window.NSO_routerUI));
  check('the boolean kernel comes from the repo\'s own copy (works offline, in the desktop app)',
    await page.evaluate(() => /\/vendor\/manifold\/manifold\.js$/.test(NSO_CSG_URL)), await page.evaluate(() => NSO_CSG_URL));

  console.log('\n=== 2. a box, its top face clicked ===');
  const id = await page.evaluate(() => {
    const L = 40, W = 20, H = 10;
    const v = [[0, 0, 0], [L, 0, 0], [L, W, 0], [0, W, 0], [0, 0, H], [L, 0, H], [L, W, H], [0, W, H]];
    const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
    const a = [];
    f.forEach(t => t.forEach(i => a.push(...v[i])));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3));
    addModelFromZUpGeometry('router box', g);
    const m = state.models[state.models.length - 1];
    selectPlaced(state.placed.findIndex(p => p.sourceId === m.id));
    return m.id;
  });
  await open(true);
  await settle();
  const p0 = await piece();
  check('the box is on the Router, nothing cut', await page.evaluate(() => !!NSO_routerUI.session() && NSO_routerUI.ops().length === 0) && Math.abs(p0.vol - 8000) < 1e-3);
  check('five bits, each drawn as a silhouette', await page.evaluate(() => document.querySelectorAll('#router-bits .router-bit svg path.rb-cut').length === 5));
  check('no table of numbers on the card', await page.evaluate(() => !document.querySelector('#router-body table')));

  // aim the camera down at the box, then click the middle of its top face
  await page.evaluate(() => {
    const e = state.placed.find(p => p.sourceId === getActiveModel().id);
    e.mesh.updateMatrixWorld();
    const c = new THREE.Vector3(); new THREE.Box3().setFromObject(e.mesh).getCenter(c);
    state.camera.position.set(c.x + 25, c.y + 60, c.z + 45);
    if (state.controls) { state.controls.target.copy(c); state.controls.update(); }
    state.camera.lookAt(c);
    state.camera.updateMatrixWorld();
  });
  await settle(200);
  const topPt = await page.evaluate(() => {
    const e = state.placed.find(p => p.sourceId === getActiveModel().id);
    const bb = new THREE.Box3().setFromObject(e.mesh), c = new THREE.Vector3(); bb.getCenter(c);
    const w = new THREE.Vector3(c.x - 6, bb.max.y, c.z + 2).project(state.camera);
    const r = state.renderer.domElement.getBoundingClientRect();
    return { x: r.left + (w.x * 0.5 + 0.5) * r.width, y: r.top + (-w.y * 0.5 + 0.5) * r.height };
  });
  const u0 = await undoN();
  await page.mouse.click(topPt.x, topPt.y);
  await settle();
  const face = await page.evaluate(() => { const d = NSO_routerUI.draft(); return d && d.face ? { n: d.face.face.n, sides: NSO_routerUI.sides().length } : null; });
  check('a click on the top face picks it (normal +Z, four edges drawn)', !!face && face.n[2] > 0.999 && face.sides === 4, JSON.stringify(face) + ' ' + await readout());
  check('...and the box did not move or change (no Undo step)', (await undoN()) === u0);

  // click the edge nearest the camera: the one on the box's front
  const sides = await page.evaluate(() => NSO_routerUI.sides());
  sides.sort((a, b) => (b.a.y + b.b.y) - (a.a.y + a.b.y));
  const s0 = sides[0];
  await page.mouse.click((s0.a.x + s0.b.x) / 2, (s0.a.y + s0.b.y) / 2);
  await settle();
  check('a click on an edge picks it', await page.evaluate(k => !!NSO_routerUI.draft().picked[k], s0.key), s0.key);

  console.log('\n=== 3. roundover: preview, apply, undo ===');
  await page.evaluate(() => NSO_routerUI.setBit('roundover-r4'));
  await page.evaluate(() => NSO_routerUI.setDepth(4));
  await page.evaluate(() => NSO_routerUI.preview());
  check('the roundover previews on the piece', await page.evaluate(() => NSO_routerUI.previewing()), await readout());
  check('...with the cutter ghost shown', await page.evaluate(() => { const e = state.placed.find(p => p.sourceId === getActiveModel().id); return !!e.mesh.getObjectByName('routerCutter'); }));
  check('...and the piece itself untouched, no Undo step', (await undoN()) === u0 && Math.abs((await piece()).vol - 8000) < 1e-3);
  if (SHOT) { fs.mkdirSync(OUT, { recursive: true }); await page.screenshot({ path: path.join(OUT, 'preview.png') }); }
  const r1 = await page.evaluate(() => NSO_routerUI.apply());
  const p1 = await piece(), L1 = await sideLen(), want = (1 - Math.PI / 4) * 16 * L1;
  check('Apply cuts it: one Undo step (routerReplace)', r1.ok && (await undoN()) === u0 + 1 && await page.evaluate(() => state.undoStack[state.undoStack.length - 1].type === 'routerReplace'), JSON.stringify(r1));
  check('the roundover removed the quarter-round (1 - pi/4) R^2 L', Math.abs((8000 - p1.vol) - want) / want < 0.02, (8000 - p1.vol).toFixed(2) + ' vs ' + want.toFixed(2) + ' (L ' + L1 + ')');
  check('the result is watertight', p1.open === 0 && p1.nm === 0, JSON.stringify(p1));
  check('the result slices in NSO\'s slicer with no open section', p1.sliceOpen === 0 && p1.layers > 10, JSON.stringify(p1));
  const stored = await page.evaluate(() => { const m = getActiveModel(), o = m.routerOps && m.routerOps[0]; return o ? { bit: o.bit, depth: o.depth, target: o.target && o.target.kind, path: o.path && o.path.kind, order: o.order, memo: NSO_routerMemoOf(m.rawTris) !== null } : null; });
  check('the cut is stored on the piece as an operation (bit, path, depth, target, order)', !!stored && stored.bit === 'roundover-r4' && stored.depth === 4 && stored.target === 'face' && stored.path === 'edge' && stored.order === 0 && stored.memo, JSON.stringify(stored));
  check('the list shows the cut', await page.evaluate(() => document.querySelectorAll('#router-list .router-op').length === 1 && /Roundover/.test(document.getElementById('router-list').textContent)));
  if (SHOT) await page.screenshot({ path: path.join(OUT, 'applied.png') });

  console.log('\n=== 4. edit the stored cut: depth, then bit ===');
  await page.evaluate(() => NSO_routerUI.edit(0));
  await page.evaluate(() => NSO_routerUI.setDepth(2));
  await page.evaluate(() => NSO_routerUI.preview());
  check('editing previews, and the Apply button says Update', await page.evaluate(() => NSO_routerUI.previewing() && document.getElementById('btn-router-apply').textContent === 'Update'));
  const r2 = await page.evaluate(() => NSO_routerUI.apply());
  const p2 = await piece();
  check('depth 4 -> 2 recomputes from the stored op: less is taken off, still watertight', r2.ok && (8000 - p2.vol) < (8000 - p1.vol) - 1 && p2.open === 0 && p2.nm === 0,
    (8000 - p2.vol).toFixed(2) + ' mm3 removed');
  check('...the stored op says depth 2, and it is still one op', await page.evaluate(() => { const o = getActiveModel().routerOps; return o.length === 1 && o[0].depth === 2; }));
  await page.evaluate(() => NSO_routerUI.edit(0));
  await page.evaluate(() => NSO_routerUI.setBit('chamfer-45'));
  await page.evaluate(() => NSO_routerUI.setDepth(3));
  const r3 = await page.evaluate(async () => { await NSO_routerUI.preview(); return NSO_routerUI.apply(); });
  const p3 = await piece();
  check('bit roundover -> chamfer 3 mm on the stored op: the 3 x 3 / 2 bevel', r3.ok && Math.abs((8000 - p3.vol) - 4.5 * L1) < 0.05 && p3.open === 0, (8000 - p3.vol).toFixed(3) + ' vs ' + (4.5 * L1));
  check('...slices clean', p3.sliceOpen === 0);
  if (SHOT) await page.screenshot({ path: path.join(OUT, 'chamfer.png') });

  console.log('\n=== 5. Undo rewinds the piece and its stored cuts ===');
  await page.evaluate(() => undoLast());
  await settle();
  check('Undo: the roundover at depth 2 is back', Math.abs((await piece()).vol - p2.vol) < 1e-3);
  await page.evaluate(() => NSO_routerUI.sync());
  check('...and the Router\'s stored cut is the depth-2 roundover again', await page.evaluate(() => { const o = NSO_routerUI.ops(); return o.length === 1 && o[0].bit === 'roundover-r4' && o[0].depth === 2; }));
  await page.evaluate(() => { undoLast(); undoLast(); });
  await settle();
  await page.evaluate(() => NSO_routerUI.sync());
  check('Undo twice more: the plain box, no cuts', Math.abs((await piece()).vol - 8000) < 1e-3 && await page.evaluate(() => NSO_routerUI.ops().length === 0));

  console.log('\n=== 6. two cuts, then the list\'s own buttons ===');
  const topTri = await page.evaluate(() => { const s = getActiveModel().rawTris; for (let t = 0; t < s.length / 9; t++) if (s[t * 9 + 2] > 9.99 && s[t * 9 + 5] > 9.99 && s[t * 9 + 8] > 9.99) return t; return -1; });
  await page.evaluate(t => NSO_routerUI.pickFace(t), topTri);
  await page.evaluate(() => NSO_routerUI.setBit('chamfer-45'));
  await page.evaluate(() => NSO_routerUI.setDepth(2));
  await page.evaluate(() => NSO_routerUI.pickSides(['0:0']));
  await page.evaluate(async () => { await NSO_routerUI.preview(); return NSO_routerUI.apply(); });
  const t2 = await page.evaluate(() => { const s = getActiveModel().rawTris; let best = -1, a = 0; for (let t = 0; t < s.length / 9; t++) if (s[t * 9 + 2] > 9.99 && s[t * 9 + 5] > 9.99 && s[t * 9 + 8] > 9.99) { best = t; break; } return best; });
  await page.evaluate(t => NSO_routerUI.pickFace(t), t2);
  await page.evaluate(() => NSO_routerUI.setBit('roundover-r4'));
  await page.evaluate(() => NSO_routerUI.setDepth(4));
  await page.evaluate(() => { const d = NSO_routerUI.draft(); const keys = []; d.face.face.loops.forEach((L, li) => L.pts.forEach((_, si) => keys.push(li + ':' + si))); NSO_routerUI.pickSides(keys.slice(0, 1)); });
  const r4 = await page.evaluate(async () => { await NSO_routerUI.preview(); return NSO_routerUI.apply(); });
  const p4 = await piece();
  check('a chamfer then a roundover on the same top: two ops, watertight', r4.ok && await page.evaluate(() => getActiveModel().routerOps.length === 2) && p4.open === 0 && p4.nm === 0, JSON.stringify(p4));
  const u4 = await undoN();
  await page.click('#router-list .router-op[data-index="0"] [data-act="toggle"]');
  await page.waitForFunction(n => state.undoStack.length === n + 1, u4, { timeout: 20000 });
  check('parking the first cut is one Undo step and rebuilds without it', await page.evaluate(() => getActiveModel().routerOps[0].on === false) && (await piece()).vol > p4.vol + 1);
  await page.click('#router-list .router-op[data-index="0"] [data-act="del"]');
  await page.waitForFunction(n => state.undoStack.length === n + 2, u4, { timeout: 20000 });
  check('removing it leaves the one roundover', await page.evaluate(() => { const o = getActiveModel().routerOps; return o.length === 1 && o[0].bit === 'roundover-r4'; }));

  check('no page errors', !logs.some(l => /pageerror/.test(l)), logs.filter(l => /pageerror/.test(l)).join(' | '));
  if (SHOT) { await open(true); await page.screenshot({ path: path.join(OUT, 'card.png') }); }

  console.log(fails ? '\nFAILED: ' + fails + ' gate(s)' : '\nPASSED: every gate held');
  return fails;
}).then(f => process.exit(f ? 1 : 0)).catch(e => { console.error(e); process.exit(2); });
