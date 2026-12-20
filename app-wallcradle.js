/* app-wallcradle.js - the Cradle part of the Wall mount card (app-wallmount.js picks the part): a tilted cradle that hangs in
   the wall plate's slots and carries a box - a filament changer - leaning forward. One cradle is two pieces: the cradle,
   one solid hung by three columns of hooks, and its comb, which drops into a channel dead centre on the arm and slides
   down it to lock, its teeth standing between the ribs of the box's end wall. Made to the plate's PATTERN
   (window.nsoWallMount.pattern()) and to the Hook part's fit (window.nsoWallHook.spec(): the same neck, tab, catch and
   click). The geometry is nso_wallcradle.js (headless; tools/nso_wallcradle_test.js puts the comb on and hangs it in a
   plate); here are the fields, the drawing, the live preview (app-piece-preview.js) and the bake. docs/WALL-CRADLE.md.

   THE DRAWING is NSO_WallCradle.plan - no kernel: the cradle from the side, hung, with the plate cut through its slots in
   grey, the wall behind, the comb's pocket dark and the comb in amber. THE PREVIEW is the pieces as they print, on their
   sides.

   The spec is kept in this browser (localStorage, a convenience). PAINT SCOPE: NONE - new pieces only; the selected piece
   is read for its footprint, to stand the new ones beside it. See docs/HANDOFF.md, "Scoping". */

