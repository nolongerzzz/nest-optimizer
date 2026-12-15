/* nso_wallpattern.js - a wall plate's PATTERN: the numbers anything that hangs on it, or carries it, has to match. Headless,
   THREE-free, no kernel.

   The Wall mount card keeps a library of plates and LOCKS one (app-wallmount.js): that plate's pattern is what the strips
   fit themselves to and what hang-on parts are made against. A pattern comes from one of two places:

     NSO_WallPattern.fromLayout(L)     the Plate part's own layout (NSO_WallPlate.layout(spec)) - exact, it is the drawing
     NSO_WallPattern.measure(soup)     a plate that already exists, as a triangle soup (a .3mf through nso-3mf-read.js):
                                       MEASURED off the mesh, so a printed plate's real slot size is what gets locked

   A PATTERN, mm, AS THE PLATE PART DRAWS IT - the plate lying face down, looked at from above, which is how
   nso_wallplate.js makes it (plan x, y = mesh x, y; on the wall, from the front, left and right are the other way round) -
   origin at the plate's middle, slots standing up (long way along y):
     { w, h, thick,                       the plate
       slot: { w, l, round },             the slot's narrow width and its length; round = its ends are half circles
       collar,                            a shell plate's wall round each slot, behind the face (0 = solid behind the slot)
       px, py, layout,                    slot pitch across and up; 'grid' | 'stagger' (odd rows half a pitch over) | 'free'
       slots: [[x, y], ...],              every slot's middle
       screws: [[x, y], ...], screwD,     the screw holes and their bore (the narrowest it gets: under the countersink)
       inset, rows, across,               screw to side edge; top screws to bottom screws; left to right
       standoff, postD,                   posts behind the plate, 0 if none
       source: 'card' | 'measured', notes: [...] }

   HOW measure() READS A MESH
     1. the plate's thickness runs along the box's shortest side; the other two are turned to x and y
     2. the plate proper is the span the RIM occupies (vertices within 1.5 mm of the outline box) - posts on the back reach
        further and are the standoff; the side with the posts is the back
     3. the mesh is cut at five heights through that span. A hole that goes right through shows in all five (a countersink,
        a shell's hollow or its honeycomb do not); its size is the SMALLEST it is at any height - a slot's collar or a
        countersink's cone are wider and lose. Round holes are screws, the rest slots.
     4. the commonest slot size is the pattern's; pitches are the commonest steps between neighbours; rows that sit half a
        pitch over make it a stagger

   toSpec(pattern) turns a pattern back into a Plate part spec, and says whether that spec's own layout puts every slot
   where the pattern has it (`exact`) - so a measured plate can be opened in the card and remade. */

