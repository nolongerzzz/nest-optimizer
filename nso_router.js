/* ============================================================
   Router - the headless half. docs/ROUTER.md. (app-router.js is the card.)

   No DOM, no Three.js, no app state: the same file runs under node for tools/nso_router_test.js
   and as a classic script in the page. It needs nso_router_bits.js (the bits) and, to cut,
   nso_csg.js (NSO_CSG, the Manifold kernel, and NSO_subtractSoups).

   ---------------------------------------------------------------------------
   THE RULE: A CUT IS AN OPERATION, NOT A BAKE
   ---------------------------------------------------------------------------
   Every cut is stored as an operation and the mesh is computed FROM the operations:

     base soup  ->  op 1  ->  op 2  ->  ...  ->  op n  =  the piece

   so any operation can be edited (another bit, another depth), parked, reordered or removed,
   and the piece is rebuilt from the base. The same records are meant to become CNC toolpaths
   and G-code later, and a solid kernel may replace the mesh step; neither should need the
   record to change. So the record holds the MACHINING intent in plain numbers - which bit,
   where its path runs on which face, how deep - and nothing about triangles:

   op = {
     id, on (false parks it), name ('' -> described), order (its index, kept in step)
     bit       the bit's id (NSO_ROUTER_BITS)
     bitDef    a copy of the bit as it was when chosen, so a bit renamed or dropped from the
               library still replays
     depth     mm, the bit's tip below the face
     offset    'bearing': along an edge the bearing rides the side of the piece (the axis is
               bearingRadius out from the edge); a number: the axis is that many mm out
     target    { kind: 'face', origin, n, u, v }  the face's plane in the piece's raw frame (Z up,
               mm): n its outward normal, (u, v) a right-handed frame in it (u x v = n). Later:
               { kind: 'lathe', ... } for a lathe profile
     path      { kind: 'edge', chains: [{ pts: [[a, b], ...], closed, runOut: [start, end] }] }
               2D points in the face's (u, v) workspace. Material is on the LEFT of a chain
               (the face's own winding), so "out" is to the right. runOut: the path runs on past
               that end, because the face turns away there (a convex corner): the profile runs
               out through the end face, as a router does off the end of a board
   }

   ---------------------------------------------------------------------------
   THE CUTTER, EXACTLY (not in height slices)
   ---------------------------------------------------------------------------
   A router bit is a solid of revolution. The material it sweeps moving along a straight segment
   perpendicular to its axis is the extrusion of its MERIDIAN section (the profile, mirrored)
   along the segment - true for any profile, convex or not, because at every height the widest
   point across the motion is the radius itself. At a corner the bit pivots: the bit itself,
   revolved, is what it sweeps there. So the cutter is

     union( extrude(meridian, each segment),  revolve(profile) at each corner )

   which Manifold builds directly - exact, watertight, no terracing.

   With a bearing, the axis runs bearingRadius out from the edge. Swept along the edge itself,
   a bit of radius r(h) - bearingRadius cuts the same material on the piece's side (exactly,
   along straight runs and round convex corners), so that is what is built; the record keeps
   the bit and the bearing, which is what a toolpath needs.
   ============================================================ */

var NSO_ROUTER_ARC_STEPS = 12;         // per quarter turn, an arc in a profile
var NSO_ROUTER_REVOLVE_SEGS = 64;      // facets round a bit at a corner
var NSO_ROUTER_FACE_DEG = 1;           // coplanar: normals within this many degrees
var NSO_ROUTER_CURVED_DEG = 15;        // a face whose edges mostly meet its neighbours flatter than this is a facet of a curve
var NSO_ROUTER_COLLINEAR_DEG = 0.25;   // boundary edges straighter than this are one side
var NSO_ROUTER_ABOVE = 1;              // mm the cutter stands above the face (no coplanar boolean)

/* ------------------------------------------------------------ the bit library */
var NSO_ROUTER_CUSTOM_KEY = 'nso.router.bits';

function NSO_routerCustomBits() {
  try {
    if (typeof localStorage === 'undefined') return [];
    var v = JSON.parse(localStorage.getItem(NSO_ROUTER_CUSTOM_KEY) || '[]');
    return Array.isArray(v) ? v.filter(function (b) { return NSO_routerCheckBit(b).ok; }) : [];
  } catch (e) { return []; }
}

function NSO_routerBits() {
  var base = (typeof NSO_ROUTER_BITS !== 'undefined' && NSO_ROUTER_BITS) ? NSO_ROUTER_BITS : [];
  var seen = {}, out = [];
  base.concat(NSO_routerCustomBits()).forEach(function (b) { if (!seen[b.id]) { seen[b.id] = 1; out.push(b); } });
  return out;
}

function NSO_routerBit(id) {
  var all = NSO_routerBits();
  for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
  return null;
}

/* Is this a bit? { ok } or { ok: false, reason }. The profile must climb (h strictly up). */
function NSO_routerCheckBit(b) {
  if (!b || typeof b !== 'object') return { ok: false, reason: 'not a bit' };
  if (!b.id || typeof b.id !== 'string') return { ok: false, reason: 'a bit needs an id' };
  if (!b.name) return { ok: false, reason: 'a bit needs a name' };
  if (!(b.cutLength > 0)) return { ok: false, reason: 'a bit needs a cutting length' };
  if (!Array.isArray(b.profile) || b.profile.length < 2) return { ok: false, reason: 'a bit needs a profile of two points or more' };
  var pts;
  try { pts = NSO_routerProfile(b); } catch (e) { return { ok: false, reason: e.message }; }
  for (var i = 0; i < pts.length; i++) if (!(pts[i][1] >= 0) || !isFinite(pts[i][0])) return { ok: false, reason: 'a profile radius must be 0 or more' };
  return { ok: true };
}

