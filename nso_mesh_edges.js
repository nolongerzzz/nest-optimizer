/* ============================================================
   nso_mesh_edges.js - round or bevel chosen straight edges of ANY piece.

   nso_box_edges.js does this for a plain box, where every edge is one of
   twelve and the result is a clip. A piece with a notch, a ledge, a step or a
   divider is not a box, and Soften used to refuse it outright. This kernel
   takes any closed piece made of flat faces:

   THE EDGES. Every mesh edge whose two triangles bend by more than FEATURE_DEG
   is a sharp edge. Sharp edges that run on in a straight line between the same
   two face planes are one LINE - the thing the card draws and a click picks.
   Each line knows its two faces (normal n, the in-face direction u away from
   the edge) and whether it is CONVEX (material inside the angle: an outside
   corner, the rim of a notch) or CONCAVE (air inside the angle: an inside
   corner, where a wall meets a floor).

   THE TOOL. Across a line the round is the 2D profile between the two faces
   and an arc of radius R tangent to both (Bevel: the straight chord). That
   profile, run along the line, is a prism:

     - convex  : the prism is the material to TAKE AWAY (subtract);
     - concave : the prism is the material to ADD (union) - a fillet.

   Faces need not be square to each other; the tangent setback is
   d = R / tan(phi/2) for the angle phi between the faces.

   THE ENDS. A line ends somewhere, and what is past the end decides the cut:

     - past the end is the outside (convex) / the inside (concave): the prism
       runs on past it, so the end face trims it - an edge that runs out
       through the top of a wall is rounded all the way out;
     - another picked line of the same kind meets it there on a shared face:
       the two prisms mitre on the bisecting plane, so a rounded rim turns a
       corner without a step (the inside corner of a notch, an L of walls);
     - otherwise: cut square at the end.

   THE FIT. Each line's setback is held to half the width of the material (or
   the air) across each of its faces, measured by a ray from the middle of the
   line, so a 2 mm wall can take R 1 from both sides and a picked edge cannot
   bite through it. The status says when a radius was clamped.

   Headless: a flat triangle soup in, cutter / filler soups out (the app runs
   them through the boolean kernel). No THREE, no DOM.
   ============================================================ */
