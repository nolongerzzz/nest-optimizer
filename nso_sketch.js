/* ============================================================
   nso_sketch.js - a drawing: freehand lines and fills, in millimetres,
   made into solids that stand out of a face. docs/DRAW.md.
   Headless: no DOM, no THREE, no app state. The page loads it as
   window.NSO_Sketch and node requires it (tools/nso_sketch_test.js).
   The editor that draws one is app-draw-editor.js (DRAW > Draw editor);
   the stage that puts one on a piece is app-draw-connect.js.

   A SKETCH is { height, objects: [OBJECT] }, an OBJECT is
     { id, name, kind: 'line' | 'fill', pts: [[x, y], ...], closed, width, height }
   x right, y up, mm. `height` on an object overrides the sketch's.

     line   the stroke given a width: an open line has round ends, a closed
            one (a rectangle drawn as a line, a stroke that comes back to its
            start and is closed) is a ring of that width.
     fill   the area the stroke goes round, closed from its last point to its
            first.

   OUTLINES. A line's outline is its two sides, each the stroke moved out by
   half the width, joined round its outside corners by an arc and, inside a
   corner, cut where the two moved segments cross (the little loop the inside
   of a turn throws is taken out). Round ends close it. A line that crosses
   itself cannot be one outline: it is cut into runs that each do not, the
   runs overlapping a little, and the caller unions them (`parts`).

   SOLIDS. Each outline (a fill's, or a line's, holes included) is triangulated
   (NSO_CDT, constrained, holes by even-odd) and stood up from z0 to z1 -
   bottom, top and a wall round every loop. Every loop edge is cut to at most
   MAX_EDGE first: a long thin triangle is what a boolean cuts into slivers
   (docs/CONNECT.md, "Wall triangles are cut every 2 mm"). Closed and
   outward-wound by construction; checked by signed volume.
   ============================================================ */