/* Keep a bit of your own (this browser). Same checks as the library's. */
function NSO_routerAddBit(b) {
  var c = NSO_routerCheckBit(b);
  if (!c.ok) return c;
  if (typeof localStorage === 'undefined') return { ok: false, reason: 'nowhere to keep it' };
  var mine = NSO_routerCustomBits().filter(function (x) { return x.id !== b.id; });
  mine.push(JSON.parse(JSON.stringify(b)));
  try { localStorage.setItem(NSO_ROUTER_CUSTOM_KEY, JSON.stringify(mine)); } catch (e) { return { ok: false, reason: 'could not keep it: ' + e.message }; }
  return { ok: true };
}

/* The profile as a polyline [[h, r], ...], arcs sampled, h strictly increasing. */
function NSO_routerProfile(bit) {
  var src = bit.profile, out = [];
  function push(h, r) {
    if (out.length && h <= out[out.length - 1][0] + 1e-9) {
      if (Math.abs(h - out[out.length - 1][0]) < 1e-9) { out[out.length - 1][1] = r; return; }
      throw new Error('the profile of ' + (bit.name || bit.id) + ' goes back down at h = ' + h.toFixed(2));
    }
    out.push([h, r]);
  }
  for (var i = 0; i < src.length; i++) {
    var e = src[i];
    if (Array.isArray(e)) { push(+e[0], +e[1]); continue; }
    if (!e || !Array.isArray(e.to) || !Array.isArray(e.center) || !out.length) throw new Error('a profile arc needs a point before it, a "to" and a "center"');
    var p0 = out[out.length - 1], c = e.center, p1 = e.to;
    var a0 = Math.atan2(p0[1] - c[1], p0[0] - c[0]), a1 = Math.atan2(p1[1] - c[1], p1[0] - c[0]);
    var da = a1 - a0;
    while (da > Math.PI) da -= 2 * Math.PI;
    while (da < -Math.PI) da += 2 * Math.PI;
    var R = Math.hypot(p0[0] - c[0], p0[1] - c[1]);
    var n = Math.max(2, Math.ceil(Math.abs(da) / (Math.PI / 2) * NSO_ROUTER_ARC_STEPS));
    for (var k = 1; k <= n; k++) {
      var a = a0 + da * k / n;
      if (k === n) push(+p1[0], +p1[1]);
      else push(c[0] + R * Math.cos(a), Math.max(0, c[1] + R * Math.sin(a)));
    }
  }
  return out;
}

function NSO_routerRadiusAt(bit, h) {
  var p = NSO_routerProfile(bit);
  if (h <= p[0][0]) return p[0][1];
  for (var i = 1; i < p.length; i++) {
    if (h <= p[i][0]) { var t = (h - p[i - 1][0]) / (p[i][0] - p[i - 1][0]); return p[i - 1][1] + t * (p[i][1] - p[i - 1][1]); }
  }
  return p[p.length - 1][1];
}

