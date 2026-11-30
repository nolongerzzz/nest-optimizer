/* nso_foam_gun.js - the GUN: point at a gap, spray, it fills from plate to face.

   Loads as a classic script (window.NSO_FoamGun) and as a Node module
   (require('../nso_foam_gun.js')). No DOM, no Three.js, no app state. A mesh is
   the app's raw soup (9 numbers per triangle, millimetres). docs/FOAM-GUN.md.

   ---------------------------------------------------------------------------
   WHAT IT IS
   ---------------------------------------------------------------------------
   A spray-foam gun, no box. The click's ray goes into a gap - a slot, a crack,
   a notch, the space between two welded parts - and meets the gap's wall. Just
   short of that hit, in the air the ray came through, is the SEED. The gun
   fills the gap the seed is in, layer by layer along the plate's vertical
   (`up`), down to the plate (or the gap's floor) and up to the face (or the
   gap's ceiling). A gap that opens to the side is filled out to the piece's
   outer surface: its mouth is closed across.

   It is the forgiving tool. foamBox (nso_foam.js) is exact and refuses what it
   cannot do exactly; the gun works on the pieces welds and unions leave - float
   noise on a flat face, needle triangles, a wall pinched to nothing. It does not
   promise that faces it did not reach come back bit for bit: the foam is
   unioned into the piece by the boolean kernel (manifold-3d, nso_csg.js), which
   lays the mesh again where they meet. What it does promise: the result is one
   closed 2-manifold the kernel built, nothing added outside the piece's own
   outline (the closed mouth aside), and the volume it says it added.

   ---------------------------------------------------------------------------
   THE MODEL
   ---------------------------------------------------------------------------
   frame    up becomes +Z. Unposed, up is raw +Z.
   section  the piece cut at a height (Manifold.slice): its material, 2D.
   gaps     at a height: the empty space the section's outline holds - the holes
            in it - after the outline is CLOSED by a radius r (grown by r, shrunk
            by r): a mouth narrower than 2r is shut, a wider one is not. r is the
            smallest of R_LADDER that puts the seed in a gap at least
            POCKET_MIN x r^2 in area (closing also rounds every inside corner by
            r; a corner is not a gap), read at the seed's height, then held for
            every height. r = 0 is a gap closed all round
            (a slot); a notch takes the r its mouth needs. Past the ladder's top
            (or a quarter of the piece's smaller width) the seed is in open air
            and the gun says so.
   slabs    the piece's height cut at every height a corner of it lies on (heights
            within 1e-4 mm of each other are one, the weld radius), and no slab
            taller than STEP. A slab's gap is read at its middle height: exact for
            walls that stand straight up, as a weld of plates' do; a slanted wall
            is followed in steps of STEP.
   pocket   the gap the seed is in, in its slab; then, slab by slab up and down,
            the gaps of the next slab that overlap the pocket so far. It ends
            where a slab has none (the gap's ceiling or floor, in material) or at
            the piece's end (the face, or the plate).
   foam     each slab's pocket, grown 0.03 mm into the walls (and no further out
            than the closed outline), stood up its slab's height. At the plate
            and the face it overshoots by 0.05 mm and the result is trimmed back
            to the piece's own end height: a flat face spread over float noise
            then never leaves a hair-thin tunnel along the foam's edge.
   amount   0..100: the foam rises from the pocket's bottom; at `amount` it is
            cut flat at that fraction of the pocket's height.

   ---------------------------------------------------------------------------
   API
   ---------------------------------------------------------------------------
   spray(piece, aim, opts) -> Promise of { ok, changed, mesh, foam, up, addedVolume, level,
                                          span, reachesPlate, reachesFace, bridge,
                                          slabs, reason, kind }
       piece { rawTris }   the soup in raw axes
       aim   { point, dir, reach } the click's hit on the piece and the ray's
                            direction, both raw; reach (mm, default 0.05): a gap
                            this near the seed counts as aimed at - a hairline
                            slit is narrower than the seed's step off the wall
       opts  { up, amount (default 100), wasm (manifold-3d, else NSO_CSG.load()),
               preview (default true: also hand back `foam`, the foam alone, raw),
               skipList (paint: a painted face the foam would reach stands it
               down), timings }
       kind: 'set' | 'air' | 'notSolid' | 'painted' | 'kernel' | 'nothing'
   pocket(piece, aim, opts) -> Promise of the same reading without building the
       foam: { ok, span, reachesPlate, reachesFace, bridge, slabs, reason }
   probe(piece, aim, opts)  -> Promise of { ok, kind, reason, bridge }: is the aim
       in a gap? Only the seed's slab is read - quick enough for a hover.
   prepare(piece, opts)     -> Promise of { ok, reason }: read the piece now.
   forget()                 drop the piece kept from the last call.
   The piece last read (the kernel's solid, its slab cuts and sections) is kept
   while the same soup and `up` come back, so a probe and the spray after it,
   and sprays on one piece, read it once.

   Refusals follow the house contract: ok false, a reason in plain words, `mesh`
   the ORIGINAL soup.
*/
(function (root) {
  'use strict';

  var EPS_SEED = 0.02;        // mm: the seed is this far back along the ray from the hit
  var REACH = 0.05;           // mm: a gap this near the seed counts as aimed at (the page passes a few pixels' worth)
  var WELD = 1e-4;            // mm: the weld radius - heights this close are one
  var STEP = 0.5;             // mm: the tallest slab
  var GROW = 0.03;            // mm: the foam reaches this far into the walls it fills against
  var OVER = 0.05;            // mm: overshoot at the plate and the face, trimmed back
  var R_LADDER = [0, 0.005, 0.01, 0.02, 0.035, 0.05, 0.1, 0.2, 0.4, 0.8, 1.6, 3.2, 6.4];   // fine at the small end: a hairline slit a weld leaves needs its own r
  var MIN_AREA = 1e-6;        // mm^2: a gap smaller than this is no gap
  var FOAM_SIMPLIFY = 0.005;  // mm: the foam's outline - it reaches GROW into the walls, so this is plenty
  var SIMPLIFY = 1e-4;        // mm: a section's corners this close to a straight run are dropped
  var FLUSH = 2.5;            // a gap found at r is taken out to the outside with closings up to this x r ...
  var FLUSH_MAX = 0.1;        // up to this, a hairline's flare: the wider gap need only still be a pocket
  var FLUSH_REL = 4;          // past it, closings up to this x the r the gap was found at ...
  var FLUSH_GROW = 1.25;      // ... each growing the gap by no more than this: the mouth's own flare, not open air
  var POCKET_MIN = 8;         // a pocket behind a mouth of 2r holds at least this x r^2
  var PLATE_REACH = 0.5;      // mm: a gap whose bottom is this close to the plate, over air, drops to it

  function clock() { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(); }
  function lapper(tm) {
    var t0 = clock();
    return function (name) { if (!tm) return; var t1 = clock(); tm[name] = (tm[name] || 0) + (t1 - t0); t0 = t1; };
  }
  function f1(x) { return (Math.round(x * 10) / 10).toFixed(1); }
  function grouped(x) {
    var s = String(Math.round(x)), neg = s.charAt(0) === '-';
    if (neg) s = s.slice(1);
    for (var i = s.length - 3; i > 0; i -= 3) s = s.slice(0, i) + ',' + s.slice(i);
    return (neg ? '-' : '') + s;
  }
  function norm(a) { var l = Math.hypot(a[0], a[1], a[2]); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : null; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }

  /* A right-handed frame (e1, e2, n) with n = up; a raw axis gives a signed
     permutation, exact in floating point. */
  function frameFor(up) {
    var u = norm(up || [0, 0, 1]) || [0, 0, 1], k;
    for (k = 0; k < 3; k++) {
      if (Math.abs(u[k]) > 1 - 1e-9) {
        var n = [0, 0, 0]; n[k] = u[k] > 0 ? 1 : -1;
        var e1 = [0, 0, 0], e2;
        e1[(k + 1) % 3] = 1;
        e2 = cross(n, e1);
        return { e1: e1, e2: e2, n: n, identity: k === 2 && n[2] === 1 };
      }
    }
    var helper = Math.abs(u[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    var a = norm(cross(helper, u)), b = cross(u, a);
    return { e1: a, e2: b, n: u, identity: false };
  }
  function toF(F, p) {
    return [p[0] * F.e1[0] + p[1] * F.e1[1] + p[2] * F.e1[2],
            p[0] * F.e2[0] + p[1] * F.e2[1] + p[2] * F.e2[2],
            p[0] * F.n[0] + p[1] * F.n[1] + p[2] * F.n[2]];
  }
  function fromF(F, q) {
    return [q[0] * F.e1[0] + q[1] * F.e2[0] + q[2] * F.n[0],
            q[0] * F.e1[1] + q[1] * F.e2[1] + q[2] * F.n[1],
            q[0] * F.e1[2] + q[1] * F.e2[2] + q[2] * F.n[2]];
  }

  function wasmOf(opts) {
    if (opts && opts.wasm) return Promise.resolve(opts.wasm);
    var C = root && root.NSO_CSG;
    if (C && typeof C.load === 'function') return C.load();
    return Promise.reject(new Error('the boolean kernel (manifold-3d) is not loaded'));
  }

  function soupToManifold(W, soup, F) {
    var nt = Math.floor(soup.length / 9), vp = new Float32Array(nt * 9), tv = new Uint32Array(nt * 3), i;
    for (i = 0; i < nt * 3; i++) {
      var q = F.identity ? [soup[i * 3], soup[i * 3 + 1], soup[i * 3 + 2]] : toF(F, [soup[i * 3], soup[i * 3 + 1], soup[i * 3 + 2]]);
      vp[i * 3] = q[0]; vp[i * 3 + 1] = q[1]; vp[i * 3 + 2] = q[2]; tv[i] = i;
    }
    var mesh = new W.Mesh({ numProp: 3, vertProperties: vp, triVerts: tv });
    mesh.merge();
    return new W.Manifold(mesh);
  }
  function manifoldToSoup(m, F) {
    var mesh = m.getMesh(), tv = mesh.triVerts, vp = mesh.vertProperties, np = mesh.numProp || 3;
    var out = new Float32Array(tv.length * 3);
    for (var i = 0; i < tv.length; i++) {
      var o = tv[i] * np, q = [vp[o], vp[o + 1], vp[o + 2]];
      if (!F.identity) q = fromF(F, q);
      out[i * 3] = q[0]; out[i * 3 + 1] = q[1]; out[i * 3 + 2] = q[2];
    }
    /* Two of the kernel's corners can land on one float32 point: a triangle
       with a repeated corner has no area and joins nothing - it goes. */
    var keep = 0;
    for (var t = 0; t < out.length / 9; t++) {
      var o = t * 9, same = function (a, b) { return out[o + a] === out[o + b] && out[o + a + 1] === out[o + b + 1] && out[o + a + 2] === out[o + b + 2]; };
      if (same(0, 3) || same(3, 6) || same(0, 6)) continue;
      if (keep !== t) out.copyWithin(keep * 9, o, o + 9);
      keep++;
    }
    out = keep * 9 === out.length ? out : out.slice(0, keep * 9);
    return unNeedle(out);
  }

  /* Every directed edge once and its twin once, by exact corners. */
  function closedSoup(soup) {
    var key = new Map(), nv = 0, nt = soup.length / 9, ids = new Int32Array(nt * 3), i;
    for (i = 0; i < nt * 3; i++) {
      var k = soup[i * 3] + ',' + soup[i * 3 + 1] + ',' + soup[i * 3 + 2], id = key.get(k);
      if (id == null) { id = nv++; key.set(k, id); }
      ids[i] = id;
    }
    var dir = new Map();
    for (var t = 0; t < nt; t++) for (var c = 0; c < 3; c++) {
      var a = ids[t * 3 + c], b = ids[t * 3 + (c + 1) % 3], dk = a * nv + b;
      dir.set(dk, (dir.get(dk) || 0) + 1);
    }
    var open = 0, nm = 0;
    dir.forEach(function (n, dk) {
      var a = Math.floor(dk / nv), b = dk - a * nv, r = dir.get(b * nv + a) || 0;
      if (n > 1 || r > 1) nm++; else if (r !== 1) open++;
    });
    return { open: open, nm: nm, closed: !open && !nm };
  }

  /* A needle: three distinct corners in a line, no area (a T-junction the
     kernel's float32 corners leave). It goes, and the triangle across its long
     edge is split at its middle corner, so every edge still has its twin. */
  function unNeedle(soup) {
    function bad(s, o) {
      var ux = s[o + 3] - s[o], uy = s[o + 4] - s[o + 1], uz = s[o + 5] - s[o + 2];
      var vx = s[o + 6] - s[o], vy = s[o + 7] - s[o + 1], vz = s[o + 8] - s[o + 2];
      return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) < 1e-12;
    }
    var nt = soup.length / 9, any = false, t;
    for (t = 0; t < nt && !any; t++) if (bad(soup, t * 9)) any = true;
    if (!any) return soup;
    var tris = [];
    for (t = 0; t < nt; t++) tris.push(Array.prototype.slice.call(soup, t * 9, t * 9 + 9));
    var key = function (T, c) { return T[c * 3] + ',' + T[c * 3 + 1] + ',' + T[c * 3 + 2]; };
    var i;
    for (var guard = 0; guard < 64; guard++) {         // one needle a pass; a mesh has a handful
      var edge = new Map(), fixed = 0, c;
      for (i = 0; i < tris.length; i++) if (tris[i]) for (c = 0; c < 3; c++) edge.set(key(tris[i], c) + '|' + key(tris[i], (c + 1) % 3), i);
      for (i = 0; i < tris.length; i++) {
        var T = tris[i];
        if (!T || !bad(T, 0)) continue;
        /* the long edge u -> w and the middle corner v */
        var best = -1, bl = -1;
        for (c = 0; c < 3; c++) {
          var a = c, b = (c + 1) % 3, l = Math.hypot(T[b * 3] - T[a * 3], T[b * 3 + 1] - T[a * 3 + 1], T[b * 3 + 2] - T[a * 3 + 2]);
          if (l > bl) { bl = l; best = c; }
        }
        var u = best, w = (best + 1) % 3, v = (best + 2) % 3;
        var j = edge.get(key(T, w) + '|' + key(T, u));
        if (j == null || j === i || !tris[j]) continue;
        var N = tris[j], cu = -1;
        for (c = 0; c < 3; c++) if (key(N, c) === key(T, w) && key(N, (c + 1) % 3) === key(T, u)) cu = c;
        if (cu < 0) continue;
        var P = function (X, k) { return [X[k * 3], X[k * 3 + 1], X[k * 3 + 2]]; };
        var pw = P(N, cu), pu = P(N, (cu + 1) % 3), pd = P(N, (cu + 2) % 3), pv = P(T, v);
        tris[j] = pw.concat(pv, pd);
        tris.push(pv.concat(pu, pd));
        tris[i] = null;
        fixed++;
        break;                                         // edges changed: index again
      }
      if (!fixed) break;
    }
    var outT = [];
    for (i = 0; i < tris.length; i++) if (tris[i]) outT.push.apply(outT, tris[i]);
    return Float32Array.from(outT);
  }

  /* The slab cuts: the piece's corner heights, one per run within WELD (the
     run's most common height), and between two of them more cuts no more than
     STEP apart - but only where a slanted face spans them. Walls that stand
     straight up change nothing between corner heights, so a part made of
     them is read in a handful of slabs. */
  function slabCuts(m, zmin, zmax) {
    var mesh = m.getMesh(), vp = mesh.vertProperties, tv = mesh.triVerts, np = mesh.numProp || 3, n = vp.length / np;
    var zs = new Float64Array(n), i;
    for (i = 0; i < n; i++) zs[i] = vp[i * np + 2];
    zs.sort();
    var lv = [], s = 0;
    while (s < n) {
      var e = s + 1;
      while (e < n && zs[e] - zs[s] <= WELD) e++;
      var best = zs[s], bestN = 0, run = 0;
      for (var k = s; k < e; k++) {
        run = (k > s && zs[k] === zs[k - 1]) ? run + 1 : 1;
        if (run > bestN) { bestN = run; best = zs[k]; }
      }
      lv.push(best);
      s = e;
    }
    lv[0] = zmin; lv[lv.length - 1] = zmax;
    /* Slanted faces: neither standing up nor lying flat. */
    var spans = [];
    for (var t = 0; t < tv.length; t += 3) {
      var A = tv[t] * np, B = tv[t + 1] * np, C = tv[t + 2] * np;
      var ux = vp[B] - vp[A], uy = vp[B + 1] - vp[A + 1], uz = vp[B + 2] - vp[A + 2];
      var wx = vp[C] - vp[A], wy = vp[C + 1] - vp[A + 1], wz = vp[C + 2] - vp[A + 2];
      var nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx, nl = Math.hypot(nx, ny, nz);
      if (!(nl > 0)) continue;
      var c = Math.abs(nz) / nl;
      if (c < 1e-3 || c > 1 - 1e-6) continue;
      var lo = Math.min(vp[A + 2], vp[B + 2], vp[C + 2]), hi = Math.max(vp[A + 2], vp[B + 2], vp[C + 2]);
      if (hi - lo > WELD) spans.push(lo, hi);
    }
    var cuts = [lv[0]];
    for (i = 1; i < lv.length; i++) {
      var a = lv[i - 1], b = lv[i], kk = Math.ceil((b - a) / STEP - 1e-9);
      if (kk > 1) {
        var slanted = false;
        for (var q = 0; q < spans.length && !slanted; q += 2) if (spans[q] < b - WELD && spans[q + 1] > a + WELD) slanted = true;
        if (slanted) for (var r = 1; r < kk; r++) cuts.push(a + (b - a) * r / kk);
      }
      cuts.push(b);
    }
    return cuts;
  }

  /* The piece, read once and kept while it is the piece: the kernel's solid,
     its slab cuts and (as they are asked) its sections. A hover's probe and
     the spray that follows share it. A new soup (the piece after a spray, or
     another piece) or another `up` replaces it. */
  var CACHE = null;
  function forget() {
    if (!CACHE) return;
    if (CACHE.sec) for (var i = 0; i < CACHE.sec.length; i++) if (CACHE.sec[i]) CACHE.sec[i].delete();
    if (CACHE.secZ) CACHE.secZ.forEach(function (S) { S.delete(); });
    if (CACHE.gaps) CACHE.gaps.forEach(function (G) { G.held.delete(); G.gaps.forEach(function (g) { g.delete(); }); });
    if (CACHE.m) CACHE.m.delete();
    CACHE = null;
  }
  function pieceOf(W, soup, up, lap) {
    var key = (up || [0, 0, 1]).join(',');
    if (CACHE && CACHE.soup === soup && CACHE.upKey === key && CACHE.W === W) return CACHE;
    forget();
    var F = frameFor(up), m = soupToManifold(W, soup, F);
    if (lap) lap('kernelIn');
    if (m.status() !== 'NoError' || m.isEmpty()) {
      var st = m.status();
      m.delete();
      CACHE = { W: W, soup: soup, upKey: key, bad: 'the piece is not one closed solid the kernel can read (' + st + ') - Check & repair it first' };
      return CACHE;
    }
    var bb = m.boundingBox(), zmin = bb.min[2], zmax = bb.max[2], cuts = slabCuts(m, zmin, zmax);
    if (lap) lap('heights');
    CACHE = { W: W, soup: soup, upKey: key, F: F, m: m, zmin: zmin, zmax: zmax, cuts: cuts, nS: cuts.length - 1,
              w: Math.min(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1]), sec: new Array(cuts.length - 1) };
    return CACHE;
  }
  /* The section at any height z, simplified; kept (a slab's ends). */
  function sectionAtZ(P, z) {
    if (!P.secZ) P.secZ = new Map();
    var S = P.secZ.get(z);
    if (!S) { var S0 = P.m.slice(z); S = S0.simplify(SIMPLIFY); S0.delete(); P.secZ.set(z, S); }
    return S;
  }
  /* Slab j's section at its middle height, simplified; kept. */
  function sectionAt(P, j) {
    if (!P.sec[j]) {
      var S0 = P.m.slice((P.cuts[j] + P.cuts[j + 1]) / 2);
      P.sec[j] = S0.simplify(SIMPLIFY);
      S0.delete();
    }
    return P.sec[j];
  }

  function inRing(x, y, ring) {
    var c = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var a = ring[i], b = ring[j], ax = a[0] !== undefined ? a[0] : a.x, ay = a[1] !== undefined ? a[1] : a.y,
          bx = b[0] !== undefined ? b[0] : b.x, by = b[1] !== undefined ? b[1] : b.y;
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) c = !c;
    }
    return c;
  }
  /* Is (x, y) in a cross-section: inside an odd number of its contours. */
  function csHas(cs, x, y) {
    var polys = cs.toPolygons(), inside = false;
    for (var i = 0; i < polys.length; i++) if (inRing(x, y, polys[i])) inside = !inside;
    return inside;
  }
  function ringArea(r) {
    var a = 0;
    for (var i = 0, j = r.length - 1; i < r.length; j = i++) {
      var p = r[i], q = r[j], px = p[0] !== undefined ? p[0] : p.x, py = p[1] !== undefined ? p[1] : p.y,
          qx = q[0] !== undefined ? q[0] : q.x, qy = q[1] !== undefined ? q[1] : q.y;
      a += (qx - px) * (qy + py);
    }
    return a / 2;
  }

  /* The section's outline closed by r, its holes filled: the space the piece
     holds at this height, material and gaps together. */
  function heldAt(W, S, r) {
    var C = r > 0 ? S.offset(r, 'Round').offset(-r, 'Round') : S;
    var polys = C.toPolygons(), outer = [];
    for (var i = 0; i < polys.length; i++) if (ringArea(polys[i]) > 0) outer.push(polys[i]);
    var held = outer.length ? new W.CrossSection(outer, 'Positive') : emptyCS(W);
    if (C !== S) C.delete();
    return held;
  }

  /* One slab's gaps, from its section: { held, gaps: [CrossSection...] }. */
  function gapsAt(W, S, r) {
    var held = heldAt(W, S, r), cand = held.subtract(S), parts = cand.decompose(), gaps = [];
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].area() > MIN_AREA) gaps.push(parts[i]); else parts[i].delete();
    }
    cand.delete();
    return { held: held, gaps: gaps };
  }
  /* A slab's gaps at r, kept with the piece (key: the section's height and
     r), with each gap's box: read once however many gaps are read through
     it. The caller clones what it keeps and deletes nothing. */
  function gapsCached(W, P, S, key, r) {
    if (!P.gaps) P.gaps = new Map();
    var k = key + '|' + r, G = P.gaps.get(k);
    if (!G) {
      G = gapsAt(W, S, r);
      G.bb = G.gaps.map(function (g) { var b = g.bounds(); return [b.min[0], b.min[1], b.max[0], b.max[1]]; });
      P.gaps.set(k, G);
    }
    return G;
  }
  function bbOf(cs) { var b = cs.bounds(); return [b.min[0], b.min[1], b.max[0], b.max[1]]; }
  function bbApart(a, b) { return a[0] > b[2] + 1e-9 || b[0] > a[2] + 1e-9 || a[1] > b[3] + 1e-9 || b[1] > a[3] + 1e-9; }
  /* The cached gaps of G that overlap ref, cloned and unioned (null if none). */
  function overlapping(W, G, ref) {
    var rb = bbOf(ref), keep = [];
    for (var q = 0; q < G.gaps.length; q++) if (!bbApart(G.bb[q], rb) && overlaps(G.gaps[q], ref)) keep.push(G.gaps[q]);
    return keep.length ? unionAll(W, keep) : null;
  }
  function overlaps(a, b) {
    var x = a.intersect(b), ar = x.area();
    x.delete();
    return ar > MIN_AREA;
  }
  /* Same shape: their difference both ways is no more than a sliver the weld
     radius wide round the outline (its length taken as 10 x sqrt(area), a
     long thin gap's perimeter) - the same gap sliced at two heights differs by
     float noise, not by nothing. */
  function sameShape(a, b, width) {
    var tol = Math.max(MIN_AREA, 10 * (width || WELD) * Math.sqrt(Math.max(a.area(), b.area())));
    if (Math.abs(a.area() - b.area()) > tol) return false;
    var d1 = a.subtract(b), d2 = b.subtract(a), same = d1.area() < tol && d2.area() < tol;
    d1.delete(); d2.delete();
    return same;
  }
  /* An empty cross-section: the kernel's constructor throws on no polygons. */
  function emptyCS(W) { var q = W.CrossSection.square([1, 1]), e = q.subtract(q); q.delete(); return e; }
  function unionAll(W, list) {
    if (!list.length) return emptyCS(W);
    if (list.length === 1) return list[0].translate([0, 0]);
    return W.CrossSection.union(list);
  }

  function refusal(soup, kind, reason) {
    return { ok: false, changed: false, kind: kind, mesh: soup, addedVolume: 0, reason: reason };
  }

  /* The seed and its gap: the frame, the seed, its slab, the bridge radius
     and the seed's gap there. Cheap once the piece is read - the hover's probe.
     -> { ok, P, seed, js, r, first, held0 } or { ok: false, kind, reason } */
  function aimAt(W, soup, aim, opts, lap) {
    var P = pieceOf(W, soup, opts.up, lap);
    if (P.bad) return { ok: false, kind: 'notSolid', reason: P.bad };
    var d = norm(aim.dir || []), p = aim.point;
    /* A seed already in the gap (scan's, raw): taken as it is. */
    if (aim.seed) { p = aim.seed; d = [0, 0, 0]; }
    else if (!d || !p) return { ok: false, kind: 'air', reason: 'no aim - click on the piece, into a gap' };
    var reach = Math.max(0, +aim.reach || REACH);
    var sp = [p[0] - d[0] * EPS_SEED, p[1] - d[1] * EPS_SEED, p[2] - d[2] * EPS_SEED];
    var seed = P.F.identity ? sp : toF(P.F, sp);
    /* A click on the top (or bottom) face beside a gap: the seed is pulled just
       inside the face, and the gap is looked for within reach of it there. */
    var edge = Math.max(EPS_SEED, 1e-3);
    if (seed[2] >= P.zmax && seed[2] - P.zmax <= EPS_SEED + reach) seed[2] = P.zmax - edge;
    else if (seed[2] <= P.zmin && P.zmin - seed[2] <= EPS_SEED + reach) seed[2] = P.zmin + edge;
    if (!(seed[2] > P.zmin && seed[2] < P.zmax)) return { ok: false, kind: 'air', reason: 'that is above or below the piece - aim into a gap, at its wall' };
    var js = -1, i;
    for (i = 0; i < P.nS; i++) if (seed[2] >= P.cuts[i] && seed[2] <= P.cuts[i + 1]) { js = i; break; }
    if (js < 0) js = 0;
    var S = sectionAt(P, js), rMax = Math.max(0.05, P.w / 4);
    var near = reach > 0 ? W.CrossSection.circle(reach, 24).translate([seed[0], seed[1]]) : null;
    for (i = 0; i < R_LADDER.length && R_LADDER[i] <= rMax; i++) {
      var G = gapsAt(W, S, R_LADDER[i]), hit = null, hitNear = null, best = 0;
      for (var g = 0; g < G.gaps.length; g++) {
        /* A closing also rounds every inside corner by r - about 0.21 r^2 of
           "gap" in a corner that is not one. A pocket behind a mouth is far
           bigger than its mouth: less than POCKET_MIN x r^2 is a corner. */
        var big = R_LADDER[i] === 0 || G.gaps[g].area() >= POCKET_MIN * R_LADDER[i] * R_LADDER[i], keep = false;
        if (big && !hit && csHas(G.gaps[g], seed[0], seed[1])) { hit = G.gaps[g]; keep = true; }
        else if (big && near) {
          /* Not under the seed, but within reach of it: a hairline slit is
             narrower than the step back off the wall. The nearest wins. */
          var x = G.gaps[g].intersect(near), xa = x.area();
          x.delete();
          if (xa > best) { if (hitNear) hitNear.delete(); hitNear = G.gaps[g]; best = xa; keep = true; }
        }
        if (!keep) G.gaps[g].delete();
      }
      if (hit && hitNear) { hitNear.delete(); hitNear = null; }
      if (!hit && hitNear) hit = hitNear;
      if (hit) {
        /* Out to the outer surface: the smallest r shuts the mouth at its
           narrowest, and a mouth that flares leaves a wedge outside that. Wider
           closings, each up to FLUSH x the last, take the gap out to where the mouth meets
           the outside - while the gap they give still holds this one and is
           still a pocket (a hairline's flare, up to FLUSH_MAX) or, past that,
           grows by no more than FLUSH_GROW a step, up to FLUSH_REL x the r it
           was found at: a notch's arms are bridged where they end, out to the
           outside, and a closing that reaches open air stops. */
        var r0 = R_LADDER[i], held = G.held;
        var rTop = Math.min(rMax, Math.max(FLUSH_MAX, FLUSH_REL * r0));
        for (var k = i + 1; r0 > 0 && k < R_LADDER.length && R_LADDER[k] <= FLUSH * R_LADDER[i] + 1e-12 && R_LADDER[k] <= rTop + 1e-12; k++) {
          var Gk = gapsAt(W, S, R_LADDER[k]), wider = null;
          for (g = 0; g < Gk.gaps.length; g++) {
            var rk = R_LADDER[k], ga = Gk.gaps[g].area();
            /* A hairline's flare: still a pocket. Past that: the gap may only
               grow a little a step - a mouth closing flush grows gently, a
               closing that has reached open air jumps. */
            var ok = !wider && (rk <= FLUSH_MAX ? ga >= POCKET_MIN * rk * rk : ga <= FLUSH_GROW * hit.area());
            if (ok) { var xx = Gk.gaps[g].intersect(hit), xa2 = xx.area(); xx.delete(); ok = xa2 >= 0.9 * hit.area(); }
            if (ok) wider = Gk.gaps[g]; else Gk.gaps[g].delete();
          }
          if (!wider) { Gk.held.delete(); break; }
          hit.delete(); held.delete();
          hit = wider; held = Gk.held; i = k;
        }
        if (near) near.delete();
        if (lap) lap('bridge');
        return { ok: true, P: P, seed: seed, js: js, r: R_LADDER[i], r0: r0, first: hit, held0: held };
      }
      G.held.delete();
    }
    if (near) near.delete();
    return { ok: false, kind: 'air', reason: 'that is not in a gap - the space there is open to the outside wider than ' +
             f1(2 * Math.min(rMax, R_LADDER[R_LADDER.length - 1])) + ' mm. Aim into a slot, a crack or a notch, at its wall' };
  }

  /* The reading: the seed's gap, then the pocket slab by slab down and up.
     -> { ok, ... } with live wasm objects the caller hands to release(). */
  function read(W, soup, aim, opts) {
    var lap = lapper(opts.timings);
    var A = aimAt(W, soup, aim, opts, lap);
    if (!A.ok) return A;
    var P = A.P, cuts = P.cuts, nS = P.nS, js = A.js, r = A.r, first = A.first, g, j;
    var pockets = new Array(nS), helds = new Array(nS);
    pockets[js] = first; helds[js] = A.held0;
    var lo = js, hi = js;
    for (var dir = -1; dir <= 1; dir += 2) {
      var prev = first;
      j = js + dir;
      while (j >= 0 && j < nS) {
        var Gj = gapsCached(W, P, sectionAt(P, j), 's' + j, r), u = overlapping(W, Gj, prev);
        if (!u) break;
        pockets[j] = u; helds[j] = Gj.held.translate([0, 0]); prev = u;
        if (dir < 0) lo = j; else hi = j;
        j += dir;
      }
    }
    lap('pocket');
    /* Plate: a gap that ends just above the plate over air (a part of the
       piece standing a hair proud of the plate) drops to the plate - the foam
       stands on the plate the way spray foam does. Its bottom slab's pocket
       carries down, inside that slab's held outline. */
    var plate = lo === 0, copied = {};
    if (!plate && cuts[lo] - P.zmin <= PLATE_REACH) {
      var air = true;
      for (j = lo - 1; j >= 0 && air; j--) {
        var x = pockets[lo].intersect(sectionAt(P, j)), ar = x.area();
        x.delete();
        if (ar > 0.01 * pockets[lo].area()) air = false;
      }
      if (air) {
        for (j = lo - 1; j >= 0; j--) { pockets[j] = pockets[lo].translate([0, 0]); helds[j] = helds[lo].translate([0, 0]); copied[j] = true; }
        lo = 0; plate = true;
      }
    }
    /* The gap at any height, among those overlapping `ref` (a slab's pocket):
       its ends, for walls that slant across the slab. */
    function at(z, ref) {
      var Gz = gapsCached(W, P, sectionAtZ(P, z), 'z' + z, r);
      return { dip: ref ? overlapping(W, Gz, ref) : null, held: Gz.held.translate([0, 0]) };
    }
    return { ok: true, F: P.F, m: P.m, cuts: cuts, lo: lo, hi: hi, pockets: pockets, helds: helds, r: r, r0: A.r0, zmin: P.zmin, zmax: P.zmax,
             reachesPlate: plate, reachesFace: hi === nS - 1, nS: nS, at: at, copied: copied };
  }
  function release(R) {
    if (!R || !R.ok) return;
    for (var i = 0; i < R.nS; i++) { if (R.pockets[i]) R.pockets[i].delete(); if (R.helds[i]) R.helds[i].delete(); }
    if (R.free) { R.free(); R.free = null; }
  }

  /* Paint: a painted face the foam would reach stands it down. A face is reached
     when its centre lies within GROW of the foam's slabs' pocket at its height. */
  function paintedReached(soup, skip, R) {
    if (!skip || !skip.length) return null;
    for (var s = 0; s < skip.length; s++) {
      var t = skip[s], ti = typeof t === 'number' ? t : (t && t.index);
      if (ti == null) continue;
      var o = ti * 9, c = [(soup[o] + soup[o + 3] + soup[o + 6]) / 3, (soup[o + 1] + soup[o + 4] + soup[o + 7]) / 3, (soup[o + 2] + soup[o + 5] + soup[o + 8]) / 3];
      if (!R.F.identity) c = toF(R.F, c);
      for (var j = R.lo; j <= R.hi; j++) {
        if (c[2] < R.cuts[j] - GROW || c[2] > R.cuts[j + 1] + GROW) continue;
        var grown = R.pockets[j].offset(2 * GROW, 'Round'), hit = csHas(grown, c[0], c[1]);
        grown.delete();
        if (hit) return { index: ti };
      }
    }
    return null;
  }

  /* Read the piece now (the kernel's solid and its slab cuts), so the first
     probe and spray do not wait for it. -> Promise of { ok, reason } */
  function prepare(piece, opts) {
    opts = opts || {};
    var soup = piece && (piece.rawTris || piece.soup || piece);
    if (!soup || soup.length < 9) return Promise.resolve({ ok: false, reason: 'no piece' });
    return wasmOf(opts).then(function (W) {
      var P = pieceOf(W, soup, opts.up, lapper(opts.timings));
      return P.bad ? { ok: false, reason: 'GUN: ' + P.bad + '.' } : { ok: true, slabs: P.nS };
    });
  }

  /* The hover's question: is that a gap the gun can fill? Only the seed's own
     slab is read (the piece itself is read once and kept), so it is quick
     enough to ask as the mouse moves. -> Promise of { ok, kind, reason, bridge } */
  function probe(piece, aim, opts) {
    opts = opts || {};
    var soup = piece && (piece.rawTris || piece.soup || piece);
    if (!soup || soup.length < 9) return Promise.resolve({ ok: false, kind: 'nothing', reason: 'no piece' });
    return wasmOf(opts).then(function (W) {
      var A = aimAt(W, soup, aim || {}, opts, lapper(opts.timings));
      if (!A.ok) return { ok: false, kind: A.kind, reason: 'GUN: ' + A.reason + '.' };
      var out = { ok: true, bridge: A.r, area: A.first.area() };
      A.first.delete(); A.held0.delete();
      return out;
    });
  }

  function pocket(piece, aim, opts) {
    opts = opts || {};
    var soup = piece && (piece.rawTris || piece.soup || piece);
    return wasmOf(opts).then(function (W) {
      var R = read(W, soup, aim || {}, opts);
      if (!R.ok) return { ok: false, kind: R.kind, reason: 'GUN: ' + R.reason + '. Nothing changed.' };
      var out = { ok: true, span: [R.cuts[R.lo], R.cuts[R.hi + 1]], reachesPlate: R.reachesPlate, reachesFace: R.reachesFace,
                  bridge: R.r, slabs: R.hi - R.lo + 1 };
      release(R);
      return out;
    });
  }

  /* Specks: sealed voids too small to see or print - a few microns of
     tetrahedron where many foams and the piece meet in the kernel's union,
     or a sliver's tip a float left. Filling them is what the gun is for:
     after the weld, a void under SPECK mm^3 is dropped. -> the solid
     without them (m itself when there are none); made holds what it makes. */
  var SPECK = 1e-3;
  function dropSpecks(W, m, made) {
    if (typeof m.decompose !== 'function' || !W.Manifold.compose) return m;
    var parts = m.decompose(), keep = [], dropped = 0;
    for (var i = 0; i < parts.length; i++) {
      var v = parts[i].volume();
      if (v < 0 && -v < SPECK) { dropped++; parts[i].delete(); } else keep.push(parts[i]);
    }
    if (!dropped) { for (i = 0; i < keep.length; i++) keep[i].delete(); return m; }
    var out = keep.length === 1 ? keep[0] : W.Manifold.compose(keep);
    if (out !== keep[0]) for (i = 0; i < keep.length; i++) keep[i].delete();
    made.push(out);
    return out;
  }

  /* A slab's ends are read this far inside it: past a corner height's weld,
     and the wedge it leaves is far under GROW. */
  function endStep(cuts, j) { return Math.min(1e-3, (cuts[j + 1] - cuts[j]) / 4); }
  /* Slab j's foam outline. The pocket read at the slab's middle is exact for
     walls that stand straight across the slabs; a wall that slants across
     them (a round hole floated across a face, a hex boss's sides) moves within
     the slab, and the middle alone leaves a wedge on the wide side at every
     slab - a staircase of slivers. So the gap at both ends of the slab is
     read too and the outline holds all three, kept inside the held outline
     at every height read (never past the piece's outside). */
  function slabArea(W, R, j, made) {
    var mid = R.pockets[j], grown = mid.offset(GROW, 'Miter'), base = grown.intersect(R.helds[j]);
    made.push(grown, base);
    var area0 = base;
    if (R.at && !R.copied[j]) {
      var d = endStep(R.cuts, j), dips = [mid], H = R.helds[j].translate([0, 0]), q;
      made.push(H);
      var zs = [R.cuts[j] + d, R.cuts[j + 1] - d];
      for (q = 0; q < 2; q++) {
        var e = R.at(zs[q], mid);
        if (e.dip) { dips.push(e.dip); made.push(e.dip); var H2 = H.intersect(e.held); made.push(H2); H = H2; }
        e.held.delete();
      }
      if (dips.length > 1) {
        var U = W.CrossSection.union(dips), Ug = U.offset(GROW, 'Miter'), Ux = Ug.intersect(H), all = base.add(Ux);
        made.push(U, Ug, Ux, all);
        area0 = all;
      }
    }
    var area = area0.simplify(FOAM_SIMPLIFY);
    made.push(area);
    return area;
  }
  /* The wedge past a pocket's end, in slab j: the gap at height z (its end
     next to the pocket), overlapping `ref`, stood up through slab j and kept
     inside the held outline at z, at the slab's middle and at its far end. */
  function beyond(W, R, j, z, ref, made) {
    var e = R.at(z, ref);
    if (!e.dip) { e.held.delete(); return null; }
    made.push(e.dip, e.held);
    var zm = (R.cuts[j] + R.cuts[j + 1]) / 2, zf = z > zm ? R.cuts[j] + endStep(R.cuts, j) : R.cuts[j + 1] - endStep(R.cuts, j);
    var m1 = R.at(zm, null), m2 = R.at(zf, null);
    made.push(m1.held, m2.held);
    var g = e.dip.offset(GROW, 'Miter'), h1 = g.intersect(e.held), h2 = h1.intersect(m1.held), h3 = h2.intersect(m2.held);
    made.push(g, h1, h2, h3);
    if (h3.area() <= MIN_AREA) return null;
    var z0 = R.cuts[j] - GROW, z1 = R.cuts[j + 1] + GROW, ex = h3.extrude(z1 - z0).translate([0, 0, z0]);
    made.push(ex);
    return ex;
  }

  /* A reading's foam as prisms, up to `level`: each slab's outline (its
     pocket and its ends, slabArea) stood up its slab's height; slabs whose
     outlines are the same shape (within float noise) go up as one prism - a
     gap with straight walls is one extrusion - holding the outlines of all of
     them, so no slab's own outline is cut short. At the plate and the face
     they overshoot (trimmed back after the union); past the pocket's other
     ends, the wedge a slanted wall leaves (beyond). Every object is in made. */
  function prismsOf(W, R, level, made) {
    var runs = [], cuts = R.cuts, zhi = cuts[R.hi + 1], j;
    for (j = R.lo; j <= R.hi; j++) {
      if (cuts[j] >= level) break;
      var area = slabArea(W, R, j, made), last = runs[runs.length - 1];
      if (last && last.j1 === j - 1 && sameShape(last.own, area, FOAM_SIMPLIFY)) {
        var both0 = last.area.add(area), both = both0.simplify(FOAM_SIMPLIFY);
        made.push(both0, both);
        last.area = both; last.j1 = j; last.own = area;
      } else runs.push({ j0: j, j1: j, area: area, own: area });
    }
    var slabs = [];
    for (var ri = 0; ri < runs.length; ri++) {
      var run = runs[ri], z0 = cuts[run.j0], z1 = cuts[run.j1 + 1];
      if (run.j0 === R.lo) z0 -= R.reachesPlate ? OVER : GROW;
      if (run.j1 === R.hi) z1 += R.reachesFace ? OVER : GROW;
      else z1 += GROW;                                            // runs overlap: no shared face to weld
      if (z1 > level && level < zhi - WELD) z1 = level;
      var ex = run.area.extrude(z1 - z0).translate([0, 0, z0]);
      made.push(ex);
      slabs.push(ex);
    }
    /* Past the pocket's ends: a wall that slants across the slab beyond the
       last one leaves a wedge of the gap there (the round hole's sides, seen
       from across the face). Its foam is the gap at the slab's near end, stood
       up through that slab and kept inside the outline at both its ends - into
       material only, which the union takes back. */
    if (slabs.length && R.at) {
      if (R.lo > 0 && !R.reachesPlate) { var xl = beyond(W, R, R.lo - 1, cuts[R.lo] - endStep(cuts, R.lo - 1), R.pockets[R.lo], made); if (xl) slabs.push(xl); }
      if (R.hi < R.nS - 1 && !R.reachesFace && level >= zhi - WELD) { var xh = beyond(W, R, R.hi + 1, cuts[R.hi + 1] + endStep(cuts, R.hi + 1), R.pockets[R.hi], made); if (xh) slabs.push(xh); }
    }
    return slabs;
  }

  /* The foam from a reading R (its pockets slab by slab, each clipped to its
     held outline), up to `amount`, welded in. Shared by the GUN and Float;
     T names the tool in its words: { name, verb, nothing, words }. R is
     released here. */
  function fillPockets(W, soup, R, amount, skip, opts, T) {
    var made = [], result = null;
    try {
      var zlo = R.cuts[R.lo], zhi = R.cuts[R.hi + 1], level = zlo + amount / 100 * (zhi - zlo);
      var base = { ok: true, changed: false, kind: 'nothing', mesh: soup, addedVolume: 0, level: level, span: [zlo, zhi],
                   reachesPlate: R.reachesPlate, reachesFace: R.reachesFace, bridge: R.r, mouth: 2 * R.r0, slabs: R.hi - R.lo + 1, amount: amount };
      if (amount <= 0 || level <= zlo + WELD) { base.reason = T.name + ': the amount is 0 - nothing to set. Nothing changed.'; return base; }
      var pa = paintedReached(soup, skip, R);
      if (pa) {
        return Object.assign(refusal(soup, 'painted', T.name + ' stood down - a painted face is one the foam would fill against. ' +
               'Paint elsewhere does not matter; clear this face\'s paint to ' + T.verb + ' here. Nothing changed.'), { painted: pa });
      }

      var slabs = prismsOf(W, R, level, made);
      if (opts.timings) opts.timings.prisms = slabs.length;
      if (!slabs.length) { base.reason = T.name + ': the amount is too small to fill anything yet. Nothing changed.'; return base; }
      var lap = lapper(opts.timings);
      var foam = slabs.length === 1 ? slabs[0] : W.Manifold.union(slabs);
      if (slabs.length > 1) made.push(foam);
      var u = R.m.add(foam);
      made.push(u);
      /* Back to the piece's own ends: the overshoot goes. */
      lap('union');
      var t1 = u.trimByPlane([0, 0, -1], -R.zmax), t2 = t1.trimByPlane([0, 0, 1], R.zmin);
      lap('trim');
      made.push(t1, t2);
      if (t2.status() !== 'NoError' || t2.isEmpty()) return refusal(soup, 'kernel', T.name + ': the kernel could not weld the foam in (' + t2.status() + '). Nothing changed.');
      /* Corners closer than the weld radius - the input's own needles and
         the kernel's cut corners beside them - fold together, so the piece
         reads the same welded at 1e-4 mm as it does exactly. */
      if (typeof t2.simplify === 'function') { var t3 = t2.simplify(WELD); made.push(t3); if (t3.status() === 'NoError' && !t3.isEmpty()) t2 = t3; }
      t2 = dropSpecks(W, t2, made);
      var added = t2.volume() - R.m.volume();
      if (!(added > 1e-9)) { base.reason = T.name + ': ' + T.nothing + ' Nothing changed.'; return base; }
      lap('simplify');
      var mesh = manifoldToSoup(t2, R.F), foamSoup = null;
      /* Closed, or nothing: float32 rounding can land two of the kernel's
         sheets on one edge. The piece is never handed back open. */
      var shut = closedSoup(mesh);
      if (!shut.closed) return refusal(soup, 'open', T.name + ': the result would not stay closed (' + shut.open + ' open, ' + shut.nm +
        ' non-manifold edges where the foam meets the piece) - try the points closer to the dip. Nothing changed.');
      if (opts.preview !== false) {
        var f1 = foam.trimByPlane([0, 0, -1], -R.zmax), f2 = f1.trimByPlane([0, 0, 1], R.zmin);
        made.push(f1, f2);
        foamSoup = manifoldToSoup(f2, R.F);
      }
      lap('kernelOut');
      result = { ok: true, changed: true, kind: 'set', mesh: mesh, foam: foamSoup, up: R.F.n.slice(), addedVolume: added, level: level, span: [zlo, zhi],
                 reachesPlate: R.reachesPlate, reachesFace: R.reachesFace, bridge: R.r, mouth: 2 * R.r0, slabs: R.hi - R.lo + 1, amount: amount,
                 genusBefore: R.m.genus(), genusAfter: t2.genus() };
      result.reason = T.words(result);
      return result;
    } finally {
      for (var i = 0; i < made.length; i++) { try { made[i].delete(); } catch (e) { /* already gone */ } }
      release(R);
    }
  }

  var GUN_T = { name: 'GUN', verb: 'spray', nothing: 'nothing was filled - the gap is already solid there.', words: words };
  function spray(piece, aim, opts) {
    opts = opts || {};
    var soup = piece && (piece.rawTris || piece.soup || piece);
    var skip = piece && piece.skipList !== undefined ? piece.skipList : opts.skipList;
    var amount = opts.amount == null ? 100 : Math.max(0, Math.min(100, +opts.amount));
    if (!soup || soup.length < 9) return Promise.resolve(refusal(soup, 'nothing', 'GUN: there is no piece to spray. Nothing changed.'));
    return wasmOf(opts).then(function (W) {
      var R = read(W, soup, aim || {}, opts);
      if (!R.ok) return refusal(soup, R.kind, 'GUN: ' + R.reason + '. Nothing changed.');
      return fillPockets(W, soup, R, amount, skip, opts, GUN_T);
    });
  }

  /* ===================================================================
     SCAN and SPRAY MANY: every gap in the piece at once, and several of them
     filled in one spray.

     scan(piece, opts) -> Promise of { ok, gaps: [gap...], reason }
       gap { id, seed (raw, in the gap), center (raw), volume (mm^3, by its
             slabs), width (mm, its widest inside: twice the largest circle
             that fits a slab of it), thin (width under THIN), span [z0, z1],
             reachesPlate, reachesFace, lines (raw line segments, 6 numbers
             each: the gap's outline at every slab's middle - to draw it) }
       Every slab's gaps - the holes in its section, and what a SCAN_R closing
       shuts that is a pocket (at least POCKET_MIN x r^2) - chained slab to
       slab where they overlap: one gap per chain. A slot, a crack, a sliver a
       weld or a float left, a sealed void inside the piece (no click reaches
       it) - and a piece's real holes too: a screw hole is a gap, its width
       says so. Largest-first is not promised; ids are in slab order.
     Both give the page back every opts.slice ms (default SCAN_SLICE) and stop
     when opts.cancelled() turns true or the piece is read again under them.
     sprayMany(piece, gaps, opts) -> Promise of the spray result, `count` the
       gaps filled. Each gap is read from its seed as a click would be; their
       foams go in as one union, one weld, one Undo. opts.amount rises over
       the span of all of them together (one level for all, as one gun
       sprays): 50 is half way up from the lowest gap's bottom to the highest
       gap's top.
     =================================================================== */
  var SCAN_R = 0.1;           // mm: a mouth this narrow (x2) is closed when scanning - hairlines a weld leaves
  var THIN = 1.0;             // mm: a gap narrower than this is a sliver, not a hole the piece was made with
  var SCAN_SLICE = 40;        // ms: the scan gives the page back this often
  function interiorPoint(cs) {
    /* A point inside a cross-section: the middle of the widest run of a line
       across it at its box's middle height (a thin diagonal sliver still has
       one). */
    var polys = cs.toPolygons(), ymin = Infinity, ymax = -Infinity, i, k;
    for (i = 0; i < polys.length; i++) for (k = 0; k < polys[i].length; k++) { var y = polys[i][k][1]; if (y < ymin) ymin = y; if (y > ymax) ymax = y; }
    var best = null;
    [0.5, 0.37, 0.63, 0.25, 0.75].some(function (f) {
      var yy = ymin + f * (ymax - ymin), xs = [];
      for (i = 0; i < polys.length; i++) {
        var r = polys[i];
        for (k = 0; k < r.length; k++) {
          var a = r[k], b = r[(k + 1) % r.length];
          if ((a[1] > yy) !== (b[1] > yy)) xs.push(a[0] + (yy - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
        }
      }
      xs.sort(function (u, v) { return u - v; });
      for (k = 0; k + 1 < xs.length; k += 2) {
        var w = xs[k + 1] - xs[k];
        if (w > 0 && (!best || w > best.w)) best = { x: (xs[k] + xs[k + 1]) / 2, y: yy, w: w };
      }
      return best && csHas(cs, best.x, best.y);
    });
    return best && csHas(cs, best.x, best.y) ? [best.x, best.y] : null;
  }
  function widthOf(cs) {
    /* Twice the largest inset that leaves something: a bisection on offset. */
    var b = cs.bounds(), lo = 0, hi = Math.min(b.max[0] - b.min[0], b.max[1] - b.min[1]) / 2;
    for (var it = 0; it < 10; it++) {
      var mid = (lo + hi) / 2, o = cs.offset(-mid, 'Round'), ok = o.area() > MIN_AREA;
      o.delete();
      if (ok) lo = mid; else hi = mid;
      if (hi - lo < 0.01) break;
    }
    return 2 * lo;
  }
  function scan(piece, opts) {
    opts = opts || {};
    var soup = piece && (piece.rawTris || piece.soup || piece);
    if (!soup || soup.length < 9) return Promise.resolve({ ok: false, gaps: [], reason: 'GUN: there is no piece to scan.' });
    return wasmOf(opts).then(function (W) {
      var lap = lapper(opts.timings);
      var P = pieceOf(W, soup, opts.up, lap);
      if (P.bad) return { ok: false, gaps: [], reason: 'GUN: ' + P.bad + '.' };
      var nodes = [], bySlab = [], j = 0, q, g;
      var rS = Math.min(SCAN_R, Math.max(0.05, P.w / 4));
      var parent = [];
      function find(i) { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; }
      /* One slab: its gaps (the holes in its section, and the pockets a
         SCAN_R closing shuts), each joined to the gaps below it it overlaps. */
      function slab(j) {
        var S = sectionAt(P, j), G0 = gapsCached(W, P, S, 's' + j, 0), G1 = gapsCached(W, P, S, 's' + j, rS);
        var list = G0.gaps.map(function (g0, q0) { return { cs: g0, bb: G0.bb[q0] }; });
        var holes = G0.gaps.length ? unionAll(W, G0.gaps) : null;
        for (g = 0; g < G1.gaps.length; g++) {
          /* A closing's gap that is only a hole already found (or a rounded
             corner) adds nothing; one that is a pocket behind a mouth does. */
          var a = G1.gaps[g].area(), ok = a >= POCKET_MIN * rS * rS;
          if (ok && holes) { var x = G1.gaps[g].subtract(holes); ok = x.area() > 0.5 * a; x.delete(); }
          if (ok) list.push({ cs: G1.gaps[g], bb: G1.bb[g] });
        }
        if (holes) holes.delete();
        bySlab[j] = [];
        for (g = 0; g < list.length; g++) {
          bySlab[j].push(nodes.length);
          parent.push(nodes.length);
          nodes.push({ j: j, cs: list[g].cs, area: list[g].cs.area(), bb: list[g].bb });
        }
        if (j > 0) for (var u = 0; u < bySlab[j - 1].length; u++) for (var v = 0; v < bySlab[j].length; v++) {
          var A = bySlab[j - 1][u], B = bySlab[j][v];
          if (bbApart(nodes[A].bb, nodes[B].bb)) continue;
          if (find(A) !== find(B) && overlaps(nodes[A].cs, nodes[B].cs)) parent[find(A)] = find(B);
        }
      }
      /* Slab by slab, giving the page back every SCAN_SLICE ms so the view
         keeps moving. A new piece read meanwhile (a spray, another piece)
         makes this scan stale: it stops and says so. */
      return new Promise(function (done) {
        (function step() {
          if (CACHE !== P) return done({ ok: false, stale: true, gaps: [], reason: 'GUN: the piece changed while it was being scanned.' });
          if (opts.cancelled && opts.cancelled()) return done({ ok: false, stale: true, gaps: [], reason: 'GUN: scan stopped.' });
          var t0 = clock();
          while (j < P.nS && clock() - t0 < (opts.slice || SCAN_SLICE)) slab(j++);
          if (opts.progress) opts.progress(j / P.nS);
          if (j < P.nS) return setTimeout(step, 0);
          lap('scanSlabs');
          if (opts.timings) opts.timings.scanNodes = nodes.length;
          done(finish());
        })();
      });
      function finish() {
      var groups = new Map();
      for (var i = 0; i < nodes.length; i++) { var rt = find(i); if (!groups.has(rt)) groups.set(rt, []); groups.get(rt).push(nodes[i]); }
      var gaps = [], made = [];
      groups.forEach(function (ns) {
        var vol = 0, big = ns[0], cx = 0, cy = 0, cz = 0, lo = Infinity, hi = -Infinity, prisms = [], wmax = 0;
        for (var k = 0; k < ns.length; k++) {
          var n = ns[k], h = P.cuts[n.j + 1] - P.cuts[n.j], b = n.cs.bounds();
          vol += n.area * h;
          if (n.area > big.area) big = n;
          var w8 = n.area * h;
          cx += w8 * (b.min[0] + b.max[0]) / 2; cy += w8 * (b.min[1] + b.max[1]) / 2; cz += w8 * (P.cuts[n.j] + P.cuts[n.j + 1]) / 2;
          lo = Math.min(lo, n.j); hi = Math.max(hi, n.j);
        }
        if (!(vol > 0)) return;
        cx /= vol; cy /= vol; cz /= vol;
        var ip = interiorPoint(big.cs);
        if (!ip) return;
        /* Thin: no slab of it holds a circle THIN across. Its width: the
           widest slab's, measured. */
        var thinAll = true;
        for (k = 0; k < ns.length && thinAll; k++) {
          var bk = ns[k].bb;
          if (Math.min(bk[2] - bk[0], bk[3] - bk[1]) < THIN) continue;     // its box is narrower than THIN
          var ins = ns[k].cs.offset(-THIN / 2, 'Round');
          if (ins.area() > MIN_AREA) thinAll = false;
          ins.delete();
        }
        wmax = widthOf(big.cs);
        if (thinAll && wmax >= THIN) wmax = THIN * 0.99;
        /* Its outline, slab by slab, as line segments (raw): to draw it glowing. */
        var segs = [];
        if (opts.shapes !== false) {
          for (k = 0; k < ns.length; k++) {
            var zk = (P.cuts[ns[k].j] + P.cuts[ns[k].j + 1]) / 2, rings = ns[k].cs.toPolygons();
            for (var ri = 0; ri < rings.length; ri++) for (var pi = 0; pi < rings[ri].length; pi++) {
              var pa = rings[ri][pi], pb = rings[ri][(pi + 1) % rings[ri].length];
              var A3 = [pa[0], pa[1], zk], B3 = [pb[0], pb[1], zk];
              if (!P.F.identity) { A3 = fromF(P.F, A3); B3 = fromF(P.F, B3); }
              segs.push(A3[0], A3[1], A3[2], B3[0], B3[1], B3[2]);
            }
          }
        }
        var zs = (P.cuts[big.j] + P.cuts[big.j + 1]) / 2, seed = [ip[0], ip[1], zs], c = [cx, cy, cz];
        var shape = segs.length ? Float32Array.from(segs) : null;
        gaps.push({ seed: P.F.identity ? seed : fromF(P.F, seed), center: P.F.identity ? c : fromF(P.F, c), volume: vol,
                    width: wmax, thin: thinAll, span: [P.cuts[lo], P.cuts[hi + 1]], reachesPlate: lo === 0, reachesFace: hi === P.nS - 1,
                    lines: shape, slab0: lo });
      });
      for (i = 0; i < made.length; i++) { try { made[i].delete(); } catch (e) { /* gone */ } }
      gaps.sort(function (a, b) { return a.slab0 - b.slab0 || a.center[0] - b.center[0]; });
      gaps.forEach(function (gp, k) { gp.id = k; delete gp.slab0; });
      lap('scanGaps');
      if (opts.timings) opts.timings.scanSlabsN = P.nS;
      var thin = gaps.filter(function (gp) { return gp.thin; }).length;
      return { ok: true, gaps: gaps, thin: thin, up: P.F.n.slice(),
               reason: gaps.length ? 'GUN: ' + gaps.length + ' gap' + (gaps.length === 1 ? '' : 's') + ' found' + (thin ? ', ' + thin + ' of them sliver' + (thin === 1 ? '' : 's') + ' under ' + f1(THIN) + ' mm wide' : '') + '.'
                                   : 'GUN: no gaps found - the piece is solid wherever its outline reaches.' };
      }
    });
  }

  /* fn(i) for i in 0..n-1, giving the page back every SCAN_SLICE ms;
     -> Promise of true, or false when stop() turned true between slices. */
  function chunked(n, fn, stop, progress, slice) {
    var i = 0, sl = slice || SCAN_SLICE;
    return new Promise(function (done) {
      (function step() {
        if (stop && stop()) return done(false);
        var t0 = clock();
        while (i < n && clock() - t0 < sl) fn(i++);
        if (progress) progress(i / Math.max(1, n));
        if (i < n) return setTimeout(step, 0);
        done(true);
      })();
    });
  }
  function sprayMany(piece, list, opts) {
    opts = opts || {};
    var soup = piece && (piece.rawTris || piece.soup || piece);
    var skip = piece && piece.skipList !== undefined ? piece.skipList : opts.skipList;
    var amount = opts.amount == null ? 100 : Math.max(0, Math.min(100, +opts.amount));
    if (!soup || soup.length < 9) return Promise.resolve(refusal(soup, 'nothing', 'GUN: there is no piece to spray. Nothing changed.'));
    if (!list || !list.length) return Promise.resolve(refusal(soup, 'nothing', 'GUN: no gaps chosen. Nothing changed.'));
    return wasmOf(opts).then(function (W) {
      var Rs = [], made = [], skipped = [], slabs = [], count = 0, i, lapM = lapper(opts.timings), P = null, level = 0, zlo = Infinity, zhi = -Infinity;
      var prog = opts.progress || null;
      /* Stale: the piece read again under it (a spray, another piece). */
      function stop() { return (P && CACHE !== P) || !!(opts.cancelled && opts.cancelled()); }
      function cleanup() {
        for (var k = 0; k < made.length; k++) { try { made[k].delete(); } catch (e) { /* gone */ } }
        for (k = 0; k < Rs.length; k++) release(Rs[k]);
        made = []; Rs = [];
      }
      function staleOf() {
        return refusal(soup, 'stale', opts.cancelled && opts.cancelled() ? 'GUN: stopped before the gaps were filled. Nothing changed.'
                                                                         : 'GUN: the piece changed while the gaps were being read. Nothing changed.');
      }
      return chunked(list.length, function (k) {
        var gp = list[k], aim = gp.seed ? { seed: gp.seed, reach: gp.reach || REACH } : gp;
        var R = read(W, soup, aim, opts);
        if (R.ok) { R.tag = gp.id; Rs.push(R); if (!P) P = CACHE; } else skipped.push({ id: gp.id, reason: R.reason });
      }, stop, prog && function (f) { prog(0.2 * f); }, opts.slice).then(function (went) {
        if (!went) { cleanup(); return staleOf(); }
        lapM('manyRead');
        if (!Rs.length) { cleanup(); return refusal(soup, 'air', 'GUN: none of the chosen gaps could be read (' + (skipped[0] && skipped[0].reason) + '). Nothing changed.'); }
        for (i = 0; i < Rs.length; i++) { zlo = Math.min(zlo, Rs[i].cuts[Rs[i].lo]); zhi = Math.max(zhi, Rs[i].cuts[Rs[i].hi + 1]); }
        level = zlo + amount / 100 * (zhi - zlo);
        for (i = 0; i < Rs.length; i++) {
          var pa = paintedReached(soup, skip, Rs[i]);
          if (pa) {
            cleanup();
            return Object.assign(refusal(soup, 'painted', 'GUN stood down - a painted face is one the foam would fill against (gap ' + (Rs[i].tag + 1) + '). ' +
                   'Paint elsewhere does not matter; clear this face\'s paint, or leave that gap out. Nothing changed.'), { painted: pa });
          }
        }
        if (amount <= 0 || level <= zlo + WELD) return null;
        return chunked(Rs.length, function (k) {
          if (level <= Rs[k].cuts[Rs[k].lo] + WELD) return;
          var ps = prismsOf(W, Rs[k], level, made);
          if (ps.length) count++;
          slabs.push.apply(slabs, ps);
        }, stop, prog && function (f) { prog(0.2 + 0.75 * f); }, opts.slice);
      }).then(function (went) {
        if (went && typeof went === 'object') return went;           // a refusal already made
        var base = { ok: true, changed: false, kind: 'nothing', mesh: soup, addedVolume: 0, level: level, span: [zlo, zhi], amount: amount, count: 0, skipped: skipped };
        try {
          if (went === null) { base.reason = 'GUN: the amount is 0 - nothing to set. Nothing changed.'; return base; }
          if (!went || stop()) return staleOf();
          lapM('manyPrisms');
          if (!slabs.length) { base.reason = 'GUN: the amount is too small to fill anything yet. Nothing changed.'; return base; }
          var P0 = Rs[0];
          var foam = slabs.length === 1 ? slabs[0] : W.Manifold.union(slabs);
          if (slabs.length > 1) made.push(foam);
          var u = P0.m.add(foam); made.push(u);
          var t1 = u.trimByPlane([0, 0, -1], -P0.zmax), t2 = t1.trimByPlane([0, 0, 1], P0.zmin);
          made.push(t1, t2);
          if (t2.status() !== 'NoError' || t2.isEmpty()) return refusal(soup, 'kernel', 'GUN: the kernel could not weld the foam in (' + t2.status() + '). Nothing changed.');
          if (typeof t2.simplify === 'function') { var t3 = t2.simplify(WELD); made.push(t3); if (t3.status() === 'NoError' && !t3.isEmpty()) t2 = t3; }
          t2 = dropSpecks(W, t2, made);
          lapM('manyUnion');
          var added = t2.volume() - P0.m.volume();
          if (!(added > 1e-9)) { base.reason = 'GUN: nothing was filled - those gaps are already solid. Nothing changed.'; return base; }
          var foamSoup = null;
          if (opts.preview !== false) {
            var f1_ = foam.trimByPlane([0, 0, -1], -P0.zmax), f2_ = f1_.trimByPlane([0, 0, 1], P0.zmin);
            made.push(f1_, f2_);
            foamSoup = manifoldToSoup(f2_, P0.F);
          }
          var res = { ok: true, changed: true, kind: 'set', mesh: manifoldToSoup(t2, P0.F), foam: foamSoup, up: P0.F.n.slice(), addedVolume: added,
                      level: level, span: [zlo, zhi], amount: amount, count: count, skipped: skipped,
                      reachesPlate: false, reachesFace: false, bridge: 0, genusBefore: P0.m.genus(), genusAfter: t2.genus() };
          res.reason = 'Foam sprayed - ' + vol(added) + ' mm³ into ' + count + ' gap' + (count === 1 ? '' : 's') +
                       (amount < 100 ? ' (' + Math.round(amount) + '% of the way up)' : '') +
                       (skipped.length ? '; ' + skipped.length + ' could not be read and ' + (skipped.length === 1 ? 'was' : 'were') + ' left' : '') + '.';
          if (prog) prog(1);
          return res;
        } finally { cleanup(); }
      }, function (err) { cleanup(); throw err; });
    });
  }

  /* ===================================================================
     FLOAT: two points, and the dip between them filled to the straight
     line joining them - topping compound, floated with a straight edge.

     a, b: { point, normal } on the piece, raw (normal: the face's outward
     normal at the click). The straight edge is the line a-b, laid on the
     surface (its part along the normal dropped). On a wall (|normal . up| <
     0.7) it sweeps across the way the points were clicked: side by side (the
     edge more level than steep) up the plate's vertical (opts.up), whatever
     height each point was at; one above the other, along the wall. On a face
     it sweeps across the face, s = edge x normal. Snapped to a raw axis when
     within 25 degrees of one. In each slab
     along s, the straight edge rests on the high spots between the two
     points - the convex hull of the piece within the strip between them (a
     chord's length into the air and into the piece) and the two points - and
     the dip is the open air inside that hull reached from outside (never a
     hole in the piece, never its far side); slab by slab from the points'
     own, out while the dip goes on, to the piece's ends where it reaches
     them. Where the surface stands proud of the edge nothing is cut: Float
     only fills. The foam is the GUN's (fillPockets), clipped to the edge.
     =================================================================== */
  var FLOAT_MIN = 0.05;       // mm: two points closer than this are one
  var FLOAT_MIN_DEPTH = 0.002; // mm: a dip shallower than this on average along the edge is float noise, not a dip
  var FLOAT_BAND = 0.01;
  var FLOAT_TOUCH = 0.05;     // mm: material within this of the edge, either side, is the surface being floated      // mm: the strip's outer edge, for telling open air
  var FLOAT_SNAP = 0.906;     // cos 25 deg: s this near a raw axis is that axis
  var FLOAT_WALL = 0.7;       // a normal this far across the plate's vertical (|n.up| under it) is a wall
  function floatRead(W, soup, a, b, opts) {
    var lap = lapper(opts.timings);
    var na = norm((a && a.normal) || []), nb = norm((b && b.normal) || []);
    if (!a || !b || !a.point || !b.point || !na) return { ok: false, kind: 'aim', reason: 'two points on the piece are needed' };
    var n = nb ? norm([na[0] + nb[0], na[1] + nb[1], na[2] + nb[2]]) || na : na;
    var c = [b.point[0] - a.point[0], b.point[1] - a.point[1], b.point[2] - a.point[2]], cn = dot(c, n);
    var ct = [c[0] - cn * n[0], c[1] - cn * n[1], c[2] - cn * n[2]];
    if (Math.hypot(ct[0], ct[1], ct[2]) < FLOAT_MIN) return { ok: false, kind: 'aim', reason: 'the two points are too close together - pick them either side of the dip' };
    /* A wall (its normal across the plate's vertical) floats up the
       vertical, whatever height each point was clicked at; a face (its normal
       along it) floats across itself, square to the edge. */
    var up = norm(opts.up || [0, 0, 1]) || [0, 0, 1], sd;
    if (Math.abs(dot(n, up)) < FLOAT_WALL) {
      /* A wall: the fill runs across the way the points were clicked - side
         by side, it runs up the wall; one above the other, it runs along the
         wall (a hole in a narrow band between two ledges is floated across
         the band, clear of the ledges). */
      var cu = dot(ct, up), chz = Math.hypot(ct[0] - cu * up[0], ct[1] - cu * up[1], ct[2] - cu * up[2]);
      if (Math.abs(cu) <= chz) sd = up;
      else {
        sd = norm(cross(up, n));
        if (!sd) return { ok: false, kind: 'aim', reason: 'the two points do not lie across the surface' };
        for (var k0 = 0; k0 < 3; k0++) if (Math.abs(sd[k0]) > FLOAT_SNAP) { var ax0 = [0, 0, 0]; ax0[k0] = sd[k0] > 0 ? 1 : -1; sd = ax0; break; }
      }
    } else {
      sd = norm(cross(ct, n));
      if (!sd) return { ok: false, kind: 'aim', reason: 'the two points do not lie across the surface' };
      for (var k = 0; k < 3; k++) if (Math.abs(sd[k]) > FLOAT_SNAP) { var ax = [0, 0, 0]; ax[k] = sd[k] > 0 ? 1 : -1; sd = ax; break; }
    }
    var P = pieceOf(W, soup, sd, lap);
    if (P.bad) return { ok: false, kind: 'notSolid', reason: P.bad };
    var A2 = P.F.identity ? a.point.slice() : toF(P.F, a.point), B2 = P.F.identity ? b.point.slice() : toF(P.F, b.point);
    var zs = (A2[2] + B2[2]) / 2, edge = Math.max(EPS_SEED, 1e-3);
    if (zs >= P.zmax) zs = P.zmax - edge; else if (zs <= P.zmin) zs = P.zmin + edge;
    var js = -1, i;
    for (i = 0; i < P.nS; i++) if (zs >= P.cuts[i] && zs <= P.cuts[i + 1]) { js = i; break; }
    if (js < 0) js = 0;
    /* The straight edge in the slab's plane, and the strip on each side of it. */
    var pa = [A2[0], A2[1]], pb = [B2[0], B2[1]], dx = pb[0] - pa[0], dy = pb[1] - pa[1], L = Math.hypot(dx, dy);
    if (L < FLOAT_MIN) return { ok: false, kind: 'aim', reason: 'the two points are too close together across the surface - pick them either side of the dip' };
    var v = [-dy / L, dx / L], D = Math.max(L, 0.5);
    function strip(sg, h0, h1) {               // t from a to b, h from h0 to h1 along sg*v
      var p = function (q, h) { return [q[0] + sg * v[0] * h, q[1] + sg * v[1] * h]; };
      return new W.CrossSection([[p(pa, h0), p(pb, h0), p(pb, h1), p(pa, h1)]], 'NonZero');
    }
    /* The material side: where the piece is, past the edge. */
    var S0 = sectionAt(P, js), Qp = strip(1, 0, D), Qm = strip(-1, 0, D), xp = Qp.intersect(S0), xm = Qm.intersect(S0);
    var sg = xp.area() >= xm.area() ? 1 : -1;
    xp.delete(); xm.delete(); Qp.delete(); Qm.delete();
    /* The strip the straight edge works in: between the two points, from a
       chord's length out in the air to a chord's length into the piece. */
    var Wst = strip(sg, -D, D), far = strip(sg, -D, -D + FLOAT_BAND);
    /* One slab: the straight edge rests on the high spots - the hull of the
       piece's material in the strip that is joined to the surface along the
       edge (the points are on that surface, so the strip's ends hold the edge
       there; material elsewhere in the strip - a hook, a lip, the far side of
       a channel - is not the surface being floated and has no say) - and the
       dip is what of that hull is open air reached from outside the whole
       section: never a hole inside the piece, and a lip standing in front does
       not wall the air in. -> { dip, held } or null */
    var touch = strip(sg, -FLOAT_TOUCH, FLOAT_TOUCH);
    function exteriorAir(S) {
      var bb = S.bounds(), pad = 1;
      var lo = [bb.min[0] - pad, bb.min[1] - pad], hi2 = [bb.max[0] + pad, bb.max[1] + pad];
      var rect = new W.CrossSection([[lo, [hi2[0], lo[1]], hi2, [lo[0], hi2[1]]]], 'NonZero');
      var inner = new W.CrossSection([[[lo[0] + pad / 2, lo[1] + pad / 2], [hi2[0] - pad / 2, lo[1] + pad / 2], [hi2[0] - pad / 2, hi2[1] - pad / 2], [lo[0] + pad / 2, hi2[1] - pad / 2]]], 'NonZero');
      var border = rect.subtract(inner), air = rect.subtract(S), parts = air.decompose(), keep = [];
      inner.delete(); air.delete();
      for (var q = 0; q < parts.length; q++) {
        var x = parts[q].intersect(border), ok = x.area() > MIN_AREA;
        x.delete();
        if (ok) keep.push(parts[q]); else parts[q].delete();
      }
      rect.delete(); border.delete();
      var O = unionAll(W, keep);
      for (q = 0; q < keep.length; q++) keep[q].delete();
      return O;
    }
    function dipAt(S) {
      var m0 = S.intersect(Wst), mp = m0.decompose(), joined = [];
      m0.delete();
      for (var q = 0; q < mp.length; q++) {
        var x = mp[q].intersect(touch), ok = x.area() > MIN_AREA * 1e-3;
        x.delete();
        if (ok) joined.push(mp[q]); else mp[q].delete();
      }
      if (!joined.length) return null;
      var M = unionAll(W, joined);
      for (q = 0; q < joined.length; q++) joined[q].delete();
      var H = M.hull();
      M.delete();
      var Ox = exteriorAir(S), O = Ox.intersect(Wst);
      Ox.delete();
      /* Only the air the straight edge spans: the parts of it that reach the
         edge. The hull also closes over air behind the surface - a boss
         hanging from the back of a plate's skin, the hull from the boss's foot
         to the skin's far end, holds wedges of the open back - which the edge
         never touches; floating fills none of it (the coax wall plate's hole
         was filled with 176 mm³ of steps beside its boss). */
      var d0 = H.intersect(O), dps = d0.decompose(), keep = [];
      d0.delete(); O.delete();
      for (q = 0; q < dps.length; q++) {
        var ok2 = dps[q].area() > MIN_AREA;
        if (ok2) { var xe = dps[q].intersect(touch); ok2 = xe.area() > MIN_AREA * 1e-3; xe.delete(); }
        if (ok2) keep.push(dps[q]); else dps[q].delete();
      }
      if (!keep.length) { H.delete(); return null; }
      var dip = unionAll(W, keep);
      for (q = 0; q < keep.length; q++) keep[q].delete();
      return { dip: dip, held: H };
    }
    var f0 = dipAt(S0);
    /* Float noise on an even face leaves a dip a few ten-thousandths deep:
       less than FLOAT_MIN_DEPTH on average along the edge is no dip. */
    if (f0 && f0.dip.area() / L < FLOAT_MIN_DEPTH) { f0.dip.delete(); f0.held.delete(); f0 = null; }
    if (!f0) { Wst.delete(); far.delete(); touch.delete(); return { ok: false, kind: 'flat', reason: 'nothing to float there - the surface between the two points is already straight or proud' }; }
    lap('bridge');
    var first = f0.dip, pockets = new Array(P.nS), helds = new Array(P.nS);
    pockets[js] = first; helds[js] = f0.held;
    var lo = js, hi = js, j;
    for (var dir = -1; dir <= 1; dir += 2) {
      var prev = first;
      j = js + dir;
      while (j >= 0 && j < P.nS) {
        var dj = dipAt(sectionAt(P, j));
        if (!dj || !overlaps(dj.dip, prev)) { if (dj) { dj.dip.delete(); dj.held.delete(); } break; }
        pockets[j] = dj.dip; helds[j] = dj.held; prev = dj.dip;
        if (dir < 0) lo = j; else hi = j;
        j += dir;
      }
    }
    lap('pocket');
    /* The dip at any height, the parts overlapping `ref` (a slab's dip): its
       ends, for walls that slant across the slab. The strip lives until the
       reading is released. */
    function at(z, ref) {
      var d = dipAt(sectionAtZ(P, z));
      if (!d) { var H0 = sectionAtZ(P, z).intersect(Wst), H = H0.hull(); H0.delete(); return { dip: null, held: H }; }
      var parts = d.dip.decompose(), keep = [];
      d.dip.delete();
      for (var q = 0; q < parts.length; q++) { if (ref && overlaps(parts[q], ref)) keep.push(parts[q]); else parts[q].delete(); }
      var dip = keep.length ? unionAll(W, keep) : null;
      for (q = 0; q < keep.length; q++) keep[q].delete();
      return { dip: dip, held: d.held };
    }
    return { ok: true, F: P.F, m: P.m, cuts: P.cuts, lo: lo, hi: hi, pockets: pockets, helds: helds, r: 0, r0: 0, zmin: P.zmin, zmax: P.zmax,
             reachesPlate: lo === 0, reachesFace: hi === P.nS - 1, nS: P.nS, along: sd, length: L, at: at, copied: {},
             free: function () { Wst.delete(); far.delete(); touch.delete(); } };
  }
  function floatWords(r) {
    var run = r.span ? r.span[1] - r.span[0] : 0;
    return 'Floated - ' + vol(r.addedVolume) + ' mm³ filled up to a straight edge resting on the high spots between the two points, along ' +
           mm(run) + ' mm of the dip' +
           (r.amount < 100 ? ' (' + Math.round(r.amount) + '% of the way)' : '') + '.';
  }
  var FLOAT_T = { name: 'Float', verb: 'float', nothing: 'nothing to float - the surface between the two points is already straight or proud.', words: floatWords };
  /* -> Promise of the GUN's result shape (kind 'set' ...), `along` the sweep. */
  function float(piece, a, b, opts) {
    opts = opts || {};
    var soup = piece && (piece.rawTris || piece.soup || piece);
    var skip = piece && piece.skipList !== undefined ? piece.skipList : opts.skipList;
    var amount = opts.amount == null ? 100 : Math.max(0, Math.min(100, +opts.amount));
    if (!soup || soup.length < 9) return Promise.resolve(refusal(soup, 'nothing', 'Float: there is no piece. Nothing changed.'));
    return wasmOf(opts).then(function (W) {
      var R = floatRead(W, soup, a, b, opts);
      if (!R.ok) return refusal(soup, R.kind, 'Float: ' + R.reason + '. Nothing changed.');
      var along = R.along, L = R.length;
      return Promise.resolve(fillPockets(W, soup, R, amount, skip, opts, FLOAT_T)).then(function (res) {
        if (res) { res.along = along; res.length = L; }
        return res;
      });
    });
  }

  function words(r) {
    var ends = r.reachesPlate && r.reachesFace ? 'from the plate to the face' :
               r.reachesPlate ? 'from the plate up to the gap\'s ceiling' :
               r.reachesFace ? 'from the gap\'s floor up to the face' : 'from the gap\'s floor to its ceiling';
    var full = r.amount >= 100 ? ', ' + ends : ' (' + Math.round(r.amount) + '% of the way, ' + ends.replace(/^from /, 'rising from ') + ')';
    return 'Foam sprayed - ' + vol(r.addedVolume) + ' mm³ into the gap' + full +
           (r.bridge > 0 ? '; its mouth (under ' + mm(r.mouth || 2 * r.bridge) + ' mm at its narrowest) closed flush with the outside' : '') + '.';
  }
  /* Volumes and widths a hairline gap has: enough digits to be more than 0. */
  function vol(v) { return v >= 10 ? grouped(v) : (v >= 1 ? v.toFixed(1) : v.toPrecision(2)); }
  function mm(x) { return x >= 1 ? f1(x) : String(+x.toPrecision(2)); }
  function readout(added) { return '+' + vol(added) + ' mm³'; }

  var api = { spray: spray, sprayMany: sprayMany, scan: scan, float: float, probe: probe, prepare: prepare, pocket: pocket, forget: forget, readout: readout, frameFor: frameFor,
              STEP: STEP, GROW: GROW, OVER: OVER, R_LADDER: R_LADDER, THIN: THIN };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NSO_FoamGun = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
