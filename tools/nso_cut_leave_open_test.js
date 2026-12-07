/* Cut: "Leave open if it won't close".      node tools/nso_cut_leave_open_test.js   exit 0 = all held

   THE ASK. A wave-overhang coupon is three boxes in one file: two legs and a
   0.2 mm band laid over both, sunk into the legs' tops. The shells overlap,
   so any cut through a leg also crosses the band, the section is two
   rectangles sharing an edge, and rawCut refuses it ("branch point"). The
   owner wanted to chop the legs narrower anyway and close the face later.

   THE OPTION (app-cut.js cutOneSide, opts.leaveOpen; Cut card checkbox
   chk-cut-leave-open; cutActiveModel in app-join.js passes state.cutLeaveOpen).
   Where the cap cannot be made, the side comes back from rawCutOpen: the walls
   clipped at the plane, nothing on it, and opts.openSides counts it. Where the
   cap CAN be made, the option changes nothing.

   This file drives splitBothSides - the function cutActiveModel's cutSplitAt
   calls - in Node, on pieces built the way addModelFromZUpGeometry builds them. */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const THREE = require(path.join(ROOT, 'node_modules', 'three', 'build', 'three.cjs'));
const ctx = { Math, Map, Set, console, Array, Object, Number, String, JSON, isFinite, Float32Array,
  Float64Array, Int32Array, Uint32Array, Uint8Array, ArrayBuffer, Error, Infinity, NaN, THREE };
ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext('var state = {}; var document = { readyState: "complete", getElementById: function () { return null; },' +
  ' addEventListener: function () {} };', ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'app-cut.js'), 'utf8'), ctx, { filename: 'app-cut.js' });
const { splitBothSides } = ctx;

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) pass++; else fail++;
  console.log('  ' + (cond ? 'ok    ' : 'FAIL  ') + name + (detail ? '   ' + detail : ''));
}

// An axis-aligned box, outward-wound, Z up.
function box(x0, x1, y0, y1, z0, z1) {
  const P = (i) => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  const out = [];
  for (const q of quads) for (const t of [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]) for (const i of t) out.push(...P(i));
  return out;
}
// The owner's coupon (band_join_2.stl): legs 0-6 and 8-14, a 0.2 mm band 5.0-5.2 over both.
const coupon = [].concat(box(0, 6, 0, 20, 0, 5.2), box(8, 14, 0, 20, 0, 5.2), box(0, 14, 0, 20, 5.0, 5.2));
const plain = box(0, 14, 0, 20, 0, 5.2);

function makePiece(raw, withRaw) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(raw), 3));
  g.rotateX(-Math.PI / 2);
  g.computeBoundingBox();
  const bb = g.boundingBox;
  const off = { x: (bb.min.x + bb.max.x) / 2, y: (bb.min.y + bb.max.y) / 2, z: (bb.min.z + bb.max.z) / 2 };
  g.center();
  return withRaw ? { geometry: g, rawTris: new Float32Array(raw), rawAxis: 'zup', centerOffset: off }
                 : { geometry: g, rawTris: null, rawAxis: null, centerOffset: null };
}

// Edges with no reverse twin, and whether every one of them lies on display x = plane.
function openEdges(geo, plane) {
  const s = geo.attributes.position.array;
  const k = (o) => Math.round(s[o] * 1e4) + ',' + Math.round(s[o + 1] * 1e4) + ',' + Math.round(s[o + 2] * 1e4);
  const E = new Map();
  for (let t = 0; t < s.length; t += 9) for (let e = 0; e < 3; e++) {
    const a = t + e * 3, b = t + ((e + 1) % 3) * 3, key = k(a) + '>' + k(b);
    E.set(key, (E.get(key) || 0) + 1);
  }
  let open = 0, offPlane = 0, onPlaneFaces = 0;
  for (const [key, n] of E) {
    const [a, b] = key.split('>');
    if ((E.get(b + '>' + a) || 0) === n) continue;
    open++;
    const xa = Number(a.split(',')[0]) / 1e4, xb = Number(b.split(',')[0]) / 1e4;
    if (Math.abs(xa - plane) > 1e-3 || Math.abs(xb - plane) > 1e-3) offPlane++;
  }
  for (let t = 0; t < s.length; t += 9) {
    if ([0, 3, 6].every((o) => Math.abs(s[t + o] - plane) < 1e-4)) onPlaneFaces++;
  }
  return { open, offPlane, onPlaneFaces };
}

function xRange(geo) { geo.computeBoundingBox(); return [geo.boundingBox.min.x, geo.boundingBox.max.x]; }

for (const withRaw of [true, false]) {
  const route = withRaw ? 'raw' : 'display';
  console.log('\n[' + route + ' route]');
  const piece = makePiece(coupon, withRaw);
  // Display x = raw x - 7. Through the right leg at raw 10, and the left leg at raw 3.
  for (const [where, plane] of [['right leg (raw x 10)', 3], ['left leg (raw x 3)', -4]]) {
    let err = null;
    try { splitBothSides(piece, 'x', plane, plane); } catch (e) { err = e; }
    check(route + ' ' + where + ': refused without the option', err && err.name === 'CutRefused', err && err.message);

    const opts = { leaveOpen: true };
    let pair = null; err = null;
    try { pair = splitBothSides(piece, 'x', plane, plane, opts); } catch (e) { err = e; }
    check(route + ' ' + where + ': cut with the option', !!pair, err && err.message);
    if (!pair) continue;
    check(route + ' ' + where + ': both halves counted open', opts.openSides === 2, 'openSides ' + opts.openSides);
    check(route + ' ' + where + ': reason recorded', /branch|closed|covered/.test(opts.openReason || ''), opts.openReason);
    const L = xRange(pair.left), R = xRange(pair.right);
    check(route + ' ' + where + ': left half ends at the plane', Math.abs(L[0] + 7) < 1e-3 && Math.abs(L[1] - plane) < 1e-3, L.map((v) => v.toFixed(3)).join('..'));
    check(route + ' ' + where + ': right half starts at the plane', Math.abs(R[0] - plane) < 1e-3 && Math.abs(R[1] - 7) < 1e-3, R.map((v) => v.toFixed(3)).join('..'));
    for (const side of ['left', 'right']) {
      const o = openEdges(pair[side], plane);
      check(route + ' ' + where + ' [' + side + ']: no face on the plane (left open)', o.onPlaneFaces === 0, o.onPlaneFaces + ' face(s)');
      check(route + ' ' + where + ' [' + side + ']: open edges only on the plane', o.open > 0 && o.offPlane === 0,
        o.open + ' open, ' + o.offPlane + ' off the plane');
    }
  }

  // A piece that caps: the option changes nothing.
  const box1 = makePiece(plain, withRaw);
  const opts = { leaveOpen: true };
  let pair = null, err = null;
  try { pair = splitBothSides(box1, 'x', 0, 0, opts); } catch (e) { err = e; }
  check(route + ' plain box: cut with the option', !!pair, err && err.message);
  check(route + ' plain box: nothing left open', !opts.openSides, 'openSides ' + opts.openSides);
  if (pair) for (const side of ['left', 'right']) {
    const o = openEdges(pair[side], 0);
    check(route + ' plain box [' + side + ']: closed (capped)', o.open === 0 && o.onPlaneFaces > 0, o.open + ' open edge(s)');
  }
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
