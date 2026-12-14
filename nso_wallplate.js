/* nso_wallplate.js - Wall plate: a pegboard plate for Skådis-style hooks, made from a spec (headless, THREE-free).

   The panel is app-wallplate.js (the Wall mount card's Plate part); the test is tools/nso_wallplate_test.js; docs/WALL-PLATE.md.

   TWO ENTRY POINTS
     NSO_WallPlate.layout(spec)        synchronous, no kernel: the outline, every hole (on, off, or why it is out), every screw,
                                       the seams and tiles. The card's map draws this; make() builds from it.
     NSO_WallPlate.make(wasm, spec)    the solid(s), on the Manifold kernel (wasm = NSO_CSG.load()'s module, or the vendored
                                       one under node): { ok, parts: [{ label, soup }], info, text, warnings } or { ok:false, reason }.

   THE PIECE prints face down: the front face (the one you see on the wall) is z = 0, the back is z = thick; screw posts (a
   standoff off the wall, so hooks have room behind) stand from the back up to thick + standoff. Plan units are mm, y up,
   centred on the outline's box.

   BODY
     solid  the plate, full thickness.
     shell  a solid face `face` mm thick, and walls only behind it: a rim round every slot, round the outside and round every
            screw boss, `rim` mm thick, up to the full thickness. Pockets too narrow to print between walls are filled.
     open   no face: the same rims, and between them a honeycomb of ribs `rib` mm thick on a `cell` mm pitch, full thickness.

   HOLES are slots (a stadium `w` x `l`, long side up) on a grid (`px` across, `py` up) or staggered (every other row half a
   pitch over - Skådis is staggered 40 x 20). A slot is made only where it lies wholly inside the outline with `margin` to
   spare; `rows` / `cols` keep that many rows / columns from the middle out (blank = all); `off` lists slots turned off by
   key ("row,col"). A slot that a screw head would touch is left out (status 'screw').

   SCREWS: 'corners' (4, `inset` from the outline's box, walked in until they are on the plate), 'sides' (corners and the
   middle of each long side), 'none'; `extra` adds points, `off` drops the listed automatic ones (by their order, `ai`). Countersunk (90°) on the front face
   when `csink`. A screw always has a solid boss round it, whatever the body.

   MODULAR splits a plate bigger than the bed into tiles no bigger than `tileW` x `tileH`. Seams run down the middle of a
   column / row of slots where one is near, so a slot cut by a seam is half on each tile and whole again on the wall. Every
   tile gets its own screws (the screw rule, per tile) and is its own piece. */

