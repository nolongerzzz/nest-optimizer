/* nso_wallstrip.js - Wall strips: printed uprights that stick to the wall (hook-and-loop tape on the back), stand on the desk
   or floor on a foot, lock end to end without a screw, take a screw anywhere up their front, and can carry a shelf bracket on
   top. Made from a spec (headless, THREE-free).

   The panel is app-wallstrip.js (the Wall mount card's Strip / Foot / Bracket / Rail parts); the test is tools/nso_wallstrip_test.js; docs/WALL-STRIPS.md.

   TWO ENTRY POINTS
     NSO_WallStrip.plan(spec)          synchronous, no kernel: the seams, every piece and its screw points, the bracket's
                                       outline, the warnings. The card's side view draws this; make() builds from it.
     NSO_WallStrip.make(wasm, spec, o) the solids (o.only = 'strip' | 'foot' | 'bracket' | 'rail' builds that part alone), on the Manifold kernel (wasm = NSO_CSG.load()'s module, or the vendored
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

   THE FOOT is a part of its own (so it can be printed in TPU, to take a little vibration out): a block `w` wide on the desk
   with a toe `out` mm forward of the strip's front, `toe` tall at its tip, a 45 degree back up to the strip, and the same
   capped socket in its top that a strip piece has. With Foot on the strip starts on top of it (toe + out up) and its bottom
   end has the tongue. With Foot off the strip runs from the floor, its bottom end plain or - `ends.tab` - with the tongue,
   and its top end can carry a socket (`ends.socket`) for another strip above. It prints on its back, no supports.
   THE SHOE (foot.make 'shoe' or 'both') is a TPU cup for a foot printed hard: a `sole` under the foot's flat bottom and a
   `rim` up its sides and front, `wall` thick, `shoeFit` clear - OPEN on the wall side, so it cannot hold the foot off the
   wall. It lifts the strips by the sole. It prints flat, no supports.

   THE BRACKET is its own piece and prints on its side (the triangle flat on the bed, so the layers run along the arm).
   It goes on OVER the wall plates, so they run right up to the strip's top: a lip sits on the top end of the strip - that
   is where the load goes into the strip - and reaches forward over the plates' top edge; the leg hangs down in front of the
   plates and leans on them; a brace runs from the leg's foot out to the arm. No screw: a TAB under the lip drops into a
   pocket in the strip's top end, behind a `cap` of the strip's own front, and the wall is behind it - that is what stops the
   bracket tipping forward. Below the brace the leg runs on as a HEEL with a hole each side: the plates' own lower corner
   screws go through it (longer ones: leg + plate + posts + bite), so the foot of the bracket is fixed too and cannot swing. The tab is narrower than the bracket (it sits between the two columns of screw points), so it
   prints over a little support. Pilot holes along the arm's top take a shelf board. With a bracket the rows of screw points
   are counted down from the top, so a plate's top edge is level with the strip's.

   THE HEADER RAIL lies across the wall between two strips, level with their tops, its back flat for tape like theirs. A
   dovetail on each end drops, from the front, into a socket in the side of each strip that has a floor on the wall side: the
   rail lies over those floors, so its tape holds the strips' tops to the wall, and the dovetails stop the strips spreading or
   racking. It prints front face down.

   MADE FOR A PLATE (make's o.pattern, the locked plate's pattern, and o.hook, the Hook part's fit) the rail also holds the
   TOP PLATE between its strips - see railPlate(). A PAD on its front fills the gap behind the plate (the posts' standoff,
   less 0.2), so the plate's top pushed back lands on the rail, with a POCKET behind every slot it covers so hooks still go
   in; and TABS (nso_wallbar.js's, the Hook part's neck and tab turned round) come forward through picked slots of the
   plate's top row and turn up in front of its face: the plate is held a catch high, pushed back over them and dropped, and
   its top cannot pull forward. `tabs` lists the slots by their x in the wall view (null = every slot that can take one).
   With a pad or tabs the rail prints on its back, a little support under the dovetails' ends and the tabs' catches.

   THE BOTTOM RAIL (rail.bottom) ties the strips together again at the TOP PLATE'S BOTTOM and, made for the plate, is a pad
   with pockets behind the slots (no tabs): the plate's bottom, pushed back by what hangs on it, lands on it instead of
   bending into the gap. `bottomH` tall from the plate's bottom edge up. Its sockets are cut into the strip piece that holds
   them whole - its dovetails sit as high in its band as they can go clear of a seam - so with the seams where they were,
   only the top pieces change. rail.make: what the Rail part prints - 'both', 'top' or 'bottom'.
   bracket.pocket false leaves the bracket's pocket out of the top piece (the rows of screw points stay where the bracket
   put them, and the bracket loses its tab). */

