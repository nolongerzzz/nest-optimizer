/* app-wallhook.js - the Hook part of the Wall mount card (app-wallmount.js picks the part): a hook that drops into a slot of
   the wall plate and clicks in. It is made to the plate's PATTERN - the locked plate's, or the Plate part's as it stands
   (window.nsoWallMount.pattern()) - so the slot it is cut for is the slot that was measured. The geometry is
   nso_wallhook.js (headless, tools/nso_wallhook_test.js puts the hook in a plate); here are the fields, the drawing, the
   live preview on the plate (app-piece-preview.js) and the bake. docs/WALL-HOOK.md.

   THE DRAWING is NSO_WallHook.plan(spec, pattern) - no kernel: the hook from the side, seated, with the plate cut through
   its slots in grey and the wall behind. THE PREVIEW is the hook as it prints, lying on its side.

   The spec is kept in this browser (localStorage, a convenience). PAINT SCOPE: NONE - new pieces only; the selected piece
   is read for its footprint, to stand the new one beside it. See docs/HANDOFF.md, "Scoping". */

(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }
  function say(msg, bad) { if (typeof setStatus === 'function') setStatus(msg, !!bad); }
  function WH() { return typeof NSO_WallHook !== 'undefined' ? NSO_WallHook : null; }
  function PV() { return window.nsoPiecePreview; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  var STORE = 'nso.wallhook.v1', OWNER = 'wallhook', BESIDE_GAP = 6;
  var S = { spec: null, plan: null, src: null, last: null, ok: false, timer: 0, seq: 0, kernel: null };
  var NUMS = [['inp-wh-fit', 'fit'], ['inp-wh-grip', 'grip'], ['inp-wh-catch', 'catch'], ['inp-wh-tab', 'tab'], ['inp-wh-click', 'click'],
    ['inp-wh-spine', 'spine'], ['inp-wh-reach', 'reach'], ['inp-wh-tip', 'tip'], ['inp-wh-arm', 'arm'], ['inp-wh-count', 'count']];

  function load() { var sp = null; try { sp = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) { sp = null; } S.spec = WH().merge(sp || {}); }
  function save() { try { localStorage.setItem(STORE, JSON.stringify(S.spec)); } catch (e) { /* private mode */ } }
  function syncFields() {
    NUMS.forEach(function (f) { var el = $(f[0]); if (el && document.activeElement !== el) el.value = S.spec[f[1]]; });
    var two = $('chk-wh-two'); if (two) two.checked = !!S.spec.twoSlot;
  }
  function readFields() {
    NUMS.forEach(function (f) { var el = $(f[0]), v = el ? parseFloat(el.value) : NaN; if (isFinite(v)) S.spec[f[1]] = v; });
    S.spec.twoSlot = $('chk-wh-two').checked;
    S.spec.count = Math.max(1, Math.min(24, Math.round(S.spec.count) || 1));
  }

  function menu() { return $('menu-wallhook'); }
  function isOpen() { var m = menu(); for (var d = m; d; d = d.parentElement && d.parentElement.closest('details')) if (!d.open) return false; return !!m; }
  function readout(text, bad) { var el = $('wh-readout'); if (el) { el.textContent = text; el.classList.toggle('is-bad', !!bad); } }
  function setAdd(on) { var b = $('btn-wh-add'); if (b) b.disabled = !on; S.ok = !!on; }
  function source() { return window.nsoWallMount && window.nsoWallMount.pattern ? window.nsoWallMount.pattern() : null; }

  function changed(now) {
    save(); syncFields();
    S.src = source();
    S.plan = WH().plan(S.spec, S.src && S.src.pattern);
    draw();
    var forEl = $('wh-for');
    if (forEl) forEl.textContent = !S.src ? 'No plate to fit.' : S.src.locked ? 'Made for the locked plate, ' + S.src.name + '.' : 'Made for the Plate part as it is set now - lock a plate to pin it.';
    if (!S.plan.ok) { if (PV()) PV().clear(OWNER); setAdd(false); readout('Hook: ' + S.plan.reason, true); return; }
    setAdd(false);
    readout('Building the preview…', false);
    if (S.timer) clearTimeout(S.timer);
    S.timer = setTimeout(function () { S.timer = 0; refresh(); }, now ? 0 : 350);
  }
  function kernel() {
    if (S.kernel) return Promise.resolve(S.kernel);
    if (typeof NSO_CSG === 'undefined' || !NSO_CSG.load) return Promise.reject(new Error('the solid kernel (nso_csg.js) is not loaded'));
    return NSO_CSG.load().then(function (w) { S.kernel = w; return w; });
  }
  function refresh() {
    if (!isOpen()) { if (PV()) PV().clear(OWNER); return Promise.resolve(null); }
    var seq = ++S.seq, spec = clone(S.spec), src = S.src;
    return kernel().then(function (wasm) {
      if (seq !== S.seq) return null;
      var r = WH().make(wasm, spec, src && src.pattern);
      S.last = r;
      if (!r.ok) { if (PV()) PV().clear(OWNER); setAdd(false); readout('Hook: ' + r.reason, true); return r; }
      if (isOpen() && PV()) PV().show(OWNER, r.parts.map(function (q) { return q.soup; }));
      setAdd(true);
      readout(r.text + (r.warnings.length ? '. ' + r.warnings.join('; ') : '') + '. Prints lying on its side, no supports. Push it in held ' + WH().fmt(spec.catch) + ' mm high, then down.', false);
      return r;
    }).catch(function (err) { setAdd(false); readout('Hook: the solid kernel could not load - ' + (err && err.message ? err.message : err), true); return null; });
  }

  /* ================================================================ the drawing */

  function draw() {
    var c = $('wh-map'); if (!c) return;
    var g = c.getContext('2d'), P = S.plan, dpr = window.devicePixelRatio || 1, w = c.clientWidth || 264, h = c.clientHeight || 264;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height);
    if (!P || !P.ok) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    var p = P.pattern, T = +p.thick, L = +p.slot.l, back = T + (+p.standoff > 0 ? +p.standoff : P.spec.tab + 2);
    var a0 = -back - 3, a1 = P.bounds.a1 + 3, b0 = P.bounds.b0 - 6, b1 = Math.max(P.bounds.b1, L) + 8;
    var pad = 8, k = Math.min((w - 2 * pad) / (a1 - a0), (h - 2 * pad) / (b1 - b0));
    var ox = pad + (w - 2 * pad - (a1 - a0) * k) / 2 - a0 * k, oy = h - pad - (h - 2 * pad - (b1 - b0) * k) / 2 + b0 * k;
    var X = function (a) { return ox + a * k; }, Y = function (b) { return oy - b * k; };
    var box = function (x0, x1, y0, y1) { g.fillRect(X(x0), Y(y1), (x1 - x0) * k, (y1 - y0) * k); };
    /* the wall */
    g.strokeStyle = '#64748b'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(X(-back), Y(b0)); g.lineTo(X(-back), Y(b1)); g.stroke();
    g.lineWidth = 0.75; for (var yy = b0 + 4; yy < b1; yy += Math.max(6, 6 / k)) { g.beginPath(); g.moveTo(X(-back), Y(yy)); g.lineTo(X(-back) - 4, Y(yy) + 4); g.stroke(); }
    /* the plate, cut through the column of slots: solid between them */
    g.fillStyle = '#94a3b8';
    var slots = [[0, L]];
    if (P.col) for (var n = 1; -n * P.col + L > b0; n++) slots.push([-n * P.col, -n * P.col + L]);
    if (P.col) for (var m = 1; m * P.col < b1; m++) slots.push([m * P.col, m * P.col + L]);
    slots.sort(function (q, r) { return q[0] - r[0]; });
    var at = b0;
    slots.forEach(function (sl) { if (sl[0] > at) box(-T, 0, at, Math.min(sl[0], b1)); at = Math.max(at, sl[1]); });
    if (at < b1) box(-T, 0, at, b1);
    /* the hook */
    g.fillStyle = '#38bdf8';
    P.rects.forEach(function (q) { box(q.a0, q.a1, q.b0, q.b1); });
    if (P.bump) { g.beginPath(); P.bump.forEach(function (q, i) { if (i) g.lineTo(X(q[0]), Y(q[1])); else g.moveTo(X(q[0]), Y(q[1])); }); g.closePath(); g.fill(); }
    g.fillStyle = '#94a3b8'; g.font = '9px system-ui, sans-serif'; g.textBaseline = 'top'; g.textAlign = 'left';
    g.fillText('wall', X(-back) + 3, Y(b1) + 2);
    g.textAlign = 'center'; g.fillText('plate', X(-T / 2), Y(b0) - 11);
    var sz = $('wh-size'); if (sz) sz.textContent = WH().fmt(P.blade) + ' mm blade · ' + WH().fmt(P.neck) + ' mm neck';
  }

  /* ================================================================ the bake */

  function nextName(label) {
    var top = 0, re = new RegExp('^' + label + ' (\\d+)$');
    (typeof nsoAllModels === 'function' ? nsoAllModels() : (state.models || [])).forEach(function (m) { var hitN = m && re.exec(m.name || ''); if (hitN) top = Math.max(top, parseInt(hitN[1], 10)); });
    return label + ' ' + (top + 1);
  }
  function wantedSpot(made) {
    var sel = (state.selectedIndex >= 0) ? state.placed[state.selectedIndex] : null;
    if (!sel || !sel.mesh) return { x: 0, z: 0 };
    var fp = (typeof placedFootprint === 'function') ? placedFootprint(sel) : null;
    return { x: (fp ? fp.maxx : sel.x + (sel.width || 0) / 2) + BESIDE_GAP + made.size.x / 2, z: fp ? (fp.minz + fp.maxz) / 2 : sel.z };
  }
  function add() {
    return kernel().then(function (wasm) {
      var src = source(), r = WH().make(wasm, clone(S.spec), src && src.pattern);
      if (!r.ok) { say('Hook refused - nothing added: ' + r.reason, true); return { ok: false, reason: r.reason }; }
      if (typeof THREE === 'undefined' || typeof addModelFromZUpGeometry !== 'function') { say('Hook needs the viewport', true); return { ok: false, reason: 'no ingest path' }; }
      var editBefore = state.editId, cutBefore = state.cutT, ids = [], names = [], first = -1, onBed = true;
      for (var n = 0; n < S.spec.count; n++) {
        var g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(r.parts[0].soup), 3));
        var name = nextName('Hook'), id = addModelFromZUpGeometry(name, g, { keepSelection: true, silent: true });
        if (id == null) continue;
        var made = state.models.find(function (x) { return x && x.id === id; });
        var want = wantedSpot(made), entry = placeModelMovable(made, want.x, want.z), at = { x: want.x, z: want.z, onBed: true };
        if (entry && typeof nsoFreeSpot === 'function') at = nsoFreeSpot(entry, want);
        if (entry && typeof applyPlacedXZ === 'function') applyPlacedXZ(entry, at.x, at.z);
        var i = entry ? state.placed.indexOf(entry) : -1;
        if (i >= 0 && typeof selectPlaced === 'function') selectPlaced(i);
        if (first < 0) first = i;
        if (!at.onBed) onBed = false;
        ids.push(id); names.push(name);
      }
      if (!ids.length) { say('Hook refused - the new piece looked empty', true); return { ok: false, reason: 'addModel refused' }; }
      if (typeof pushUndo === 'function') pushUndo({ type: 'addModels', ids: ids, editId: editBefore, cutT: cutBefore });
      if (first >= 0 && typeof selectPlaced === 'function') selectPlaced(first);
      if (typeof renderModelList === 'function') renderModelList();
      if (typeof updateOptimizeButton === 'function') updateOptimizeButton();
      if (typeof updateEditSize === 'function') updateEditSize();
      if (typeof updateAdjustUI === 'function') updateAdjustUI();
      /* what found no room here goes onto the next plate with room, a plate added if need be (app-core.js nsoSpillToPlates) */
      var sp = typeof nsoSpillToPlates === 'function' ? nsoSpillToPlates(ids) : null;
      if (sp && sp.moved) onBed = !sp.stuck;
      say('Dropped ' + (names.length === 1 ? names[0] : names.length + ' hooks (' + names[0] + ' to ' + names[names.length - 1] + ')') + ' - ' + r.text + '.' + (sp && sp.moved ? sp.note : (onBed ? '' : ' The plate has no free room left - some sit past the edge (+ plate adds a bed).')), !onBed);
      if (PV()) PV().rest(OWNER);                              // no ghost beside what just landed, until the next click in the card
      return { ok: true, modelIds: ids, names: names, info: r.info };
    }).catch(function (err) { say('Hook: ' + (err && err.message ? err.message : err), true); return { ok: false, reason: String(err) }; });
  }

  function wire() {
    var m = menu();
    if (!m || !WH()) return;
    load();
    NUMS.map(function (f) { return f[0]; }).concat(['chk-wh-two']).forEach(function (id) {
      var el = $(id); if (!el) return;
      var on = function () { readFields(); changed(false); };
      el.addEventListener('input', on); el.addEventListener('change', on);
    });
    $('btn-wh-reset').addEventListener('click', function () { S.spec = WH().merge({}); changed(true); });
    $('btn-wh-add').addEventListener('click', function () { add(); });
    var c = $('wh-map');
    if (c && typeof ResizeObserver === 'function') new ResizeObserver(function () { if (isOpen()) draw(); }).observe(c);
    var onToggle = function () { if (isOpen()) changed(true); else if (PV()) PV().clear(OWNER); };
    for (var d = m; d; d = d.parentElement && d.parentElement.closest('details')) d.addEventListener('toggle', onToggle);
    /* the locked plate changed (app-wallmount.js): the hook is for another plate now */
    window.addEventListener('nso-wallmount-plate', function () { if (isOpen()) changed(true); });
    window.addEventListener('nso-piece-preview-wake', function (ev) { if (ev.detail && ev.detail.owner === OWNER && isOpen()) refresh(); });
    window.addEventListener('pointerup', function () { if (!isOpen()) return; setTimeout(function () { if (PV() && PV().state().owner === OWNER) PV().place(); }, 0); });
    syncFields();
    if (isOpen()) onToggle();
  }

  window.nsoWallHook = {
    spec: function () { return clone(S.spec); },
    setSpec: function (sp) { S.spec = WH().merge(sp); changed(true); return clone(S.spec); },
    plan: function () { return S.plan; }, refresh: refresh, add: add,
    state: function () {
      var g = PV() ? PV().state() : { owner: null, count: 0 }, mine = g.owner === OWNER;
      return { open: isOpen(), ok: S.ok, ghosts: mine ? g.count : 0, source: S.src ? { name: S.src.name, locked: S.src.locked } : null,
        last: S.last ? { ok: S.last.ok, reason: S.last.reason || null, text: S.last.text || null, info: S.last.info || null, warnings: S.last.warnings || [] } : null };
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
