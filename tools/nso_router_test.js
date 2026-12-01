/* Headless proofs for the Router (nso_router.js), Step 1: the bit library, face picking, and a
   chamfer and a roundover along a box's top edge - watertight, the right volume, slicing with
   no open section, and recomputed from the stored operation when its depth or bit changes.

     node tools/nso_router_test.js        exit 0 = every gate held

   The booleans are the SHIPPED ones (nso_csg.js run whole on the vendored kernel, via
   tools/nso_csg_node.js); nso_router.js is required as it ships. */
'use strict';
const path = require('path');
const { csgContext } = require('./nso_csg_node');
const REPO = path.resolve(__dirname, '..');

let fails = 0;
const check = (name, cond, detail) => {
  console.log('  ' + (cond ? 'ok   ' : 'FAIL ') + name + (detail ? ' - ' + detail : ''));
  if (!cond) fails++;
};

const ctx = csgContext();
global.NSO_CSG = ctx.NSO_CSG;
global.NSO_subtractSoups = ctx.NSO_subtractSoups;
global.NSO_ROUTER_BITS = require(path.join(REPO, 'nso_router_bits.js')).NSO_ROUTER_BITS;
const R = require(path.join(REPO, 'nso_router.js'));
const SL = require(path.join(REPO, 'nso_slicer.js'));

