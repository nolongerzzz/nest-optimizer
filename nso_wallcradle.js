/* nso_wallcradle.js - a tilted cradle that hangs in a wall plate's slots and carries a box (a filament changer) leaning
   forward, with no shelf. Made to a plate's PATTERN (nso_wallpattern.js) and to the Hook part's fit (nso_wallhook.js: the
   same neck, tab, catch and click, so a fit proven on a test hook carries over). Headless, THREE-free.

     NSO_WallCradle.plan(spec, pattern, hookSpec)          no kernel: the side outline as polygons, the numbers, the warnings
     NSO_WallCradle.make(wasm, spec, pattern, hookSpec)    the solids: { ok, parts: [{ label, kind, side, soup, size, volume,
                                                           origin, shift }], info, text, warnings } or { ok:false, reason }
                                                           (a part in its own frame is its soup moved by origin - shift in x, origin in y)

   ONE CRADLE is one piece, `thick` mm across the wall, printed lying on its OUTER face. Two make a pair, a left and a right
   (mirror images), one under each end of the box.

   THE SIDE OUTLINE, a = mm out from the plate's front face, b = mm up from the bottom of the TOP slot it hangs in:
     the BACK lies on the plate, from just above the top slot down past the lowest hook
     HOOKS, `hooks` of them, one in every slot down ONE column (every second row on a staggered plate). They are only as
       thick as the slot allows and sit on the cradle's outer face - the face on the bed, so they print clean, no supports
     the DECK runs level from the back's top out to `standoff` (room for a lid and cables behind the box), then the ARM
       falls away forward at `tilt` degrees for `arm` mm - the box sits on it
     the STRUT runs level along the bottom, the POST stands at the front between strut and arm, and DIAGONALS zig-zag
       between arm and strut (a truss: it prints on its side, so the openings cost nothing)
     the REAR FIN stands square to the arm at its top end, behind the box; the FRONT LIP (0 = none) at its lower end

   THE COMB is its own small piece: a ridge `combH` tall, `combT` thick and `combLen` long that goes up inside the box's end
   wall, standing on two dovetail KEELS. The arm has two dovetail TRACKS cut across its top (they are part of the outline, so
   they print as plain walls): the comb slides in from either side of the cradle and can sit anywhere across its thickness -
   so it meets the box's wall wherever the plate's slots happened to put the cradle. It prints lying on its outer face, no
   supports; one comb fits a left cradle or a right one (turned end for end). With the comb its own piece the cradle is a
   plain outline with hooks on its bed face: nothing on it overhangs.

   LOAD: the hooks carry the weight in the slots (their necks) and the top hooks hold the pull (their tabs); the back's foot
   pushes on the plate. All of it goes into the PLATE, between its corner screws - not straight into a strip. */

