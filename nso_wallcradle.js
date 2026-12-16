/* nso_wallcradle.js - a tilted cradle that hangs in a wall plate's slots and carries a box (a filament changer) leaning
   forward, with no shelf. Made to a plate's PATTERN (nso_wallpattern.js) and to the Hook part's fit (nso_wallhook.js: the
   same neck, tab, catch and click, so a fit proven on a test hook carries over). Headless, THREE-free.

     NSO_WallCradle.plan(spec, pattern, hookSpec)          no kernel: the side outline as polygons, the numbers, the warnings
     NSO_WallCradle.make(wasm, spec, pattern, hookSpec)    the solids: { ok, parts: [{ label, kind, soup, size, volume,
                                                           origin, shift }], info, text, warnings } or { ok:false, reason }
                                                           (a part in its own frame is its soup moved by origin - shift in x, origin in y)

   ONE CRADLE IS TWO HALVES AND A SPINE, three flat pieces that each print lying on a face with nothing overhanging:
     - the HALVES are mirror images, each on its OUTER face, and go together inner face to inner face. Each has its hooks
       on its outer face - the face on the bed - so the cradle hangs from BOTH EDGES, the two columns `span` slot pitches
       apart. A half is therefore span x pitch / 2 + half a blade thick: the plate decides the cradle's thickness (36.7 mm
       on a 32 mm stagger, which covers three columns of slots)
     - the SPINE is a plate as thick as a hook's blade, sandwiched DEAD CENTRE in a pocket the halves leave between them:
       a strip down the back with hooks in the MIDDLE column of slots (on a staggered plate those are the rows between the
       halves' - so the cradle is hooked in three columns), a rail along the deck and arm, and the COMB's teeth standing
       above the arm. Pegs on half A go through the rail into half B (two under the teeth, one in the deck): the spine cannot
       lift, slide or lean, and they are what ties the middle hooks to the halves. Two more pegs along the bottom line
       the halves up.

   THE SIDE OUTLINE, a = mm out from the plate's front face, b = mm up from the bottom of the TOP slot it hangs in:
     the BACK lies on the plate, from just above the top slot down past the lowest hook
     HOOKS, `hooks` to a half, one in every slot down one column (every second row on a staggered plate)
     the DECK runs level from the back's top out to `standoff` (room for a lid and cables behind the box), then the ARM
       falls away forward at `tilt` degrees for `arm` mm - the box sits on it
     the STRUT runs level along the bottom, the POST stands at the front between strut and arm, and DIAGONALS zig-zag
       between arm and strut (a truss: it prints on its side, so the openings cost nothing)
     a REAR FIN (0 = none, the default) square to the arm at its top end; a FRONT LIP (0 = none) at its lower end

   THE COMB. The box's end wall has ribs running up it every `pitch` mm, the first `combBack` down the arm; a solid ridge
   cannot go up inside it. The comb is the spine's top edge: TEETH standing `combH` above the arm, one between each pair of
   ribs (pitch less `gap` long). The ribs bear on the teeth's ends - that is what keeps a leaning box from
   sliding down the arm - and the comb passes it to the pegs and the end of its slot.

   LOAD: the hooks carry the weight in the slots (their necks) and the top hooks hold the pull (their tabs); the back's foot
   pushes on the plate. All of it goes into the PLATE, between its corner screws - not straight into a strip. */

