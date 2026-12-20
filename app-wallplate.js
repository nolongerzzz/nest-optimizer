/* app-wallplate.js - the Plate panel of the Wall mount card (app-wallmount.js picks the part): a pegboard plate for Skådis-style hooks. The geometry is
   nso_wallplate.js (headless, tools/nso_wallplate_test.js); what is here is what only the app can do - the fields, the map,
   the SVG reader, the live preview on the plate (app-piece-preview.js) and the bake. docs/WALL-PLATE.md.

   THE MAP draws NSO_WallPlate.layout(spec) - no kernel, so it follows every keystroke: the outline, every slot (filled = made,
   hollow = turned off, red = left out for a screw), every screw, the tile seams. A click on a slot turns it off or on (the
   spec's holes.off), a click on a screw drops it (screws.off; an added one is removed), Shift+click adds a screw there.

   THE PREVIEW is NSO_WallPlate.make on the Manifold kernel (NSO_CSG.load(), the one Join and the slicer use), on a short timer
   after the last change; a refusal clears it and says why. Add to plate bakes the same spec: the plate, or every tile, as
   pieces of their own, one Undo. They print front face down (the face is z = 0).

   IMPORT reads an SVG (the browser's own path geometry samples every shape, transforms and all) or a DXF (closed polylines,
   bulges followed, in nso_wallplate.js); the biggest closed shape is the outline, scaled to Width.

   THE SPEC is kept in this browser (localStorage, a convenience: missing, the card starts from the Skadense default).

   PAINT SCOPE: NONE. The plate reads no face of anything and writes to no face: the selected piece is read for its footprint
   only, to stand the new one beside it. See docs/HANDOFF.md, "Scoping". */