/* ------------------------------------------------------------ small vector help */
function NSO_rv(a, b, c) { return [a, b, c]; }
function NSO_rvSub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function NSO_rvAdd(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function NSO_rvMul(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function NSO_rvDot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function NSO_rvCross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function NSO_rvLen(a) { return Math.sqrt(NSO_rvDot(a, a)); }
function NSO_rvNorm(a) { var L = NSO_rvLen(a); return L > 0 ? NSO_rvMul(a, 1 / L) : [0, 0, 0]; }

/* ------------------------------------------------------------ the mesh: welds, normals, edges */
var NSO_routerTopoCache = (typeof WeakMap === 'function') ? new WeakMap() : null;

function NSO_routerTopo(soup) {
  if (NSO_routerTopoCache && NSO_routerTopoCache.has(soup)) return NSO_routerTopoCache.get(soup);
  var T = (soup.length / 9) | 0, vid = new Int32Array(T * 3), map = new Map(), pos = [], q = 1e4;
  for (var i = 0; i < T * 3; i++) {
    var x = soup[i * 3], y = soup[i * 3 + 1], z = soup[i * 3 + 2];
    var key = Math.round(x * q) + ',' + Math.round(y * q) + ',' + Math.round(z * q);
    var id = map.get(key);
    if (id === undefined) { id = pos.length; map.set(key, id); pos.push([x, y, z]); }
    vid[i] = id;
  }
  var NV = pos.length, nrm = new Float64Array(T * 3), area = new Float64Array(T);
  var edges = new Map();       // undirected edge -> triangles
  for (var t = 0; t < T; t++) {
    var o = t * 9;
    var e1 = [soup[o + 3] - soup[o], soup[o + 4] - soup[o + 1], soup[o + 5] - soup[o + 2]];
    var e2 = [soup[o + 6] - soup[o], soup[o + 7] - soup[o + 1], soup[o + 8] - soup[o + 2]];
    var c = NSO_rvCross(e1, e2), L = NSO_rvLen(c);
    area[t] = L / 2;
    if (L > 0) { nrm[t * 3] = c[0] / L; nrm[t * 3 + 1] = c[1] / L; nrm[t * 3 + 2] = c[2] / L; }
    for (var k = 0; k < 3; k++) {
      var a = vid[t * 3 + k], b = vid[t * 3 + (k + 1) % 3];
      if (a === b) continue;
      var ek = a < b ? a * NV + b : b * NV + a;
      var list = edges.get(ek);
      if (!list) { list = []; edges.set(ek, list); }
      list.push(t);
    }
  }
  var topo = { T: T, vid: vid, pos: pos, NV: NV, nrm: nrm, area: area, edges: edges };
  if (NSO_routerTopoCache) NSO_routerTopoCache.set(soup, topo);
  return topo;
}

/* ------------------------------------------------------------ B. a flat face from a click
   The triangle under the click, flooded across shared edges to every connected triangle in its
   plane (normal within NSO_ROUTER_FACE_DEG, every corner on the plane). Its boundary is chained
   into loops in the face's own 2D workspace, collinear edges merged into SIDES.

   -> { ok, n, d, area, tris, frame: { origin, u, v, n }, loops: [{ pts, outer, convex, area }] }
      loop.pts[i] -> loop.pts[i+1] is side i; material on the left; convex[i] is the corner at pts[i]
   -> { ok: false, curved: true, reason } on a facet of a curved surface: flat faces only for now */
function NSO_routerFace(soup, tri, opts) {
  opts = opts || {};
  if (!soup || soup.length < 9) return { ok: false, reason: 'no triangles' };
  var tp = NSO_routerTopo(soup), T = tp.T;
  if (!(tri >= 0 && tri < T)) return { ok: false, reason: 'no triangle there' };
  if (!(tp.area[tri] > 0)) return { ok: false, reason: 'that triangle has no area' };
  var n0 = [tp.nrm[tri * 3], tp.nrm[tri * 3 + 1], tp.nrm[tri * 3 + 2]];
  var cosTol = Math.cos((opts.angleDeg || NSO_ROUTER_FACE_DEG) * Math.PI / 180);
  var p0 = tp.pos[tp.vid[tri * 3]];
  var d0 = NSO_rvDot(n0, p0);
  var lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (var i = 0; i < tp.pos.length; i++) for (var a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], tp.pos[i][a]); hi[a] = Math.max(hi[a], tp.pos[i][a]); }
  var planeTol = Math.max(1e-3, 1e-5 * NSO_rvLen(NSO_rvSub(hi, lo)));

  function onPlane(t) {
    if (!(tp.area[t] > 0)) return false;
    if (tp.nrm[t * 3] * n0[0] + tp.nrm[t * 3 + 1] * n0[1] + tp.nrm[t * 3 + 2] * n0[2] < cosTol) return false;
    for (var k = 0; k < 3; k++) if (Math.abs(NSO_rvDot(n0, tp.pos[tp.vid[t * 3 + k]]) - d0) > planeTol) return false;
    return true;
  }
  var inR = new Uint8Array(T), stack = [tri], tris = [];
  inR[tri] = 1;
  while (stack.length) {
    var t = stack.pop();
    tris.push(t);
    for (var k = 0; k < 3; k++) {
      var va = tp.vid[t * 3 + k], vb = tp.vid[t * 3 + (k + 1) % 3];
      var nb = tp.edges.get(va < vb ? va * tp.NV + vb : vb * tp.NV + va) || [];
      for (var j = 0; j < nb.length; j++) if (!inR[nb[j]] && onPlane(nb[j])) { inR[nb[j]] = 1; stack.push(nb[j]); }
    }
  }
  tris.sort(function (x, y) { return x - y; });

  /* boundary half-edges, in the triangles' own winding (material on the left) */
  var half = new Map(), totalLen = 0, flatLen = 0, faceArea = 0;
  tris.forEach(function (t) {
    faceArea += tp.area[t];
    for (var k = 0; k < 3; k++) {
      var va = tp.vid[t * 3 + k], vb = tp.vid[t * 3 + (k + 1) % 3];
      if (va === vb) continue;
      var nb = tp.edges.get(va < vb ? va * tp.NV + vb : vb * tp.NV + va) || [];
      var inside = false, bend = 0, others = 0;
      for (var j = 0; j < nb.length; j++) {
        if (nb[j] === t) continue;
        if (inR[nb[j]]) { inside = true; break; }
        var dt = tp.nrm[nb[j] * 3] * n0[0] + tp.nrm[nb[j] * 3 + 1] * n0[1] + tp.nrm[nb[j] * 3 + 2] * n0[2];
        bend = Math.max(bend, Math.acos(Math.max(-1, Math.min(1, dt))) * 180 / Math.PI); others++;
      }
      if (inside) continue;
      var L = NSO_rvLen(NSO_rvSub(tp.pos[vb], tp.pos[va]));
      totalLen += L;
      if (others && bend < NSO_ROUTER_CURVED_DEG) flatLen += L;
      if (!half.has(va)) half.set(va, []);
      half.get(va).push(vb);
    }
  });
  if (totalLen > 0 && flatLen > 0.5 * totalLen) {
    return { ok: false, curved: true, reason: 'that is a curved surface - the Router cuts flat faces only for now' };
  }

  /* chain into loops */
  var loops3 = [];
  half.forEach(function (outs, start) {
    while (outs.length) {
      var loop = [start], cur = outs.shift(), guard = 0;
      while (cur !== start && guard++ < 1e6) {
        loop.push(cur);
        var nx = half.get(cur);
        if (!nx || !nx.length) { loop = null; break; }
        cur = nx.shift();
      }
      if (loop && loop.length >= 3) loops3.push(loop);
    }
  });
  if (!loops3.length) return { ok: false, reason: 'that face has no edge to run a bit along (it is closed all round)' };

  /* the face's workspace: u along its longest boundary edge, v = n x u */
  var best = null, bl = 0;
  loops3.forEach(function (L) {
    for (var q = 0; q < L.length; q++) {
      var e = NSO_rvSub(tp.pos[L[(q + 1) % L.length]], tp.pos[L[q]]), el = NSO_rvLen(e);
      if (el > bl) { bl = el; best = e; }
    }
  });
  var u = NSO_rvNorm(NSO_rvSub(best, NSO_rvMul(n0, NSO_rvDot(best, n0))));
  var v = NSO_rvCross(n0, u);
  var origin = NSO_rvAdd(NSO_rvMul(n0, d0), NSO_rvSub(p0, NSO_rvMul(n0, NSO_rvDot(p0, n0))));
  var frame = { origin: origin, u: u, v: v, n: n0 };
  function to2(p) { var r = NSO_rvSub(p, origin); return [NSO_rvDot(r, u), NSO_rvDot(r, v)]; }

  var loops = loops3.map(function (L) { return NSO_routerTidyLoop(L.map(function (id) { return to2(tp.pos[id]); })); })
    .filter(function (L) { return L.pts.length >= 3; });
  loops.sort(function (x, y) { return Math.abs(y.area) - Math.abs(x.area); });
  return { ok: true, n: n0, d: d0, area: faceArea, tris: tris, frame: frame, loops: loops };
}