(function (root) {
  'use strict';

  var RAIL = 8;              // how deep the comb's rail sits in the arm
  var PEG = 5, PEG_FIT = 0.3;

  function WHm() { return typeof NSO_WallHook !== 'undefined' ? NSO_WallHook : (typeof require === 'function' ? require('./nso_wallhook.js') : null); }
  function defaults() {
    return { hooks: 5, span: 0, tilt: 18, standoff: 25, arm: 200, armT: 12, frame: 8, web: 6, rearFin: 0, lip: 0,
      comb: true, combH: 12, combBack: 35, pitch: 75, gap: 4, teeth: 2, combFit: 0.2, make: 'pair', bed: 256 };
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
    var n = Math.round(+s.hooks), th = +s.tilt * Math.PI / 180, so = +s.standoff, arm = +s.arm, armT = +s.armT, fr = +s.frame, web = +s.web;
    if (!(n >= 1) || n > 12) return no('1 to 12 hooks');
    if (n > 1 && !H.col) return no('this plate\'s slots are not on one grid - only one hook can be placed');
    var px = +pattern.px;
    if (!(px > 0)) return no('this plate\'s slots are not on one grid across - the two columns of hooks cannot be placed');
    /* the two columns of hooks: span pitches apart (0 = the fewest that make the cradle 30 mm or more; on a plain grid an
       even number, so that there is a column of slots in the middle for the spine) */
    var stag = pattern.layout === 'stagger', span = Math.round(+s.span) > 0 ? Math.round(+s.span) : Math.max(1, Math.ceil((30 - H.blade) / px));
    if (!(Math.round(+s.span) > 0) && !stag && span % 2) span++;
    var halfT = span * px / 2 + H.blade / 2, T = 2 * halfT;
    if (!(halfT >= H.blade + 3.5)) return no('the cradle would be ' + fmt(T) + ' mm thick - set Span to ' + Math.ceil((2 * (H.blade + 3.5) - H.blade) / px) + ' or more');
    if (!(+s.tilt >= 0) || +s.tilt > 45) return no('the tilt is 0 to 45 degrees');
    if (!(fr >= 6) || !(armT >= 4) || !(web >= 2)) return no('the frame must be 6 mm or more, the arm 4 or more, the web 2 or more');
    if (!(so >= fr)) return no('the stand-off cannot be less than the frame (' + fmt(fr) + ' mm)');
    if (!(arm >= 40)) return no('the arm must be 40 mm or more');
    var col = H.col || 0, seat = H.seat, neck = H.neck, katch = +H.spec.catch;
    var bTop = seat + neck + 3, bBot = -(n - 1) * col + seat - katch - 8;
    var d = [Math.cos(th), -Math.sin(th)], nrm = [Math.sin(th), Math.cos(th)];      // down the arm, and square up from it
    var R = [so, bTop], F = [R[0] + arm * d[0], R[1] + arm * d[1]];
    var drop = armT / Math.cos(th);                                                 // the arm's depth, measured straight down
    if (F[1] - drop < bBot + fr + 12) bBot = F[1] - drop - fr - 12;                 // keep a truss under the arm's lower end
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
    /* hooks: the Hook part's neck and tab, in every slot down the column; the click on the top one only */
    var g = H.grip, tabT = +H.spec.tab, hooks = [];
    for (var k = 0; k < n; k++) {
      var o = -k * col;
      hooks.push({ n: 'neck', pts: [[-g - 0.01, o + seat], [0.01, o + seat], [0.01, o + seat + neck], [-g - 0.01, o + seat + neck]] });
      hooks.push({ n: 'tab', pts: [[-g - tabT, o + seat - katch], [-g, o + seat - katch], [-g, o + seat + neck], [-g - tabT, o + seat + neck]] });
    }
    /* pegs that line the halves up: two along the strut, and (with a comb) two through the comb's rail */
    var pegs = [{ p: [fr + Math.min(24, (F[0] - 2 * fr) / 4), bBot + fr / 2], comb: false }, { p: [F[0] - fr - Math.min(24, (F[0] - 2 * fr) / 4), bBot + fr / 2], comb: false }];
    /* THE SPINE: a strip down the back with the middle column's hooks, a rail RAIL deep along the deck and arm, the comb's
       teeth above the arm between the ribs */
    var cH = +s.combH, cB = +s.combBack, pitch = +s.pitch, gap = +s.gap, nT = s.comb ? Math.round(+s.teeth) : 0, cf = Math.max(0, +s.combFit || 0);
    if (!(armT >= RAIL + 3)) return no('the arm must be ' + fmt(RAIL + 3) + ' mm or more to take the spine\'s rail');
    var teeth = [], r1 = arm - 10, cL = pitch - gap;
    if (nT > 0) {
      if (nT > 8) return no('8 teeth at most');
      if (!(cH >= 1)) return no('the teeth must stand 1 mm or more');
      if (!(gap >= 0)) return no('the gap for a rib cannot be less than 0');
      if (!(cL >= 12)) return no('a tooth must be 12 mm or more long - widen the pitch or narrow the gap');
      if (cB + gap / 2 < 2) return no('the first rib is too close to the arm\'s top end - From top must be ' + fmt(2 - gap / 2) + ' or more');
      r1 = cB + nT * pitch - gap / 2 + 6;
      if (r1 > arm - 2 + 1e-9) return no('the teeth run off the end of the arm: ' + nT + ' of them need an arm of ' + fmt(Math.ceil(r1 + 2)) + ' mm - use fewer teeth or a longer arm');
      for (var ti = 0; ti < nT; ti++) { var t0 = cB + ti * pitch + gap / 2; teeth.push({ t0: t0, t1: t0 + cL, pts: [at(t0, -1), at(t0 + cL, -1), at(t0 + cL, cH), at(t0, cH)] }); }
    }
    /* the middle column: on a stagger with an odd span its slots are the rows between; with an even span, and on a grid
       with an even one, the same rows; on a grid with an odd span there is no column there */
    var mid = [], midHooks = [];
    if (stag && span % 2) for (var m1 = 0; m1 < n - 1; m1++) mid.push(-(m1 + 0.5) * col);
    else if (span % 2 === 0) for (var m2 = 0; m2 < n; m2++) mid.push(-m2 * col);
    mid.forEach(function (o) {
      midHooks.push({ n: 'neck', pts: [[-g - 0.01, o + seat], [0.01, o + seat], [0.01, o + seat + neck], [-g - 0.01, o + seat + neck]] });
      midHooks.push({ n: 'tab', pts: [[-g - tabT, o + seat - katch], [-g, o + seat - katch], [-g, o + seat + neck], [-g - tabT, o + seat + neck]] });
    });
    var sLow = mid.length ? Math.max(bBot, mid[mid.length - 1] + seat - katch - 8) : bTop - RAIL;
    var body = [];                                                 // what sits in the halves' pocket
    if (mid.length) body.push([[0, sLow], [fr, sLow], [fr, bTop], [0, bTop]]);
    body.push([[0, bTop - RAIL], [so + 0.01, bTop - RAIL], [so + 0.01, bTop], [0, bTop]]);
    body.push([at(0, -RAIL), at(r1, -RAIL), at(r1, 0), at(0, 0)]);
    var pegT = nT >= 2 ? [teeth[0].t0 + cL / 2, teeth[nT - 1].t0 + cL / 2] : nT === 1 ? [teeth[0].t0 + cL * 0.25, teeth[0].t0 + cL * 0.75] : [r1 * 0.25, r1 * 0.8];
    pegT.forEach(function (t) { pegs.push({ p: at(t, -RAIL / 2), comb: true, t: t }); });
    /* and one through the spine's rail in the deck, by the top hooks, where the pull is */
    if (so - fr >= 10) pegs.push({ p: [fr + (so - fr) / 2, bTop - RAIL / 2], comb: true });
    var spine = { body: body, teeth: teeth, hooks: midHooks, mid: mid, t: H.blade, fit: cf, r1: r1, low: sLow, len: cL, h: cH, pitch: pitch, gap: gap,
      open: [at(-2, -1), at(r1 + cf, -1), at(r1 + cf, 2), at(-2, 2)],
      ribs: nT ? teeth.map(function (q) { return q.t0 - gap / 2; }).concat([teeth[nT - 1].t1 + gap / 2]) : [] };
    var comb = nT ? spine : null;
    var all = polys.concat(hooks).map(function (q) { return q.pts; });
    var lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    all.forEach(function (pts) { pts.forEach(function (p) { if (p[0] < lo[0]) lo[0] = p[0]; if (p[1] < lo[1]) lo[1] = p[1]; if (p[0] > hi[0]) hi[0] = p[0]; if (p[1] > hi[1]) hi[1] = p[1]; }); });
    var size = { a: hi[0] - lo[0], b: hi[1] - lo[1], c: T };
    if (Math.max(size.a, size.b) > +s.bed) warnings.push('a half is ' + fmt(size.a) + ' x ' + fmt(size.b) + ' mm on the bed - over ' + fmt(+s.bed) + ': shorten the arm, or use fewer hooks');
    H.warnings.forEach(function (w) { if (!/Second slot/.test(w)) warnings.push(w); });
    return { ok: true, spec: s, pattern: pattern, hook: H, polys: polys, hooks: hooks, bump: H.bump, comb: comb, spine: spine, pegs: pegs, blade: H.blade, col: col, n: n,
      span: span, across: span * px, halfT: halfT, thick: T, R: R, F: F, bTop: bTop, bBot: bBot, back: bTop - bBot, reach: F[0], fall: R[1] - F[1],
      bounds: { a0: lo[0], a1: hi[0], b0: lo[1], b1: hi[1] }, size: size, warnings: warnings };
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
    var CS = wasm.CrossSection, MF = wasm.Manifold, bin = [], hT = P.halfT, C = P.comb, S = P.spine;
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
      var hk = k(CS.union(P.hooks.map(function (q) { return cs(q.pts); })));
      hk = k(k(hk.offset(-0.3, 'Round', 2, 12)).offset(0.3, 'Round', 2, 12));
      if (P.bump) hk = k(hk.add(cs(P.bump)));
      /* a half, lying on its outer face: z = 0 the outer face (hooks), z = hT the inner face */
      var base = k(k(frame.extrude(hT)).add(k(hk.extrude(P.blade))));
      /* the spine's pocket, half of it in each half: its body grown by the fit, and open above the arm for the teeth */
      var pocket = S.t / 2 + 0.1, sbody = k(CS.union(S.body.map(cs)));
      var slot = k(k(S.fit > 0 ? k(sbody.offset(S.fit, 'Round', 2, 12)) : sbody).add(cs(S.open)));
      base = k(base.subtract(k(k(slot.extrude(pocket + 1)).translate([0, 0, hT - pocket]))));
      var cyl = function (p, r, z0, z1) { return k(k(MF.cylinder(z1 - z0, r, r, 32)).translate([p[0], p[1], z0])); };
      /* half A carries the pegs: plain ones 3 mm proud; the comb's from the slot's floor, through the comb, 3 mm into B */
      var pegsA = P.pegs.map(function (q) { return q.comb ? cyl(q.p, PEG / 2, hT - pocket - 0.5, hT + pocket + 3) : cyl(q.p, PEG / 2, hT - 0.5, hT + 3); });
      var halfA = k(k(base.add(k(MF.union(pegsA)))).simplify(1e-4));
      /* half B has the sockets, then is mirrored in the bed's plane so that it too lies on its outer face */
      var socks = P.pegs.map(function (q) { return cyl(q.p, PEG / 2 + PEG_FIT / 2, hT - (q.comb ? pocket : 0) - 3.6, hT + 1); });
      var halfB0 = k(k(base.subtract(k(MF.union(socks)))).simplify(1e-4));
      var bbA = halfA.boundingBox(), origin = [bbA.min[0], bbA.min[1]];
      var size = { x: bbA.max[0] - bbA.min[0], y: bbA.max[1] - bbA.min[1], z: bbA.max[2] - bbA.min[2] };
      var A = k(halfA.translate([-origin[0], -origin[1], 0]));
      var B = k(k(k(halfB0.translate([-origin[0], -origin[1], 0])).mirror([1, 0, 0])).translate([size.x, 0, 0]));
      var volA = A.volume(), volB = B.volume(), sizeB = { x: size.x, y: size.y, z: hT };
      /* the spine, lying on a face: its body kept inside the frame's outline, its hooks and teeth, the pegs' holes */
      var sp = k(sbody.intersect(frame));
      var extra = S.hooks.map(function (q) { return cs(q.pts); });
      if (extra.length) { var mh = k(CS.union(extra)); mh = k(k(mh.offset(-0.3, 'Round', 2, 12)).offset(0.3, 'Round', 2, 12)); if (P.bump && S.mid.length && Math.abs(S.mid[0]) < 1e-9) mh = k(mh.add(cs(P.bump))); sp = k(sp.add(mh)); }
      if (S.teeth.length) sp = k(sp.add(k(CS.union(S.teeth.map(function (q) { return cs(q.pts); })))));
      var cm = k(sp.extrude(S.t));
      var through = P.pegs.filter(function (q) { return q.comb; });
      cm = k(k(cm.subtract(k(MF.union(through.map(function (q) { return cyl(q.p, PEG / 2 + PEG_FIT / 2, -1, S.t + 1); }))))).simplify(1e-4));
      var cb = cm.boundingBox(), corigin = [cb.min[0], cb.min[1]];
      var comb = k(cm.translate([-cb.min[0], -cb.min[1], 0]));
      var csize = { x: cb.max[0] - cb.min[0], y: cb.max[1] - cb.min[1], z: S.t }, cvol = comb.volume();
      var parts = [], cursor = 0, sets = P.spec.make === 'one' ? 1 : 2;
      var put = function (m, label, kind, sz, vol, org, mirrored) {
        var mm = k(m.translate([cursor, 0, 0]));
        parts.push({ label: label, kind: kind, soup: soupOf(mm.getMesh()), size: sz, volume: vol, origin: org, shift: cursor, mirrored: !!mirrored });
        cursor += sz.x + 6;
      };
      for (var si = 0; si < sets; si++) { put(A, 'Cradle half A', 'half', size, volA, origin, false); put(B, 'Cradle half B', 'half', sizeB, volB, origin, true); }
      for (var ci = 0; ci < sets; ci++) put(comb, 'Cradle spine', 'spine', csize, cvol, corigin, false);
      var p = P.pattern, text = (sets === 2 ? 'A pair of cradles' : 'One cradle') + ', each two halves ' + fmt(hT) + ' mm thick (' + fmt(P.thick) + ' together), ' + fmt(size.x) + ' x ' + fmt(size.y) + ' mm on the bed: ' +
        P.n + ' hook' + (P.n === 1 ? '' : 's') + ' down each edge, the two columns ' + fmt(P.across) + ' mm apart' + (S.mid.length ? ', and ' + S.mid.length + ' down the middle on the spine' : '') + ', in ' + fmt(p.slot.w) + ' x ' + fmt(p.slot.l) + ' slots; back ' + fmt(P.back) + ' mm tall; the box ' + fmt(P.spec.standoff) + ' mm off the plate and leaning ' +
        fmt(P.spec.tilt) + '° (its front ' + fmt(P.fall) + ' mm lower); ' + fmt((volA + volB) / 1000) + ' cm³ a cradle' +
        '; a ' + fmt(S.t) + ' mm spine dead centre' + (C ? ', its comb ' + C.teeth.length + (C.teeth.length === 1 ? ' tooth ' : ' teeth ') + fmt(C.len) + ' long and ' + fmt(C.h) + ' tall between ribs ' + fmt(C.pitch) + ' mm apart, the first ' + fmt(C.ribs[0]) + ' mm down the arm' : ', no comb');
      var warnings = P.warnings.slice();
      free();
      return { ok: true, parts: parts, info: { hooks: P.n, thick: P.thick, halfT: hT, across: P.across, reach: P.reach, back: P.back, fall: P.fall, comb: !!C, teeth: C ? C.teeth.length : 0, midHooks: S.mid.length, hookCount: 2 * P.n + S.mid.length,
        volume: volA + volB, cradles: sets, pieces: parts.length }, text: text, warnings: warnings, plan: P };
    } catch (err) {
      free();
      if (typeof process !== 'undefined' && process.env && process.env.WS_DEBUG) console.error(err);
      return { ok: false, reason: 'the kernel failed: ' + (err && err.message ? err.message : String(err)) };
    }
  }

  var api = { defaults: defaults, merge: merge, plan: plan, make: make, fmt: fmt, RAIL: RAIL, PEG: PEG };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.NSO_WallCradle = api;
})(typeof window !== 'undefined' ? window : globalThis);
