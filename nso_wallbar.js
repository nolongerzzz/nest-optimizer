/* nso_wallbar.js - the wall BAR: a block that velcros to the wall behind a pegboard plate, between the strips, deep enough
   to fill the gap behind the plate. Made to a plate's PATTERN (nso_wallpattern.js) and to the Hook part's fit
   (nso_wallhook.js). Headless, THREE-free. The panel is app-wallbar.js (the Wall mount card's Bar part); the test is
   tools/nso_wallbar_test.js; docs/WALL-BAR.md.

     NSO_WallBar.plan(spec, pattern, hookSpec)          no kernel: the band, the slots it covers, the tabs, the pockets
     NSO_WallBar.make(wasm, spec, pattern, hookSpec)    the solids: { ok, parts: [{ label, kind, soup, size, volume, origin,
                                                        shift, tabs }], info, text, warnings } or { ok:false, reason }

   WHAT IT IS FOR. A plate is screwed to its strips at the corners. Something heavy hung in the middle of it - a cradle -
   pulls the plate's top forward and pushes its bottom back, and a shell plate bends. A bar behind the plate's TOP with
   TABS holds the top: each tab comes forward out of the bar, through a slot of the plate, and turns UP in front of the
   face, over the slot's top end - the Hook part's neck and tab, turned the other way round, so the plate hangs on the bar
   the way a hook hangs on the plate. A bar behind the plate's BOTTOM, without tabs - a BACKER - takes the push.

   Both fill the gap: the bar's front sits 0.2 mm behind the plate's back, so pushed, the plate lands on it. Behind every
   other slot it covers there is a POCKET, as deep as a hook's tab and as far down as a hook's catch reaches, so any hook
   (a cradle's too) still goes in and drops; the screw posts get a hole.

   PUTTING A PLATE ON A TAB BAR: velcro the bar to the wall. Hold the plate `catch` mm (5.5) higher than it will hang, push
   it back over the tabs - they go through their slots - and let it drop: the slots' top ends come down on the tabs, the
   catches rise in front of the face. Then the corner screws.

   COORDINATES are the pattern's (the plate as the Plate part draws it: face down, looked at from above, which is the wall
   view left for right): x, y the plate's, centred; z = 0 the plate's FRONT face, z = thick its back, +z towards the wall.
   The bar is x0..x1 (its length, centred on cx), y0..y1 (its band), z from thick + 0.2 to thick + 0.2 + depth.
   `tabs` lists the slots that get a tab by their x IN THE WALL VIEW (that is, -x here), rounded to 0.1; null = every slot
   that can take one. Make 'pair' adds a second bar with the tabs mirrored, for the plate on the other side of the box.

   PRINTS on its back (the velcro side, flat on the bed): the pockets open upward, the tabs stand up; each catch sticks out
   `catch` mm sideways at the top of its tab - give it a little support (it is behind the plate's face, under the box). */