(function (root) {
  'use strict';

  var BEDS = { p1s: { max: 246, label: 'P1S' }, a1mini: { max: 170, label: 'A1 mini' } };
  var LEG_CLEAR = 0.3;       // between the plates' faces and the bracket's leg
  var RAIL_END = 0.3;        // between a rail's end and the strip's side
  var DECK_DEPTH = 8;        // the shelf-board pilot holes in the arm
  var HOLE_SEG = 24;

  function defaults() {
    return {
      height: 460, w: 40, d: 16, bed: 'p1s', maxLen: 246, count: 1,
      ends: { tab: false, socket: false },
      joint: { neck: 14, tip: 20, len: 8, cap: 3, fit: 0.2 },
      holes: { on: true, d: 3.4, pitch: 17, spread: 17, depth: 13 },
      foot: { on: true, out: 40, w: 60, toe: 8, make: 'foot', sole: 3, rim: 4, wall: 2, shoeFit: 0.3 },
      plate: { thick: 5, standoff: 5, inset: 8, rows: 204 },
      bracket: { on: true, arm: 240, leg: 220, thick: 28, armT: 10, legT: 8, web: 8, lip: 6, deck: true, cap: 5, tab: 18, screws: true, screwD: 4.2, head: 8.5, pocket: true },
      rail: { on: true, across: 251, h: 40, len: 6, neck: 12, tip: 17, floor: 3, tab: true, tabs: null, pad: true, pocketFit: 0.5, bottom: false, bottomH: 50, make: 'both' }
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
    return { ok: true, pitch: r3(best.pitch), spread: r3(2 * inset + gap), inset: r3(inset), rows: r3(rows), across: r3(w + gap), up: r3(best.step), gapUp: r3(best.extra), gapAcross: gap };
  }

  /* ------------------------------------------------------------------ the plan */

  function plan(specIn) {
    var s = merge(specIn), warnings = [];
    var no = function (why) { return { ok: false, reason: why, spec: s }; };
    var H = +s.height, W = +s.w, D = +s.d, J = s.joint, Ho = s.holes, F = s.foot, B = s.bracket, Pl = s.plate, Ra = s.rail, En = s.ends || {};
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
      if (F.make && F.make !== 'foot' && (!(+F.sole >= 1) || !(+F.rim >= 0) || !(+F.wall >= 1) || +F.rim >= +F.toe)) return no('the shoe needs a sole and a wall of 1 mm or more, and a rim lower than the toe (' + fmt(+F.toe) + ' mm)');
      footTop = +F.toe + +F.out;
      if (footTop > H - 40) return no('the foot is as tall as the strip - make the strip taller or the foot shorter');
      if (footTop < len + fit + 4) return no('the foot is too low for the socket in its top - make Toe or Out bigger');
    }
    var base = footTop, firstTongue = !!F.on || !!En.tab, topSocket = !B.on && !!En.socket;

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
      var lowest = base + Math.max(8, hr + 3);
      if (B.on) {
        /* counted down from the top: a plate's top screws put its top edge level with the strip's top, under the lip */
        var topRow = H - Math.max(hr + 3, (+Pl.inset || 0) + 0.5);
        for (var yd = topRow; yd >= lowest - 1e-9; yd -= pitch) ys.unshift(yd);
      } else for (var y = lowest; y <= H - (hr + 3) + 1e-9; y += pitch) ys.push(y);
      y0 = ys.length ? ys[0] : lowest;
    }

    /* seams: between two rows of holes when the pitch has room for the joint, else wherever the length says */
    var room = Ho.on ? pitch - 2 * hr - (len + fit) : 0, onGrid = Ho.on && room >= 2 && ys.length > 1;
    var off = hr + room / 2;                                   // a seam sits this far under a row of holes
    var snap = function (t) {
      if (!onGrid) return Math.round(t * 2) / 2;
      var k = Math.round((t + off - y0) / pitch);
      return y0 + k * pitch - off;
    };
    var topNeed = Math.max(12, B.on ? +B.tab + 8 : 0, Ra.on ? +Ra.h + 6 : 0);
    var seams = null, shifts = onGrid ? [0, pitch, -pitch, 2 * pitch, -2 * pitch] : [0];
    var span = H - base, tl0 = firstTongue ? len : 0;
    for (var n = Math.max(1, Math.ceil((span + tl0) / maxLen - 1e-9)); n <= 80 && !seams; n++) {
      for (var si = 0; si < shifts.length && !seams; si++) {
        var cut = [], good = true, prev = base;
        for (var i = 1; i < n && good; i++) {
          var sy = snap(base + span * i / n) + shifts[si], piece = sy - prev + (i > 1 ? len : tl0);
          if (!(sy > prev + len + 12) || piece > maxLen + 1e-9) good = false;
          cut.push(sy); prev = sy;
        }
        if (good) {
          var last = H - prev + (n > 1 ? len : tl0);
          if (last > maxLen + 1e-9 || (n > 1 && H - prev < topNeed)) good = false;
        }
        if (good) seams = cut;
      }
    }
    if (!seams) return no('the strip cannot be cut into pieces of ' + fmt(maxLen) + ' mm or less - make the longest piece longer');

    /* the top end: the pocket for the bracket's tab, the sockets for the rails */
    var pocket = null, rail = null;
    if (B.on && B.pocket !== false) {
      var bcap = +B.cap, tabLen = +B.tab, btk = +B.thick;
      if (!(bcap >= 2) || !(D - bcap >= 5)) return no('the bracket\'s cap must be 2 mm or more and leave 5 mm of depth for the tab - make the strip deeper');
      if (!(tabLen >= 6)) return no('the bracket\'s tab must be 6 mm or more long');
      var between = spread > 0 && Ho.on ? spread - 2 * hr - 2 * fit - 5 : -1, clash = false, tabW;
      if (!Ho.on) tabW = Math.min(btk, W - 12);
      else if (between >= 6) tabW = Math.min(btk, between);
      else { tabW = Math.min(btk, 10, W - 12); clash = true; }
      if (!(tabW >= 4)) return no('the strip is too narrow for the bracket\'s tab');
      pocket = { hw: tabW / 2 + fit, tabW: tabW, len: tabLen, depth: D - bcap, clash: clash };
    }
    if (Ra.on) {
      var rl = +Ra.len, rnk = +Ra.neck, rtp = +Ra.tip, rh = +Ra.h, rfl = +Ra.floor, across = +Ra.across;
      if (!(rh >= rtp + 8)) return no('the rail must be 8 mm taller than its dovetail tip');
      if (!(rl >= 3) || !(rnk >= 4) || !(rtp > rnk)) return no('the rail\'s dovetail needs a length of 3 mm or more, a neck of 4 or more and a tip wider than the neck');
      if (!(rfl >= 1.2) || !(D - rfl >= 5)) return no('the rail sockets\' floor must be 1.2 mm or more and leave 5 mm of depth');
      if (!(across - W - 2 * RAIL_END >= 20)) return no('the strips are too close for a rail - Across is centre to centre and must be the strip\'s width and 20 mm more');
      if (rh > H - footTop - 10) return no('the rail is taller than the strip above the foot');
      var inner = W / 2 - rl - fit;                              // how far from the centre line a socket's end is
      if (Ho.on && inner < (xs.length > 1 ? spread / 2 : 0) + hr + 2) return no('the rail sockets run into the screw points - make the strip wider or the spread narrower');
      if (pocket && inner < pocket.hw + 2) return no('the rail sockets run into the bracket\'s pocket - make the strip wider');
      rail = { len: across - W - 2 * RAIL_END, h: rh, tl: rl, neck: rnk, tip: rtp, floor: rfl, across: across };
      if (rail.len + 2 * rl > maxLen) warnings.push('the rail is ' + fmt(rail.len + 2 * rl) + ' mm long - too long for the bed');
    }

    /* the bottom rail: at the top plate's bottom edge, its dovetails as high in its band as they go clear of every seam */
    var low = null;
    if (rail && Ra.bottom) {
      var tpt = ys.length ? ys[ys.length - 1] + (+Pl.inset || 0) : H, yb = tpt - (+Pl.rows + 2 * (+Pl.inset || 0)), bh = +Ra.bottomH;
      if (!(bh >= rail.tip + 8)) return no('the bottom rail must be 8 mm taller than its dovetail tip');
      if (yb < footTop + 2) return no('the top plate\'s bottom is below the strip - the bottom rail has nowhere to go');
      if (yb + bh > H - rail.h - 2) return no('the bottom rail runs into the header rail - make it lower, or the strip taller');
      var sh = rail.tip / 2 + fit + 0.5, ycL = null;
      for (var yc2 = yb + bh - 1 - sh; yc2 >= yb + 1 + sh - 1e-9 && ycL === null; yc2 -= 0.5) {
        if (seams.every(function (sm) { return yc2 + sh < sm - 1 || yc2 - sh > sm + 1; })) ycL = yc2;
      }
      if (ycL === null) return no('a seam runs through the bottom rail\'s band where its dovetails would go - make the bottom rail taller');
      low = { y0: yb, y1: yb + bh, h: bh, yc: ycL, dyc: ycL - yb };
      if (seams.length && ycL < seams[seams.length - 1]) warnings.push('the bottom rail\'s sockets fall in a lower piece of the strip, not the top one - those pieces change too (a taller bottom rail keeps them in the top piece)');
    }

    /* pieces */
    var edges = [base].concat(seams, [H]), segs = [], lost = 0;
    for (var q = 0; q < edges.length - 1; q++) {
      var a = edges[q], b = edges[q + 1], isTop = q === edges.length - 2, isBot = q === 0;
      var mine = [];
      ys.forEach(function (yy) {
        if (yy < a || yy >= b) return;
        /* a hole clear of this piece's socket (below its top seam) and of its bottom end */
        var inSocket = (!isTop || topSocket) && yy + hr + 1.2 > b - (len + fit);
        var atBottom = (!isBot || firstTongue) && yy - hr - 1.2 < a;
        var inPocket = isTop && pocket && pocket.clash && yy + hr + 1.2 > H - pocket.len - 0.5;
        if (inSocket || atBottom || inPocket) { lost++; return; }
        mine.push(yy - a);
      });
      segs.push({
        i: q, y0: a, y1: b, len: b - a, printLen: b - a + (isBot && !firstTongue ? 0 : len), tongue: !isBot || firstTongue, socket: !isTop || topSocket,
        pocket: isTop ? pocket : null, rail: isTop ? rail : null, holes: mine, lowRail: low && low.yc > a && low.yc < b ? low.yc - a : null,
        label: edges.length < 3 ? 'Strip' : isTop ? 'Strip top' : isBot ? 'Strip base' : 'Strip'
      });
    }
    if (lost) warnings.push(lost + ' row' + (lost === 1 ? '' : 's') + ' of screw points left out at the joints' + (pocket && pocket.clash ? ' and the bracket\'s pocket' : ''));
    if (F.on && D + +F.out > 250) warnings.push('the foot is ' + fmt(D + +F.out) + ' mm tall on the bed');

    /* the bracket: its outline in the side view, a = mm off the wall, b = mm above the strip's top */
    var br = null;
    if (B.on) {
      var arm = +B.arm, leg = +B.leg, bt = +B.thick, armT = +B.armT, legT = +B.legT, web = +B.web, lip = Math.max(0, +B.lip || 0);
      var stack = Math.max(0, +Pl.thick || 0) + Math.max(0, +Pl.standoff || 0), offA = D + stack + (stack > 0 ? LEG_CLEAR : 0);
      if (!(arm >= offA + legT + 40)) return no('the arm must reach 40 mm or more past the leg');
      if (!(leg >= 30)) return no('the leg must be 30 mm or more');
      if (leg > H - footTop) return no('the leg is longer than the strip above the foot');
      if (!(armT >= 4) || !(legT >= 3) || !(web >= 3)) return no('the bracket needs an arm of 4 mm or more, and a leg and web of 3 mm or more');
      if (!(bt >= 8)) return no('the bracket must be 8 mm or more thick');
      if (bt > W) return no('the bracket cannot be thicker than the strip is wide');
      var lipW = lip > 0 ? 6 : 0, zE = arm - Math.max(20, arm * 0.12);
      /* the heel: the leg below the brace, with the plates' lower corner screws through it */
      var heel = 0, legScrew = null;
      if (B.screws && Ho.on && ys.length) {
        var sd = Math.max(1, +B.screwD), head = Math.max(sd, +B.head || sd), legBot = H - leg, withPlate = stack > 0 && +Pl.rows > 0;
        var want = withPlate ? ys[ys.length - 1] - +Pl.rows : null, yr = null, have = [];
        segs.forEach(function (g) { g.holes.forEach(function (hy) { have.push(g.y0 + hy); }); });
        if (withPlate) { if (have.some(function (v) { return Math.abs(v - want) < 1e-6; })) yr = want; }
        else have.forEach(function (v) { if (yr === null && v >= legBot + head / 2 + 1.5) yr = v; });
        var sx = xs.filter(function (x) { return Math.abs(x) + sd / 2 + 1.2 <= bt / 2; });
        if (yr !== null && yr - legBot >= head / 2 + 1.5 && yr - legBot <= 40 && leg - (yr - legBot + head / 2 + 2.5) >= 40 && sx.length) {
          heel = yr - legBot + head / 2 + 2.5;
          legScrew = { b: yr - H, xs: sx, d: sd, head: head, sink: sx.every(function (x) { return Math.abs(x) + head / 2 + 1 <= bt / 2; }), y: yr };
        } else if (withPlate) warnings.push(want !== null && !sx.length ? 'leg screws: the bracket is too thin to reach the screw columns - make it ' + fmt(spread + sd + 2.4) + ' mm or more thick'
          : 'leg screws: the leg does not end at the plate\'s lower screws - make Leg ' + fmt((+Pl.inset || 0) + 0.5 + +Pl.rows + head / 2 + 3.25) + ' mm');
      }
      var outer = [[0, 0], [offA, 0], [offA, -leg], [offA + legT, -leg]];
      if (heel > 0) outer.push([offA + legT, -leg + heel]);
      outer.push([zE, 0], [arm, 0]);
      if (lip > 0) outer.push([arm, armT + lip], [arm - lipW, armT + lip], [arm - lipW, armT]);
      else outer.push([arm, armT]);
      outer.push([0, armT]);
      var deck = [];
      if (B.deck && armT >= DECK_DEPTH + 1.5) for (var da = offA + legT + 20; da <= arm - lipW - 8; da += 40) deck.push(da);
      br = { outer: outer, tri: [[offA + legT, -leg + heel], [zE, 0], [offA + legT, 0]], heel: heel, legScrew: legScrew, legT: legT, web: web, thick: bt, arm: arm, leg: leg, armT: armT, lip: lip, off: offA,
        tab: pocket ? { a1: pocket.depth - fit, len: pocket.len, w: pocket.tabW } : null, deck: deck, size: { a: arm, b: leg + armT + lip } };
      var bedW = (bed ? bed.max : maxLen) + 10;
      if (Math.max(br.size.a, br.size.b) > bedW || Math.min(br.size.a, br.size.b) > bedW) warnings.push('the bracket is ' + fmt(br.size.a) + ' x ' + fmt(br.size.b) + ' mm on its side - too big for the bed, shorten the arm or the leg');
    }

    return {
      ok: true, spec: s, height: H, w: W, d: D, maxLen: maxLen, footTop: footTop, base: base, foot: F.on ? { out: +F.out, w: +F.w, toe: +F.toe, h: footTop } : null, seams: seams, segs: segs,
      holeYs: ys, holeXs: xs, holeR: hr, onGrid: onGrid, lost: lost, bracket: br, pocket: pocket, rail: rail, lowRail: low, plateTop: B.on && ys.length ? ys[ys.length - 1] + (+Pl.inset || 0) : null,
      topPlateTop: ys.length ? ys[ys.length - 1] + (+Pl.inset || 0) : H,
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

  function make(wasm, specIn, opts) {
    var P = plan(specIn);
    if (!P.ok) return P;
    if (!wasm || !wasm.CrossSection || !wasm.Manifold) return { ok: false, reason: 'the solid kernel (Manifold) is not loaded' };
    var s = P.spec, CS = wasm.CrossSection, MF = wasm.Manifold, W = P.w, D = P.d, J = s.joint;
    var nk = +J.neck, tp = +J.tip, len = +J.len, cap = +J.cap, fit = Math.max(0, +J.fit || 0);
    var only = opts && opts.only ? opts.only : null, wants = function (kind) { return !only || only === kind; };
    var bin = [];
    function k(o) { if (o) bin.push(o); return o; }
    function free() { for (var i = bin.length - 1; i >= 0; i--) { try { bin[i].delete(); } catch (e) { /* freed */ } } bin.length = 0; }
    try {
      /* the dovetail in plan, shoulder at y = 0, tip at y = -len, running 2 mm up into the piece it belongs to; corners eased */
      var dove = k(new CS([[[-tp / 2, -len], [tp / 2, -len], [nk / 2, 2], [-nk / 2, 2]]], 'Positive'));
      var ease = Math.min(0.8, nk / 4, len / 4);
      dove = k(k(dove.offset(-ease, 'Round', 2, 16)).offset(ease, 'Round', 2, 16));
      var socketCS = fit > 0 ? k(dove.offset(fit, 'Round', 2, 16)) : dove;
      /* the rail's dovetail in plan, pointing +x (R) and -x (L), shoulder at x = 0, running 2 mm back into the rail */
      var railR = null, railL = null, railRs = null, railLs = null;
      if (P.rail) {
        var q = P.rail, re = Math.min(0.8, q.neck / 4, q.tl / 4);
        var mk = function (pts) { var c = k(new CS([pts], 'Positive')); return k(k(c.offset(-re, 'Round', 2, 16)).offset(re, 'Round', 2, 16)); };
        railR = mk([[-2, -q.neck / 2], [q.tl, -q.tip / 2], [q.tl, q.tip / 2], [-2, q.neck / 2]]);
        railL = mk([[2, -q.neck / 2], [2, q.neck / 2], [-q.tl, q.tip / 2], [-q.tl, -q.tip / 2]]);
        railRs = fit > 0 ? k(railR.offset(fit, 'Round', 2, 16)) : railR;
        railLs = fit > 0 ? k(railL.offset(fit, 'Round', 2, 16)) : railL;
      }
      /* a cylinder along +y: from y = 0 to h */
      var alongY = function (h, r) { return k(k(MF.cylinder(h, r, r, HOLE_SEG)).rotate([-90, 0, 0])); };

      var parts = [], cursor = 0, total = 0, GAP = 6;
      var put = function (solid, label, kind) {
        solid = k(solid.simplify(1e-4));
        var bb = solid.boundingBox();
        solid = k(solid.translate([cursor - bb.min[0], -bb.min[1], -bb.min[2]]));
        var size = { x: bb.max[0] - bb.min[0], y: bb.max[1] - bb.min[1], z: bb.max[2] - bb.min[2] }, vol = solid.volume();
        parts.push({ label: label, kind: kind, soup: soupOf(solid.getMesh()), size: size, volume: vol, origin: [bb.min[0], bb.min[1], bb.min[2]], shift: cursor });
        cursor += size.x + GAP; total += vol;
      };

      if (P.foot && wants('foot')) {
        var F = P.foot;
        var prof = k(new CS([[[0, 0], [D + F.out, 0], [D + F.out, F.toe], [D, F.h], [0, F.h]]], 'Positive'));
        /* extruded along the kernel's z, then turned so that runs across the wall: (a, b, c) -> (-c, b, a) */
        var foot = k(k(k(prof.extrude(F.w)).rotate([0, -90, 0])).translate([F.w / 2, 0, 0]));
        foot = k(foot.subtract(k(k(k(socketCS.translate([0, F.h])).extrude(D - cap + 1)).translate([0, 0, -1]))));
        var fmk = s.foot.make || 'foot';
        if (fmk !== 'shoe') put(foot, 'Foot', 'foot');
        if (fmk !== 'foot') {
          /* the shoe as it lies: x across, y out from the wall (0 = the wall), z up; the foot's bottom sits at z = sole */
          var so = +s.foot.sole, ri = +s.foot.rim, wa = +s.foot.wall, sf = Math.max(0, +s.foot.shoeFit || 0), deep = D + F.out;
          var outer = k(k(k(CS.square([F.w + 2 * sf + 2 * wa, deep + sf + wa], false)).translate([-(F.w / 2 + sf + wa), 0])).offset(0, 'Round'));
          var shoe = k(outer.extrude(so + ri));
          var cup = k(k(k(CS.square([F.w + 2 * sf, deep + sf + 1], false)).translate([-(F.w / 2 + sf), -1])).extrude(ri + 1));
          shoe = k(shoe.subtract(k(cup.translate([0, 0, so]))));
          put(shoe, 'Foot shoe', 'shoe');
        }
      }

      if (wants('strip')) P.segs.forEach(function (g) {
        var L = g.len;
        var solid = k(k(CS.square([W, L], false)).translate([-W / 2, 0]).extrude(D));
        if (g.tongue) solid = k(solid.add(k(dove.extrude(D - cap - fit))));
        var cuts = [];
        if (g.socket) cuts.push(k(k(k(socketCS.translate([0, L])).extrude(D - cap + 1)).translate([0, 0, -1])));
        var hd = +s.holes.depth;
        g.holes.forEach(function (y) {
          P.holeXs.forEach(function (x) { cuts.push(k(k(MF.cylinder(hd + 1, P.holeR, P.holeR, HOLE_SEG)).translate([x, y, D - hd]))); });
        });
        if (g.pocket) cuts.push(k(k(k(CS.square([2 * g.pocket.hw, g.pocket.len + 1.5], false)).translate([-g.pocket.hw, L - g.pocket.len - 0.5]).extrude(g.pocket.depth + 1)).translate([0, 0, -1])));
        if (g.rail) {
          /* open to the front, a floor on the wall side: a rail from the left brings its +x dovetail to the left face */
          var yc = L - g.rail.h / 2, up = D - g.rail.floor + 1;
          cuts.push(k(k(k(railRs.translate([-W / 2 - RAIL_END, yc])).extrude(up)).translate([0, 0, g.rail.floor])));
          cuts.push(k(k(k(railLs.translate([W / 2 + RAIL_END, yc])).extrude(up)).translate([0, 0, g.rail.floor])));
        }
        if (g.lowRail !== null && P.rail) {
          var up2 = D - P.rail.floor + 1;
          cuts.push(k(k(k(railRs.translate([-W / 2 - RAIL_END, g.lowRail])).extrude(up2)).translate([0, 0, P.rail.floor])));
          cuts.push(k(k(k(railLs.translate([W / 2 + RAIL_END, g.lowRail])).extrude(up2)).translate([0, 0, P.rail.floor])));
        }
        if (cuts.length) solid = k(solid.subtract(k(MF.union(cuts))));
        put(solid, g.label, 'strip');
      });

      if (P.bracket && wants('bracket')) {
        var B = P.bracket, bt = B.thick;
        var shape = k(new CS([B.outer], 'Positive'));
        var win = k(k(new CS([B.tri], 'Positive')).offset(-B.web, 'Round', 2, 24));
        if (!win.isEmpty() && win.area() > 60) shape = k(shape.subtract(win));
        var body = k(shape.extrude(bt)), holes = [];
        /* the tab under the lip, between the columns of screw points (it prints over support) */
        if (B.tab) body = k(body.add(k(k(k(CS.square([B.tab.a1, B.tab.len + 1], false)).translate([0, -B.tab.len]).extrude(B.tab.w)).translate([0, 0, (bt - B.tab.w) / 2]))));
        if (B.legScrew) {
          var q2 = B.legScrew, alongX = function (h, r0, r1) { return k(k(MF.cylinder(h, r0, r1, HOLE_SEG)).rotate([0, 90, 0])); };
          q2.xs.forEach(function (x) {
            holes.push(k(alongX(B.legT + 2, q2.d / 2, q2.d / 2).translate([B.off - 1, q2.b, bt / 2 + x])));
            if (q2.sink) { var cs = (q2.head - q2.d) / 2; holes.push(k(alongX(cs + 0.5, q2.d / 2, q2.head / 2 + 0.5).translate([B.off + B.legT - cs, q2.b, bt / 2 + x]))); }
          });
        }
        B.deck.forEach(function (a) { holes.push(k(alongY(DECK_DEPTH + 1, P.holeR).translate([a, B.armT - DECK_DEPTH, bt / 2]))); });
        if (holes.length) body = k(body.subtract(k(MF.union(holes))));
        put(body, 'Shelf bracket', 'bracket');
      }

      var railFor = null, railNote = null, lowFor = null;
      var rmk = s.rail.make || 'both';
      var railBody = function (R, h, yc) {
        var zt = R.floor + fit;
        var rs = k(k(CS.square([R.len, h], false)).extrude(D));
        var ends = [k(k(k(railR.translate([R.len, yc])).extrude(D - zt)).translate([0, 0, zt])), k(k(k(railL.translate([0, yc])).extrude(D - zt)).translate([0, 0, zt]))];
        return k(MF.union([rs].concat(ends)));
      };
      /* the plate's features (worked out in the plate's frame: z = 0 its face, +z to the wall, x as the Plate part draws it)
         turned half a turn about y and moved onto the rail (z = 0 its wall side, x along it) */
      var dressRail = function (rs, R, RF, pad) {
        var bp = RF.bar, box = function (x0, x1, y0, y1, z0, z1) { return k(k(MF.cube([x1 - x0, y1 - y0, z1 - z0])).translate([x0, y0, z0])); };
        var rf = bp.z0 - bp.spec.BACK0 + RF.stand, adds = [], cuts2 = [];
        RF.set.geom.forEach(function (g) { adds.push(box(g.x0, g.x1, g.stem.y0, g.stem.y1, g.stem.z0, rf + 1)); adds.push(box(g.x0, g.x1, g.catch.y0, g.catch.y1, g.catch.z0, g.catch.z1)); });
        if (pad) {
          var padBox = box(bp.x0, bp.x1, bp.y0, bp.y1, bp.z0, rf + 0.5);
          RF.set.pockets.forEach(function (q) { cuts2.push(box(q.x0, q.x1, q.y0, q.y1, q.z0, q.z1)); });
          adds.unshift(cuts2.length ? k(padBox.subtract(k(MF.union(cuts2)))) : padBox);
        }
        if (!adds.length) return rs;
        return k(rs.add(k(k(k(MF.union(adds)).rotate([0, 180, 0])).translate([R.len / 2, RF.dy, D + rf]))));
      };
      if (P.rail && wants('rail') && rmk !== 'bottom') {
        var R = P.rail, rs = railBody(R, R.h, R.h / 2);
        railFor = opts && opts.pattern && (s.rail.tab || s.rail.pad) ? railPlate(P, opts.pattern, opts.hook) : null;
        if (railFor && !railFor.ok) { railNote = 'the rail is plain: ' + railFor.reason; railFor = null; }
        if (railFor) put(dressRail(rs, R, railFor, !!s.rail.pad), 'Header rail', 'rail');      // on its back: the pad and tabs stand up
        else put(k(rs.rotate([180, 0, 0])), 'Header rail', 'rail');      // front face down: the dovetails are on the bed
      }
      if (P.rail && P.lowRail && wants('rail') && rmk !== 'top') {
        var R2 = P.rail, Lw = P.lowRail, rs2 = railBody(R2, Lw.h, Lw.dyc);
        lowFor = opts && opts.pattern && s.rail.pad ? railPlate(P, opts.pattern, opts.hook, 'bottom') : null;
        if (lowFor && !lowFor.ok) { railNote = (railNote ? railNote + '; ' : '') + 'the bottom rail is plain: ' + lowFor.reason; lowFor = null; }
        if (lowFor) put(dressRail(rs2, R2, lowFor, true), 'Bottom rail', 'rail');
        else put(k(rs2.rotate([180, 0, 0])), 'Bottom rail', 'rail');
      }

      if (!parts.length) { free(); return { ok: false, reason: only ? 'that part is switched off' : 'nothing was left to make' }; }
      var nSeg = P.segs.length, pts = 0;
      P.segs.forEach(function (g) { pts += g.holes.length * P.holeXs.length; });
      var text = fmt(P.height) + ' mm strip, ' + (nSeg === 1 ? 'one piece' : nSeg + ' pieces (' + P.segs.map(function (g) { return fmt(g.printLen); }).join(' + ') + ' mm)') +
        ', ' + pts + ' screw point' + (pts === 1 ? '' : 's') + (P.foot ? ', foot' : '') +
        (P.bracket ? ', bracket - shelf top ' + fmt(P.shelfTop) + ' mm up' : '') + (P.rail ? ', rail' : '') + ', ' + fmt(total / 1000) + ' cm³';
      var warnings = P.warnings.slice();
      if (railNote) warnings.push(railNote);
      if (railFor) railFor.set.warnings = railFor.bar.warnings; if (railFor) railFor.bar.warnings.forEach(function (w) { warnings.push('rail: ' + w); });
      free();
      return { ok: true, parts: parts, info: { pieces: nSeg, screwPoints: pts, foot: !!P.foot, bracket: !!P.bracket, legScrews: P.bracket && P.bracket.legScrew ? P.bracket.legScrew.xs.length : 0, rail: !!P.rail, railTabs: railFor ? railFor.set.tabs.length : 0, railPad: !!(railFor && s.rail.pad), bottomRail: !!(P.lowRail && wants('rail') && (s.rail.make || 'both') !== 'top'), bottomPad: !!lowFor, plateTop: P.plateTop, volume: total, shelfTop: P.shelfTop, seams: P.seams.slice() }, text: text, warnings: warnings, plan: P };
    } catch (err) {
      free();
      if (typeof process !== 'undefined' && process.env && process.env.WS_DEBUG) console.error(err);
      return { ok: false, reason: 'the kernel failed: ' + (err && err.message ? err.message : String(err)) };
    }
  }

  /* The rail made for the top plate between its strips: NSO_WallBar.plan for the rail's band (the rail's top is the strip's,
     the plate's top is plan().topPlateTop - with a bracket, level with it), its tabs and pockets in the plate's frame, and
     `dy` - plate y + dy = rail y. { ok, bar, set, stand, dy, inset, high } or { ok:false, reason }. */
  function railPlate(P, pattern, hookSpec, which) {
    var WB = typeof NSO_WallBar !== 'undefined' ? NSO_WallBar : (typeof require === 'function' ? require('./nso_wallbar.js') : null);
    if (!WB) return { ok: false, reason: 'the bar engine (nso_wallbar.js) is not loaded' };
    if (!P || !P.ok || !P.rail) return { ok: false, reason: 'no rail' };
    var s = P.spec, R = P.rail, e = P.height - P.topPlateTop, Hh = +pattern.h;
    if (which === 'bottom') {
      if (!P.lowRail) return { ok: false, reason: 'no bottom rail' };
      var standB = +pattern.standoff > 0 ? +pattern.standoff : +s.plate.standoff;
      if (!(standB - WB.BACK >= 1.5)) return { ok: false, reason: 'the plate stands only ' + fmt(standB) + ' mm off the strips - no room for a pad' };
      var bpB = WB.plan({ at: 'bottom', inset: 0, high: P.lowRail.h, len: R.len, depth: 50, tab: false, pocketFit: s.rail.pocketFit }, pattern, hookSpec || {});
      if (!bpB.ok) return { ok: false, reason: bpB.reason };
      bpB.spec.BACK0 = WB.BACK;
      /* the rail's y 0 is the plate's bottom edge */
      return { ok: true, bar: bpB, set: bpB.sets[0], stand: standB, dy: Hh / 2, inset: 0, high: P.lowRail.h, e: 0 };
    }
    var inset = e < 0 ? -e : 0, high = e > 0 ? R.h - e : R.h;
    if (high < 15) return { ok: false, reason: 'the top plate\'s top is ' + fmt(e) + ' mm under the strips\' tops - the rail does not reach it' };
    var stand = +pattern.standoff > 0 ? +pattern.standoff : +s.plate.standoff;
    if (!(stand - WB.BACK >= 1.5)) return { ok: false, reason: 'the plate stands only ' + fmt(stand) + ' mm off the strips - no room for a pad' };
    var bp = WB.plan({ at: 'top', inset: inset, high: high, len: R.len, depth: 50, tab: !!s.rail.tab, tabs: s.rail.tabs, pocketFit: s.rail.pocketFit }, pattern, hookSpec || {});
    if (!bp.ok) return { ok: false, reason: bp.reason };
    bp.spec.BACK0 = WB.BACK;
    /* plate y (its top Hh / 2 - inset when inset > 0) to rail y (its top R.h) */
    var dy = R.h - (e > 0 ? e : 0) - (Hh / 2 - inset);
    return { ok: true, bar: bp, set: bp.sets[0], stand: stand, dy: dy, inset: inset, high: high, e: e };
  }

  var api = { defaults: defaults, merge: merge, plan: plan, make: make, fitPlate: fitPlate, railPlate: railPlate, BEDS: BEDS, fmt: fmt, LEG_CLEAR: LEG_CLEAR, RAIL_END: RAIL_END };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.NSO_WallStrip = api;
})(typeof window !== 'undefined' ? window : globalThis);