(function (root) {
  'use strict';

  function WHm() { return typeof NSO_WallHook !== 'undefined' ? NSO_WallHook : (typeof require === 'function' ? require('./nso_wallhook.js') : null); }
  function defaults() {
    return { hooks: 5, thick: 50, tilt: 18, standoff: 25, arm: 200, armT: 12, frame: 8, web: 6, rearFin: 15, lip: 0,
      comb: true, combH: 12, combT: 4, combLen: 180, combBack: 10, keel: 24, combFit: 0.1, side: 'pair', bed: 256 };
  }
  function merge(spec) { var d = defaults(), s = spec || {}; Object.keys(s).forEach(function (k) { if (s[k] !== undefined && k in d) d[k] = s[k]; }); return d; }
  function fmt(x) { return String(Math.round(x * 100) / 100); }
  /* a bar from p to q, w wide */
  function bar(p, q, w) {
    var dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L * w / 2, ny = dx / L * w / 2;
    return [[p[0] - nx, p[1] - ny], [q[0] - nx, q[1] - ny], [q[0] + nx, q[1] + ny], [p[0] + nx, p[1] + ny]];
  }

  function plan(specIn, pattern, hookSpec) {
    var s = merge(specIn), WH = WHm(), warnings = [];
    var no = function (why) { return { ok: false, reason: why, spec: s }; };
    if (!WH) return no('the hook engine (nso_wallhook.js) is not loaded');
    var H = WH.plan(Object.assign({}, hookSpec || {}, { twoSlot: true, reach: 10, tip: 0 }), pattern);
    if (!H.ok) return no(H.reason);
    var n = Math.round(+s.hooks), T = +s.thick, th = +s.tilt * Math.PI / 180, so = +s.standoff, arm = +s.arm, armT = +s.armT, fr = +s.frame, web = +s.web;
    if (!(n >= 1) || n > 12) return no('1 to 12 hooks');
    if (n > 1 && !H.col) return no('this plate\'s slots are not on one grid - only one hook can be placed');
    if (!(T >= H.blade + 4)) return no('the cradle must be ' + fmt(H.blade + 4) + ' mm or more thick');
    if (!(+s.tilt >= 0) || +s.tilt > 45) return no('the tilt is 0 to 45 degrees');
    if (!(fr >= 3) || !(armT >= 4) || !(web >= 2)) return no('the frame must be 3 mm or more, the arm 4 or more, the web 2 or more');
    if (!(so >= fr)) return no('the stand-off cannot be less than the frame (' + fmt(fr) + ' mm)');
    if (!(arm >= 40)) return no('the arm must be 40 mm or more');
    var col = H.col || 0, seat = H.seat, neck = H.neck, katch = +H.spec.catch;
    var bTop = seat + neck + 3, bBot = -(n - 1) * col + seat - katch - 8;
    var d = [Math.cos(th), -Math.sin(th)], nrm = [Math.sin(th), Math.cos(th)];      // down the arm, and square up from it
    var R = [so, bTop], F = [R[0] + arm * d[0], R[1] + arm * d[1]];
    var drop = armT / Math.cos(th);                                                 // the arm's depth, measured straight down
    if (F[1] - drop < bBot + fr + 12) {
      /* the arm's lower end comes down to the strut: the strut goes lower to keep a truss under it */
      bBot = F[1] - drop - fr - 12;
    }
    var polys = [], add = function (name, pts) { polys.push({ n: name, pts: pts }); };
    add('back', [[0, bBot], [fr, bBot], [fr, bTop], [0, bTop]]);
    add('deck', [[0, bTop - armT], [so + 0.01, bTop - armT], [so + 0.01, bTop], [0, bTop]]);
    add('arm', [[R[0], R[1] - drop], [F[0], F[1] - drop], [F[0], F[1]], [R[0], R[1]]]);
    add('strut', [[0, bBot], [F[0], bBot], [F[0], bBot + fr], [0, bBot + fr]]);
    add('post', [[F[0] - fr, bBot], [F[0], bBot], [F[0], F[1]], [F[0] - fr, F[1] - drop]]);
    /* the truss: a zig-zag between the strut's top and the arm's underside (the deck's, behind the stand-off) */
    var x0 = fr, x1 = F[0] - fr, panels = Math.max(2, Math.round((x1 - x0) / 60)), nodes = [];
    var under = function (a) { return a <= so ? bTop - armT : R[1] - drop - (a - so) * Math.tan(th); };
    for (var i = 0; i <= panels; i++) { var a = x0 + (x1 - x0) * i / panels; nodes.push(a); }
    for (var j = 0; j < panels; j++) {
      var a0 = nodes[j], a1 = nodes[j + 1], up = j % 2 === 0;
      add('web', bar(up ? [a0, bBot + fr / 2] : [a0, under(a0) + 1], up ? [a1, under(a1) + 1] : [a1, bBot + fr / 2], web));
    }
    /* fins, square to the arm */
    var at = function (t, hgt) { return [R[0] + t * d[0] + hgt * nrm[0], R[1] + t * d[1] + hgt * nrm[1]]; };
    if (+s.rearFin > 0) add('fin', [[R[0] - fr * d[0], bTop - 1], [R[0], R[1] - 1], at(0, +s.rearFin), at(-fr, +s.rearFin)]);
    if (+s.lip > 0) add('lip', [at(arm - fr, -1), at(arm, -1), at(arm, +s.lip), at(arm - fr, +s.lip)]);
    /* hooks: the Hook part's neck and tab, in every slot down the column; the click on the top one only */
    var g = H.grip, tabT = +H.spec.tab, hooks = [];
    for (var k = 0; k < n; k++) {
      var o = -k * col;
      hooks.push({ n: 'neck', pts: [[-g - 0.01, o + seat], [0.01, o + seat], [0.01, o + seat + neck], [-g - 0.01, o + seat + neck]] });
      hooks.push({ n: 'tab', pts: [[-g - tabT, o + seat - katch], [-g, o + seat - katch], [-g, o + seat + neck], [-g - tabT, o + seat + neck]] });
    }
    /* the comb, and the tracks its keels slide in: dovetails across the arm's top, KW0 wide at the top, KW1 at the bottom, KD deep */
    var comb = null, tracks = [], cH = +s.combH, cT = +s.combT, cL = +s.combLen, cB = +s.combBack, keel = +s.keel, cf = Math.max(0, +s.combFit || 0);
    var KW0 = 10, KW1 = 15, KD = 4.5;
    if (s.comb && cH > 0 && cL > 0) {
      if (!(cT >= 1.2)) return no('the comb must be 1.2 mm or more thick');
      if (!(cL >= KW1 + 6)) return no('the comb must be ' + fmt(KW1 + 6) + ' mm or more long');
      if (cB < 0 || cB + cL > arm + 1e-9) return no('the comb runs off the end of the arm - shorten it or start it further back');
      if (!(keel >= cT + 4) || keel > T) return no('the keel must be longer than the comb is thick by 4 mm, and no longer than the cradle is thick');
      if (!(armT >= KD + 4)) return no('the arm must be ' + fmt(KD + 4) + ' mm or more to take the comb\'s tracks');
      var ks = cL >= 2 * KW1 + 30 ? [cB + KW1 / 2 + 8, cB + cL - KW1 / 2 - 8] : [cB + cL / 2];
      ks.forEach(function (tk) {
        /* the track in the frame's outline: the keel's dovetail grown by the fit, open at the arm's top */
        tracks.push([at(tk - KW1 / 2 - cf, -KD - cf), at(tk + KW1 / 2 + cf, -KD - cf), at(tk + KW0 / 2 + cf, 0.6), at(tk - KW0 / 2 - cf, 0.6)]);
      });
      comb = { len: cL, h: cH, t: cT, keel: keel, keels: ks.map(function (tk) { return tk - cB; }), kw0: KW0, kw1: KW1, kd: KD, back: cB,
        pts: [at(cB, 0), at(cB + cL, 0), at(cB + cL, cH), at(cB, cH)], travel: T - keel };
    }
    var all = polys.concat(hooks).map(function (q) { return q.pts; });
    var lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    all.forEach(function (pts) { pts.forEach(function (p) { if (p[0] < lo[0]) lo[0] = p[0]; if (p[1] < lo[1]) lo[1] = p[1]; if (p[0] > hi[0]) hi[0] = p[0]; if (p[1] > hi[1]) hi[1] = p[1]; }); });
    var size = { a: hi[0] - lo[0], b: hi[1] - lo[1], c: T };
    if (Math.max(size.a, size.b) > +s.bed) warnings.push('it is ' + fmt(size.a) + ' x ' + fmt(size.b) + ' mm on the bed - over ' + fmt(+s.bed) + ': shorten the arm, or use fewer hooks');
    H.warnings.forEach(function (w) { if (!/Second slot/.test(w)) warnings.push(w); });
    return { ok: true, spec: s, pattern: pattern, hook: H, polys: polys, hooks: hooks, bump: H.bump, comb: comb, tracks: tracks, blade: H.blade, col: col, n: n,
      R: R, F: F, bTop: bTop, bBot: bBot, back: bTop - bBot, reach: F[0], fall: R[1] - F[1], bounds: { a0: lo[0], a1: hi[0], b0: lo[1], b1: hi[1] }, size: size, warnings: warnings };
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
    var CS = wasm.CrossSection, MF = wasm.Manifold, bin = [], T = P.spec.thick;
    function k(o) { if (o) bin.push(o); return o; }
    function free() { for (var i = bin.length - 1; i >= 0; i--) { try { bin[i].delete(); } catch (e) { /* freed */ } } bin.length = 0; }
    var cs = function (pts) { return k(new CS([pts], 'Positive')); };
    try {
      /* the frame, eased at its outside corners and filleted a little at its inside ones (truss joints) */
      var frame = k(CS.union(P.polys.map(function (q) { return cs(q.pts); })));
      frame = k(k(frame.offset(1.2, 'Round', 2, 12)).offset(-1.2, 'Round', 2, 12));
      frame = k(k(frame.offset(-0.4, 'Round', 2, 12)).offset(0.4, 'Round', 2, 12));
      /* nothing of the frame behind the plate's face: the fillets are cut back to a = 0 */
      frame = k(frame.intersect(cs([[0, P.bounds.b0 - 50], [P.bounds.a1 + 50, P.bounds.b0 - 50], [P.bounds.a1 + 50, P.bounds.b1 + 50], [0, P.bounds.b1 + 50]])));
      if (P.tracks.length) frame = k(frame.subtract(k(CS.union(P.tracks.map(cs)))));
      var solid = k(frame.extrude(T));
      var hk = k(CS.union(P.hooks.map(function (q) { return cs(q.pts); })));
      hk = k(k(hk.offset(-0.3, 'Round', 2, 12)).offset(0.3, 'Round', 2, 12));
      if (P.bump) hk = k(hk.add(cs(P.bump)));
      solid = k(solid.add(k(hk.extrude(P.blade))));
      solid = k(solid.simplify(1e-4));
      var bb = solid.boundingBox(), origin = [bb.min[0], bb.min[1]];
      var right = k(solid.translate([-bb.min[0], -bb.min[1], -bb.min[2]]));
      var size = { x: bb.max[0] - bb.min[0], y: bb.max[1] - bb.min[1], z: bb.max[2] - bb.min[2] }, vol = right.volume();
      /* the left one is the right one mirrored in the bed's plane: both lie on their outer face */
      var left = k(k(right.mirror([1, 0, 0])).translate([size.x, 0, 0]));
      var parts = [], want = P.spec.side, cursor = 0;
      var put = function (m, label, side) {
        var mm = k(m.translate([cursor, 0, 0]));
        parts.push({ label: label, kind: 'cradle', side: side, soup: soupOf(mm.getMesh()), size: size, volume: vol, origin: origin, shift: cursor });
        cursor += size.x + 6;
      };
      if (want !== 'left') put(right, 'Cradle right', 'right');
      if (want !== 'right') put(left, 'Cradle left', 'left');
      if (P.comb) {
        /* the comb, lying on its outer face: the ridge (t along, h up) `t` thick, its keels standing `keel` tall */
        var C = P.comb, rail = k(cs([[0, 0], [C.len, 0], [C.len, C.h], [0, C.h]]).extrude(C.t));
        var kp = k(CS.union(C.keels.map(function (tk) { return cs([[tk - C.kw1 / 2, -C.kd], [tk + C.kw1 / 2, -C.kd], [tk + C.kw0 / 2, 0.5], [tk - C.kw0 / 2, 0.5]]); })));
        var cm = k(k(rail.add(k(kp.extrude(C.keel)))).simplify(1e-4)), cb = cm.boundingBox();
        cm = k(cm.translate([-cb.min[0], -cb.min[1], -cb.min[2]]));
        var csize = { x: cb.max[0] - cb.min[0], y: cb.max[1] - cb.min[1], z: cb.max[2] - cb.min[2] }, cvol = cm.volume();
        for (var ci = 0; ci < (want === 'pair' ? 2 : 1); ci++) {
          var cc = k(cm.translate([cursor, 0, 0]));
          parts.push({ label: 'Cradle comb', kind: 'comb', side: null, soup: soupOf(cc.getMesh()), size: csize, volume: cvol, origin: [cb.min[0], cb.min[1]], shift: cursor });
          cursor += csize.x + 6;
        }
      }
      var nCr = parts.filter(function (q) { return q.kind === 'cradle'; }).length;
      var p = P.pattern, text = (nCr === 2 ? 'A pair of cradles' : 'One cradle (' + parts[0].side + ')') + ': ' + fmt(T) + ' mm thick, ' + fmt(size.x) + ' x ' + fmt(size.y) + ' mm on the bed, ' +
        P.n + ' hook' + (P.n === 1 ? '' : 's') + (P.n > 1 ? ' every ' + fmt(P.col) + ' mm' : '') + ' in ' + fmt(p.slot.w) + ' x ' + fmt(p.slot.l) + ' slots, back ' + fmt(P.back) + ' mm tall, the box ' + fmt(P.spec.standoff) + ' mm off the plate and leaning ' +
        fmt(P.spec.tilt) + '° (its front ' + fmt(P.fall) + ' mm lower), ' + fmt(vol / 1000) + ' cm³ each' + (P.comb ? '; a comb ' + fmt(P.comb.len) + ' long and ' + fmt(P.comb.h) + ' tall slides across each on two keels, ' + fmt(P.comb.travel) + ' mm of travel' : '');
      var warnings = P.warnings.slice();
      free();
      return { ok: true, parts: parts, info: { hooks: P.n, thick: T, reach: P.reach, back: P.back, fall: P.fall, comb: !!P.comb, volume: vol, cradles: nCr, pieces: parts.length }, text: text, warnings: warnings, plan: P };
    } catch (err) {
      free();
      if (typeof process !== 'undefined' && process.env && process.env.WS_DEBUG) console.error(err);
      return { ok: false, reason: 'the kernel failed: ' + (err && err.message ? err.message : String(err)) };
    }
  }

  var api = { defaults: defaults, merge: merge, plan: plan, make: make, fmt: fmt };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.NSO_WallCradle = api;
})(typeof window !== 'undefined' ? window : globalThis);
