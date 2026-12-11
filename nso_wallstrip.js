/* nso_wallstrip.js - Wall strips: printed uprights that stick to the wall (hook-and-loop tape on the back), stand on the desk
   or floor on a foot, lock end to end without a screw, take a screw anywhere up their front, and can carry a shelf bracket on
   top. Made from a spec (headless, THREE-free).

   The card is app-wallstrip.js (Generate > Wall strips); the test is tools/nso_wallstrip_test.js; docs/WALL-STRIPS.md.

   TWO ENTRY POINTS
     NSO_WallStrip.plan(spec)          synchronous, no kernel: the seams, every piece and its screw points, the bracket's
                                       outline, the warnings. The card's side view draws this; make() builds from it.
     NSO_WallStrip.make(wasm, spec)    the solids, on the Manifold kernel (wasm = NSO_CSG.load()'s module, or the vendored
                                       one under node): { ok, parts: [{ label, kind, soup, size, volume }], info, text, warnings }
                                       or { ok:false, reason }. One set: one strip (all its pieces) and its bracket.

   ON THE WALL a strip is `w` wide (across the wall), `d` deep (off the wall) and `height` tall, from the desk (y = 0) up.
   The back is flat for the tape (40 wide takes a 1 1/2 in roll). The load goes down the strip into the desk; the tape only
   keeps the strip against the wall.

   A STRIP PIECE prints on its back: the wall face is z = 0, the front (where plates screw on) is z = d, its length runs
   along y. A strip taller than the bed is cut into pieces at SEAMS; the piece above has a dovetail TONGUE on its bottom end,
   the piece below a SOCKET in its top end. The socket is open to the wall side and roofed at the front by `cap` mm (a short
   bridge when printed), so a tongue slides in from the back, and once the strip is against the wall it cannot come out:
   the wall is behind it, the cap in front, the dovetail holds it up, down and sideways. No screw.

   SCREW POINTS are blind pilot holes in the front, in two columns `spread` apart (each side of the strip's centre line) every
   `pitch` mm up, from just above the foot. Two plates that meet on a strip each take one column. The defaults fit the
   250 x 220 wall plate with its screws 8 mm in from the corners: 204 mm between a plate's rows is 12 x 17, plates stacked
   with a 1 mm gap repeat every 221 = 13 x 17, and 8 + 8 + 1 across the seam is the 17 spread. fitPlate() works these out
   for any plate. Seams are put between two rows of holes, so no screw point is lost to a joint when the pitch has room.

   THE FOOT is on the bottom piece: a toe `out` mm forward of the front and `w` wide on the desk, `toe` tall at its tip, with
   a 45 degree back up to the strip. It prints as part of the piece, no supports.

   THE BRACKET is its own piece and prints on its side (the triangle flat on the bed, so the layers run along the arm).
   A lip sits on the top end of the strip - that is where the load goes into the strip - the leg lies down the front, a brace
   runs from the leg's foot out to the arm. Two screws go down through the lip into the strip's top end (pilot holes there),
   from above, where a driver reaches; they only stop the bracket tipping forward. Pilot holes along the arm's top take a
   shelf board (a wall plate with no slots, or anything flat). */