(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }
  function say(msg, bad) { if (typeof setStatus === 'function') setStatus(msg, !!bad); }
  function WC() { return typeof NSO_WallCradle !== 'undefined' ? NSO_WallCradle : null; }
  function PV() { return window.nsoPiecePreview; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  var STORE = 'nso.wallcradle.v4', OWNER = 'wallcradle', BESIDE_GAP = 6;
  var S = { spec: null, plan: null, src: null, last: null, ok: false, timer: 0, seq: 0, kernel: null };
  var NUMS = [['inp-wc-hooks', 'hooks'], ['inp-wc-span', 'span'], ['inp-wc-tilt', 'tilt'], ['inp-wc-standoff', 'standoff'], ['inp-wc-arm', 'arm'],
    ['inp-wc-armt', 'armT'], ['inp-wc-frame', 'frame'], ['inp-wc-web', 'web'], ['inp-wc-fin', 'rearFin'], ['inp-wc-lip', 'lip'],
    ['inp-wc-combh', 'combH'], ['inp-wc-combt', 'combT'], ['inp-wc-endtrim', 'endTrim'], ['inp-wc-lead', 'lead'], ['inp-wc-supfit', 'supFit'], ['inp-wc-teeth', 'teeth'], ['inp-wc-combback', 'combBack'], ['inp-wc-pitch', 'pitch'], ['inp-wc-gap', 'gap'], ['inp-wc-combfit', 'combFit']];

  function load() { var sp = null; try { sp = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) { sp = null; } S.spec = WC().merge(sp || {}); }
  function save() { try { localStorage.setItem(STORE, JSON.stringify(S.spec)); } catch (e) { /* private mode */ } }
  function syncFields() {
    NUMS.forEach(function (f) { var el = $(f[0]); if (el && document.activeElement !== el) el.value = S.spec[f[1]]; });
    var c = $('chk-wc-comb'); if (c) c.checked = !!S.spec.comb;
    var sd = $('sel-wc-make'); if (sd && document.activeElement !== sd) sd.value = S.spec.make;
    ['wc-row-comb', 'wc-row-comb2', 'wc-row-comb3'].forEach(function (id) { var el = $(id); if (el) el.hidden = !S.spec.comb; });
  }
  function readFields() {
    NUMS.forEach(function (f) { var el = $(f[0]), v = el ? parseFloat(el.value) : NaN; if (isFinite(v)) S.spec[f[1]] = v; });
    S.spec.comb = $('chk-wc-comb').checked;
    S.spec.make = $('sel-wc-make').value;
  }

  function menu() { return $('menu-wallcradle'); }
  function isOpen() { var m = menu(); for (var d = m; d; d = d.parentElement && d.parentElement.closest('details')) if (!d.open) return false; return !!m; }
  function readout(text, bad) { var el = $('wc-readout'); if (el) { el.textContent = text; el.classList.toggle('is-bad', !!bad); } }
  function setAdd(on) { var b = $('btn-wc-add'); if (b) b.disabled = !on; S.ok = !!on; }
  function source() { return window.nsoWallMount && window.nsoWallMount.pattern ? window.nsoWallMount.pattern() : null; }
  function hookSpec() { return window.nsoWallHook && window.nsoWallHook.spec ? window.nsoWallHook.spec() : {}; }

  function changed(now) {
    save(); syncFields();
    S.src = source();
    S.plan = WC().plan(S.spec, S.src && S.src.pattern, hookSpec());
    draw();
    var forEl = $('wc-for');
    if (forEl) forEl.textContent = (!S.src ? 'No plate to fit.' : S.src.locked ? 'Made for the locked plate, ' + S.src.name + '.' : 'Made for the Plate part as it is set now - lock a plate to pin it.') + ' The hooks use the Hook part\'s Fit, Grip, Catch, Tab and Click.';
    if (!S.plan.ok) { if (PV()) PV().clear(OWNER); setAdd(false); readout('Cradle: ' + S.plan.reason, true); return; }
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
    var seq = ++S.seq, spec = clone(S.spec), src = S.src, hs = hookSpec();
    return kernel().then(function (wasm) {
      if (seq !== S.seq) return null;
      var r = WC().make(wasm, spec, src && src.pattern, hs);
      S.last = r;
      if (!r.ok) { if (PV()) PV().clear(OWNER); setAdd(false); readout('Cradle: ' + r.reason, true); return r; }
      if (isOpen() && PV()) PV().show(OWNER, r.parts.map(function (q) { return q.soup; }));
      setAdd(true);
      readout(r.text + (r.warnings.length ? '. ' + r.warnings.join('; ') : '') + '. Print each piece on its side - a cradle and its comb fit one bed; support the hooks that are not on the bed (behind the plate, nothing shows). Drop the comb into the arm, slide it down to lock, then hang the cradle like a hook: held ' + WC().fmt(hs.catch || 5.5) + ' mm high, in, then down.', false);
      return r;
    }).catch(function (err) { setAdd(false); readout('Cradle: the solid kernel could not load - ' + (err && err.message ? err.message : err), true); return null; });
  }

  function draw() {
    var c = $('wc-map'); if (!c) return;
    var g = c.getContext('2d'), P = S.plan, dpr = window.devicePixelRatio || 1, w = c.clientWidth || 264, h = c.clientHeight || 264;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height);
    if (!P || !P.ok) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    var p = P.pattern, T = +p.thick, L = +p.slot.l, back = T + (+p.standoff > 0 ? +p.standoff : 5);
    var combTop = P.comb ? Math.max.apply(null, P.comb.teeth[0].pts.map(function (q) { return q[1]; })) : P.bounds.b1, C = P.comb;
    var a0 = -back - 6, a1 = P.bounds.a1 + 6, b0 = P.bounds.b0 - 8, b1 = Math.max(P.bounds.b1, combTop) + 8;
    var pad = 8, k = Math.min((w - 2 * pad) / (a1 - a0), (h - 2 * pad) / (b1 - b0));
    var ox = pad + (w - 2 * pad - (a1 - a0) * k) / 2 - a0 * k, oy = h - pad - (h - 2 * pad - (b1 - b0) * k) / 2 + b0 * k;
    var X = function (a) { return ox + a * k; }, Y = function (b) { return oy - b * k; };
    var poly = function (pts) { g.beginPath(); pts.forEach(function (q, i) { if (i) g.lineTo(X(q[0]), Y(q[1])); else g.moveTo(X(q[0]), Y(q[1])); }); g.closePath(); g.fill(); };
    g.strokeStyle = '#64748b'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(X(-back), Y(b0)); g.lineTo(X(-back), Y(b1)); g.stroke();
    g.fillStyle = '#94a3b8';
    var slots = [], at = b0;
    if (P.col) for (var n = Math.ceil((b0 - L) / P.col); n * P.col < b1; n++) slots.push([n * P.col, n * P.col + L]); else slots.push([0, L]);
    slots.forEach(function (sl) { if (sl[0] > at) g.fillRect(X(-T), Y(Math.min(sl[0], b1)), T * k, (Math.min(sl[0], b1) - at) * k); at = Math.max(at, sl[1]); });
    if (at < b1) g.fillRect(X(-T), Y(b1), T * k, (b1 - at) * k);
    g.fillStyle = '#38bdf8';
    P.polys.forEach(function (q) { poly(q.pts); });
    P.hooks.forEach(function (q) { poly(q.pts); });
    if (P.bump) poly(P.bump);
    g.fillStyle = '#7dd3fc'; P.midHooks.forEach(function (q) { poly(q.pts); });
    if (C) { g.fillStyle = '#0b1220'; C.cutPts.forEach(poly); g.fillStyle = '#f59e0b'; C.pts.forEach(poly); }
    var sz = $('wc-size'); if (sz) sz.textContent = WC().fmt(P.size.a) + ' × ' + WC().fmt(P.size.b) + ' × ' + WC().fmt(P.thick) + ' mm · ' + P.hookCount + ' hooks';
  }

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
      var src = source(), r = WC().make(wasm, clone(S.spec), src && src.pattern, hookSpec());
      if (!r.ok) { say('Cradle refused - nothing added: ' + r.reason, true); return { ok: false, reason: r.reason }; }
      if (typeof THREE === 'undefined' || typeof addModelFromZUpGeometry !== 'function') { say('Cradle needs the viewport', true); return { ok: false, reason: 'no ingest path' }; }
      var editBefore = state.editId, cutBefore = state.cutT, ids = [], names = [], first = -1, onBed = true;
      r.parts.forEach(function (part) {
        var g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(part.soup), 3));
        var name = nextName(part.label), id = addModelFromZUpGeometry(name, g, { keepSelection: true, silent: true });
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
      if (!ids.length) { say('Cradle refused - the new pieces looked empty', true); return { ok: false, reason: 'addModel refused' }; }
      if (typeof pushUndo === 'function') pushUndo({ type: 'addModels', ids: ids, editId: editBefore, cutT: cutBefore });
      if (first >= 0 && typeof selectPlaced === 'function') selectPlaced(first);
      if (typeof renderModelList === 'function') renderModelList();
      if (typeof updateOptimizeButton === 'function') updateOptimizeButton();
      if (typeof updateEditSize === 'function') updateEditSize();
      if (typeof updateAdjustUI === 'function') updateAdjustUI();
      /* what found no room here goes onto the next plate with room, a plate added if need be (app-core.js nsoSpillToPlates) */
      var sp = typeof nsoSpillToPlates === 'function' ? nsoSpillToPlates(ids) : null;
      if (sp && sp.moved) onBed = !sp.stuck;
      say('Dropped ' + names.length + ' pieces (' + names.join(', ') + ') - ' + r.text + '.' + (sp && sp.moved ? sp.note : (onBed ? '' : ' They do not all fit one plate - some sit past the edge (+ plate adds a bed).')), !onBed);
      if (PV()) PV().rest(OWNER);                              // no ghost beside what just landed, until the next click in the card
      return { ok: true, modelIds: ids, names: names, info: r.info };
    }).catch(function (err) { say('Cradle: ' + (err && err.message ? err.message : err), true); return { ok: false, reason: String(err) }; });
  }

  function wire() {
    var m = menu();
    if (!m || !WC()) return;
    load();
    NUMS.map(function (f) { return f[0]; }).concat(['chk-wc-comb', 'sel-wc-make']).forEach(function (id) {
      var el = $(id); if (!el) return;
      var on = function () { readFields(); changed(false); };
      el.addEventListener('input', on); el.addEventListener('change', on);
    });
    $('btn-wc-reset').addEventListener('click', function () { S.spec = WC().merge({}); changed(true); });
    $('btn-wc-add').addEventListener('click', function () { add(); });
    var c = $('wc-map');
    if (c && typeof ResizeObserver === 'function') new ResizeObserver(function () { if (isOpen()) draw(); }).observe(c);
    var onToggle = function () { if (isOpen()) changed(true); else if (PV()) PV().clear(OWNER); };
    for (var d = m; d; d = d.parentElement && d.parentElement.closest('details')) d.addEventListener('toggle', onToggle);
    window.addEventListener('nso-wallmount-plate', function () { if (isOpen()) changed(true); });
    window.addEventListener('nso-piece-preview-wake', function (ev) { if (ev.detail && ev.detail.owner === OWNER && isOpen()) refresh(); });
    window.addEventListener('pointerup', function () { if (!isOpen()) return; setTimeout(function () { if (PV() && PV().state().owner === OWNER) PV().place(); }, 0); });
    syncFields();
    if (isOpen()) onToggle();
  }

  window.nsoWallCradle = {
    spec: function () { return clone(S.spec); },
    setSpec: function (sp) { S.spec = WC().merge(sp); changed(true); return clone(S.spec); },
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