(function (root) {
  'use strict';

  var BACK = 0.2;      // between the plate's back and the bar's front

  function WHm() { return typeof NSO_WallHook !== 'undefined' ? NSO_WallHook : (typeof require === 'function' ? require('./nso_wallhook.js') : null); }
  function defaults() {
    return { at: 'top', inset: 0, high: 40, len: 0, depth: 0, tabs: null, tab: true, make: 'one', pocketFit: 0.5, stripD: 16, stripW: 40, bed: 256 };
  }
  function merge(spec) {
    var d = defaults(), s = spec || {};
    Object.keys(s).forEach(function (k) { if (s[k] !== undefined && k in d) d[k] = k === 'tabs' && s[k] ? s[k].slice() : s[k]; });
    return d;
  }
  function fmt(x) { return String(Math.round(x * 100) / 100); }
  function key(xWall) { return Math.round(xWall * 10) / 10; }

  function plan(specIn, pattern, hookSpec) {
    var s = merge(specIn), WH = WHm(), warnings = [];
    var no = function (why) { return { ok: false, reason: why, spec: s }; };
    if (!WH) return no('the hook engine (nso_wallhook.js) is not loaded');
    if (!pattern) return no('no plate to fit - lock a plate, or set the Plate part');
    var H = WH.plan(Object.assign({}, hookSpec || {}, { twoSlot: false, reach: 10, tip: 0 }), pattern);
    if (!H.ok) return no(H.reason);
    var p = pattern, T = +p.thick, W = +p.w, Hh = +p.h, sw = +p.slot.w, sl = +p.slot.l;
    var stand = +p.standoff > 0 ? +p.standoff : 0;
    var depth = +s.depth > 0 ? +s.depth : +s.stripD + stand - BACK;
    var len = +s.len > 0 ? +s.len : W - +s.stripW - 1;
    var high = +s.high, inset = +s.inset || 0, pf = Math.max(0, +s.pocketFit || 0);
    var gs = H.grip - T, tabT = +H.spec.tab, katch = +H.spec.catch, seat = H.seat, neck = H.neck, blade = H.blade;
    var pocketD = tabT + gs + 0.8;
    if (!(high >= 15)) return no('the bar must be 15 mm or more high');
    if (!(len >= 30)) return no('the bar must be 30 mm or more long');
    if (len > W + 1e-9) return no('the bar is longer than the plate (' + fmt(W) + ' mm)');
    if (!(depth >= pocketD + 3)) return no('the bar must be ' + fmt(pocketD + 3) + ' mm or more deep: its pockets are ' + fmt(pocketD) + ' deep');
    if (inset < 0 || inset + high > Hh + 1e-9) return no('the bar must lie on the plate: Inset and High together are ' + fmt(Hh) + ' mm at most');
    var y1 = s.at === 'bottom' ? -Hh / 2 + inset + high : Hh / 2 - inset, y0 = y1 - high;
    var x0 = -len / 2, x1 = len / 2, z0 = T + BACK, z1 = z0 + depth;
    /* the slots it covers, the ones that can take a tab (a tab's stem must lie inside the band), and which do */
    var covers = [], cand = [];
    p.slots.forEach(function (q) {
      var sx = q[0], sy = q[1], bx0 = sx - sw / 2 - pf, bx1 = sx + sw / 2 + pf, by0 = sy - sl / 2 - Math.max(0, katch - seat) - pf, by1 = sy + sl / 2 + pf;
      if (bx1 <= x0 || bx0 >= x1 || by1 <= y0 || by0 >= y1) return;
      var slot = { x: sx, y: sy, wall: key(-sx), top: sy + sl / 2 };
      var st0 = slot.top - seat - neck, st1 = slot.top - seat;
      slot.canTab = sx - blade / 2 >= x0 + 2 && sx + blade / 2 <= x1 - 2 && st0 >= y0 + 2 && st1 <= y1 - 2;
      covers.push(slot);
      if (slot.canTab) cand.push(slot);
    });
    /* tabs only in the highest row that can take them */
    var topY = cand.length ? Math.max.apply(null, cand.map(function (q) { return q.y; })) : null;
    cand = cand.filter(function (q) { return Math.abs(q.y - topY) < 0.01; });
    var want = function (list) {
      if (!s.tab) return [];
      if (!list) return cand.slice();
      return cand.filter(function (q) { return list.some(function (k) { return Math.abs(+k - q.wall) < 0.06; }); });
    };
    var sets = [{ name: 'Bar', tabs: want(s.tabs) }];
    if (s.make === 'pair') {
      var mirror = s.tabs ? s.tabs.map(function (k) { return key(-k); }) : null, m = want(mirror);
      if (s.tab && s.tabs && m.length !== want(s.tabs).length) warnings.push('this plate\'s slots are not the same both sides of its middle - the mirrored bar has ' + m.length + ' tab' + (m.length === 1 ? '' : 's') + ', not ' + want(s.tabs).length);
      sets[0].name = 'Bar A'; sets.push({ name: 'Bar B', tabs: m });
    }
    if (s.tab && !cand.length) warnings.push('no slot of this plate lies far enough inside the bar for a tab - move it, or make it higher');
    if (s.tab && cand.length && !sets[0].tabs.length) warnings.push('no tab picked - this is a backer');
    var geom = function (slot) {
      var t = slot.top;
      return { x0: slot.x - blade / 2, x1: slot.x + blade / 2,
        stem: { y0: t - seat - neck, y1: t - seat, z0: -gs, z1: z0 + 1 },
        catch: { y0: t - seat - neck, y1: t - seat + katch, z0: -gs - tabT, z1: -gs } };
    };
    sets.forEach(function (st) {
      st.geom = st.tabs.map(geom);
      st.pockets = covers.filter(function (q) { return st.tabs.indexOf(q) < 0; }).map(function (q) {
        return { x0: q.x - sw / 2 - pf, x1: q.x + sw / 2 + pf, y0: q.y - sl / 2 - Math.max(0, katch - seat) - pf, y1: q.y + sl / 2 + pf, z0: z0 - 0.01, z1: z0 + pocketD };
      });
    });
    var posts = (p.screws || []).filter(function (q) {
      var r = (+p.postD > 0 ? +p.postD : 11) / 2 + 0.5;
      return q[0] + r > x0 && q[0] - r < x1 && q[1] + r > y0 && q[1] - r < y1;
    }).map(function (q) { return { x: q[0], y: q[1], r: (+p.postD > 0 ? +p.postD : 11) / 2 + 0.5 }; });
    if (Math.max(len, high) > +s.bed) warnings.push('the bar is ' + fmt(len) + ' mm long - over the ' + fmt(+s.bed) + ' bed');
    return { ok: true, spec: s, pattern: p, hook: H, depth: depth, len: len, high: high, x0: x0, x1: x1, y0: y0, y1: y1, z0: z0, z1: z1,
      drop: katch, pocketD: pocketD, blade: blade, covers: covers, cand: cand, sets: sets, posts: posts, warnings: warnings };
  }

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

  function make(wasm, specIn, pattern, hookSpec) {
    var P = plan(specIn, pattern, hookSpec);
    if (!P.ok) return P;
    if (!wasm || !wasm.Manifold) return { ok: false, reason: 'the solid kernel (Manifold) is not loaded' };
    var MF = wasm.Manifold, bin = [];
    function k(o) { if (o) bin.push(o); return o; }
    function free() { for (var i = bin.length - 1; i >= 0; i--) { try { bin[i].delete(); } catch (e) { /* freed */ } } bin.length = 0; }
    var box = function (x0, x1, y0, y1, z0, z1) { return k(k(MF.cube([x1 - x0, y1 - y0, z1 - z0])).translate([x0, y0, z0])); };
    try {
      var parts = [], cursor = 0, vol = 0;
      P.sets.forEach(function (st) {
        var bar = box(P.x0, P.x1, P.y0, P.y1, P.z0, P.z1);
        var cuts = st.pockets.map(function (q) { return box(q.x0, q.x1, q.y0, q.y1, q.z0, q.z1); })
          .concat(P.posts.map(function (q) { return k(k(MF.cylinder(P.z1 - P.z0 + 2, q.r, q.r, 32)).translate([q.x, q.y, P.z0 - 1])); }));
        if (cuts.length) bar = k(bar.subtract(k(MF.union(cuts))));
        if (st.geom.length) bar = k(bar.add(k(MF.union(st.geom.map(function (g) {
          return k(box(g.x0, g.x1, g.stem.y0, g.stem.y1, g.stem.z0, g.stem.z1).add(box(g.x0, g.x1, g.catch.y0, g.catch.y1, g.catch.z0, g.catch.z1)));
        })))));
        /* on its back: turned half a turn about y (a turn, not a mirror), lifted onto the bed */
        var lie = k(bar.rotate([0, 180, 0])), bb = lie.boundingBox(), origin = [bb.min[0], bb.min[1], bb.min[2]];
        var size = { x: bb.max[0] - bb.min[0], y: bb.max[1] - bb.min[1], z: bb.max[2] - bb.min[2] };
        var placed = k(lie.translate([cursor - origin[0], -origin[1], -origin[2]])), v = placed.volume();
        parts.push({ label: st.name, kind: 'bar', soup: soupOf(placed.getMesh()), size: size, volume: v, origin: origin, shift: cursor,
          tabs: st.tabs.map(function (q) { return q.wall; }) });
        vol += v; cursor += size.x + 6;
      });
      var A = P.sets[0], kind = A.tabs.length ? A.tabs.length + ' tab' + (A.tabs.length === 1 ? '' : 's') + ' in the row ' + fmt(P.pattern.h / 2 - A.tabs[0].y) + ' mm below the plate\'s top (the plate drops ' + fmt(P.drop) + ' onto them)' : 'no tabs - a backer';
      var text = (P.sets.length === 2 ? 'Two bars, the second with its tabs mirrored' : 'A bar') + ', ' + fmt(P.len) + ' x ' + fmt(P.high) + ' x ' + fmt(P.depth) + ' mm, ' +
        (P.spec.at === 'bottom' ? 'at the plate\'s bottom' : 'at the plate\'s top') + (P.spec.inset ? ' (' + fmt(P.spec.inset) + ' in)' : '') + ': ' + kind +
        '; a ' + fmt(P.pocketD) + ' mm pocket behind ' + (A.tabs.length ? 'each of the other ' : 'each of the ') + A.pockets.length + ' slots it covers' + (P.posts.length ? ', a hole for ' + P.posts.length + ' post' + (P.posts.length === 1 ? '' : 's') : '') + '; ' + fmt(vol / 1000) + ' cm³';
      free();
      return { ok: true, parts: parts, info: { bars: P.sets.length, tabs: P.sets.map(function (st) { return st.tabs.length; }), pockets: A.pockets.length, posts: P.posts.length,
        len: P.len, high: P.high, depth: P.depth, drop: P.drop, volume: vol }, text: text, warnings: P.warnings.slice(), plan: P };
    } catch (err) {
      free();
      if (typeof process !== 'undefined' && process.env && process.env.WS_DEBUG) console.error(err);
      return { ok: false, reason: 'the kernel failed: ' + (err && err.message ? err.message : String(err)) };
    }
  }

  var api = { defaults: defaults, merge: merge, plan: plan, make: make, fmt: fmt, key: key, BACK: BACK };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.NSO_WallBar = api;
})(typeof window !== 'undefined' ? window : globalThis);
