/* nest-optimizer / nso_gscope_show.js
 *
 * G-SCOPE'S SHOW LOOK, the geometry (docs/GSCOPE.md item 18): a slice's lines as rounded beads in ONE mesh, built once, and the
 * nozzle that stands where Play's marker stood. Arrays only, no three.js, so Node checks it (npm run gscope:show-geom).
 *
 * buildBeads(segs, cx, cy): segs are G-scope's own ({ id, x0, y0, x1, y1, z, mv: { width, height, run, index } }) in the order they
 * are to be shown. Returns { pos, nor, idx, start, end }: view-space vertices (x - cx, z, -(y - cy)), their normals (signed bytes, 4 a
 * vertex), the triangles, and for the k-th line given the slice of `idx` it owns - start[k] .. end[k] - so showing a print up to a line
 * is a draw range, never a rebuild.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NSO_GscopeShow = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* A bead's section, (across, down) in half-widths / heights, and the normal at each corner: eight corners shaded as an oval, so the
     top reads rounded and neighbours part along a shadow. Same width and height as the line really has. */
  var P = [[-1, -0.32], [-0.62, 0], [0.62, 0], [1, -0.32], [1, -0.68], [0.62, -1], [-0.62, -1], [-1, -0.68]];
  var N = [[-0.9, 0.44], [-0.42, 0.91], [0.42, 0.91], [0.9, 0.44], [0.9, -0.44], [0.42, -0.91], [-0.42, -0.91], [-0.9, -0.44]];
  var NP = P.length, TURN = -0.17, C45 = Math.SQRT1_2;

  function buildBeads(segs, cx, cy) {
    var n = segs.length, capV = Math.max(64, n * 20), capI = Math.max(384, n * 110);
    var pos = new Float32Array(capV * 3), nor = new Int8Array(capV * 4), idx = new Uint32Array(capI), nv = 0, ni = 0;
    var start = new Uint32Array(n), end = new Uint32Array(n);

    function room(v, i) {
      if (nv + v > capV) {
        capV = Math.max(capV * 2, nv + v);
        var p2 = new Float32Array(capV * 3), n2 = new Int8Array(capV * 4); p2.set(pos); n2.set(nor); pos = p2; nor = n2;
      }
      if (ni + i > capI) { capI = Math.max(capI * 2, ni + i); var i2 = new Uint32Array(capI); i2.set(idx); idx = i2; }
    }
    function vert(x, y, z, a, b, c) {
      var k = nv * 3, q = nv * 4;
      pos[k] = x - cx; pos[k + 1] = z; pos[k + 2] = -(y - cy);
      nor[q] = Math.round(a * 127); nor[q + 1] = Math.round(c * 127); nor[q + 2] = Math.round(-b * 127);
      return nv++;
    }
    /* a section at (x, y): across is (mx, my), `along` the unit direction the section also leans to (a rounded end), by `lean` */
    function ring(x, y, zTop, h, hw, mx, my, k, ux, uy, lean) {
      var r = nv, zc = zTop - h / 2;
      for (var j = 0; j < NP; j++) {
        vert(x + mx * P[j][0] * hw * k, y + my * P[j][0] * hw * k, zc + (P[j][1] + 0.5) * h * k,
          mx * N[j][0] * k + ux * lean, my * N[j][0] * k + uy * lean, N[j][1] * k);
      }
      return r;
    }
    function tube(a, b) {
      for (var j = 0; j < NP; j++) {
        var q = (j + 1) % NP;
        idx[ni++] = a + j; idx[ni++] = b + q; idx[ni++] = a + q;
        idx[ni++] = a + j; idx[ni++] = b + j; idx[ni++] = b + q;
      }
    }

    /* a run of moves with no stop between them: [{ k, x0, y0, x1, y1, z, w, h, ux, uy }] */
    function emit(ch) {
      var m = ch.length, k, j, f = ch[0], l = ch[m - 1];
      room((m + 1) * NP + 2 * (NP + 1), (m * 6 + 2 * 9) * NP);
      start[f.k] = ni;
      var hf = f.w / 2, hl = l.w / 2;
      var tip0 = vert(f.x0 - f.ux * hf, f.y0 - f.uy * hf, f.z - f.h / 2, -f.ux, -f.uy, 0);
      var r0 = ring(f.x0 - f.ux * hf * C45, f.y0 - f.uy * hf * C45, f.z, f.h, hf, -f.uy, f.ux, C45, -f.ux, -f.uy, C45);
      for (j = 0; j < NP; j++) { idx[ni++] = tip0; idx[ni++] = r0 + j; idx[ni++] = r0 + (j + 1) % NP; }
      var prev = r0;
      for (k = 0; k <= m; k++) {
        var a = k > 0 ? ch[k - 1] : null, b = k < m ? ch[k] : null, s = b || a, mx = -s.uy, my = s.ux, hw = s.w / 2, h = s.h;
        if (a && b) {
          mx = -(a.uy + b.uy); my = a.ux + b.ux;
          var L = Math.sqrt(mx * mx + my * my) || 1; mx /= L; my /= L;
          hw = (a.w + b.w) / 4 / Math.max(0.5, mx * -a.uy + my * a.ux); h = (a.h + b.h) / 2;
        }
        var r = ring(b ? b.x0 : a.x1, b ? b.y0 : a.y1, s.z, h, hw, mx, my, 1, 0, 0, 0);
        if (k > 0) start[ch[k - 1].k] = k > 1 ? ni : start[f.k];
        tube(prev, r);
        if (k > 0) end[ch[k - 1].k] = ni;
        prev = r;
      }
      var r2 = ring(l.x1 + l.ux * hl * C45, l.y1 + l.uy * hl * C45, l.z, l.h, hl, -l.uy, l.ux, C45, l.ux, l.uy, C45);
      tube(prev, r2);
      var tip1 = vert(l.x1 + l.ux * hl, l.y1 + l.uy * hl, l.z - l.h / 2, l.ux, l.uy, 0);
      for (j = 0; j < NP; j++) { idx[ni++] = tip1; idx[ni++] = r2 + (j + 1) % NP; idx[ni++] = r2 + j; }
      end[l.k] = ni;
    }

    var ch = [], p = null;
    for (var i = 0; i < n; i++) {
      var sg = segs[i], mv = sg.mv, dx = sg.x1 - sg.x0, dy = sg.y1 - sg.y0, len = Math.sqrt(dx * dx + dy * dy);
      if (!(len > 1e-9) || !(mv.width > 0) || !(mv.height > 0)) {          /* nothing to draw: it owns an empty slice, after what came before */
        if (ch.length) { emit(ch); ch = []; }
        p = null; start[i] = end[i] = ni; continue;
      }
      var u = { k: i, x0: sg.x0, y0: sg.y0, x1: sg.x1, y1: sg.y1, z: sg.z, w: mv.width, h: mv.height, ux: dx / len, uy: dy / len, mv: mv };
      var joins = p && joined(p, u) && p.ux * u.ux + p.uy * u.uy >= TURN;
      if (!joins && ch.length) { emit(ch); ch = []; }
      ch.push(u); p = u;
    }
    if (ch.length) emit(ch);
    return { pos: pos.slice(0, nv * 3), nor: nor.slice(0, nv * 4), idx: idx.slice(0, ni), start: start, end: end };
  }

  function joined(a, b) {
    return a.mv.run != null && a.mv.run === b.mv.run && b.mv.index === a.mv.index + 1 &&
      Math.abs(b.x0 - a.x1) < 1e-6 && Math.abs(b.y0 - a.y1) < 1e-6 && Math.abs(b.z - a.z) < 1e-9;
  }

  /** The first line of the unbroken extrusion that line `k` of `list` is part of: the nozzle laid list[that] .. list[k] without a stop. */
  function strandStart(list, k) {
    while (k > 0 && list[k - 1].mv.run != null && list[k - 1].mv.run === list[k].mv.run && list[k].mv.index === list[k - 1].mv.index + 1) k--;
    return k;
  }

  /**
   * The nozzle as it is DRAWN, mm over its tip: profiles for a lathe ([radius, height]) and the block. The A1 mini's are the owner's
   * measurements (2027-01-01). No other printer has been measured: they are drawn with the same shape, and only the tip follows the
   * file's nozzle. What the clearance check tests is not this.
   */
  function nozzleShape(model, dia) {
    dia = dia > 0 ? dia : 0.4;
    var tip = Math.max(0.35, dia * 1.25), measured = /A1 mini/i.test(String(model || ''));
    return { measured: measured, dia: dia,
      cone: [[0, 0], [tip, 0], [Math.max(tip + 0.6, 1.9), 2], [Math.max(tip + 0.6, 1.9), 2.6]],
      sock: [[0, 2.02], [5.2, 2.02], [7.5, 4], [7.5, 7]],
      block: { x: 19, y: 17, z0: 7, z1: 16 } };
  }

  /**
   * THE HEIGHT GRAPH's numbers: the nozzle's Z over a stretch of time, in `n` columns, and the climbs in it.
   * A climb is printing that only goes up; it ends where the nozzle prints lower than it just did. What stands over the nozzle then is how
   * far it came down - so the cap is measured from `down`, where the next climb starts, not from the layer's own height (two phases of a
   * cascade overlap, each coming down to its own).
   * add(items, at): a timeline's items (NSOGcodeLines.playTimeline), `at` seconds into the stretch. done() -> { lo, hi, first, last (Z a
   * column; NaN where nothing falls), zMin, zMax, climbs: [{ t0, t1, base, top, down }], drop (the furthest it comes down, mm), total }.
   */
  function heightTrace(total, n) {
    var lo = new Float32Array(n).fill(Infinity), hi = new Float32Array(n).fill(-Infinity), first = new Float32Array(n).fill(NaN), last = new Float32Array(n).fill(NaN);
    var climbs = [], c = null, z = null, zMin = Infinity, zMax = -Infinity;
    function put(k, v) { if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; if (first[k] !== first[k]) first[k] = v; last[k] = v; }
    return {
      add: function (items, at) {
        items.forEach(function (it) {
          var t0 = at + it.t0, t1 = t0 + it.dur, a = Math.max(0, Math.min(n - 1, Math.floor(t0 / total * n))), b = Math.max(a, Math.min(n - 1, Math.floor(t1 / total * n)));
          put(a, it.z0);
          for (var k = a + 1; k <= b; k++) put(k, it.z0 + (it.z1 - it.z0) * Math.max(0, Math.min(1, (k / n * total - t0) / (it.dur || 1))));
          put(b, it.z1);
          zMin = Math.min(zMin, it.z0, it.z1); zMax = Math.max(zMax, it.z0, it.z1);
          if (it.kind !== 'print') return;
          if (!c || it.z1 < z - 0.02) { if (c) c.down = it.z1; climbs.push(c = { t0: t0, t1: t1, base: it.z1, top: it.z1, down: null }); }
          c.t1 = t1; if (it.z1 > c.top) c.top = it.z1;
          z = it.z1;
        });
      },
      done: function () {
        var drop = 0;
        climbs.forEach(function (q) { if (q.down == null) q.down = q.base; else drop = Math.max(drop, q.top - q.down); });
        return { lo: lo, hi: hi, first: first, last: last, zMin: zMin, zMax: zMax, climbs: climbs, drop: drop, total: total };
      }
    };
  }
  /** The climb under way at time t (or the last one begun). */
  function climbAt(tr, t) {
    var a = 0, b = tr.climbs.length - 1;
    while (a < b) { var m = (a + b + 1) >> 1; if (tr.climbs[m].t0 <= t + 1e-9) a = m; else b = m - 1; }
    return tr.climbs[a] || null;
  }

  return { buildBeads: buildBeads, heightTrace: heightTrace, climbAt: climbAt, strandStart: strandStart, nozzleShape: nozzleShape, SIDES: NP };
});
