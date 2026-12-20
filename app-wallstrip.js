/* app-wallstrip.js - the strip system's panel of the Wall mount card (app-wallmount.js picks the part): printed uprights
   that tape to the wall, lock end to end with a capped dovetail (no screw) and take the wall plates' screws up their front;
   the foot they stand on (its own part - TPU); the shelf bracket that hooks on over the plates; the header rail across their
   tops. The geometry is nso_wallstrip.js (headless, tools/nso_wallstrip_test.js); what is here is what only the app can do -
   the fields, the drawing, the live preview on the plate (app-piece-preview.js) and the bake. docs/WALL-STRIPS.md.

   ONE SPEC, FOUR PARTS. The spec describes the whole assembly; the picked PART (strip / foot / bracket / rail) decides
   which fields show, what the preview shows and what "Add <part>" drops. "Add set" drops every part that is switched on.

   THE DRAWING is NSO_WallStrip.plan(spec) - no kernel, so it follows every keystroke: on the left the assembly from the
   side as it stands (wall on the left, desk below; a wall plate on its posts in grey), on the right from the front. The
   picked part is lit; joints are amber.

   THE PREVIEW is NSO_WallStrip.make(.., { only: part }) on the Manifold kernel (NSO_CSG.load()), on a short timer after the
   last change: the part as it prints - strip pieces and the foot on their backs, the bracket on its side, the rail front
   face down.

   FIT THE PLATE reads the locked plate's pattern - or, with none locked, the Plate part's own (window.nsoWallMount.pattern())
   - its size and where its screws are - and sets the
   screw points' pitch and spread so that plate screws straight on, two plates meeting on one strip; the plate's thickness,
   standoff, inset and rows, and the rail's length, come with it.

   THE SPEC is kept in this browser (localStorage, a convenience: missing, the panel starts from the default).

   PAINT SCOPE: NONE. The parts read no face of anything and write to no face: the selected piece is read for its footprint
   only, to stand the new ones beside it. See docs/HANDOFF.md, "Scoping". */