(function (root) {
  'use strict';

  var BEDS = { p1s: { max: 246, label: 'P1S' }, a1mini: { max: 170, label: 'A1 mini' } };
  var END_DEPTH = 16;        // the pilot holes in the top end, for the bracket's screws
  var CBORE = 3.5;           // the bracket screws' heads sit this far under the arm's top
  var DECK_DEPTH = 8;        // the shelf-board pilot holes in the arm
  var HOLE_SEG = 24;

  function defaults() {
    return {
      height: 460, w: 40, d: 16, bed: 'p1s', maxLen: 246, count: 1,
      joint: { neck: 14, tip: 20, len: 8, cap: 3, fit: 0.2 },
      holes: { on: true, d: 3.4, pitch: 17, spread: 17, depth: 13 },
      foot: { on: true, out: 40, w: 60, toe: 8 },
      bracket: { on: true, arm: 240, leg: 140, thick: 24, armT: 10, legT: 8, web: 8, lip: 6, screwD: 4.2, head: 8.5, deck: true }
    };
  }

  function merge(spec) {
    var d = defaults(), s = spec || {};
    var out = JSON.parse(JSON.stringify(d));
    Object.keys(s).forEach(function (k) {
      if (s[k] && typeof s[k] === 'object' && !Array.isArray(s[k]) && d[k] && typeof d[k] === 'object') {
        Object.keys(s[k]).forEach(function (k2) { if (s[k][k2] !== undefined) out[k][k2] = s[k][k2]; });
      } else if (s[k] !== undefined) out[k] = s[k];
    });
    return out;
  }

  function fmt(x) { var r = Math.round(x * 10) / 10; return String(r); }

  /* The screw-point numbers that fit a wall plate: `rows` mm between its top and bottom screws, `inset` mm from its side edge
     to a screw, `h` its height, `w` its width, `gap` mm left between two plates. The pitch is rows / n for the n that leaves
     the smallest gap between stacked plates (12 to 30 mm pitches are tried); the spread is the two insets and the gap. */
  function fitPlate(p) {
    var rows = +p.rows, inset = +p.inset, h = +p.h, w = +p.w, gap = Math.max(0, +p.gap || 0);
    if (!(rows > 0) || !(inset > 0) || !(h > 0) || !(w > 0)) return { ok: false, reason: 'the plate has no screws to fit - give it corner screws first' };
    var best = null;
    for (var n = 1; n <= 60; n++) {
      var pitch = rows / n;
      if (pitch < 12 || pitch > 30) continue;
      var step = Math.ceil((h + gap) / pitch - 1e-9) * pitch, extra = step - h;
      if (!best || extra < best.extra - 1e-9 || (Math.abs(extra - best.extra) < 1e-9 && pitch > best.pitch)) best = { pitch: pitch, extra: extra, step: step };
    }
    if (!best) return { ok: false, reason: 'no pitch between 12 and 30 mm divides ' + fmt(rows) + ' mm' };
    var r3 = function (x) { return Math.round(x * 1000) / 1000; };
    return { ok: true, pitch: r3(best.pitch), spread: r3(2 * inset + gap), across: r3(w + gap), up: r3(best.step), gapUp: r3(best.extra), gapAcross: gap };
  }

  /* ------------------------------------------------------------------ the plan */

  function plan(specIn) {
    var s = merge(specIn), warnings = [];
    var no = function (why) { return { ok: false, reason: why, spec: s }; };
    var H = +s.height, W = +s.w, D = +s.d, J = s.joint, Ho = s.holes, F = s.foot, B = s.bracket;
    if (!(H >= 40)) return no('the strip must be at least 40 mm tall');
    if (!(W >= 12)) return no('the strip must be at least 12 mm wide');
    if (!(D >= 6)) return no('the strip must be at least 6 mm deep');
    var bed = BEDS[s.bed] || null, maxLen = bed ? bed.max : +s.maxLen;
    if (!(maxLen >= 60)) return no('the longest piece must be 60 mm or more');
    var nk = +J.neck, tp = +J.tip, len = +J.len, cap = +J.cap, fit = Math.max(0, +J.fit || 0);
    if (!(nk >= 4) || !(tp > nk) || !(len >= 4)) return no('the dovetail needs a neck of 4 mm or more, a tip wider than the neck and a length of 4 mm or more');
    if (!(tp + 2 * fit <= W - 8)) return no('the dovetail tip must leave 4 mm of strip each side of it - make the tip narrower or the strip wider');
    if (!(cap >= 1.2) || !(cap <= D - 4)) return no('the cap must be 1.2 mm or more and leave 4 mm of depth for the tongue');

    var footTop = 0;
    if (F.on) {
      if (!(+F.out >= 5) || !(+F.toe >= 2)) return no('the foot must come 5 mm or more forward and be 2 mm or more tall at the toe');
      if (!(+F.w >= W)) return no('the foot cannot be narrower than the strip');
      footTop = +F.toe + +F.out;
      if (footTop > H - 20) return no('the foot is as tall as the strip - make the strip taller or the foot shorter');
    }

    /* screw points */
    var hr = Math.max(0.5, +Ho.d / 2), pitch = +Ho.pitch, spread = +Ho.spread, hd = +Ho.depth;
    var ys = [], y0 = 0, xs = [];
    if (Ho.on) {
      if (!(pitch >= 2 * hr + 2)) return no('the holes would run into each other - the pitch must be the hole and 2 mm more');
      if (!(hd >= 3) || !(hd <= D - 1.2)) return no('the pilot holes must be 3 mm or more deep and stop 1.2 mm short of the wall face');
      if (spread > 0) {
        if (!(spread >= 2 * hr + 2)) return no('the two columns would run into each other - spread them wider, or set Spread to 0 for one column');
        if (!(spread / 2 + hr + 2 <= W / 2)) return no('the hole columns are off the strip - make the strip wider or the spread narrower');
        xs = [-spread / 2, spread / 2];
      } else xs = [0];
      y0 = footTop + Math.max(8, hr + 3);
      var top = H - (B.on ? END_DEPTH + hr + 2 : hr + 3);
      for (var y = y0; y <= top + 1e-9; y += pitch) ys.push(y);
    }

    /* seams: between two rows of holes when the pitch has room for the joint, else wherever the length says */
    var room = Ho.on ? pitch - 2 * hr - (len + fit) : 0, onGrid = Ho.on && room >= 2 && ys.length > 1;
    var off = hr + room / 2;                                   // a seam sits this far under a row of holes
    var snap = function (t) {
      if (!onGrid) return Math.round(t * 2) / 2;
      var k = Math.round((t + off - y0) / pitch);
      return y0 + k * pitch - off;
    };
    var seams = null, shifts = onGrid ? [0, pitch, -pitch, 2 * pitch, -2 * pitch] : [0];
    for (var n = Math.max(1, Math.ceil(H / maxLen - 1e-9)); n <= 80 && !seams; n++) {
      for (var si = 0; si < shifts.length && !seams; si++) {
        var cut = [], good = true, prev = 0;
        for (var i = 1; i < n && good; i++) {
          var sy = snap(H * i / n) + shifts[si], piece = sy - prev + (i > 1 ? len : 0);
          if (!(sy > prev + len + 12) || piece > maxLen + 1e-9 || sy < footTop + len + 6) good = false;
          cut.push(sy); prev = sy;
        }
        if (good) {
          var last = H - prev + (n > 1 ? len : 0);
          if (last > maxLen + 1e-9 || (n > 1 && H - prev < (B.on ? END_DEPTH + 8 : 12))) good = false;
        }
        if (good) seams = cut;
      }
    }
    if (!seams) return no('the strip cannot be cut into pieces of ' + fmt(maxLen) + ' mm or less - make the longest piece longer');

    /* pieces */
    var edges = [0].concat(seams, [H]), segs = [], lost = 0;
    for (var q = 0; q < edges.length - 1; q++) {
      var a = edges[q], b = edges[q + 1], isTop = q === edges.length - 2, isBot = q === 0;
      var mine = [];
      ys.forEach(function (yy) {
        if (yy < a || yy >= b) return;
        /* a hole clear of this piece's socket (below its top seam) and of its bottom end */
        var inSocket = !isTop && yy + hr + 1.2 > b - (len + fit);
        var atBottom = !isBot && yy - hr - 1.2 < a;
        if (inSocket || atBottom) { lost++; return; }
        mine.push(yy - a);
      });
      segs.push({
        i: q, y0: a, y1: b, len: b - a, printLen: b - a + (isBot ? 0 : len), tongue: !isBot, socket: !isTop,
        foot: isBot && !!F.on, endHoles: isTop && !!B.on, holes: mine,
        label: isBot && F.on ? 'Strip foot' : isTop && edges.length > 2 ? 'Strip top' : 'Strip'
      });
    }
    if (lost) warnings.push(lost + ' row' + (lost === 1 ? '' : 's') + ' of screw points left out at the joints');
    if (F.on && D + +F.out > 250) warnings.push('the foot piece is ' + fmt(D + +F.out) + ' mm tall on the bed');

    /* the bracket: its outline in the side view, a = mm off the wall, b = mm above the strip's top */
    var br = null;
    if (B.on) {
      var arm = +B.arm, leg = +B.leg, bt = +B.thick, armT = +B.armT, legT = +B.legT, web = +B.web, lip = Math.max(0, +B.lip || 0);
      var sd = Math.max(1, +B.screwD), head = Math.max(sd, +B.head || sd);
      if (!(arm >= D + legT + 40)) return no('the arm must reach 40 mm or more past the leg');
      if (!(leg >= 30)) return no('the leg must be 30 mm or more');
      if (leg > H - footTop) return no('the leg is longer than the strip above the foot');
      if (!(armT >= CBORE + 3) || !(legT >= 3) || !(web >= 3)) return no('the bracket needs an arm of ' + fmt(CBORE + 3) + ' mm or more, and a leg and web of 3 mm or more');
      if (!(bt >= head + 4.5)) return no('the bracket must be ' + fmt(head + 4.5) + ' mm or more thick to take its screw heads');
      if (bt > W) return no('the bracket cannot be thicker than the strip is wide');
      if (D < sd + 6) return no('the strip is too shallow for the bracket screws in its top end - make it ' + fmt(sd + 6) + ' mm or more deep');
      var lipW = lip > 0 ? 6 : 0, zE = arm - Math.max(20, arm * 0.12);
      var outer = [[0, 0], [D, 0], [D, -leg], [D + legT, -leg], [zE, 0], [arm, 0]];
      if (lip > 0) outer.push([arm, armT + lip], [arm - lipW, armT + lip], [arm - lipW, armT]);
      else outer.push([arm, armT]);
      outer.push([0, armT]);
      var two = bt >= 2 * head + 5, cx = two ? [bt / 4, 3 * bt / 4] : [bt / 2];
      var deck = [];
      if (B.deck) for (var da = D + legT + 20; da <= arm - lipW - 8; da += 40) deck.push(da);
      br = { outer: outer, tri: [[D + legT, -leg], [zE, 0], [D + legT, 0]], web: web, thick: bt, arm: arm, leg: leg, armT: armT, lip: lip,
        screwD: sd, head: head, screwsC: cx, deck: deck, size: { a: arm, b: leg + armT + lip } };
      var bedW = (bed ? bed.max : maxLen) + 10;
      if (Math.max(br.size.a, br.size.b) > bedW || Math.min(br.size.a, br.size.b) > bedW) warnings.push('the bracket is ' + fmt(br.size.a) + ' x ' + fmt(br.size.b) + ' mm on its side - too big for the bed, shorten the arm');
      if (ys.length && H - leg > ys[0]) { /* plates go below the leg */ }
    }

    return {
      ok: true, spec: s, height: H, w: W, d: D, maxLen: maxLen, footTop: footTop, seams: seams, segs: segs,
      holeYs: ys, holeXs: xs, holeR: hr, onGrid: onGrid, lost: lost, bracket: br, endXs: br ? br.screwsC.map(function (c) { return c - br.thick / 2; }) : [],
      shelfTop: br ? H + br.armT : null, warnings: warnings
    };
  }

  /* The kernel's mesh as a triangle soup (a triangle two of whose corners are one float is dropped - see nso_wallplate.js). */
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

  /* ------------------------------------------------------------------ the solids */

  function make(wasm, specIn) {
    var P = plan(specIn);
    if (!P.ok) return P;
    if (!wasm || !wasm.CrossSection || !wasm.Manifold) return { ok: false, reason: 'the solid kernel (Manifold) is not loaded' };
    var s = P.spec, CS = wasm.CrossSection, MF = wasm.Manifold, W = P.w, D = P.d, J = s.joint;
    var nk = +J.neck, tp = +J.tip, len = +J.len, cap = +J.cap, fit = Math.max(0, +J.fit || 0);
    var bin = [];
    function k(o) { if (o) bin.push(o); return o; }
    function free() { for (var i = bin.length - 1; i >= 0; i--) { try { bin[i].delete(); } catch (e) { /* freed */ } } bin.length = 0; }
    try {
      /* the dovetail in plan, shoulder at y = 0, tip at y = -len, running 2 mm up into the piece it belongs to; corners eased */
      var dove = k(new CS([[[-tp / 2, -len], [tp / 2, -len], [nk / 2, 2], [-nk / 2, 2]]], 'Positive'));
      var ease = Math.min(0.8, nk / 4, len / 4);
      dove = k(k(dove.offset(-ease, 'Round', 2, 16)).offset(ease, 'Round', 2, 16));
      var socketCS = fit > 0 ? k(dove.offset(fit, 'Round', 2, 16)) : dove;
      /* a cylinder along +y: from y = 0 to h */
      var alongY = function (h, r) { return k(k(MF.cylinder(h, r, r, HOLE_SEG)).rotate([-90, 0, 0])); };

      var parts = [], cursor = 0, total = 0, GAP = 6;
      var put = function (solid, label, kind) {
        solid = k(solid.simplify(1e-4));
        var bb = solid.boundingBox();
        solid = k(solid.translate([cursor - bb.min[0], -bb.min[1], -bb.min[2]]));
        var size = { x: bb.max[0] - bb.min[0], y: bb.max[1] - bb.min[1], z: bb.max[2] - bb.min[2] }, vol = solid.volume();
        parts.push({ label: label, kind: kind, soup: soupOf(solid.getMesh()), size: size, volume: vol });
        cursor += size.x + GAP; total += vol;
      };

      P.segs.forEach(function (g) {
        var L = g.len;
        var solid = k(k(CS.square([W, L], false)).translate([-W / 2, 0]).extrude(D));
        if (g.tongue) solid = k(solid.add(k(dove.extrude(D - cap - fit))));
        if (g.foot) {
          var F = s.foot, out = +F.out, toe = +F.toe, fw = +F.w;
          var prof = k(new CS([[[0, 0], [D + out, 0], [D + out, toe], [D, toe + out], [0, toe + out]]], 'Positive'));
          /* extruded along the kernel's z, then turned so that runs across the strip: (a, b, c) -> (-c, b, a) */
          solid = k(solid.add(k(k(k(prof.extrude(fw)).rotate([0, -90, 0])).translate([fw / 2, 0, 0]))));
        }
        var cuts = [];
        if (g.socket) cuts.push(k(k(k(socketCS.translate([0, L])).extrude(D - cap + 1)).translate([0, 0, -1])));
        var hd = +s.holes.depth;
        g.holes.forEach(function (y) {
          P.holeXs.forEach(function (x) { cuts.push(k(k(MF.cylinder(hd + 1, P.holeR, P.holeR, HOLE_SEG)).translate([x, y, D - hd]))); });
        });
        if (g.endHoles) P.endXs.forEach(function (x) { cuts.push(k(alongY(END_DEPTH + 1, P.holeR).translate([x, L - END_DEPTH, D / 2]))); });
        if (cuts.length) solid = k(solid.subtract(k(MF.union(cuts))));
        put(solid, g.label, 'strip');
      });

      if (P.bracket) {
        var B = P.bracket, bt = B.thick;
        var shape = k(new CS([B.outer], 'Positive'));
        var win = k(k(new CS([B.tri], 'Positive')).offset(-B.web, 'Round', 2, 24));
        if (!win.isEmpty() && win.area() > 60) shape = k(shape.subtract(win));
        var body = k(shape.extrude(bt)), holes = [];
        B.screwsC.forEach(function (c) {
          holes.push(k(alongY(B.armT + 2, B.screwD / 2).translate([D / 2, -1, c])));
          holes.push(k(alongY(CBORE + 1, B.head / 2).translate([D / 2, B.armT - CBORE, c])));
        });
        B.deck.forEach(function (a) { holes.push(k(alongY(DECK_DEPTH + 1, P.holeR).translate([a, B.armT - DECK_DEPTH, bt / 2]))); });
        if (holes.length) body = k(body.subtract(k(MF.union(holes))));
        put(body, 'Shelf bracket', 'bracket');
      }

      if (!parts.length) { free(); return { ok: false, reason: 'nothing was left to make' }; }
      var nSeg = P.segs.length, pts = 0;
      P.segs.forEach(function (g) { pts += g.holes.length * P.holeXs.length; });
      var text = fmt(P.height) + ' mm strip, ' + (nSeg === 1 ? 'one piece' : nSeg + ' pieces (' + P.segs.map(function (g) { return fmt(g.printLen); }).join(' + ') + ' mm)') +
        ', ' + pts + ' screw point' + (pts === 1 ? '' : 's') + (s.foot.on ? ', foot' : '') +
        (P.bracket ? ', bracket - shelf top ' + fmt(P.shelfTop) + ' mm up' : '') + ', ' + fmt(total / 1000) + ' cm³';
      var warnings = P.warnings.slice();
      free();
      return { ok: true, parts: parts, info: { pieces: nSeg, screwPoints: pts, bracket: !!P.bracket, volume: total, shelfTop: P.shelfTop, seams: P.seams.slice() }, text: text, warnings: warnings, plan: P };
    } catch (err) {
      free();
      if (typeof process !== 'undefined' && process.env && process.env.WS_DEBUG) console.error(err);
      return { ok: false, reason: 'the kernel failed: ' + (err && err.message ? err.message : String(err)) };
    }
  }

  var api = { defaults: defaults, merge: merge, plan: plan, make: make, fitPlate: fitPlate, BEDS: BEDS, fmt: fmt, END_DEPTH: END_DEPTH };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.NSO_WallStrip = api;
})(typeof window !== 'undefined' ? window : globalThis);