function box(lo, hi) {
  const v = [[lo[0], lo[1], lo[2]], [hi[0], lo[1], lo[2]], [hi[0], hi[1], lo[2]], [lo[0], hi[1], lo[2]],
             [lo[0], lo[1], hi[2]], [hi[0], lo[1], hi[2]], [hi[0], hi[1], hi[2]], [lo[0], hi[1], hi[2]]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4],
             [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  const o = [];
  for (const t of f) for (const i of t) o.push(...v[i]);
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
function topTri(s) {   // a triangle on the top face (normal +Z)
  for (let t = 0; t < s.length / 9; t++) { const o = t * 9; if (s[o + 2] > 9.99 && s[o + 5] > 9.99 && s[o + 8] > 9.99) return t; }
  return -1;
}
function sliceClean(soup) {
  let zLo = Infinity, zHi = -Infinity;
  for (let i = 2; i < soup.length; i += 3) { zLo = Math.min(zLo, soup[i]); zHi = Math.max(zHi, soup[i]); }
  const planes = SL.slicePlanes(zLo, zHi, SL.defaultsFor(0.4));
  const res = SL.sliceMesh(soup, planes, {});
  let open = 0, loops = 0;
  res.sections.forEach(s => { open += s.openChains || 0; loops += (s.loops || []).length; });
  return { layers: planes.length, open, loops };
}

(async () => {
  const L = 40, W = 20, Hh = 10;
  const B = box([0, 0, 0], [L, W, Hh]);

  console.log('\n=== A. the bit library is data ===');
  const bits = R.NSO_routerBits();
  check('five bits ship: straight, chamfer, roundover, cove, ball nose',
    ['straight', 'chamfer', 'roundover', 'cove', 'ballnose'].every(k => bits.some(b => b.kind === k)), bits.map(b => b.id).join(' '));
  check('every bit passes the same check a new one would', bits.every(b => R.NSO_routerCheckBit(b).ok));
  const ro = R.NSO_routerBit('roundover-r4');
  check('the roundover profile is a quarter-round: r(h) = b + R - sqrt(R^2 - h^2)',
    [0, 1, 2, 3, 4].every(h => Math.abs(R.NSO_routerRadiusAt(ro, h) - (3 + 4 - Math.sqrt(16 - h * h))) < 0.03));
  check('a bit whose profile goes back down is refused', !R.NSO_routerCheckBit({ id: 'x', name: 'x', cutLength: 4, profile: [[0, 1], [2, 2], [1, 3]] }).ok);
  check('the widest profile radius matches each bit\'s stated diameter',
    bits.every(b => Math.abs(2 * Math.max(...R.NSO_routerProfile(b).map(p => p[1])) - b.diameter) < 1e-6));

  console.log('\n=== B. a flat face from a click ===');
  const t = topTri(B);
  const face = R.NSO_routerFace(B, t);
  check('the top face is found, both of its triangles', face.ok && face.tris.length === 2, face.reason || '');
  check('its normal is +Z and it has one loop of four sides, all corners convex',
    face.ok && face.n[2] > 0.999 && face.loops.length === 1 && face.loops[0].pts.length === 4 && face.loops[0].convex.every(Boolean));
  check('the loop runs with the material on its left (positive area = the face\'s)', face.ok && Math.abs(face.loops[0].area - L * W) < 1e-3);
  // a curved surface: a faceted cylinder
  const cyl = [];
  const N = 48, rr = 10, hh = 10;
  for (let i = 0; i < N; i++) {
    const a0 = 2 * Math.PI * i / N, a1 = 2 * Math.PI * (i + 1) / N;
    const p = (a, z) => [rr * Math.cos(a), rr * Math.sin(a), z];
    cyl.push(...p(a0, 0), ...p(a1, 0), ...p(a1, hh), ...p(a0, 0), ...p(a1, hh), ...p(a0, hh));
    cyl.push(0, 0, 0, ...p(a1, 0), ...p(a0, 0));
    cyl.push(0, 0, hh, ...p(a0, hh), ...p(a1, hh));
  }
  const cf = R.NSO_routerFace(new Float32Array(cyl), 0);
  check('a facet of a cylinder wall is refused: flat faces only for now', !cf.ok && cf.curved && /flat faces only/.test(cf.reason), cf.reason);
  const capF = R.NSO_routerFace(new Float32Array(cyl), 2);
  check('...while the cylinder\'s flat top is a face, its rim one loop of many sides', capF.ok && capF.loops.length === 1 && capF.loops[0].pts.length === N);

  console.log('\n=== C/D/E. one top edge: chamfer and roundover ===');
  // the long side along y = 0 (from (0,0) to (L,0) in raw) - find it in the face's 2D sides
  const loop = face.loops[0];
  const O = face.frame.origin, U = face.frame.u, V = face.frame.v;
  const to3 = p => [O[0] + U[0] * p[0] + V[0] * p[1], O[1] + U[1] * p[0] + V[1] * p[1]];
  let side = -1;
  loop.pts.forEach((p, i) => { const a = to3(p), b = to3(loop.pts[(i + 1) % loop.pts.length]); if (Math.abs(a[1]) < 1e-6 && Math.abs(b[1]) < 1e-6) side = i; });
  check('the side along y = 0 is one picked side', side >= 0);
  const pathE = R.NSO_routerEdgePath(face, ['0:' + side]);
  check('one picked side is one open chain that runs out at both (convex) ends',
    pathE.chains.length === 1 && !pathE.chains[0].closed && pathE.chains[0].runOut[0] && pathE.chains[0].runOut[1]);
  const target = { kind: 'face', origin: face.frame.origin, n: face.frame.n, u: face.frame.u, v: face.frame.v };
  const V0 = volume(B);

  const opC = R.NSO_routerNewOp({ bit: 'chamfer-45', depth: 3, target, path: pathE });
  const bC = await R.NSO_routerBuild(B, [opC]);
  const stC = ctx.NSO_edgeStats(bC.soup);
  const remC = V0 - volume(bC.soup);
  check('chamfer 3 mm: the cut is made', bC.per[0].state === 'ok', JSON.stringify(bC.per[0]));
  check('chamfer: watertight (no open, no non-manifold edge)', stC.open === 0 && stC.nm === 0, JSON.stringify(stC));
  check('chamfer: removes exactly the 3 x 3 / 2 prism the length of the edge', Math.abs(remC - 4.5 * L) < 0.05, remC.toFixed(3) + ' vs ' + (4.5 * L));
  const slC = sliceClean(bC.soup);
  check('chamfer: slices in NSO\'s slicer with no open section chain', slC.open === 0 && slC.loops >= slC.layers, JSON.stringify(slC));

  const opR = R.NSO_routerNewOp({ bit: 'roundover-r4', depth: 4, target, path: pathE });
  const bR = await R.NSO_routerBuild(B, [opR]);
  const stR = ctx.NSO_edgeStats(bR.soup);
  const remR = V0 - volume(bR.soup), want = (1 - Math.PI / 4) * 16 * L;
  check('roundover R4: watertight', bR.per[0].state === 'ok' && stR.open === 0 && stR.nm === 0, JSON.stringify(stR));
  check('roundover R4: removes the quarter-round corner (1 - pi/4) R^2 L, within the facets', Math.abs(remR - want) / want < 0.02, remR.toFixed(2) + ' vs ' + want.toFixed(2));
  const slR = sliceClean(bR.soup);
  check('roundover: slices with no open section chain', slR.open === 0, JSON.stringify(slR));
  // every vertex in the old corner lies on the R4 quarter-round centred (y 4, z 6): tangent to the side and the top
  let onArc = 0, offArc = 0;
  for (let i = 0; i < bR.soup.length; i += 3) {
    const y = bR.soup[i + 1], z = bR.soup[i + 2];
    if (y < 4 - 1e-4 && z > 6 + 1e-4) { const d = Math.hypot(4 - y, z - 6); if (d > 3.98 && d < 4.001) onArc++; else offArc++; }
  }
  check('roundover: every vertex left in the corner is on the R4 arc, tangent to side and top', onArc >= 10 && offArc === 0, onArc + ' on, ' + offArc + ' off');

  console.log('\n=== a click on a cut finds the cut; its face and edges are found again ===');
  // the R4 arc's 45-degree point on the y = 0 edge, at mid-length: (L/2, 4 - 4 cos45, 6 + 4 sin45)
  const onRound = [L / 2, 4 - 4 * Math.SQRT1_2, 6 + 4 * Math.SQRT1_2];
  check('a point on the curved roundover surface belongs to the roundover op', R.NSO_routerOpAt([opR], onRound) === 0);
  check('a point on the uncut top face belongs to no op', R.NSO_routerOpAt([opR], [L / 2, W / 2, Hh]) === -1);
  check('...nor does one on the uncut side below the round', R.NSO_routerOpAt([opR], [L / 2, 0, 3]) === -1);
  const fo = R.NSO_routerFaceOfOp(B, opR);
  check('the op\'s face is found again on the mesh before it, with its one edge picked', fo.ok && Object.keys(fo.picked).length === 1 && fo.face.loops[0].pts.length === 4, JSON.stringify(fo.picked));

  console.log('\n=== the operation is stored, and editing it recomputes ===');
  const opsA = R.NSO_routerCloneOps([opC]);
  opsA[0].depth = 2;
  const bC2 = await R.NSO_routerBuild(B, opsA);
  const rem2 = V0 - volume(bC2.soup);
  check('chamfer depth 3 -> 2: rebuilt from the base, removes 2 x 2 / 2 x L', Math.abs(rem2 - 2 * L) < 0.05, rem2.toFixed(3));
  opsA[0].bit = 'roundover-r4'; opsA[0].bitDef = null; opsA[0].depth = 4;
  const bSw = await R.NSO_routerBuild(B, opsA);
  check('changing the bit on the stored op recomputes as a roundover', Math.abs((V0 - volume(bSw.soup)) - want) / want < 0.02);
  const memo = R.NSO_routerRemember(bSw.soup, B, opsA);
  check('the ops are kept against the soup they made (and not against any other)', R.NSO_routerMemoOf(bSw.soup) === memo && R.NSO_routerMemoOf(bC.soup) === null && memo.base === B);
  check('the stored op carries bit, path, depth, target and order', ['bit', 'path', 'depth', 'target', 'order'].every(k => k in memo.ops[0]) && memo.ops[0].order === 0);

  console.log('\n=== several ops, in order ===');
  const all = R.NSO_routerEdgePath(face, loop.pts.map((_, i) => '0:' + i));
  check('all four sides picked is one closed chain', all.chains.length === 1 && all.chains[0].closed);
  const opAll = R.NSO_routerNewOp({ bit: 'roundover-r4', depth: 2, target, path: all });
  const bAll = await R.NSO_routerBuild(B, [opC, opAll]);
  const stA = ctx.NSO_edgeStats(bAll.soup);
  check('a chamfer then a roundover round the whole top: both cut, watertight', bAll.per.every(p => p.state === 'ok') && stA.open === 0 && stA.nm === 0, JSON.stringify(bAll.per.map(p => p.state)) + ' ' + JSON.stringify(stA));
  const park = R.NSO_routerCloneOps([opC, opAll]); park[1].on = false;
  const bPark = await R.NSO_routerBuild(B, park);
  check('parking the second op gives the first alone', Math.abs(volume(bPark.soup) - volume(bC.soup)) < 1e-3 && bPark.per[1].state === 'off');
  const far = R.NSO_routerCloneOps([opC]); far[0].target = Object.assign({}, target, { origin: [O[0], O[1], O[2] + 50] });
  const bFar = await R.NSO_routerBuild(B, far);
  check('a cut that reaches no material says so and leaves the piece', bFar.per[0].state === 'idle' && bFar.soup === B, JSON.stringify(bFar.per[0]));

  console.log(fails ? '\nFAILED: ' + fails + ' gate(s)' : '\nPASSED: every gate held');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