/* Merge collinear runs into sides; mark each corner convex (the face turns left there). */
function NSO_routerTidyLoop(pts) {
  var cosTol = Math.cos(NSO_ROUTER_COLLINEAR_DEG * Math.PI / 180), changed = true;
  pts = pts.slice();
  while (changed && pts.length > 3) {
    changed = false;
    for (var i = 0; i < pts.length && pts.length > 3; i++) {
      var a = pts[(i - 1 + pts.length) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
      var e1 = [b[0] - a[0], b[1] - a[1]], e2 = [c[0] - b[0], c[1] - b[1]];
      var l1 = Math.hypot(e1[0], e1[1]), l2 = Math.hypot(e2[0], e2[1]);
      if (l1 < 1e-6 || l2 < 1e-6 || (e1[0] * e2[0] + e1[1] * e2[1]) / (l1 * l2) > cosTol) { pts.splice(i, 1); changed = true; i--; }
    }
  }
  var area = 0, convex = [];
  for (var k = 0; k < pts.length; k++) {
    var p = pts[k], q = pts[(k + 1) % pts.length], r = pts[(k - 1 + pts.length) % pts.length];
    area += (p[0] * q[1] - q[0] * p[1]) / 2;
    convex.push(((p[0] - r[0]) * (q[1] - p[1]) - (p[1] - r[1]) * (q[0] - p[0])) > 0);
  }
  return { pts: pts, convex: convex, area: area, outer: area > 0 };
}

/* ------------------------------------------------------------ C. paths: picked sides -> chains
   picked: ['loop:side', ...]. Sides next to each other on a loop join into one chain; a whole
   loop picked is a closed chain. */
function NSO_routerEdgePath(face, picked) {
  var chains = [], byLoop = {};
  (picked || []).forEach(function (k) {
    var m = /^(\d+):(\d+)$/.exec(k);
    if (!m) return;
    var li = +m[1], si = +m[2];
    if (!face.loops[li] || si >= face.loops[li].pts.length) return;
    (byLoop[li] = byLoop[li] || {})[si] = 1;
  });
  Object.keys(byLoop).forEach(function (li) {
    var L = face.loops[li], N = L.pts.length, on = byLoop[li];
    var count = Object.keys(on).length;
    if (count === N) { chains.push({ pts: L.pts.map(function (p) { return [p[0], p[1]]; }), closed: true, runOut: [false, false] }); return; }
    /* start each run at a picked side whose predecessor is not picked */
    for (var s = 0; s < N; s++) {
      if (!on[s] || on[(s - 1 + N) % N]) continue;
      var pts = [L.pts[s].slice()], e = s;
      while (on[e]) { pts.push(L.pts[(e + 1) % N].slice()); e = (e + 1) % N; if (e === s) break; }
      chains.push({ pts: pts, closed: false, runOut: [!!L.convex[s], !!L.convex[e]] });
    }
  });
  return { kind: 'edge', chains: chains };
}

/* ------------------------------------------------------------ operations */
var NSO_routerSeq = 0;
function NSO_routerNewOp(over) {
  NSO_routerSeq++;
  var op = Object.assign({ id: 'r' + Date.now().toString(36) + NSO_routerSeq, on: true, name: '', order: 0,
                           bit: null, bitDef: null, depth: 2, offset: 'bearing', target: null, path: null }, over || {});
  if (op.bit && !op.bitDef) { var b = NSO_routerBit(op.bit); if (b) op.bitDef = JSON.parse(JSON.stringify(b)); }
  return op;
}

function NSO_routerCloneOp(op) { return JSON.parse(JSON.stringify(op)); }
function NSO_routerCloneOps(ops) { return (ops || []).map(function (o, i) { var c = NSO_routerCloneOp(o); c.order = i; return c; }); }

function NSO_routerBitOf(op) { return NSO_routerBit(op.bit) || op.bitDef || null; }

function NSO_routerSideCount(op) {
  var n = 0;
  ((op.path && op.path.chains) || []).forEach(function (c) { n += c.closed ? c.pts.length : c.pts.length - 1; });
  return n;
}

function NSO_routerDescribe(op) {
  var b = NSO_routerBitOf(op), n = NSO_routerSideCount(op);
  return (op.name || (b ? b.name : 'Bit?')) + ' · ' + (+op.depth).toFixed(1) + ' mm · ' + n + ' edge' + (n === 1 ? '' : 's');
}

/* ------------------------------------------------------------ D. the cutter solid
   Built with the kernel the page already has. -> { ok, man (a Manifold the caller deletes), note }
   or { ok: false, reason }. */
function NSO_routerCutterParts(op) {
  var bit = NSO_routerBitOf(op);
  if (!bit) return { ok: false, reason: 'the bit "' + op.bit + '" is not in the library' };
  if (!op.target || op.target.kind !== 'face') return { ok: false, reason: 'no face to cut on' };
  if (!op.path || !op.path.chains || !op.path.chains.length) return { ok: false, reason: 'no edge picked' };
  var prof = NSO_routerProfile(bit), H = prof[prof.length - 1][0], note = '';
  var depth = +op.depth;
  if (!(depth > 0)) return { ok: false, reason: 'the depth must be more than 0' };
  var maxDepth = Math.max(H, bit.cutLength || H);
  if (depth > maxDepth + 1e-9) { note = 'held to the bit\'s ' + maxDepth.toFixed(1) + ' mm of cutting edge'; depth = maxDepth; }
  var off = op.offset === 'bearing' || op.offset == null ? (bit.bearingRadius || 0) : +op.offset;
  /* the radius that reaches the piece, h up from the tip; the cutter stands NSO_ROUTER_ABOVE over the face */
  var top = Math.max(H, depth) + NSO_ROUTER_ABOVE;
  var half = prof.map(function (p) { return [p[0], Math.max(0, p[1] - off)]; });
  if (top > H + 1e-9) half.push([top, half[half.length - 1][1]]);
  /* drop the stretch at the tip that reaches nothing (all of it under the bearing) */
  var k0 = 0;
  while (k0 + 1 < half.length && half[k0 + 1][1] <= 1e-9) k0++;
  half = half.slice(k0);
  var rMax = 0;
  half.forEach(function (p) { rMax = Math.max(rMax, p[1]); });
  if (!(rMax > 1e-6)) return { ok: false, reason: 'this bit reaches nothing past its bearing' };
  return { ok: true, bit: bit, half: half, depth: depth, top: top, rMax: rMax, note: note };
}

/* polygons for the kernel. `A` makes the arrays: in node the kernel lives in another realm and
   tells a point from a solid by `instanceof Array` (see NSO_cavityCore). */
function NSO_routerArr(list) { var a = new Array(list.length); for (var i = 0; i < list.length; i++) a[i] = list[i]; return a; }

function NSO_routerMeridian(half) {
  var pts = [];
  half.forEach(function (p) { pts.push(NSO_routerArr([p[1], p[0]])); });
  for (var i = half.length - 1; i >= 0; i--) if (half[i][1] > 1e-9) pts.push(NSO_routerArr([-half[i][1], half[i][0]]));
  return NSO_routerArr([NSO_routerArr(pts)]);
}

function NSO_routerHalfSection(half) {
  var pts = [];
  if (half[0][1] > 1e-9) pts.push(NSO_routerArr([0, half[0][0]]));
  half.forEach(function (p) { pts.push(NSO_routerArr([p[1], p[0]])); });
  pts.push(NSO_routerArr([0, half[half.length - 1][0]]));
  return NSO_routerArr([NSO_routerArr(pts)]);
}

/* column-major 4x4: local X -> cx, Y -> cy, Z -> cz, then + o */
function NSO_routerMat(cx, cy, cz, o) {
  return NSO_routerArr([cx[0], cx[1], cx[2], 0, cy[0], cy[1], cy[2], 0, cz[0], cz[1], cz[2], 0, o[0], o[1], o[2], 1]);
}

function NSO_routerCutter(wasm, op) {
  var cp = NSO_routerCutterParts(op);
  if (!cp.ok) return cp;
  var T = op.target, n = T.n, O = T.origin, U = T.u, V = T.v;
  function to3(p) { return NSO_rvAdd(O, NSO_rvAdd(NSO_rvMul(U, p[0]), NSO_rvMul(V, p[1]))); }
  var tipDrop = NSO_rvMul(n, -cp.depth);
  var mer = new wasm.CrossSection(NSO_routerMeridian(cp.half), 'Positive');
  var hs = new wasm.CrossSection(NSO_routerHalfSection(cp.half), 'Positive');
  var parts = [], made = [];
  var ext = cp.rMax + 1;
  try {
    op.path.chains.forEach(function (ch) {
      var P = ch.pts.map(to3), N = P.length;
      if (N < 2) return;
      var segs = ch.closed ? N : N - 1;
      for (var i = 0; i < segs; i++) {
        var A = P[i], B = P[(i + 1) % N];
        var dv = NSO_rvSub(B, A), L = NSO_rvLen(dv);
        if (L < 1e-6) continue;
        var d = NSO_rvMul(dv, 1 / L);
        var a0 = 0, a1 = 0;
        if (!ch.closed && i === 0 && ch.runOut && ch.runOut[0]) a0 = ext;
        if (!ch.closed && i === segs - 1 && ch.runOut && ch.runOut[1]) a1 = ext;
        var by = NSO_rvCross(n, d);
        var start = NSO_rvAdd(NSO_rvSub(A, NSO_rvMul(d, a0)), tipDrop);
        var ex = mer.extrude(L + a0 + a1);
        made.push(ex);
        var placed = ex.transform(NSO_routerMat(by, n, d, start));
        made.push(placed); parts.push(placed);
      }
      /* the bit pivoting: at every corner, and at an end it stops at */
      var rv = null;
      for (var j = 0; j < N; j++) {
        var endpoint = !ch.closed && (j === 0 || j === N - 1);
        if (endpoint && ch.runOut && ch.runOut[j === 0 ? 0 : 1]) continue;
        if (!rv) { rv = hs.revolve(NSO_ROUTER_REVOLVE_SEGS); made.push(rv); }
        var ax = NSO_rvNorm(NSO_rvCross(n, Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
        var ay = NSO_rvCross(n, ax);
        var pv = rv.transform(NSO_routerMat(ax, ay, n, NSO_rvAdd(P[j], tipDrop)));
        made.push(pv); parts.push(pv);
      }
    });
    if (!parts.length) return { ok: false, reason: 'the path has no length' };
    var man = parts.length === 1 ? parts[0].translate(NSO_routerArr([0, 0, 0])) : wasm.Manifold.union(NSO_routerArr(parts));
    if (man.status && man.status() !== 'NoError') { man.delete(); return { ok: false, reason: 'the kernel refused the cutter: ' + man.status() }; }
    return { ok: true, man: man, note: cp.note, depth: cp.depth };
  } finally {
    made.forEach(function (m) { try { m.delete(); } catch (e) { /* freed */ } });
    try { mer.delete(); } catch (e) { /* freed */ }
    try { hs.delete(); } catch (e) { /* freed */ }
  }
}

/* The cutter as a soup (raw frame), kept by the op's recipe so a preview of another edit does not
   rebuild every cutter. */
var NSO_routerCutterCache = new Map();
function NSO_routerCutterKey(op) {
  var b = NSO_routerBitOf(op);
  return JSON.stringify([b && b.profile, b && b.bearingRadius, b && b.cutLength, op.depth, op.offset, op.target, op.path]);
}
async function NSO_routerCutterSoup(op) {
  var key = NSO_routerCutterKey(op);
  if (NSO_routerCutterCache.has(key)) return NSO_routerCutterCache.get(key);
  if (typeof NSO_CSG === 'undefined') return { ok: false, reason: 'the boolean kernel (nso_csg.js) is not loaded' };
  var wasm;
  try { wasm = await NSO_CSG.load(); } catch (err) { return { ok: false, reason: 'the boolean kernel failed to load: ' + ((err && err.message) || err) }; }
  var r;
  try { r = NSO_routerCutter(wasm, op); } catch (err) { r = { ok: false, reason: 'the cutter could not be built: ' + ((err && err.message) || err) }; }
  if (!r.ok) return r;
  var out = { ok: true, soup: NSO_CSG.manifoldToSoup(r.man), volume: r.man.volume(), note: r.note, depth: r.depth };
  r.man.delete();
  if (NSO_routerCutterCache.size > 64) NSO_routerCutterCache.delete(NSO_routerCutterCache.keys().next().value);
  NSO_routerCutterCache.set(key, out);
  return out;
}

/* The cutter of an op if it has been built (a click on the piece asks this, and cannot wait). */
function NSO_routerCutterCached(op) {
  var c = NSO_routerCutterCache.get(NSO_routerCutterKey(op));
  return c && c.ok ? c : null;
}

/* Distance from p to the nearest triangle of a soup, within `tol` (else Infinity). A cut's surface on the
   piece is the cutter's own surface - Manifold keeps the cutter's vertices - so a point on a cut lies on its
   cutter, flat (a chamfer) or curved (a roundover, a cove). */
function NSO_routerNearSoup(soup, p, tol) {
  var best = Infinity;
  for (var o = 0; o < soup.length; o += 9) {
    var mnx = Math.min(soup[o], soup[o + 3], soup[o + 6]), mxx = Math.max(soup[o], soup[o + 3], soup[o + 6]);
    if (p[0] < mnx - tol || p[0] > mxx + tol) continue;
    var mny = Math.min(soup[o + 1], soup[o + 4], soup[o + 7]), mxy = Math.max(soup[o + 1], soup[o + 4], soup[o + 7]);
    if (p[1] < mny - tol || p[1] > mxy + tol) continue;
    var mnz = Math.min(soup[o + 2], soup[o + 5], soup[o + 8]), mxz = Math.max(soup[o + 2], soup[o + 5], soup[o + 8]);
    if (p[2] < mnz - tol || p[2] > mxz + tol) continue;
    var d = NSO_routerPointTri(p, [soup[o], soup[o + 1], soup[o + 2]], [soup[o + 3], soup[o + 4], soup[o + 5]], [soup[o + 6], soup[o + 7], soup[o + 8]]);
    if (d < best) best = d;
  }
  return best <= tol ? best : Infinity;
}

/* point-triangle distance (Ericson, Real-Time Collision Detection 5.1.5) */
function NSO_routerPointTri(p, a, b, c) {
  var ab = NSO_rvSub(b, a), ac = NSO_rvSub(c, a), ap = NSO_rvSub(p, a);
  var d1 = NSO_rvDot(ab, ap), d2 = NSO_rvDot(ac, ap), q;
  if (d1 <= 0 && d2 <= 0) q = a;
  else {
    var bp = NSO_rvSub(p, b), d3 = NSO_rvDot(ab, bp), d4 = NSO_rvDot(ac, bp);
    if (d3 >= 0 && d4 <= d3) q = b;
    else {
      var vc = d1 * d4 - d3 * d2;
      if (vc <= 0 && d1 >= 0 && d3 <= 0) q = NSO_rvAdd(a, NSO_rvMul(ab, d1 / (d1 - d3)));
      else {
        var cp = NSO_rvSub(p, c), d5 = NSO_rvDot(ab, cp), d6 = NSO_rvDot(ac, cp);
        if (d6 >= 0 && d5 <= d6) q = c;
        else {
          var vb = d5 * d2 - d1 * d6;
          if (vb <= 0 && d2 >= 0 && d6 <= 0) q = NSO_rvAdd(a, NSO_rvMul(ac, d2 / (d2 - d6)));
          else {
            var va = d3 * d6 - d5 * d4;
            if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) q = NSO_rvAdd(b, NSO_rvMul(NSO_rvSub(c, b), (d4 - d3) / ((d4 - d3) + (d5 - d6))));
            else { var den = 1 / (va + vb + vc); q = NSO_rvAdd(a, NSO_rvAdd(NSO_rvMul(ab, vb * den), NSO_rvMul(ac, vc * den))); }
          }
        }
      }
    }
  }
  return NSO_rvLen(NSO_rvSub(p, q));
}

/* Which committed op made the surface at raw point p: the LAST op (on, cutter built) whose cutter's surface
   passes through p, or -1. */
function NSO_routerOpAt(ops, p, tol) {
  tol = tol || 0.01;
  for (var i = (ops || []).length - 1; i >= 0; i--) {
    if (ops[i].on === false) continue;
    var c = NSO_routerCutterCached(ops[i]);
    if (c && NSO_routerNearSoup(c.soup, p, tol) < Infinity) return i;
  }
  return -1;
}

/* The triangles of `soup` that a committed op's cut made: those lying on its cutter's surface (centroid within
   tol). Cheap on a big piece: only triangles inside the cutter's box are tested. -> [tri, ...] */
function NSO_routerCutTris(soup, op, tol) {
  tol = tol || 0.01;
  var c = NSO_routerCutterCached(op);
  if (!c) return [];
  var cs = c.soup, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], k;
  for (k = 0; k < cs.length; k += 3) for (var a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], cs[k + a]); hi[a] = Math.max(hi[a], cs[k + a]); }
  var out = [];
  for (var o = 0; o < soup.length; o += 9) {
    var p = [(soup[o] + soup[o + 3] + soup[o + 6]) / 3, (soup[o + 1] + soup[o + 4] + soup[o + 7]) / 3, (soup[o + 2] + soup[o + 5] + soup[o + 8]) / 3];
    if (p[0] < lo[0] - tol || p[0] > hi[0] + tol || p[1] < lo[1] - tol || p[1] > hi[1] + tol || p[2] < lo[2] - tol || p[2] > hi[2] + tol) continue;
    if (NSO_routerNearSoup(cs, p, tol) < Infinity) out.push(o / 9);
  }
  return out;
}