(function (root) {
  'use strict';

  function r3(x) { return Math.round(x * 1000) / 1000; }
  function r2(x) { return Math.round(x * 100) / 100; }
  function fmt(x) { return String(Math.round(x * 100) / 100); }

  /* the commonest value of a list, to `tol` */
  function mode(vals, tol) {
    if (!vals.length) return null;
    var best = null, bestN = 0;
    for (var i = 0; i < vals.length; i++) {
      var n = 0, sum = 0;
      for (var j = 0; j < vals.length; j++) if (Math.abs(vals[j] - vals[i]) <= tol) { n++; sum += vals[j]; }
      if (n > bestN) { bestN = n; best = sum / n; }
    }
    return best;
  }

  /* The closed loops where the plane t = z cuts the soup (P = [u0, v0, t0, u1, ...] triangles). */
  function loopsAt(P, z) {
    var segs = [], q = function (a) { return Math.round(a * 2000); };
    for (var i = 0; i < P.length; i += 9) {
      var pts = [];
      for (var k = 0; k < 3; k++) {
        var a = i + k * 3, b = i + ((k + 1) % 3) * 3, za = P[a + 2] - z, zb = P[b + 2] - z;
        if ((za < 0) !== (zb < 0)) { var u = za / (za - zb); pts.push(P[a] + u * (P[b] - P[a]), P[a + 1] + u * (P[b + 1] - P[a + 1])); }
      }
      if (pts.length === 4 && (q(pts[0]) !== q(pts[2]) || q(pts[1]) !== q(pts[3]))) segs.push(pts);
    }
    var at = new Map(), key = function (x, y) { return q(x) + ',' + q(y); };
    var add = function (k, i2) { var l = at.get(k); if (l) l.push(i2); else at.set(k, [i2]); };
    segs.forEach(function (s, i2) { add(key(s[0], s[1]), i2); add(key(s[2], s[3]), i2); });
    var used = new Uint8Array(segs.length), out = [];
    for (var s0 = 0; s0 < segs.length; s0++) {
      if (used[s0]) continue;
      used[s0] = 1;
      var loop = [[segs[s0][0], segs[s0][1]], [segs[s0][2], segs[s0][3]]], guard = 0;
      while (guard++ < 200000) {
        var cur = loop[loop.length - 1], list = at.get(key(cur[0], cur[1])) || [], nx = -1;
        for (var m = 0; m < list.length; m++) if (!used[list[m]]) { nx = list[m]; break; }
        if (nx < 0) break;
        used[nx] = 1;
        var sg = segs[nx], first = key(sg[0], sg[1]) === key(cur[0], cur[1]);
        loop.push(first ? [sg[2], sg[3]] : [sg[0], sg[1]]);
      }
      var x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      loop.forEach(function (p) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; });
      var cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rmin = Infinity, rmax = 0;
      loop.forEach(function (p) { var d = Math.hypot(p[0] - cx, p[1] - cy); if (d < rmin) rmin = d; if (d > rmax) rmax = d; });
      var area = 0;
      for (var ai = 0; ai < loop.length; ai++) { var pa = loop[ai], pb = loop[(ai + 1) % loop.length]; area += pa[0] * pb[1] - pb[0] * pa[1]; }
      out.push({ w: x1 - x0, h: y1 - y0, cx: cx, cy: cy, n: loop.length, area: Math.abs(area) / 2, round: rmax - rmin < 0.12 && loop.length >= 8 });
    }
    return out;
  }

  /* Pitches and layout from the slots' middles. */
  function grid(slots) {
    var ys = [];
    slots.forEach(function (s) { if (!ys.some(function (y) { return Math.abs(y - s[1]) < 0.05; })) ys.push(s[1]); });
    ys.sort(function (a, b) { return a - b; });
    var rows = ys.map(function (y) { return slots.filter(function (s) { return Math.abs(s[1] - y) < 0.05; }).map(function (s) { return s[0]; }).sort(function (a, b) { return a - b; }); });
    var dy = [], dx = [];
    for (var i = 1; i < ys.length; i++) dy.push(ys[i] - ys[i - 1]);
    rows.forEach(function (r) { for (var j = 1; j < r.length; j++) dx.push(r[j] - r[j - 1]); });
    var py = mode(dy, 0.05), px = mode(dx, 0.05), layout = 'free';
    if (px && (py || rows.length === 1)) {
      /* every slot on c * px, or on c * px with odd rows half a pitch over - counted from the plate's middle, as the card does */
      var on = function (v, step, shift) { var k = (v - shift) / step; return Math.abs(k - Math.round(k)) * step < 0.06; };
      var isGrid = true, isStag = true;
      slots.forEach(function (s) {
        var r = py ? Math.round(s[1] / py) : 0, odd = Math.abs(r) % 2 === 1;
        if (py && !on(s[1], py, 0)) { isGrid = false; isStag = false; }
        if (!on(s[0], px, 0)) isGrid = false;
        if (!on(s[0], px, odd ? px / 2 : 0)) isStag = false;
      });
      layout = isGrid ? 'grid' : isStag ? 'stagger' : 'free';
      if (layout === 'free' && rows.length > 1) {
        /* a stagger read row by row has px = the step inside a row; nothing more to try */
      }
    }
    return { px: px ? r3(px) : null, py: py ? r3(py) : null, layout: layout, nRows: ys.length, nCols: rows.reduce(function (m, r) { return Math.max(m, r.length); }, 0) };
  }

  function finish(p) {
    var g = grid(p.slots);
    p.px = g.px; p.py = g.py; p.layout = g.layout; p.nRows = g.nRows;
    if (p.screws.length) {
      var xs = p.screws.map(function (s) { return s[0]; }), ys = p.screws.map(function (s) { return s[1]; });
      p.across = r3(Math.max.apply(null, xs) - Math.min.apply(null, xs));
      p.rows = r3(Math.max.apply(null, ys) - Math.min.apply(null, ys));
      p.inset = r3(Math.min(p.w / 2 - Math.max.apply(null, xs), Math.min.apply(null, xs) + p.w / 2));
      p.insetY = r3(Math.min(p.h / 2 - Math.max.apply(null, ys), Math.min.apply(null, ys) + p.h / 2));
    } else { p.across = 0; p.rows = 0; p.inset = 0; p.insetY = 0; }
    return p;
  }

  /* ------------------------------------------------------------------ from the card */

  function fromLayout(L) {
    if (!L || !L.ok) return { ok: false, reason: L && L.reason ? L.reason : 'there is no plate to read' };
    var s = L.spec, tile = L.tiles && L.tiles.length > 1 ? L.tiles[0] : null, notes = [];
    if (tile) notes.push('a modular plate: the pattern is its first tile');
    var x0 = tile ? tile.x0 : L.box ? L.box.x0 : -L.size.w / 2, x1 = tile ? tile.x1 : L.box ? L.box.x1 : L.size.w / 2;
    var y0 = tile ? tile.y0 : L.box ? L.box.y0 : -L.size.h / 2, y1 = tile ? tile.y1 : L.box ? L.box.y1 : L.size.h / 2;
    var cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, inTile = function (q) { return !tile || (q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1); };
    var slots = L.holes.filter(function (h) { return h.status === 'on' && inTile(h); }).map(function (h) { return [r3(h.x - cx), r3(h.y - cy)]; });
    var screws = L.screws.filter(function (q) { return q.on && (!tile || q.tile === tile.i); }).map(function (q) { return [r3(q.x - cx), r3(q.y - cy)]; });
    if (s.shape && s.shape !== 'rect') notes.push('not a rectangle: w and h are its outline box');
    return { ok: true, pattern: finish({
      w: r3(x1 - x0), h: r3(y1 - y0), thick: +s.thick, slot: { w: +s.holes.w, l: Math.max(+s.holes.l, +s.holes.w), round: true }, slots: slots,
      collar: s.body && s.body !== 'solid' ? +s.rim : 0,
      screws: screws, screwD: screws.length ? +s.screws.d : 0, standoff: screws.length ? Math.max(0, +s.screws.standoff || 0) : 0,
      postD: screws.length && +s.screws.standoff > 0 ? +s.screws.postD : 0, source: 'card', notes: notes }) };
  }

  /* ------------------------------------------------------------------ from a mesh */

  function measure(soup) {
    if (!soup || soup.length < 36) return { ok: false, reason: 'the file has no mesh in it' };
    var lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], i, k;
    for (i = 0; i < soup.length; i += 3) for (k = 0; k < 3; k++) { if (soup[i + k] < lo[k]) lo[k] = soup[i + k]; if (soup[i + k] > hi[k]) hi[k] = soup[i + k]; }
    var ext = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]], t = ext[0] <= ext[1] && ext[0] <= ext[2] ? 0 : ext[1] <= ext[2] ? 1 : 2;
    var a = (t + 1) % 3, b = (t + 2) % 3;
    if (!(ext[t] < 0.35 * Math.min(ext[a], ext[b]))) return { ok: false, reason: 'that does not look like a plate - it is ' + fmt(ext[0]) + ' x ' + fmt(ext[1]) + ' x ' + fmt(ext[2]) + ' mm' };
    /* (u, v, t): the plate in u-v, thickness along t; a cyclic turn, so nothing is mirrored yet */
    var P = new Float64Array(soup.length);
    for (i = 0; i < soup.length; i += 3) { P[i] = soup[i + a]; P[i + 1] = soup[i + b]; P[i + 2] = soup[i + t]; }
    var W = ext[a], H = ext[b], uc = (lo[a] + hi[a]) / 2, vc = (lo[b] + hi[b]) / 2;
    /* the rim: where the plate proper starts and stops along t */
    var t0 = Infinity, t1 = -Infinity;
    for (i = 0; i < P.length; i += 3) {
      if (Math.min(P[i] - lo[a], hi[a] - P[i], P[i + 1] - lo[b], hi[b] - P[i + 1]) > 1.5) continue;
      if (P[i + 2] < t0) t0 = P[i + 2]; if (P[i + 2] > t1) t1 = P[i + 2];
    }
    var thick = t1 - t0;
    if (!(thick > 0.8)) return { ok: false, reason: 'the plate\'s edge could not be found' };
    var above = hi[t] - t1, below = t0 - lo[t], notes = [], backUp = null;
    if (above > below + 0.2) backUp = true; else if (below > above + 0.2) backUp = false;
    var standoff = backUp === null ? 0 : Math.max(above, below);
    if (backUp === null) notes.push('no posts on either side: front and back cannot be told apart, so left and right may be swapped');

    var fr = [0.12, 0.3, 0.5, 0.7, 0.88], small = 0.35 * Math.min(W, H), found = [];
    fr.forEach(function (f, si) {
      loopsAt(P, t0 + thick * f).forEach(function (L) {
        if (Math.max(L.w, L.h) > small || Math.min(L.w, L.h) < 0.6) return;
        var hit = null;
        for (var j = 0; j < found.length && !hit; j++) if (Math.abs(found[j].cx - L.cx) < 0.15 && Math.abs(found[j].cy - L.cy) < 0.15) hit = found[j];
        if (!hit) { hit = { cx: L.cx, cy: L.cy, seen: {}, w: Infinity, h: Infinity, round: false, big: 0, fill: 1 }; found.push(hit); }
        hit.seen[si] = true;
        if (Math.min(L.w, L.h) > hit.big) hit.big = Math.min(L.w, L.h);
        if (L.w * L.h < hit.w * hit.h) { hit.w = L.w; hit.h = L.h; hit.round = L.round && Math.abs(L.w - L.h) < 0.15; hit.fill = L.area / (L.w * L.h); }
      });
    });
    var through = found.filter(function (h) { return Object.keys(h.seen).length === fr.length; });
    if (!through.length) return { ok: false, reason: 'no hole goes right through this plate' };
    var roundHoles = through.filter(function (h) { return h.round; }), slotHoles = through.filter(function (h) { return !h.round; });
    /* posts' diameter: the round loops on the back, past the plate */
    var postD = 0;
    if (standoff > 0.4) {
      var zp = backUp ? t1 + standoff * 0.5 : t0 - standoff * 0.5, ds = [];
      loopsAt(P, zp).forEach(function (L) { if (L.round) ds.push(Math.max(L.w, L.h)); });
      if (ds.length) postD = r2(Math.max.apply(null, ds));
    }
    /* as the Plate part draws it - face down, from above: a mesh lying back down is looked at from below, which swaps
       left and right */
    var sx = backUp === false ? -1 : 1;
    var slotsUV = slotHoles.map(function (h) { return { x: sx * (h.cx - uc), y: h.cy - vc, w: h.w, h: h.h, fill: h.fill, wall: (h.big - Math.min(h.w, h.h)) / 2 }; });
    var screwsUV = roundHoles.map(function (h) { return { x: sx * (h.cx - uc), y: h.cy - vc, d: (h.w + h.h) / 2 }; });
    /* slots stand up: if most lie on their sides, turn the plate a quarter */
    var lying = slotsUV.filter(function (s) { return s.w > s.h + 0.2; }).length;
    if (lying > slotsUV.length / 2) {
      var turn = function (s) { var x = -s.y, y = s.x; s.x = x; s.y = y; if (s.w !== undefined) { var q = s.w; s.w = s.h; s.h = q; } };
      slotsUV.forEach(turn); screwsUV.forEach(turn);
      var q2 = W; W = H; H = q2;
      notes.push('the plate was lying on its side: turned so the slots stand up');
    }
    var sw = mode(slotsUV.map(function (s) { return s.w; }), 0.03), sl = mode(slotsUV.map(function (s) { return s.h; }), 0.03);
    var main = slotsUV.filter(function (s) { return Math.abs(s.w - sw) < 0.08 && Math.abs(s.h - sl) < 0.08; });
    if (main.length < slotsUV.length) notes.push((slotsUV.length - main.length) + ' other opening' + (slotsUV.length - main.length === 1 ? '' : 's') + ' of another size left out');
    var sd = mode(screwsUV.map(function (s) { return s.d; }), 0.05);
    var pattern = finish({
      w: r2(W), h: r2(H), thick: r2(thick), slot: main.length ? { w: r2(sw), l: r2(sl), round: mode(main.map(function (s) { return s.fill; }), 0.02) < 0.97 } : null,
      collar: (function () { var c = main.length ? mode(main.map(function (s) { return s.wall; }), 0.05) : 0; return c > 0.3 ? r2(c) : 0; })(),
      slots: main.map(function (s) { return [r3(s.x), r3(s.y)]; }).sort(function (p, q3) { return p[1] - q3[1] || p[0] - q3[0]; }),
      screws: screwsUV.map(function (s) { return [r3(s.x), r3(s.y)]; }).sort(function (p, q3) { return p[1] - q3[1] || p[0] - q3[0]; }),
      screwD: sd ? r2(sd) : 0, standoff: r2(standoff), postD: postD, source: 'measured', notes: notes });
    if (!pattern.slots.length) return { ok: false, reason: 'no slots were found - only ' + roundHoles.length + ' round hole' + (roundHoles.length === 1 ? '' : 's') };
    return { ok: true, pattern: pattern };
  }

  /* ------------------------------------------------------------------ words, and back to a card spec */

  function describe(p) {
    if (!p) return '';
    var s = fmt(p.w) + ' x ' + fmt(p.h) + ' x ' + fmt(p.thick) + ' mm';
    if (p.slot) s += ', ' + p.slots.length + ' slots ' + fmt(p.slot.w) + ' x ' + fmt(p.slot.l) +
      (p.px && p.py ? ' every ' + fmt(p.px) + ' across and ' + fmt(p.py) + ' up' + (p.layout === 'stagger' ? ', staggered' : p.layout === 'free' ? ', not on one grid' : '') : '');
    if (p.screws.length) s += ', ' + p.screws.length + ' screws Ø' + fmt(p.screwD) + ' ' + fmt(p.across) + ' x ' + fmt(p.rows) + ' apart (' + fmt(p.inset) + ' in)';
    if (p.standoff > 0) s += ', ' + fmt(p.standoff) + ' mm posts';
    if (p.collar > 0) s += ', hollow behind a ' + fmt(p.collar) + ' mm wall round each slot';
    return s;
  }

  /* A Plate part spec for a pattern. With `WP` (NSO_WallPlate) the spec's own layout is checked against the pattern:
     exact = every slot of the pattern is a slot of the spec and the other way round. The body (solid / shell) is not in a
     pattern; the spec leaves the card's default. */
  function toSpec(p, WP) {
    if (!p || !p.slot || !p.px || !p.py || p.layout === 'free') return { ok: false, reason: 'the slots are not on one grid, so the card cannot remake this plate' };
    var four = p.screws.length === 4 && Math.abs(p.inset - p.insetY) < 0.05;
    var spec = { shape: 'rect', w: p.w, h: p.h, thick: p.thick,
      holes: { on: true, w: p.slot.w, l: p.slot.l, px: p.px, py: p.py, layout: p.layout, rows: null, cols: null, off: [] },
      screws: four ? { mode: 'corners', d: p.screwD, inset: p.inset, standoff: p.standoff, postD: p.postD || 11, off: [], extra: [] } : { mode: 'none', standoff: 0, off: [], extra: [] } };
    var exact = null, why = four || !p.screws.length ? '' : 'the screws are not four at the corners';
    if (WP && WP.layout) {
      var key = function (x, y) { return Math.round(x * 20) + ',' + Math.round(y * 20); }, want = {};
      p.slots.forEach(function (s) { want[key(s[0], s[1])] = true; });
      var L = WP.layout(spec);
      if (!L.ok) return { ok: false, reason: L.reason };
      var off = [], missing = 0, have = {};
      L.holes.forEach(function (h) { if (h.status !== 'on') return; var kk = key(h.x, h.y); if (want[kk]) have[kk] = true; else off.push(h.key); });
      Object.keys(want).forEach(function (kk) { if (!have[kk]) missing++; });
      spec.holes.off = off;
      exact = missing === 0 && !why;
      if (missing) why = missing + ' of its slots are where the card would not put one';
    }
    return { ok: true, spec: spec, exact: exact, why: why };
  }

  var api = { measure: measure, fromLayout: fromLayout, describe: describe, toSpec: toSpec, grid: grid, loopsAt: loopsAt, fmt: fmt };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.NSO_WallPattern = api;
})(typeof window !== 'undefined' ? window : globalThis);