(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }
  function say(msg, bad) { if (typeof setStatus === 'function') setStatus(msg, !!bad); }
  function WS() { return typeof NSO_WallStrip !== 'undefined' ? NSO_WallStrip : null; }
  function PV() { return window.nsoPiecePreview; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  var STORE = 'nso.wallstrip.v3';
  var OWNER = 'wallstrip';
  var BESIDE_GAP = 6;
  var PART_NAMES = { strip: 'strip', foot: 'foot', bracket: 'bracket', rail: 'rail' };
  var S = { spec: null, plan: null, last: null, ok: false, timer: 0, seq: 0, kernel: null, fitNote: '', part: 'strip' };

  /* [field id, group in the spec (null = top), key] - every number box */
  var NUMS = [
    ['inp-ws-height', null, 'height'], ['inp-ws-w', null, 'w'], ['inp-ws-d', null, 'd'], ['inp-ws-maxlen', null, 'maxLen'], ['inp-ws-count', null, 'count'],
    ['inp-ws-neck', 'joint', 'neck'], ['inp-ws-tip', 'joint', 'tip'], ['inp-ws-len', 'joint', 'len'], ['inp-ws-cap', 'joint', 'cap'], ['inp-ws-fit', 'joint', 'fit'],
    ['inp-ws-hd', 'holes', 'd'], ['inp-ws-pitch', 'holes', 'pitch'], ['inp-ws-spread', 'holes', 'spread'], ['inp-ws-hdepth', 'holes', 'depth'],
    ['inp-ws-fout', 'foot', 'out'], ['inp-ws-fw', 'foot', 'w'], ['inp-ws-ftoe', 'foot', 'toe'], ['inp-ws-fsole', 'foot', 'sole'], ['inp-ws-frim', 'foot', 'rim'], ['inp-ws-railbh', 'rail', 'bottomH'],
    ['inp-ws-arm', 'bracket', 'arm'], ['inp-ws-leg', 'bracket', 'leg'], ['inp-ws-bthick', 'bracket', 'thick'], ['inp-ws-armt', 'bracket', 'armT'],
    ['inp-ws-web', 'bracket', 'web'], ['inp-ws-lip', 'bracket', 'lip'],
    ['inp-ws-pthick', 'plate', 'thick'], ['inp-ws-pstand', 'plate', 'standoff'], ['inp-ws-pinset', 'plate', 'inset'], ['inp-ws-prows', 'plate', 'rows'],
    ['inp-ws-across', 'rail', 'across'], ['inp-ws-railh', 'rail', 'h']
  ];
  var CHECKS = [['chk-ws-holes', 'holes', 'on'], ['chk-ws-foot', 'foot', 'on'], ['chk-ws-bracket', 'bracket', 'on'], ['chk-ws-deck', 'bracket', 'deck'], ['chk-ws-rail', 'rail', 'on'],
    ['chk-ws-tab', 'ends', 'tab'], ['chk-ws-socket', 'ends', 'socket'], ['chk-ws-legscrews', 'bracket', 'screws'], ['chk-ws-railtab', 'rail', 'tab'], ['chk-ws-railpad', 'rail', 'pad'], ['chk-ws-railbottom', 'rail', 'bottom'], ['chk-ws-pocket', 'bracket', 'pocket']];
  /* the plate the rail is made for (the locked one) and the Hook part's fit - the rail's pad and tabs */
  function plateFor() { var src = window.nsoWallMount && window.nsoWallMount.pattern ? window.nsoWallMount.pattern() : null; return src && src.pattern ? src.pattern : null; }
  function hookFor() { return window.nsoWallHook && window.nsoWallHook.spec ? window.nsoWallHook.spec() : {}; }
  function makeOpts(only) { var o = { pattern: plateFor(), hook: hookFor() }; if (only) o.only = only; return o; }

  /* ================================================================ the spec */

  function load() {
    var sp = null;
    try { sp = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) { sp = null; }
    S.spec = WS().merge(sp || {});
  }
  function save() { try { localStorage.setItem(STORE, JSON.stringify(S.spec)); } catch (e) { /* private mode */ } }

  function syncFields() {
    var s = S.spec;
    NUMS.forEach(function (f) { var el = $(f[0]); if (el && document.activeElement !== el) el.value = f[1] ? s[f[1]][f[2]] : s[f[2]]; });
    CHECKS.forEach(function (f) { var el = $(f[0]); if (el) el.checked = !!s[f[1]][f[2]]; });
    var bed = $('sel-ws-bed'); if (bed && document.activeElement !== bed) bed.value = s.bed;
    var fm2 = $('sel-ws-footmake'); if (fm2 && document.activeElement !== fm2) fm2.value = s.foot.make || 'foot';
    var rm2 = $('sel-ws-railmake'); if (rm2 && document.activeElement !== rm2) rm2.value = s.rail.make || 'both';
    var hide = function (id, on) { var el = $(id); if (el) el.hidden = !on; };
    hide('ws-row-maxlen', s.bed === 'custom');
    hide('ws-row-holes', !!s.holes.on); hide('ws-row-foot', !!s.foot.on);
    hide('ws-row-bracket', !!s.bracket.on); hide('ws-row-bracket2', !!s.bracket.on); hide('ws-row-rail', !!s.rail.on);
    var note = $('ws-fit-note'); if (note) { note.hidden = !S.fitNote; note.textContent = S.fitNote; }
    /* a strip on a foot always has its tab; one under a bracket has the pocket, not a socket */
    var tab = $('chk-ws-tab'), sock = $('chk-ws-socket');
    if (tab) { tab.disabled = !!s.foot.on; if (s.foot.on) tab.checked = true; }
    if (sock) { sock.disabled = !!s.bracket.on; if (s.bracket.on) sock.checked = false; }
    var m = menu();
    if (m) m.querySelectorAll('[data-ws-part]').forEach(function (el) { el.hidden = el.getAttribute('data-ws-part') !== S.part; });
    var add = $('btn-ws-add'); if (add) add.textContent = 'Add ' + PART_NAMES[S.part];
  }
  function readFields() {
    var s = S.spec;
    NUMS.forEach(function (f) {
      var el = $(f[0]), v = el ? parseFloat(el.value) : NaN;
      if (!isFinite(v)) return;
      if (f[1]) s[f[1]][f[2]] = v; else s[f[2]] = v;
    });
    CHECKS.forEach(function (f) { var el = $(f[0]); if (el && !el.disabled) s[f[1]][f[2]] = el.checked; });
    s.bed = $('sel-ws-bed').value;
    var fmk = $('sel-ws-footmake'); if (fmk) s.foot.make = fmk.value;
    var rmk = $('sel-ws-railmake'); if (rmk) s.rail.make = rmk.value;
    s.count = Math.max(1, Math.min(12, Math.round(s.count) || 1));
  }

  /* ================================================================ open / changed / preview */

  function menu() { return $('menu-wallstrip'); }
  function isOpen() {
    var m = menu();
    for (var d = m; d; d = d.parentElement && d.parentElement.closest('details')) if (!d.open) return false;
    return !!m;
  }
  function readout(text, bad) { var el = $('ws-readout'); if (el) { el.textContent = text; el.classList.toggle('is-bad', !!bad); } }
  function setAdd(on) { var b = $('btn-ws-add'); if (b) b.disabled = !on; S.ok = !!on; }
  function setSet(on) { var b = $('btn-ws-addset'); if (b) b.disabled = !on; }

  function changed(now) {
    save();
    syncFields();
    S.plan = WS().plan(S.spec);
    draw();
    drawRail();
    sizeLine();
    if (!S.plan.ok) { if (PV()) PV().clear(OWNER); setAdd(false); setSet(false); readout('Wall mount: ' + S.plan.reason, true); return; }
    setAdd(false); setSet(true);
    readout('Building the preview…', false);
    if (S.timer) clearTimeout(S.timer);
    S.timer = setTimeout(function () { S.timer = 0; refresh(); }, now ? 0 : 350);
  }
  function sizeLine() {
    var P = S.plan, el = $('ws-size');
    if (el) el.textContent = P && P.ok ? WS().fmt(P.height) + ' mm · ' + P.segs.length + (P.segs.length === 1 ? ' piece' : ' pieces') + (P.shelfTop ? ' · shelf ' + WS().fmt(P.shelfTop) + ' up' : '') : '—';
  }

  function kernel() {
    if (S.kernel) return Promise.resolve(S.kernel);
    if (typeof NSO_CSG === 'undefined' || !NSO_CSG.load) return Promise.reject(new Error('the solid kernel (nso_csg.js) is not loaded'));
    return NSO_CSG.load().then(function (w) { S.kernel = w; return w; });
  }

  var HOW = { strip: 'Prints on its back, no supports.', foot: 'Prints on its back, no supports - TPU takes up vibration.',
    bracket: 'Prints on its side, with support under the tab only.', rail: 'Prints front face down, no supports.',
    shoe: 'Prints flat in TPU, no supports. Lower the desk, set the shoe under the foot - its open side to the wall - and raise the desk back up.',
    railPlate: 'Prints on its back, a little support under its dovetails\' ends and the tabs\' catches. Velcro it, drop its dovetails into the strips, then hold the top plate a catch high, push it back over the tabs and let it drop.' };
  var OFF = { foot: 'The strip does not stand on a foot - tick "Strips stand on a foot" to make one.', bracket: 'Bracket is off - tick it to make one.', rail: 'Header rail is off - tick it to make one.' };

  function refresh() {
    if (!isOpen()) { if (PV()) PV().clear(OWNER); return Promise.resolve(null); }
    var seq = ++S.seq, spec = clone(S.spec), part = S.part, fm = WS().fmt;
    if (S.plan && S.plan.ok && ((part === 'foot' && !S.plan.foot) || (part === 'bracket' && !S.plan.bracket) || (part === 'rail' && !S.plan.rail))) {
      if (PV()) PV().clear(OWNER);
      S.last = { ok: false, reason: OFF[part], part: part };
      setAdd(false);
      readout(OFF[part], false);
      return Promise.resolve(S.last);
    }
    return kernel().then(function (wasm) {
      if (seq !== S.seq) return null;                          // a newer change is on its way
      var r = WS().make(wasm, spec, makeOpts(part));
      r.part = part;
      S.last = r;
      if (!r.ok) {
        if (PV()) PV().clear(OWNER);
        setAdd(false);
        readout('Wall mount: ' + r.reason, true);
        return r;
      }
      if (isOpen() && PV()) PV().show(OWNER, r.parts.map(function (q) { return q.soup; }));
      setAdd(true);
      var vol = 0, sizes = r.parts.map(function (q) { vol += q.volume; return fm(q.size.x) + ' x ' + fm(q.size.y) + ' x ' + fm(q.size.z); });
      var head = part === 'strip' ? fm(r.plan.height - r.plan.base) + ' mm strip' + (r.plan.foot ? ' on a ' + fm(r.plan.base) + ' mm foot' : '') + ', ' + (r.parts.length === 1 ? 'one piece' : r.parts.length + ' pieces') + ', ' + r.info.screwPoints + ' screw points'
        : part === 'bracket' ? 'Bracket, shelf top ' + fm(r.plan.shelfTop) + ' mm up' + (r.info.legScrews ? ', ' + r.info.legScrews + ' heel screws through the plates at ' + fm(r.plan.bracket.legScrew.y) + ' mm (about ' + fm(Math.ceil((r.plan.bracket.legT + (+spec.plate.thick || 0) + (+spec.plate.standoff || 0) + 11) / 5) * 5) + ' mm long)' : ', no heel screws')
        : part === 'foot' ? ((spec.foot.make || 'foot') === 'shoe' ? 'TPU shoe for the foot, ' + fm(+spec.foot.sole) + ' mm sole, ' + fm(+spec.foot.rim) + ' mm rim, open on the wall side' : 'Foot, ' + fm(r.plan.base) + ' mm tall under the strip' + ((spec.foot.make || 'foot') === 'both' ? ', and its TPU shoe' : '')) : r.parts.map(function (q) { return q.label; }).join(' and ') + ' for strips ' + fm(r.plan.rail.across) + ' mm apart' + (r.info.railPad || r.info.railTabs ? ', the header rail made for the plate: ' + (r.info.railPad ? 'a pad behind its top' : 'no pad') + ', ' + r.info.railTabs + ' tab' + (r.info.railTabs === 1 ? '' : 's') : '') + (r.info.bottomPad ? ', the bottom rail a pad with pockets behind its bottom ' + fm(r.plan.lowRail.h) + ' mm' : '');
      var how = part === 'rail' && (r.info.railPad || r.info.railTabs || r.info.bottomPad) ? HOW.railPlate + (r.info.bottomRail ? ' The bottom rail drops into its sockets the same way, behind the top plate\'s bottom edge.' : '') : part === 'foot' && (spec.foot.make || 'foot') === 'shoe' ? HOW.shoe : part === 'foot' && spec.foot.make === 'both' ? HOW.foot + ' The shoe prints flat in TPU, no supports.' : HOW[part];
      readout(head + ': ' + sizes.join(' / ') + ' mm on the bed, ' + fm(vol / 1000) + ' cm³' + (r.warnings.length ? '. ' + r.warnings.join('; ') : '') + '. ' + how, false);
      return r;
    }).catch(function (err) {
      setAdd(false);
      readout('Wall mount: the solid kernel could not load - ' + (err && err.message ? err.message : err), true);
      return null;
    });
  }

  /* ================================================================ the drawing */

  function cv() { return $('ws-map'); }
  function draw() {
    var c = cv(); if (!c) return;
    var g = c.getContext('2d'), P = S.plan;
    var dpr = window.devicePixelRatio || 1, w = c.clientWidth || 264, h = c.clientHeight || 264;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, c.width, c.height);
    if (!P || !P.ok) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    var s = P.spec, D = P.d, W = P.w, H = P.height, B = P.bracket;
    var reach = Math.max(D + (s.foot.on ? +s.foot.out : 0), B ? B.arm : 0, D + 10);
    var fw = s.foot.on ? Math.max(W, +s.foot.w) : W, gapMm = Math.max(24, reach * 0.12);
    var top = H + (B ? B.armT + B.lip : 0);
    var spanX = 8 + reach + gapMm + fw, spanY = top + 10;
    var pad = 10, k = Math.min((w - 2 * pad) / spanX, (h - 2 * pad) / spanY);
    var ox = pad + (w - 2 * pad - spanX * k) / 2 + 8 * k, oy = h - pad - 4 * k;
    var X = function (a) { return ox + a * k; }, Y = function (y) { return oy - y * k; };
    var poly = function (pts, dx, dy) { g.beginPath(); pts.forEach(function (q, i) { var x = X(q[0] + (dx || 0)), y = Y(q[1] + (dy || 0)); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.closePath(); };

    /* the wall and the desk */
    g.strokeStyle = '#64748b'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(X(0), Y(top + 6)); g.lineTo(X(0), Y(0)); g.lineTo(X(reach + 6), Y(0)); g.stroke();
    g.lineWidth = 0.75;
    for (var yy = 12; yy < top + 6; yy += Math.max(12, 6 / k)) { g.beginPath(); g.moveTo(X(0), Y(yy)); g.lineTo(X(0) - 5, Y(yy) + 5); g.stroke(); }

    /* side view */
    var LIT = '#38bdf8', lit = function (part, base) { g.fillStyle = S.part === part ? LIT : base; };
    g.strokeStyle = '#cbd5e1'; g.lineWidth = 1;
    lit('foot', '#64748b');
    if (s.foot.on) { var F = s.foot; poly([[0, 0], [D + +F.out, 0], [D + +F.out, +F.toe], [D, +F.toe + +F.out], [0, +F.toe + +F.out]]); g.fill(); g.stroke(); }
    lit('strip', '#475569');
    P.segs.forEach(function (sg) { poly([[0, sg.y0], [D, sg.y0], [D, sg.y1], [0, sg.y1]]); g.fill(); g.stroke(); });
    if (B) {
      /* a wall plate on its posts, under the lip */
      var st = Math.max(0, +s.plate.standoff || 0), pt = Math.max(0, +s.plate.thick || 0);
      if (pt > 0 && P.plateTop != null) {
        var pb = Math.max(P.footTop, P.plateTop - 220);
        g.fillStyle = '#94a3b8'; poly([[D + st, pb], [D + st + pt, pb], [D + st + pt, P.plateTop], [D + st, P.plateTop]]); g.fill();
      }
      lit('bracket', '#0e7490');
      poly(B.outer, 0, H); g.fill(); g.stroke();
      if (B.tab) { poly([[0, -B.tab.len], [B.tab.a1, -B.tab.len], [B.tab.a1, 0], [0, 0]], 0, H); g.fill(); }      // no tab with the bracket pocket off
      /* the window: the triangle between leg, arm and brace, each side moved in by the web (the kernel rounds its corners) */
      var x0 = B.tri[0][0], dx = B.tri[1][0] - x0, dy = B.leg - B.heel, Lh = Math.hypot(dx, dy), wb = B.web;
      var yv = -dy + (wb * Lh + wb * dy) / dx, xh = x0 + ((dy - wb) * dx - wb * Lh) / dy;
      if (B.legScrew) { g.fillStyle = '#f8fafc'; g.fillRect(X(D), Y(H + B.legScrew.b) - 0.75, (B.off + B.legT - D) * k, 1.5); }
      if (yv < -wb - 2 && xh > x0 + wb + 2) { g.fillStyle = '#0b1220'; poly([[x0 + wb, yv], [xh, -wb], [x0 + wb, -wb]], 0, H); g.fill(); }
    }
    g.fillStyle = '#0b1220';
    P.segs.forEach(function (sg) { sg.holes.forEach(function (hy) { g.fillRect(X(D) - Math.max(2, +s.holes.depth * k), Y(sg.y0 + hy) - 0.5, Math.max(2, +s.holes.depth * k), 1); }); });

    /* front view */
    var fx = reach + gapMm + fw / 2;
    g.strokeStyle = '#cbd5e1'; lit('foot', '#64748b');
    if (s.foot.on) { poly([[fx - fw / 2, 0], [fx + fw / 2, 0], [fx + fw / 2, P.footTop], [fx - fw / 2, P.footTop]]); g.fill(); g.stroke(); }
    lit('strip', '#475569');
    P.segs.forEach(function (sg) { poly([[fx - W / 2, sg.y0], [fx + W / 2, sg.y0], [fx + W / 2, sg.y1], [fx - W / 2, sg.y1]]); g.fill(); g.stroke(); });
    if (P.rail) {
      var rr = P.rail, stub = Math.min(gapMm * 0.4, 30);
      lit('rail', '#7c6a2e');
      [-1, 1].forEach(function (sd) {
        var xa = fx + sd * (W / 2 + 0.3), xb = fx + sd * (W / 2 + stub);
        poly([[xa, H - rr.h], [xb, H - rr.h], [xb, H], [xa, H]]); g.fill(); g.stroke();
        poly([[xa, H - rr.h / 2 - rr.neck / 2], [xa - sd * rr.tl, H - rr.h / 2 - rr.tip / 2], [xa - sd * rr.tl, H - rr.h / 2 + rr.tip / 2], [xa, H - rr.h / 2 + rr.neck / 2]]); g.fill();
      });
    }
    if (B) { lit('bracket', '#0e7490'); poly([[fx - B.thick / 2, H - B.leg], [fx + B.thick / 2, H - B.leg], [fx + B.thick / 2, H + B.armT + B.lip], [fx - B.thick / 2, H + B.armT + B.lip]]); g.fill(); g.stroke(); }
    g.fillStyle = '#0b1220';
    var r = Math.max(0.8, P.holeR * k);
    P.segs.forEach(function (sg) { sg.holes.forEach(function (hy) { P.holeXs.forEach(function (hx) { if (B && sg.y0 + hy > H - B.leg && Math.abs(hx) < B.thick / 2) return; g.beginPath(); g.arc(X(fx + hx), Y(sg.y0 + hy), r, 0, 2 * Math.PI); g.fill(); }); }); });

    /* seams, both views */
    g.strokeStyle = '#f59e0b'; g.lineWidth = 1.25;
    var J = s.joint;
    (P.foot ? [P.base] : []).concat(P.seams).forEach(function (sy) {
      g.setLineDash([4, 3]);
      g.beginPath(); g.moveTo(X(-3), Y(sy)); g.lineTo(X(D + 6), Y(sy)); g.stroke();
      g.setLineDash([]);
      g.beginPath();
      g.moveTo(X(fx - W / 2), Y(sy)); g.lineTo(X(fx - J.neck / 2), Y(sy)); g.lineTo(X(fx - J.tip / 2), Y(sy - J.len));
      g.lineTo(X(fx + J.tip / 2), Y(sy - J.len)); g.lineTo(X(fx + J.neck / 2), Y(sy)); g.lineTo(X(fx + W / 2), Y(sy)); g.stroke();
    });
    g.fillStyle = '#94a3b8'; g.font = '9px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'top';
    g.fillText('side', X(Math.min(reach, D + 40) / 2), Y(0) + 3);
    g.fillText('front', X(fx), Y(0) + 3);
  }

  /* ================================================================ fit the wall plate */

  function fitPlate() {
    /* the locked plate if there is one, else the Plate part as it stands (app-wallmount.js) */
    var src = window.nsoWallMount && window.nsoWallMount.pattern ? window.nsoWallMount.pattern() : null, p = src && src.pattern;
    if (!p) { S.fitNote = 'Fit: there is no plate to read - lock one, or pick Plate and set it first.'; syncFields(); return { ok: false, reason: 'no plate' }; }
    var f = WS().fitPlate({ rows: p.rows, inset: p.inset, w: p.w, h: p.h, gap: 1 });
    if (!f.ok) { S.fitNote = 'Fit: ' + f.reason + '.'; syncFields(); return f; }
    S.spec.holes.on = true; S.spec.holes.pitch = f.pitch; S.spec.holes.spread = f.spread;
    S.spec.plate.inset = f.inset; S.spec.plate.rows = f.rows; S.spec.plate.thick = +p.thick || 0; S.spec.plate.standoff = Math.max(0, +p.standoff || 0);
    S.spec.rail.across = f.across;
    var fm = WS().fmt;
    S.fitNote = 'Fits ' + (src.locked ? 'the locked plate, ' + src.name + ' (' : 'the ') + fm(p.w) + ' x ' + fm(p.h) + (src.locked ? ')' : ' plate') + ': stand the strips ' + fm(f.across) + ' mm apart, centre to centre, so two plates meet on each strip; plates stack every ' +
      fm(f.up) + ' mm up (' + fm(f.gapUp) + ' mm between them).';
    changed(true);
    return f;
  }

  /* ================================================================ the bake */

  function nextName(label) {
    var top = 0, re = new RegExp('^' + label + ' (\\d+)$');
    (typeof nsoAllModels === 'function' ? nsoAllModels() : (state.models || [])).forEach(function (m) { var hitN = m && re.exec(m.name || ''); if (hitN) top = Math.max(top, parseInt(hitN[1], 10)); });
    return label + ' ' + (top + 1);
  }
  function wantedSpot(made) {
    var sel = (state.selectedIndex >= 0) ? state.placed[state.selectedIndex] : null;
    if (!sel || !sel.mesh) return { x: 0, z: 0, beside: null };
    var fp = (typeof placedFootprint === 'function') ? placedFootprint(sel) : null;
    var right = fp ? fp.maxx : sel.x + (sel.width || 0) / 2;
    var mid = fp ? (fp.minz + fp.maxz) / 2 : sel.z;
    var src = (state.models || []).find(function (x) { return x && x.id === sel.sourceId; });
    return { x: right + BESIDE_GAP + made.size.x / 2, z: mid, beside: (src && src.name) || sel.name || null };
  }
  /* add('set') drops every part that is switched on; add() / add(part) drops that part alone. Count times over. */
  function add(what) {
    var only = what === 'set' ? null : (PART_NAMES[what] ? what : S.part);
    return kernel().then(function (wasm) {
      var r = WS().make(wasm, clone(S.spec), makeOpts(only));
      if (!r.ok) { say('Wall mount refused - nothing added: ' + r.reason, true); return { ok: false, reason: r.reason }; }
      if (typeof THREE === 'undefined' || typeof addModelFromZUpGeometry !== 'function') { say('Wall mount needs the viewport', true); return { ok: false, reason: 'no ingest path' }; }
      var editBefore = state.editId, cutBefore = state.cutT, ids = [], names = [], first = -1, onBed = true;
      var sets = Math.max(1, Math.min(12, Math.round(S.spec.count) || 1));
      for (var n = 0; n < sets; n++) r.parts.forEach(function (part) {
        var g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(part.soup), 3));
        var name = nextName(part.label);
        var id = addModelFromZUpGeometry(name, g, { keepSelection: true, silent: true });
        if (id == null) return;
        var made = state.models.find(function (x) { return x && x.id === id; });
        var want = wantedSpot(made), entry = placeModelMovable(made, want.x, want.z), at = { x: want.x, z: want.z, onBed: true };
        if (entry && typeof nsoFreeSpot === 'function') at = nsoFreeSpot(entry, want);
        if (entry && typeof applyPlacedXZ === 'function') applyPlacedXZ(entry, at.x, at.z);
        var i = entry ? state.placed.indexOf(entry) : -1;
        if (i >= 0 && typeof selectPlaced === 'function') selectPlaced(i);
        if (first < 0) first = i;
        if (!at.onBed) onBed = false;
        ids.push(id); names.push(name);
      });
      if (!ids.length) { say('Wall mount refused - the new pieces looked empty', true); return { ok: false, reason: 'addModel refused' }; }
      if (typeof pushUndo === 'function') pushUndo({ type: 'addModels', ids: ids, editId: editBefore, cutT: cutBefore });
      if (first >= 0 && typeof selectPlaced === 'function') selectPlaced(first);
      if (typeof renderModelList === 'function') renderModelList();
      if (typeof updateOptimizeButton === 'function') updateOptimizeButton();
      if (typeof updateEditSize === 'function') updateEditSize();
      if (typeof updateAdjustUI === 'function') updateAdjustUI();
      /* what found no room here goes onto the next plate with room, a plate added if need be (app-core.js nsoSpillToPlates) */
      var sp = typeof nsoSpillToPlates === 'function' ? nsoSpillToPlates(ids) : null;
      if (sp && sp.moved) onBed = !sp.stuck;
      var txt = 'Dropped ' + (names.length === 1 ? names[0] : names.length + ' pieces (' + names[0] + ' to ' + names[names.length - 1] + ')') + (only ? '' : ' - ' + r.text) + '.';
      if (r.warnings.length) txt += ' ' + r.warnings.join('; ') + '.';
      if (sp && sp.moved) txt += sp.note;
      else if (!onBed) txt += ' The plate has no free room left - some sit past the edge (+ plate adds a bed).';
      say(txt, !onBed);
      if (PV()) PV().rest(OWNER);                              // no ghost beside what just landed, until the next click in the card
      return { ok: true, modelIds: ids, names: names, info: r.info };
    }).catch(function (err) { say('Wall mount: ' + (err && err.message ? err.message : err), true); return { ok: false, reason: String(err) }; });
  }

  /* ================================================================ the rail's tabs: the top plate from the front */

  var RV = null;
  function railFit() { var pat = plateFor(); return S.plan && S.plan.ok && S.plan.rail && pat ? WS().railPlate(S.plan, pat, hookFor()) : null; }
  function drawRail() {
    var c = $('ws-rail-map'), note = $('ws-rail-note'); if (!c) return;
    var g = c.getContext('2d'), dpr = window.devicePixelRatio || 1, w = c.clientWidth || 264, h = c.clientHeight || 120;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height);
    RV = null;
    var F = railFit(), on = S.spec.rail.tab || S.spec.rail.pad;
    if (note) note.textContent = !plateFor() ? 'Lock a plate to make the rail for it.' : !on ? 'Plain rail.' : F && !F.ok ? 'The rail stays plain: ' + F.reason : '';
    if (!F || !F.ok || !on) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    var B = F.bar, p = B.pattern, W = +p.w, top = +p.h / 2, show = 70, pad = 6;
    var k = Math.min((w - 2 * pad) / W, (h - 2 * pad) / show), ox = w / 2, oy = pad;
    var X = function (xw) { return ox + xw * k; }, Y = function (y) { return oy + (top - y) * k; };
    g.fillStyle = '#334155'; g.fillRect(X(-W / 2), Y(top), W * k, show * k);
    g.fillStyle = 'rgba(124, 106, 46, 0.55)'; g.fillRect(X(-B.len / 2), Y(B.y1), B.len * k, B.high * k);
    var sw = +p.slot.w * k, sl = +p.slot.l * k, A = F.set;
    p.slots.forEach(function (q) { if (q[1] < top - show - 10) return; g.fillStyle = '#0b1220'; g.fillRect(X(-q[0]) - sw / 2, Y(q[1]) - sl / 2, sw, sl); });
    g.lineWidth = 1.25;
    if (S.spec.rail.tab) B.cand.forEach(function (q) {
      var x = X(q.wall), y = Y(q.y), t = A.tabs.indexOf(q) >= 0;
      if (t) { g.fillStyle = '#f59e0b'; g.fillRect(x - sw / 2, y - sl / 2, sw, sl); }
      g.strokeStyle = t ? '#f59e0b' : '#94a3b8'; g.strokeRect(x - sw / 2 - 2, y - sl / 2 - 2, sw + 4, sl + 4);
    });
    RV = { F: F, X: X, Y: Y, sl: sl };
    var sz = $('ws-rail-size'); if (sz) sz.textContent = (S.spec.rail.tab ? A.tabs.length + ' tab' + (A.tabs.length === 1 ? '' : 's') : 'no tabs') + (S.spec.rail.pad ? ' · pad' : '');
  }
  function pickRail(ev) {
    if (!RV || !S.spec.rail.tab) return;
    var r = ev.currentTarget.getBoundingClientRect(), mx = ev.clientX - r.left, my = ev.clientY - r.top, best = null, bd = 1e9;
    RV.F.bar.cand.forEach(function (q) { var d = Math.hypot(RV.X(q.wall) - mx, RV.Y(q.y) - my); if (d < bd) { bd = d; best = q; } });
    if (!best || bd > Math.max(10, RV.sl)) return;
    toggleRailTab(best.wall);
  }
  function toggleRailTab(wallX) {
    var F = railFit(); if (!F || !F.ok) return;
    var now = S.spec.rail.tabs ? S.spec.rail.tabs.slice() : F.bar.cand.map(function (q) { return q.wall; });
    var i = now.findIndex(function (k2) { return Math.abs(k2 - wallX) < 0.06; });
    if (i >= 0) now.splice(i, 1); else now.push(Math.round(wallX * 10) / 10);
    S.spec.rail.tabs = now;
    changed(false);
  }

  /* ================================================================ wiring */

  function wire() {
    var m = menu();
    if (!m || !WS()) return;
    load();
    NUMS.map(function (f) { return f[0]; }).concat(CHECKS.map(function (f) { return f[0]; }), ['sel-ws-bed', 'sel-ws-footmake', 'sel-ws-railmake']).forEach(function (id) {
      var el = $(id); if (!el) return;
      var on = function () { readFields(); if (id === 'inp-ws-pitch' || id === 'inp-ws-spread' || id === 'inp-ws-across') S.fitNote = ''; changed(false); };
      el.addEventListener('input', on);
      el.addEventListener('change', on);
    });
    $('btn-ws-fit').addEventListener('click', function () { fitPlate(); });
    $('btn-ws-reset').addEventListener('click', function () { S.spec = WS().merge({}); S.fitNote = ''; changed(true); });
    $('btn-ws-add').addEventListener('click', function () { add(); });
    $('btn-ws-addset').addEventListener('click', function () { add('set'); });
    var rc = $('ws-rail-map'); if (rc) rc.addEventListener('click', pickRail);
    var ra = $('btn-ws-railall'); if (ra) ra.addEventListener('click', function () { S.spec.rail.tabs = null; changed(true); });
    var rn = $('btn-ws-railnone'); if (rn) rn.addEventListener('click', function () { S.spec.rail.tabs = []; changed(true); });
    window.addEventListener('nso-wallmount-plate', function () { if (isOpen()) changed(true); });
    var c = cv();
    if (c && typeof ResizeObserver === 'function') new ResizeObserver(function () { if (isOpen()) draw(); }).observe(c);
    var onToggle = function () {
      if (isOpen()) { syncFields(); S.plan = WS().plan(S.spec); draw(); drawRail(); sizeLine(); refresh(); }
      else { if (PV()) PV().clear(OWNER); }
    };
    for (var d = m; d; d = d.parentElement && d.parentElement.closest('details')) d.addEventListener('toggle', onToggle);
    window.addEventListener('nso-piece-preview-wake', function (ev) { if (ev.detail && ev.detail.owner === OWNER && isOpen()) refresh(); });
    window.addEventListener('pointerup', function () {
      if (!isOpen()) return;
      setTimeout(function () { if (PV() && PV().state().owner === OWNER) PV().place(); }, 0);
    });
    syncFields();
    if (isOpen()) onToggle();
  }

  /* Exposed so a drive check runs the same paths a click runs. */
  window.nsoWallStrip = {
    toggleRailTab: toggleRailTab, railFit: railFit,
    spec: function () { return clone(S.spec); },
    setSpec: function (sp) { S.spec = WS().merge(sp); S.fitNote = ''; changed(true); return clone(S.spec); },
    plan: function () { return S.plan; },
    refresh: refresh, add: add, fitPlate: fitPlate,
    part: function () { return S.part; },
    setPart: function (p) { if (!PART_NAMES[p]) return S.part; if (p !== S.part || !S.plan) { S.part = p; if (S.spec) changed(true); } return S.part; },
    state: function () {
      var g = PV() ? PV().state() : { owner: null, count: 0 }, mine = g.owner === OWNER;
      return { open: isOpen(), part: S.part, ok: S.ok, ghosts: mine ? g.count : 0, fitNote: S.fitNote, last: S.last ? { ok: S.last.ok, part: S.last.part || null, reason: S.last.reason || null, text: S.last.text || null, info: S.last.info || null, warnings: S.last.warnings || [] } : null };
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