/* The face an op was cut on, found again on the mesh as it was just before that op, and which of its sides the
   op's path runs along - so a cut's edges can be re-picked after it is made.
   -> { ok, face, picked: { 'loop:side': 1 } } or { ok: false, reason } */
function NSO_routerFaceOfOp(soup, op) {
  if (!op || !op.target || op.target.kind !== 'face' || !op.path) return { ok: false, reason: 'not a face cut' };
  var T = op.target, n = T.n, d = NSO_rvDot(n, T.origin), tp = NSO_routerTopo(soup);
  function to3(f, p) { return NSO_rvAdd(f.origin, NSO_rvAdd(NSO_rvMul(f.u, p[0]), NSO_rvMul(f.v, p[1]))); }
  var ch = op.path.chains[0];
  if (!ch || ch.pts.length < 2) return { ok: false, reason: 'the cut has no path' };
  var mid = NSO_rvMul(NSO_rvAdd(to3(T, ch.pts[0]), to3(T, ch.pts[1])), 0.5);
  var best = -1, bd = Infinity, cosT = Math.cos(NSO_ROUTER_FACE_DEG * Math.PI / 180);
  for (var t = 0; t < tp.T; t++) {
    if (!(tp.area[t] > 0)) continue;
    if (tp.nrm[t * 3] * n[0] + tp.nrm[t * 3 + 1] * n[1] + tp.nrm[t * 3 + 2] * n[2] < cosT) continue;
    var c = [0, 0, 0];
    for (var k = 0; k < 3; k++) c = NSO_rvAdd(c, tp.pos[tp.vid[t * 3 + k]]);
    c = NSO_rvMul(c, 1 / 3);
    if (Math.abs(NSO_rvDot(n, c) - d) > 1e-3) continue;
    var dd = NSO_rvLen(NSO_rvSub(c, mid));
    if (dd < bd) { bd = dd; best = t; }
  }
  if (best < 0) return { ok: false, reason: 'the face this cut was made on is gone' };
  var face = NSO_routerFace(soup, best);
  if (!face.ok) return face;
  function key3(p) { return Math.round(p[0] * 1e3) + ',' + Math.round(p[1] * 1e3) + ',' + Math.round(p[2] * 1e3); }
  var segs = {};
  op.path.chains.forEach(function (c2) {
    var N = c2.pts.length, S2 = c2.closed ? N : N - 1;
    for (var i = 0; i < S2; i++) {
      var a = key3(to3(T, c2.pts[i])), b = key3(to3(T, c2.pts[(i + 1) % N]));
      segs[a + '|' + b] = 1; segs[b + '|' + a] = 1;
    }
  });
  var picked = {};
  face.loops.forEach(function (L, li) {
    L.pts.forEach(function (p, si) {
      var a = key3(to3(face.frame, p)), b = key3(to3(face.frame, L.pts[(si + 1) % L.pts.length]));
      if (segs[a + '|' + b]) picked[li + ':' + si] = 1;
    });
  });
  return { ok: true, face: face, picked: picked };
}