(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }
  function say(msg, bad) { if (typeof setStatus === 'function') setStatus(msg, !!bad); }
  function WP() { return typeof NSO_WallPlate !== 'undefined' ? NSO_WallPlate : null; }
  function PV() { return window.nsoPiecePreview; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  var STORE = 'nso.wallplate.v1';
  var OWNER = 'wallplate';
  var BESIDE_GAP = 6;
  var S = { spec: null, lay: null, last: null, ok: false, timer: 0, seq: 0, busy: false, view: null, kernel: null };

  /* ================================================================ the spec */

  function load() {
    var sp = null;
    try { sp = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) { sp = null; }
    S.spec = WP().merge(sp || {});
  }
  function save() { try { localStorage.setItem(STORE, JSON.stringify(S.spec)); } catch (e) { /* private mode */ } }

  function num(id, d) { var el = $(id), v = el ? parseFloat(el.value) : NaN; return isFinite(v) ? v : d; }
  function blankNum(id) { var el = $(id); if (!el || el.value === '') return null; var v = parseFloat(el.value); return isFinite(v) ? v : null; }
  function setVal(id, v) { var el = $(id); if (el && document.activeElement !== el) el.value = (v == null ? '' : v); }

  /* the fields from the spec */
  function syncFields() {
    var s = S.spec, h = s.holes, sc = s.screws, m = s.modular;
    setVal('inp-wp-w', s.w); setVal('inp-wp-h', s.h); setVal('inp-wp-notchw', s.notchW); setVal('inp-wp-notchh', s.notchH);
    setVal('sel-wp-corners', s.corners); setVal('inp-wp-cornerr', s.cornerR); setVal('sel-wp-edge', s.edge); setVal('inp-wp-thick', s.thick);
    setVal('inp-wp-face', s.face); setVal('inp-wp-rim', s.rim); setVal('inp-wp-cell', s.cell); setVal('inp-wp-rib', s.rib);
    setVal('sel-wp-pattern', h.on ? patternOf(h) : 'none'); setVal('sel-wp-layout', h.layout);
    setVal('inp-wp-sw', h.w); setVal('inp-wp-sl', h.l); setVal('inp-wp-px', h.px); setVal('inp-wp-py', h.py);
    setVal('inp-wp-rows', h.rows); setVal('inp-wp-cols', h.cols); setVal('inp-wp-margin', h.margin);
    setVal('sel-wp-screws', sc.mode); setVal('inp-wp-sd', sc.d); setVal('inp-wp-inset', sc.inset); setVal('inp-wp-head', sc.head); setVal('inp-wp-standoff', sc.standoff);
    var cs = $('chk-wp-csink'); if (cs) cs.checked = !!sc.csink;
    var mo = $('chk-wp-modular'); if (mo) mo.checked = !!m.on;
    setVal('sel-wp-bed', m.bed); setVal('inp-wp-tilew', m.tileW); setVal('inp-wp-tileh', m.tileH);
    var hide = function (id, on) { var el = $(id); if (el) el.hidden = !on; };
    hide('wp-row-notchw', s.shape === 'L'); hide('wp-row-notchh', s.shape === 'L');
    var hIn = $('inp-wp-h'); if (hIn) hIn.disabled = s.shape === 'hex' || s.shape === 'outline';
    hide('wp-row-face', s.body === 'shell'); hide('wp-row-rim', s.body !== 'solid'); hide('wp-row-cell', s.body === 'open'); hide('wp-row-rib', s.body === 'open');
    hide('wp-tile-w', m.on && m.bed === 'custom'); hide('wp-tile-h', m.on && m.bed === 'custom');
    var ip = $('wp-import-note');
    if (ip) { ip.hidden = s.shape !== 'outline'; ip.textContent = s.outline ? 'Outline: ' + (s.outlineName || 'imported') + ' - Import again to load another file.' : 'Pick an SVG or DXF file with the outline drawn as a closed shape.'; }
    pressTiles('wp-shape-row', 'shape', s.shape);
    pressTiles('wp-body-row', 'body', s.body);
  }
  function pressTiles(rowId, key, val) {
    var row = $(rowId); if (!row) return;
    row.querySelectorAll('.fs-tile').forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-' + key) === val ? 'true' : 'false'); });
  }
  function patternOf(h) {
    var P = WP().HOLE_PRESETS, hit = 'custom';
    Object.keys(P).forEach(function (k) { var p = P[k]; if (p.w === +h.w && p.l === +h.l && p.px === +h.px && p.py === +h.py && p.layout === h.layout) hit = k; });
    return hit;
  }

  /* the spec from the fields */
  function readFields(changedId) {
    var s = S.spec, h = s.holes, sc = s.screws, m = s.modular;
    s.w = num('inp-wp-w', s.w); s.h = num('inp-wp-h', s.h); s.notchW = num('inp-wp-notchw', s.notchW); s.notchH = num('inp-wp-notchh', s.notchH);
    s.corners = $('sel-wp-corners').value; s.cornerR = num('inp-wp-cornerr', s.cornerR); s.edge = $('sel-wp-edge').value; s.thick = num('inp-wp-thick', s.thick);
    s.face = num('inp-wp-face', s.face); s.rim = num('inp-wp-rim', s.rim); s.cell = num('inp-wp-cell', s.cell); s.rib = num('inp-wp-rib', s.rib);
    var pat = $('sel-wp-pattern').value;
    if (changedId === 'sel-wp-pattern') {
      if (pat === 'none') h.on = false;
      else {
        h.on = true;
        var P = WP().HOLE_PRESETS[pat];
        if (P) { h.w = P.w; h.l = P.l; h.px = P.px; h.py = P.py; h.layout = P.layout; h.off = []; }
      }
    } else {
      h.layout = $('sel-wp-layout').value;
      h.w = num('inp-wp-sw', h.w); h.l = num('inp-wp-sl', h.l); h.px = num('inp-wp-px', h.px); h.py = num('inp-wp-py', h.py);
    }
    h.rows = blankNum('inp-wp-rows'); h.cols = blankNum('inp-wp-cols'); h.margin = num('inp-wp-margin', h.margin);
    if (changedId === 'sel-wp-layout' || changedId === 'inp-wp-px' || changedId === 'inp-wp-py') h.off = [];
    var mode = $('sel-wp-screws').value;
    if (mode !== sc.mode) sc.off = [];
    sc.mode = mode; sc.d = num('inp-wp-sd', sc.d); sc.inset = num('inp-wp-inset', sc.inset); sc.head = num('inp-wp-head', sc.head);
    sc.standoff = num('inp-wp-standoff', sc.standoff); sc.csink = $('chk-wp-csink').checked;
    var wasMod = m.on;
    m.on = $('chk-wp-modular').checked; m.bed = $('sel-wp-bed').value; m.tileW = num('inp-wp-tilew', m.tileW); m.tileH = num('inp-wp-tileh', m.tileH);
    if (wasMod !== m.on) sc.off = [];                         // the automatic screws are per tile then: their order changes
  }

  /* ================================================================ open / changed / preview */

  function menu() { return $('menu-wallplate'); }
  function isOpen() {
    var m = menu();
    for (var d = m; d; d = d.parentElement && d.parentElement.closest('details')) if (!d.open) return false;
    return !!m;
  }
  function readout(text, bad) { var el = $('wp-readout'); if (el) { el.textContent = text; el.classList.toggle('is-bad', !!bad); } }
  function setAdd(on) { var b = $('btn-wp-add'); if (b) b.disabled = !on; S.ok = !!on; }

  function changed(now) {
    save();
    syncFields();
    S.lay = WP().layout(S.spec);
    drawMap();
    if (!S.lay.ok) { if (PV()) PV().clear(OWNER); setAdd(false); readout('Wall plate: ' + S.lay.reason, true); return; }
    sizeLine();
    setAdd(false);
    readout('Building the preview…', false);
    if (S.timer) clearTimeout(S.timer);
    S.timer = setTimeout(function () { S.timer = 0; refresh(); }, now ? 0 : 350);
  }
  function sizeLine() {
    var L = S.lay, el = $('wp-size'), hr = $('wp-h-read');
    if (el) el.textContent = L && L.ok ? WP().fmt(L.size.w) + ' x ' + WP().fmt(L.size.h) + ' mm · ' + L.live + ' slots' + (L.tiles.length > 1 ? ' · ' + L.tiles.length + ' tiles' : '') : '—';
    if (hr) hr.textContent = L && L.ok && (S.spec.shape === 'hex' || S.spec.shape === 'outline') ? WP().fmt(L.size.h) + ' mm' : 'mm';
  }

  function kernel() {
    if (S.kernel) return Promise.resolve(S.kernel);
    if (typeof NSO_CSG === 'undefined' || !NSO_CSG.load) return Promise.reject(new Error('the solid kernel (nso_csg.js) is not loaded'));
    return NSO_CSG.load().then(function (w) { S.kernel = w; return w; });
  }

  function refresh() {
    if (!isOpen()) { if (PV()) PV().clear(OWNER); return Promise.resolve(null); }
    var seq = ++S.seq, spec = clone(S.spec);
    return kernel().then(function (wasm) {
      if (seq !== S.seq) return null;                          // a newer change is on its way
      var r = WP().make(wasm, spec);
      S.last = r;
      if (!r.ok) {
        if (PV()) PV().clear(OWNER);
        setAdd(false);
        readout('Wall plate: ' + r.reason, true);
        return r;
      }
      if (isOpen() && PV()) PV().show(OWNER, r.parts.map(function (q) { return q.soup; }));
      setAdd(true);
      readout(r.text + (r.warnings.length ? '. ' + r.warnings.join('; ') : '') + '. Prints front face down.', false);
      return r;
    }).catch(function (err) {
      setAdd(false);
      readout('Wall plate: the solid kernel could not load - ' + (err && err.message ? err.message : err), true);
      return null;
    });
  }

  /* ================================================================ the map */

  function cv() { return $('wp-map'); }
  function fitView() {
    var c = cv(), L = S.lay;
    if (!c || !L || !L.ok) return null;
    var dpr = window.devicePixelRatio || 1, w = c.clientWidth || 264, h = c.clientHeight || 264;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    var pad = 10, b = L.box, k = Math.min((w - 2 * pad) / (b.x1 - b.x0), (h - 2 * pad) / (b.y1 - b.y0));
    S.view = { k: k, cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, w: w, h: h, dpr: dpr };
    return S.view;
  }
  function toScreen(x, y) { var v = S.view; return [v.w / 2 + (x - v.cx) * v.k, v.h / 2 - (y - v.cy) * v.k]; }
  function toWorld(px, py) { var v = S.view; return [v.cx + (px - v.w / 2) / v.k, v.cy - (py - v.h / 2) / v.k]; }

  function drawMap() {
    var c = cv(); if (!c) return;
    var g = c.getContext('2d'), L = S.lay;
    var v = fitView();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, c.width, c.height);
    if (!v) return;
    g.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
    var path = function (pts) { g.beginPath(); pts.forEach(function (q, i) { var p = toScreen(q[0], q[1]); if (i) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); }); g.closePath(); };
    path(L.poly);
    g.fillStyle = '#475569'; g.fill();
    g.strokeStyle = '#cbd5e1'; g.lineWidth = 1; g.stroke();
    var hw = +L.spec.holes.w, hl = Math.max(+L.spec.holes.l, hw);
    L.holes.forEach(function (h) {
      if (h.status === 'trimmed') return;
      path(WP().slotPts(h.x, h.y, hw, hl));
      if (h.status === 'on') { g.fillStyle = '#0b1220'; g.fill(); }
      else if (h.status === 'screw') { g.strokeStyle = 'rgba(248, 113, 113, 0.7)'; g.lineWidth = 0.75; g.stroke(); }
      else { g.setLineDash([2, 2]); g.strokeStyle = '#e2e8f0'; g.lineWidth = 0.75; g.stroke(); g.setLineDash([]); }
    });
    L.screws.forEach(function (sc) {
      var p = toScreen(sc.x, sc.y), r = Math.max(2.5, L.head / 2 * v.k);
      g.beginPath(); g.arc(p[0], p[1], r, 0, 2 * Math.PI);
      if (sc.on) { g.fillStyle = sc.src === 'extra' ? '#22c55e' : '#38bdf8'; g.fill(); }
      else { g.setLineDash([2, 2]); g.strokeStyle = '#38bdf8'; g.lineWidth = 1; g.stroke(); g.setLineDash([]); }
    });
    if (L.tiles.length > 1) {
      g.setLineDash([4, 3]); g.strokeStyle = '#f59e0b'; g.lineWidth = 1;
      L.seamX.forEach(function (x) { var a = toScreen(x, L.box.y0), b = toScreen(x, L.box.y1); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); });
      L.seamY.forEach(function (y) { var a = toScreen(L.box.x0, y), b = toScreen(L.box.x1, y); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); });
      g.setLineDash([]);
      g.fillStyle = '#f59e0b'; g.font = '10px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      L.tiles.forEach(function (t, i) { var p = toScreen((t.x0 + t.x1) / 2, (t.y0 + t.y1) / 2); g.fillText(String(i + 1), p[0], p[1]); });
    }
  }

  function local(ev) { var r = cv().getBoundingClientRect(); return [ev.clientX - r.left - cv().clientLeft, ev.clientY - r.top - cv().clientTop]; }
  /* what a click at map pixel (px, py) is on: a screw, a slot, or the plate */
  function pick(px, py) {
    var L = S.lay; if (!L || !L.ok || !S.view) return null;
    var w = toWorld(px, py), best = null, bd = Infinity, tol = 4 / S.view.k;
    L.screws.forEach(function (sc) { var d = Math.hypot(sc.x - w[0], sc.y - w[1]); if (d < L.head / 2 + tol && d < bd) { bd = d; best = { kind: 'screw', sc: sc }; } });
    if (best) return best;
    var hw = +L.spec.holes.w, hl = Math.max(+L.spec.holes.l, hw), r = hw / 2, hh = Math.max(0, hl / 2 - r);
    L.holes.forEach(function (h) {
      if (h.status === 'trimmed') return;
      var dy = Math.max(Math.abs(w[1] - h.y) - hh, 0), d = Math.max(0, Math.hypot(w[0] - h.x, dy) - r);
      if (d < tol && d < bd) { bd = d; best = { kind: 'slot', h: h }; }
    });
    return best || { kind: 'plate', x: w[0], y: w[1] };
  }
  function click(px, py, shift) {
    var hit = pick(px, py); if (!hit) return null;
    var s = S.spec, w = toWorld(px, py);
    if (shift) {
      if (hit.kind === 'screw') return null;
      s.screws.extra = (s.screws.extra || []).concat([[Math.round(w[0] * 10) / 10, Math.round(w[1] * 10) / 10]]);
    } else if (hit.kind === 'slot') {
      var off = s.holes.off || [], i = off.indexOf(hit.h.key);
      if (hit.h.status === 'screw') return hit;                   // a screw holds it out: drop the screw to get it back
      if (i >= 0) off.splice(i, 1); else off.push(hit.h.key);
      s.holes.off = off;
    } else if (hit.kind === 'screw') {
      if (hit.sc.src === 'extra') s.screws.extra.splice(hit.sc.ei, 1);
      else {
        var so = s.screws.off || [], j = so.indexOf(hit.sc.ai);
        if (j >= 0) so.splice(j, 1); else so.push(hit.sc.ai);
        s.screws.off = so;
      }
    } else return hit;
    changed(false);
    return hit;
  }

  /* ================================================================ tile art */

  function drawTiles() {
    var art = function (row, key, fn) {
      var r = $(row); if (!r) return;
      r.querySelectorAll('.fs-tile').forEach(function (b) {
        var c = b.querySelector('canvas'); if (!c) return;
        var g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height);
        g.save(); g.translate(c.width / 2, c.height / 2); fn(g, b.getAttribute('data-' + key)); g.restore();
      });
    };
    var poly = function (g, pts) { g.beginPath(); pts.forEach(function (q, i) { if (i) g.lineTo(q[0], -q[1]); else g.moveTo(q[0], -q[1]); }); g.closePath(); };
    art('wp-shape-row', 'shape', function (g, sh) {
      g.fillStyle = '#334155'; g.strokeStyle = '#94a3b8'; g.lineWidth = 1.5;
      if (sh === 'outline') {
        g.beginPath(); g.moveTo(-22, 18); g.bezierCurveTo(-30, -10, -5, -26, 10, -20); g.bezierCurveTo(28, -14, 26, 6, 16, 12); g.bezierCurveTo(6, 18, 4, 24, -22, 18); g.closePath();
        g.fill(); g.stroke();
        g.fillStyle = '#e2e8f0'; g.font = 'bold 10px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText('SVG', 0, 4);
        return;
      }
      var L = WP().layout({ shape: sh, w: 48, h: 44, notchW: 20, notchH: 18, cornerR: 3, holes: { on: false }, screws: { mode: 'none' } });
      if (!L.ok) return;
      poly(g, L.poly); g.fill(); g.stroke();
      g.fillStyle = '#0b1220';
      for (var y = -12; y <= 12; y += 12) for (var x = -15; x <= 15; x += 7.5) {
        if (!L.poly || !inside(L.poly, x, y)) continue;
        poly(g, WP().slotPts(x, y, 2.6, 7)); g.fill();
      }
    });
    art('wp-body-row', 'body', function (g, b) {
      /* a cut through the plate: face at the bottom */
      g.fillStyle = '#334155'; g.strokeStyle = '#94a3b8'; g.lineWidth = 1;
      var rect = function (x, y, w, h) { g.fillRect(x, y, w, h); g.strokeRect(x, y, w, h); };
      if (b === 'solid') { rect(-26, 0, 52, 12); }
      else if (b === 'shell') { rect(-26, 8, 52, 4); [-26, -12, 2, 16].forEach(function (x) { rect(x, 0, 4, 8); }); [-26, 22].forEach(function (x) { rect(x, 0, 4, 12); }); }
      else { for (var x = -26; x <= 22; x += 6) rect(x, 0, 3, 12); }
      g.fillStyle = '#0b1220';
      [-16, -2, 12].forEach(function (x) { g.fillRect(x - 2, -1, 4, 14); });
      g.fillStyle = '#94a3b8'; g.font = '8px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText('face', 0, 22);
    });
  }
  function inside(p, x, y) {
    var c = false;
    for (var i = 0, j = p.length - 1; i < p.length; j = i++) {
      var xi = p[i][0], yi = p[i][1], xj = p[j][0], yj = p[j][1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  }

  /* ================================================================ import */

  function importFile(file) {
    if (!file) return;
    var name = file.name || 'outline', isDxf = /\.dxf$/i.test(name);
    var fr = new FileReader();
    fr.onload = function () {
      var r = isDxf ? WP().fromDXF(String(fr.result)) : WP().fromLoops(svgLoops(String(fr.result)));
      if (!r.ok) { readout('Import: ' + r.reason, true); say('Wall plate import: ' + r.reason, true); return; }
      var s = S.spec;
      s.shape = 'outline'; s.outline = r.outline; s.outlineName = name;
      s.h = Math.round(s.w * r.size.h / r.size.w * 10) / 10;
      s.holes.off = []; s.screws.off = []; s.screws.extra = [];
      say('Wall plate: read ' + name + (r.loops > 1 ? ' - the biggest of its ' + r.loops + ' closed shapes' : '') + ', scaled to ' + s.w + ' mm wide.', false);
      changed(true);
    };
    fr.onerror = function () { readout('Import: the file could not be read', true); };
    fr.readAsText(file);
  }
  /* Every closed shape in an SVG, sampled with the browser's own geometry (getPointAtLength), transforms applied (getCTM). A path
     with several subpaths is split where the samples jump. */
  function svgLoops(text) {
    var doc = new DOMParser().parseFromString(text, 'image/svg+xml'), root = doc.documentElement;
    if (!root || root.nodeName.toLowerCase() !== 'svg') return [];
    var host = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    host.setAttribute('style', 'position:absolute;left:-10000px;top:0;width:10px;height:10px;visibility:hidden');
    var node = document.importNode(root, true);
    host.appendChild(node);
    document.body.appendChild(host);
    var loops = [];
    try {
      var els = node.querySelectorAll('path, polygon, polyline, rect, circle, ellipse');
      Array.prototype.forEach.call(els, function (el) {
        if (typeof el.getTotalLength !== 'function') return;
        var len = el.getTotalLength(); if (!(len > 0)) return;
        var n = Math.max(32, Math.min(4000, Math.ceil(len / 0.5))), step = len / n, M = el.getCTM ? el.getCTM() : null;
        var cur = [], prev = null;
        for (var i = 0; i <= n; i++) {
          var p = el.getPointAtLength(Math.min(len, i * step)), x = p.x, y = p.y;
          if (M) { var tx = M.a * x + M.c * y + M.e, ty = M.b * x + M.d * y + M.f; x = tx; y = ty; }
          if (prev && Math.hypot(x - prev[0], y - prev[1]) > step * 4 + 1e-6) { if (cur.length >= 3) loops.push(cur); cur = []; }
          cur.push([x, y]); prev = [x, y];
        }
        if (cur.length >= 3) loops.push(cur);
      });
    } finally { document.body.removeChild(host); }
    return loops;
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
  function add() {
    return kernel().then(function (wasm) {
      var r = WP().make(wasm, clone(S.spec));
      if (!r.ok) { say('Wall plate refused - nothing added: ' + r.reason, true); return { ok: false, reason: r.reason }; }
      if (typeof THREE === 'undefined' || typeof addModelFromZUpGeometry !== 'function') { say('Wall plate needs the viewport', true); return { ok: false, reason: 'no ingest path' }; }
      var editBefore = state.editId, cutBefore = state.cutT, ids = [], names = [], first = -1, beside = null, onBed = true;
      r.parts.forEach(function (part) {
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
        if (first < 0) { first = i; beside = want.beside; }
        if (!at.onBed) onBed = false;
        ids.push(id); names.push(name);
      });
      if (!ids.length) { say('Wall plate refused - the new piece looked empty', true); return { ok: false, reason: 'addModel refused' }; }
      if (typeof pushUndo === 'function') pushUndo({ type: 'addModels', ids: ids, editId: editBefore, cutT: cutBefore });
      if (first >= 0 && typeof selectPlaced === 'function') selectPlaced(first);
      if (typeof renderModelList === 'function') renderModelList();
      if (typeof updateOptimizeButton === 'function') updateOptimizeButton();
      if (typeof updateEditSize === 'function') updateEditSize();
      if (typeof updateAdjustUI === 'function') updateAdjustUI();
      /* what found no room here goes onto the next plate with room, a plate added if need be (app-core.js nsoSpillToPlates) */
      var sp = typeof nsoSpillToPlates === 'function' ? nsoSpillToPlates(ids) : null;
      if (sp && sp.moved) onBed = !sp.stuck;
      var txt = 'Dropped ' + (names.length > 2 ? names.length + ' tiles (' + names[0] + ' to ' + names[names.length - 1] + ')' : names.join(' and ')) + ' - ' + r.text + (beside ? ', beside ' + beside : '') + '.';
      if (r.warnings.length) txt += ' ' + r.warnings.join('; ') + '.';
      if (sp && sp.moved) txt += sp.note;
      else if (!onBed) txt += ' The plate has no free room left - some sit past the edge (+ plate adds a bed).';
      say(txt, !onBed);
      if (PV()) PV().rest(OWNER);                              // no ghost beside what just landed, until the next click in the card
      return { ok: true, modelIds: ids, names: names, info: r.info };
    }).catch(function (err) { say('Wall plate: ' + (err && err.message ? err.message : err), true); return { ok: false, reason: String(err) }; });
  }

  /* ================================================================ wiring */

  function wire() {
    var m = menu();
    if (!m || !WP()) return;
    load();
    var fieldIds = ['inp-wp-w', 'inp-wp-h', 'inp-wp-notchw', 'inp-wp-notchh', 'sel-wp-corners', 'inp-wp-cornerr', 'sel-wp-edge', 'inp-wp-thick',
      'inp-wp-face', 'inp-wp-rim', 'inp-wp-cell', 'inp-wp-rib', 'sel-wp-pattern', 'sel-wp-layout', 'inp-wp-sw', 'inp-wp-sl', 'inp-wp-px', 'inp-wp-py',
      'inp-wp-rows', 'inp-wp-cols', 'inp-wp-margin', 'sel-wp-screws', 'inp-wp-sd', 'inp-wp-inset', 'chk-wp-csink', 'inp-wp-head', 'inp-wp-standoff',
      'chk-wp-modular', 'sel-wp-bed', 'inp-wp-tilew', 'inp-wp-tileh'];
    fieldIds.forEach(function (id) {
      var el = $(id); if (!el) return;
      var on = function () { readFields(id); changed(false); };
      el.addEventListener(el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input', on);
    });
    $('wp-shape-row').addEventListener('click', function (ev) {
      var b = ev.target.closest('.fs-tile'); if (!b) return;
      var sh = b.getAttribute('data-shape');
      if (sh === 'outline') { $('wp-import-file').click(); if (!S.spec.outline) return; }
      if (S.spec.shape !== sh) { S.spec.holes.off = []; S.spec.screws.off = []; S.spec.screws.extra = []; }
      S.spec.shape = sh;
      changed(true);
    });
    $('wp-import-file').addEventListener('change', function (ev) { var f = ev.target.files && ev.target.files[0]; importFile(f); ev.target.value = ''; });
    $('wp-body-row').addEventListener('click', function (ev) {
      var b = ev.target.closest('.fs-tile'); if (!b) return;
      S.spec.body = b.getAttribute('data-body');
      changed(true);
    });
    $('btn-wp-reset').addEventListener('click', function () { S.spec.holes.off = []; S.spec.screws.off = []; S.spec.screws.extra = []; changed(true); });
    $('btn-wp-add').addEventListener('click', function () { add(); });
    var c = cv();
    c.addEventListener('click', function (ev) { var at = local(ev); click(at[0], at[1], ev.shiftKey); });
    c.addEventListener('mousemove', function (ev) {
      var at = local(ev), h = pick(at[0], at[1]);
      c.title = !h ? '' : h.kind === 'screw' ? (h.sc.on ? 'Click: drop this screw' : 'Click: put this screw back') :
        h.kind === 'slot' ? (h.h.status === 'screw' ? 'Left out for a screw - drop the screw to get it back' : h.h.status === 'off' ? 'Click: turn this slot back on' : 'Click: turn this slot off') :
        'Shift+click: add a screw here';
    });
    if (typeof ResizeObserver === 'function') new ResizeObserver(function () { if (isOpen()) drawMap(); }).observe(c);
    var onToggle = function () {
      if (isOpen()) { drawTiles(); syncFields(); S.lay = WP().layout(S.spec); drawMap(); sizeLine(); refresh(); }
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
  window.nsoWallPlate = {
    spec: function () { return clone(S.spec); },
    setSpec: function (sp) { S.spec = WP().merge(sp); changed(true); return clone(S.spec); },
    layout: function () { return S.lay; },
    refresh: refresh, add: add, click: function (x, y, shift) { fitView(); var p = toScreen(x, y); return click(p[0], p[1], !!shift); },
    importText: function (name, text) { importFile(new File([text], name)); },
    state: function () {
      var g = PV() ? PV().state() : { owner: null, count: 0 }, mine = g.owner === OWNER;
      return { open: isOpen(), ok: S.ok, ghosts: mine ? g.count : 0, last: S.last ? { ok: S.last.ok, reason: S.last.reason || null, text: S.last.text || null, info: S.last.info || null, warnings: S.last.warnings || [] } : null };
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