(function (root) {
  'use strict';

  var FEATURE_DEG = 20;           // two triangles bending more than this make a sharp edge
  var WELD = 1e4;                 // the seal test's weld grid
  var NA_ROUND = 12;              // chords per quarter turn, as the box kernels sample
  var MIN_LEN = 1e-3;

  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function mul(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function len(a) { return Math.sqrt(dot(a, a)); }
  function norm(a) { var l = len(a); return l > 1e-12 ? mul(a, 1 / l) : [0, 0, 0]; }

  /* ---------------------------------------------------------------
     Ray queries on the soup (parity inside test, nearest hit)
     --------------------------------------------------------------- */
  function rayHits(soup, o, d, cb) {
    var n = (soup.length / 9) | 0;
    for (var t = 0; t < n; t++) {
      var k = t * 9;
      var ax = soup[k], ay = soup[k + 1], az = soup[k + 2];
      var e1x = soup[k + 3] - ax, e1y = soup[k + 4] - ay, e1z = soup[k + 5] - az;
      var e2x = soup[k + 6] - ax, e2y = soup[k + 7] - ay, e2z = soup[k + 8] - az;
      var px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
      var det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-14) continue;
      var inv = 1 / det;
      var sx = o[0] - ax, sy = o[1] - ay, sz = o[2] - az;
      var u = (sx * px + sy * py + sz * pz) * inv;
      if (u < 0 || u > 1) continue;
      var qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
      var v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
      if (v < 0 || u + v > 1) continue;
      var tt = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (tt > 1e-7) cb(tt);
    }
  }
  var RAY_DIRS = [norm([0.5773, 0.5812, 0.5734]), norm([-0.6123, 0.3317, 0.7176]), norm([0.2711, -0.8423, 0.4659])];
  function inside(soup, p) {
    var votes = 0;
    for (var i = 0; i < RAY_DIRS.length; i++) {
      var c = 0;
      rayHits(soup, p, RAY_DIRS[i], function () { c++; });
      if (c & 1) votes++;
    }
    return votes >= 2;
  }
  function nearestHit(soup, o, d) {
    var best = Infinity;
    rayHits(soup, o, d, function (t) { if (t < best) best = t; });
    return best;
  }

  /* ---------------------------------------------------------------
     The sharp straight lines of a soup
     --------------------------------------------------------------- */
  function findLines(soup, opts) {
    opts = opts || {};
    var cosF = Math.cos((opts.featureDeg || FEATURE_DEG) * Math.PI / 180);
    var n = (soup.length / 9) | 0;
    var vid = new Map(), P = [];
    var key = function (x, y, z) { return Math.round(x * WELD) + '|' + Math.round(y * WELD) + '|' + Math.round(z * WELD); };
    var T = new Int32Array(n * 3), N = [];
    for (var t = 0; t < n; t++) {
      for (var c = 0; c < 3; c++) {
        var o = t * 9 + c * 3, k = key(soup[o], soup[o + 1], soup[o + 2]);
        var id = vid.get(k);
        if (id === undefined) { id = P.length; vid.set(k, id); P.push([soup[o], soup[o + 1], soup[o + 2]]); }
        T[t * 3 + c] = id;
      }
      var a = P[T[t * 3]], b = P[T[t * 3 + 1]], cc = P[T[t * 3 + 2]];
      var nn = cross(sub(b, a), sub(cc, a)), l = len(nn);
      N.push(l > 1e-12 ? mul(nn, 1 / l) : null);
    }
    // undirected edge -> its triangles
    var E = new Map();
    for (t = 0; t < n; t++) {
      if (!N[t]) continue;
      for (c = 0; c < 3; c++) {
        var i0 = T[t * 3 + c], i1 = T[t * 3 + (c + 1) % 3];
        if (i0 === i1) continue;
        var ek = i0 < i1 ? i0 + '_' + i1 : i1 + '_' + i0;
        var rec = E.get(ek);
        if (!rec) { rec = { a: Math.min(i0, i1), b: Math.max(i0, i1), tris: [] }; E.set(ek, rec); }
        rec.tris.push(t);
      }
    }
    var feats = [];
    E.forEach(function (r) {
      if (r.tris.length !== 2) return;
      var tA = r.tris[0], tB = r.tris[1], nA = N[tA], nB = N[tB];
      if (dot(nA, nB) > cosF) return;
      var pa = P[r.a], pb = P[r.b], dv = sub(pb, pa), L = len(dv);
      if (L < 1e-9) return;
      var dir = mul(dv, 1 / L);
      var third = function (tt) {
        for (var q = 0; q < 3; q++) { var vi = T[tt * 3 + q]; if (vi !== r.a && vi !== r.b) return P[vi]; }
        return null;
      };
      var u1 = norm(cross(nA, dir)), u2 = norm(cross(nB, dir));
      var qa = third(tA), qb = third(tB);
      if (!qa || !qb) return;
      if (dot(u1, sub(qa, pa)) < 0) u1 = mul(u1, -1);
      if (dot(u2, sub(qb, pa)) < 0) u2 = mul(u2, -1);
      feats.push({ a: r.a, b: r.b, dir: dir, n1: nA, n2: nB, u1: u1, u2: u2, tA: tA, tB: tB });
    });
    // chain: shared vertex, collinear, same two planes
    var parent = feats.map(function (_, i) { return i; });
    var find = function (i) { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    var byV = new Map();
    feats.forEach(function (f, i) {
      [f.a, f.b].forEach(function (v) { var l = byV.get(v); if (!l) byV.set(v, l = []); l.push(i); });
    });
    var samePlanes = function (f, g) {
      var c1 = dot(f.n1, g.n1) > 0.99999 && dot(f.n2, g.n2) > 0.99999;
      var c2 = dot(f.n1, g.n2) > 0.99999 && dot(f.n2, g.n1) > 0.99999;
      return c1 || c2;
    };
    byV.forEach(function (list) {
      for (var i = 0; i < list.length; i++) for (var j = i + 1; j < list.length; j++) {
        var f = feats[list[i]], g = feats[list[j]];
        if (Math.abs(dot(f.dir, g.dir)) < 0.99999 || !samePlanes(f, g)) continue;
        var ri = find(list[i]), rj = find(list[j]);
        if (ri !== rj) parent[ri] = rj;
      }
    });
    /* How far a line's face reaches away from it, up to WIDE: the flat patch the triangle
       belongs to, walked across edges that do not bend. A face that stops within SLIVER
       of the line is a crumb - the riser of a step a hair high. */
    var faceWidth = function (t0, o, u) {
      var n0 = N[t0], d0 = dot(n0, o), seenT = new Set([t0]), stack = [t0], w = 0, count = 0;
      while (stack.length && w < WIDE && count++ < 600) {
        var tt = stack.pop();
        for (var c2 = 0; c2 < 3; c2++) {
          var va = T[tt * 3 + c2], vb = T[tt * 3 + (c2 + 1) % 3];
          var s = dot(sub(P[va], o), u); if (s > w) w = s;
          if (va === vb) continue;
          var rec = E.get(va < vb ? va + '_' + vb : vb + '_' + va);
          if (!rec || rec.tris.length !== 2) continue;
          var ot = rec.tris[0] === tt ? rec.tris[1] : rec.tris[0];
          if (seenT.has(ot) || !N[ot] || dot(N[ot], n0) < 0.9999 || Math.abs(dot(n0, P[T[ot * 3]]) - d0) > 1e-3) continue;
          seenT.add(ot); stack.push(ot);
        }
      }
      return Math.min(w, WIDE);
    };
    var groups = new Map();
    feats.forEach(function (f, i) { var r = find(i); var g = groups.get(r); if (!g) groups.set(r, g = []); g.push(f); });
    var lines = [];
    groups.forEach(function (g) {
      var f = g[0], o = P[f.a], lo = Infinity, hi = -Infinity, vLo = -1, vHi = -1;
      g.forEach(function (h) {
        [h.a, h.b].forEach(function (v) {
          var s = dot(sub(P[v], o), f.dir);
          if (s < lo) { lo = s; vLo = v; }
          if (s > hi) { hi = s; vHi = v; }
        });
      });
      if (hi - lo < MIN_LEN) return;
      var p0 = add(o, mul(f.dir, lo)), p1 = add(o, mul(f.dir, hi));
      var convex = dot(f.n1, f.u2) < 0;
      var phi = Math.acos(Math.max(-1, Math.min(1, dot(f.u1, f.u2))));
      lines.push({ p0: p0, p1: p1, dir: f.dir, len: hi - lo, n1: f.n1, n2: f.n2, u1: f.u1, u2: f.u2,
                   convex: convex, phi: phi, segs: g.length, v0: vLo, v1: vHi,
                   w1: faceWidth(f.tA, P[f.a], f.u1), w2: faceWidth(f.tB, P[f.a], f.u2) });
    });
    var featDeg = new Map();
    byV.forEach(function (list, v) { featDeg.set(v, list.length); });
    // a fixed order, so a line's number is the same every time the same soup is read
    lines.sort(function (A, B) {
      for (var k = 0; k < 3; k++) { if (Math.abs(A.p0[k] - B.p0[k]) > 1e-6) return A.p0[k] - B.p0[k]; }
      for (k = 0; k < 3; k++) { if (Math.abs(A.p1[k] - B.p1[k]) > 1e-6) return A.p1[k] - B.p1[k]; }
      return 0;
    });
    lines.forEach(function (l, i) { l.id = i; });
    hairSteps(lines);
    chainLines(lines, featDeg);
    return lines;
  }

  /* ---------------------------------------------------------------
     A STEP A HAIR HIGH. Two bodies joined a few hundredths out of line leave a
     step along the joint: where one edge was drawn there are three lines on top
     of one another - the edge onto the step's riser, the riser's inside corner,
     the step's own lip - and a click cannot tell them apart. The one that stands
     for the edge is the one whose crumb of a face lies along the big face beyond
     the step (its round, measured off the piece, lands on that face); the other
     two are marked `sliver` and not offered. Nothing is renumbered.
     --------------------------------------------------------------- */
  var SLIVER = 0.05, WIDE = 0.2;
  function hairSteps(lines) {
    var thin = lines.filter(function (l) { return Math.min(l.w1, l.w2) < SLIVER; });
    thin.forEach(function (X) {
      if (X.w1 < SLIVER && X.w2 < SLIVER) {            // a riser's inside corner, a crumb on both sides
        if (thin.some(function (Y) { return Y !== X && beside(X, Y); })) X.sliver = true;
        return;
      }
      var xs = X.w1 < SLIVER ? X.n1 : X.n2, xb = X.w1 < SLIVER ? X.n2 : X.n1;
      var stands = false, shadowed = false;
      thin.forEach(function (Y) {
        if (Y === X || (Y.w1 < SLIVER && Y.w2 < SLIVER) || !beside(X, Y)) return;
        var ys = Y.w1 < SLIVER ? Y.n1 : Y.n2, yb = Y.w1 < SLIVER ? Y.n2 : Y.n1;
        if (dot(xs, yb) > 0.999) stands = true;
        if (dot(ys, xb) > 0.999) shadowed = true;
      });
      if (shadowed && !stands) X.sliver = true;
    });
  }
  function beside(X, Y) {            // Y runs along X within SLIVER of it, over half of X or more
    if (Math.abs(dot(X.dir, Y.dir)) < 0.999) return false;
    var off = sub(Y.p0, X.p0), perp = sub(off, mul(X.dir, dot(off, X.dir)));
    if (len(perp) > SLIVER) return false;
    var s0 = dot(sub(Y.p0, X.p0), X.dir), s1 = dot(sub(Y.p1, X.p0), X.dir);
    var lo = Math.max(0, Math.min(s0, s1)), hi = Math.min(X.len, Math.max(s0, s1));
    return hi - lo > 0.5 * X.len;
  }

  /* ---------------------------------------------------------------
     RUNS AND CURVES. A rim that bends - the end of an existing round where a
     slanted face cuts across it, a cylinder's rim - reaches this file as a
     string of short lines, each between its own pair of facets. Lines that
     follow one another through a point where nothing else sharp meets, turning
     less than TURN_DEG with both faces carrying on, are one RUN. In a run, the
     short pieces a curve is made of are FACETS (no longer than FACET_K times
     the run's median piece); three or more in a row are one CURVE - one thing
     to draw and one click to pick, numbered after the lines. The long pieces
     of a run stay the lines they were.

     What a run is for: picked pieces that follow one another in a run are
     rounded as ONE sweep (sweepTools), so the round turns the bend with the rim
     instead of stopping square at every joint; and a curve standing between two
     picked pieces of its run at the same R is taken with them - the tie-in.
     --------------------------------------------------------------- */
  var TURN_DEG = 35, FACET_K = 6, CURVE_MIN = 3, GAP = 0.01;
  function chainLines(lines, featDeg) {
    var cosT = Math.cos(TURN_DEG * Math.PI / 180);
    var ends = new Map();
    lines.forEach(function (L) {
      L.link = [null, null];
      [L.v0, L.v1].forEach(function (v, e) { var l = ends.get(v); if (!l) ends.set(v, l = []); l.push({ L: L, end: e }); });
    });
    ends.forEach(function (list, v) {
      if (list.length !== 2 || featDeg.get(v) !== 2) return;
      var A = list[0], B = list[1];
      if (A.L === B.L || A.L.convex !== B.L.convex) return;
      var dA = A.end ? A.L.dir : mul(A.L.dir, -1), dB = B.end ? mul(B.L.dir, -1) : B.L.dir;
      if (dot(dA, dB) < cosT) return;
      var st = dot(A.L.n1, B.L.n1) + dot(A.L.n2, B.L.n2), sw = dot(A.L.n1, B.L.n2) + dot(A.L.n2, B.L.n1);
      var ok = st >= sw ? (dot(A.L.n1, B.L.n1) > cosT && dot(A.L.n2, B.L.n2) > cosT)
                        : (dot(A.L.n1, B.L.n2) > cosT && dot(A.L.n2, B.L.n1) > cosT);
      if (!ok) return;
      A.L.link[A.end] = { id: B.L.id, end: B.end };
      B.L.link[B.end] = { id: A.L.id, end: A.end };
    });
    /* A run broken by a crumb of the mesh: two ends with nothing linked, GAP apart or
       less, heading the same way between the same faces. A boolean's output has such
       crumbs wherever three surfaces nearly meet, and a rim does not stop at one. */
    var loose = [];
    lines.forEach(function (L) { for (var e = 0; e < 2; e++) if (!L.link[e]) loose.push({ L: L, end: e, p: e ? L.p1 : L.p0 }); });
    loose.sort(function (x, y) { return x.p[0] - y.p[0]; });
    for (var i = 0; i < loose.length; i++) {
      var A = loose[i];
      if (A.L.link[A.end]) continue;
      var best = null, bd = GAP;
      for (var j = i + 1; j < loose.length && loose[j].p[0] - A.p[0] <= GAP; j++) {
        var B = loose[j];
        if (B.L === A.L || B.L.link[B.end] || A.L.convex !== B.L.convex) continue;
        var dd = len(sub(A.p, B.p));
        if (dd > bd) continue;
        var dA = A.end ? A.L.dir : mul(A.L.dir, -1), dB = B.end ? mul(B.L.dir, -1) : B.L.dir;
        if (dot(dA, dB) < cosT) continue;
        var st = dot(A.L.n1, B.L.n1) + dot(A.L.n2, B.L.n2), sw = dot(A.L.n1, B.L.n2) + dot(A.L.n2, B.L.n1);
        var ok = st >= sw ? (dot(A.L.n1, B.L.n1) > cosT && dot(A.L.n2, B.L.n2) > cosT)
                          : (dot(A.L.n1, B.L.n2) > cosT && dot(A.L.n2, B.L.n1) > cosT);
        if (!ok) continue;
        best = B; bd = dd;
      }
      if (best) {
        A.L.link[A.end] = { id: best.L.id, end: best.end, gap: true };
        best.L.link[best.end] = { id: A.L.id, end: A.end, gap: true };
      }
    }
    var chains = [], seen = new Set();
    var walk = function (L, rev) {
      // from L, leaving through its far end (p1 when not reversed)
      var mem = [], closed = false;
      while (L && !seen.has(L.id)) {
        seen.add(L.id);
        mem.push({ id: L.id, rev: rev });
        var lk = L.link[rev ? 0 : 1];
        if (!lk) break;
        var N = lines[lk.id];
        if (seen.has(N.id)) { closed = N.id === mem[0].id; break; }
        rev = lk.end === 1;       // entered through its p1: it is walked backwards
        L = N;
      }
      return { members: mem, closed: closed };
    };
    lines.forEach(function (L) {            // open runs first, from an end with nothing before it
      if (seen.has(L.id)) return;
      if (!L.link[0] && L.link[1]) chains.push(walk(L, false));
      else if (!L.link[1] && L.link[0]) chains.push(walk(L, true));
    });
    lines.forEach(function (L) {            // what is left with links goes round in a ring
      if (seen.has(L.id) || (!L.link[0] && !L.link[1])) return;
      chains.push(walk(L, false));
    });
    var n0 = lines.length, curves = 0;
    chains.forEach(function (ch, ci) {
      var mem = ch.members, lens = mem.map(function (m) { return lines[m.id].len; }).sort(function (x, y) { return x - y; });
      var med = lens[lens.length >> 1];
      mem.forEach(function (m, k) { var L = lines[m.id]; L.chain = ci; L.ci = k; m.facet = mem.length >= CURVE_MIN && L.len <= FACET_K * med; });
      // runs of facets; in a ring, start counting just after a piece that is not one
      var N = mem.length, start = 0;
      if (ch.closed) { while (start < N && mem[start].facet) start++; if (start === N) start = 0; }
      var k = 0;
      while (k < N) {
        var at = (start + k) % N;
        if (!mem[at].facet) { k++; continue; }
        var run = [];
        while (k < N && mem[(start + k) % N].facet) { run.push((start + k) % N); k++; }
        if (run.length < CURVE_MIN) continue;
        var whole = ch.closed && run.length === N;
        var pts = [], len = 0;
        run.forEach(function (ix) {
          var m = mem[ix], L = lines[m.id];
          if (!pts.length) pts.push(m.rev ? L.p1 : L.p0);
          pts.push(m.rev ? L.p0 : L.p1);
          len += L.len;
        });
        var first = lines[mem[run[0]].id];
        var C = { id: n0 + curves, curve: true, chain: ci, from: run[0], count: run.length, closed: whole,
                  members: run.map(function (ix) { return mem[ix].id; }), pts: pts, p0: pts[0], p1: pts[pts.length - 1],
                  len: len, convex: first.convex, phi: first.phi, segs: run.length };
        run.forEach(function (ix) { lines[mem[ix].id].facetOf = C.id; });
        lines.push(C); curves++;
      }
    });
    lines.chains = chains;
    lines.curves = curves;
    return lines;
  }

  /* ---------------------------------------------------------------
     The profile across one line, at R
     --------------------------------------------------------------- */
  function profile(L, R, mode, e) {
    var half = L.phi / 2;
    var d = R / Math.tan(half);
    var bis = norm(add(L.u1, L.u2));
    var s = L.convex ? 1 : -1;            // which way is out of the work: air for a cut, material for a fill
    var C = [0, 0, 0];
    var T1 = mul(L.u1, d), T2 = mul(L.u2, d);
    var pts = [];
    pts.push(sub(C, mul(bis, e)));
    pts.push(add(T1, mul(L.n1, s * e)));
    pts.push(T1);
    if (mode === 'chamfer') {
      // the straight chord, nothing between
    } else {
      var O = mul(bis, R / Math.sin(half));
      var a0 = sub(T1, O), a1 = sub(T2, O);
      var turn = Math.PI - L.phi;
      var k = Math.max(2, Math.ceil(NA_ROUND * turn / (Math.PI / 2)));
      // slerp a0 -> a1 about O
      var ang = Math.acos(Math.max(-1, Math.min(1, dot(a0, a1) / (R * R))));
      var sn = Math.sin(ang);
      for (var i = 1; i < k; i++) {
        var f = i / k;
        var w0 = Math.sin((1 - f) * ang) / sn, w1 = Math.sin(f * ang) / sn;
        pts.push(add(O, add(mul(a0, w0), mul(a1, w1))));
      }
    }
    pts.push(T2);
    pts.push(add(T2, mul(L.n2, s * e)));
    return { pts: pts, d: d, extent: d + 2 * e };
  }

  /* ---------------------------------------------------------------
     A prism along the line, each profile point with its own start/end
     --------------------------------------------------------------- */
  function prismSoup(base, dir, pts, t0, t1) {
    var n = pts.length, out = [];
    var A = pts.map(function (p, i) { return add(base, add(p, mul(dir, t0[i]))); });
    var B = pts.map(function (p, i) { return add(base, add(p, mul(dir, t1[i]))); });
    var tri = function (a, b, c) { out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); };
    for (var i = 0; i < n; i++) {
      var j = (i + 1) % n;
      tri(A[i], A[j], B[j]); tri(A[i], B[j], B[i]);
    }
    for (i = 1; i < n - 1; i++) { tri(A[0], A[i + 1], A[i]); tri(B[0], B[i], B[i + 1]); }
    var soup = new Float32Array(out);
    if (volume(soup) < 0) flip(soup);
    return soup;
  }
  function volume(s) {
    var v = 0;
    for (var t = 0; t + 8 < s.length; t += 9) {
      v += (s[t] * (s[t + 4] * s[t + 8] - s[t + 5] * s[t + 7]) - s[t + 1] * (s[t + 3] * s[t + 8] - s[t + 5] * s[t + 6]) +
            s[t + 2] * (s[t + 3] * s[t + 7] - s[t + 4] * s[t + 6])) / 6;
    }
    return v;
  }
  function flip(s) {
    for (var t = 0; t + 8 < s.length; t += 9) {
      for (var k = 0; k < 3; k++) { var x = s[t + 3 + k]; s[t + 3 + k] = s[t + 6 + k]; s[t + 6 + k] = x; }
    }
  }

  function samePlane(nA, pA, nB, pB) {
    return dot(nA, nB) > 0.99999 && Math.abs(dot(nA, sub(pB, pA))) < 1e-3;
  }
  function near(a, b) { return len(sub(a, b)) < 1e-3; }

  /* ---------------------------------------------------------------
     The fit of one straight line: its setback held to half the width of the
     material (or the air) across each face, from the line's middle.
     --------------------------------------------------------------- */
  function fitR(soup, L, R) {
    var mid = mul(add(L.p0, L.p1), 0.5), half = L.phi / 2;
    var dWant = R / Math.tan(half), dMax = Infinity;
    var del = Math.min(0.01, L.len * 0.01);
    [[L.u1, L.n1], [L.u2, L.n2]].forEach(function (un) {
      // just under the face for a cut, just over it for a fill, heading across the face
      var o = add(mid, add(mul(un[0], del), mul(un[1], (L.convex ? -1 : 1) * del)));
      var w = nearestHit(soup, o, un[0]);
      if (!isFinite(w)) return;
      w += del;
      dMax = Math.min(dMax, w / 2);
    });
    // held short of the limit: two rounds that meet exactly in the middle leave a knife edge
    // with no width, which the kernel cannot keep as a solid
    var d = dWant <= dMax * 0.9 ? dWant : dMax * 0.9;
    return d * Math.tan(half);
  }

  /* ---------------------------------------------------------------
     One end of a line: how far past the end V each profile point goes.
     `rel` are the profile points as offsets from the line (square to it), `d`
     the setback, `mine` whatever owns this line (its partners are everyone
     else's). Run on / mitre / square, counted in build.ends.
     --------------------------------------------------------------- */
  function endPast(soup, L, end, rel, d, reach, mine, enders, build, lines) {
    var V = end ? L.p1 : L.p0, out = end ? L.dir : mul(L.dir, -1), inn = mul(out, -1);
    // is the space just past the end the outside (cut) / the inside (fill), across the profile?
    var probes = [mul(add(L.u1, L.u2), 0.2 * d), add(mul(L.u1, 0.6 * d), mul(L.u2, 0.06 * d)),
                  add(mul(L.u2, 0.6 * d), mul(L.u1, 0.06 * d))];
    var runOn = true;
    for (var pi = 0; pi < probes.length && runOn; pi++) {
      for (var di = 0; di < 3 && runOn; di++) {
        var tt = [Math.min(0.02, reach / 4), reach / 2, reach][di];
        var q = add(V, add(probes[pi], mul(out, tt)));
        var inS = inside(soup, q);
        if (L.convex ? inS : !inS) runOn = false;
      }
    }
    var partners = [];
    if (!runOn) {
      enders.forEach(function (ot) {
        if (ot.owner === mine || ot.L.convex !== L.convex) return;
        var at = near(ot.L.p0, V) ? 0 : (near(ot.L.p1, V) ? 1 : -1);
        if (at < 0) return;
        var shares = samePlane(L.n1, L.p0, ot.L.n1, ot.L.p0) || samePlane(L.n1, L.p0, ot.L.n2, ot.L.p0) ||
                     samePlane(L.n2, L.p0, ot.L.n1, ot.L.p0) || samePlane(L.n2, L.p0, ot.L.n2, ot.L.p0);
        if (!shares) return;
        var b = at === 0 ? ot.L.dir : mul(ot.L.dir, -1);     // along the other line, away from V
        if (dot(b, inn) > 0.9999) return;
        partners.push(sub(inn, b));
      });
    }
    /* STOPPED BY A WALL. A rim that ends where a wall rises across it (a concave line
       of the piece meets it at V) is cut on that wall's plane, not square to itself:
       against a wall that crosses the rim at a slant a square end stops short on one
       side and leaves the round's own end face standing as a small shoulder. A wall
       square to the rim is the square end it always was. */
    if (!runOn && !partners.length && L.convex && lines) {
      lines.forEach(function (W) {
        if (W.curve || W.convex || W === L || (!near(W.p0, V) && !near(W.p1, V))) return;
        [W.n1, W.n2].forEach(function (n) {
          if (samePlane(n, V, L.n1, V) || samePlane(n, V, L.n2, V) || dot(out, n) > -0.2 || dot(out, n) < -0.9999) return;
          for (var i = 0; i < partners.length; i++) if (dot(partners[i], n) > 0.99999) return;
          partners.push(n);
        });
      });
      if (partners.length) build.ends.wall = (build.ends.wall || 0) + 1;
    }
    if (runOn) build.ends.run++; else if (partners.length) build.ends.mitre++; else build.ends.square++;
    return rel.map(function (p) {
      if (runOn) return reach;
      if (!partners.length) return 0;
      // as far past V as the mitre planes allow, never past `reach`:
      // keep dot(p + out * a, w) >= 0
      var lim = reach;
      partners.forEach(function (w) {
        var dw = dot(out, w);
        if (Math.abs(dw) < 1e-9) return;
        lim = Math.min(lim, -dot(p, w) / dw);
      });
      return lim;
    });
  }

  /* ---------------------------------------------------------------
     THE SECTION OF A SWEEP: the round's profile across a run at one point V,
     in the plane square to the run there (tangent t).

     Along a run the faces are not flat: one of them may be an existing round,
     or step by a hair where two bodies were joined. So the profile is not laid
     out from the face planes; each side is MEASURED - rays dropped on the piece
     across the run trace what is really there - and the circle of radius R is
     settled against both traces. Its two touch points are then on the piece,
     on a curved face as well as a flat one, which is what lets a new round run
     into an old one with no ledge.

     -> { pts: profile points (absolute), d, e } or null when no circle fits.
     --------------------------------------------------------------- */
  var SEC_K = 8;
  function closestOnPath(P, pts) {
    var best = null, bd = Infinity, bi = 0;
    for (var i = 0; i + 1 < pts.length; i++) {
      var a = pts[i], ab = sub(pts[i + 1], a), l2 = dot(ab, ab);
      var f = l2 > 1e-18 ? Math.max(0, Math.min(1, dot(sub(P, a), ab) / l2)) : 0;
      var c = add(a, mul(ab, f)), dd = len(sub(P, c));
      if (dd < bd) { bd = dd; best = c; bi = i; }
    }
    return { p: best, d: bd, i: bi };
  }
  function inPoly2(x, y, poly) {
    var inn = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var a = poly[i], b = poly[j];
      if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) inn = !inn;
    }
    return inn;
  }
  function section(soup, V, Vm, t, nA, uA, nB, uB, R, mode, kArc, e0) {
    var sq = function (n) { return norm(sub(n, mul(t, dot(n, t)))); };
    nA = sq(nA); nB = sq(nB);
    var xA = cross(nA, t); if (dot(xA, uA) < 0) xA = mul(xA, -1);
    var xB = cross(nB, t); if (dot(xB, uB) < 0) xB = mul(xB, -1);
    uA = xA; uB = xB;
    var phi = Math.acos(Math.max(-1, Math.min(1, dot(uA, uB))));
    if (!(phi > 0.05 && phi < Math.PI - 0.05)) return null;
    var half = phi / 2, d = R / Math.tan(half), bis = norm(add(uA, uB));
    var smax = 2 * d + 0.1, h = 0.05 + 0.25 * R;
    var trace = function (u, n) {
      var pts = [[0, 0, 0]];
      for (var k = 1; k <= SEC_K; k++) {
        var s = k * smax / SEC_K, rel = add(mul(u, s), mul(n, h));
        var hit = nearestHit(soup, add(Vm, rel), mul(n, -1));
        if (!(hit <= h + smax)) break;
        pts.push(sub(rel, mul(n, hit)));
      }
      return pts.length >= 3 ? pts : [[0, 0, 0], mul(u, smax)];
    };
    var cA = trace(uA, nA), cB = trace(uB, nB);
    var O = mul(bis, R / Math.sin(half)), fa = null, fb = null;
    for (var it = 0; it < 200; it++) {
      fa = closestOnPath(O, cA);
      if (fa.d > 1e-9) O = add(fa.p, mul(sub(O, fa.p), R / fa.d));
      fb = closestOnPath(O, cB);
      if (fb.d > 1e-9) O = add(fb.p, mul(sub(O, fb.p), R / fb.d));
      if (Math.abs(fa.d - R) < 1e-7 && Math.abs(fb.d - R) < 1e-7) break;
    }
    fa = closestOnPath(O, cA); fb = closestOnPath(O, cB);
    var T1 = fa.p, T2 = fb.p;
    var settled = Math.abs(fa.d - R) < 1e-4 * Math.max(1, R) && Math.abs(fb.d - R) < 1e-4 * Math.max(1, R) &&
                  len(T1) > 1e-6 && len(T2) > 1e-6 && dot(O, bis) > 0;
    if (!settled) {                       // the planes at V, as a lone line is laid out
      T1 = mul(uA, d); T2 = mul(uB, d); O = mul(bis, R / Math.sin(half));
      cA = [[0, 0, 0], T1]; cB = [[0, 0, 0], T2]; fa = { i: 0 }; fb = { i: 0 };
    }
    var a0 = sub(T1, O), a1 = sub(T2, O), r1 = norm(a0), r2 = norm(a1);
    var arc = [];
    if (mode !== 'chamfer') {
      var ang = Math.acos(Math.max(-1, Math.min(1, dot(r1, r2))));
      if (!(ang > 1e-4)) return null;
      var sn = Math.sin(ang);
      for (var i = 1; i < kArc; i++) {
        var f = i / kArc;
        arc.push(add(O, add(mul(a0, Math.sin((1 - f) * ang) / sn), mul(a1, Math.sin(f * ang) / sn))));
      }
    }
    var to2 = function (p) { return [dot(p, uA), dot(p, nA)]; };
    var e = e0, pts = null;
    for (var grow = 0; grow < 5; grow++, e *= 2) {
      var o1 = add(T1, mul(r1, e)), o2 = add(T2, mul(r2, e));
      var k1 = cross(t, r1), k2 = cross(t, r2), w = sub(o2, o1), c = dot(k1, k2), det = c * c - 1;
      var apex;
      if (Math.abs(det) > 1e-6) {
        var be = (dot(w, k2) - c * dot(w, k1)) / det;
        apex = add(o1, mul(k1, dot(w, k1) + c * be));
      }
      if (!apex || len(apex) > 4 * (len(T1) + len(T2) + e) || dot(apex, bis) > 0) apex = mul(bis, -e / Math.sin(half));
      pts = [apex, o1, T1].concat(arc, [T2, o2]);
      var poly = pts.map(to2), okIn = true;
      var test = [[0, 0, 0]].concat(cA.slice(1, fa.i + 1), cB.slice(1, fb.i + 1));
      for (var q = 0; q < test.length && okIn; q++) { var p2 = to2(test[q]); okIn = inPoly2(p2[0], p2[1], poly); }
      if (okIn) break;
    }
    return { pts: pts.map(function (p) { return add(V, p); }), d: Math.max(len(T1), len(T2)), e: e };
  }

  /* Sections joined into one solid: a quad between each pair of matching points, a cap on
     each end (none when the run goes round in a ring). */
  function loftSoup(S, closed) {
    var n = S[0].length, out = [];
    var tri = function (a, b, c) { out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); };
    var M = closed ? S.length : S.length - 1;
    for (var j = 0; j < M; j++) {
      var A = S[j], B = S[(j + 1) % S.length];
      for (var i = 0; i < n; i++) {
        var k = (i + 1) % n;
        tri(A[i], A[k], B[k]); tri(A[i], B[k], B[i]);
      }
    }
    if (!closed) {
      var F = S[0], Lst = S[S.length - 1];
      for (i = 1; i < n - 1; i++) { tri(F[0], F[i + 1], F[i]); tri(Lst[0], Lst[i], Lst[i + 1]); }
    }
    var soup = new Float32Array(out);
    if (volume(soup) < 0) flip(soup);
    return soup;
  }

  /* ---------------------------------------------------------------
     THE SWEEP: one tool for picked pieces that follow one another in a run.
     A section at every joint (and at each end, which is treated as a lone
     line's end is: run on, mitre or square), joined in order. Where the round's
     setback is more than the rim's own bend can take, the sections cross; R is
     brought down until they do not, and the status says so.
     --------------------------------------------------------------- */
  function sweepTool(soup, lines, path, enders, build) {
    var mem = path.members, N = mem.length, closed = path.closed;
    mem.forEach(function (m, k) {
      var L = m.L, sw = false;
      if (k > 0) { var pv = mem[k - 1]; sw = dot(pv.nA, L.n2) + dot(pv.nB, L.n1) > dot(pv.nA, L.n1) + dot(pv.nB, L.n2); }
      m.d = m.rev ? mul(L.dir, -1) : L.dir;
      m.a = m.rev ? L.p1 : L.p0; m.b = m.rev ? L.p0 : L.p1;
      m.nA = sw ? L.n2 : L.n1; m.nB = sw ? L.n1 : L.n2; m.uA = sw ? L.u2 : L.u1; m.uB = sw ? L.u1 : L.u2;
    });
    var kArc = 2;
    mem.forEach(function (m) { kArc = Math.max(kArc, Math.ceil(NA_ROUND * (Math.PI - m.L.phi) / (Math.PI / 2))); });
    var R = path.R;
    mem.forEach(function (m) { if (m.L.facetOf == null && m.L.len > 1) R = Math.min(R, fitR(soup, m.L, path.R)); });
    var joint = function (pv, nx, R, e0) {
      var V = mul(add(pv.b, nx.a), 0.5), t = norm(add(pv.d, nx.d));
      return { V: V, sec: section(soup, V, V, t, add(pv.nA, nx.nA), add(pv.uA, nx.uA), add(pv.nB, nx.nB), add(pv.uB, nx.uB), R, path.mode, kArc, e0) };
    };
    var tip = function (m, atEnd, R, e0) {
      var V = atEnd ? m.b : m.a, back = Math.min(0.05, m.L.len * 0.25);
      var Vm = add(V, mul(m.d, atEnd ? -back : back));
      return { V: V, sec: section(soup, V, Vm, m.d, m.nA, m.uA, m.nB, m.uB, R, path.mode, kArc, e0) };
    };
    for (var attempt = 0; attempt < 12; attempt++, R *= 0.8) {
      if (!(R > 1e-4)) break;
      var e0 = Math.max(0.02, Math.min(0.2, R * 0.1)) + 0.02;
      var J = [], k;
      if (closed) { for (k = 0; k < N; k++) J.push(joint(mem[(k + N - 1) % N], mem[k], R, e0)); }
      else {
        J.push(tip(mem[0], false, R, e0));
        for (k = 1; k < N; k++) J.push(joint(mem[k - 1], mem[k], R, e0));
        J.push(tip(mem[N - 1], true, R, e0));
      }
      var ok = J.every(function (j) { return !!j.sec; });
      // every point moves forward from one section to the next, or the tool folds over itself
      for (k = 0; ok && k < (closed ? J.length : J.length - 1); k++) {
        var A = J[k], B = J[(k + 1) % J.length], fw = norm(sub(B.V, A.V));
        for (var i = 0; ok && i < A.sec.pts.length; i++) ok = dot(sub(B.sec.pts[i], A.sec.pts[i]), fw) > 1e-6;
      }
      if (!ok) continue;
      var S = J.map(function (j) { return j.sec.pts; });
      if (!closed) {
        [0, 1].forEach(function (far) {
          var m = far ? mem[N - 1] : mem[0], j = far ? J[J.length - 1] : J[0];
          var end = far ? (m.rev ? 0 : 1) : (m.rev ? 1 : 0);
          var out = end ? m.L.dir : mul(m.L.dir, -1);
          var rel = j.sec.pts.map(function (p) { return sub(p, j.V); });
          var reach = (j.sec.d + 2 * j.sec.e) * 1.5 + 0.2;
          var past = endPast(soup, m.L, end, rel, j.sec.d, reach, path, enders, build, lines);
          var nb = far ? S[S.length - 2] : S[1];
          S[far ? S.length - 1 : 0] = j.sec.pts.map(function (p, i) {
            var q = add(p, mul(out, past[i]));
            // a mitre can pull a point back past the next section: it stops a hair short of it
            var lead = dot(sub(q, nb[i]), out);
            return lead < 1e-4 ? add(q, mul(out, 1e-4 - lead)) : q;
          });
        });
      }
      path.Rused = R;
      return loftSoup(S, closed);
    }
    path.Rused = 0;
    return null;
  }

  /* ---------------------------------------------------------------
     The tools: one prism per picked line, one sweep per run of picked pieces
     specs: [{ id, R, mode }]  ->  { cuts: [soup], fills: [soup], build }
     --------------------------------------------------------------- */
  function edgeTools(soup, lines, specs) {
    var byId = new Map();
    lines.forEach(function (l) { byId.set(l.id, l); });
    var chains = lines.chains || [];
    var build = { requested: specs.length, edges: 0, clamped: [], convex: 0, concave: 0, sweeps: 0, tied: 0,
                  ends: { run: 0, mitre: 0, square: 0 } };
    // what each line is asked to take: a picked line itself, or every facet of a picked curve
    var cover = new Map(), taken = [];
    specs.forEach(function (s) {
      var L = byId.get(s.id);
      if (!L || !(s.R > 0)) return;
      var c = { R: s.R, mode: s.mode === 'chamfer' ? 'chamfer' : 'fillet', spec: s.id };
      taken.push({ id: s.id, R: s.R, mode: c.mode, L: L });
      (L.curve ? L.members : [L.id]).forEach(function (id) { cover.set(id, c); });
    });
    build.edges = taken.length;
    // THE TIE-IN: a curve between two picked pieces of its run, at one R, goes with them
    lines.forEach(function (C) {
      if (!C.curve || C.closed || C.members.some(function (id) { return cover.has(id); })) return;
      var mem = chains[C.chain].members, N = mem.length, bi = C.from - 1, ai = C.from + C.count;
      if (chains[C.chain].closed) { bi = (bi + N) % N; ai = ai % N; } else if (bi < 0 || ai >= N) return;
      var cb = cover.get(mem[bi].id), ca = cover.get(mem[ai].id);
      if (!cb || !ca || cb.R !== ca.R || cb.mode !== ca.mode) return;
      var c = { R: cb.R, mode: cb.mode, spec: cb.spec, tie: true };
      C.members.forEach(function (id) { cover.set(id, c); });
      build.tied++;
    });
    // runs of covered pieces at one R -> sweeps; everything else is a lone line
    var picked = [], paths = [], inPath = new Set();
    chains.forEach(function (ch) {
      var mem = ch.members, N = mem.length;
      var same = function (i, j) {
        var a = cover.get(mem[i].id), b = cover.get(mem[j].id);
        return !!a && !!b && a.R === b.R && a.mode === b.mode;
      };
      var start = 0;
      if (ch.closed) {
        while (start < N && same((start + N - 1) % N, start)) start++;
        if (start === N) {
          if (N >= 2) paths.push({ members: mem.map(function (m) { return { L: byId.get(m.id), rev: m.rev }; }), closed: true,
                                   R: cover.get(mem[0].id).R, mode: cover.get(mem[0].id).mode });
          mem.forEach(function (m) { inPath.add(m.id); });
          return;
        }
      }
      var k = 0;
      while (k < N) {
        var at = (start + k) % N;
        if (!cover.has(mem[at].id)) { k++; continue; }
        var run = [at]; k++;
        while (k < N && same(run[run.length - 1], (start + k) % N) && (ch.closed || (start + k) % N > run[run.length - 1])) { run.push((start + k) % N); k++; }
        if (run.length < 2) continue;
        var c = cover.get(mem[run[0]].id);
        paths.push({ members: run.map(function (ix) { return { L: byId.get(mem[ix].id), rev: mem[ix].rev }; }), closed: false, R: c.R, mode: c.mode });
        run.forEach(function (ix) { inPath.add(mem[ix].id); });
      }
    });
    cover.forEach(function (c, id) {
      if (inPath.has(id)) return;
      picked.push({ L: byId.get(id), R: c.R, mode: c.mode, id: id });
    });
    var enders = [];
    picked.forEach(function (pk) { enders.push({ L: pk.L, owner: pk }); });
    paths.forEach(function (pa) { pa.members.forEach(function (m) { enders.push({ L: m.L, owner: pa }); }); });
    // the fit: half the width across each face, measured from the line's middle - half,
    // so the edge on the far side of a thin wall can still take as much
    picked.forEach(function (pk) { pk.Rused = fitR(soup, pk.L, pk.R); });
    var cuts = [], fills = [];
    picked.forEach(function (pk) {
      var L = pk.L;
      if (!(pk.Rused > 1e-4)) return;
      var e = Math.max(0.02, Math.min(0.2, pk.Rused * 0.1));
      var pr = profile(L, pk.Rused, pk.mode, e);
      var pts = pr.pts, reach = pr.extent * 1.5 + 0.2;
      var p0 = endPast(soup, L, 0, pts, pr.d, reach, pk, enders, build, lines);
      var p1 = endPast(soup, L, 1, pts, pr.d, reach, pk, enders, build, lines);
      var t0 = p0.map(function (a) { return -a; }), t1 = p1.map(function (a) { return L.len + a; });
      for (var i = 0; i < pts.length; i++) if (t1[i] - t0[i] < 1e-4) t1[i] = t0[i] + 1e-4;
      var prism = prismSoup(L.p0, L.dir, pts, t0, t1);
      if (L.convex) { cuts.push(prism); build.convex++; } else { fills.push(prism); build.concave++; }
      pk.d = pr.d;
    });
    paths.forEach(function (pa) {
      var tool = sweepTool(soup, lines, pa, enders, build);
      if (!tool) return;
      build.sweeps++;
      if (pa.members[0].L.convex) { cuts.push(tool); build.convex++; } else { fills.push(tool); build.concave++; }
    });
    // what each asked edge got: its own line's fit, or its sweep's
    var used = new Map();
    picked.forEach(function (pk) { used.set(pk.id, pk.Rused); });
    paths.forEach(function (pa) { pa.members.forEach(function (m) { used.set(m.L.id, pa.Rused); }); });
    build.perEdge = taken.map(function (tk) {
      var got = Infinity;
      (tk.L.curve ? tk.L.members : [tk.id]).forEach(function (id) { if (used.has(id)) got = Math.min(got, used.get(id)); });
      if (!isFinite(got)) got = 0;
      if (got < tk.R - 1e-6) build.clamped.push({ id: tk.id, asked: tk.R, got: got });
      return { id: tk.id, R: tk.R, Rused: got, convex: tk.L.convex, mode: tk.mode };
    });
    return { cuts: cuts, fills: fills, build: build };
  }

  /* Planes of a soup, for telling a face the fill made from one the piece had. */
  function planeSet(soup) {
    var out = [], n = (soup.length / 9) | 0;
    for (var t = 0; t < n; t++) {
      var o = t * 9, a = [soup[o], soup[o + 1], soup[o + 2]];
      var nn = cross(sub([soup[o + 3], soup[o + 4], soup[o + 5]], a), sub([soup[o + 6], soup[o + 7], soup[o + 8]], a));
      var l = len(nn);
      if (l < 1e-12) continue;
      nn = mul(nn, 1 / l);
      var d = dot(nn, a), seen = false;
      for (var i = 0; i < out.length && !seen; i++) if (dot(out[i].n, nn) > 0.99999 && Math.abs(out[i].d - d) < 1e-3) seen = true;
      if (!seen) out.push({ n: nn, d: d });
    }
    return out;
  }
  function hasPlane(set, n, p) {
    var d = dot(n, p);
    for (var i = 0; i < set.length; i++) if (dot(set[i].n, n) > 0.99999 && Math.abs(set[i].d - d) < 1e-3) return true;
    return false;
  }
  function onLine(A, B) {          // B lies along A (same line, same two planes) and overlaps it
    if (A.convex !== B.convex || Math.abs(dot(A.dir, B.dir)) < 0.99999) return false;
    var pl = function (n, p, L) { return samePlane(n, p, L.n1, L.p0) || samePlane(n, p, L.n2, L.p0); };
    if (!pl(A.n1, A.p0, B) || !pl(A.n2, A.p0, B)) return false;
    var off = sub(B.p0, A.p0), perp = sub(off, mul(A.dir, dot(off, A.dir)));
    if (len(perp) > 1e-3) return false;
    var s0 = dot(sub(B.p0, A.p0), A.dir), s1 = dot(sub(B.p1, A.p0), A.dir);
    return Math.max(s0, s1) > 1e-3 && Math.min(s0, s1) < A.len - 1e-3;
  }

  /* The whole job: specs [{ id, R, mode }] on the lines of `soup`, through a
     boolean pair (async, { ok, soup, reason }). -> Promise { ok, soup, build, reason }

     Fills go first. Where a picked rim runs into a fillet that was just added
     (the rims of a notch meeting its rounded inside corner), the rim is read
     again off the filled piece and carried round the fillet's curve, so the
     fillet's end is rounded with it instead of standing proud as a fin. */
  function runOnce(soup, specs, union, subtract, opts) {
    opts = opts || {};
    var lines = opts.lines || findLines(soup);
    var tools = edgeTools(soup, lines, specs);
    var build = tools.build;
    var seq = function (work, list, op) {
      var i = 0;
      var step = function (w) {
        if (i >= list.length) return Promise.resolve({ ok: true, soup: w });
        var tool = list[i++];
        return Promise.resolve(op(w, tool)).then(function (r) {
          if (!r || !r.ok) return { ok: false, reason: (r && r.reason) || 'the boolean refused' };
          return step(r.soup);
        });
      };
      return step(work);
    };
    // all the tools of one kind are made one solid first, then applied once: two prisms that
    // meet on a mitre share a face, and taken one at a time they would leave that face behind
    // as a sheet of zero thickness
    var once = function (work, list, op) {
      if (!list.length) return Promise.resolve({ ok: true, soup: work });
      return seq(list[0], list.slice(1), union).then(function (m) {
        if (!m.ok) return m;
        return Promise.resolve(op(work, m.soup)).then(function (r) {
          return (r && r.ok) ? r : { ok: false, reason: (r && r.reason) || 'the boolean refused' };
        });
      });
    };
    if (!tools.fills.length || !tools.cuts.length) {
      return once(soup, tools.fills, union).then(function (r) {
        if (!r.ok) return { ok: false, reason: r.reason, build: build };
        return once(r.soup, tools.cuts, subtract).then(function (r2) {
          return r2.ok ? { ok: true, soup: r2.soup, build: build } : { ok: false, reason: r2.reason, build: build };
        });
      });
    }
    var byId = new Map();
    lines.forEach(function (l) { byId.set(l.id, l); });
    var before = planeSet(soup);
    return once(soup, tools.fills, union).then(function (r) {
      if (!r.ok) return { ok: false, reason: r.reason, build: build };
      var filled = tidy(r.soup), lines2 = findLines(filled), specs2 = [], taken = new Set();
      var take = function (L2, sp) {
        if (taken.has(L2.id)) return;
        taken.add(L2.id);
        specs2.push({ id: L2.id, R: sp.R, mode: sp.mode });
      };
      var seeds = [];
      specs.forEach(function (sp) {
        var L = byId.get(sp.id);
        if (!L || !L.convex) return;
        if (L.curve) {
          // the same curve on the filled piece, or failing that whatever is left of its facets
          var hit = false;
          lines2.forEach(function (L2) {
            if (!L2.curve || !L2.convex || Math.abs(L2.len - L.len) > 1e-2) return;
            if ((near(L2.p0, L.p0) && near(L2.p1, L.p1)) || (near(L2.p0, L.p1) && near(L2.p1, L.p0))) { take(L2, sp); hit = true; }
          });
          if (!hit) L.members.forEach(function (id) {
            var M = byId.get(id);
            lines2.forEach(function (L2) { if (!L2.curve && onLine(M, L2)) take(L2, sp); });
          });
          return;
        }
        lines2.forEach(function (L2) { if (!L2.curve && onLine(L, L2)) { take(L2, sp); seeds.push({ L: L2, sp: sp }); } });
      });
      // carry each rim on round a fillet: convex lines on one of its faces, the other face new
      var carried = 0;
      while (seeds.length) {
        var sd = seeds.pop();
        [sd.L.p0, sd.L.p1].forEach(function (V) {
          lines2.forEach(function (L2) {
            if (taken.has(L2.id) || !L2.convex || L2.curve) return;
            if (!near(L2.p0, V) && !near(L2.p1, V)) return;
            var shared = samePlane(L2.n1, L2.p0, sd.L.n1, sd.L.p0) || samePlane(L2.n1, L2.p0, sd.L.n2, sd.L.p0) ? 1 :
                         (samePlane(L2.n2, L2.p0, sd.L.n1, sd.L.p0) || samePlane(L2.n2, L2.p0, sd.L.n2, sd.L.p0) ? 2 : 0);
            if (!shared) return;
            var other = shared === 1 ? L2.n2 : L2.n1;
            if (hasPlane(before, other, L2.p0)) return;      // that face was the piece's own: not a fillet's
            take(L2, sd.sp); carried++;
            seeds.push({ L: L2, sp: sd.sp });
          });
        });
      }
      build.carried = carried;
      var t2 = edgeTools(filled, lines2, specs2);
      build.ends = t2.build.ends;
      return once(filled, t2.cuts, subtract).then(function (r2) {
        return r2.ok ? { ok: true, soup: r2.soup, build: build } : { ok: false, reason: r2.reason, build: build };
      });
    });
  }

  /* Open and over-shared edges on the seal test's weld grid (nsoSealScore's count). */
  function seal(soup) {
    var q = WELD, use = new Map();
    var vk = function (i) { return Math.round(soup[i] * q) + '|' + Math.round(soup[i + 1] * q) + '|' + Math.round(soup[i + 2] * q); };
    for (var t = 0; t + 8 < soup.length; t += 9) {
      var K = [vk(t), vk(t + 3), vk(t + 6)];
      for (var e = 0; e < 3; e++) {
        var a = K[e], b = K[(e + 1) % 3];
        if (a === b) continue;
        var k = a < b ? a + '~' + b : b + '~' + a;
        use.set(k, (use.get(k) || 0) + 1);
      }
    }
    var open = 0, nm = 0;
    use.forEach(function (c) { if (c % 2) open++; if (c > 2) nm++; });
    return { open: open, nm: nm };
  }

  /* The kernel's answer on the seal test's grid. Where a tool's face passes exactly through a
     corner of the piece the kernel can hand back two copies of that corner a rounding error
     apart, joined by a needle triangle of no area. Snapped to the grid the copies are one point
     and the needle has two equal corners: it is dropped, and what is left is the skin. */
  function tidy(soup) {
    var out = new Float32Array(soup.length), w = 0;
    for (var t = 0; t + 8 < soup.length; t += 9) {
      var k = [];
      for (var c = 0; c < 3; c++) {
        var x = Math.round(soup[t + c * 3] * WELD), y = Math.round(soup[t + c * 3 + 1] * WELD), z = Math.round(soup[t + c * 3 + 2] * WELD);
        k.push([x, y, z]);
      }
      var eq = function (a, b) { return a[0] === b[0] && a[1] === b[1] && a[2] === b[2]; };
      if (eq(k[0], k[1]) || eq(k[1], k[2]) || eq(k[0], k[2])) continue;
      for (c = 0; c < 3; c++) for (var j = 0; j < 3; j++) out[w++] = k[c][j] / WELD;
    }
    return out.slice(0, w);
  }

  /* runOnce, and again a hair smaller when it does not come out sealed. Two rounds that
     happen to meet exactly on a corner of the piece touch there along a line or a point -
     solid, but not a clean skin - and a radius a fraction smaller pulls them apart. */
  function run(soup, specs, union, subtract, opts) {
    var base = seal(soup), tries = [1, 0.995, 0.98, 0.95], i = 0, first = null;
    var next = function () {
      var k = tries[i++];
      var sp = specs.map(function (s) { return { id: s.id, R: s.R * k, mode: s.mode }; });
      return runOnce(soup, sp, union, subtract, opts).then(function (r) {
        if (r.ok) {
          r.soup = tidy(r.soup);
          var sc = seal(r.soup);
          r.build.sealed = sc.open <= base.open && sc.nm <= base.nm;
          r.build.shrunk = k;
          if (!first) first = r;
          if (r.build.sealed) return r;
        }
        if (i < tries.length) return next();
        return first || r;
      });
    };
    return next();
  }

  var api = { lines: findLines, tools: edgeTools, run: run, seal: seal, tidy: tidy, inside: inside, FEATURE_DEG: FEATURE_DEG };
  root.NSO_MeshEdges = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
