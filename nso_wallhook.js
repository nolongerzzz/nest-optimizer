/* nso_wallhook.js - a hook that drops into a wall plate's slot and stays there, made to a plate's PATTERN
   (nso_wallpattern.js: the locked plate's, or the Plate part's). Headless, THREE-free. It is also the fit test for every
   hang-on part to come: the neck, the tab and the click are the numbers a shelf or holder will reuse.

     NSO_WallHook.plan(spec, pattern)          no kernel: the hook's side outline as rectangles, the numbers, the warnings
     NSO_WallHook.make(wasm, spec, pattern)    the solid, on the Manifold kernel: { ok, parts: [{ label, kind, soup, size,
                                               volume, origin }], info, text, warnings } or { ok:false, reason }

   THE HOOK IS A BLADE: one side outline, as thick as the slot is wide less the fit each side. It prints lying on its side,
   so the layers run along the hook - no supports, and the neck and tab are not layer lines waiting to split.

   THE OUTLINE, a = mm out from the plate's front face (the plate is a = -thick .. 0, the wall further back), b = mm up from
   the BOTTOM of the slot it hangs in:
     the SPINE lies on the plate's front, a = 0 .. spine
     the NECK goes through the slot. A slot with round ends is narrower at the very bottom than the blade is thick, so the
       blade seats `seat` above it (where the slot is as wide as the blade) and the straight part it can use is l - 2 seat
     the TAB is behind the plate, as tall as the neck and `catch` longer downward: push the hook in held `catch` high, let
       it drop, and the tab is behind the plate under the slot. Pulled forward at the top - what a load does - the tab holds
       on the back while the spine's foot pushes on the front
     the CLICK is a bump on the tab's face. On a shell plate it sits just under the wall round the slot and snaps past it;
       on a solid one it rubs. 0 = none
     the PEG (Second slot) is a plain stub in the next slot down the same column (2 rows down on a staggered plate): it
       stops the blade swinging sideways
     the ARM runs out from the spine's foot and turns up at the TIP (0 = a straight peg)

   The fit is checked in tools/nso_wallhook_test.js against a plate the kernel made: seated and on the way in the hook
   touches nothing; seated, it cannot come forward, down or sideways. */

