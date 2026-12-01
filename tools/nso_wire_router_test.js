/* End-to-end evidence for the Router, driven through the real app BY HAND: every action below is a real
   pointer or keyboard event on the page or the canvas - the card's buttons, its slider dragged with the
   mouse, clicks on the piece. The page is only READ (state, screen positions of things to click).

   node tools/nso_wire_router_test.js            exit 0 = every gate held
   node tools/nso_wire_router_test.js --shot     also writes tools/router-out/*.png

   The flow it walks is the one a person uses: open Router, pick a bit, click a face, click an edge, drag
   Depth, Apply - and then keep going: the cut stays selected and the controls change it (depth on release,
   bit at once, edges re-picked on the piece), Escape lets go of it, a click on the cut's surface (the flat
   chamfer, the curved roundover) selects it again, New cut / a click on an uncut face starts another,
   Undo rewinds. Headless proofs of the geometry are tools/nso_router_test.js. */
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
  const readout = () => page.evaluate(() => document.getElementById('router-readout').textContent);
  const undoN = () => page.evaluate(() => state.undoStack.length);
  const sel = () => page.evaluate(() => NSO_routerUI.selected());
  const ops = () => page.evaluate(() => NSO_routerUI.ops());
  const settle = ms => page.waitForTimeout(ms || 350);
  const idle = () => page.waitForFunction(() => !NSO_routerUI.busy(), null, { timeout: 30000 });
  const undoTo = async n => { await page.waitForFunction(k => state.undoStack.length === k && !NSO_routerUI.busy(), n, { timeout: 30000 }); await settle(150); };
  const shot = async name => { if (SHOT) { fs.mkdirSync(OUT, { recursive: true }); await page.screenshot({ path: path.join(OUT, name + '.png') }); } };
  const piece = () => page.evaluate(() => {
    const s = getActiveModel().rawTris;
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
    return { vol: v, open: st.open, nm: st.nm, sliceOpen: openCh, layers: planes.length };
  });
  /* drag the Depth slider with the mouse from its thumb to `v` (mm); returns the value it landed on */
  const dragDepth = async v => {
    const g = await page.evaluate(() => {
      const el = document.getElementById('rng-router-depth'), r = el.getBoundingClientRect();
      return { x: r.left, y: r.top + r.height / 2, w: r.width, min: +el.min, max: +el.max, val: +el.value };
    });
    const T = 16, at = x => g.x + T / 2 + (Math.min(g.max, Math.max(g.min, x)) - g.min) / (g.max - g.min) * (g.w - T);
    await page.mouse.move(at(g.val), g.y);
    await page.mouse.down();
    for (let k = 1; k <= 6; k++) await page.mouse.move(at(g.val + (v - g.val) * k / 6), g.y);
    await settle(250);
    await page.mouse.up();
    return page.evaluate(() => +document.getElementById('rng-router-depth').value);
  };
  /* a raw-frame point on the selected-or-last op's edge: `inward` mm into the face from the edge's middle, `down` mm below it */
  const cutPoint = (i, inward, down) => page.evaluate(([i, a, d]) => {
    const op = NSO_routerUI.ops()[i], T = op.target, c = op.path.chains[0];
    const P = c.pts[0], Q = c.pts[1], mid = [(P[0] + Q[0]) / 2, (P[1] + Q[1]) / 2];
    const L = Math.hypot(Q[0] - P[0], Q[1] - P[1]), left = [-(Q[1] - P[1]) / L, (Q[0] - P[0]) / L];   // material is on the left
    const q = [mid[0] + left[0] * a, mid[1] + left[1] * a];
    return [0, 1, 2].map(k => T.origin[k] + T.u[k] * q[0] + T.v[k] * q[1] - T.n[k] * d);
  }, [i, inward, down]);
  const clickRaw = async p => {
    const s = await page.evaluate(q => NSO_routerUI.screenOf(q), p);
    if (s && s.onPiece) await page.mouse.click(s.x, s.y);
    return s;
  };

  console.log('\n=== 1. open the Router on a box ===');
  await page.evaluate(() => {      // set-up only: a 40 x 20 x 10 box on the plate, selected, camera looking down at it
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
    const e = state.placed.find(p => p.sourceId === m.id);
    e.mesh.updateMatrixWorld();
    const c = new THREE.Vector3(); new THREE.Box3().setFromObject(e.mesh).getCenter(c);
    state.camera.position.set(c.x + 25, c.y + 55, c.z + 50);
    if (state.controls) { state.controls.target.copy(c); state.controls.update(); }
    state.camera.lookAt(c); state.camera.updateMatrixWorld();
  });
  await page.click('#menu-router > summary');
  await settle(500);
  check('a click on Router opens the card with the box on it', await page.evaluate(() => document.getElementById('menu-router').open && !!NSO_routerUI.session()));
  check('five bits, drawn as silhouettes; no table of numbers', await page.evaluate(() => document.querySelectorAll('#router-bits .router-bit svg path.rb-cut').length === 5 && !document.querySelector('#router-body table')));
  check('the boolean kernel comes from the repo\'s own copy (works offline, in the desktop app)', await page.evaluate(() => /\/vendor\/manifold\/manifold\.js$/.test(NSO_CSG_URL)));
  const u0 = await undoN();

  console.log('\n=== 2. a new cut: bit, face, edge, depth, Apply ===');
  await page.click('#router-bits .router-bit[data-bit="roundover-r4"]');
  const top = await page.evaluate(() => NSO_routerUI.screenOf([16, 12, 10]));
  check('the middle of the top face is in view', top && top.onPiece);
  await page.mouse.click(top.x, top.y);
  await settle();
  check('a click on the top face picks it: four edges drawn', await page.evaluate(() => { const d = NSO_routerUI.draft(); return d.mode === 'new' && !!d.face && d.face.face.n[2] > 0.999 && NSO_routerUI.sides().length === 4; }));
  check('...the box did not move, no Undo step', (await undoN()) === u0);
  let sides = await page.evaluate(() => NSO_routerUI.sides());
  sides.sort((a, b) => (b.a.y + b.b.y) - (a.a.y + a.b.y));            // the edge nearest the camera
  const near = sides[0];
  await page.mouse.click((near.a.x + near.b.x) / 2, (near.a.y + near.b.y) / 2);
  await settle();
  check('a click on an edge picks it (orange)', await page.evaluate(k => !!NSO_routerUI.draft().picked[k], near.key));
  const d1 = await dragDepth(4);
  await settle(600);
  check('dragging Depth previews the cut on the piece, with the cutter ghost', d1 === 4 && await page.evaluate(() => NSO_routerUI.previewing() && !!state.placed.find(p => p.sourceId === getActiveModel().id).mesh.getObjectByName('routerCutter')), 'depth ' + d1);
  check('...and nothing is cut yet: no Undo step, the box whole', (await undoN()) === u0 && Math.abs((await piece()).vol - 8000) < 1e-3);
  await shot('1-preview');
  await page.click('#btn-router-apply');
  await undoTo(u0 + 1);
  const p1 = await piece();
  const len = await page.evaluate(() => { const c = NSO_routerUI.ops()[0].path.chains[0]; return Math.hypot(c.pts[1][0] - c.pts[0][0], c.pts[1][1] - c.pts[0][1]); });
  const wantR = (1 - Math.PI / 4) * 16 * len;
  check('Apply cuts the roundover: one Undo step, the quarter-round off, watertight, slices clean',
    Math.abs((8000 - p1.vol) - wantR) / wantR < 0.02 && p1.open === 0 && p1.nm === 0 && p1.sliceOpen === 0, JSON.stringify(p1));

  console.log('\n=== 3. after Apply the cut stays selected and the controls drive it ===');
  check('the cut just made is selected', (await sel()) === 0);
  check('...marked on the piece (its cut surface and path orange) and in the list', await page.evaluate(() => NSO_routerUI.markedPath() && NSO_routerUI.markedSurface() > 0 && document.querySelector('#router-list .router-op[data-index="0"]').getAttribute('aria-selected') === 'true'));
  check('...and the card says what the controls drive; New cut replaces Apply', await page.evaluate(() => !document.getElementById('router-sel').hidden && /Editing cut 1/.test(document.getElementById('router-sel').textContent) &&
    document.getElementById('btn-router-apply').hidden && !document.getElementById('btn-router-new').hidden));
  await shot('2-selected');
  const d2 = await dragDepth(2);
  await undoTo(u0 + 2);
  const p2 = await piece();
  check('dragging Depth on the selected cut updates it on release: one Undo step, less taken off', Math.abs((await ops())[0].depth - d2) < 1e-9 && d2 < 3 && (8000 - p2.vol) < (8000 - p1.vol) - 1 && p2.open === 0, 'depth ' + d2);
  check('...still one cut, still selected', (await ops()).length === 1 && (await sel()) === 0);
  await page.click('#router-bits .router-bit[data-bit="chamfer-45"]');
  await undoTo(u0 + 3);
  const p3 = await piece(), o3 = (await ops())[0];
  check('a click on Chamfer swaps the selected cut\'s bit: one Undo step, the d x d / 2 bevel', o3.bit === 'chamfer-45' && Math.abs((8000 - p3.vol) - o3.depth * o3.depth / 2 * len) < 0.05 && p3.sliceOpen === 0,
    (8000 - p3.vol).toFixed(3) + ' at depth ' + o3.depth);
  await shot('3-chamfer');

  console.log('\n=== 4. re-pick the selected cut\'s edges on the piece ===');
  await page.waitForFunction(() => NSO_routerUI.sides().length === 4, null, { timeout: 15000 });
  sides = await page.evaluate(() => NSO_routerUI.sides());
  const other = sides.filter(s => !s.on).sort((a, b) => (b.a.y + b.b.y) - (a.a.y + a.b.y))[0];
  check('the selected cut\'s face is drawn with its own edge picked', sides.filter(s => s.on).length === 1 && !!other);
  await page.mouse.click((other.a.x + other.b.x) / 2, (other.a.y + other.b.y) / 2);
  await undoTo(u0 + 4);
  const p4 = await piece();
  check('a click on another edge adds it to the cut: one Undo step, two edges, watertight', NSO_sides(await ops()) === 2 && (8000 - p4.vol) > (8000 - p3.vol) + 1 && p4.open === 0 && p4.nm === 0, JSON.stringify(p4));
  await page.waitForFunction(() => NSO_routerUI.sides().filter(s => s.on).length === 2, null, { timeout: 15000 });
  sides = await page.evaluate(() => NSO_routerUI.sides());
  const back = sides.find(s => s.key === other.key);
  await page.mouse.click((back.a.x + back.b.x) / 2, (back.a.y + back.b.y) / 2);
  await undoTo(u0 + 5);
  check('a click on it again drops it: back to one edge, the same bevel', NSO_sides(await ops()) === 1 && Math.abs((await piece()).vol - p3.vol) < 1e-3);

  console.log('\n=== 5. Escape lets go; a click on the cut selects it again ===');
  await page.keyboard.press('Escape');
  await settle();
  check('Escape deselects: nothing marked, no row lit, Apply back', (await sel()) === -1 && await page.evaluate(() => !NSO_routerUI.markedPath() && !document.querySelector('#router-list .router-op.sel') && !document.getElementById('btn-router-apply').hidden));
  const dC = (await ops())[0].depth;
  const onBevel = await cutPoint(0, dC / 2, dC / 2);
  const sb = await clickRaw(onBevel);
  await settle();
  check('a click on the chamfer\'s flat bevel selects that cut (not a new cut on it)', sb && sb.onPiece && (await sel()) === 0, JSON.stringify(sb));
  const d5 = await dragDepth(1.5);
  await undoTo(u0 + 6);
  check('...and Depth drives it again: one Undo step', Math.abs((await ops())[0].depth - d5) < 1e-9 && d5 < 2, 'depth ' + d5);
  await page.click('#router-bits .router-bit[data-bit="roundover-r4"]');
  await undoTo(u0 + 7);
  await dragDepth(4);
  await undoTo(u0 + 8);
  check('swap to the roundover and drag Depth to its full 4 mm: two more Undo steps', (await ops())[0].bit === 'roundover-r4' && (await ops())[0].depth === 4);
  await page.keyboard.press('Escape');
  await settle();
  // the curved surface: the R4 arc's 45-degree point, 4(1 - 1/sqrt2) in from the edge and as far down
  const k = 4 * (1 - Math.SQRT1_2);
  const sr = await clickRaw(await cutPoint(0, k, k));
  await settle();
  check('a click on the CURVED roundover surface selects that cut, and the curved surface is tinted', sr && sr.onPiece && (await sel()) === 0 && await page.evaluate(() => NSO_routerUI.markedSurface() >= 10), JSON.stringify(sr));
  await shot('4-curved-selected');

  console.log('\n=== 6. starting a new cut is explicit ===');
  await page.click('#btn-router-new');
  await settle();
  check('New cut lets go of the selected cut and asks for a face', (await sel()) === -1 && /click an uncut flat face/i.test(await readout()), await readout());
  const top2 = await page.evaluate(() => NSO_routerUI.screenOf([16, 12, 10]));
  await page.mouse.click(top2.x, top2.y);
  await settle();
  check('a click on the uncut part of the top face starts a new cut there', await page.evaluate(() => { const d = NSO_routerUI.draft(); return d.mode === 'new' && !!d.face; }) && (await sel()) === -1);
  await page.click('#btn-router-all');
  await page.click('#router-bits .router-bit[data-bit="chamfer-45"]');
  await page.waitForFunction(() => NSO_routerUI.previewing(), null, { timeout: 15000 });
  const u8 = await undoN();
  await page.click('#btn-router-apply');
  await undoTo(u8 + 1);
  const p6 = await piece();
  check('All edges + Apply: a second cut, selected, both watertight together', (await ops()).length === 2 && (await sel()) === 1 && p6.open === 0 && p6.nm === 0 && p6.sliceOpen === 0, JSON.stringify(p6));
  await page.click('#router-list .router-op[data-index="0"] .lathe-name');
  await settle();
  check('a click on a row selects that cut', (await sel()) === 0);

  console.log('\n=== 7. Undo (the button) rewinds the piece and the cuts ===');
  await page.click('#btn-undo');
  await settle(600);
  check('Undo: the second cut is gone, the first still selected', (await ops()).length === 1 && (await sel()) === 0);
  await page.click('#btn-undo');
  await settle(600);
  check('Undo again: the first cut is back at its earlier depth', (await ops())[0].bit === 'roundover-r4' && (await ops())[0].depth === 1.5, JSON.stringify((await ops()).map(o => o.bit + '@' + o.depth)));

  check('no page errors', !logs.some(l => /pageerror/.test(l)), logs.filter(l => /pageerror/.test(l)).join(' | '));
  console.log(fails ? '\nFAILED: ' + fails + ' gate(s)' : '\nPASSED: every gate held');
  return fails;
}).then(f => process.exit(f ? 1 : 0)).catch(e => { console.error(e); process.exit(2); });

function NSO_sides(ops) {
  let n = 0;
  ops[0].path.chains.forEach(c => { n += c.closed ? c.pts.length : c.pts.length - 1; });
  return n;
}