(function (root) {
  'use strict';

  var SEG_MM = 0.6;          // arc chord length for outlines
  var SLOT_SEG = 24;         // segments round a slot end (per half circle: 12)
  var BEDS = { p1s: { w: 256, h: 256, label: 'P1S' }, a1mini: { w: 180, h: 180, label: 'A1 mini' } };
  var HOLE_PRESETS = {
    skadense: { label: 'Skadense', w: 5.1, l: 15.1, px: 10, py: 20, layout: 'grid' },
    skadis: { label: 'Skådis', w: 5.1, l: 15.1, px: 40, py: 20, layout: 'stagger' },
    dense: { label: 'Dense stagger', w: 5.1, l: 15.1, px: 20, py: 20, layout: 'stagger' }
  };

  function defaults() {
    return {
      shape: 'rect', w: 250, h: 220, corners: 'round', cornerR: 2, notchW: 100, notchH: 80, outline: null,
      thick: 5, edge: 'square', edgeR: 0.5,
      holes: { on: true, w: 5.1, l: 15.1, px: 10, py: 20, layout: 'grid', rows: null, cols: null, margin: 2, off: [] },
      screws: { mode: 'corners', d: 4.2, head: 8.5, csink: true, inset: 8, standoff: 0, postD: 11, extra: [], off: [] },
      body: 'solid', face: 1, rim: 1.7, cell: 9, rib: 1.2,
      modular: { on: false, bed: 'p1s', tileW: 246, tileH: 246 }
    };
  }

  function merge(spec) {
    var d = defaults(), s = spec || {};
    var out = JSON.parse(JSON.stringify(d));
    Object.keys(s).forEach(function (k) {
      if (s[k] && typeof s[k] === 'object' && !Array.isArray(s[k]) && d[k] && typeof d[k] === 'object') {
        Object.keys(s[k]).forEach(function (k2) { out[k][k2] = s[k][k2]; });
      } else if (s[k] !== undefined) out[k] = s[k];
    });
    return out;
  }

  function fmt(x) { var r = Math.round(x * 10) / 10; return String(r); }

  /* ------------------------------------------------------------------ polygons */

  function area2(p) { var a = 0; for (var i = 0; i < p.length; i++) { var u = p[i], v = p[(i + 1) % p.length]; a += u[0] * v[1] - v[0] * u[1]; } return a; }
  function ccw(p) { return area2(p) < 0 ? p.slice().reverse() : p; }
  function bbox(p) {
    var b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    p.forEach(function (q) { if (q[0] < b.x0) b.x0 = q[0]; if (q[0] > b.x1) b.x1 = q[0]; if (q[1] < b.y0) b.y0 = q[1]; if (q[1] > b.y1) b.y1 = q[1]; });
    return b;
  }
  /* Round every corner of a polygon by r (a tangent arc; a corner whose sides are too short gets the most they allow). */
  function roundPoly(pts, r) {
    if (!(r > 0)) return pts.slice();
    var n = pts.length, out = [];
    for (var i = 0; i < n; i++) {
      var P = pts[i], A = pts[(i + n - 1) % n], B = pts[(i + 1) % n];
      var ux = A[0] - P[0], uy = A[1] - P[1], la = Math.hypot(ux, uy);
      var vx = B[0] - P[0], vy = B[1] - P[1], lb = Math.hypot(vx, vy);
      if (la < 1e-9 || lb < 1e-9) { out.push(P); continue; }
      ux /= la; uy /= la; vx /= lb; vy /= lb;
      var cos = Math.max(-1, Math.min(1, ux * vx + uy * vy)), th = Math.acos(cos);
      if (th < 1e-3 || Math.PI - th < 1e-3) { out.push(P); continue; }
      var rr = r, t = rr / Math.tan(th / 2), tmax = 0.5 * Math.min(la, lb);
      if (t > tmax) { t = tmax; rr = t * Math.tan(th / 2); }
      var bx = ux + vx, by = uy + vy, bl = Math.hypot(bx, by); bx /= bl; by /= bl;
      var dc = rr / Math.sin(th / 2), cx = P[0] + bx * dc, cy = P[1] + by * dc;
      var p1 = [P[0] + ux * t, P[1] + uy * t], p2 = [P[0] + vx * t, P[1] + vy * t];
      var a1 = Math.atan2(p1[1] - cy, p1[0] - cx), a2 = Math.atan2(p2[1] - cy, p2[0] - cx), da = a2 - a1;
      while (da > Math.PI) da -= 2 * Math.PI;
      while (da < -Math.PI) da += 2 * Math.PI;
      var steps = Math.max(2, Math.ceil(Math.abs(da) * rr / SEG_MM));
      for (var k = 0; k <= steps; k++) { var a = a1 + da * k / steps; out.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]); }
    }
    return out;
  }
  function circlePts(cx, cy, r, n) { var o = []; for (var i = 0; i < n; i++) { var a = 2 * Math.PI * i / n; o.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } return o; }

  /* The outline, centred on its box, counter-clockwise. */
  function outlineOf(s) {
    var W = +s.w, H = +s.h, pts, r = s.corners === 'square' ? 0 : Math.max(0, +s.cornerR || 0);
    if (!(W > 0) || !(H > 0)) return { reason: 'the width and height must be more than 0' };
    if (s.shape === 'circle') {
      var n = Math.max(48, Math.ceil(Math.PI * W / SEG_MM));
      var o = []; for (var i = 0; i < n; i++) { var a = 2 * Math.PI * i / n; o.push([W / 2 * Math.cos(a), H / 2 * Math.sin(a)]); }
      return { pts: o };
    }
    if (s.shape === 'hex') {
      /* flat top and bottom: width W corner to corner, height W*sqrt(3)/2 */
      var R = W / 2, hx = [];
      for (var j = 0; j < 6; j++) { var b = Math.PI / 3 * j; hx.push([R * Math.cos(b), R * Math.sin(b)]); }
      return { pts: roundPoly(hx, r) };
    }
    if (s.shape === 'L') {
      var nw = Math.min(+s.notchW || 0, W - 1), nh = Math.min(+s.notchH || 0, H - 1);
      if (!(nw > 0) || !(nh > 0)) return { reason: 'the L needs a notch wider and taller than 0' };
      var L = [[-W / 2, -H / 2], [W / 2, -H / 2], [W / 2, H / 2 - nh], [W / 2 - nw, H / 2 - nh], [W / 2 - nw, H / 2], [-W / 2, H / 2]];
      return { pts: roundPoly(L, r) };
    }
    if (s.shape === 'outline') {
      var src = Array.isArray(s.outline) ? s.outline.filter(function (q) { return q && isFinite(q[0]) && isFinite(q[1]); }) : [];
      if (src.length < 3) return { reason: 'no outline loaded - import an SVG or DXF first' };
      var bb = bbox(src), sw = bb.x1 - bb.x0, sh = bb.y1 - bb.y0;
      if (!(sw > 1e-9) || !(sh > 1e-9)) return { reason: 'the imported outline is flat' };
      var k = W / sw, cx = (bb.x0 + bb.x1) / 2, cy = (bb.y0 + bb.y1) / 2;
      return { pts: ccw(src.map(function (q) { return [(q[0] - cx) * k, (q[1] - cy) * k]; })), scaledH: sh * k };
    }
    var rect = [[-W / 2, -H / 2], [W / 2, -H / 2], [W / 2, H / 2], [-W / 2, H / 2]];
    return { pts: roundPoly(rect, Math.min(r, W / 2, H / 2)) };
  }

  /* point in polygon (even-odd) and distance from a point to the polygon's edges */
  function pip(p, x, y) {
    var c = false;
    for (var i = 0, j = p.length - 1; i < p.length; j = i++) {
      var xi = p[i][0], yi = p[i][1], xj = p[j][0], yj = p[j][1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  }
  function edgeDist(p, x, y) {
    var best = Infinity;
    for (var i = 0, j = p.length - 1; i < p.length; j = i++) {
      var ax = p[j][0], ay = p[j][1], bx = p[i][0], by = p[i][1], dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
      var t = L2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)) : 0;
      var d = Math.hypot(x - ax - t * dx, y - ay - t * dy);
      if (d < best) best = d;
    }
    return best;
  }
  function insideBy(p, x, y, m) { return pip(p, x, y) && edgeDist(p, x, y) >= m - 1e-9; }

  function slotPts(cx, cy, w, l) {
    var r = w / 2, h = Math.max(0, l / 2 - r), o = [], n = SLOT_SEG / 2;
    for (var i = 0; i <= n; i++) { var a = Math.PI * i / n; o.push([cx + r * Math.cos(a), cy + h + r * Math.sin(a)]); }
    for (var j = 0; j <= n; j++) { var b = Math.PI + Math.PI * j / n; o.push([cx + r * Math.cos(b), cy - h + r * Math.sin(b)]); }
    return o;
  }
  /* distance from a point to a slot's outline (0 inside) */
  function slotDist(h, x, y, w, l) {
    var r = w / 2, hh = Math.max(0, l / 2 - r), dy = Math.max(Math.abs(y - h.y) - hh, 0);
    return Math.max(0, Math.hypot(x - h.x, dy) - r);
  }

  /* ------------------------------------------------------------------ layout */

  function screwSpots(poly, box, S, minM) {
    var spots = [], ins = Math.max(0, +S.inset || 0), cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2;
    if (S.mode === 'none') return spots;
    var corners = [[box.x0 + ins, box.y0 + ins], [box.x1 - ins, box.y0 + ins], [box.x1 - ins, box.y1 - ins], [box.x0 + ins, box.y1 - ins]];
    var c = corners.slice();
    if (S.mode === 'sides') {
      if (box.x1 - box.x0 >= box.y1 - box.y0) c.push([cx, box.y0 + ins], [cx, box.y1 - ins]);
      else c.push([box.x0 + ins, cy], [box.x1 - ins, cy]);
    }
    c.forEach(function (q) {
      /* walk in toward the middle until the head is on the plate */
      var x = q[0], y = q[1], dx = cx - x, dy = cy - y, L = Math.hypot(dx, dy) || 1, step = 0.5;
      dx /= L; dy /= L;
      for (var k = 0; k < 4000 && !insideBy(poly, x, y, minM); k++) { x += dx * step; y += dy * step; }
      if (insideBy(poly, x, y, minM)) spots.push([x, y]);
    });
    return spots;
  }

  /* Seam positions along one axis: n pieces no longer than max, each seam snapped to a slot centre line when one is near. */
  function seams(lo, hi, max, centres) {
    var len = hi - lo;
    if (!(max > 0) || len <= max + 1e-9) return [];
    var n = Math.ceil(len / max - 1e-9), out = [], prev = lo;
    for (var i = 1; i < n; i++) {
      var ideal = lo + len * i / n, best = ideal, bd = Infinity;
      centres.forEach(function (c) {
        var d = Math.abs(c - ideal);
        if (d < bd && c - prev <= max + 1e-9 && c > prev + 1 && hi - c <= max * (n - i) + 1e-9) { bd = d; best = c; }
      });
      if (bd > max * 0.25) best = ideal;
      if (best - prev > max + 1e-9) best = prev + max;
      out.push(best); prev = best;
    }
    return out;
  }

  function layout(specIn) {
    var s = merge(specIn), warnings = [];
    var ol = outlineOf(s);
    if (ol.reason) return { ok: false, reason: ol.reason, spec: s };
    var poly = ccw(ol.pts), box = bbox(poly), W = box.x1 - box.x0, H = box.y1 - box.y0;
    var T = +s.thick;
    if (!(T >= 1.5)) return { ok: false, reason: 'the plate must be at least 1.5 mm thick', spec: s };
    var Ho = s.holes, hw = +Ho.w, hl = Math.max(+Ho.l, hw), px = +Ho.px, py = +Ho.py, mg = Math.max(0, +Ho.margin || 0);
    var holes = [];
    if (Ho.on) {
      if (!(hw > 0.8) || !(hl > 0.8)) return { ok: false, reason: 'a slot must be at least 0.8 mm wide and long', spec: s };
      if (!(px > hw) || !(py > hl * 0.5)) return { ok: false, reason: 'the pitch is smaller than the slot - slots would run into each other', spec: s };
      var stag = Ho.layout === 'stagger';
      var nR = Math.ceil(H / py) + 2, nC = Math.ceil(W / px) + 2;
      for (var r = -nR; r <= nR; r++) {
        var y = r * py, odd = stag && (Math.abs(r) % 2 === 1);
        for (var c = -nC; c <= nC; c++) {
          var x = c * px + (odd ? px / 2 : 0);
          var pts = slotPts(x, y, hw, hl), inside = true;
          for (var q = 0; q < pts.length && inside; q++) if (!insideBy(poly, pts[q][0], pts[q][1], mg)) inside = false;
          if (inside) holes.push({ r: r, c: c, key: r + ',' + c, x: x, y: y, colKey: stag ? 2 * c + (odd ? 1 : 0) : c, status: 'on' });
        }
      }
      /* keep `rows` rows / `cols` columns from the middle out */
      var trim = function (field, want) {
        var vals = []; holes.forEach(function (h) { if (vals.indexOf(h[field]) < 0) vals.push(h[field]); });
        vals.sort(function (a, b) { return a - b; });
        var n = (want == null || want === '' || !isFinite(+want)) ? vals.length : Math.max(0, Math.min(vals.length, Math.round(+want)));
        var cut = vals.length - n, lo = Math.floor(cut / 2), keep = vals.slice(lo, lo + n);
        holes.forEach(function (h) { if (keep.indexOf(h[field]) < 0 && h.status === 'on') h.status = 'trimmed'; });
        return { total: vals.length, kept: n };
      };
      var rowsInfo = trim('r', Ho.rows), colsInfo = trim('colKey', Ho.cols);
      var off = {}; (Ho.off || []).forEach(function (k) { off[k] = true; });
      holes.forEach(function (h) { if (h.status === 'on' && off[h.key]) h.status = 'off'; });
    }

    /* tiles */
    var M = s.modular, tiles = [], seamX = [], seamY = [];
    var bed = BEDS[M.bed] || null;
    var tW = bed && M.bed !== 'custom' ? bed.w - 10 : +M.tileW, tH = bed && M.bed !== 'custom' ? bed.h - 10 : +M.tileH;
    if (M.on) {
      if (!(tW > 20) || !(tH > 20)) return { ok: false, reason: 'a tile must be more than 20 mm each way', spec: s };
      var colX = [], rowY = [];
      holes.forEach(function (h) { if (colX.indexOf(h.x) < 0) colX.push(h.x); if (rowY.indexOf(h.y) < 0) rowY.push(h.y); });
      seamX = seams(box.x0, box.x1, tW, colX.sort(function (a, b) { return a - b; }));
      seamY = seams(box.y0, box.y1, tH, rowY.sort(function (a, b) { return a - b; }));
      var xs = [box.x0].concat(seamX, [box.x1]), ys = [box.y0].concat(seamY, [box.y1]);
      for (var ty = 0; ty < ys.length - 1; ty++) for (var tx = 0; tx < xs.length - 1; tx++) {
        tiles.push({ i: tiles.length, x0: xs[tx], x1: xs[tx + 1], y0: ys[ty], y1: ys[ty + 1] });
      }
    } else {
      tiles.push({ i: 0, x0: box.x0, x1: box.x1, y0: box.y0, y1: box.y1 });
      if (bed && (W > bed.w || H > bed.h) && !(W <= bed.h && H <= bed.w)) warnings.push('bigger than the ' + bed.label + ' bed (' + bed.w + ' x ' + bed.h + ') - turn on Modular to split it');
    }

    /* screws: per tile when modular, else on the plate */
    var S = s.screws, sd = Math.max(1, +S.d || 0), head = S.csink ? Math.max(sd, +S.head || sd) : sd;
    var bossR = Math.max(head / 2, (+S.postD || 0) / 2) + 1.2;
    var screws = [];
    tiles.forEach(function (t) {
      var clip = M.on ? clipRect(poly, t) : poly;
      if (!clip || clip.length < 3) return;
      screwSpots(clip, { x0: t.x0, x1: t.x1, y0: t.y0, y1: t.y1 }, S, bossR + 0.4).forEach(function (q) { screws.push({ x: q[0], y: q[1], tile: t.i, src: 'auto' }); });
    });
    (S.extra || []).forEach(function (q) { if (q && isFinite(q[0]) && isFinite(q[1])) screws.push({ x: +q[0], y: +q[1], tile: tileAt(tiles, q[0], q[1]), src: 'extra' }); });
    var soff = {}; (S.off || []).forEach(function (i) { soff[i] = true; });
    var ai = 0;
    screws.forEach(function (sc, i) {
      sc.i = i;
      if (sc.src === 'auto') { sc.ai = ai++; sc.on = !soff[sc.ai]; } else { sc.ei = i - ai; sc.on = true; }
      if (sc.on && !insideBy(poly, sc.x, sc.y, bossR * 0.6)) { sc.on = false; sc.why = 'off the plate'; }
    });
    /* a slot that a screw boss would touch is left out */
    var gone = 0;
    holes.forEach(function (h) {
      if (h.status !== 'on') return;
      for (var i = 0; i < screws.length; i++) {
        var sc = screws[i];
        if (sc.on && slotDist(h, sc.x, sc.y, hw, hl) < bossR + (s.body === 'solid' ? 0.4 : +s.rim)) { h.status = 'screw'; gone++; break; }
      }
    });

    var live = holes.filter(function (h) { return h.status === 'on'; }).length;
    if (S.mode !== 'none' && !screws.some(function (x) { return x.on; })) warnings.push('no screw fits on the plate');
    if (+S.standoff > 0 && S.mode === 'none' && !(S.extra || []).length) warnings.push('a standoff needs screws - there are none, so there are no posts');
    if (s.body !== 'solid') {
      if (!(+s.rim >= 0.8)) return { ok: false, reason: 'a rim under 0.8 mm is two lines of a 0.4 nozzle at best - make it at least 0.8', spec: s };
      if (s.body === 'shell' && !(+s.face >= 0.6 && +s.face < T)) return { ok: false, reason: 'the face must be 0.6 mm or more and thinner than the plate', spec: s };
      if (s.body === 'open' && !(+s.cell > +s.rib + 1 && +s.rib >= 0.8)) return { ok: false, reason: 'the honeycomb needs ribs of 0.8 mm or more and cells bigger than the rib', spec: s };
    }

    return {
      ok: true, spec: s, poly: poly, box: box, size: { w: W, h: H }, scaledH: ol.scaledH || null,
      holes: holes, live: live, screwGone: gone, screws: screws, bossR: bossR, head: head,
      tiles: tiles, seamX: seamX, seamY: seamY, tileMax: M.on ? { w: tW, h: tH } : null,
      rows: Ho.on ? rowsInfo : null, cols: Ho.on ? colsInfo : null, warnings: warnings
    };
  }

  function tileAt(tiles, x, y) {
    for (var i = 0; i < tiles.length; i++) { var t = tiles[i]; if (x >= t.x0 && x <= t.x1 && y >= t.y0 && y <= t.y1) return t.i; }
    return 0;
  }
  /* Sutherland-Hodgman: a polygon clipped to an axis box (for screw spots on a tile; the solid uses the kernel) */
  function clipRect(p, t) {
    function clip(pts, inside, cut) {
      var out = [];
      for (var i = 0; i < pts.length; i++) {
        var a = pts[i], b = pts[(i + 1) % pts.length], ia = inside(a), ib = inside(b);
        if (ia) out.push(a);
        if (ia !== ib) out.push(cut(a, b));
      }
      return out;
    }
    var o = p;
    o = clip(o, function (q) { return q[0] >= t.x0; }, function (a, b) { var k = (t.x0 - a[0]) / (b[0] - a[0]); return [t.x0, a[1] + k * (b[1] - a[1])]; });
    o = clip(o, function (q) { return q[0] <= t.x1; }, function (a, b) { var k = (t.x1 - a[0]) / (b[0] - a[0]); return [t.x1, a[1] + k * (b[1] - a[1])]; });
    o = clip(o, function (q) { return q[1] >= t.y0; }, function (a, b) { var k = (t.y0 - a[1]) / (b[1] - a[1]); return [a[0] + k * (b[0] - a[0]), t.y0]; });
    o = clip(o, function (q) { return q[1] <= t.y1; }, function (a, b) { var k = (t.y1 - a[1]) / (b[1] - a[1]); return [a[0] + k * (b[0] - a[0]), t.y1]; });
    return o;
  }

  /* The kernel's mesh as a triangle soup. A triangle two of whose corners are the same point once written as floats (a sliver
     the booleans leave, sound by index) is dropped: its two other edges are each other's reverse, so the rest still closes. */
  function soupOf(mesh) {
    var np = mesh.numProp, V = mesh.vertProperties, Tv = mesh.triVerts, out = new Float32Array(Tv.length * 3), w = 0, f = new Float32Array(9);
    for (var t = 0; t < Tv.length; t += 3) {
      for (var c = 0; c < 3; c++) { var b = Tv[t + c] * np; f[c * 3] = V[b]; f[c * 3 + 1] = V[b + 1]; f[c * 3 + 2] = V[b + 2]; }
      var same = function (a, b2) { return f[a] === f[b2] && f[a + 1] === f[b2 + 1] && f[a + 2] === f[b2 + 2]; };
      if (same(0, 3) || same(3, 6) || same(0, 6)) continue;
      for (var j = 0; j < 9; j++) out[w++] = f[j];
    }
    return w === out.length ? out : out.slice(0, w);
  }

  /* ------------------------------------------------------------------ the solid */

  function make(wasm, specIn) {
    var L = layout(specIn);
    if (!L.ok) return L;
    if (!wasm || !wasm.CrossSection || !wasm.Manifold) return { ok: false, reason: 'the solid kernel (Manifold) is not loaded' };
    var s = L.spec, T = +s.thick, CS = wasm.CrossSection, MF = wasm.Manifold;
    var bin = [];
    function k(o) { if (o) bin.push(o); return o; }
    function free() { for (var i = bin.length - 1; i >= 0; i--) { try { bin[i].delete(); } catch (e) { /* freed */ } } bin.length = 0; }
    try {
      var plate = k(new CS([L.poly], 'Positive'));
      var hw = +s.holes.w, hl = Math.max(+s.holes.l, hw);
      var live = L.holes.filter(function (h) { return h.status === 'on'; });
      var slots = live.length ? k(CS.union(live.map(function (h) { return k(new CS([slotPts(h.x, h.y, hw, hl)], 'Positive')); }))) : null;
      var screws = L.screws.filter(function (x) { return x.on; });
      var sd = Math.max(1, +s.screws.d), hole = function (sc, r) { return k(k(CS.circle(r, 48)).translate([sc.x, sc.y])); };
      var screwHoles = screws.length ? k(CS.union(screws.map(function (sc) { return hole(sc, sd / 2); }))) : null;
      var bosses = screws.length ? k(CS.union(screws.map(function (sc) { return hole(sc, L.bossR); }))) : null;
      var edgeR = s.edge === 'round' ? Math.max(0, Math.min(+s.edgeR || 0, T / 3)) : 0;
      var parts = [], info = [], warnings = L.warnings.slice(), totalVol = 0;

      L.tiles.forEach(function (t) {
        var region = plate;
        if (s.modular.on) {
          var rect = k(CS.square([t.x1 - t.x0, t.y1 - t.y0], false).translate([t.x0, t.y0]));
          region = k(plate.intersect(rect));
          if (region.isEmpty()) return;
        }
        var solid = tileSolid(region, t);
        if (!solid) return;
        var soup = soupOf(solid.getMesh());
        var vol = solid.volume(), bb = solid.boundingBox();
        totalVol += vol;
        parts.push({ label: s.modular.on ? 'Wall tile' : 'Wall plate', soup: soup, tile: t.i, volume: vol,
          size: { x: bb.max[0] - bb.min[0], y: bb.max[1] - bb.min[1], z: bb.max[2] - bb.min[2] } });
      });

      /* One extrusion, then subtractions (a Manifold union of stacked slabs costs several times a subtraction):
           solid  the region less the cut-outs, full thickness
           shell  that, less the pockets between the walls from the face up
           open   the walls (rims, bosses, honeycomb) less the cut-outs, full thickness
         then the rounded front edge (thin rings taken off the bottom), the posts, the screw holes and countersinks. */
      function tileSolid(region, t) {
        var cuts = [];
        if (slots) cuts.push(slots);
        if (screwHoles) cuts.push(screwHoles);
        var cut = cuts.length ? k(CS.union(cuts)) : null;
        var walls = null, pockets = null;
        if (s.body !== 'solid') {
          var rimW = +s.rim, wl = [];
          wl.push(k(region.subtract(k(region.offset(-rimW, 'Round', 2, 32)))));           // round the outside (tile edges too)
          if (slots) wl.push(k(k(slots.offset(rimW, 'Round', 2, 32)).subtract(slots)));
          if (bosses) wl.push(bosses);
          if (s.body === 'open') wl.push(lattice(region));
          walls = k(k(CS.union(wl)).intersect(region));
          var cav = k(region.subtract(walls));
          if (cut) cav = k(cav.subtract(cut));
          /* pockets too narrow to print between walls are filled */
          var keep = cav.decompose().map(k).filter(function (c) {
            var core = k(c.offset(-0.7, 'Round', 2, 16));
            return !(core.isEmpty() || core.area() < 0.5);
          });
          pockets = keep.length ? k(CS.union(keep)) : null;
        }
        var faceT = s.body === 'shell' ? +s.face : 0;
        var base = s.body === 'open' ? (pockets ? k(region.subtract(pockets)) : region) : region;
        if (cut) base = k(base.subtract(cut));
        var solid = k(base.extrude(T));
        var takeOff = [];
        if (s.body === 'shell' && pockets) takeOff.push(k(k(pockets.extrude(T - faceT + 1)).translate([0, 0, faceT])));
        /* the rounded front edge: a quarter round of edgeR round the outside, in thin steps (the slot edges stay sharp - rounding
           a few hundred of them costs seconds a step for nothing you can see on the wall) */
        if (edgeR > 0) {
          var steps = 3;
          for (var i = 0; i < steps; i++) {
            var z0 = edgeR * i / steps, z1 = edgeR * (i + 1) / steps, zm = (z0 + z1) / 2;
            var d = edgeR - Math.sqrt(Math.max(0, edgeR * edgeR - (edgeR - zm) * (edgeR - zm)));
            if (d < 1e-3) continue;
            var ring = k(region.subtract(k(region.offset(-d, 'Round', 2, 32))));
            takeOff.push(k(k(ring.extrude(z1 - z0 + (i === 0 ? 1 : 0))).translate([0, 0, z0 - (i === 0 ? 1 : 0)])));
          }
        }
        /* one subtraction each: the rings only touch, and a union of touching slabs costs far more than four subtractions */
        takeOff.forEach(function (m) { solid = k(solid.subtract(m)); });
        /* posts behind, for a standoff */
        var so = Math.max(0, +s.screws.standoff || 0), pr = Math.max(sd / 2 + 1.2, (+s.screws.postD || 0) / 2);
        var mine = screws.filter(function (sc) { return !s.modular.on || sc.tile === t.i; });
        if (so > 0 && mine.length) solid = k(MF.union([solid].concat(mine.map(function (sc) { return k(k(MF.cylinder(so, pr, pr, 48)).translate([sc.x, sc.y, T])); }))));
        /* screw holes through the posts, and the countersink on the front face */
        /* one revolved profile per screw - the countersink cone and the hole are a single solid, so no two primitives meet
           on the hole's wall (where they would leave slivers) */
        var hr = L.head / 2, rh = sd / 2, top = T + so + 1, prof;
        if (s.screws.csink && hr > rh + 0.05) {
          var zt = Math.min(hr - rh, T - 0.8);
          var rTop = hr - zt;
          prof = rTop > rh + 1e-3 ? [[0, -1], [hr + 1, -1], [rTop, zt], [rh, zt], [rh, top], [0, top]] : [[0, -1], [hr + 1, -1], [rh, zt], [rh, top], [0, top]];
        } else prof = [[0, -1], [rh, -1], [rh, top], [0, top]];
        var tool = k(k(new CS([prof], 'Positive')).revolve(48));
        var sub = mine.map(function (sc) { return k(tool.translate([sc.x, sc.y, 0])); });
        if (sub.length) solid = k(solid.subtract(k(MF.union(sub))));
        if (solid.isEmpty()) return null;
        /* the booleans can leave zero-area slivers (sound by index, but two of their corners land on one float); simplify
           folds them away so the soup is closed edge for edge */
        solid = k(solid.simplify(1e-4));
        return solid;
      }

      function lattice(region) {
        var p = +s.cell, rib = +s.rib, a = (p - rib) / 2, R = 2 * a / Math.sqrt(3), b = region.bounds();
        var cells = [], dy = p * Math.sqrt(3) / 2, row = 0;
        for (var y = b.min[1] - p; y <= b.max[1] + p; y += dy, row++) {
          for (var x = b.min[0] - p + (row % 2 ? p / 2 : 0); x <= b.max[0] + p; x += p) {
            var hx = [];
            for (var j = 0; j < 6; j++) { var ang = Math.PI / 2 + Math.PI / 3 * j; hx.push([x + R * Math.cos(ang), y + R * Math.sin(ang)]); }
            cells.push(hx);
          }
        }
        var holesCS = k(new CS(cells, 'Positive'));
        return k(region.subtract(holesCS));
      }

      if (!parts.length) { free(); return { ok: false, reason: 'nothing was left to make - every tile came out empty' }; }
      var nOn = L.live, nScrew = screws.length;
      var text = (s.modular.on ? parts.length + ' tiles' : fmt(L.size.w) + ' x ' + fmt(L.size.h) + ' mm') + ', ' + s.body +
        ', ' + nOn + ' slot' + (nOn === 1 ? '' : 's') + ', ' + nScrew + ' screw' + (nScrew === 1 ? '' : 's') + ', ' + fmt(totalVol / 1000) + ' cm³';
      if (L.screwGone) warnings.push(L.screwGone + ' slot' + (L.screwGone === 1 ? '' : 's') + ' left out to make room for the screws');
      free();
      return { ok: true, parts: parts, info: { slots: nOn, screws: nScrew, tiles: parts.length, volume: totalVol, size: L.size }, text: text, warnings: warnings, layout: L };
    } catch (err) {
      free();
      if (typeof process !== 'undefined' && process.env && process.env.WP_DEBUG) console.error(err); return { ok: false, reason: 'the kernel failed: ' + (err && err.message ? err.message : String(err)) };
    }
  }

  /* ------------------------------------------------------------------ imports */

  /* DXF: the closed LWPOLYLINEs (bulges followed as arcs) and POLYLINEs; the biggest one is the outline. */
  function fromDXF(text) {
    var lines = String(text || '').split(/\r?\n/), pairs = [];
    for (var i = 0; i + 1 < lines.length; i += 2) pairs.push([lines[i].trim(), lines[i + 1].trim()]);
    var loops = [], cur = null;
    function close() { if (cur && cur.pts.length >= 3) loops.push(bulged(cur.pts)); cur = null; }
    for (var j = 0; j < pairs.length; j++) {
      var c = pairs[j][0], v = pairs[j][1];
      if (c === '0') {
        if (cur && cur.kind === 'lw') close();
        if (v === 'LWPOLYLINE') cur = { kind: 'lw', pts: [] };
        else if (v === 'POLYLINE') cur = { kind: 'pl', pts: [] };
        else if (v === 'VERTEX' && cur && cur.kind === 'pl') cur.pts.push([NaN, NaN, 0]);
        else if (v === 'SEQEND' && cur && cur.kind === 'pl') close();
        else if (cur && cur.kind === 'pl' && v !== 'VERTEX') close();
        continue;
      }
      if (!cur) continue;
      if (c === '10') cur.pts.push([parseFloat(v), NaN, 0]);
      else if (c === '20' && cur.pts.length) cur.pts[cur.pts.length - 1][1] = parseFloat(v);
      else if (c === '42' && cur.pts.length) cur.pts[cur.pts.length - 1][2] = parseFloat(v) || 0;
    }
    close();
    loops = loops.map(function (l) { return l.filter(function (q) { return isFinite(q[0]) && isFinite(q[1]); }); }).filter(function (l) { return l.length >= 3; });
    return pickBiggest(loops, 'no closed polyline in the DXF (draw the outline as one closed polyline)');
  }
  function bulged(pts) {
    var out = [];
    for (var i = 0; i < pts.length; i++) {
      var a = pts[i], b = pts[(i + 1) % pts.length], bu = a[2] || 0;
      out.push([a[0], a[1]]);
      if (Math.abs(bu) > 1e-9 && isFinite(b[0])) {
        var th = 4 * Math.atan(bu), dx = b[0] - a[0], dy = b[1] - a[1], ch = Math.hypot(dx, dy);
        if (ch < 1e-9) continue;
        var r = ch / (2 * Math.sin(th / 2)), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, h = r * Math.cos(th / 2);
        var nx = -dy / ch, ny = dx / ch, cx = mx + nx * h, cy = my + ny * h;
        var a0 = Math.atan2(a[1] - cy, a[0] - cx), n = Math.max(2, Math.ceil(Math.abs(th * r) / SEG_MM));
        for (var k = 1; k < n; k++) { var an = a0 + th * k / n; out.push([cx + Math.abs(r) * Math.cos(an) * Math.sign(r), cy + Math.abs(r) * Math.sin(an) * Math.sign(r)]); }
      }
    }
    return out;
  }
  function pickBiggest(loops, why) {
    if (!loops.length) return { ok: false, reason: why };
    var best = null, ba = 0;
    loops.forEach(function (l) { var a = Math.abs(area2(l)); if (a > ba) { ba = a; best = l; } });
    if (!best || ba < 1e-6) return { ok: false, reason: 'the outline has no area' };
    var b = bbox(best);
    return { ok: true, outline: ccw(best), size: { w: b.x1 - b.x0, h: b.y1 - b.y0 }, loops: loops.length };
  }
  /* SVG loops arrive already sampled (the app samples them with the browser's own path geometry); y is flipped (SVG y is down). */
  function fromLoops(loops) {
    var ls = (loops || []).map(function (l) { return l.map(function (q) { return [q[0], -q[1]]; }); }).filter(function (l) { return l.length >= 3; });
    return pickBiggest(ls, 'no closed shape in the SVG');
  }

  var api = {
    defaults: defaults, merge: merge, layout: layout, make: make, fromDXF: fromDXF, fromLoops: fromLoops,
    BEDS: BEDS, HOLE_PRESETS: HOLE_PRESETS, slotPts: slotPts, fmt: fmt
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.NSO_WallPlate = api;
})(typeof window !== 'undefined' ? window : globalThis);