/* ------------------------------------------------------------ E. the piece, from its operations
   -> { ok, soup, per: [{ state: 'off'|'ok'|'idle'|'refused', removed, note }], notes }
   'idle': the cut reaches no material. A refused op leaves the piece as the ops before it made it
   and the rest carry on - one bad op does not lose the others. */
async function NSO_routerBuild(base, ops, opts) {
  opts = opts || {};
  var soup = base, per = [], notes = [];
  for (var i = 0; i < (ops || []).length; i++) {
    var op = ops[i], tag = (op.name || ('Cut ' + (i + 1))) + ': ';
    if (op.on === false) { per.push({ state: 'off' }); continue; }
    var c = await NSO_routerCutterSoup(op);
    if (!c.ok) { per.push({ state: 'refused', note: c.reason }); notes.push(tag + c.reason); continue; }
    var r = await NSO_subtractSoups(soup, c.soup, { label: 'Router' });
    if (r && r.ok) {
      soup = r.soup;
      per.push({ state: 'ok', removed: r.removedMm3, note: c.note || '', parts: r.parts });
      if (c.note) notes.push(tag + c.note);
    } else {
      var why = (r && r.reason) || 'refused';
      if (/removed ~0 volume/.test(why)) { per.push({ state: 'idle', note: 'reaches no material' }); notes.push(tag + 'reaches no material'); }
      else { per.push({ state: 'refused', note: why }); notes.push(tag + why); }
    }
    if (opts.stopAt != null && i >= opts.stopAt) break;
  }
  return { ok: true, soup: soup, per: per, notes: notes };
}

