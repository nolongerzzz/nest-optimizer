/* nso_wallcradle.js - a tilted cradle that hangs in a wall plate's slots and carries a box (a filament changer) leaning
   forward, with no shelf. Made to a plate's PATTERN (nso_wallpattern.js) and to the Hook part's fit (nso_wallhook.js: the
   same neck, tab, catch and click, so a fit proven on a test hook carries over). Headless, THREE-free.

     NSO_WallCradle.plan(spec, pattern, hookSpec)          no kernel: the side outline as polygons, the numbers, the warnings
     NSO_WallCradle.make(wasm, spec, pattern, hookSpec)    the solids: { ok, parts: [{ label, kind, soup, size, volume,
                                                           origin, shift }], info, text, warnings } or { ok:false, reason }
                                                           (a part in its own frame is its soup moved by origin - shift in x, origin in y)

   ONE CRADLE IS TWO PIECES: the CRADLE, one solid, and its COMB. Each prints lying on its side.

   THE CRADLE is one outline extruded `span` slot pitches + a blade thick (36.7 mm on a 32 x 23 staggered plate), printed
   lying on one outer face. It hangs by THREE COLUMNS of hooks: one down each outer face and one down the middle (on a
   stagger, in the rows between). The bed-face column prints clean; the other two print over air - give them support,
   it is behind the plate where nothing shows - and their face over the support is trimmed `supFit` so that support
   scars do not tighten them in the slot.

   THE SIDE OUTLINE, a = mm out from the plate's front face, b = mm up from the bottom of the TOP slot it hangs in:
     the BACK lies on the plate, from just above the top slot down past the lowest hook
     HOOKS, `hooks` down each outer column (every second row on a staggered plate), the Hook part's neck and tab; the click
       only on the bed-face column's top hook (one click is enough to hold it; three made it hard to lift off a light plate)
     the DECK runs level from the back's top out to `standoff` (room for a lid and cables behind the box), then the ARM
       falls away forward at `tilt` degrees for `arm` mm - the box sits on it
     the STRUT runs level along the bottom, the POST stands at the front between strut and arm, and DIAGONALS zig-zag
       between arm and strut (a truss: it prints on its side, so the openings cost nothing)
     a REAR FIN and a FRONT LIP, both 0 (none) by default

   THE COMB. The box's end wall has ribs running up it every `pitch` mm, the first `combBack` down the arm; a solid ridge
   cannot go up inside it. The comb is one flat piece `combT` thick, dead centre across the cradle: a RAIL that lies in a
   channel along the top of the arm, TEETH standing `combH` above it between the ribs (the outer ends of the first and last
   trimmed `endTrim` - the box's end walls are tighter than its ribs - and every top corner chamfered `lead` so the ribs
   find their gaps as the box comes down), and under the rail L-shaped KEYS
   whose feet point down the arm. It goes on like a hook into a slot: dropped straight into the channel `slide` mm up
   the arm from home, then slid DOWN the arm, where the feet go under ledges in the arm. The ribs push the teeth down
   the arm - into the lock, against the channel's end - so a loaded box keeps it locked; it comes off only slid back up
   with the box off. Its pocket is a cavity in the middle of the cradle: the ceiling over it prints as a short bridge
   (hidden under the comb; support it if the printer sags there).

   LOAD: the hooks carry the weight in the slots (their necks) and the top hooks hold the pull (their tabs); the back's foot
   pushes on the plate. All of it goes into the PLATE, between its corner screws - not straight into a strip. */

