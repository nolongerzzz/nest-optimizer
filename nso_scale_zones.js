/* ============================================================
   nso_scale_zones.js - Scale zones: scale PART of a piece and keep the rest.
   docs/SCALE-ZONES.md. The card section is app-scale-zones.js.

   Loads as a classic script (window.NSO_ScaleZones) and as a Node module.
   No DOM, no THREE. Everything is in the piece's raw frame (rawTris: Z up,
   millimetres, 9 floats a triangle).

   A ZONE is a box or a cylinder in that frame, and says KEEP or SCALE:
     { id, kind: 'keep' | 'scale', shape: 'box', c: [x, y, z], h: [hx, hy, hz] }
     { id, kind: 'keep' | 'scale', shape: 'cyl', c: [x, y, z], axis: 0|1|2, r, hl }
   (a cylinder: centre c, its axis along raw X, Y or Z, radius r, half length hl).

   WHAT MOVES. Every vertex gets a weight w:
     - inside a KEEP zone (or on its skin) w = 0: it never moves. Keep wins.
     - when there are SCALE zones, w = 1 inside one, 0 outside them all;
     - when there are only KEEP zones, everything outside them has w = 1.
   With a Blend distance b > 0 the step is eased: w climbs from 0 at the
   zone's skin to 1 at b from it (smoothstep), so the change tapers instead
   of stepping. A vertex moves to  p + w (S(p) - p),  S the scale about a pivot.

   PARTS AND THEIR PIVOTS. The vertices with w > 0 fall into connected parts
   (joined by the piece's own edges; in Scale-zone mode, only within one
   zone, so two pillars in two zones are two parts). Each part is scaled
   about its own pivot:
     join    (the default) where the part meets what is kept: the middle of
             the points where its edges cross the zone's skin. The neck of a
             shower head, the underside of a thumb screw's head, the foot of a
             pillar - the joint stays where it is and the part grows out of it.
             A part that touches nothing kept falls back to its own middle.
     centre  the middle of the part's own box.
     base    the middle of the bottom (lowest raw Z) of the part's own box.

   SAME TRIANGLES. Nothing is cut or added: the triangles that cross a zone's
   skin stretch to join the two sizes, so a closed piece stays closed. A
   triangle turned inside out by the move (a part shrunk past the kept ring it
   joins) is a fold, and apply() refuses it in words.

   RING. opts.ring = { delta } resizes the HOLE of a cylinder Scale zone and keeps its wall as thick as it
   is; only the ring moves (see RING below, and docs/SCALE-ZONES.md). The one place triangles are added.

   FIT. fit(soup, tri, point) sizes a zone to the part the click was on: the
   cross-section through the click (the loop the point is on), walked along
   the axis while the section keeps its size, stopped where it jumps (a
   shoulder, a head, the base a pillar stands on) or ends. A round section
   gives a cylinder, any other a box, just bigger than the part. A click on an arc that is not a whole round
   part - the inside of a hoop's hole, a C hook - is a ring: a cylinder down the hole that holds its wall.
   ============================================================ */