(function (root) {
  'use strict';

  function defaults() {
    return { fit: 0.2, grip: 0.2, catch: 5.5, tab: 3, click: 0.3, spine: 4, twoSlot: true, reach: 25, tip: 10, arm: 5, count: 1 };
  }
  function merge(spec) { var d = defaults(), s = spec || {}; Object.keys(s).forEach(function (k) { if (s[k] !== undefined && k in d) d[k] = s[k]; }); return d; }
  function fmt(x) { return String(Math.round(x * 100) / 100); }

  function plan(specIn, pattern) {
    var s = merge(specIn), warnings = [], p = pattern;
    var no = function (why) { return { ok: false, reason: why, spec: s }; };
    if (!p || !p.slot) return no('there is no plate to fit - lock a plate, or set the Plate part');
    var sw = +p.slot.w, sl = +p.slot.l, T = +p.thick, fit = Math.max(0, +s.fit || 0), grip = Math.max(0, +s.grip || 0);
    var katch = +s.catch, tabT = +s.tab, click = Math.max(0, +s.click || 0), sp = +s.spine, reach = +s.reach, tip = Math.max(0, +s.tip || 0), armT = +s.arm;
    var wB = sw - 2 * fit;
    if (!(wB >= 1.6)) return no('the slot is too narrow for a blade at this fit');
    if (!(sp >= 2) || !(tabT >= 1.2) || !(armT >= 2)) return no('the spine and arm must be 2 mm or more, the tab 1.2 or more');
    if (!(reach >= armT)) return no('the reach must be at least the arm\'s thickness');
    /* where the blade seats in a round-ended slot, and the straight length left */
    var r = sw / 2, seat = p.slot.round === false ? 0 : r - Math.sqrt(Math.max(0, r * r - (wB / 2) * (wB / 2)));
    var use = sl - 2 * seat, neck = use - katch - fit;
    if (!(katch >= 2)) return no('the catch must be 2 mm or more');
    if (!(neck >= 3)) return no('the catch is too long for this slot - ' + fmt(use - fit - 3) + ' mm is the most that leaves a 3 mm neck');
    var g = T + grip, room = +p.standoff > 0 ? +p.standoff : null;
    if (room !== null && tabT + grip > room - 0.2) warnings.push('the tab is ' + fmt(tabT) + ' mm and there is ' + fmt(room) + ' mm behind the plate - make Tab ' + fmt(Math.max(1.2, room - grip - 0.5)) + ' or less');
    if (room === null) warnings.push('this plate has no posts: the tab needs ' + fmt(tabT + grip + 0.3) + ' mm between the plate and the wall');

    /* the peg: the next slot down the same column */
    var col = p.layout === 'stagger' ? 2 * p.py : p.layout === 'grid' ? p.py : null, peg = null;
    if (s.twoSlot) {
      if (!col) warnings.push('Second slot is off: this plate\'s slots are not on one grid');
      else if (col < sl + 2) warnings.push('Second slot is off: the next slot down is too close');
      else peg = { a0: -Math.min(T, 4), a1: 0, b0: -col + seat + 0.4, b1: -col + seat + neck };
    }
    var top = seat + neck, tabBot = seat - katch;
    var bTop = top + 3, bBot = peg ? -col + seat - 3 : tabBot - 8;
    var rects = [
      { n: 'spine', a0: 0, a1: sp, b0: bBot, b1: bTop },
      { n: 'neck', a0: -g - 0.01, a1: 0.01, b0: seat, b1: top },
      { n: 'tab', a0: -g - tabT, a1: -g, b0: tabBot, b1: top },
      { n: 'arm', a0: sp - 0.01, a1: sp + reach, b0: bBot, b1: bBot + armT }
    ];
    if (tip > 0) rects.push({ n: 'tip', a0: sp + reach - armT, a1: sp + reach, b0: bBot, b1: bBot + armT + tip });
    if (peg) rects.push({ n: 'peg', a0: peg.a0, a1: 0.01, b0: peg.b0, b1: peg.b1 });

    /* the click: a bump on the tab's face. Its steep side is up (it holds), its long side down (it leads in). */
    var bump = null, collar = +p.collar > 0 ? +p.collar : 0, clickAt = null;
    if (click > 0) {
      var h = grip + click, len = 1.8, bt;
      if (collar > 0 && -collar - 0.15 - len >= tabBot - 1e-9) { bt = -collar - 0.15; clickAt = 'under'; }
      else {
        bt = tabBot + len; clickAt = 'rub';
        if (collar > 0) warnings.push('the tab is too short to click under the ' + fmt(collar) + ' mm wall round the slot - Catch ' + fmt(seat + collar + 0.15 + len + 0.05) + ' or more does');
      }
      bump = [[-g - 0.01, bt - len], [-g + h, bt - 0.5], [-g - 0.01, bt]];
    }
    var a0 = -g - tabT, a1 = sp + reach, b0 = bBot, b1 = Math.max(bTop, tip > 0 ? bBot + armT + tip : 0);
    return { ok: true, spec: s, pattern: p, blade: wB, seat: seat, neck: neck, grip: g, col: col, peg: peg, rects: rects, bump: bump, clickAt: clickAt,
      tabBelow: -tabBot, bounds: { a0: a0, a1: a1, b0: b0, b1: b1 }, size: { a: a1 - a0, b: b1 - b0, c: wB }, warnings: warnings };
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

  function make(wasm, specIn, pattern) {
    var P = plan(specIn, pattern);
    if (!P.ok) return P;
    if (!wasm || !wasm.CrossSection || !wasm.Manifold) return { ok: false, reason: 'the solid kernel (Manifold) is not loaded' };
    var CS = wasm.CrossSection, bin = [];
    function k(o) { if (o) bin.push(o); return o; }
    function free() { for (var i = bin.length - 1; i >= 0; i--) { try { bin[i].delete(); } catch (e) { /* freed */ } } bin.length = 0; }
    try {
      var polys = P.rects.map(function (q) { return k(new CS([[[q.a0, q.b0], [q.a1, q.b0], [q.a1, q.b1], [q.a0, q.b1]]], 'Positive')); });
      var shape = k(CS.union(polys));
      /* ease the outside corners a little (a lead-in on the tab and neck); inside corners stay sharp - the plate's edges sit in them */
      shape = k(k(shape.offset(-0.3, 'Round', 2, 12)).offset(0.3, 'Round', 2, 12));
      if (P.bump) shape = k(shape.add(k(new CS([P.bump], 'Positive'))));
      var solid = k(k(shape.extrude(P.blade)).simplify(1e-4));
      var bb = solid.boundingBox(), origin = [bb.min[0], bb.min[1]];
      solid = k(solid.translate([-bb.min[0], -bb.min[1], -bb.min[2]]));
      var size = { x: bb.max[0] - bb.min[0], y: bb.max[1] - bb.min[1], z: bb.max[2] - bb.min[2] }, vol = solid.volume();
      var part = { label: 'Hook', kind: 'hook', soup: soupOf(solid.getMesh()), size: size, volume: vol, origin: origin };
      var p = P.pattern, text = 'Hook for a ' + fmt(p.slot.w) + ' x ' + fmt(p.slot.l) + ' slot in a ' + fmt(p.thick) + ' mm plate: a ' + fmt(P.blade) + ' mm blade, ' + fmt(size.x) + ' x ' + fmt(size.y) + ' mm on its side, ' +
        fmt(P.neck) + ' mm neck, the tab ' + fmt(P.tabBelow) + ' mm under the slot' + (P.peg ? ', a peg in the slot ' + fmt(P.col) + ' mm below' : '') +
        (P.clickAt === 'under' ? ', clicks under the slot\'s wall' : P.clickAt === 'rub' ? ', a rubbing click' : '') + ', ' + fmt(vol / 1000) + ' cm³';
      var warnings = P.warnings.slice();
      free();
      return { ok: true, parts: [part], info: { blade: P.blade, neck: P.neck, seat: P.seat, peg: !!P.peg, click: P.clickAt, volume: vol }, text: text, warnings: warnings, plan: P };
    } catch (err) {
      free();
      return { ok: false, reason: 'the kernel failed: ' + (err && err.message ? err.message : String(err)) };
    }
  }

  var api = { defaults: defaults, merge: merge, plan: plan, make: make, fmt: fmt };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.NSO_WallHook = api;
})(typeof window !== 'undefined' ? window : globalThis);
