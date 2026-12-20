/* app-wallbar.js - the Bar part of the Wall mount card (app-wallmount.js picks the part): a block that velcros to the wall
   behind a plate, between the strips, and fills the gap behind it. At the plate's top with TABS it holds the top from
   pulling forward - the plate drops onto the tabs the way a hook drops into the plate; at the bottom without tabs it is a
   BACKER the plate's bottom pushes on. Behind every other slot it covers there is a pocket, so hooks (a cradle's too)
   still go in. Made to the plate's PATTERN (window.nsoWallMount.pattern()), the Hook part's fit (window.nsoWallHook.spec())
   and the strips' depth and width (window.nsoWallStrip.spec()). The geometry is nso_wallbar.js (headless;
   tools/nso_wallbar_test.js puts a plate on it and a cradle on that). docs/WALL-BAR.md.

   THE DRAWING is NSO_WallBar.plan - no kernel: the plate from the front (the wall view), the bar's band, every slot, the
   ones that can take a tab ringed and the tabs in amber. CLICK a ringed slot to give it a tab or take it away. THE PREVIEW
   is the bar as it prints, on its back.

   The spec is kept in this browser (localStorage, a convenience). PAINT SCOPE: NONE - new pieces only. */

(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }
  function say(msg, bad) { if (typeof setStatus === 'function') setStatus(msg, !!bad); }
  function WB() { return typeof NSO_WallBar !== 'undefined' ? NSO_WallBar : null; }
  function PV() { return window.nsoPiecePreview; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  var STORE = 'nso.wallbar.v1', OWNER = 'wallbar', BESIDE_GAP = 6;
  var S = { spec: null, plan: null, src: null, last: null, ok: false, timer: 0, seq: 0, kernel: null, view: null };
  var NUMS = [['inp-wb-inset', 'inset'], ['inp-wb-high', 'high'], ['inp-wb-len', 'len'], ['inp-wb-depth', 'depth'], ['inp-wb-pfit', 'pocketFit']];

  function load() { var sp = null; try { sp = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) { sp = null; } S.spec = WB().merge(sp || {}); }
  function save() { try { localStorage.setItem(STORE, JSON.stringify(S.spec)); } catch (e) { /* private mode */ } }
  function hookSpec() { return window.nsoWallHook && window.nsoWallHook.spec ? window.nsoWallHook.spec() : {}; }
  /* the strips' depth and width, so the bar fills the gap behind the plate and fits between them */
  function withStrips(sp) {
    var st = window.nsoWallStrip && window.nsoWallStrip.spec ? window.nsoWallStrip.spec() : null;
    if (st) { sp.stripD = +st.d || sp.stripD; sp.stripW = +st.w || sp.stripW; }
    return sp;
  }
  function syncFields() {
    NUMS.forEach(function (f) { var el = $(f[0]); if (el && document.activeElement !== el) el.value = S.spec[f[1]]; });
    var t = $('chk-wb-tab'); if (t) t.checked = !!S.spec.tab;
    var a = $('sel-wb-at'); if (a && document.activeElement !== a) a.value = S.spec.at;
    var m = $('sel-wb-make'); if (m && document.activeElement !== m) m.value = S.spec.make;
  }
  function readFields() {
    NUMS.forEach(function (f) { var el = $(f[0]), v = el ? parseFloat(el.value) : NaN; if (isFinite(v)) S.spec[f[1]] = v; });
    S.spec.tab = $('chk-wb-tab').checked;
    S.spec.at = $('sel-wb-at').value;
    S.spec.make = $('sel-wb-make').value;
  }

  function menu() { return $('menu-wallbar'); }
  function isOpen() { var m = menu(); for (var d = m; d; d = d.parentElement && d.parentElement.closest('details')) if (!d.open) return false; return !!m; }
  function readout(text, bad) { var el = $('wb-readout'); if (el) { el.textContent = text; el.classList.toggle('is-bad', !!bad); } }
  function setAdd(on) { var b = $('btn-wb-add'); if (b) b.disabled = !on; S.ok = !!on; }
  function source() { return window.nsoWallMount && window.nsoWallMount.pattern ? window.nsoWallMount.pattern() : null; }

  function changed(now) {
    save(); syncFields();
    S.src = source();
    S.plan = WB().plan(withStrips(clone(S.spec)), S.src && S.src.pattern, hookSpec());
    draw();
    var forEl = $('wb-for');
    if (forEl) forEl.textContent = !S.src ? 'No plate to fit.' : S.src.locked ? 'Made for the locked plate, ' + S.src.name + '.' : 'Made for the Plate part as it is set now - lock a plate to pin it.';
    if (!S.plan.ok) { if (PV()) PV().clear(OWNER); setAdd(false); readout('Bar: ' + S.plan.reason, true); return; }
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
  function howTo(r) {
    var tabs = r.info.tabs[0] > 0;
    return '. Prints on its back (the velcro side)' + (tabs ? '; give each tab\'s catch a little support. Velcro it to the wall, hold the plate ' + WB().fmt(r.info.drop) + ' mm high, push it back over the tabs and let it drop, then the corner screws.' : ', no supports. Velcro it to the wall behind the plate\'s bottom.');
  }
  function refresh() {
    if (!isOpen()) { if (PV()) PV().clear(OWNER); return Promise.resolve(null); }
    var seq = ++S.seq, spec = withStrips(clone(S.spec)), src = S.src, hs = hookSpec();
    return kernel().then(function (wasm) {
      if (seq !== S.seq) return null;
      var r = WB().make(wasm, spec, src && src.pattern, hs);
      S.last = r;
      if (!r.ok) { if (PV()) PV().clear(OWNER); setAdd(false); readout('Bar: ' + r.reason, true); return r; }
      if (isOpen() && PV()) PV().show(OWNER, r.parts.map(function (q) { return q.soup; }));
      setAdd(true);
      readout(r.text + (r.warnings.length ? '. ' + r.warnings.join('; ') : '') + howTo(r), false);
      return r;
    }).catch(function (err) { setAdd(false); readout('Bar: the solid kernel could not load - ' + (err && err.message ? err.message : err), true); return null; });
  }

  /* ================================================================ the drawing: the plate from the front */

  function draw() {
    var c = $('wb-map'); if (!c) return;
    var g = c.getContext('2d'), P = S.plan, dpr = window.devicePixelRatio || 1, w = c.clientWidth || 264, h = c.clientHeight || 230;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height);
    S.view = null;
    if (!P || !P.ok) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    var p = P.pattern, W = +p.w, Hh = +p.h, pad = 8, k = Math.min((w - 2 * pad) / W, (h - 2 * pad) / Hh);
    var ox = w / 2, oy = h / 2;
    /* the wall view: x as the plate hangs (the pattern's x turned round) */
    var X = function (xw) { return ox + xw * k; }, Y = function (y) { return oy - y * k; };
    g.fillStyle = '#334155'; g.fillRect(X(-W / 2), Y(Hh / 2), W * k, Hh * k);
    g.fillStyle = 'rgba(124, 106, 46, 0.55)'; g.fillRect(X(-P.len / 2), Y(P.y1), P.len * k, P.high * k);
    var sw = +p.slot.w * k, sl = +p.slot.l * k, A = P.sets[0];
    var isTab = function (q) { return A.tabs.indexOf(q) >= 0; };
    p.slots.forEach(function (q) { g.fillStyle = '#0b1220'; g.fillRect(X(-q[0]) - sw / 2, Y(q[1]) - sl / 2, sw, sl); });
    g.lineWidth = 1.25;
    P.cand.forEach(function (q) {
      var x = X(q.wall), y = Y(q.y);
      if (isTab(q)) { g.fillStyle = '#f59e0b'; g.fillRect(x - sw / 2, y - sl / 2, sw, sl); }
      g.strokeStyle = isTab(q) ? '#f59e0b' : '#94a3b8'; g.strokeRect(x - sw / 2 - 2, y - sl / 2 - 2, sw + 4, sl + 4);
    });
    S.view = { X: X, Y: Y, k: k, sw: sw, sl: sl };
    var sz = $('wb-size'); if (sz) sz.textContent = WB().fmt(P.len) + ' × ' + WB().fmt(P.high) + ' × ' + WB().fmt(P.depth) + ' mm · ' + A.tabs.length + ' tab' + (A.tabs.length === 1 ? '' : 's');
  }
  /* a click on a ringed slot: tab on / off */
  function pick(ev) {
    var P = S.plan, V = S.view; if (!P || !P.ok || !V || !S.spec.tab) return;
    var r = ev.currentTarget.getBoundingClientRect(), mx = ev.clientX - r.left, my = ev.clientY - r.top, best = null, bd = 1e9;
    P.cand.forEach(function (q) { var d = Math.hypot(V.X(q.wall) - mx, V.Y(q.y) - my); if (d < bd) { bd = d; best = q; } });
    if (!best || bd > Math.max(10, V.sl)) return;
    toggle(best.wall);
  }
  function toggle(wallX) {
    var P = S.plan; if (!P || !P.ok) return;
    var now = S.spec.tabs ? S.spec.tabs.slice() : P.cand.map(function (q) { return q.wall; });
    var i = now.findIndex(function (k) { return Math.abs(k - wallX) < 0.06; });
    if (i >= 0) now.splice(i, 1); else now.push(WB().key(wallX));
    S.spec.tabs = now;
    changed(false);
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
      var src = source(), r = WB().make(wasm, withStrips(clone(S.spec)), src && src.pattern, hookSpec());
      if (!r.ok) { say('Bar refused - nothing added: ' + r.reason, true); return { ok: false, reason: r.reason }; }
      if (typeof THREE === 'undefined' || typeof addModelFromZUpGeometry !== 'function') { say('Bar needs the viewport', true); return { ok: false, reason: 'no ingest path' }; }
      var editBefore = state.editId, cutBefore = state.cutT, ids = [], names = [], first = -1, onBed = true;
      r.parts.forEach(function (part) {
        var g = new THREE.BufferGeometry(), soup = new Float32Array(part.soup);
        for (var i = 0; i < soup.length; i += 3) soup[i] -= part.shift;
        g.setAttribute('position', new THREE.BufferAttribute(soup, 3));
        var name = nextName(r.parts.length === 2 ? part.label : 'Bar'), id = addModelFromZUpGeometry(name, g, { keepSelection: true, silent: true });
        if (id == null) return;
        var made = state.models.find(function (x) { return x && x.id === id; });
        var want = wantedSpot(made), entry = placeModelMovable(made, want.x, want.z), at = { x: want.x, z: want.z, onBed: true };
        if (entry && typeof nsoFreeSpot === 'function') at = nsoFreeSpot(entry, want);
        if (entry && typeof applyPlacedXZ === 'function') applyPlacedXZ(entry, at.x, at.z);
        var ix = entry ? state.placed.indexOf(entry) : -1;
        if (ix >= 0 && typeof selectPlaced === 'function') selectPlaced(ix);
        if (first < 0) first = ix;
        if (!at.onBed) onBed = false;
        ids.push(id); names.push(name);
      });
      if (!ids.length) { say('Bar refused - the new piece looked empty', true); return { ok: false, reason: 'addModel refused' }; }
      if (typeof pushUndo === 'function') pushUndo({ type: 'addModels', ids: ids, editId: editBefore, cutT: cutBefore });
      if (first >= 0 && typeof selectPlaced === 'function') selectPlaced(first);
      if (typeof renderModelList === 'function') renderModelList();
      if (typeof updateOptimizeButton === 'function') updateOptimizeButton();
      if (typeof updateEditSize === 'function') updateEditSize();
      if (typeof updateAdjustUI === 'function') updateAdjustUI();
      var sp = typeof nsoSpillToPlates === 'function' ? nsoSpillToPlates(ids) : null;
      if (sp && sp.moved) onBed = !sp.stuck;
      say('Dropped ' + names.join(' and ') + ' - ' + r.text + '.' + (sp && sp.moved ? sp.note : (onBed ? '' : ' The plate has no free room left - some sit past the edge (+ plate adds a bed).')), !onBed);
      if (PV()) PV().rest(OWNER);                              // no ghost beside what just landed, until the next click in the card
      return { ok: true, modelIds: ids, names: names, info: r.info };
    }).catch(function (err) { say('Bar: ' + (err && err.message ? err.message : err), true); return { ok: false, reason: String(err) }; });
  }

  function wire() {
    var m = menu();
    if (!m || !WB()) return;
    load();
    NUMS.map(function (f) { return f[0]; }).concat(['chk-wb-tab', 'sel-wb-at', 'sel-wb-make']).forEach(function (id) {
      var el = $(id); if (!el) return;
      var on = function () { readFields(); changed(false); };
      el.addEventListener('input', on); el.addEventListener('change', on);
    });
    $('btn-wb-reset').addEventListener('click', function () { S.spec = WB().merge({}); changed(true); });
    $('btn-wb-all').addEventListener('click', function () { S.spec.tabs = null; changed(true); });
    $('btn-wb-none').addEventListener('click', function () { S.spec.tabs = []; changed(true); });
    $('btn-wb-add').addEventListener('click', function () { add(); });
    var c = $('wb-map');
    if (c) c.addEventListener('click', pick);
    if (c && typeof ResizeObserver === 'function') new ResizeObserver(function () { if (isOpen()) draw(); }).observe(c);
    var onToggle = function () { if (isOpen()) changed(true); else if (PV()) PV().clear(OWNER); };
    for (var d = m; d; d = d.parentElement && d.parentElement.closest('details')) d.addEventListener('toggle', onToggle);
    window.addEventListener('nso-wallmount-plate', function () { if (isOpen()) changed(true); });
    window.addEventListener('nso-piece-preview-wake', function (ev) { if (ev.detail && ev.detail.owner === OWNER && isOpen()) refresh(); });
    window.addEventListener('pointerup', function () { if (!isOpen()) return; setTimeout(function () { if (PV() && PV().state().owner === OWNER) PV().place(); }, 0); });
    syncFields();
    if (isOpen()) onToggle();
  }

  window.nsoWallBar = {
    spec: function () { return clone(S.spec); },
    setSpec: function (sp) { S.spec = WB().merge(Object.assign(clone(S.spec), sp)); changed(true); return clone(S.spec); },
    plan: function () { return S.plan; }, refresh: refresh, add: add, toggle: toggle,
    state: function () {
      var g = PV() ? PV().state() : { owner: null, count: 0 }, mine = g.owner === OWNER;
      return { open: isOpen(), ok: S.ok, ghosts: mine ? g.count : 0, source: S.src ? { name: S.src.name, locked: S.src.locked } : null,
        last: S.last ? { ok: S.last.ok, reason: S.last.reason || null, text: S.last.text || null, info: S.last.info || null, warnings: S.last.warnings || [] } : null };
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