(function (root) {
  'use strict';

  var Q = 1e4;                 // vertices weld on a 0.1 micron grid
  var TOL = 1e-6;              // a vertex on a zone's skin is in it
  var MIN_FACTOR = 0.05, MAX_FACTOR = 20;
  var AXES = ['X', 'Y', 'Z'];

  /* ---------------------------------------------------------------- index */

  /** Weld the soup: unique vertices, each triangle's three, and the vertex neighbours. */
  function index(soup) {
    var n = (soup.length / 9) | 0, map = new Map(), pos = [], tv = new Int32Array(n * 3);
    for (var t = 0; t < n; t++) {
      for (var c = 0; c < 3; c++) {
        var o = t * 9 + c * 3;
        var k = Math.round(soup[o] * Q) + ',' + Math.round(soup[o + 1] * Q) + ',' + Math.round(soup[o + 2] * Q);
        var id = map.get(k);
        if (id === undefined) { id = pos.length / 3; map.set(k, id); pos.push(soup[o], soup[o + 1], soup[o + 2]); }
        tv[t * 3 + c] = id;
      }
    }
    var nv = pos.length / 3, deg = new Int32Array(nv + 1);
    for (var i = 0; i < n * 3; i++) deg[tv[i]] += 2;
    var start = new Int32Array(nv + 1);
    for (var v = 0; v < nv; v++) start[v + 1] = start[v] + deg[v];
    var fill = start.slice(0, nv), nb = new Int32Array(start[nv]);
    for (t = 0; t < n; t++) {
      for (c = 0; c < 3; c++) {
        var a = tv[t * 3 + c], b = tv[t * 3 + (c + 1) % 3];
        if (a === b) continue;
        nb[fill[a]++] = b; nb[fill[b]++] = a;
      }
    }
    return { n: n, nv: nv, pos: new Float64Array(pos), tv: tv, start: start, fill: fill, nb: nb, soup: soup };
  }
  function neighbours(ix, v, fn) { for (var j = ix.start[v]; j < ix.fill[v]; j++) fn(ix.nb[j]); }

  /* ---------------------------------------------------------------- zones */

  function copy(z) {
    var o = { id: z.id, kind: z.kind === 'keep' ? 'keep' : 'scale', shape: z.shape === 'cyl' ? 'cyl' : 'box', c: z.c.slice() };
    if (o.shape === 'cyl') { o.axis = z.axis | 0; o.r = +z.r; o.hl = +z.hl; } else o.h = z.h.slice();
    return o;
  }
  function valid(z) {
    if (!z || !z.c || z.c.length !== 3 || !z.c.every(isFinite)) return false;
    if (z.shape === 'cyl') return z.r > 0 && z.hl > 0 && (z.axis === 0 || z.axis === 1 || z.axis === 2);
    return !!(z.h && z.h.length === 3 && z.h.every(function (v) { return v > 0; }));
  }
  /** Signed distance from the zone's skin: < 0 inside, > 0 outside. */
  function sdf(z, x, y, w) {
    var p = [x - z.c[0], y - z.c[1], w - z.c[2]], d0, d1;
    if (z.shape === 'cyl') {
      var a = z.axis, u = p[(a + 1) % 3], v = p[(a + 2) % 3];
      d0 = Math.sqrt(u * u + v * v) - z.r; d1 = Math.abs(p[a]) - z.hl;
      var o0 = Math.max(d0, 0), o1 = Math.max(d1, 0);
      return Math.sqrt(o0 * o0 + o1 * o1) + Math.min(Math.max(d0, d1), 0);
    }
    var q0 = Math.abs(p[0]) - z.h[0], q1 = Math.abs(p[1]) - z.h[1], q2 = Math.abs(p[2]) - z.h[2];
    var e0 = Math.max(q0, 0), e1 = Math.max(q1, 0), e2 = Math.max(q2, 0);
    return Math.sqrt(e0 * e0 + e1 * e1 + e2 * e2) + Math.min(Math.max(q0, q1, q2), 0);
  }
  /** The zone's box: { lo, hi }. */
  function bounds(z) {
    var h = z.shape === 'cyl' ? [z.r, z.r, z.r] : z.h.slice();
    if (z.shape === 'cyl') h[z.axis] = z.hl;
    return { lo: [z.c[0] - h[0], z.c[1] - h[1], z.c[2] - h[2]], hi: [z.c[0] + h[0], z.c[1] + h[1], z.c[2] + h[2]] };
  }
  /** Its sizes in words, in mm: "cylinder Ø10.2 × 21.0 along Z" / "box 20.0 × 20.0 × 12.0". */
  function describe(z, fmt) {
    fmt = fmt || function (v) { return (Math.round(v * 10) / 10).toFixed(1); };
    if (z.shape === 'cyl') return 'cylinder Ø' + fmt(2 * z.r) + ' × ' + fmt(2 * z.hl) + ' along ' + AXES[z.axis];
    return 'box ' + fmt(2 * z.h[0]) + ' × ' + fmt(2 * z.h[1]) + ' × ' + fmt(2 * z.h[2]);
  }

  function smooth(t) { return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t); }
  function clamp01(t) { return t < 0 ? 0 : t > 1 ? 1 : t; }

  /** The weight of one point, and the scale zone it belongs to (-1: none / keep-only mode). */
  function weightAt(zs, blend, x, y, w) {
    var wk = 1, i, d;
    for (i = 0; i < zs.keep.length; i++) {
      d = sdf(zs.keep[i], x, y, w);
      if (blend > 0) wk = Math.min(wk, clamp01(d / blend)); else if (d <= TOL) { wk = 0; break; }
      if (wk === 0) break;
    }
    if (wk === 0) return { w: 0, zone: -1 };
    var ws = 1, zone = -1;
    if (zs.scale.length) {
      ws = 0;
      for (i = 0; i < zs.scale.length; i++) {
        d = -sdf(zs.scale[i], x, y, w);
        var val = blend > 0 ? clamp01(d / blend) : (d >= -TOL ? 1 : 0);
        if (val > ws || (zone < 0 && val > 0)) { ws = val; zone = i; }
      }
    }
    var out = wk * ws;
    return { w: blend > 0 ? smooth(out) : out, zone: out > 0 ? zone : -1 };
  }
  function split(zones) {
    var keep = [], scale = [];
    (zones || []).forEach(function (z) { if (valid(z)) (z.kind === 'keep' ? keep : scale).push(z); });
    return { keep: keep, scale: scale };
  }

  /** Every vertex's weight and zone. */
  function weights(ix, zones, blend) {
    var zs = split(zones), w = new Float32Array(ix.nv), zid = new Int16Array(ix.nv);
    for (var v = 0; v < ix.nv; v++) {
      var r = weightAt(zs, blend, ix.pos[v * 3], ix.pos[v * 3 + 1], ix.pos[v * 3 + 2]);
      w[v] = r.w; zid[v] = r.zone;
    }
    return { w: w, zid: zid, zs: zs };
  }

  /* ---------------------------------------------------------------- parts */

  /**
   * The parts that move, each with its pivot. opts: { ix, blend, anchor: 'join' | 'centre' | 'base' }.
   * -> { ok, parts: [{ verts, zone, pivot, lo, hi, joined }], w, zid, moving, kept, reason }
   */
  function plan(soup, zones, opts) {
    opts = opts || {};
    var ix = opts.ix || index(soup), blend = Math.max(0, +opts.blend || 0), anchor = opts.anchor || 'join';
    var zs = split(zones);
    if (!zs.keep.length && !zs.scale.length) return { ok: false, reason: 'no zones yet - add a Keep or a Scale zone first' };
    var W = weights(ix, zones, blend), w = W.w, zid = W.zid;
    var par = new Int32Array(ix.nv), moving = 0;
    for (var v = 0; v < ix.nv; v++) { par[v] = v; if (w[v] > 0) moving++; }
    if (!moving) {
      return { ok: false, reason: zs.scale.length ? 'no part of the piece is inside a Scale zone' : 'the Keep zones hold the whole piece - nothing is left to scale' };
    }
    function find(x) { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; }
    for (v = 0; v < ix.nv; v++) {
      if (!(w[v] > 0)) continue;
      for (var j = ix.start[v]; j < ix.fill[v]; j++) {
        var u = ix.nb[j];
        if (w[u] > 0 && zid[u] === zid[v]) { var a = find(u), b = find(v); if (a !== b) par[a] = b; }
      }
    }
    var byRoot = new Map(), parts = [];
    for (v = 0; v < ix.nv; v++) {
      if (!(w[v] > 0)) continue;
      var r = find(v), P = byRoot.get(r);
      if (!P) { P = { verts: [], zone: zid[v], lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity], cross: null }; byRoot.set(r, P); parts.push(P); }
      P.verts.push(v);
      for (var k = 0; k < 3; k++) { var x = ix.pos[v * 3 + k]; if (x < P.lo[k]) P.lo[k] = x; if (x > P.hi[k]) P.hi[k] = x; }
    }
    /* where each part meets what is kept: its edges to a w = 0 vertex, cut where w falls to 0 */
    parts.forEach(function (P) {
      var clo = [Infinity, Infinity, Infinity], chi = [-Infinity, -Infinity, -Infinity], nCross = 0;
      P.verts.forEach(function (a) {
        for (var j = ix.start[a]; j < ix.fill[a]; j++) {
          var b = ix.nb[j];
          if (w[b] > 0) continue;
          var ax = ix.pos[a * 3], ay = ix.pos[a * 3 + 1], az = ix.pos[a * 3 + 2];
          var dx = ix.pos[b * 3] - ax, dy = ix.pos[b * 3 + 1] - ay, dz = ix.pos[b * 3 + 2] - az;
          var t0 = 0, t1 = 1;
          for (var it = 0; it < 30; it++) {
            var tm = (t0 + t1) / 2;
            if (weightAt(zs, blend, ax + dx * tm, ay + dy * tm, az + dz * tm).w > 0) t0 = tm; else t1 = tm;
          }
          var p = [ax + dx * t1, ay + dy * t1, az + dz * t1];
          for (var k = 0; k < 3; k++) { if (p[k] < clo[k]) clo[k] = p[k]; if (p[k] > chi[k]) chi[k] = p[k]; }
          nCross++;
        }
      });
      P.joined = nCross > 0;
      P.crossings = nCross;
      var mid = [(P.lo[0] + P.hi[0]) / 2, (P.lo[1] + P.hi[1]) / 2, (P.lo[2] + P.hi[2]) / 2];
      if (anchor === 'centre') P.pivot = mid;
      else if (anchor === 'base') P.pivot = [mid[0], mid[1], P.lo[2]];
      else P.pivot = nCross ? [(clo[0] + chi[0]) / 2, (clo[1] + chi[1]) / 2, (clo[2] + chi[2]) / 2] : mid;
      P.anchor = anchor === 'join' && !nCross ? 'centre' : anchor;
    });
    parts.sort(function (a, b) { return b.verts.length - a.verts.length; });
    return { ok: true, ix: ix, parts: parts, w: w, zid: zid, moving: moving, kept: ix.nv - moving };
  }

  function factors(f) {
    if (typeof f === 'number') return [f, f, f];
    if (f && f.length === 3) return [+f[0], +f[1], +f[2]];
    return null;
  }

  /**
   * Scale the parts. factor: a number (uniform) or [fx, fy, fz] in the raw axes.
   * opts: { ix, blend, anchor, pivot (one pivot for every part, overrides anchor) }.
   * -> { ok, soup, parts: [{ pivot, verts, lo, hi, newLo, newHi, joined, anchor }], moving, kept, folds, reason }
   */
  function apply(soup, zones, factor, opts) {
    opts = opts || {};
    if (opts.ring) return applyRing(soup, zones, opts);
    var F = factors(factor);
    if (!F || !F.every(isFinite)) return { ok: false, reason: 'the scale is not a number' };
    for (var k = 0; k < 3; k++) {
      if (!(F[k] >= MIN_FACTOR && F[k] <= MAX_FACTOR)) {
        return { ok: false, reason: 'a scale of ' + Math.round(F[k] * 1000) / 10 + '% is outside ' + (MIN_FACTOR * 100) + '% to ' + (MAX_FACTOR * 100) + '%' };
      }
    }
    var P = plan(soup, zones, opts);
    if (!P.ok) return P;
    var ix = P.ix, w = P.w, np = new Float64Array(ix.pos);
    P.parts.forEach(function (part) {
      var pv = opts.pivot ? opts.pivot.slice() : part.pivot;
      part.pivot = pv;
      var nlo = [Infinity, Infinity, Infinity], nhi = [-Infinity, -Infinity, -Infinity];
      part.verts.forEach(function (v) {
        var wv = w[v];
        for (var k = 0; k < 3; k++) {
          var x = ix.pos[v * 3 + k], s = pv[k] + (x - pv[k]) * F[k], y = x + wv * (s - x);
          np[v * 3 + k] = y;
          if (y < nlo[k]) nlo[k] = y; if (y > nhi[k]) nhi[k] = y;
        }
      });
      part.newLo = nlo; part.newHi = nhi;
    });
    /* each corner is moved from its OWN coordinates (the weld groups corners a hair apart), so a kept
       corner is bit for bit what it was and the corners of one vertex move alike */
    var pivotOf = new Map();
    P.parts.forEach(function (part) { part.verts.forEach(function (v) { pivotOf.set(v, part.pivot); }); });
    var out = new Float32Array(ix.n * 9), folds = 0, flat = 0;
    for (var t = 0; t < ix.n; t++) {
      var moved = false;
      for (var c = 0; c < 3; c++) {
        var v = ix.tv[t * 3 + c], o = t * 9 + c * 3, wv = w[v];
        if (!(wv > 0)) { out[o] = soup[o]; out[o + 1] = soup[o + 1]; out[o + 2] = soup[o + 2]; continue; }
        moved = true;
        var pv = pivotOf.get(v);
        for (var q = 0; q < 3; q++) { var x0 = soup[o + q]; out[o + q] = x0 + wv * (pv[q] + (x0 - pv[q]) * F[q] - x0); }
      }
      if (!moved) continue;
      var n0 = normal(ix.pos, ix.tv, t), n1 = normal(np, ix.tv, t);
      var l0 = Math.hypot(n0[0], n0[1], n0[2]), l1 = Math.hypot(n1[0], n1[1], n1[2]);
      if (l0 < 1e-12) continue;                                  // already a sliver: nothing to turn over
      if (l1 < 1e-9 * Math.max(1, l0)) { flat++; continue; }
      if (n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2] < 0) folds++;
    }
    var res = { ok: true, soup: out, parts: P.parts.map(function (p) {
      return { pivot: p.pivot, verts: p.verts.length, zone: p.zone, lo: p.lo, hi: p.hi, newLo: p.newLo, newHi: p.newHi, joined: p.joined, anchor: opts.pivot ? 'pivot' : p.anchor };
    }), moving: P.moving, kept: P.kept, folds: folds, flat: flat, factor: F };
    if (folds || flat) {
      res.ok = false;
      res.reason = (folds ? folds + ' face' + (folds === 1 ? '' : 's') + ' would turn inside out' : flat + ' face' + (flat === 1 ? '' : 's') + ' would flatten to nothing') +
        ' where the scaled part meets the kept one - ' + (F.some(function (f) { return f < 1; }) ? 'it is shrunk past what it joins; ' : '') +
        'scale it less, add a Blend, or move the zone\'s edge';
    }
    return res;
  }
  function normal(pos, tv, t) {
    var a = tv[t * 3] * 3, b = tv[t * 3 + 1] * 3, c = tv[t * 3 + 2] * 3;
    var ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    var vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  }

  /** A scale zone carried with its part (after a Set), so it still holds it. */
  function carry(z, pivot, factor) {
    var F = factors(factor), o = copy(z);
    o.c = [0, 1, 2].map(function (k) { return pivot[k] + (z.c[k] - pivot[k]) * F[k]; });
    if (o.shape === 'cyl') {
      var a = o.axis;
      o.hl = z.hl * F[a];
      o.r = z.r * Math.max(F[(a + 1) % 3], F[(a + 2) % 3]);
    } else o.h = z.h.map(function (v, k) { return v * F[k]; });
    return o;
  }

  /* ---------------------------------------------------------------- ring */

  /* RING: a hoop's hole made bigger (or smaller) with its wall kept as thick as it is - a curtain rod
     cradle for a thicker rod, an eye for a thicker pin. A Scale zone that is a cylinder down the hole's
     axis says which ring; scaling it would thicken the wall and drag the arm it grows out of.

     Every point of the ring goes OUT from the axis by the same distance d, less the same step toward what
     stays put (the unit direction j):   p' = p + w d (e(p) - j),   e(p) the unit direction from the axis to p.
     So the hole is still a circle, d bigger in radius, its middle moved d away from j; where e = j nothing
     moves at all, and that is where the ring grows out of the rest of the piece.

     WHAT MOVES (w) is read off the piece, one direction from the axis at a time, in the section through
     the zone's middle: B the hole's own skin, and L how much piece there is behind it (to the next skin).
       - L about the ring's own wall thickness t: that is the ring's wall - all of it moves (w = 1), so it
         stays as thick as it was;
       - L much more than t: the hole is cut into the body there - its skin moves (w = 1 at B) and w falls
         to 0 at the next skin, or 3 t in if that is nearer, so no other wall of the piece moves;
       - between the two the far skin's own share eases from 1 to 0, so the outline has no step;
       - no hole skin that way (a C hook's mouth): nothing moves.
     The piece is made fine there first (nso_densify.js: edges split at their middles, no point moved) - a
     flat side that is two long triangles has no points to bend at. */

  var RING_N = 720;
  var fineLast = null, tableLast = null;

  /* the piece made fine round one ring, and its index; the last is kept (a preview asks again and again) */
  function fineFor(soup, z, reach, spacing) {
    var D = (root && root.NSO_Densify) || (typeof require === 'function' ? require('./nso_densify.js') : null);
    var k = [z.c[0], z.c[1], z.c[2], z.hl, z.axis, Math.ceil(reach), spacing].join(',');
    if (fineLast && fineLast.src === soup && fineLast.key === k) return fineLast;
    var cur = soup;
    if (D) {
      var r = D.region(cur, { c: z.c.slice(), r: Math.hypot(reach, z.hl) }, { spacing: spacing, maxTris: 900000 });
      if (r && r.ok && r.changed) cur = r.soup;
    }
    fineLast = { src: soup, key: k, soup: cur, ix: index(cur), added: (cur.length - soup.length) / 9 };
    return fineLast;
  }

  /* The ring as the section through the zone's middle shows it: for each of RING_N directions from the axis,
     B (the hole's skin, 0 where there is none) and L (the piece behind it); r the hole, t the ring's wall. */
  function ringTable(soup, z) {
    var key = [z.c[0], z.c[1], z.c[2], z.axis, z.r].join(',');
    if (tableLast && tableLast.src === soup && tableLast.key === key) return tableLast;
    var a = z.axis, u = (a + 1) % 3, v = (a + 2) % 3, h = z.c[a], n = (soup.length / 9) | 0, seg = [], buf = [], t, i;
    for (t = 0; t < n; t++) {
      buf.length = 0;
      if (!cut(soup, t, a, h, buf)) continue;
      seg.push(buf[u] - z.c[u], buf[v] - z.c[v], buf[3 + u] - z.c[u], buf[3 + v] - z.c[v]);
    }
    var first = new Float64Array(RING_N), second = new Float64Array(RING_N);
    for (i = 0; i < RING_N; i++) {
      var th = (i + 0.5) / RING_N * 2 * Math.PI, dx = Math.cos(th), dy = Math.sin(th), t1 = Infinity, t2 = Infinity;
      for (var s = 0; s < seg.length; s += 4) {
        var ex = seg[s + 2] - seg[s], ey = seg[s + 3] - seg[s + 1], den = dx * ey - dy * ex;
        if (Math.abs(den) < 1e-12) continue;
        var tt = (seg[s] * ey - seg[s + 1] * ex) / den, ss = (seg[s] * dy - seg[s + 1] * dx) / den;
        if (ss < -1e-9 || ss > 1 + 1e-9 || tt <= 1e-9) continue;
        if (tt < t1 - 1e-6) { t2 = t1; t1 = tt; } else if (tt > t1 + 1e-6 && tt < t2) t2 = tt;
      }
      first[i] = t1; second[i] = t2;
    }
    /* the hole: the skin nearest the axis, and every direction whose first skin is about that far */
    var near = [];
    for (i = 0; i < RING_N; i++) if (isFinite(first[i]) && first[i] <= z.r) near.push(first[i]);
    near.sort(function (p, q) { return p - q; });
    var T = { src: soup, key: key, ok: false, B: new Float64Array(RING_N), L: new Float64Array(RING_N) };
    tableLast = T;
    if (near.length < RING_N / 8) return T;
    var r = near[Math.floor(near.length * 0.25)], walls = [];
    for (i = 0; i < RING_N; i++) {
      if (!(first[i] >= r * 0.93 && first[i] <= r * 1.03 + 0.05)) continue;          // the hole's own skin, not a wall that runs off it
      T.B[i] = first[i];
      T.L[i] = isFinite(second[i]) ? second[i] - first[i] : 0;
      if (T.L[i] > 0) walls.push(T.L[i]);
    }
    if (walls.length < RING_N / 8) return T;
    walls.sort(function (p, q) { return p - q; });
    /* the hole's size is read off the piece's own points on its skin (a flat facet between two of them is a
       little nearer the axis than the round hole it stands for) */
    var rim = [];
    for (i = 0; i < soup.length; i += 3) {
      if (Math.abs(soup[i + a] - z.c[a]) > z.hl + TOL) continue;
      var ru = soup[i + u] - z.c[u], rv = soup[i + v] - z.c[v], rr = Math.hypot(ru, rv);
      if (!(rr >= r * 0.99 && rr <= r * 1.006)) continue;
      var rt = Math.atan2(rv, ru);
      if (rt < 0) rt += 2 * Math.PI;
      if (T.B[Math.min(RING_N - 1, Math.floor(rt / (2 * Math.PI) * RING_N))] > 0) rim.push(rr);
    }
    if (rim.length >= 8) { rim.sort(function (p, q) { return p - q; }); r = rim[Math.floor(rim.length * 0.8)]; }
    var tw = walls[Math.floor(walls.length * 0.25)];
    T.r = r; T.t = tw <= 1.2 * r ? tw : 0;                      // a hole in a slab has no wall of its own
    T.cover = walls.length / RING_N;
    var N = RING_N, d, m, deg = N / 360;
    /* how much of the far skin goes with the hole, by direction: 1 where it is the ring's wall, 0 where the
       hole is cut into the body. A short run of thin piece (the end of a pocket near the hole) is body. */
    var K = new Float64Array(N);
    for (i = 0; i < N; i++) K[i] = T.B[i] > 0 && T.t > 0 && T.L[i] > 0 ? 1 - smooth((T.L[i] - 1.15 * T.t) / (0.45 * T.t)) : 0;
    var start = 0;
    while (start < N && K[start] > 0.5) start++;
    if (start < N) {
      for (var c0 = 0; c0 < N;) {
        var a0 = (start + c0) % N;
        if (!(K[a0] > 0.5)) { c0++; continue; }
        var len = 0;
        while (len < N && K[(a0 + len) % N] > 0.5) len++;
        if (len < 40 * deg) for (d = -Math.round(3 * deg); d < len + 3 * deg; d++) K[(a0 + d + N) % N] = 0;
        c0 += len;
      }
    }
    /* how far in from the hole's skin the move dies where the hole is cut into the body: to the next skin, or
       3 t in - and never growing faster round the hole than along it, so a pocket's corner is not a step */
    var cap = Math.max(3 * T.t, r), Le = new Float64Array(N), slope = 2 * Math.PI / N * r;
    for (i = 0; i < N; i++) Le[i] = T.B[i] > 0 ? (T.L[i] > 0 ? Math.min(T.L[i], cap) : cap) : Infinity;
    for (var pass = 0; pass < 2; pass++) {
      for (i = 1; i < 2 * N; i++) { m = i % N; var pm = (i - 1) % N; if (Le[pm] + slope < Le[m]) Le[m] = Le[pm] + slope; }
      for (i = 2 * N - 1; i > 0; i--) { m = (i - 1) % N; var nm = i % N; if (Le[nm] + slope < Le[m]) Le[m] = Le[nm] + slope; }
    }
    /* eased over a few degrees, so the end of the ring's wall is not a step in what moves */
    var K2 = new Float64Array(N), win = Math.round(6 * deg);
    for (i = 0; i < N; i++) {
      if (!(T.B[i] > 0)) continue;
      var sum = 0, cnt = 0;
      for (d = -win; d <= win; d++) { m = (i + d + N) % N; if (T.B[m] > 0) { sum += K[m]; cnt++; } }
      K2[i] = sum / cnt;
    }
    /* past each end of the hole's skin (where a C hook's hole runs out into the arm's own wall, and its tip)
       the move tapers off over 25 degrees */
    var A = new Float64Array(N), B2 = new Float64Array(T.B), ext = Math.round(25 * deg);
    for (i = 0; i < N; i++) {
      if (T.B[i] > 0) { A[i] = 1; continue; }
      for (d = 1; d <= ext; d++) {
        var p = (i + d) % N, q = (i - d + N) % N, src = T.B[p] > 0 ? p : T.B[q] > 0 ? q : -1;
        if (src < 0) continue;
        B2[i] = T.B[src]; K2[i] = K2[src]; Le[i] = Le[src]; T.L[i] = T.L[src]; A[i] = 1 - smooth((d - 1) / ext);
        break;
      }
    }
    T.K = K2; T.Le = Le; T.A = A; T.B = B2;
    T.reach = 0;                                                // how far from the hole's skin anything moves
    for (i = 0; i < N; i++) if (A[i] > 0) T.reach = Math.max(T.reach, K2[i] > 0 && T.L[i] > 0 ? Math.max(T.L[i], Le[i]) : Le[i]);
    /* WHERE THE RING GROWS OUT OF THE PIECE (what Join holds still). A C hook - its hole's skin has one end
       that is a free tip and one that runs into the body - grows from that second end: the mouth's corner
       stays and the hook opens away from it. Any other ring: the middle of the directions where the hole
       is cut into the body (none: a ring that joins nothing, and its middle stays). */
    var runS = -1, runL = 0;
    for (i = 0; i < N; i++) {
      if (A[i] === 1 && A[(i - 1 + N) % N] !== 1) {
        var l2 = 0;
        while (l2 < N && A[(i + l2) % N] === 1) l2++;
        if (l2 > runL) { runL = l2; runS = i; }
      }
    }
    var jx = 0, jy = 0, an, ends = [];
    if (runS >= 0 && runL < N) {
      var e0 = runS, e1 = (runS + runL - 1) % N;
      if (K2[e0] < 0.5) ends.push(e0);
      if (K2[e1] < 0.5) ends.push(e1);
    }
    if (ends.length === 1 && T.t > 0) {
      an = (ends[0] + 0.5) / N * 2 * Math.PI;
      T.j = [Math.cos(an), Math.sin(an)]; T.hook = true;
    } else {
      for (i = 0; i < N; i++) {
        if (!(A[i] === 1) || K[i] > 0.5) continue;
        an = (i + 0.5) / N * 2 * Math.PI;
        jx += Math.cos(an); jy += Math.sin(an);
      }
      var jl = Math.hypot(jx, jy);
      T.j = jl > N * 0.004 ? [jx / jl, jy / jl] : [0, 0];
    }
    T.ok = true;
    return T;
  }

  /* how far a point of the ring goes with it: du, dv from the axis */
  function ringWeight(T, du, dv) {
    var rho = Math.hypot(du, dv);
    if (rho < 1e-9) return 0;
    var th = Math.atan2(dv, du);
    if (th < 0) th += 2 * Math.PI;
    var i = Math.min(RING_N - 1, Math.floor(th / (2 * Math.PI) * RING_N)), B = T.B[i];
    if (!(B > 0)) return 0;
    if (rho <= B) return T.A[i];
    if (T.L[i] > 0 && rho > B + T.L[i] + Math.max(0.3, 0.1 * T.t)) return 0;      // past the next skin: another part of the piece
    return T.A[i] * (1 - (1 - T.K[i]) * smooth((rho - B) / T.Le[i]));
  }

  /** The hole a cylinder zone is on: -> { ok, inner (its radius), wall (the ring's wall, 0: none), j (toward where it joins) } */
  function ringOf(soup, z) {
    if (!z || z.shape !== 'cyl' || !valid(z)) return { ok: false };
    var T = ringTable(soup, z);
    return T.ok ? { ok: true, inner: T.r, wall: T.t, j: T.j.slice(), cover: T.cover } : { ok: false };
  }

  /**
   * Resize the holes of the cylinder Scale zones. opts.ring: { delta (mm on the radius), spacing }.
   * opts.anchor: 'join' (the default: where the ring grows out of the piece stays put) | 'centre' (the hole's
   * middle does); opts.pivot: a point of the piece that stays put instead.
   * -> as apply(), each part with ring: { inner, newInner, wall, delta, j, axis }, and base (the soup the
   *    result is a move of: the piece made fine round the ring) and added (triangles that took).
   */
  function applyRing(soup, zones, opts) {
    var ring = opts.ring, d = +ring.delta, zs = split(zones);
    if (!isFinite(d)) return { ok: false, reason: 'the hole size is not a number' };
    var rz = zs.scale.filter(function (z) { return z.shape === 'cyl'; });
    if (!rz.length) return { ok: false, reason: 'Ring needs a cylinder Scale zone down the hole - press + Scale and click the inside of the hole' };
    var parts = [], cur = soup, added = 0, bad = null;
    rz.forEach(function (z) {
      if (bad) return;
      var T = ringTable(soup, z);
      if (!T.ok) { bad = 'no hole runs down the middle of that zone - press + Scale and click the inside of the hole, so the cylinder sits on its axis'; return; }
      if (!(T.r + d > 0.1)) { bad = 'that would close the hole (it is Ø' + (Math.round(T.r * 20) / 10) + ' mm now)'; return; }
      var a = z.axis, u = (a + 1) % 3, v = (a + 2) % 3, j = T.j, anchor = opts.anchor === 'centre' ? 'centre' : 'join';
      if (opts.pivot) {
        var pu = opts.pivot[u] - z.c[u], pv = opts.pivot[v] - z.c[v], pl = Math.hypot(pu, pv);
        j = pl > 1e-6 ? [pu / pl, pv / pl] : [0, 0]; anchor = 'pivot';
      } else if (anchor === 'centre') j = [0, 0];
      else if (!(j[0] || j[1])) anchor = 'centre';
      var reach = T.r + T.reach + Math.abs(d) + 1;
      var fine = fineFor(cur, z, reach, ring.spacing > 0 ? ring.spacing : Math.min(2, Math.max(0.75, T.r / 6)));
      added += fine.added; cur = fine.soup;
      var pivot = z.c.slice();
      pivot[u] += T.r * j[0]; pivot[v] += T.r * j[1];
      parts.push({ z: z, T: T, a: a, u: u, v: v, j: j, anchor: anchor, pivot: pivot, verts: 0,
        lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity], newLo: [Infinity, Infinity, Infinity], newHi: [-Infinity, -Infinity, -Infinity] });
    });
    if (bad) return { ok: false, reason: bad };
    var ix = index(cur), w = new Float32Array(ix.nv), owner = new Int16Array(ix.nv).fill(-1), np = new Float64Array(ix.pos), moving = 0;
    var o3 = [0, 0, 0];
    function move(P, x, y, zc, wv) {
      o3[0] = x; o3[1] = y; o3[2] = zc;
      var du = o3[P.u] - P.z.c[P.u], dv = o3[P.v] - P.z.c[P.v], l = Math.hypot(du, dv);
      if (l < 1e-9) return;
      o3[P.u] += wv * d * (du / l - P.j[0]);
      o3[P.v] += wv * d * (dv / l - P.j[1]);
    }
    for (var vx = 0; vx < ix.nv; vx++) {
      var x = ix.pos[vx * 3], y = ix.pos[vx * 3 + 1], zc = ix.pos[vx * 3 + 2], keep = false;
      for (var q = 0; q < zs.keep.length && !keep; q++) if (sdf(zs.keep[q], x, y, zc) <= TOL) keep = true;
      if (keep) continue;
      for (var pi = 0; pi < parts.length; pi++) {
        var P = parts[pi], pt = [x, y, zc];
        if (Math.abs(pt[P.a] - P.z.c[P.a]) > P.z.hl + TOL) continue;
        var wv = ringWeight(P.T, pt[P.u] - P.z.c[P.u], pt[P.v] - P.z.c[P.v]);
        if (!(wv > 0)) continue;
        w[vx] = wv; owner[vx] = pi; moving++; P.verts++;
        move(P, x, y, zc, wv);
        for (var k = 0; k < 3; k++) {
          np[vx * 3 + k] = o3[k];
          if (wv > 0.999) {
            if (pt[k] < P.lo[k]) P.lo[k] = pt[k]; if (pt[k] > P.hi[k]) P.hi[k] = pt[k];
            if (o3[k] < P.newLo[k]) P.newLo[k] = o3[k]; if (o3[k] > P.newHi[k]) P.newHi[k] = o3[k];
          }
        }
        break;
      }
    }
    if (!moving) return { ok: false, reason: 'no part of the piece is on that ring' };
    var out = new Float32Array(ix.n * 9), folds = 0, flat = 0;
    for (var t = 0; t < ix.n; t++) {
      var moved = false;
      for (var c = 0; c < 3; c++) {
        var vi = ix.tv[t * 3 + c], o = t * 9 + c * 3;
        if (!(w[vi] > 0)) { out[o] = cur[o]; out[o + 1] = cur[o + 1]; out[o + 2] = cur[o + 2]; continue; }
        moved = true;
        move(parts[owner[vi]], cur[o], cur[o + 1], cur[o + 2], w[vi]);
        out[o] = o3[0]; out[o + 1] = o3[1]; out[o + 2] = o3[2];
      }
      if (!moved) continue;
      var n0 = normal(ix.pos, ix.tv, t), n1 = normal(np, ix.tv, t);
      var l0 = Math.hypot(n0[0], n0[1], n0[2]), l1 = Math.hypot(n1[0], n1[1], n1[2]);
      if (l0 < 1e-12) continue;
      /* a needle (three points all but in a line, as fine edges on a rounded corner are) has no side to turn */
      if (l0 / longest(ix.pos, ix.tv, t) < 0.03 || l1 / longest(np, ix.tv, t) < 0.03) continue;
      if (n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2] < 0) folds++;
    }
    var res = { ok: true, soup: out, base: cur, added: added, moving: moving, kept: ix.nv - moving, folds: folds, flat: flat, factor: [1, 1, 1],
      parts: parts.map(function (P) {
        return { pivot: P.pivot, verts: P.verts, zone: zs.scale.indexOf(P.z), lo: P.lo, hi: P.hi, newLo: P.newLo, newHi: P.newHi, joined: P.anchor !== 'centre', anchor: P.anchor,
          ring: { inner: P.T.r, newInner: P.T.r + d, wall: P.T.t, delta: d, j: P.j.slice(), axis: P.a } };
      }) };
    if (folds || flat) {
      res.ok = false;
      res.reason = (folds ? folds + ' face' + (folds === 1 ? '' : 's') + ' would turn inside out' : flat + ' face' + (flat === 1 ? '' : 's') + ' would flatten to nothing') +
        ' - the hole would ' + (d > 0 ? 'grow through the piece round it' : 'shrink past its own wall') + '; change it less' + (opts.anchor === 'centre' || opts.pivot ? ', or let Join say what stays put' : '');
    }
    return res;
  }

  function longest(pos, tv, t) {
    var a = tv[t * 3] * 3, b = tv[t * 3 + 1] * 3, c = tv[t * 3 + 2] * 3;
    return Math.max(Math.hypot(pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]),
      Math.hypot(pos[c] - pos[b], pos[c + 1] - pos[b + 1], pos[c + 2] - pos[b + 2]),
      Math.hypot(pos[a] - pos[c], pos[a + 1] - pos[c + 1], pos[a + 2] - pos[c + 2])) || 1;
  }

  /** A ring's zone after a Set: its axis went with the hole and it is that much wider. part: its row from apply(). */
  function carryRing(z, part) {
    var o = copy(z), R = part && part.ring;
    if (!R || o.shape !== 'cyl') return o;
    var u = (o.axis + 1) % 3, v = (o.axis + 2) % 3;
    o.c[u] -= R.delta * R.j[0]; o.c[v] -= R.delta * R.j[1];
    o.r = Math.max(0.1, o.r + R.delta);
    return o;
  }

  /* ---------------------------------------------------------------- fit */

  /* the points where the plane x[a] = h cuts triangle t (0 or 2 of them) */
  function cut(soup, t, a, h, out) {
    var o = t * 9, got = 0;
    for (var e = 0; e < 3; e++) {
      var i = o + e * 3, j = o + ((e + 1) % 3) * 3;
      var da = soup[i + a] - h, db = soup[j + a] - h;
      if ((da < 0 && db >= 0) || (da >= 0 && db < 0)) {
        var s = da / (da - db);
        out.push(soup[i] + (soup[j] - soup[i]) * s, soup[i + 1] + (soup[j + 1] - soup[i + 1]) * s, soup[i + 2] + (soup[j + 2] - soup[i + 2]) * s);
        got++;
      }
    }
    if (got !== 2) { out.length -= got * 3; return false; }
    return true;
  }

  /* The loop of the section x[a] = h that the click point is on: the slice's segments chained into
     loops through the triangles' shared edges, and the smallest whose box holds the point (else the nearest). */
  function loopAt(ix, a, h, point) {
    var soup = ix.soup, edgeOwner = new Map(), segs = [], pts = [];
    var par = [];
    function find(x) { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; }
    for (var t = 0; t < ix.n; t++) {
      var o = t * 9;
      var lo = Math.min(soup[o + a], soup[o + 3 + a], soup[o + 6 + a]), hi = Math.max(soup[o + a], soup[o + 3 + a], soup[o + 6 + a]);
      if (!(lo < h && hi > h)) continue;
      var before = pts.length;
      if (!cut(soup, t, a, h, pts)) continue;
      var s = segs.length;
      segs.push(t);
      par.push(s);
      for (var e = 0; e < 3; e++) {
        var va = ix.tv[t * 3 + e], vb = ix.tv[t * 3 + (e + 1) % 3];
        var key = va < vb ? va + '_' + vb : vb + '_' + va, other = edgeOwner.get(key);
        if (other === undefined) edgeOwner.set(key, s); else { var r1 = find(other), r2 = find(s); if (r1 !== r2) par[r1] = r2; }
      }
      void before;
    }
    if (!segs.length) return null;
    var u = (a + 1) % 3, v = (a + 2) % 3, loops = new Map();
    for (var i = 0; i < segs.length; i++) {
      var r = find(i), L = loops.get(r);
      if (!L) { L = { pts: [], lo: [Infinity, Infinity], hi: [-Infinity, -Infinity], near: Infinity }; loops.set(r, L); }
      for (var q = 0; q < 2; q++) {
        var x = pts[i * 6 + q * 3 + u], y = pts[i * 6 + q * 3 + v];
        L.pts.push(x, y);
        if (x < L.lo[0]) L.lo[0] = x; if (x > L.hi[0]) L.hi[0] = x;
        if (y < L.lo[1]) L.lo[1] = y; if (y > L.hi[1]) L.hi[1] = y;
      }
      var d = segDist(point[u], point[v], pts[i * 6 + u], pts[i * 6 + v], pts[i * 6 + 3 + u], pts[i * 6 + 3 + v]);
      if (d < L.near) L.near = d;
    }
    var best = null, pad = 1e-3;
    loops.forEach(function (L) {
      var holds = point[u] >= L.lo[0] - pad && point[u] <= L.hi[0] + pad && point[v] >= L.lo[1] - pad && point[v] <= L.hi[1] + pad;
      L.area = (L.hi[0] - L.lo[0]) * (L.hi[1] - L.lo[1]);
      L.holds = holds;
      if (!best || (holds && !best.holds) || (holds === best.holds && (holds ? L.area < best.area : L.near < best.near))) best = L;
    });
    return best;
  }
  function segDist(px, py, ax, ay, bx, by) {
    var dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy, t = l > 0 ? ((px - ax) * dx + (py - ay) * dy) / l : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    return Math.hypot(px - ax - t * dx, py - ay - t * dy);
  }

  /* the fit along one axis from one clicked point */
  function fitAxis(ix, a, point, extentLo, extentHi) {
    var soup = ix.soup, u = (a + 1) % 3, v = (a + 2) % 3, span = extentHi - extentLo;
    var h0 = point[a], step0 = Math.max(1e-3, span * 1e-4), L = null;
    /* the plane through the click; a click on a face square to the axis (a cap) slides off it either way */
    var tries = [h0, h0 - step0 * 20, h0 + step0 * 20, h0 - span * 0.01, h0 + span * 0.01];
    for (var i = 0; i < tries.length && !L; i++) {
      if (tries[i] <= extentLo || tries[i] >= extentHi) continue;
      var cand = loopAt(ix, a, tries[i], point);
      if (cand && (cand.holds || cand.near < span * 0.02)) { L = cand; h0 = tries[i]; }
    }
    if (!L) return null;
    var cu = (L.lo[0] + L.hi[0]) / 2, cv = (L.lo[1] + L.hi[1]) / 2, R0 = 0, Rin = Infinity;
    for (i = 0; i < L.pts.length; i += 2) {
      var d = Math.hypot(L.pts[i] - cu, L.pts[i + 1] - cv);
      if (d > R0) R0 = d; if (d < Rin) Rin = d;
    }
    if (!(R0 > 0)) return null;
    var Rlim = Math.max(2.5 * R0, R0 + 3);
    /* the triangles near the axis, binned along it */
    var step = Math.min(0.5, Math.max(0.02, R0 / 8)), nb = Math.max(1, Math.ceil(span / step) + 1), bins = [];
    for (i = 0; i < nb; i++) bins.push([]);
    for (var t = 0; t < ix.n; t++) {
      var o = t * 9, alo = Infinity, ahi = -Infinity, ulo = Infinity, uhi = -Infinity, vlo = Infinity, vhi = -Infinity;
      for (var c = 0; c < 3; c++) {
        var pa = soup[o + c * 3 + a], pu = soup[o + c * 3 + u], pv = soup[o + c * 3 + v];
        if (pa < alo) alo = pa; if (pa > ahi) ahi = pa;
        if (pu < ulo) ulo = pu; if (pu > uhi) uhi = pu;
        if (pv < vlo) vlo = pv; if (pv > vhi) vhi = pv;
      }
      if (ulo > cu + Rlim || uhi < cu - Rlim || vlo > cv + Rlim || vhi < cv - Rlim) continue;
      var b0 = Math.max(0, Math.floor((alo - extentLo) / step)), b1 = Math.min(nb - 1, Math.floor((ahi - extentLo) / step));
      for (var b = b0; b <= b1; b++) bins[b].push(t);
    }
    var buf = [];
    function measure(h) {
      var b = Math.floor((h - extentLo) / step);
      if (b < 0 || b >= nb) return null;
      var max = -1, n = 0, lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
      bins[b].forEach(function (t) {
        buf.length = 0;
        if (!cut(soup, t, a, h, buf)) return;
        for (var q = 0; q < 6; q += 3) {
          var du = buf[q + u] - cu, dv = buf[q + v] - cv, d = Math.sqrt(du * du + dv * dv);
          if (d > Rlim) continue;
          n++;
          if (d > max) max = d;
          if (buf[q + u] < lo[0]) lo[0] = buf[q + u]; if (buf[q + u] > hi[0]) hi[0] = buf[q + u];
          if (buf[q + v] < lo[1]) lo[1] = buf[q + v]; if (buf[q + v] > hi[1]) hi[1] = buf[q + v];
        }
      });
      return n ? { max: max, lo: lo, hi: hi } : null;
    }
    /* The axis. One section of a thread is off its axis (a single-start thread's section is a spiral, its box
       shifted by up to the thread's depth), so the middle is taken over the sections a little either side -
       a turn of a thread sweeps every angle - and only those the size of the clicked one, so a shoulder near
       the click does not pull it over. */
    var uLo = L.lo[0], uHi = L.hi[0], vLo = L.lo[1], vHi = L.hi[1], win = Math.max(R0, 2), ns = 24;
    for (i = -ns; i <= ns; i++) {
      var hs = h0 + win * i / ns, ms = measure(hs);
      if (!ms || ms.max > R0 * 1.35 + 0.3 || ms.max < R0 * 0.5) continue;
      if (ms.lo[0] < uLo) uLo = ms.lo[0]; if (ms.hi[0] > uHi) uHi = ms.hi[0];
      if (ms.lo[1] < vLo) vLo = ms.lo[1]; if (ms.hi[1] > vHi) vHi = ms.hi[1];
    }
    cu = (uLo + uHi) / 2; cv = (vLo + vHi) / 2;
    var aspect = Math.min(uHi - uLo, vHi - vLo) / Math.max(uHi - uLo, vHi - vLo);
    R0 = 0; Rin = Infinity;
    for (i = 0; i < L.pts.length; i += 2) {
      var dd = Math.hypot(L.pts[i] - cu, L.pts[i + 1] - cv);
      if (dd > R0) R0 = dd; if (dd < Rin) Rin = dd;
    }
    var m0 = measure(h0);
    if (m0 && m0.max > R0) R0 = m0.max;
    var round = Rin / R0 > 0.75 && aspect > 0.9;
    var Rhi = R0 * 1.02 + 0.05, Rlo = R0 * 0.6;
    function ok(h) { var m = measure(h); return !!(m && m.max <= Rhi && m.max >= Rlo); }
    if (!ok(h0)) return null;
    var run = { R: R0, lo: [L.lo[0], L.lo[1]], hi: [L.hi[0], L.hi[1]] };
    function walk(dir) {
      var hOk = h0, h = h0;
      for (;;) {
        h += dir * step;
        if (h <= extentLo || h >= extentHi) return dir > 0 ? extentHi + step * 0.01 : extentLo - step * 0.01;
        var m = measure(h);
        if (!(m && m.max <= Rhi && m.max >= Rlo)) break;
        if (m.max > run.R) run.R = m.max;
        if (m.lo[0] < run.lo[0]) run.lo[0] = m.lo[0]; if (m.hi[0] > run.hi[0]) run.hi[0] = m.hi[0];
        if (m.lo[1] < run.lo[1]) run.lo[1] = m.lo[1]; if (m.hi[1] > run.hi[1]) run.hi[1] = m.hi[1];
        hOk = h;
      }
      var hBad = h;
      for (var it = 0; it < 18; it++) { var hm = (hOk + hBad) / 2; if (ok(hm)) hOk = hm; else hBad = hm; }
      return hBad + dir * 1e-3;
    }
    var hiEnd = walk(1), loEnd = walk(-1);
    return { axis: a, cu: cu, cv: cv, R: run.R, round: round, lo: loEnd, hi: hiEnd, len: hiEnd - loEnd, box: run, h: h0 };
  }

  /* ---- a ring: the click is on an arc (a hoop's hole, a C hook, an eye) ---- */

  function circle3(ax, ay, bx, by, cx, cy) {
    var d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    if (Math.abs(d) < 1e-9) return null;
    var a2 = ax * ax + ay * ay, b2 = bx * bx + by * by, c2 = cx * cx + cy * cy;
    var x = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d, y = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
    return { x: x, y: y, r: Math.hypot(ax - x, ay - y) };
  }
  /* least squares circle through pts (flat u, v pairs) picked by idx */
  function circleLsq(pts, idx) {
    var n = idx.length, mx = 0, my = 0, i, x, y;
    for (i = 0; i < n; i++) { mx += pts[idx[i] * 2]; my += pts[idx[i] * 2 + 1]; }
    mx /= n; my /= n;
    var suu = 0, suv = 0, svv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
    for (i = 0; i < n; i++) {
      x = pts[idx[i] * 2] - mx; y = pts[idx[i] * 2 + 1] - my;
      suu += x * x; suv += x * y; svv += y * y; suuu += x * x * x; svvv += y * y * y; suvv += x * y * y; svuu += y * x * x;
    }
    var det = suu * svv - suv * suv;
    if (Math.abs(det) < 1e-12) return null;
    var bu = (suuu + suvv) / 2, bv = (svvv + svuu) / 2;
    var cu = (bu * svv - bv * suv) / det, cv = (bv * suu - bu * suv) / det;
    return { x: cu + mx, y: cv + my, r: Math.sqrt(cu * cu + cv * cv + (suu + svv) / n) };
  }
  /* how much of a turn the angles cover (degrees): a full turn less the widest gap */
  function sweep(ang) {
    if (ang.length < 2) return 0;
    ang.sort(function (p, q) { return p - q; });
    var gap = ang[0] + 2 * Math.PI - ang[ang.length - 1];
    for (var i = 1; i < ang.length; i++) if (ang[i] - ang[i - 1] > gap) gap = ang[i] - ang[i - 1];
    return (2 * Math.PI - gap) * 180 / Math.PI;
  }

  /* The ring through one click, along one axis: the arc the click is on, in the section through it; whether
     the click is on its hole (the face looks at the middle) or its outside; and the wall, by rays from the
     middle. -> { axis, cu, cv, r, sweep, hole, bore, outer, lo, hi } or null. */
  function ringAxis(ix, a, tri, point, extentLo, extentHi) {
    var soup = ix.soup, u = (a + 1) % 3, v = (a + 2) % 3, h0 = point[a];
    if (!(h0 > extentLo && h0 < extentHi)) return null;
    var seg = [], t, buf = [];
    for (t = 0; t < ix.n; t++) {
      var o = t * 9, lo = Math.min(soup[o + a], soup[o + 3 + a], soup[o + 6 + a]), hi = Math.max(soup[o + a], soup[o + 3 + a], soup[o + 6 + a]);
      if (!(lo < h0 && hi > h0)) continue;
      buf.length = 0;
      if (!cut(soup, t, a, h0, buf)) continue;
      seg.push(buf[u], buf[v], buf[3 + u], buf[3 + v]);
    }
    var np = seg.length / 2;
    if (np < 12) return null;
    /* the two ends of the nearest segment, and the points round it, nearest first */
    var pu = point[u], pv = point[v], near = -1, nd = Infinity, i;
    for (i = 0; i < seg.length; i += 4) { var d = segDist(pu, pv, seg[i], seg[i + 1], seg[i + 2], seg[i + 3]); if (d < nd) { nd = d; near = i; } }
    var ax = seg[near], ay = seg[near + 1], bx = seg[near + 2], by = seg[near + 3];
    if (Math.hypot(ax - bx, ay - by) < 1e-6) return null;
    /* the section's outline as a chain: which segments meet at each point */
    var at = new Map();
    function key(k) { return Math.round(seg[k * 2] * 2e3) + ',' + Math.round(seg[k * 2 + 1] * 2e3); }
    for (i = 0; i < np; i++) { var kk = key(i), L = at.get(kk); if (!L) at.set(kk, L = []); L.push(i); }
    /* the points one after another from point k (an end of segment k >> 1), away from that segment */
    function run(k, max) {
      var out = [], sgm = k >> 1, seen = new Set([sgm]);
      while (out.length < max) {
        var L2 = at.get(key(k)), nxt = -1, cnt = 0;
        for (var q = 0; q < L2.length; q++) if ((L2[q] >> 1) !== sgm && !seen.has(L2[q] >> 1)) { nxt = L2[q]; cnt++; }
        if (cnt !== 1) break;                                   // the outline ends or forks here
        sgm = nxt >> 1; seen.add(sgm);
        k = nxt ^ 1;                                            // that segment's other end
        out.push(k);
      }
      return out;
    }
    var k0 = near / 2, left = run(k0, 400), right = run(k0 + 1, 400);
    function tolOf(r) { return Math.max(0.05, r * 0.012); }
    function fits(C, idx) { var tl = tolOf(C.r); return idx.every(function (k) { return Math.abs(Math.hypot(seg[k * 2] - C.x, seg[k * 2 + 1] - C.y) - C.r) <= tl; }); }
    /* a first circle on a few points either side of the click (the click may be near the arc's end, so
       lopsided too), then the arc grown a point at a time while the next one is still on it */
    var best = null, seeds = [[4, 4], [3, 3], [6, 1], [1, 6], [7, 0], [0, 7]];
    for (i = 0; i < seeds.length && !best; i++) {
      var nl = Math.min(seeds[i][0], left.length), nr = Math.min(seeds[i][1], right.length);
      var idx = [k0, k0 + 1].concat(left.slice(0, nl), right.slice(0, nr));
      if (idx.length < 6) continue;
      var C = circleLsq(seg, idx);
      if (C && C.r > 0.3 && C.r < 1e4 && fits(C, idx)) best = { C: C, inl: idx, nl: nl, nr: nr };
    }
    if (!best) return null;
    var grew = true;
    while (grew) {
      grew = false;
      [[left, 'nl'], [right, 'nr']].forEach(function (side) {
        var arr = side[0], n = best[side[1]];
        if (n >= arr.length) return;
        var k = arr[n], C0 = best.C;
        if (Math.abs(Math.hypot(seg[k * 2] - C0.x, seg[k * 2 + 1] - C0.y) - C0.r) > tolOf(C0.r)) { best[side[1]] = arr.length = n; return; }
        var idx2 = best.inl.concat([k]), C1 = circleLsq(seg, idx2);
        if (!C1 || !fits(C1, idx2)) { best[side[1]] = arr.length = n; return; }
        best.C = C1; best.inl = idx2; best[side[1]] = n + 1; grew = true;
      });
    }
    if (best.inl.length < 8) return null;
    var Cc = best.C, tol = Math.max(0.05, Cc.r * 0.015);
    if (Math.abs(Math.hypot(pu - Cc.x, pv - Cc.y) - Cc.r) > tol * 2 + 0.05) return null;       // the click is not on that arc
    var ang = best.inl.map(function (k) { return Math.atan2(seg[k * 2 + 1] - Cc.y, seg[k * 2] - Cc.x); });
    var sw = sweep(ang.slice());
    if (sw < 100 || sw > 359) sw = sw > 359 ? 360 : sw;
    if (sw < 100) return null;
    /* the clicked face looks at the middle: the click is on the hole */
    var nrm = normal(ix.pos, ix.tv, tri), hole = nrm[u] * (pu - Cc.x) + nrm[v] * (pv - Cc.y) < 0;
    /* the wall: from the middle out along rays through the arc, the next skin past it (or the one before) */
    var past = [], before = [], rays = Math.min(ang.length, 72), stepR = ang.length / rays;
    for (i = 0; i < rays; i++) {
      var th = ang[Math.floor(i * stepR)], dx = Math.cos(th), dy = Math.sin(th), tOut = Infinity, tIn = -Infinity;
      for (var s = 0; s < seg.length; s += 4) {
        var ex = seg[s + 2] - seg[s], ey = seg[s + 3] - seg[s + 1], den = dx * ey - dy * ex;
        if (Math.abs(den) < 1e-12) continue;
        var qx = seg[s] - Cc.x, qy = seg[s + 1] - Cc.y, tt = (qx * ey - qy * ex) / den, ss = (qx * dy - qy * dx) / den;
        if (ss < -1e-9 || ss > 1 + 1e-9 || tt <= 0) continue;
        if (tt > Cc.r + tol * 2 && tt < tOut) tOut = tt;
        if (tt < Cc.r - tol * 2 && tt > tIn) tIn = tt;
      }
      if (isFinite(tOut)) past.push(tOut);
      if (isFinite(tIn)) before.push(tIn);
    }
    function median(arr) { arr.sort(function (p, q) { return p - q; }); return arr[arr.length >> 1]; }
    var bore, outer;
    if (hole) {
      bore = Cc.r;
      outer = past.length >= rays / 2 ? median(past) : Cc.r + Math.max(2, Cc.r * 0.3);
      outer = Math.min(outer, Cc.r + Math.max(2, Cc.r));           // a hole in a slab: the zone is the hole's own size again, not the slab
    } else {
      outer = Cc.r;
      bore = before.length >= rays / 2 ? median(before) : 0;
    }
    /* along the axis: as far as there is wall round that middle */
    var Rlim = outer * 1.15 + 0.5, near2 = [];
    for (t = 0; t < ix.n; t++) {
      var o2 = t * 9, ulo = Math.min(soup[o2 + u], soup[o2 + 3 + u], soup[o2 + 6 + u]), uhi = Math.max(soup[o2 + u], soup[o2 + 3 + u], soup[o2 + 6 + u]);
      var vlo = Math.min(soup[o2 + v], soup[o2 + 3 + v], soup[o2 + 6 + v]), vhi = Math.max(soup[o2 + v], soup[o2 + 3 + v], soup[o2 + 6 + v]);
      if (ulo > Cc.x + Rlim || uhi < Cc.x - Rlim || vlo > Cc.y + Rlim || vhi < Cc.y - Rlim) continue;
      near2.push(t);
    }
    function wallAt(h) {
      var n = 0;
      for (var q = 0; q < near2.length; q++) {
        buf.length = 0;
        if (!cut(soup, near2[q], a, h, buf)) continue;
        for (var e = 0; e < 6; e += 3) { var dd = Math.hypot(buf[e + u] - Cc.x, buf[e + v] - Cc.y); if (dd >= Cc.r * 0.7 && dd <= Rlim) n++; }
      }
      return n >= 6;
    }
    var step = Math.min(0.5, Math.max(0.05, Cc.r / 8));
    function walk(dir) {
      var h = h0;
      for (;;) {
        var nx = h + dir * step;
        if (nx <= extentLo || nx >= extentHi) return dir > 0 ? extentHi : extentLo;
        if (!wallAt(nx)) return nx;
        h = nx;
      }
    }
    return { axis: a, cu: Cc.x, cv: Cc.y, r: Cc.r, sweep: sw, hole: hole, bore: bore, outer: outer, lo: walk(-1), hi: walk(1) };
  }

  /** The ring a click is on, as a cylinder Scale zone that holds its wall. -> { ok, zone, ring: { bore, outer, sweep, hole } } */
  function fitRing(soup, tri, point, opts) {
    opts = opts || {};
    var ix = opts.ix || index(soup), ext = extent(ix), best = null;
    if (!point) point = centroid(soup, tri);
    (opts.axis != null ? [opts.axis] : [2, 0, 1]).forEach(function (a) {
      var f = ringAxis(ix, a, tri, point, ext.lo[a], ext.hi[a]);
      if (f && (!best || f.sweep > best.sweep + 1)) best = f;
    });
    if (!best) return { ok: false, reason: 'no ring through that point' };
    var a = best.axis, c = [0, 0, 0], m = Math.max(0.15, best.outer * 0.03);
    c[a] = (best.lo + best.hi) / 2; c[(a + 1) % 3] = best.cu; c[(a + 2) % 3] = best.cv;
    var z = { kind: opts.kind === 'keep' ? 'keep' : 'scale', shape: 'cyl', c: c, axis: a, r: best.outer + m, hl: (best.hi - best.lo) / 2 + 0.01 };
    return { ok: true, zone: z, axis: a, round: true, length: best.hi - best.lo, radius: best.outer,
      ring: { bore: best.bore, outer: best.outer, sweep: best.sweep, hole: best.hole } };
  }
  function extent(ix) {
    var lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (var i = 0; i < ix.nv; i++) for (var k = 0; k < 3; k++) { var x = ix.pos[i * 3 + k]; if (x < lo[k]) lo[k] = x; if (x > hi[k]) hi[k] = x; }
    return { lo: lo, hi: hi };
  }
  function centroid(soup, tri) { var o = tri * 9; return [0, 1, 2].map(function (k) { return (soup[o + k] + soup[o + 3 + k] + soup[o + 6 + k]) / 3; }); }

  /**
   * A zone sized to the part under a click. tri: the clicked triangle; point: the click on it (raw).
   * opts: { ix, kind: 'keep' | 'scale', axis (force one) }.
   * -> { ok, zone, axis, round, reason }
   */
  function fit(soup, tri, point, opts) {
    opts = opts || {};
    var ix = opts.ix || index(soup);
    var lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (var i = 0; i < ix.nv; i++) for (var k = 0; k < 3; k++) { var x = ix.pos[i * 3 + k]; if (x < lo[k]) lo[k] = x; if (x > hi[k]) hi[k] = x; }
    if (!point) {
      var o = tri * 9;
      point = [0, 1, 2].map(function (k) { return (soup[o + k] + soup[o + 3 + k] + soup[o + 6 + k]) / 3; });
    }
    var axes = opts.axis != null ? [opts.axis] : [2, 0, 1], best = null;
    axes.forEach(function (a) {
      var f = fitAxis(ix, a, point, lo[a], hi[a]);
      if (!f) return;
      f.score = f.len / (2 * f.R);
      /* a round section is what a turned part (a thread, a shaft, a pillar) shows along its own axis, so a
         round fit beats any other; among the same kind the more slender wins, Z on a near tie */
      if (!best || (f.round && !best.round) || (f.round === best.round && (f.score > best.score * 1.15 || (f.score > best.score && a === 2)))) best = f;
    });
    /* A click on the inside of an arc - a hoop's hole, a C hook - or on an arc that is no whole round part:
       the zone is the ring, wall and all, and the hole can be resized with its wall kept (Ring). */
    if (tri != null && tri >= 0 && opts.ring !== false) {
      var rg = null;
      try { rg = fitRing(soup, tri, point, { ix: ix, kind: opts.kind, axis: opts.axis }); } catch (e) { rg = null; }
      if (rg && rg.ok && (rg.ring.hole || !best || !best.round)) return rg;
    }
    if (!best) return { ok: false, reason: 'no part could be traced through that point - put a box there and size it by hand' };
    var a = best.axis, u = (a + 1) % 3, v = (a + 2) % 3, kind = opts.kind === 'keep' ? 'keep' : 'scale', z;
    var c = [0, 0, 0];
    c[a] = (best.lo + best.hi) / 2;
    if (best.round) {
      c[u] = best.cu; c[v] = best.cv;
      z = { kind: kind, shape: 'cyl', c: c, axis: a, r: best.R + Math.max(0.15, best.R * 0.03), hl: (best.hi - best.lo) / 2 };
    } else {
      var m = Math.max(0.15, best.R * 0.03), h = [0, 0, 0];
      c[u] = (best.box.lo[0] + best.box.hi[0]) / 2; c[v] = (best.box.lo[1] + best.box.hi[1]) / 2;
      h[u] = (best.box.hi[0] - best.box.lo[0]) / 2 + m; h[v] = (best.box.hi[1] - best.box.lo[1]) / 2 + m; h[a] = (best.hi - best.lo) / 2;
      z = { kind: kind, shape: 'box', c: c, h: h };
    }
    return { ok: true, zone: z, axis: a, round: best.round, length: best.hi - best.lo, radius: best.R };
  }

  var api = {
    index: index, sdf: sdf, bounds: bounds, copy: copy, valid: valid, describe: describe,
    weights: weights, plan: plan, apply: apply, carry: carry, fit: fit,
    fitRing: fitRing, ringOf: ringOf, applyRing: applyRing, carryRing: carryRing,
    MIN_FACTOR: MIN_FACTOR, MAX_FACTOR: MAX_FACTOR, AXES: AXES
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NSO_ScaleZones = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null));
