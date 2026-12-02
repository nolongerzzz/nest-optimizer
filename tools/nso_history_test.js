/* Headless proofs for the one history per piece (nso_history.js): Lathe and Router steps replayed in
   order, a rigid turn carried through the history (B1), and a Router cut flagged when a Lathe change
   moves the volume it removes (B3).

     node tools/nso_history_test.js        exit 0 = every gate held

   Booleans: the shipped nso_csg.js on the vendored kernel (tools/nso_csg_node.js). The Lathe: the
   shipped app-wheel.js + nso_lathe.js in a vm context, as tools/nso_lathe_test.js loads them. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { csgContext } = require('./nso_csg_node');
const ROOT = path.resolve(__dirname, '..');

let fails = 0;
const check = (name, cond, detail) => {
  console.log('  ' + (cond ? 'ok   ' : 'FAIL ') + name + (detail ? ' - ' + detail : ''));
  if (!cond) fails++;
};

const csg = csgContext();
global.NSO_CSG = csg.NSO_CSG;
global.NSO_subtractSoups = csg.NSO_subtractSoups;
global.NSO_ROUTER_BITS = require(path.join(ROOT, 'nso_router_bits.js')).NSO_ROUTER_BITS;
const lctx = {
  console, Math, Float32Array, Float64Array, Int32Array, Uint8Array, Uint32Array, Array, Object, JSON, Map, Set,
  NSO_Thickness: require(path.join(ROOT, 'nso_thickness.js')), NSO_Printer: require(path.join(ROOT, 'nso_printer.js'))
};
vm.createContext(lctx);
for (const f of ['nso_stock.js', 'app-sculpt.js', 'app-extend.js', 'app-wheel.js', 'nso_lathe.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), lctx, { filename: f });
}
['NSO_latheBuild', 'NSO_latheIsEmpty', 'NSO_wheelRevolve', 'NSO_wheelRelathe', 'NSO_latheNewRecipe', 'NSO_latheNewPull'].forEach(k => { global[k] = lctx[k]; });
const R = require(path.join(ROOT, 'nso_router.js'));
Object.keys(R).forEach(k => { global[k] = R[k]; });
const H = require(path.join(ROOT, 'nso_history.js'));

function box(lo, hi) {
  const v = [[lo[0], lo[1], lo[2]], [hi[0], lo[1], lo[2]], [hi[0], hi[1], lo[2]], [lo[0], hi[1], lo[2]],
             [lo[0], lo[1], hi[2]], [hi[0], lo[1], hi[2]], [hi[0], hi[1], hi[2]], [lo[0], hi[1], hi[2]]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  const o = [];
  for (const t of f) for (const i of t) o.push(...v[i]);
  return new Float32Array(o);
}
function cylinder(cx, cy, r, h, n) {
  const o = [], p = (a, z) => [cx + r * Math.cos(a), cy + r * Math.sin(a), z];
  for (let i = 0; i < n; i++) {
    const a0 = 2 * Math.PI * i / n, a1 = 2 * Math.PI * (i + 1) / n;
    o.push(...p(a0, 0), ...p(a1, 0), ...p(a1, h), ...p(a0, 0), ...p(a1, h), ...p(a0, h));
    o.push(cx, cy, 0, ...p(a1, 0), ...p(a0, 0));
    o.push(cx, cy, h, ...p(a0, h), ...p(a1, h));
  }
  return new Float32Array(o);
}
function volume(s) {
  let v = 0;
  for (let i = 0; i < s.length; i += 9) {
    v += (s[i] * (s[i + 4] * s[i + 8] - s[i + 5] * s[i + 7]) - s[i + 1] * (s[i + 3] * s[i + 8] - s[i + 5] * s[i + 6]) +
          s[i + 2] * (s[i + 3] * s[i + 7] - s[i + 4] * s[i + 6])) / 6;
  }
  return v;
}
function bbox(s) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < s.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], s[i + k]); hi[k] = Math.max(hi[k], s[i + k]); }
  return { lo, hi };
}
const near = (a, b, e) => a.every((x, i) => Math.abs(x - b[i]) < e);
function faceOp(soup, pickNormalZ, bit, depth, sidesFn) {
  let tri = -1;
  for (let t = 0; t < soup.length / 9; t++) { const o = t * 9; if (Math.abs(soup[o + 2] - pickNormalZ) < 1e-4 && Math.abs(soup[o + 5] - pickNormalZ) < 1e-4 && Math.abs(soup[o + 8] - pickNormalZ) < 1e-4) { tri = t; break; } }
  const f = R.NSO_routerFace(soup, tri);
  const keys = sidesFn(f);
  return R.NSO_routerNewOp({ bit, depth, target: { kind: 'face', origin: f.frame.origin, n: f.frame.n, u: f.frame.u, v: f.frame.v }, path: R.NSO_routerEdgePath(f, keys) });
}

(async () => {
  console.log('\n=== B1. a rigid turn carries the history; every step stays editable ===');
  const B = box([0, 0, 0], [40, 20, 10]);
  const op = faceOp(B, 10, 'roundover-r4', 4, f => {
    const L = f.loops[0], F = f.frame;
    const y = p => F.origin[1] + F.u[1] * p[0] + F.v[1] * p[1];
    const i = L.pts.findIndex((p, k) => Math.abs(y(p)) < 1e-6 && Math.abs(y(L.pts[(k + 1) % L.pts.length])) < 1e-6);
    return ['0:' + i];
  });
  const h0 = H.NSO_historyWith(H.NSO_historyNew(B), null, [op]);
  const r0 = await H.NSO_historyReplay(h0);
  check('a box with one roundover replays, and the op records what it removed', r0.per[0].state === 'ok' && Math.abs(r0.history.steps[0].op.removed - (8000 - volume(r0.soup))) < 1e-3);
  // turn 90 degrees about raw X, and move: raw' = A raw
  const A = { R: [[1, 0, 0], [0, 0, -1], [0, 1, 0]], t: [5, -3, 2] };
  const turned = H.NSO_frameSoup(A, r0.soup);
  const h1 = H.NSO_historyCarry(r0.history, A, turned);
  check('after the turn the history holds the turned mesh, and its base is turned too', h1.soup === turned && near(bbox(h1.base).lo, bbox(H.NSO_frameSoup(A, B)).lo, 1e-4));
  check('the op\'s face frame turned with it (its normal, +Z, is now -Y)', near(h1.steps[0].op.target.n, [0, -1, 0], 1e-9));
  const r1 = await H.NSO_historyReplay(h1);
  check('replaying the turned history gives the turned piece (same volume, same box)', Math.abs(volume(r1.soup) - volume(turned)) < 1e-2 &&
    near(bbox(r1.soup).lo, bbox(turned).lo, 1e-3) && near(bbox(r1.soup).hi, bbox(turned).hi, 1e-3));
  check('...and the cut is not flagged as moved', !r1.history.steps[0].op.drift);
  const ops2 = H.NSO_historyRouterOps(r1.history).map(o => Object.assign({}, o, { depth: 2 }));
  const r2 = await H.NSO_historyReplay(H.NSO_historyWith(r1.history, null, ops2));
  const ref2 = await H.NSO_historyReplay(H.NSO_historyWith(H.NSO_historyNew(B), null, [Object.assign({}, op, { depth: 2 })]));
  check('editing the cut\'s depth after the turn: the same as cutting depth 2 and turning', Math.abs(volume(r2.soup) - volume(ref2.soup)) < 1e-2 &&
    near(bbox(r2.soup).lo, bbox(H.NSO_frameSoup(A, ref2.soup)).lo, 1e-3), (8000 - volume(r2.soup)).toFixed(3) + ' vs ' + (8000 - volume(ref2.soup)).toFixed(3));
  check('...and a cut edited on purpose is not flagged', !r2.history.steps[0].op.drift);
  const st = csg.NSO_edgeStats(r2.soup);
  check('...watertight', st.open === 0 && st.nm === 0, JSON.stringify(st));

  console.log('\n=== B. a Lathe step and Router cuts in one history ===');
  const cyl = cylinder(40, 10, 15, 30, 64);
  const rl = NSO_wheelRelathe(cyl);
  check('a cylinder off the axis reads on the Lathe (axis at 40, 10)', rl.ok && Math.abs(rl.report.axis.x - 40) < 1e-6 && Math.abs(rl.report.axis.y - 10) < 1e-6, rl.reason || '');
  const frame = { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [rl.report.axis.x, rl.report.axis.y, 0] };
  const rec = NSO_latheNewRecipe(); rec.pulls.push(NSO_latheNewPull({ z: 0.4, dr: -2, wide: 0.15 }));
  const ls = { kind: 'lathe', piece: rl.piece, recipe: rec, frame };
  const turnedSoup = H.NSO_historyStartSoup({ base: cyl, steps: [ls] });
  const tb = bbox(turnedSoup);
  check('the turned piece sits where the piece was (frame = the axis it was read at)', Math.abs((tb.lo[0] + tb.hi[0]) / 2 - 40) < 0.05 && Math.abs((tb.lo[1] + tb.hi[1]) / 2 - 10) < 0.05 && Math.abs(tb.lo[2]) < 1e-3);
  const opT = faceOp(turnedSoup, 30, 'chamfer-45', 1.5, f => f.loops[0].pts.map((_, i) => '0:' + i));
  const hL = H.NSO_historyWith(H.NSO_historyNew(cyl), ls, [opT]);
  check('the Lathe step is first in the order, the Router cut after it', hL.steps[0].kind === 'lathe' && hL.steps[1].kind === 'router');
  const rL = await H.NSO_historyReplay(hL);
  const stL = csg.NSO_edgeStats(rL.soup);
  check('replay: turned, then the rim chamfered all round - watertight', rL.per[0].state === 'ok' && stL.open === 0 && stL.nm === 0, JSON.stringify(rL.per[0]) + ' ' + JSON.stringify(stL));
  // a second pull, near the top, that brings the rim in 3 mm: the cut's path no longer meets the same material
  const rec2 = JSON.parse(JSON.stringify(rec)); rec2.pulls.push(NSO_latheNewPull({ z: 0.97, dr: -3, wide: 0.2 }));
  const hL2 = H.NSO_historyWith(rL.history, { kind: 'lathe', piece: rl.piece, recipe: rec2, frame }, H.NSO_historyRouterOps(rL.history));
  const rL2 = await H.NSO_historyReplay(hL2);
  const op2 = rL2.history.steps[1].op;
  check('a Lathe change that moves the rim flags the chamfer: drift { was, now }', !!op2.drift && Math.abs(op2.drift.was - rL.history.steps[1].op.removed) < 1e-6 && op2.drift.now !== op2.drift.was,
    JSON.stringify(op2.drift || null));
  check('...and the flag rides on the per-op state the card reads', !!rL2.per[0].drift);
  const rL3 = await H.NSO_historyReplay(rL2.history);
  check('the flag stays on the next replay (it is cleared by editing the cut)', !!rL3.history.steps[1].op.drift);
  const ops4 = H.NSO_historyRouterOps(rL3.history).map(o => Object.assign({}, o, { depth: 1 }));
  const rL4 = await H.NSO_historyReplay(H.NSO_historyWith(rL3.history, H.NSO_historyLathe(rL3.history), ops4));
  check('...editing the cut clears it', !rL4.history.steps[1].op.drift);

  console.log('\n=== B1. the turn carries the Lathe step\'s frame ===');
  const A2 = { R: [[0, -1, 0], [1, 0, 0], [0, 0, 1]], t: [0, 0, 0] };          // 90 degrees about Z
  const turnedL = H.NSO_frameSoup(A2, rL.soup);
  const hT = H.NSO_historyCarry(rL.history, A2, turnedL);
  const rT = await H.NSO_historyReplay(hT);
  check('a turned Lathe + Router history replays to the turned piece', Math.abs(volume(rT.soup) - volume(turnedL)) < 0.05 &&
    near(bbox(rT.soup).lo, bbox(turnedL).lo, 1e-3), volume(rT.soup).toFixed(3) + ' vs ' + volume(turnedL).toFixed(3));
  check('...the Lathe step\'s frame is the turn after the axis', near(H.NSO_frameApplyP(hT.steps[0].frame, [0, 0, 0]), [-10, 40, 0], 1e-9));

  console.log(fails ? '\nFAILED: ' + fails + ' gate(s)' : '\nPASSED: every gate held');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
