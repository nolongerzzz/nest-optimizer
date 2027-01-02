/* nest-optimizer / nso_clearance.js
 *
 * G-SCOPE'S CLEARANCE CHECK (docs/GSCOPE.md item 21): does anything on the toolhead touch what already stands? The file's moves are
 * walked in the order they print - travels, wipes and hops as well as extrusions - against a height map of everything laid before each.
 * Pure: no three.js, no page; Node checks it (npm run gscope:clearance).
 *
 * The head's own frame: the nozzle's tip at 0, x to the printer's right, y to its BACK, z up, millimetres.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./nso-gcode-lines.js'));
  else root.NSO_Clearance = factory(root.NSOGcodeLines);
})(typeof self !== 'undefined' ? self : this, function (Lines) {
  'use strict';

  /*
   * THE ENVELOPES. Every number is the owner's, by ruler or off a photo (2027-01-01, 2027-01-02), good to 1 - 2 mm; what was read off a
   * photo here says so. `under` is how far over the tip a thing's underside is. The check uses ALLOWANCE less than each: the working
   * clearance. A printer whose heights have not been measured has no check.
   */
  var ALLOWANCE = 0.5;
  var A1_MINI = {
    WIDTH: 54, DEPTH: 89, NOZZLE_FROM_FRONT: 17, NOZZLE_FROM_BACK: 72, NOZZLE_FROM_SIDE: 27,      /* 26 / 27 a side; the wider both ways */
    NOZZLE_UNDER_SOCK: 2, NOZZLE_TIP_R: 0.5, NOZZLE_SOCK_R: 1.4,                                   /* the two widths: off the photo of the nozzle */
    /* The sock's lower edge is chamfered: 15 mm wide at its shoulder, 4 mm up; the flat under it 0.61 of that on the photo. (15 mm wide at
       the very bottom, 2 mm up, would have touched the Step-back stairs at 8 levels; they were clean to 20.) */
    SOCK_FLAT_R: 4.6, SOCK_R: 7.5, SOCK_SHOULDER: 4, SOCK_BACK: 11,                                /* SOCK_BACK: how far behind the nozzle it reaches, off the photo */
    DUCT_FROM: 8, DUCT_UNDER: 4.5, DUCT_BACK: 15,                                                  /* DUCT_BACK: off the photo */
    REAR_UNDER: 6, FRONT_UNDER: 6,                                                                 /* the front of the head is NOT MEASURED: the owner's 5.5 working clearance until it is */
    RAIL_UNDER: 30, RAIL_FROM: 27, RAIL_TO: 53                                                     /* the X rail, over the whole bed's width; its place off the photo */
  };
  var ENVELOPES = [
    { id: 'a1mini', match: /A1 mini/i, name: 'A1 mini', dims: A1_MINI, note: 'measured by hand, good to 1 - 2 mm; the front of the head is not measured' },
    /* the P1S: a footprint only (51 x 76 mm; the nozzle 41 from the back, 35 from the front, 32 from the right, 19 from the left) */
    { id: 'p1s', match: /P1S/i, name: 'P1S', dims: null, missing: 'its toolhead\u2019s heights have not been measured yet' }
  ];

  /** The printer's envelope: { id, name, ready, note | missing, ring, boxes }, or null for a printer that has none. */
  function envelopeFor(model) {
    var e = ENVELOPES.filter(function (q) { return q.match.test(String(model || '')); })[0];
    if (!e) return null;
    if (!e.dims) return { id: e.id, name: e.name, ready: false, missing: e.missing };
    var D = e.dims, s = D.NOZZLE_FROM_SIDE, f = -D.NOZZLE_FROM_FRONT, b = D.NOZZLE_FROM_BACK, w = function (u) { return u - ALLOWANCE; };
    return { id: e.id, name: e.name, ready: true, note: e.note, dims: D,
      /* round the nozzle: [distance from it, clearance there], rising outward */
      ring: [[0, 0], [D.NOZZLE_TIP_R, 0], [D.NOZZLE_SOCK_R, w(D.NOZZLE_UNDER_SOCK)], [D.SOCK_FLAT_R, w(D.NOZZLE_UNDER_SOCK)], [D.SOCK_R, w(D.SOCK_SHOULDER)]],
      nozzleR: D.NOZZLE_SOCK_R,
      boxes: [
        { name: 'the sock', x0: -D.SOCK_R, x1: D.SOCK_R, y0: 0, y1: D.SOCK_BACK, c: w(D.SOCK_SHOULDER) },
        { name: 'the left duct', x0: -s, x1: -D.DUCT_FROM, y0: f, y1: D.DUCT_BACK, c: w(D.DUCT_UNDER) },
        { name: 'the right duct', x0: D.DUCT_FROM, x1: s, y0: f, y1: D.DUCT_BACK, c: w(D.DUCT_UNDER) },
        { name: 'the front of the head', x0: -s, x1: s, y0: f, y1: 0, c: w(D.FRONT_UNDER) },
        { name: 'the rear fan duct', x0: -s, x1: s, y0: 0, y1: b, c: w(D.REAR_UNDER) },
        { name: 'the X rail', x0: -Infinity, x1: Infinity, y0: D.RAIL_FROM, y1: D.RAIL_TO, c: w(D.RAIL_UNDER) }
      ] };
  }

  /* The least overlap that counts: what rounding leaves. For the nozzle itself, a layer and a quarter: a cascade lays each strip against one
     that stands a layer higher, and the tip brushes its edge on every climb - a print, not a crash. Two layers over the tip is a hit. */
  var EPS = 0.02, NOZZLE_LAYERS = 1.25;

  function ringAt(ring, d) {
    for (var i = 1; i < ring.length; i++) if (d <= ring[i][0]) { var a = ring[i - 1], b = ring[i]; return b[0] > a[0] ? a[1] + (b[1] - a[1]) * (d - a[0]) / (b[0] - a[0]) : b[1]; }
    return Infinity;
  }
  /** How far over the tip the envelope's underside is at (x, y) from the nozzle: Infinity outside it. */
  function underAt(env, x, y) {
    var c = ringAt(env.ring, Math.hypot(x, y));
    env.boxes.forEach(function (b) { if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && b.c < c) c = b.c; });
    return c;
  }

  /** The file's moves in the order they print, those that lay nothing between them: [{ kind, x0..z1, mv | m, next }]. `next` is the printing move at or after it. */
  function stepsOf(parsed) {
    var by = Lines.motionsByAfter(parsed), out = [], mv = parsed.moves;
    function motions(i) {
      (by && by.get(i) || []).forEach(function (m) {
        if (m.kind === 'retract' || m.kind === 'unretract') return;
        out.push({ kind: m.kind, x0: m.x0, y0: m.y0, z0: m.z0, x1: m.x1, y1: m.y1, z1: m.z1, m: m, line: m.line, next: Math.min(i, mv.length - 1) });
      });
    }
    for (var i = 0; i < mv.length; i++) {
      motions(i);
      var q = mv[i]; out.push({ kind: 'print', x0: q.x0, y0: q.y0, z0: q.z, x1: q.x1, y1: q.y1, z1: q.z, mv: q, line: q.line, next: i });
    }
    motions(mv.length);
    return out;
  }

  var CELL = 0.25, BLOCK = 16;             /* mm a cell; cells a side of a block, which keeps the highest in it */

  /**
   * The check, in slices: start(parsed, env) -> { run(ms) -> true when done, progress(), result() }.
   * result(): { hits: [hit], steps, tested }. A hit is a stretch of moves in a row that overlap, told by its worst one:
   * { first, last (step numbers), from, to (those steps), kind, line, feature, next (printing move), m, part, over (mm), at: { x, y, z } the nozzle, on: { x, y, z } what
   * it meets, view: the section through it (sectionOf) }.
   */
  function start(parsed, env) {
    var steps = stepsOf(parsed), x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    parsed.moves.forEach(function (m) { x0 = Math.min(x0, m.x0, m.x1); x1 = Math.max(x1, m.x0, m.x1); y0 = Math.min(y0, m.y0, m.y1); y1 = Math.max(y1, m.y0, m.y1); });
    if (!(x1 >= x0)) { x0 = y0 = 0; x1 = y1 = 1; }
    x0 -= 2; y0 -= 2;
    var NB = Math.ceil((x1 + 2 - x0) / CELL / BLOCK), MB = Math.ceil((y1 + 2 - y0) / CELL / BLOCK), W = NB * BLOCK, V = MB * BLOCK;
    var H = new Float32Array(W * V), B = new Float32Array(NB * MB), top = 0, i = 0, hits = [], open = null, tested = 0;
    var zones = env.boxes.map(function (b) { return { b: b, name: b.name, x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1, c: b.c, eps: EPS }; });
    var R = env.ring[env.ring.length - 1][0];
    zones.unshift({ ring: env.ring, x0: -R, x1: R, y0: -R, y1: R, c: 0, eps: EPS });
    var tip = NOZZLE_LAYERS * (parseFloat(parsed.config && parsed.config.layer_height) || 0.2);

    /* a line into the map: each cell whose middle is under it */
    function lay(s) {
      var w = (s.mv.width || 0) / 2, dx = s.x1 - s.x0, dy = s.y1 - s.y0, L2 = dx * dx + dy * dy, z = s.z1;
      if (!(w > 0) || !(L2 > 0)) return;
      w = Math.max(w, CELL * 0.5);
      var flip = Math.abs(dy) > Math.abs(dx), a0 = flip ? s.y0 - y0 : s.x0 - x0, a1 = flip ? s.y1 - y0 : s.x1 - x0, c0 = flip ? s.x0 - x0 : s.y0 - y0, c1 = flip ? s.x1 - x0 : s.y1 - y0;
      if (a0 > a1) { var t = a0; a0 = a1; a1 = t; t = c0; c0 = c1; c1 = t; }
      var m = (c1 - c0) / (a1 - a0), wide = w * Math.sqrt(1 + m * m), na = flip ? V : W, nc = flip ? W : V;
      for (var u = Math.max(0, Math.floor((a0 - w) / CELL)), ue = Math.min(na - 1, Math.floor((a1 + w) / CELL)); u <= ue; u++) {
        var au = (u + 0.5) * CELL, mid = c0 + m * (Math.max(a0, Math.min(a1, au)) - a0), far = au < a0 || au > a1 ? w : wide;
        for (var v = Math.max(0, Math.floor((mid - far) / CELL)), ve = Math.min(nc - 1, Math.floor((mid + far) / CELL)); v <= ve; v++) {
          var cv = (v + 0.5) * CELL, f = ((au - a0) * (a1 - a0) + (cv - c0) * (c1 - c0)) / L2; f = f < 0 ? 0 : f > 1 ? 1 : f;
          var ea = au - a0 - f * (a1 - a0), ec = cv - c0 - f * (c1 - c0);
          if (ea * ea + ec * ec > w * w) continue;
          var gx = flip ? v : u, gy = flip ? u : v, k = gy * W + gx;
          if (z > H[k]) { H[k] = z; var bk = ((gy / BLOCK) | 0) * NB + ((gx / BLOCK) | 0); if (z > B[bk]) B[bk] = z; }
        }
      }
      if (z > top) top = z;
    }

    /* the worst overlap of one step: { over, part, t, x, y, h } or null */
    function test(s) {
      var low = Math.min(s.z0, s.z1);
      if (top - low <= EPS) return null;              /* nothing stands over the tip: every ordinary layer */
      tested++;
      var dx = s.x1 - s.x0, dy = s.y1 - s.y0, dz = s.z1 - s.z0, L2 = dx * dx + dy * dy, best = 0, hit = null;
      var mx0 = Math.min(s.x0, s.x1) - x0, mx1 = Math.max(s.x0, s.x1) - x0, my0 = Math.min(s.y0, s.y1) - y0, my1 = Math.max(s.y0, s.y1) - y0, S = CELL * BLOCK;
      for (var q = 0; q < zones.length; q++) {
        var Z = zones[q], need = low + Z.c;
        if (top - need <= Math.max(Z.eps, best)) continue;
        var bx0 = Math.max(0, Math.floor((mx0 + Z.x0) / S)), bx1 = Math.min(NB - 1, Math.floor((mx1 + Z.x1) / S)), by0 = Math.max(0, Math.floor((my0 + Z.y0) / S)), by1 = Math.min(MB - 1, Math.floor((my1 + Z.y1) / S));
        for (var by = by0; by <= by1; by++) for (var bx = bx0; bx <= bx1; bx++) {
          if (B[by * NB + bx] - need <= Math.max(Z.eps, best)) continue;
          for (var cy = by * BLOCK, ye = cy + BLOCK; cy < ye; cy++) for (var cx = bx * BLOCK, xe = cx + BLOCK; cx < xe; cx++) {
            var h = H[cy * W + cx];
            if (h - need <= Math.max(Z.eps, best)) continue;
            var px = x0 + (cx + 0.5) * CELL - s.x0, py = y0 + (cy + 0.5) * CELL - s.y0, t, o;
            if (Z.ring) {                              /* nearest is worst; on a move that climbs or comes down, its two ends too */
              var tn = L2 > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy) / L2)) : dz < 0 ? 1 : 0;
              for (var e = 0; e < (Math.abs(dz) > 1e-6 ? 3 : 1); e++) {
                t = e === 0 ? tn : e - 1;
                var d = Math.hypot(px - dx * t, py - dy * t);
                o = h - s.z0 - dz * t - ringAt(Z.ring, d);
                if (o > best && o > (d <= env.nozzleR ? tip : EPS)) { best = o; hit = { over: o, zone: Z, t: t, x: px + s.x0, y: py + s.y0, h: h }; }
              }
              continue;
            }
            /* while is the cell inside the box: p - d t within it */
            var ta = 0, tb = 1;
            if (Math.abs(dx) > 1e-9) { var a = (px - Z.x1) / dx, b = (px - Z.x0) / dx; if (a > b) { o = a; a = b; b = o; } if (a > ta) ta = a; if (b < tb) tb = b; } else if (px < Z.x0 || px > Z.x1) continue;
            if (Math.abs(dy) > 1e-9) { a = (py - Z.y1) / dy; b = (py - Z.y0) / dy; if (a > b) { o = a; a = b; b = o; } if (a > ta) ta = a; if (b < tb) tb = b; } else if (py < Z.y0 || py > Z.y1) continue;
            if (ta > tb) continue;
            t = dz < 0 ? tb : dz > 0 ? ta : (ta + tb) / 2;
            o = h - s.z0 - dz * t - Z.c;
            if (o > best && o > Z.eps) { best = o; hit = { over: o, zone: Z, t: t, x: px + s.x0, y: py + s.y0, h: h }; }
          }
        }
      }
      return hit;
    }

    /* the standing material and the envelope's underside along one line through the hit: across the bed (x) or along it (y), whichever way
       it lies from the nozzle */
    function sectionOf(at, hit) {
      var ox = hit.x - at.x, oy = hit.y - at.y, along = Math.abs(oy) >= Math.abs(ox) ? 'y' : 'x', off = along === 'y' ? ox : oy, D = env.dims;
      var a = along === 'y' ? -D.NOZZLE_FROM_FRONT - 6 : -D.NOZZLE_FROM_SIDE - 6, z = along === 'y' ? D.NOZZLE_FROM_BACK + 6 : D.NOZZLE_FROM_SIDE + 6;
      if (!isFinite(hit.zone.x0) && along === 'x') { a = Math.min(a, ox - 6); z = Math.max(z, ox + 6); }
      var n = Math.round((z - a) / CELL) + 1, tops = new Float32Array(n), under = new Float32Array(n);
      for (var k = 0; k < n; k++) {
        var u = a + k * CELL, wx = along === 'y' ? hit.x : at.x + u, wy = along === 'y' ? at.y + u : hit.y;
        var gx = Math.floor((wx - x0) / CELL), gy = Math.floor((wy - y0) / CELL);
        tops[k] = gx >= 0 && gy >= 0 && gx < W && gy < V ? H[gy * W + gx] : 0;
        under[k] = underAt(env, along === 'y' ? off : u, along === 'y' ? u : off);
      }
      return { along: along, from: a, step: CELL, off: off, hit: along === 'y' ? oy : ox, z: at.z, tops: tops, under: under };
    }

    function one() {
      var s = steps[i], h = test(s);
      if (h) {
        var at = { x: s.x0 + (s.x1 - s.x0) * h.t, y: s.y0 + (s.y1 - s.y0) * h.t, z: s.z0 + (s.z1 - s.z0) * h.t };
        if (!open) { open = { first: i, last: i, over: 0, from: s, to: s }; hits.push(open); }
        open.last = i; open.to = s;
        if (h.over > open.over) {
          var part = h.zone.ring ? (Math.hypot(h.x - at.x, h.y - at.y) <= env.nozzleR ? 'the nozzle' : 'the sock') : h.zone.name;
          Object.assign(open, { over: h.over, part: part, step: i, t: h.t, kind: s.kind, line: s.line, feature: s.mv ? s.mv.feature : null, next: s.next, m: s.m || null, at: at, on: { x: h.x, y: h.y, z: h.h },
            view: hits.length <= 400 ? sectionOf(at, h) : null });
        }
      } else open = null;
      if (s.mv) lay(s);
      i++;
    }
    return {
      run: function (ms) { var until = Date.now() + (ms > 0 ? ms : Infinity); while (i < steps.length) { one(); if ((i & 63) === 0 && Date.now() >= until) break; } return i >= steps.length; },
      progress: function () { return steps.length ? i / steps.length : 1; },
      result: function () { return { hits: hits, steps: steps.length, tested: tested }; },
      _map: function () { return { H: H, W: W, V: V, x0: x0, y0: y0, CELL: CELL }; }
    };
  }
  function check(parsed, env) { var c = start(parsed, env); c.run(0); return c.result(); }

  return { envelopeFor: envelopeFor, underAt: underAt, stepsOf: stepsOf, start: start, check: check, ALLOWANCE: ALLOWANCE, EPS: EPS, NOZZLE_LAYERS: NOZZLE_LAYERS };
});