/* ------------------------------------------------------------ the operations kept on the piece
   The memo belongs to the TRIANGLES the Router wrote, not to the piece: Undo puts an older soup
   back by reference and that soup's own memo (or none) comes back with it; anything else that
   changes the piece makes a new soup with no memo, and the Router reads it as a fresh base. */
var NSO_routerMemos = (typeof WeakMap === 'function') ? new WeakMap() : null;
function NSO_routerMemoOf(soup) { return (NSO_routerMemos && soup && NSO_routerMemos.get(soup)) || null; }
function NSO_routerRemember(soup, base, ops) {
  if (!NSO_routerMemos || !soup) return null;
  var memo = { base: base, ops: NSO_routerCloneOps(ops), soup: soup };
  NSO_routerMemos.set(soup, memo);
  return memo;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    NSO_routerBits: NSO_routerBits, NSO_routerBit: NSO_routerBit, NSO_routerCheckBit: NSO_routerCheckBit,
    NSO_routerProfile: NSO_routerProfile, NSO_routerRadiusAt: NSO_routerRadiusAt,
    NSO_routerFace: NSO_routerFace, NSO_routerEdgePath: NSO_routerEdgePath,
    NSO_routerNewOp: NSO_routerNewOp, NSO_routerCloneOps: NSO_routerCloneOps, NSO_routerDescribe: NSO_routerDescribe,
    NSO_routerCutter: NSO_routerCutter, NSO_routerCutterSoup: NSO_routerCutterSoup, NSO_routerBuild: NSO_routerBuild,
    NSO_routerMemoOf: NSO_routerMemoOf, NSO_routerRemember: NSO_routerRemember,
    NSO_routerOpAt: NSO_routerOpAt, NSO_routerFaceOfOp: NSO_routerFaceOfOp, NSO_routerNearSoup: NSO_routerNearSoup
  };
}