(function (root) {
  'use strict';

  var MAX_EDGE = 2;          // mm, longest outline edge handed to the triangulation
  var ARC_DEG = 15;          // a round join or end, a corner every this many degrees
  var THIN_MM = 0.35;        // a pointer's jitter: raw points closer than this are one
  var CORNER_DEG = 60;       // a turn sharper than this is kept as a corner when smoothing
  var MIN_WIDTH = 0.2, MIN_HEIGHT = 0.05;
  var FLUSH_TOL = 0.015, FLUSH_GAP = 0.02;   // mm: a top this near the top of what it is welded to, and how far over it it is stood

  function CDT() { return root.NSO_CDT || (typeof require === 'function' ? tryReq('./nso_cdt.js') : null); }
  function tryReq(p) { try { return require(p); } catch (e) { return null; } }
  function num(x, d) { x = +x; return isFinite(x) ? x : d; }
  function f2(x) { return (Math.round(x * 100) / 100).toFixed(2); }
  function d2(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }

  /* ---------------------------------------------------------------- the stroke */

  function dedupe(pts, eps, closed) {
    var out = [];
    pts.forEach(function (p) { if (!out.length || d2(out[out.length - 1], p) > eps) out.push([+p[0], +p[1]]); });
    if (closed) while (out.length > 2 && d2(out[0], out[out.length - 1]) <= eps) out.pop();
    return out;
  }

  function turnDeg(a, b, c) {
    var ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1];
    var lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
    if (lu < 1e-12 || lv < 1e-12) return 0;
    return Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (lu * lv)))) * 180 / Math.PI;
  }

  /* Chaikin's corner cutting, a turn over CORNER_DEG kept as a corner. */
  function chaikin(pts, closed) {
    var n = pts.length;
    if (n < 3) return pts.slice();
    var out = [];
    for (var i = 0; i < n; i++) {
      var prev = pts[(i - 1 + n) % n], p = pts[i], next = pts[(i + 1) % n];
      var end = !closed && (i === 0 || i === n - 1);
      if (end || turnDeg(prev, p, next) > CORNER_DEG) { out.push(p.slice()); }
      else {
        out.push([0.75 * p[0] + 0.25 * prev[0], 0.75 * p[1] + 0.25 * prev[1]]);
        out.push([0.75 * p[0] + 0.25 * next[0], 0.75 * p[1] + 0.25 * next[1]]);
      }
    }
    return dedupe(out, 1e-6, closed);
  }

  /* Ramer-Douglas-Peucker: the fewest points within tol of the stroke. */
  function rdp(pts, tol) {
    if (pts.length < 3) return pts.slice();
    var keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    var stack = [[0, pts.length - 1]];
    while (stack.length) {
      var s = stack.pop(), a = pts[s[0]], b = pts[s[1]], best = -1, at = -1;
      var dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
      for (var i = s[0] + 1; i < s[1]; i++) {
        var p = pts[i], d = L < 1e-12 ? d2(p, a) : Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / L;
        if (d > best) { best = d; at = i; }
      }
      if (best > tol) { keep[at] = 1; stack.push([s[0], at], [at, s[1]]); }
    }
    return pts.filter(function (_, i) { return keep[i]; });
  }

  /* A raw pointer stroke (mm) -> the stroke kept: jitter thinned, smoothed
     twice, as few points as stay within 0.03 mm of that. */
  function smooth(raw, opts) {
    opts = opts || {};
    var closed = !!opts.closed;
    var p = dedupe(raw, num(opts.thin, THIN_MM), closed);
    if (p.length < 2) return p;
    if (opts.smooth !== false) { p = chaikin(p, closed); p = chaikin(p, closed); }
    return rdp(p, num(opts.tol, 0.03));
  }

  /* ---------------------------------------------------------------- 2D helpers */

  function signedArea(L) {
    var a = 0;
    for (var i = 0; i < L.length; i++) { var p = L[i], q = L[(i + 1) % L.length]; a += p[0] * q[1] - q[0] * p[1]; }
    return a / 2;
  }
  function pathLength(pts, closed) {
    var s = 0;
    for (var i = 1; i < pts.length; i++) s += d2(pts[i - 1], pts[i]);
    if (closed && pts.length > 2) s += d2(pts[pts.length - 1], pts[0]);
    return s;
  }
  function bounds(objs) {
    var b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    (objs || []).forEach(function (o) {
      if (o && o.kind === 'guide') return;                          // a guide is drawn, never built
      var r = (o && o.width ? o.width / 2 : 0) * (o && o.kind === 'line' ? 1 : 0);
      (o.pts || []).forEach(function (p) {
        b.x0 = Math.min(b.x0, p[0] - r); b.y0 = Math.min(b.y0, p[1] - r);
        b.x1 = Math.max(b.x1, p[0] + r); b.y1 = Math.max(b.y1, p[1] + r);
      });
    });
    if (!(b.x1 >= b.x0)) return null;
    b.w = b.x1 - b.x0; b.h = b.y1 - b.y0; b.cx = (b.x0 + b.x1) / 2; b.cy = (b.y0 + b.y1) / 2;
    return b;
  }

  /* Where segments ab and cd cross, strictly inside both (an end touching is not a crossing). */
  function segX(a, b, c, d) {
    var rx = b[0] - a[0], ry = b[1] - a[1], sx = d[0] - c[0], sy = d[1] - c[1];
    var den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-14) return null;
    var qx = c[0] - a[0], qy = c[1] - a[1];
    var t = (qx * sy - qy * sx) / den, u = (qx * ry - qy * rx) / den;
    var e = 1e-9;
    if (t <= e || t >= 1 - e || u <= e || u >= 1 - e) return null;
    return [a[0] + rx * t, a[1] + ry * t];
  }

  /* The first two edges of a loop (or an open chain) that cross: [i, j] or null.
     A sweep over x, so a long stroke is not n squared. */
  function selfCross(L, closed) {
    var n = L.length, m = closed ? n : n - 1, segs = [];
    for (var i = 0; i < m; i++) {
      var a = L[i], b = L[(i + 1) % n];
      segs.push({ i: i, a: a, b: b, x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) });
    }
    segs.sort(function (p, q) { return p.x0 - q.x0; });
    for (var s = 0; s < segs.length; s++) {
      var A = segs[s];
      for (var t = s + 1; t < segs.length && segs[t].x0 <= A.x1; t++) {
        var B = segs[t];
        if (B.y0 > A.y1 || B.y1 < A.y0) continue;
        var di = Math.abs(A.i - B.i);
        if (di <= 1 || (closed && di === m - 1)) continue;          // neighbours share a corner
        if (segX(A.a, A.b, B.a, B.b)) return [Math.min(A.i, B.i), Math.max(A.i, B.i)];
      }
    }
    return null;
  }

  function densify(L, maxEdge) {
    var out = [];
    for (var i = 0; i < L.length; i++) {
      var p = L[i], q = L[(i + 1) % L.length], k = Math.ceil(d2(p, q) / maxEdge);
      out.push(p);
      for (var j = 1; j < k; j++) out.push([p[0] + (q[0] - p[0]) * j / k, p[1] + (q[1] - p[1]) * j / k]);
    }
    return out;
  }

  /* ---------------------------------------------------------------- a line's outline */

  function arc(c, r, a0, a1, out) {         // from angle a0 to a1 (either way), the ends left out
    var span = a1 - a0, k = Math.max(1, Math.ceil(Math.abs(span) * 180 / Math.PI / ARC_DEG));
    for (var j = 1; j < k; j++) { var a = a0 + span * j / k; out.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]); }
  }

  /* One side of a stroke moved out by r: s = +1 the left, -1 the right. */
  function side(P, r, s, closed, miter) {
    var n = P.length, m = closed ? n : n - 1, dirs = [], out = [];
    for (var k = 0; k < m; k++) {
      var a = P[k], b = P[(k + 1) % n], L = d2(a, b);
      dirs.push([(b[0] - a[0]) / L, (b[1] - a[1]) / L]);
    }
    function nrm(k) { var d = dirs[k]; return [-d[1] * s * r, d[0] * s * r]; }
    function joint(prev, k, p) {
      var dp = dirs[prev], dk = dirs[k], cr = dp[0] * dk[1] - dp[1] * dk[0];
      if (cr * s >= -1e-9) return;                                  // the inside of the turn: unloop cuts it
      var np = nrm(prev), nk = nrm(k), a0 = Math.atan2(np[1], np[0]), a1 = Math.atan2(nk[1], nk[0]);
      if (s > 0) { while (a1 > a0) a1 -= 2 * Math.PI; } else { while (a1 < a0) a1 += 2 * Math.PI; }
      out.push([p[0] + np[0], p[1] + np[1]]);
      if (miter) {                                                    // a sharp corner, where the two sides' lines cross
        var bx = np[0] + nk[0], by = np[1] + nk[1], dot = np[0] * bx + np[1] * by;
        if (dot > 1e-12) {
          var f = r * r / dot, mx = bx * f, my = by * f;
          if (Math.hypot(mx, my) <= 4 * r) { out.push([p[0] + mx, p[1] + my]); return; }
        }
      }
      arc(p, r, a0, a1, out);
    }
    for (var k2 = 0; k2 < m; k2++) {
      var p = P[k2], q = P[(k2 + 1) % n], nk = nrm(k2);
      if (k2 > 0) joint(k2 - 1, k2, p);
      out.push([p[0] + nk[0], p[1] + nk[1]], [q[0] + nk[0], q[1] + nk[1]]);
    }
    if (closed) joint(m - 1, 0, P[0]);
    var c = unloop(dedupe(out, 1e-7, closed), 6 * r + 2);
    if (!closed) return c;
    /* the turn at the first corner: the chain's end crosses its start */
    var N = c.length, K = Math.min(N - 2, 40);
    for (var i = 0; i < K; i++) for (var j = N - 1; j >= Math.max(i + 2, N - 1 - K); j--) {
      if (i === 0 && j === N - 1) continue;                        // they share the first corner
      var X = segX(c[i], c[i + 1], c[j], c[(j + 1) % N]);
      if (X) return [X].concat(c.slice(i + 1, j + 1));
    }
    return c;
  }

  /* The inside of a turn throws a little loop (the two moved segments cross):
     cut it out at the crossing. Only loops shorter than `reach` - a stroke that
     really crosses itself is not touched here. */
  function unloop(c, reach) {
    var out = c.slice(), i = 0;
    while (i < out.length - 2) {
      var run = 0, last = i + 2, j;
      for (j = i + 2; j < out.length - 1; j++) { run += d2(out[j - 1], out[j]); if (run > reach) break; last = j; }
      var hit = -1, X = null;
      for (j = last; j >= i + 2; j--) {
        if (j + 1 >= out.length) continue;
        X = segX(out[i], out[i + 1], out[j], out[j + 1]);
        if (X) { hit = j; break; }
      }
      if (hit >= 0) out.splice(i + 1, hit - i, X);
      i++;
    }
    return out;
  }

  /* An open stroke of half-width r -> one outline, counter-clockwise, or null when it crosses itself. */
  function openOutline(P, r, cap) {
    var left = side(P, r, 1, false), right = side(P, r, -1, false), loop = left.slice();
    var n = P.length, e = P[n - 1], d = [e[0] - P[n - 2][0], e[1] - P[n - 2][1]], d0 = [P[1][0] - P[0][0], P[1][1] - P[0][1]];
    var aL = Math.atan2(d[0], -d[1]);                                // the left normal at the end
    if (cap !== 'flat') arc(e, r, aL, aL - Math.PI, loop);
    for (var i = right.length - 1; i >= 0; i--) loop.push(right[i]);
    var aR = Math.atan2(-d0[0], d0[1]);                              // the right normal at the start
    if (cap !== 'flat') arc(P[0], r, aR, aR - Math.PI, loop);
    loop = dedupe(loop, 1e-7, true);
    if (signedArea(loop) < 0) loop.reverse();
    return selfCross(loop, true) ? null : loop;
  }

  /* An open stroke that crosses itself: halves, overlapping by a few points so their union is one. */
  function openParts(P, r, cap, depth) {
    var L = openOutline(P, r, cap);
    if (L) return [[L]];
    if (depth > 7) return null;
    if (P.length < 8) {                                              // too few corners to halve: put more on it
      var D = [P[0]], step = Math.max(0.25, r);
      for (var k = 1; k < P.length; k++) {
        var a = P[k - 1], b = P[k], m = Math.max(1, Math.ceil(d2(a, b) / step));
        for (var j = 1; j <= m; j++) D.push([a[0] + (b[0] - a[0]) * j / m, a[1] + (b[1] - a[1]) * j / m]);
      }
      if (D.length < 8) return null;
      P = D;
    }
    var mid = Math.floor(P.length / 2), over = Math.max(2, Math.ceil(r * 2 / Math.max(1e-3, pathLength(P) / P.length)));
    var a = openParts(P.slice(0, Math.min(P.length, mid + over + 1)), r, 'round', depth + 1);
    var b = openParts(P.slice(Math.max(0, mid - over)), r, 'round', depth + 1);
    return a && b ? a.concat(b) : null;
  }

  /* A closed stroke of half-width r: a ring (outer, then the hole), or - narrower than its width - a fill of the outer. */
  function ringOutline(P, r) {
    var Q = signedArea(P) < 0 ? P.slice().reverse() : P;
    var outer = side(Q, r, -1, true), inner = side(Q, r, 1, true);
    if (signedArea(outer) < 0 || selfCross(outer, true)) return null;
    var holeOk = inner.length >= 3 && signedArea(inner) > 0 && !selfCross(inner, true);
    if (!holeOk) return [outer];
    return [outer, inner.slice().reverse()];
  }

  /* A line with a SIDE (align 'left' / 'right' of the way it was drawn): the path drawn is the bead's own edge,
     exactly - corners sharp - and the bead lies wholly to that side: its other edge is the path moved the whole
     width over (mitred corners, the inside of a turn cut where it crosses), its ends square. Closed, the path is
     the ring's inner or outer edge.
     bite: a path run along a wall's face is the face - a bead that only touches the wall shares a face with it and
     the weld refuses it - so the bead also reaches `bite` mm back over the path, into the wall, where no one sees it.
     -> [loops] (outer counter-clockwise, then the hole) or null */
  function edgeOutline(P, w, s, closed, bite) {
    var far = side(P, w, s, closed, true);
    if (bite > 0) { P = side(P, bite, -s, closed, true); if (P.length < 2) return null; }
    if (closed) {
      if (far.length < 3 || selfCross(far, true)) return null;
      var A = P.slice(), B = far.slice();
      if (signedArea(A) < 0) A.reverse();
      if (signedArea(B) < 0) B.reverse();
      var outer = Math.abs(signedArea(A)) >= Math.abs(signedArea(B)) ? A : B, hole = outer === A ? B : A;
      if (selfCross(outer, true)) return null;
      return [outer, hole.slice().reverse()];
    }
    var loop = dedupe(P.concat(far.slice().reverse()), 1e-7, true);
    if (signedArea(loop) < 0) loop.reverse();
    return selfCross(loop, true) ? null : [loop];
  }

  /* ---------------------------------------------------------------- an object's outlines */

  function check(o) {
    if (!o || !Array.isArray(o.pts)) return { ok: false, reason: 'not a drawn object' };
    var kind = o.kind === 'fill' ? 'fill' : 'line', closed = kind === 'fill' || !!o.closed;
    var pts = dedupe(o.pts, 1e-4, closed);
    var width = num(o.width, 1.2);
    if (kind === 'line' && !(width >= MIN_WIDTH)) return { ok: false, reason: 'a line must be at least ' + MIN_WIDTH + ' mm wide' };
    if (pts.length < (closed ? 3 : 2)) return { ok: false, reason: kind === 'fill' ? 'a fill needs at least three points' : 'a line needs at least two points' };
    return { ok: true, kind: kind, closed: closed, pts: pts, width: width };
  }

  /* -> { ok, regions: [[outer, hole, ...], ...] } - more than one region is a
     line cut into runs that overlap (the caller unions them). */
  function outlines(o) {
    var c = check(o);
    if (!c.ok) return c;
    var name = o.name || (c.kind === 'fill' ? 'a fill' : 'a line');
    if (c.kind === 'fill') {
      var L = c.pts.slice();
      if (selfCross(L, true)) return { ok: false, reason: name + ' crosses itself - a fill must go round once (draw it as two fills, or make it a line)' };
      if (Math.abs(signedArea(L)) < 0.01) return { ok: false, reason: name + ' encloses no area' };
      if (signedArea(L) < 0) L.reverse();
      return { ok: true, regions: [[L]] };
    }
    var r = c.width / 2;
    if (o.align === 'left' || o.align === 'right') {
      var eo = edgeOutline(c.pts, c.width, o.align === 'left' ? 1 : -1, c.closed, Math.max(0, num(o.bite, 0)));
      if (!eo) return { ok: false, reason: name + ' turns tighter than its width on its ' + o.align + ' side - draw it wider apart, make it thinner, or put the bead on the other side' };
      return { ok: true, regions: [eo] };
    }
    if (c.closed) {
      var ring = ringOutline(c.pts, r);
      if (!ring) return { ok: false, reason: name + ' crosses itself as a ring - open it, or make it a fill' };
      return { ok: true, regions: [ring] };
    }
    if (pathLength(c.pts) < 1e-3) return { ok: false, reason: name + ' has no length' };
    var parts = openParts(c.pts, r, o.cap === 'flat' ? 'flat' : 'round', 0);
    if (!parts) return { ok: false, reason: name + ' folds onto itself tighter than its width - draw it wider apart or make it thinner' };
    return { ok: true, regions: parts };
  }

  /* ---------------------------------------------------------------- solids */

  /* loops (outer CCW, holes CW) stood up from z0 to z1 -> a closed soup. */
  function extrude(loops, z0, z1) {
    var lib = CDT();
    if (!lib) return { ok: false, reason: 'nso_cdt.js did not load' };
    if (!(z1 > z0)) return { ok: false, reason: 'no height' };
    var pts = [], segs = [], rings = [];
    loops.forEach(function (L) {
      var D = densify(L, MAX_EDGE), base = pts.length;
      D.forEach(function (p, i) { pts.push(p); segs.push([base + i, base + (i + 1) % D.length]); });
      rings.push(D);
    });
    var tr = lib.triangulate(pts, segs);
    if (!tr || !tr.tris) return { ok: false, reason: 'the outline could not be filled' + (tr && tr.reason ? ': ' + tr.reason : '') };
    if (tr.split) return { ok: false, reason: 'the outline touches itself' };
    var out = [], tris = tr.tris;
    function T(a, za, b, zb, c, zc) { out.push(a[0], a[1], za, b[0], b[1], zb, c[0], c[1], zc); }
    for (var q = 0; q < tris.length; q += 3) {
      var A = pts[tris[q]], B = pts[tris[q + 1]], C = pts[tris[q + 2]];
      if ((B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]) < 0) { var t = B; B = C; C = t; }
      T(A, z0, C, z0, B, z0);
      T(A, z1, B, z1, C, z1);
    }
    rings.forEach(function (D) {
      for (var w = 0; w < D.length; w++) {
        var P0 = D[w], P1 = D[(w + 1) % D.length];
        T(P0, z0, P1, z0, P1, z1);
        T(P0, z0, P1, z1, P0, z1);
      }
    });
    var soup = new Float32Array(out), vol = signedVolume(soup);
    if (!(vol > 0)) return { ok: false, reason: 'the outline came out inside out' };
    return { ok: true, soup: soup, volume: vol };
  }

  function signedVolume(s) {
    var v = 0;
    for (var i = 0; i < s.length; i += 9) {
      v += s[i] * (s[i + 4] * s[i + 8] - s[i + 5] * s[i + 7])
         - s[i + 1] * (s[i + 3] * s[i + 8] - s[i + 5] * s[i + 6])
         + s[i + 2] * (s[i + 3] * s[i + 7] - s[i + 4] * s[i + 6]);
    }
    return v / 6;
  }

  /* The whole sketch as solids, centred on its box (x, y), z out of the face.
     opts: embed (how far below z = 0 every solid starts; 0 for a piece of its
     own), lift (the whole drawing raised off the face; negative sinks it),
     scale, mirror ('x' | 'y'), height (overrides every object's).
     -> { ok, parts: [{ soup, volume, obj, region }], area, box } */
  function solids(sketch, opts) {
    opts = opts || {};
    var objs = (sketch && sketch.objects || []).filter(function (o) { return o && o.hidden !== true && o.kind !== 'guide'; });
    if (!objs.length) return { ok: false, reason: 'the drawing is empty - draw something in the Draw editor first' };
    var sc = num(opts.scale, 1), mx = opts.mirror === 'x' ? -1 : 1, my = opts.mirror === 'y' ? -1 : 1;
    /* stretch: the drawing pulled along its own x and y (a line's width is not stretched) */
    var st = opts.stretch || [1, 1], sx = num(st[0], 1), sy = num(st[1], 1);
    if (!(sc > 0)) return { ok: false, reason: 'the scale must be more than 0' };
    if (!(sx > 0) || !(sy > 0)) return { ok: false, reason: 'a stretch must be more than 0' };
    var b = bounds(objs), embed = Math.max(0, num(opts.embed, 0)), lift = num(opts.lift, 0), parts = [], area = 0, lowered = 0;
    for (var k = 0; k < objs.length; k++) {
      var src = objs[k];
      var o = { name: src.name, kind: src.kind, closed: src.closed, cap: src.cap, align: src.align, bite: (src.bite || 0) * sc, width: num(src.width, 1.2) * sc,
                pts: (src.pts || []).map(function (p) { return [(p[0] - b.cx) * sc * sx * mx, (p[1] - b.cy) * sc * sy * my]; }) };
      if (mx * my < 0) o.pts.reverse();
      var h = num(opts.height, NaN);
      if (!(h > 0)) h = num(src.height, NaN);
      if (!(h > 0)) h = num(sketch.height, 1);
      if (!(h >= MIN_HEIGHT)) return { ok: false, reason: (src.name || 'an object') + ': the height must be at least ' + MIN_HEIGHT + ' mm', at: k };
      /* a top flush with the top of what it is welded to is a seam the boolean cannot close cleanly (it leaves
         non-manifold edges; just under it is worse - the cut runs through the piece's own slivers): stood FLUSH_GAP
         over it instead - far below any layer height */
      if (opts.avoidTop != null && Math.abs(lift + h - opts.avoidTop) < FLUSH_TOL) { h = opts.avoidTop + FLUSH_GAP - lift; lowered++; }
      var ol = outlines(o);
      if (!ol.ok) return { ok: false, reason: ol.reason, at: k };
      for (var g = 0; g < ol.regions.length; g++) {
        var e = extrude(ol.regions[g], lift - embed, lift + h);
        if (!e.ok) return { ok: false, reason: (src.name || 'an object') + ': ' + e.reason, at: k };
        parts.push({ soup: e.soup, volume: e.volume, obj: k, region: g, loops: ol.regions[g] });
        if (g === 0) area += ol.regions[g].reduce(function (s, L) { return s + signedArea(L); }, 0);
      }
    }
    return { ok: true, parts: parts, area: area, box: { w: b.w * sc * sx, h: b.h * sc * sy }, centre: [b.cx, b.cy], count: objs.length, lowered: lowered };
  }

  /* parts that share space (their boxes overlap): groups the caller unions before anything else */
  function overlapGroups(parts) {
    var box = parts.map(function (p) {
      var s = p.soup, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (var i = 0; i < s.length; i += 3) for (var k = 0; k < 3; k++) { if (s[i + k] < lo[k]) lo[k] = s[i + k]; if (s[i + k] > hi[k]) hi[k] = s[i + k]; }
      return { lo: lo, hi: hi };
    });
    var par = parts.map(function (_, i) { return i; });
    function find(a) { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; }
    for (var i = 0; i < parts.length; i++) for (var j = i + 1; j < parts.length; j++) {
      var A = box[i], B = box[j], hit = true;
      for (var k = 0; k < 3; k++) if (A.lo[k] > B.hi[k] + 1e-6 || B.lo[k] > A.hi[k] + 1e-6) hit = false;
      if (hit) par[find(i)] = find(j);
    }
    var g = {};
    parts.forEach(function (p, i) { var r = find(i); (g[r] = g[r] || []).push(p); });
    return Object.keys(g).map(function (k) { return g[k]; });
  }

  function concat(soups) {
    var n = soups.reduce(function (s, x) { return s + x.length; }, 0), out = new Float32Array(n), at = 0;
    soups.forEach(function (x) { out.set(x, at); at += x.length; });
    return out;
  }

  /* ---------------------------------------------------------------- the sketch */

  function normalize(sk) {
    var s = { height: Math.max(MIN_HEIGHT, num(sk && sk.height, 1)), objects: [], nextId: 1, trace: null };
    /* a piece traced under the sheet: the drawing is then in PLATE millimetres (x, y as the plate has them, from
       above), and `box` is the piece's plan box when it was traced - so Connect can put the drawing where it was
       drawn, and follow the piece if it has moved since */
    var t = sk && sk.trace;
    if (t && Array.isArray(t.loops) && t.box) {
      s.trace = { pieceId: t.pieceId, name: String(t.name || ''), at: num(t.at, 0), z0: num(t.z0, 0), z1: num(t.z1, 0),
                  box: { x0: num(t.box.x0, 0), y0: num(t.box.y0, 0), x1: num(t.box.x1, 0), y1: num(t.box.y1, 0) },
                  loops: t.loops.filter(function (L) { return Array.isArray(L) && L.length >= 3; })
                    .map(function (L) { return L.map(function (p) { return [num(p[0], 0), num(p[1], 0)]; }); }),
                  rims: (t.rims || []).filter(function (L) { return Array.isArray(L) && L.length >= 3; })
                    .map(function (L) { return L.map(function (p) { return [num(p[0], 0), num(p[1], 0)]; }); }) };
    }
    ((sk && sk.objects) || []).forEach(function (o) {
      if (!o || !Array.isArray(o.pts) || o.pts.length < 2) return;
      s.objects.push({
        id: o.id != null ? o.id : null, name: String(o.name || ''), kind: o.kind === 'fill' || o.kind === 'guide' ? o.kind : 'line',
        closed: !!o.closed, width: Math.max(MIN_WIDTH, num(o.width, 1.2)),
        align: o.align === 'left' || o.align === 'right' ? o.align : 'centre',
        bite: Math.max(0, Math.min(5, num(o.bite, 0))),
        height: o.height == null || o.height === '' ? null : Math.max(MIN_HEIGHT, num(o.height, 1)),
        pts: o.pts.map(function (p) { return [num(p[0], 0), num(p[1], 0)]; })
      });
    });
    var top = 0;
    s.objects.forEach(function (o) { if (typeof o.id === 'number' && o.id > top) top = o.id; });
    s.objects.forEach(function (o) { if (typeof o.id !== 'number') o.id = ++top; });
    s.nextId = top + 1;
    return s;
  }

  /* A 2D affine [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f. */
  function transform(pts, m) {
    return pts.map(function (p) { return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]]; });
  }

  function rectPts(x0, y0, x1, y1) { return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]; }
  function ellipsePts(cx, cy, rx, ry) {
    var k = Math.max(24, Math.min(96, Math.ceil(Math.PI * (Math.abs(rx) + Math.abs(ry)) / 1.2))), out = [];
    for (var i = 0; i < k; i++) { var a = 2 * Math.PI * i / k; out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]); }
    return out;
  }

  function describe(sk) {
    var all = (sk && sk.objects) || [], o = all.filter(function (x) { return x.kind !== 'guide'; }), guides = all.length - o.length;
    var lines = o.filter(function (x) { return x.kind !== 'fill'; }).length, fills = o.length - lines, b = bounds(o);
    var words = [];
    if (lines) words.push(lines + ' line' + (lines > 1 ? 's' : ''));
    if (fills) words.push(fills + ' fill' + (fills > 1 ? 's' : ''));
    return (words.join(' + ') || 'nothing drawn') + (b ? ', ' + f2(b.w) + ' × ' + f2(b.h) + ' mm' : '') + (guides ? ' (' + guides + ' guide' + (guides > 1 ? 's' : '') + ')' : '');
  }

  /* ---------------------------------------------------------------- line assist
     A rough hand stroke made clean (docs/DRAW.md, "Line assist"):
       'straight'  every run between two corners becomes a straight line;
       'auto'      a run that is straight enough is a line, one that follows a circle is a true arc, the rest
                   is left smooth.
     Corners are where the stroke turns more than CORNER_TURN over a short window either side (a hand's
     corner is rounded, so the window is a millimetre or more). A straight run's direction snaps to the
     nearest 15 degrees, or to a direction given (a traced wall's), within ANGLE_SNAP; two straight runs meet
     where their lines cross, so the corner is sharp and both stay exactly on their angle.
     -> { pts, closed, runs: [{ kind: 'line'|'arc'|'free', angle?, r?, c? }], corners } */
  var CORNER_TURN = 35, ANGLE_SNAP = 7;

  function resample(P, step, closed) {
    var Q = closed ? P.concat([P[0]]) : P, out = [Q[0].slice()], carry = 0;
    for (var i = 1; i < Q.length; i++) {
      var a = Q[i - 1], b = Q[i], L = d2(a, b), t = step - carry;
      while (t <= L) { out.push([a[0] + (b[0] - a[0]) * t / L, a[1] + (b[1] - a[1]) * t / L]); t += step; }
      carry = L - (t - step);
    }
    if (closed) { if (d2(out[out.length - 1], out[0]) < step * 0.5) out.pop(); }
    else if (d2(out[out.length - 1], Q[Q.length - 1]) > step * 0.25) out.push(Q[Q.length - 1].slice());
    else out[out.length - 1] = Q[Q.length - 1].slice();
    return out;
  }

  function fitLine(pts) {                 // total least squares: centroid, unit direction, the farthest point off it
    var n = pts.length, cx = 0, cy = 0;
    pts.forEach(function (p) { cx += p[0]; cy += p[1]; });
    cx /= n; cy /= n;
    var sxx = 0, syy = 0, sxy = 0;
    pts.forEach(function (p) { var x = p[0] - cx, y = p[1] - cy; sxx += x * x; syy += y * y; sxy += x * y; });
    var th = 0.5 * Math.atan2(2 * sxy, sxx - syy), d = [Math.cos(th), Math.sin(th)];
    var a = pts[0], b = pts[n - 1];                                   // point it from the run's start to its end
    if ((b[0] - a[0]) * d[0] + (b[1] - a[1]) * d[1] < 0) d = [-d[0], -d[1]];
    var dev = 0;
    pts.forEach(function (p) { dev = Math.max(dev, Math.abs((p[0] - cx) * d[1] - (p[1] - cy) * d[0])); });
    return { c: [cx, cy], d: d, dev: dev };
  }

  function fitCircle(pts) {                // Kasa's algebraic fit, then the RMS distance off it
    var n = pts.length, mx = 0, my = 0;
    pts.forEach(function (p) { mx += p[0]; my += p[1]; });
    mx /= n; my /= n;
    var suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
    pts.forEach(function (p) {
      var u = p[0] - mx, v = p[1] - my;
      suu += u * u; svv += v * v; suv += u * v; suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u;
    });
    var det = suu * svv - suv * suv;
    if (Math.abs(det) < 1e-12) return null;
    var r1 = 0.5 * (suuu + suvv), r2 = 0.5 * (svvv + svuu);
    var uc = (r1 * svv - r2 * suv) / det, vc = (r2 * suu - r1 * suv) / det;
    var c = [uc + mx, vc + my], R = Math.sqrt(uc * uc + vc * vc + (suu + svv) / n), e = 0;
    pts.forEach(function (p) { var d = d2(p, c) - R; e += d * d; });
    return { c: c, r: R, rms: Math.sqrt(e / n) };
  }

  function snapAngle(d, dirs) {
    var a = Math.atan2(d[1], d[0]) * 180 / Math.PI, best = null, bd = ANGLE_SNAP;
    var cand = [];
    for (var k = 0; k < 24; k++) cand.push(k * 15);
    (dirs || []).forEach(function (x) { cand.push(x, x + 90); });
    cand.forEach(function (c) {
      var diff = ((a - c) % 180 + 540) % 180 - 90;                     // to the nearest line through c, either way
      diff = 90 - Math.abs(diff);
      if (diff < bd) { bd = diff; best = c; }
    });
    if (best == null) return d;
    var r = best * Math.PI / 180, e = [Math.cos(r), Math.sin(r)];
    return e[0] * d[0] + e[1] * d[1] < 0 ? [-e[0], -e[1]] : e;
  }

  function cross2(a, b) { return a[0] * b[1] - a[1] * b[0]; }
  function meet(p, d, q, e) {               // where line p + t d meets line q + s e, or null when nearly parallel
    var den = cross2(d, e);
    if (Math.abs(den) < Math.sin(10 * Math.PI / 180)) return null;
    var t = cross2([q[0] - p[0], q[1] - p[1]], e) / den;
    return [p[0] + d[0] * t, p[1] + d[1] * t];
  }
  function onLine(p, run) { var c = run.c, d = run.d, t = (p[0] - c[0]) * d[0] + (p[1] - c[1]) * d[1]; return [c[0] + d[0] * t, c[1] + d[1] * t]; }
  function onCircle(p, run) { var v = [p[0] - run.c[0], p[1] - run.c[1]], L = Math.hypot(v[0], v[1]) || 1; return [run.c[0] + v[0] / L * run.r, run.c[1] + v[1] / L * run.r]; }

  function maxOff(seg, C) { var m = 0; seg.forEach(function (p) { m = Math.max(m, Math.abs(d2(p, C.c) - C.r)); }); return m; }
  /* one run: a line, an arc, or free */
  function classify(seg, mode, dirs) {
    var len = pathLength(seg), L = fitLine(seg), run = { pts: seg, len: len };
    var C = mode !== 'straight' && seg.length >= 5 ? fitCircle(seg) : null;
    var arcBetter = !!(C && L.dev > 0.15 && C.rms < 0.25 * L.dev && C.r < 3 * len);      // a short bend: a circle, not a line
    if (mode === 'straight' || (!arcBetter && L.dev <= Math.max(0.3, 0.06 * len))) {
      run.kind = 'line'; run.c = L.c; run.d = snapAngle(L.d, dirs);
      run.angle = Math.atan2(run.d[1], run.d[0]) * 180 / Math.PI;
      return run;
    }
    if (C && C.rms <= Math.max(0.15, 0.02 * C.r) && C.r < 20 * len && maxOff(seg, C) <= Math.max(0.4, 0.05 * C.r)) { run.kind = 'arc'; run.c = C.c; run.r = C.r; return run; }
    run.kind = 'free';
    return run;
  }
  /* A run that is neither: a line running into an arc (a U, a J) turns without a corner. Its straight ends
     are peeled off first - the longest start, and end, that stay within a fifth of a millimetre (or 2% of
     their length) of a line - and what is left between them is fitted again; still free, it is halved, three
     deep. */
  function straightEnd(seg, fromEnd) {
    var m = seg.length, best = 0;
    for (var i = 4; i < m - 4; i++) {
      var part = fromEnd ? seg.slice(m - 1 - i) : seg.slice(0, i + 1), L = fitLine(part), len = pathLength(part);
      if (L.dev <= Math.max(0.15, 0.008 * len)) best = i; else if (best) break;
    }
    return best >= 4 && pathLength(fromEnd ? seg.slice(m - 1 - best) : seg.slice(0, best + 1)) >= Math.max(2, 0.12 * pathLength(seg)) ? best : 0;
  }
  function split(seg, depth) {
    var whole = classify(seg, 'auto');
    if (whole.kind !== 'free' || depth >= 3 || seg.length < 12) return [whole];
    var m = seg.length, a = straightEnd(seg, false), b = straightEnd(seg, true), out = [];
    if (a && b && a < m - 1 - b - 4) {
      return [classify(seg.slice(0, a + 1), 'straight')].concat(split(seg.slice(a, m - b), depth + 1), [classify(seg.slice(m - 1 - b), 'straight')]);
    }
    if (a) return [classify(seg.slice(0, a + 1), 'straight')].concat(split(seg.slice(a), depth + 1));
    if (b) return split(seg.slice(0, m - b), depth + 1).concat([classify(seg.slice(m - 1 - b), 'straight')]);
    var h = Math.floor(m / 2);
    out = split(seg.slice(0, h + 1), depth + 1).concat(split(seg.slice(h), depth + 1));
    return out.some(function (x) { return x.kind === 'free'; }) ? [whole] : out;
  }
  /* Straight mode on a run that bends without a corner (a U): cut where it strays farthest from its chord, until
     every piece is within 5% of its length of a line - then each is one line */
  function straighten(seg, dirs) {
    var len = pathLength(seg), L = fitLine(seg);
    if (seg.length < 6 || L.dev <= Math.max(0.6, 0.08 * len)) return [classify(seg, 'straight', dirs)];
    var keep = rdp(seg, Math.max(0.6, 0.08 * len)), idx = [], j = 0;
    keep.forEach(function (p) { while (j < seg.length && seg[j] !== p) j++; idx.push(j); });
    if (idx.length <= 2) { var h = Math.floor(seg.length / 2); idx = [0, h, seg.length - 1]; }
    var out = [];
    for (var k = 0; k + 1 < idx.length; k++) straighten(seg.slice(idx[k], idx[k + 1] + 1), dirs).forEach(function (x) { out.push(x); });
    return out;
  }

  function assist(pts, opts) {
    opts = opts || {};
    var mode = opts.mode === 'straight' ? 'straight' : 'auto', closed = !!opts.closed;
    var src = dedupe(pts, 1e-6, closed);
    if (src.length < 2) return { pts: src, closed: closed, runs: [], corners: 0 };
    var b = bounds([{ pts: src, kind: 'fill' }]), diag = Math.max(1e-3, Math.hypot(b.w, b.h));
    var step = Math.max(0.1, Math.min(0.5, diag / 150)), P = resample(src, step, closed), n = P.length;
    if (n < 3) return { pts: src, closed: closed, runs: [{ kind: 'line' }], corners: 0 };
    /* corners: the turn over a window either side, its local maxima over CORNER_TURN */
    var k = Math.max(2, Math.round(Math.max(1.2, diag * 0.05) / step)), turn = new Float64Array(n);
    /* the turn is read off a copy with a hand's wobble averaged out (over half the window), so a shaky curve has no
       corners; the runs themselves are cut from the stroke as drawn */
    var hw = Math.max(1, Math.round(k / 2)), Sm = [];
    for (var z = 0; z < n; z++) {
      var sx = 0, sy = 0, cnt = 0;
      for (var w = -hw; w <= hw; w++) {
        var q0 = z + w;
        if (closed) q0 = (q0 % n + n) % n; else if (q0 < 0 || q0 >= n) continue;
        sx += P[q0][0]; sy += P[q0][1]; cnt++;
      }
      Sm.push([sx / cnt, sy / cnt]);
    }
    function at(i) { return closed ? Sm[(i % n + n) % n] : Sm[Math.max(0, Math.min(n - 1, i))]; }
    for (var i = 0; i < n; i++) {
      if (!closed && (i < k || i > n - 1 - k)) continue;
      var a = at(i - k), c = at(i), e = at(i + k);
      var u = [c[0] - a[0], c[1] - a[1]], v = [e[0] - c[0], e[1] - c[1]], lu = Math.hypot(u[0], u[1]), lv = Math.hypot(v[0], v[1]);
      if (lu < 1e-9 || lv < 1e-9) continue;
      turn[i] = Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (lu * lv)))) * 180 / Math.PI;
    }
    var corners = [];
    for (i = 0; i < n; i++) {
      if (turn[i] < CORNER_TURN) continue;
      var peak = true;
      for (var j = 1; j <= k && peak; j++) { if (turn[(i + j) % n] > turn[i] || (turn[(i - j + n) % n] >= turn[i] && j > 0 && (i - j >= 0 || closed))) peak = false; }
      if (peak) corners.push(i);
    }
    /* the runs between them */
    var breaks = closed ? corners.slice() : [0].concat(corners, [n - 1]);
    if (closed && breaks.length === 0) {
      var cf = fitCircle(P);
      if (mode === 'auto' && cf && cf.rms <= Math.max(0.15, 0.03 * cf.r)) {
        var m = Math.max(24, Math.min(180, Math.ceil(2 * Math.PI * cf.r / 0.6))), circ = [];
        for (i = 0; i < m; i++) { var t = 2 * Math.PI * i / m; circ.push([cf.c[0] + cf.r * Math.cos(t), cf.c[1] + cf.r * Math.sin(t)]); }
        if (signedArea(circ) * signedArea(src) < 0) circ.reverse();
        return { pts: circ, closed: true, runs: [{ kind: 'arc', r: cf.r, c: cf.c }], corners: 0 };
      }
      return { pts: src, closed: true, runs: [{ kind: 'free' }], corners: 0 };
    }
    var nr = closed ? breaks.length : breaks.length - 1, runs = [];
    opts.dirs = opts.dirs || null;
    for (var r = 0; r < nr; r++) {
      var s0 = breaks[r], s1 = closed ? breaks[(r + 1) % breaks.length] : breaks[r + 1], seg = [];
      for (var q = s0; ; q = (q + 1) % n) { seg.push(P[q]); if (q === s1 || seg.length > n) break; }
      var pieces = mode === 'straight' ? straighten(seg, opts.dirs) : split(seg, 0);
      pieces.forEach(function (x) { if (x.kind === 'line') x.d = snapAngle(x.d, opts.dirs), x.angle = Math.atan2(x.d[1], x.d[0]) * 180 / Math.PI; runs.push(x); });
    }
    nr = runs.length;
    /* where each run starts: two lines meet where their lines cross; next to an arc, on the arc */
    function joint(ra, rb, p) {
      if (ra.kind === 'line' && rb.kind === 'line') { var x = meet(ra.c, ra.d, rb.c, rb.d); if (x) return x; return onLine(onLine(p, ra), rb); }
      if (ra.kind === 'arc') return onCircle(p, ra);
      if (rb.kind === 'arc') return onCircle(p, rb);
      if (ra.kind === 'line') return onLine(p, ra);
      if (rb.kind === 'line') return onLine(p, rb);
      return p.slice();
    }
    function endOf(run, p) { return run.kind === 'line' ? onLine(p, run) : run.kind === 'arc' ? onCircle(p, run) : p.slice(); }
    var Q = [];
    for (r = 0; r < nr; r++) {
      var prev = closed ? runs[(r - 1 + nr) % nr] : (r > 0 ? runs[r - 1] : null);
      Q.push(prev ? joint(prev, runs[r], runs[r].pts[0]) : endOf(runs[r], runs[r].pts[0]));
    }
    if (!closed) Q.push(endOf(runs[nr - 1], runs[nr - 1].pts[runs[nr - 1].pts.length - 1]));
    var out = [];
    for (r = 0; r < nr; r++) {
      var A = Q[r], B = closed ? Q[(r + 1) % nr] : Q[r + 1], R0 = runs[r];
      out.push(A);
      if (R0.kind === 'arc') {
        var a0 = Math.atan2(A[1] - R0.c[1], A[0] - R0.c[0]), a1 = Math.atan2(B[1] - R0.c[1], B[0] - R0.c[0]);
        var mid = R0.pts[Math.floor(R0.pts.length / 2)], am = Math.atan2(mid[1] - R0.c[1], mid[0] - R0.c[0]);
        var ccw = ((a1 - a0) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI), mcw = ((am - a0) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
        var sweep = mcw <= ccw ? ccw : ccw - 2 * Math.PI;              // the way round that passes the run's middle
        var m2 = Math.max(2, Math.ceil(Math.abs(sweep) * R0.r / 0.4));
        for (i = 1; i < m2; i++) { var aa = a0 + sweep * i / m2; out.push([R0.c[0] + R0.r * Math.cos(aa), R0.c[1] + R0.r * Math.sin(aa)]); }
      } else if (R0.kind === 'free') {
        for (i = 1; i < R0.pts.length - 1; i++) out.push(R0.pts[i]);
      }
    }
    if (!closed) out.push(Q[nr]);
    out = dedupe(out, 1e-6, closed);
    if (R0 && runs.some(function (x) { return x.kind === 'free'; })) out = rdp(out.concat(closed ? [out[0]] : []), 0.02).slice(0, closed ? -1 : undefined);
    return { pts: out, closed: closed, corners: corners.length, runs: runs.map(function (x) {
      return x.kind === 'line' ? { kind: 'line', angle: x.angle } : x.kind === 'arc' ? { kind: 'arc', r: x.r, c: x.c } : { kind: 'free' };
    }) };
  }

  /* ---------------------------------------------------------------- fill area (the bucket)
     The space round a point that the given boundaries enclose - the traced walls, lines drawn across an opening -
     as one fill outline, grown `bite` mm into the walls so a weld bites solid material (a fill that only touches a
     wall's face shares that face with it: a seam the boolean cannot close).
     On a grid of `res` mm: the boundaries are drawn into it (every cell a segment passes through), the point's
     cell flooded out to them (4-connected; reaching the grid's edge is "not enclosed"), the flood grown by bite
     (a disc), and its outer edge walked round and straightened (RDP to 0.6 of a cell). Islands inside it are
     material of the piece, and are filled over.
     A boundary marked `guide` (a line drawn across a mouth) is a fence: the fill stops ON it - the bite does not
     cross it (the growth is a walk of at most bite that cannot step onto a guide's cells), and the outline's
     points that lie within a cell and a half of a guide are put exactly on it, so that side is the guide's straight
     line - stood FLUSH_GAP past it (opts.proud).
     boundaries: [{ pts, closed, guide }]   -> { ok, pts, area, res } | { ok: false, reason, open } */
  function regionAt(at, boundaries, opts) {
    opts = opts || {};
    var segs = [], guides = [];
    (boundaries || []).forEach(function (b) {
      var P = b.pts || [], m = b.closed ? P.length : P.length - 1;
      for (var i = 0; i < m; i++) { var sg = [P[i], P[(i + 1) % P.length]]; sg.guide = !!b.guide; segs.push(sg); if (b.guide) guides.push(sg); }
    });
    if (!segs.length) return { ok: false, reason: 'there is nothing round it to fill up to - trace a piece or draw its edges first', open: true };
    var lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    segs.forEach(function (sg) { sg.forEach(function (p) { lo[0] = Math.min(lo[0], p[0]); lo[1] = Math.min(lo[1], p[1]); hi[0] = Math.max(hi[0], p[0]); hi[1] = Math.max(hi[1], p[1]); }); });
    if (at[0] <= lo[0] || at[0] >= hi[0] || at[1] <= lo[1] || at[1] >= hi[1]) return { ok: false, reason: 'that is outside everything drawn - nothing encloses it', open: true };
    var bite = Math.max(0, num(opts.bite, 0.3));
    var res = num(opts.res, Math.max(0.02, Math.min(0.1, Math.max(hi[0] - lo[0], hi[1] - lo[1]) / 1400)));
    var pad = bite + 3 * res;
    lo = [lo[0] - pad, lo[1] - pad]; hi = [hi[0] + pad, hi[1] + pad];
    var W = Math.ceil((hi[0] - lo[0]) / res) + 1, H = Math.ceil((hi[1] - lo[1]) / res) + 1;
    if (W * H > 9e6) return { ok: false, reason: 'too large to fill at this detail' };
    var wall = new Uint8Array(W * H);
    function cx(x) { return Math.floor((x - lo[0]) / res); }
    function cy(y) { return Math.floor((y - lo[1]) / res); }
    segs.forEach(function (sg) {                        // every cell the segment passes through (Amanatides-Woo)
      var x0 = (sg[0][0] - lo[0]) / res, y0 = (sg[0][1] - lo[1]) / res, x1 = (sg[1][0] - lo[0]) / res, y1 = (sg[1][1] - lo[1]) / res;
      var ix = Math.floor(x0), iy = Math.floor(y0), ex = Math.floor(x1), ey = Math.floor(y1);
      var dx = x1 - x0, dy = y1 - y0, sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1;
      var tdx = dx !== 0 ? Math.abs(1 / dx) : Infinity, tdy = dy !== 0 ? Math.abs(1 / dy) : Infinity;
      var tx = dx !== 0 ? ((dx > 0 ? ix + 1 - x0 : x0 - ix) * tdx) : Infinity, ty = dy !== 0 ? ((dy > 0 ? iy + 1 - y0 : y0 - iy) * tdy) : Infinity;
      for (var guard = 0; guard < W + H + 4; guard++) {
        if (ix >= 0 && iy >= 0 && ix < W && iy < H) wall[iy * W + ix] = sg.guide ? 2 : (wall[iy * W + ix] || 1);
        if (ix === ex && iy === ey) break;
        if (tx < ty) { tx += tdx; ix += sx; } else { ty += tdy; iy += sy; }
      }
    });
    var start = cy(at[1]) * W + cx(at[0]);
    if (wall[start]) return { ok: false, reason: 'that is on a line - click inside the space' };
    function flood(block) {
      var F = new Uint8Array(W * H), st = [start], cnt = 0;
      F[start] = 1;
      while (st.length) {
        var c = st.pop(), x = c % W, y = (c - x) / W;
        cnt++;
        if (x === 0 || y === 0 || x === W - 1 || y === H - 1) return null;
        var nb = [c - 1, c + 1, c - W, c + W];
        for (var k = 0; k < 4; k++) { var q = nb[k]; if (!F[q] && !block[q]) { F[q] = 1; st.push(q); } }
      }
      F.count = cnt;
      return F;
    }
    var fill = flood(wall), n = fill ? fill.count : 0, closedGap = 0;
    /* CLOSE GAPS: a line that stops a hair short of a wall leaves the space open. Up to `gap` mm: the boundaries are
       thickened by half of it (so a gap that narrow is shut), the space flooded inside them, and the flood let back
       out by the same half - towards the true boundaries, never past a guide and never further than that from where
       it was - so away from the gap it reaches the walls exactly as before. */
    var gap = Math.max(0, num(opts.gap, 0));
    if (!fill && gap > 0) {
      var g = Math.max(1, Math.ceil(gap / 2 / res)), thick = new Uint8Array(wall), offs = [];
      for (var oy = -g; oy <= g; oy++) for (var ox = -g; ox <= g; ox++) if (ox * ox + oy * oy <= g * g) offs.push(oy * W + ox);
      for (var c1 = 0; c1 < W * H; c1++) {
        if (!wall[c1]) continue;
        var x1 = c1 % W, y1 = (c1 - x1) / W;
        if (x1 < g || y1 < g || x1 >= W - g || y1 >= H - g) continue;
        for (var o1 = 0; o1 < offs.length; o1++) thick[c1 + offs[o1]] = 1;
      }
      if (!thick[start]) {
        var F2 = flood(thick);
        if (F2) {
          var from = new Int32Array(W * H).fill(-1), qq = [];
          for (var c2 = 0; c2 < W * H; c2++) if (F2[c2]) { from[c2] = c2; qq.push(c2); }
          for (var qi0 = 0; qi0 < qq.length; qi0++) {
            var cc0 = qq[qi0], x2 = cc0 % W, y2 = (cc0 - x2) / W, s2 = from[cc0], sx2 = s2 % W, sy2 = (s2 - sx2) / W;
            var nb2 = [cc0 - 1, cc0 + 1, cc0 - W, cc0 + W], ok3 = [x2 > 0, x2 < W - 1, y2 > 0, y2 < H - 1];
            for (var k3 = 0; k3 < 4; k3++) {
              if (!ok3[k3]) continue;
              var q3 = nb2[k3];
              if (from[q3] >= 0 || wall[q3]) continue;
              var qx3 = q3 % W, qy3 = (q3 - qx3) / W;
              if ((qx3 - sx2) * (qx3 - sx2) + (qy3 - sy2) * (qy3 - sy2) > (g + 1) * (g + 1)) continue;
              from[q3] = s2; F2[q3] = 1; qq.push(q3);
            }
          }
          fill = F2; n = qq.length; closedGap = gap;
        }
      }
    }
    if (!fill) return { ok: false, reason: 'that space is open to the outside' + (gap > 0 ? ' (by more than ' + gap + ' mm)' : '') + ' - draw a line or a guide across the opening first (it snaps to the traced corners), then fill', open: true };
    var F0 = new Uint8Array(fill);                                   // the space itself, before the bite
    /* grown by bite: a walk out from the flood of at most bite (Euclidean, from the cell it left the flood at),
       never onto a guide's cells */
    var b = Math.round(bite / res);
    /* past a guide is out: a cell on the far side of a guide's line from the point clicked, within bite of the guide
       or of the line run on past its ends, is not grown into (the wall ends at a mouth are not wrapped round) */
    var fences = guides.map(function (g) {
      var a = g[0], e = g[1], L = d2(a, e) || 1, u = [(e[0] - a[0]) / L, (e[1] - a[1]) / L], n2 = [-u[1], u[0]];
      var side = (at[0] - a[0]) * n2[0] + (at[1] - a[1]) * n2[1] >= 0 ? 1 : -1;
      return { a: a, u: u, n: n2, L: L, side: side };
    });
    function fenced(cx1, cy1) {
      if (!fences.length) return false;
      var x = lo[0] + (cx1 + 0.5) * res, y = lo[1] + (cy1 + 0.5) * res;
      for (var f = 0; f < fences.length; f++) {
        var F = fences[f], dx = x - F.a[0], dy = y - F.a[1], t = dx * F.u[0] + dy * F.u[1], sd = (dx * F.n[0] + dy * F.n[1]) * F.side;
        if (sd < 0 && t > -bite - res && t < F.L + bite + res) return true;
      }
      return false;
    }
    if (b > 0) {
      var src = new Int32Array(W * H).fill(-1), queue = [];
      for (var c0 = 0; c0 < W * H; c0++) if (fill[c0]) { src[c0] = c0; queue.push(c0); }
      for (var qi = 0; qi < queue.length; qi++) {
        var cc = queue[qi], cx0 = cc % W, cy0 = (cc - cx0) / W, sc = src[cc], sx0 = sc % W, sy0 = (sc - sx0) / W;
        var nb2 = [cc - 1, cc + 1, cc - W, cc + W], ok2 = [cx0 > 0, cx0 < W - 1, cy0 > 0, cy0 < H - 1];
        for (var k2 = 0; k2 < 4; k2++) {
          if (!ok2[k2]) continue;
          var q2 = nb2[k2];
          if (src[q2] >= 0 || wall[q2] === 2) continue;
          var qx = q2 % W, qy = (q2 - qx) / W;
          if ((qx - sx0) * (qx - sx0) + (qy - sy0) * (qy - sy0) > b * b) continue;
          if (fenced(qx, qy)) continue;
          src[q2] = sc; fill[q2] = 1; queue.push(q2);
        }
      }
    }
    /* the outer edge: walk the cell edges between filled and empty, keeping the filled cell on the left */
    var loops = traceMask(fill, W, H), best = null, bestA = 0;
    loops.forEach(function (L) { var a = signedArea(L); if (a > bestA) { bestA = a; best = L; } });
    if (!best) return { ok: false, reason: 'nothing to fill there' };
    var raw = best.map(function (p) { return [lo[0] + p[0] * res, lo[1] + p[1] * res]; });
    var proud = num(opts.proud, FLUSH_GAP);
    /* THE RIM, EXACT. The grid's outline is a staircase a cell (a few hundredths of a mm) off the true walls. Every
       point of it is put back where it belongs: beside a guide, on the guide's line, stood `proud` (FLUSH_GAP) past it
       (a face flush with the ends of the walls it closes is coplanar with them, the seam the weld cannot close); beside
       any other boundary, exactly `bite` from its nearest segment, on the wall's side of it (the side the space is
       not on) - so the fill's edge is the wall's own curve moved bite into it, and with bite 0 the wall itself. */
    var walls = segs.filter(function (sg) { return !sg.guide; }), reach = bite + 3 * res, cellH = Math.max(0.25, 2 * reach), hash = {};
    walls.forEach(function (sg, i) {
      var x0 = Math.floor(Math.min(sg[0][0], sg[1][0]) / cellH), x1 = Math.floor(Math.max(sg[0][0], sg[1][0]) / cellH);
      var y0 = Math.floor(Math.min(sg[0][1], sg[1][1]) / cellH), y1 = Math.floor(Math.max(sg[0][1], sg[1][1]) / cellH);
      for (var hx = x0; hx <= x1; hx++) for (var hy = y0; hy <= y1; hy++) (hash[hx + ',' + hy] = hash[hx + ',' + hy] || []).push(i);
    });
    function inSpace(p) {
      var x = Math.floor((p[0] - lo[0]) / res), y = Math.floor((p[1] - lo[1]) / res);
      return x >= 0 && y >= 0 && x < W && y < H && !!F0[y * W + x];
    }
    function meetsSeg(A, B) {
      var tol = 1e-4;
      function ds(p, a, e) { var dx = e[0] - a[0], dy = e[1] - a[1], l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0; return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t); }
      return ds(A.a, B.a, B.e) < tol || ds(A.e, B.a, B.e) < tol || ds(B.a, A.a, A.e) < tol || ds(B.e, A.a, A.e) < tol || !!segX(A.a, A.e, B.a, B.e);
    }
    /* a wall segment's line moved bite onto the wall's side (away from the space) */
    function offsetLine(c) {
      var s1 = [c.q[0] + c.n[0] * 1.5 * res, c.q[1] + c.n[1] * 1.5 * res], w = inSpace(s1) ? [-c.n[0], -c.n[1]] : c.n;
      return { p: [c.q[0] + w[0] * bite, c.q[1] + w[1] * bite], u: c.u };
    }
    /* every couple of cells a point to put back - the grid's outline keeps only its turns, so a long straight run
       would otherwise come back as its two ends */
    var dense = densify(raw, 2 * res);
    var exact = dense.map(function (p) {
      var gb = null, gd = 2.5 * res, gu = null;
      fences.forEach(function (F) {
        var dx = p[0] - F.a[0], dy = p[1] - F.a[1], t = dx * F.u[0] + dy * F.u[1], d = Math.abs(dx * F.n[0] + dy * F.n[1]);
        if (t > -0.05 * F.L && t < 1.05 * F.L && d < gd) { gd = d; gu = F.u; gb = [F.a[0] + F.u[0] * t - F.n[0] * F.side * proud, F.a[1] + F.u[1] * t - F.n[1] * F.side * proud]; }
      });
      var cx2 = Math.floor(p[0] / cellH), cy2 = Math.floor(p[1] / cellH), cand = [], seen = {};
      for (var hx = cx2 - 1; hx <= cx2 + 1; hx++) for (var hy = cy2 - 1; hy <= cy2 + 1; hy++) {
        (hash[hx + ',' + hy] || []).forEach(function (i) {
          if (seen[i]) return;
          seen[i] = 1;
          var a = walls[i][0], e = walls[i][1], dx = e[0] - a[0], dy = e[1] - a[1], l2 = dx * dx + dy * dy;
          if (!l2) return;
          var t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2, tc = Math.max(0, Math.min(1, t)), q = [a[0] + dx * tc, a[1] + dy * tc], d = d2(p, q);
          if (d < reach) { var L = Math.sqrt(l2); cand.push({ q: q, d: d, a: a, e: e, u: [dx / L, dy / L], n: [-dy / L, dx / L], end: t < 0 || t > 1 }); }
        });
      }
      cand.sort(function (x, y) { return x.d - y.d; });
      if (gb) {                                                       // on a guide: and where it meets a wall, exactly that corner
        for (var gi = 0; gi < cand.length; gi++) {
          var C = cand[gi];
          if (Math.abs(gu[0] * C.u[1] - gu[1] * C.u[0]) < Math.sin(20 * Math.PI / 180)) continue;
          var LC = offsetLine(C), den2 = gu[0] * LC.u[1] - gu[1] * LC.u[0];
          var t2 = ((LC.p[0] - gb[0]) * LC.u[1] - (LC.p[1] - gb[1]) * LC.u[0]) / den2, X2 = [gb[0] + gu[0] * t2, gb[1] + gu[1] * t2];
          if (d2(X2, p) <= 2 * reach) return X2;
          break;
        }
        return gb;
      }
      if (!cand.length) return p;
      var A = cand[0], LA = offsetLine(A);
      /* two walls meeting near it (not running the same way): the point their moved lines cross - a sharp corner */
      for (var j = 1; j < cand.length; j++) {
        var B = cand[j];
        if (B.d > A.d + 2 * res) break;
        if (Math.abs(A.u[0] * B.u[1] - A.u[1] * B.u[0]) < Math.sin(20 * Math.PI / 180)) continue;
        if (!meetsSeg(A, B)) continue;                               // a real corner: the two touch or cross
        var LB = offsetLine(B), den = LA.u[0] * LB.u[1] - LA.u[1] * LB.u[0];
        var tt = ((LB.p[0] - LA.p[0]) * LB.u[1] - (LB.p[1] - LA.p[1]) * LB.u[0]) / den, X = [LA.p[0] + LA.u[0] * tt, LA.p[1] + LA.u[1] * tt];
        if (d2(X, p) <= 2 * reach) return X;
      }
      if (A.end && bite > 0) {                                        // round the end of a wall: on a circle of bite about it
        var r0 = d2(p, A.q);
        return r0 > 1e-9 ? [A.q[0] + (p[0] - A.q[0]) / r0 * bite, A.q[1] + (p[1] - A.q[1]) / r0 * bite] : p;
      }
      return LA.p;
    });
    var pts = cleanRing(rdp(dedupe(exact, 1e-6, true).concat([exact[0]]), 0.004).slice(0, -1));
    var fellBack = false;
    if (pts.length < 3 || selfCross(pts, true) || !fillable(pts)) {                    // a fold where two boundaries pull a point both ways: the grid's own outline
      fellBack = true;
      pts = cleanRing(rdp(raw.concat([raw[0]]), 0.6 * res).slice(0, -1));
      if (selfCross(pts, true) || !fillable(pts)) return { ok: false, reason: 'the space\'s outline folds onto itself there - try a smaller Fill area grows, or close it with a guide' };
    }
    if (signedArea(pts) < 0) pts.reverse();
    return { ok: true, pts: pts, area: Math.abs(signedArea(pts)), res: res, cells: n, closedGap: closedGap, exact: !fellBack };
  }

  /* A ring with its slivers taken out: points under a thousandth of a millimetre apart made one, and spikes - a point
     the ring runs out to and straight back from (where two boundaries pulled neighbouring points opposite ways) -
     dropped, until none is left. */
  function cleanRing(P) {
    var Q = dedupe(P, 1e-3, true), changed = true, guard = 0;
    while (changed && Q.length > 3 && guard++ < 50) {
      changed = false;
      for (var i = 0; i < Q.length && Q.length > 3; i++) {
        var a = Q[(i - 1 + Q.length) % Q.length], b = Q[i], c = Q[(i + 1) % Q.length];
        var u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - b[0], c[1] - b[1]], lu = Math.hypot(u[0], u[1]), lv = Math.hypot(v[0], v[1]);
        if (lu < 1e-3 || lv < 1e-3 || (u[0] * v[0] + u[1] * v[1]) / (lu * lv) < -0.995) { Q.splice(i, 1); i--; changed = true; }
      }
    }
    return Q;
  }
  /* will the triangulation take it as one outline (it is what extrude will do) */
  function fillable(P) {
    var lib = CDT();
    if (!lib) return true;
    var D = densify(P, MAX_EDGE), segs = D.map(function (_, i) { return [i, (i + 1) % D.length]; });
    var tr = lib.triangulate(D, segs);
    return !!(tr && tr.tris && !tr.split && !tr.reason);
  }

  /* the boundary loops of a 0/1 mask, as lattice points, counter-clockwise round filled cells */
  function traceMask(M, W, H) {
    function at(x, y) { return x >= 0 && y >= 0 && x < W && y < H && M[y * W + x] ? 1 : 0; }
    var used = new Uint8Array((W + 1) * (H + 1) * 4), loops = [];
    /* a directed edge per filled/empty pair: from lattice point (x, y), direction d (0 +x, 1 +y, 2 -x, 3 -y) */
    function isEdge(x, y, d) {
      if (d === 0) return at(x, y) && !at(x, y - 1);          // along the bottom of cell (x, y)
      if (d === 1) return at(x - 1, y) && !at(x, y);          // up the right side of cell (x-1, y)
      if (d === 2) return at(x - 1, y - 1) && !at(x - 1, y);  // along the top of cell (x-1, y-1)
      return at(x, y - 1) && !at(x - 1, y - 1);               // down the left side of cell (x, y-1)
    }
    var DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
    for (var y = 0; y <= H; y++) for (var x = 0; x <= W; x++) {
      if (!isEdge(x, y, 0) || used[(y * (W + 1) + x) * 4]) continue;
      var L = [], px = x, py = y, d = 0, guard = 0;
      do {
        used[(py * (W + 1) + px) * 4 + d] = 1;
        L.push([px, py]);
        px += DX[d]; py += DY[d];
        /* turn left first (keeps the filled cell on the left), then straight, then right */
        var nd = -1, tries = [(d + 1) % 4, d, (d + 3) % 4];
        for (var t = 0; t < 3; t++) if (isEdge(px, py, tries[t])) { nd = tries[t]; break; }
        if (nd < 0) break;
        d = nd;
      } while (!(px === x && py === y && d === 0) && ++guard < 4 * (W + 1) * (H + 1));
      /* drop the points where the walk went straight on */
      var C = L.filter(function (p, i) {
        var a = L[(i - 1 + L.length) % L.length], b = L[(i + 1) % L.length];
        return (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]) !== 0;
      });
      if (C.length >= 3) loops.push(C);
    }
    return loops;
  }

  /* ---------------------------------------------------------------- bridge two walls (a gusset)
     The cut through a piece (or two) in the plane of two picked points: `loops`, 2D. a and b are the two points,
     on two walls of that cut. The bridge closes the corner between them: a straight face from a to b (a guide, so
     it is flat and stood FLUSH_GAP past the line), and either
       'fill'    everything between that line and the walls - the corner filled solid (a gusset, a fillet), or
       'ribbon'  a web `thickness` deep behind the line (a second guide parallel to it); where the corner is
                 shallower than that, it is the fill.
     Grown `bite` into the walls (regionAt). The side of a-b it goes on: the one whose space is closed and not the
     piece itself - of two, the smaller.  -> { ok, pts, area, side } | { ok: false, reason } */
  function insideLoops(p, loops) {
    var c = false;
    loops.forEach(function (L) {
      for (var i = 0, j = L.length - 1; i < L.length; j = i++) {
        var a = L[i], b = L[j];
        if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
      }
    });
    return c;
  }
  function bridge(loops, a, b, opts) {
    opts = opts || {};
    var dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
    if (!(L > 0.2)) return { ok: false, reason: 'the two points are too close together - pick two walls apart' };
    var u = [dx / L, dy / L], n = [-u[1], u[0]], mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    var walls = loops.map(function (Lp) { return { pts: Lp, closed: true }; }), guide = { pts: [a, b], guide: true };
    var mode = opts.mode === 'ribbon' ? 'ribbon' : 'fill', t = Math.max(0.2, num(opts.thickness, 1.2)), best = null, why = '';
    [1, -1].forEach(function (s) {
      var eps = Math.max(0.02, Math.min(0.3, L * 0.02, mode === 'ribbon' ? t / 3 : 1)), p = [mid[0] + n[0] * s * eps, mid[1] + n[1] * s * eps];
      if (insideLoops(p, loops)) return;                                  // that side of the line is the piece itself
      var bounds = walls.concat([guide]);
      if (mode === 'ribbon') {                                            // the back of the web: the line moved t over, run on well past both walls
        var e0 = [a[0] - u[0] * L + n[0] * s * t, a[1] - u[1] * L + n[1] * s * t], e1 = [b[0] + u[0] * L + n[0] * s * t, b[1] + u[1] * L + n[1] * s * t];
        bounds.push({ pts: [e0, e1], guide: true });
      }
      var r = regionAt(p, bounds, { bite: num(opts.bite, 0.1), gap: num(opts.gap, 0.5) });
      if (!r.ok) { why = why || r.reason; return; }
      if (!best || r.area < best.area) best = { ok: true, pts: r.pts, area: r.area, side: s, exact: r.exact, closedGap: r.closedGap };
    });
    if (!best) return { ok: false, reason: why ? 'nothing closes the corner between those two points - ' + why : 'both sides of the line between the two points are inside the piece - pick two walls that face each other across a corner or a gap' };
    return best;
  }

  var API = {
    edgeOutline: edgeOutline, offsetPath: function (P, d, closed) { return side(P, Math.abs(d), d >= 0 ? 1 : -1, !!closed, true); },
    smooth: smooth, chaikin: chaikin, rdp: rdp, outlines: outlines, extrude: extrude, solids: solids, overlapGroups: overlapGroups,
    concat: concat, normalize: normalize, bounds: bounds, transform: transform, rectPts: rectPts, ellipsePts: ellipsePts,
    describe: describe, signedArea: signedArea, signedVolume: signedVolume, selfCross: selfCross, pathLength: pathLength,
    regionAt: regionAt, bridge: bridge, insideLoops: insideLoops, assist: assist, fitCircle: fitCircle, fitLine: fitLine, FLUSH_GAP: FLUSH_GAP, MAX_EDGE: MAX_EDGE, MIN_WIDTH: MIN_WIDTH, MIN_HEIGHT: MIN_HEIGHT
  };
  root.NSO_Sketch = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