(function (root) {
  'use strict';

  var CH = 5;                // the channel the comb's rail lies in, deep
  var KS = 5, KD = 6, KF = 3, KL = 6, FLOOR = 3;   // a key: stem long, stem deep below the rail, foot thick, foot long; arm under it

  function WHm() { return typeof NSO_WallHook !== 'undefined' ? NSO_WallHook : (typeof require === 'function' ? require('./nso_wallhook.js') : null); }
  function defaults() {
    return { hooks: 5, span: 0, tilt: 18, standoff: 25, arm: 200, armT: 16, frame: 8, web: 6, rearFin: 0, lip: 0,
      comb: true, combH: 12, combT: 6, combBack: 35, pitch: 75, gap: 4, teeth: 2, endTrim: 1, lead: 1.5, combFit: 0.25, supFit: 0.1, make: 'pair', bed: 256 };
  }
  function merge(spec) { var d = defaults(), s = spec || {}; Object.keys(s).forEach(function (k) { if (s[k] !== undefined && k in d) d[k] = s[k]; }); return d; }
  function fmt(x) { return String(Math.round(x * 100) / 100); }
  function bar(p, q, w) {
    var dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L * w / 2, ny = dx / L * w / 2;
    return [[p[0] - nx, p[1] - ny], [q[0] - nx, q[1] - ny], [q[0] + nx, q[1] + ny], [p[0] + nx, p[1] + ny]];
  }
  function rect(t0, t1, h0, h1) { return [[t0, h0], [t1, h0], [t1, h1], [t0, h1]]; }

  function plan(specIn, pattern, hookSpec) {
    var s = merge(specIn), WH = WHm(), warnings = [];
    var no = function (why) { return { ok: false, reason: why, spec: s }; };
    if (!WH) return no('the hook engine (nso_wallhook.js) is not loaded');
    var H = WH.plan(Object.assign({}, hookSpec || {}, { twoSlot: true, reach: 10, tip: 0 }), pattern);
    if (!H.ok) return no(H.reason);
    var n = Math.round(+s.hooks), th = +s.tilt * Math.PI / 180, so = +s.standoff, arm = +s.arm, armT = +s.armT, fr = +s.frame, web = +s.web;
    if (!(n >= 1) || n > 12) return no('1 to 12 hooks');
    if (n > 1 && !H.col) return no('this plate\'s slots are not on one grid - only one hook can be placed');
    var px = +pattern.px;
    if (!(px > 0)) return no('this plate\'s slots are not on one grid across - the hooks cannot be placed in columns');
    var stag = pattern.layout === 'stagger', auto = !(Math.round(+s.span) > 0);
    var span = auto ? Math.max(1, Math.ceil((30 - H.blade) / px)) : Math.round(+s.span);
    if (auto && !stag && span % 2) span++;
    var T = span * px + H.blade;
    if (!(+s.tilt >= 0) || +s.tilt > 45) return no('the tilt is 0 to 45 degrees');
    if (!(fr >= 6) || !(armT >= 4) || !(web >= 2)) return no('the frame must be 6 mm or more, the arm 4 or more, the web 2 or more');
    if (!(so >= fr)) return no('the stand-off cannot be less than the frame (' + fmt(fr) + ' mm)');
    if (!(arm >= 40)) return no('the arm must be 40 mm or more');
    var sf = Math.max(0, +s.supFit || 0);
    if (sf > 1) return no('the support trim is 0 to 1 mm');
    var col = H.col || 0, seat = H.seat, neck = H.neck, katch = +H.spec.catch;
    var bTop = seat + neck + 3, bBot = -(n - 1) * col + seat - katch - 8;
    var d = [Math.cos(th), -Math.sin(th)], nrm = [Math.sin(th), Math.cos(th)];
    var R = [so, bTop], F = [R[0] + arm * d[0], R[1] + arm * d[1]];
    var drop = armT / Math.cos(th);
    if (F[1] - drop < bBot + fr + 12) bBot = F[1] - drop - fr - 12;
    var polys = [], add = function (name, pts) { polys.push({ n: name, pts: pts }); };
    add('back', [[0, bBot], [fr, bBot], [fr, bTop], [0, bTop]]);
    add('deck', [[0, bTop - armT], [so + 0.01, bTop - armT], [so + 0.01, bTop], [0, bTop]]);
    add('arm', [[R[0], R[1] - drop], [F[0], F[1] - drop], [F[0], F[1]], [R[0], R[1]]]);
    add('strut', [[0, bBot], [F[0], bBot], [F[0], bBot + fr], [0, bBot + fr]]);
    add('post', [[F[0] - fr, bBot], [F[0], bBot], [F[0], F[1]], [F[0] - fr, F[1] - drop]]);
    var x0 = fr, x1 = F[0] - fr, panels = Math.max(2, Math.round((x1 - x0) / 60)), nodes = [];
    var under = function (a) { return a <= so ? bTop - armT : R[1] - drop - (a - so) * Math.tan(th); };
    for (var i = 0; i <= panels; i++) nodes.push(x0 + (x1 - x0) * i / panels);
    for (var j = 0; j < panels; j++) {
      var a0 = nodes[j], a1 = nodes[j + 1], up = j % 2 === 0;
      add('web', bar(up ? [a0, bBot + fr / 2] : [a0, under(a0) + 1], up ? [a1, under(a1) + 1] : [a1, bBot + fr / 2], web));
    }
    var at = function (t, hgt) { return [R[0] + t * d[0] + hgt * nrm[0], R[1] + t * d[1] + hgt * nrm[1]]; };
    if (+s.rearFin > 0) add('fin', [[R[0] - fr * d[0], bTop - 1], [R[0], R[1] - 1], at(0, +s.rearFin), at(-fr, +s.rearFin)]);
    if (+s.lip > 0) add('lip', [at(arm - fr, -1), at(arm, -1), at(arm, +s.lip), at(arm - fr, +s.lip)]);
    /* the hooks: one set of rows per column; the click on each column's top hook */
    var g = H.grip, tabT = +H.spec.tab;
    var hookAt = function (o) {
      return [[[-g - 0.01, o + seat], [0.01, o + seat], [0.01, o + seat + neck], [-g - 0.01, o + seat + neck]],
        [[-g - tabT, o + seat - katch], [-g, o + seat - katch], [-g, o + seat + neck], [-g - tabT, o + seat + neck]]];
    };
    var rowsEdge = [], rowsMid = [];
    for (var k = 0; k < n; k++) rowsEdge.push(-k * col);
    if (stag && span % 2) for (var m1 = 0; m1 < n - 1; m1++) rowsMid.push(-(m1 + 0.5) * col);
    else if (span % 2 === 0) rowsMid = rowsEdge.slice();
    var cols = [{ name: 'bed face', c0: 0, c1: H.blade, rows: rowsEdge, over: false },
      { name: 'top face', c0: T - H.blade + sf, c1: T, rows: rowsEdge, over: true }];
    if (rowsMid.length) cols.splice(1, 0, { name: 'middle', c0: T / 2 - H.blade / 2 + sf, c1: T / 2 + H.blade / 2, rows: rowsMid, over: true });
    cols.forEach(function (c) { c.click = !c.over; c.polys = []; c.rows.forEach(function (o) { hookAt(o).forEach(function (q) { c.polys.push(q); }); }); });
    var hooks = cols[0].polys.map(function (q) { return { n: 'hook', pts: q }; });
    var midHooks = rowsMid.length && rowsMid[0] !== 0 ? cols[1].polys.map(function (q) { return { n: 'hook', pts: q }; }) : [];
    if (!rowsMid.length) warnings.push('a span of ' + span + ' on a plain grid has no column of slots in the middle - two columns of hooks only (make Span even)');
    /* the comb, in (t down the arm, h square up from it); its pocket in the cradle */
    var comb = null, cH = +s.combH, cT = +s.combT, cB = +s.combBack, pitch = +s.pitch, gap = +s.gap, nT = Math.round(+s.teeth), cf = Math.max(0, +s.combFit || 0);
    if (s.comb && nT > 0) {
      var cL = pitch - gap, slide = KL + cf;
      if (nT > 8) return no('8 teeth at most');
      if (!(cH >= 2)) return no('the teeth must stand 2 mm or more');
      if (!(cT >= 2) || cT > T - 12) return no('the comb must be 2 mm or more thick and leave 6 mm of cradle each side of it - ' + fmt(T - 12) + ' at most');
      if (!(gap >= 0)) return no('the gap for a rib cannot be less than 0');
      if (!(cL >= 16)) return no('a tooth must be 16 mm or more long - widen the pitch or narrow the gap');
      var need = CH + KD + cf + FLOOR;
      if (armT < need) return no('the arm must be ' + fmt(need) + ' mm or more to take the comb\'s channel and keys');
      var r0 = cB + gap / 2 - 6, r1 = cB + nT * pitch - gap / 2 + 6;
      if (r0 - slide - cf < 2) return no('the first rib is too close to the arm\'s top end for the comb to slide on - From top must be ' + fmt(Math.ceil(cB + 2 - (r0 - slide - cf))) + ' or more');
      if (r1 + cf > arm - 2 + 1e-9) return no('the teeth run off the end of the arm: ' + nT + ' of them need an arm of ' + fmt(Math.ceil(r1 + cf + 2)) + ' mm - use fewer teeth or a longer arm');
      var eT = Math.max(0, +s.endTrim || 0), ld = Math.max(0, +s.lead || 0);
      if (eT > cL / 4) return no('the end trim is ' + fmt(cL / 4) + ' mm at most');
      if (ld > cH / 2 || ld > cL / 4) return no('the lead-in is ' + fmt(Math.min(cH / 2, cL / 4)) + ' mm at most');
      var teeth = [], outline = [rect(r0, r1, -CH, 0)];
      var tooth = function (a, b) { return ld > 0 ? [[a, -0.01], [b, -0.01], [b, cH - ld], [b - ld, cH], [a + ld, cH], [a, cH - ld]] : rect(a, b, -0.01, cH); };
      for (var ti = 0; ti < nT; ti++) {
        var t0 = cB + ti * pitch + gap / 2, t1 = t0 + cL;
        teeth.push({ t0: t0 + (ti === 0 ? eT : 0), t1: t1 - (ti === nT - 1 ? eT : 0), mid: t0 + cL / 2 });
      }
      teeth.forEach(function (q) { outline.push(tooth(q.t0, q.t1)); });
      var keyMid = nT >= 2 ? teeth.map(function (q) { return q.mid; }) : [teeth[0].mid - cL * 0.25, teeth[0].mid + cL * 0.25];
      var keys = keyMid.map(function (m) { return m - (KS + KL) / 2; });
      var cuts = [rect(r0 - slide - cf, r1 + cf, -CH - cf, 2)];
      keys.forEach(function (k0) {
        outline.push(rect(k0, k0 + KS, -CH - KD, -CH + 0.01), rect(k0 + KS - 0.01, k0 + KS + KL, -CH - KD, -CH - KD + KF));
        cuts.push(rect(k0 - KL - 2 * cf, k0 + KS + cf, -CH - KD - cf, -CH + 0.01), rect(k0 - KL - 2 * cf, k0 + KS + KL + cf, -CH - KD - cf, -CH - KD + KF + cf));
      });
      var map = function (pts) { return pts.map(function (q) { return at(q[0], q[1]); }); };
      teeth.forEach(function (q) { q.pts = map(tooth(q.t0, q.t1)); });
      comb = { teeth: teeth, len: cL, h: cH, t: cT, pitch: pitch, gap: gap, trim: eT, lead: ld, fit: cf, slide: slide, r0: r0, r1: r1, keys: keys,
        outline: outline, cuts: cuts, pts: outline.map(map), cutPts: cuts.map(map),
        ribs: teeth.map(function (q, i) { return q.t0 - gap / 2 - (i === 0 ? eT : 0); }).concat([teeth[nT - 1].t1 + gap / 2 + eT]) };
    }
    var all = polys.concat(hooks).map(function (q) { return q.pts; });
    var lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    all.forEach(function (pts) { pts.forEach(function (p) { if (p[0] < lo[0]) lo[0] = p[0]; if (p[1] < lo[1]) lo[1] = p[1]; if (p[0] > hi[0]) hi[0] = p[0]; if (p[1] > hi[1]) hi[1] = p[1]; }); });
    var size = { a: hi[0] - lo[0], b: hi[1] - lo[1], c: T };
    if (Math.max(size.a, size.b) > +s.bed) warnings.push('the cradle is ' + fmt(size.a) + ' x ' + fmt(size.b) + ' mm on the bed - over ' + fmt(+s.bed) + ': shorten the arm, or use fewer hooks');
    H.warnings.forEach(function (w) { if (!/Second slot/.test(w)) warnings.push(w); });
    var count = cols.reduce(function (a, c) { return a + c.rows.length; }, 0);
    return { ok: true, spec: s, pattern: pattern, hook: H, polys: polys, hooks: hooks, midHooks: midHooks, cols: cols, bump: H.bump, comb: comb,
      blade: H.blade, col: col, n: n, span: span, across: span * px, thick: T, hookCount: count, R: R, F: F, bTop: bTop, bBot: bBot,
      back: bTop - bBot, reach: F[0], fall: R[1] - F[1], at: at, bounds: { a0: lo[0], a1: hi[0], b0: lo[1], b1: hi[1] }, size: size, warnings: warnings };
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
    if (!wasm || !wasm.CrossSection || !wasm.Manifold) return { ok: false, reason: 'the solid kernel (Manifold) is not loaded' };
    var CS = wasm.CrossSection, bin = [], T = P.thick, C = P.comb;
    function k(o) { if (o) bin.push(o); return o; }
    function free() { for (var i = bin.length - 1; i >= 0; i--) { try { bin[i].delete(); } catch (e) { /* freed */ } } bin.length = 0; }
    var cs = function (pts) { return k(new CS([pts], 'Positive')); };
    try {
      var frame = k(CS.union(P.polys.map(function (q) { return cs(q.pts); })));
      frame = k(k(frame.offset(1.2, 'Round', 2, 12)).offset(-1.2, 'Round', 2, 12));
      frame = k(k(frame.offset(-0.4, 'Round', 2, 12)).offset(0.4, 'Round', 2, 12));
      frame = k(frame.intersect(cs([[0, P.bounds.b0 - 50], [P.bounds.a1 + 50, P.bounds.b0 - 50], [P.bounds.a1 + 50, P.bounds.b1 + 50], [0, P.bounds.b1 + 50]])));
      var body = k(frame.extrude(T));
      P.cols.forEach(function (c) {
        var hk = k(CS.union(c.polys.map(cs)));
        hk = k(k(hk.offset(-0.3, 'Round', 2, 12)).offset(0.3, 'Round', 2, 12));
        if (P.bump && c.click) hk = k(hk.add(k(cs(P.bump).translate([0, c.rows[0]]))));
        body = k(body.add(k(k(hk.extrude(c.c1 - c.c0)).translate([0, 0, c.c0]))));
      });
      if (C) {
        var pocket = k(CS.union(C.cutPts.map(cs)));
        body = k(body.subtract(k(k(pocket.extrude(C.t + 2 * C.fit)).translate([0, 0, T / 2 - C.t / 2 - C.fit]))));
      }
      body = k(body.simplify(1e-4));
      var bb = body.boundingBox(), origin = [bb.min[0], bb.min[1]];
      var size = { x: bb.max[0] - bb.min[0], y: bb.max[1] - bb.min[1], z: bb.max[2] - bb.min[2] };
      var cradle = k(body.translate([-origin[0], -origin[1], 0])), vol = cradle.volume();
      var comb = null, csize = null, cvol = 0, corigin = null;
      if (C) {
        var cm = k(k(k(CS.union(C.outline.map(cs))).extrude(C.t)).simplify(1e-4));
        var cb = cm.boundingBox();
        corigin = [cb.min[0], cb.min[1]];
        comb = k(cm.translate([-cb.min[0], -cb.min[1], 0]));
        csize = { x: cb.max[0] - cb.min[0], y: cb.max[1] - cb.min[1], z: C.t }; cvol = comb.volume();
      }
      var parts = [], cursor = 0, sets = P.spec.make === 'one' ? 1 : 2;
      var put = function (m, label, kind, sz, v, org) {
        var mm = k(m.translate([cursor, 0, 0]));
        parts.push({ label: label, kind: kind, soup: soupOf(mm.getMesh()), size: sz, volume: v, origin: org, shift: cursor });
        cursor += sz.x + 6;
      };
      for (var si = 0; si < sets; si++) { put(cradle, 'Cradle', 'cradle', size, vol, origin); if (comb) put(comb, 'Cradle comb', 'comb', csize, cvol, corigin); }
      var p = P.pattern, rows = P.cols.map(function (c) { return c.rows.length; }).join(' + ');
      var text = (sets === 2 ? 'A pair of cradles' : 'One cradle') + ', each one piece ' + fmt(T) + ' mm thick, ' + fmt(size.x) + ' x ' + fmt(size.y) + ' mm on the bed' + (C ? ', and its comb' : '') + ': ' +
        P.hookCount + ' hooks in ' + P.cols.length + ' columns of ' + fmt(p.slot.w) + ' x ' + fmt(p.slot.l) + ' slots (' + rows + '), the outer two ' + fmt(P.across) + ' mm apart; back ' + fmt(P.back) + ' mm tall; the box ' + fmt(P.spec.standoff) + ' mm off the plate and leaning ' +
        fmt(P.spec.tilt) + '° (its front ' + fmt(P.fall) + ' mm lower); ' + fmt(vol / 1000) + ' cm³ a cradle' +
        (C ? '; a ' + fmt(C.t) + ' mm comb dead centre that drops into the arm and slides ' + fmt(C.slide) + ' mm down it to lock: ' + C.teeth.length + (C.teeth.length === 1 ? ' tooth ' : ' teeth ') + fmt(C.len) + ' long and ' + fmt(C.h) + ' tall between ribs ' + fmt(C.pitch) + ' mm apart, the first ' + fmt(C.ribs[0]) + ' mm down the arm' + (C.trim > 0 ? ', the outer ends trimmed ' + fmt(C.trim) : '') + (C.lead > 0 ? ', a ' + fmt(C.lead) + ' mm lead-in on the tops' : '') : '; no comb');
      var warnings = P.warnings.slice();
      free();
      return { ok: true, parts: parts, info: { hooks: P.n, hookCount: P.hookCount, columns: P.cols.length, thick: T, across: P.across, reach: P.reach, back: P.back, fall: P.fall,
        comb: !!C, teeth: C ? C.teeth.length : 0, keys: C ? C.keys.length : 0, volume: vol, cradles: sets, pieces: parts.length }, text: text, warnings: warnings, plan: P };
    } catch (err) {
      free();
      if (typeof process !== 'undefined' && process.env && process.env.WS_DEBUG) console.error(err);
      return { ok: false, reason: 'the kernel failed: ' + (err && err.message ? err.message : String(err)) };
    }
  }

  var api = { defaults: defaults, merge: merge, plan: plan, make: make, fmt: fmt, CH: CH, KEY: { stem: KS, deep: KD, foot: KF, long: KL } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.NSO_WallCradle = api;
})(typeof window !== 'undefined' ? window : globalThis);
