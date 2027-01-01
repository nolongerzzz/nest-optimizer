// ===================== Optimize: the nester on the plate ==========
// The card half of Optimize. nso_nest.js does the nesting (headless); this file reads the
// plate, hands it the pieces' real footprints, and puts the answer back on the plate.
//
// OPTIMIZE (the slab under Export) runs it; the Optimize section of the Plate panel holds
// its settings:
//   Gap     mm between pieces (default 1.0)
//   Edge    mm kept clear of the bed's edge (default 0.5)
//   Fill    Off            - nest the pieces on the plate, add nothing
//           All shapes     - then add copies of every shape on the plate while any fits,
//                            biggest first, so a small one only goes where no big one would
//           Selected shape - then add copies of the selected piece only
//   Effort  how long it keeps trying other starts (Quick / Normal / Thorough)
//   Stack   Off / 2 - 10 / Max - the nested plate again on top of itself, a break-away separator
//           between tiers (nso_stack.js, docs/STACK.md). The copies and separators are pieces of
//           their own (m.nsoStack; a separator is a support piece, m.nsoSupport.stack); the next
//           Optimize takes them off first and builds the stack again.
//
// Every piece may turn to any heading about the vertical (a flat piece prints the same at
// any heading); nothing is tipped. A piece with a position lock stays where it is and the
// rest nest around its real footprint. A piece that is posed (leaned, tipped) is nested as
// it stands. Copies are clones (the Clone button's kind: a model of their own). The whole
// Optimize - moves, turns and copies - is ONE Undo step.
//
// Settings persist per browser (localStorage), and the run never blocks for more than one
// start at a time: the status line counts the starts and the best plate so far.

(function () {
  'use strict';

  var KEY = 'nso.optimize.v1';
  var EFFORT_MS = { quick: 1500, normal: 4000, thorough: 12000 };
  var running = null;

  function $(id) { return document.getElementById(id); }

  function load() {
    var d = { gap: 1.0, edge: 0.5, fill: 'off', effort: 'normal', stack: 'off', zgap: '' };
    try {
      var s = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (s && typeof s === 'object') Object.keys(d).forEach(function (k) { if (s[k] != null) d[k] = s[k]; });
    } catch (e) { /* private window: defaults */ }
    return d;
  }
  function save(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* ignore */ } }

  function settings() {
    var s = load();
    var g = $('opt-gap'), e = $('opt-edge'), f = $('opt-fill'), q = $('opt-effort');
    if (g && isFinite(parseFloat(g.value))) s.gap = Math.max(0, Math.min(20, parseFloat(g.value)));
    if (e && isFinite(parseFloat(e.value))) s.edge = Math.max(0, Math.min(30, parseFloat(e.value)));
    if (f && f.value) s.fill = f.value;
    if (q && q.value) s.effort = q.value;
    if ($('opt-stack') && $('opt-stack').value) s.stack = $('opt-stack').value;
    var z = $('opt-zgap');
    if (z) { var zv = parseFloat(z.value); s.zgap = isFinite(zv) ? Math.max(0.05, Math.min(1, zv)) : ''; z.value = s.zgap; }
    return s;
  }

  function bindCard() {
    var s = load();
    var g = $('opt-gap'), e = $('opt-edge'), f = $('opt-fill'), q = $('opt-effort'), k = $('opt-stack');
    if (k) { k.value = s.stack; if (!k.value) k.value = 'off'; }
    if (g) g.value = s.gap;
    if (e) e.value = s.edge;
    if (f) f.value = s.fill;
    if (q) q.value = s.effort;
    var z = $('opt-zgap');
    if (z) z.value = s.zgap;
    showGap();
    // the card's filament or support settings may change any time: the number shown is read again as the pointer comes to it
    if ($('menu-optimize')) ['pointerenter', 'focusin', 'change'].forEach(function (ev) { $('menu-optimize').addEventListener(ev, showGap); });
    document.addEventListener('change', function () { setTimeout(showGap, 0); });
    setTimeout(showGap, 3000);                       // the Print card has its printer's profile by then
    [g, e, f, q, k, z].forEach(function (el) { if (el) el.addEventListener('change', function () { save(settings()); }); });
  }

  /* A piece's footprint as 2-D triangles (x, z) about its origin (p.x, p.z), as it stands.
     The mesh's matrix is taken relative to its parent - the plate's group - so another bed's
     offset never enters it. */
  function footprintTris(p, world) {
    var mesh = p.mesh, geo = mesh.geometry;
    mesh.updateMatrix();
    var e = mesh.matrix.elements;
    var pos = geo.attributes.position.array, idx = geo.index ? geo.index.array : null;
    var nt = idx ? idx.length / 3 : pos.length / 9;
    var out = new Float32Array(nt * 6);
    var ox = world ? 0 : mesh.position.x, oz = world ? 0 : mesh.position.z;
    for (var t = 0; t < nt; t++) {
      for (var v = 0; v < 3; v++) {
        var i = idx ? idx[t * 3 + v] : t * 3 + v;
        var x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
        out[t * 6 + v * 2] = e[0] * x + e[4] * y + e[8] * z + e[12] - ox;
        out[t * 6 + v * 2 + 1] = e[2] * x + e[6] * y + e[10] * z + e[14] - oz;
      }
    }
    return out;
  }

  /* Only a turn about the vertical: rotY can take more of it. */
  function pureYaw(p) {
    return !(p.tipX || p.tiltX || p.flipX || p.tipZ || p.tiltZ);
  }

  function cloneOf(srcModel, srcPlaced) {
    var baseName = srcModel.name.replace(/-copy\d+$/i, '');
    var copyRe = new RegExp('^' + baseName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '-copy(\\d+)$', 'i');
    var n = 0;
    state.models.forEach(function (m) { var mm = copyRe.exec(m.name || ''); if (mm) n = Math.max(n, Number(mm[1])); });
    var geo = srcPlaced.mesh.geometry.clone();
    geo.computeBoundingBox();
    var same = srcPlaced.mesh.geometry === srcModel.geometry;
    // the same three raw fields Clone hands on (see cloneSelectedModel): a clone of a raw piece is raw
    var id = addModel(baseName + '-copy' + (n + 1), geo, {
      keepSelection: true, silent: true,
      rawTris: same && srcModel.rawTris && srcModel.rawTris.length ? new Float32Array(srcModel.rawTris) : null,
      srcVertexIds: same && srcModel.srcVertexIds ? new Int32Array(srcModel.srcVertexIds) : null,
      paint: same && srcModel.paint && window.NSO_Paint ? window.NSO_Paint.clone(srcModel.paint) : null,
      rawAxis: same ? (srcModel.rawAxis || null) : null,
      centerOffset: same && srcModel.centerOffset
        ? { x: srcModel.centerOffset.x, y: srcModel.centerOffset.y, z: srcModel.centerOffset.z } : null
    });
    if (id == null) return null;
    var model = state.models.find(function (x) { return x.id === id; });
    return model ? placeModelMovable(model, 0, 0) : null;
  }

  function seat(p, x, z, rotY) {
    p.rotY = rotY;
    p.rotated = Math.abs(Math.sin(rotY)) > 0.5;
    p.x = x; p.z = z;
    p.overflow = false; p.meshOffsetY = 0;
    if (typeof nsoInvalidatePlacedBounds === 'function') nsoInvalidatePlacedBounds(p);
    applyMeshRotation(p);
    if (typeof refreshOutline === 'function') refreshOutline(p);
  }

  // ------------------------------------------------------------------ the stack
  /* What one plate may grow to: every copy is a real piece (mesh, raw triangles, a row in Pieces). */
  var STACK_MAX_PIECES = 600, STACK_MAX_TRIS = 3e6;

  function modelOf(p) { return p && state.models.find(function (m) { return m.id === p.sourceId; }); }

  /* The copies and separators of an earlier stack, off the plate: the plate is one high again. */
  function unstack() {
    var ids = new Set(state.models.filter(function (m) { return m.nsoStack; }).map(function (m) { return m.id; }));
    if (!ids.size) return 0;
    state.placed.forEach(function (p) { if (p && ids.has(p.sourceId) && p.mesh && p.mesh.parent) p.mesh.parent.remove(p.mesh); });
    state.placed = state.placed.filter(function (p) { return !(p && ids.has(p.sourceId)); });
    state.models = state.models.filter(function (m) { return !ids.has(m.id); });
    state.selectedIndex = -1;
    if (typeof reindexPlacedMeshes === 'function') reindexPlacedMeshes();
    return ids.size;
  }

  /* The layers the plate will be sliced in, off the Print card: the gaps are whole layers of these. */
  function layerSettings(zgap) {
    var st = null;
    try { st = window.NSO_Print && NSO_Print.card && NSO_Print.card.settings(); } catch (e) { /* the card's defaults below */ }
    st = st || {};
    return { layerMm: st.layer > 0 ? st.layer : 0.2, firstLayerMm: 0.2,
             topGapMm: zgap > 0 ? zgap : st.supTopZ > 0 ? st.supTopZ : 0.2, bottomGapMm: zgap > 0 ? zgap : st.supBottomZ > 0 ? st.supBottomZ : 0.2,
             fromCard: !(zgap > 0), cardTop: st.supTopZ, cardBottom: st.supBottomZ };
  }
  /* The Z gap row: empty, it shows (greyed) the distance it follows, so what will print is always on the card. */
  function showGap() {
    var z = $('opt-zgap'), row = $('opt-zgap-row'), k = $('opt-stack');
    if (!z) return;
    if (row && k) row.hidden = k.value === 'off';
    var L = layerSettings(0), two = Math.abs(L.topGapMm - L.bottomGapMm) > 1e-6;
    z.placeholder = L.topGapMm.toFixed(2);
    z.title = 'Air between each separator and the pieces over and under it, mm: where the tiers break apart. Bigger breaks easier and leaves a rougher underside; smaller grips more. ' +
      'Empty follows the support Z distance on the Print card (now ' + (two ? L.topGapMm.toFixed(2) + ' over, ' + L.bottomGapMm.toFixed(2) + ' under' : L.topGapMm.toFixed(2)) + '). Press Optimize to build the stack with it.';
  }

  /* A piece's triangles where it stands, Z up, its underside on 0. */
  function soupOf(p) {
    var geo = p.mesh.geometry, pos = geo.attributes.position.array, idx = geo.index ? geo.index.array : null;
    p.mesh.updateMatrix();
    var e = p.mesh.matrix.elements, n = idx ? idx.length : pos.length / 3, out = new Float32Array(n * 3), lo = Infinity, i;
    for (i = 0; i < n; i++) {
      var k = (idx ? idx[i] : i) * 3, x = pos[k], y = pos[k + 1], z = pos[k + 2];
      out[i * 3] = e[0] * x + e[4] * y + e[8] * z + e[12];
      out[i * 3 + 1] = -(e[2] * x + e[6] * y + e[10] * z + e[14]);
      var up = e[1] * x + e[5] * y + e[9] * z + e[13];
      out[i * 3 + 2] = up;
      if (up < lo) lo = up;
    }
    for (i = 2; i < out.length; i += 3) out[i] -= lo;
    return out;
  }

  /* Build the stack on the pieces `base` (on the bed, nested). Returns the words for the status line. */
  function buildStack(wasm, base, want, plate, zgap) {
    var L = layerSettings(zgap), rec = NSO_Stack.recipe(L), prof = window.NSO_Printer ? NSO_Printer.resolve(state.plate, plate) : null;
    var maxZ = (prof && prof.buildZ) || plate.h || 180;
    var tris = 0, pieces = base.map(function (p, i) {
      var soup = soupOf(p);
      tris += soup.length / 9;
      return { key: i, name: p.name, soup: soup };
    });
    // as many tiers as the page can carry: whole tiers, never a part of one
    var cap = Math.max(1, Math.floor(Math.min(STACK_MAX_PIECES / base.length, STACK_MAX_TRIS / Math.max(1, tris))));
    var asked = want === 'max' ? 0 : Number(want), held = false;
    if (!asked || asked > cap) {
      held = pieces.some(function (q) {
        var b = NSO_Stack.bounds(q.soup);
        return NSO_Stack.levels(b.z1 - b.z0, asked, maxZ, L).count > cap;
      });
      if (held) asked = cap;
    }
    if (cap < 2) return { copies: 0, words: 'Stack: this plate is too detailed to copy (' + Math.round(tris / 1000) + 'k triangles a tier)', bad: true };
    var opts = Object.assign({ tiers: asked, maxZ: maxZ }, L);
    var pl = NSO_Stack.plan(wasm, pieces, opts);
    var at = {};                                       // 'key|z' -> the copy standing there
    pl.tiers.forEach(function (t) {
      var src = base[t.key], e = cloneOf(modelOf(src), src);
      if (!e) return;
      modelOf(e).nsoStack = { z: t.z };
      e.liftY = t.z;
      seat(e, src.x, src.z, src.rotY || 0);
      if (!(t.key in at)) at[t.key] = e.sourceId;
    });
    pl.separators.forEach(function (sp, i) {
      var b = NSO_Stack.bounds(sp.soup), geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(sp.soup), 3));
      var id = addModelFromZUpGeometry('separator ' + (i + 1), geo, { keepSelection: true, silent: true });
      var m = id && state.models.find(function (x) { return x.id === id; });
      if (!m) return;
      var host = at[sp.keys[0]], hm = state.models.find(function (x) { return x.id === host; });
      m.nsoStack = { z: sp.z0, separator: true };
      // a support piece: the slicer lays it as support + interface, no export takes it for a part
      m.nsoSupport = { stack: true, hostSourceId: host, hostName: hm ? hm.name : '', regionId: -1, interfaceLayers: NSO_Stack.INTERFACE,
                       layerMm: L.layerMm, topGapMm: rec.top, bottomGapMm: rec.bottom, slabLayers: NSO_Stack.LAYERS,
                       gapFromCard: L.fromCard, cardTop: L.cardTop, cardBottom: L.cardBottom };
      // Bambu Studio's own slice of the 3MF: a solid sheet
      m.slicerSettings = { wall_loops: '1', top_shell_layers: '0', bottom_shell_layers: String(NSO_Stack.LAYERS), sparse_infill_density: '100%' };
      var e = placeModelMovable(m, 0, 0);
      e.liftY = sp.z0;
      seat(e, (b.x0 + b.x1) / 2, -(b.y0 + b.y1) / 2, 0);
    });
    var hs = Object.keys(pl.counts).map(function (k) { return pl.counts[k]; }), hi = Math.max.apply(null, hs), lo = Math.min.apply(null, hs);
    var words = pl.tiers.length
      ? 'Stacked ' + (lo === hi ? hi : lo + ' to ' + hi) + ' high: ' + (base.length + pl.tiers.length) + ' pieces, ' + pl.topZ.toFixed(1) + ' of ' + maxZ +
        ' mm tall, ' + pl.separators.length + ' break-away separator' + (pl.separators.length === 1 ? '' : 's') + ' with a ' + (Math.abs(rec.top - rec.bottom) < 1e-6 ? rec.top.toFixed(2) + ' mm Z gap' : rec.top.toFixed(2) + ' / ' + rec.bottom.toFixed(2) + ' mm Z gap over / under') +
        (L.fromCard ? ' (from the Print card)' : '') + ', for ' + L.layerMm.toFixed(2) + ' mm layers'
      : 'Not stacked';
    if (held) words += '. Held to ' + cap + ' high: more copies than that would bog the page down';
    else if (Number(want) > hi && pl.tiers.length) words += '. ' + want + ' high is over the ' + maxZ + ' mm build';
    if (pl.refused.length) {
      var byWhy = {};
      pl.refused.forEach(function (q) { var k = String(q.name).replace(/-copy\d+$/i, '') + ': ' + q.why; byWhy[k] = (byWhy[k] || 0) + 1; });
      var whys = Object.keys(byWhy);
      words += '. ' + pl.refused.length + ' piece' + (pl.refused.length === 1 ? ' stays' : 's stay') + ' one high - ' + whys.slice(0, 2).join('; ') +
        (whys.length > 2 ? ' (and ' + (whys.length - 2) + ' more)' : '');
    }
    return { copies: pl.tiers.length, words: words, bad: !!pl.refused.length };
  }

  function finishUi() {
    if (typeof reindexPlacedMeshes === 'function') reindexPlacedMeshes();
    renderModelList();
    updateOptimizeButton();
    if (typeof updateAdjustUI === 'function') updateAdjustUI();
    if (typeof updateExportButton === 'function') updateExportButton();
    if (typeof updateUndoBtn === 'function') updateUndoBtn();
    if (typeof nsoPosLockRefresh === 'function') nsoPosLockRefresh();
  }

  function fmt(n) { return (Math.round(n * 10) / 10).toFixed(1); }

  /* opts.sync: run every start now and return with the plate done (a call from code - the
     checks, another tool). The button runs it a start at a time, so the page stays live and
     a second press stops it. */
  window.nsoNestOptimize = function (opts) {
    opts = opts || {};
    if (running) { running.cancel = true; return; }
    if (!window.NSO_Nest) { setStatus('Optimize: nso_nest.js failed to load', true); return; }
    var s = settings();
    save(s);
    if (s.stack === 'off') return optimize(opts, s, null);
    if (!window.NSO_Stack || !window.NSO_CSG) { setStatus('Stack: nso_stack.js or the boolean kernel failed to load', true); return; }
    // the kernel first: the nest and the stack then land in one go, one Undo
    running = { cancel: false };
    return NSO_CSG.load().then(function (w) { running = null; return optimize(opts, s, w); }, function (err) {
      running = null;
      console.error(err);
      setStatus('Stack: the geometry kernel did not load - nothing changed', true);
    });
  };

  function optimize(opts, s, wasm) {
    var btn = $('btn-optimize');
    if (state.models.some(function (m) { return m.nsoSupport && !m.nsoStack && state.placed.some(function (p) { return p && p.sourceId === m.id; }); })) {
      setStatus('Optimize: this plate has supports, built for where the pieces stand now. Remove the supports, Optimize, then build them again', true);
      return;
    }
    if (typeof closeCutter === 'function') closeCutter(true);
    var plate = getCurrentPlate();

    var isHeld = function (p) { return typeof nsoPosLockedPlaced === 'function' && nsoPosLockedPlaced(p); };
    var snap = nsoWorldSnapshot();
    var changed = unstack() > 0;

    // a model asking for more copies than it has on the plate gets them (Quantity)
    modelsOnPlate().forEach(function (m) {
      var have = state.placed.filter(function (p) { return p && p.sourceId === m.id; }).length;
      for (var k = have; k < (m.quantity || 1); k++) { placeModelMovable(m, 0, 0); changed = true; }
    });
    // a leaned or tipped piece: its pose baked first, so a turn about the vertical is rotY alone
    state.placed.forEach(function (p) {
      if (p && p.mesh && !isHeld(p) && !pureYaw(p) && typeof nsoBakePlacedPose === 'function') {
        nsoBakePlacedPose(p, { undo: false });
        changed = true;
      }
    });

    var shapes = [], items = [], blockers = [], fill = [];
    state.placed.forEach(function (p, i) {
      if (!p || !p.mesh) return;
      if (isHeld(p)) { blockers.push(footprintTris(p, true)); return; }
      var key = 'p' + i;
      shapes.push({ key: key, tris: footprintTris(p, false) });
      items.push({ id: i, shape: key });
    });
    if (!items.length && wasm && state.placed.length) {       // every piece locked: the arrangement is the user's, stack it as it is
      var only = stackNow([]);
      pushUndo({ type: 'nestRestore', snap: snap, label: 'Undo: Optimize reverted' });
      state.selectedIndex = -1;
      finishUi();
      if (typeof paintJoinHighlights === 'function') paintJoinHighlights();
      setStatus(only.words, only.bad);
      return;
    }
    if (!items.length) {
      if (changed) { pushUndo({ type: 'nestRestore', snap: snap, label: 'Undo: Optimize reverted' }); finishUi(); }
      setStatus('Optimize: every piece on the plate is locked - nothing to nest', true);
      return;
    }
    if (s.fill === 'all') fill = shapes.map(function (sh) { return sh.key; });
    else if (s.fill === 'selected') {
      var sel = state.selectedIndex;
      if (sel >= 0 && shapes.some(function (sh) { return sh.key === 'p' + sel; })) fill = ['p' + sel];
      else fill = shapes.length ? [shapes[0].key] : [];
    }

    /* THE PRINTER'S NO-PRINT AREA (the owner, 2026-12-11: "have optimize avoid the zone"): the plate's `exclude` corner (app-core.js
       PLATES, the P1S's 18 x 28) taken out of the free space as a locked piece's footprint is - the pieces keep the gap from it too */
    var zone = [], ex = plate.exclude;
    if (ex && ex[2] > ex[0] && ex[3] > ex[1]) {
      var zx0 = ex[0] - plate.w / 2, zx1 = ex[2] - plate.w / 2, zz0 = plate.d / 2 - ex[3], zz1 = plate.d / 2 - ex[1];
      zone.push(new Float32Array([zx0, zz0, zx1, zz0, zx1, zz1, zx0, zz0, zx1, zz1, zx0, zz1]));
    }

    var res = Math.max(0.1, Math.max(plate.w, plate.d) / 1800);
    var job = NSO_Nest.create({
      plate: { w: plate.w, d: plate.d }, margin: s.edge, gap: s.gap, res: res,
      shapes: shapes, items: items, fill: fill, blockers: blockers.concat(zone),
      budgetMs: EFFORT_MS[s.effort] || EFFORT_MS.normal
    });
    if (opts.sync) {
      while (!job.done) job.step();
      apply(job.result());
      return;
    }
    running = { job: job, cancel: false };
    if (btn) { btn.textContent = 'Stop'; btn.title = 'Stop trying and keep the best plate found so far'; }
    setStatus('Optimizing...');

    /* Every piece standing on the bed is a tier's first; `lost` (no room, beside the plate) and a piece held in the air are not. */
    function stackNow(lost) {
      var base = state.placed.filter(function (p) { return p && p.mesh && lost.indexOf(p) < 0 && !(p.liftY > 0); });
      // all on one floor (an import rests 0.1 mm higher than a posed piece): a separator is one sheet over many
      base.forEach(function (p) { seat(p, p.x, p.z, p.rotY || 0); });
      try { return buildStack(wasm, base, s.stack, plate, s.zgap); } catch (err) {
        console.error(err);
        return { copies: 0, words: 'Stack failed - check the console; Undo puts the plate back', bad: true };
      }
    }

    function tick() {
      if (!running) return;
      if (!running.cancel && !job.done) {
        try { job.step(); } catch (err) { console.error(err); job.done = true; }
        var pg = job.progress();
        setStatus('Optimizing... ' + pg.starts + ' tries, best so far ' + pg.best + ' piece' + (pg.best === 1 ? '' : 's') +
          ' (' + Math.max(0, Math.ceil((pg.budget - pg.spent) / 1000)) + ' s)');
        setTimeout(tick, 0);
        return;
      }
      if (wasm && !running.stacking) {          // a tall stack takes seconds to copy: say so, and let the line paint
        running.stacking = true;
        setStatus('Stacking...');
        setTimeout(tick, 30);
        return;
      }
      running = null;
      if (btn) { btn.textContent = 'Optimize'; btn.title = 'Optimize plate: nest the pieces on the plate'; }
      try { apply(job.result()); } catch (err) {
        console.error(err);
        setStatus('Optimize failed - check the console. Undo puts the plate back.', true);
      }
    }

    function apply(r) {
      var placedById = {};
      r.placements.forEach(function (q) { if (q.id != null) placedById[q.id] = q; });
      var before = state.placed.slice();
      // the headings the footprints were read at: a copy's turn is added to its source's as it WAS
      var rot0 = before.map(function (p) { return p ? (p.rotY || 0) : 0; });
      // the pieces asked for
      items.forEach(function (it) {
        var p = before[it.id], q = placedById[it.id];
        if (!p || !q) return;
        seat(p, q.x, q.z, rot0[it.id] + q.rotY);
      });
      // the ones with no room: a row beside the plate, where they are plainly not on it
      var lostZ = -plate.d / 2;
      r.unplaced.forEach(function (id) {
        var p = before[id];
        if (!p) return;
        var w = p.width || 20, d = p.depth || 20;
        seat(p, plate.w / 2 + 10 + w / 2, lostZ + d / 2, p.rotY || 0);
        lostZ += d + 4;
      });
      // the copies
      var added = 0;
      r.placements.forEach(function (q) {
        if (q.id != null) return;
        var src = before[Number(q.shape.slice(1))];
        var m = src && state.models.find(function (x) { return x.id === src.sourceId; });
        if (!src || !m) return;
        var e = cloneOf(m, src);
        if (!e) return;
        seat(e, q.x, q.z, rot0[Number(q.shape.slice(1))] + q.rotY);
        added++;
      });
      var tower = wasm ? stackNow(r.unplaced.map(function (id) { return before[id]; })) : null;
      pushUndo({ type: 'nestRestore', snap: snap, label: 'Undo: Optimize reverted' });
      state.selectedIndex = -1;
      finishUi();
      if (tower && typeof paintJoinHighlights === 'function') paintJoinHighlights();
      var onPlate = r.placements.length + blockers.length;
      var counts = Object.keys(r.counts).length > 1 ? ' (' + Object.keys(r.counts).map(function (k) {
        var p = before[Number(k.slice(1))];
        return r.counts[k] + ' x ' + (p ? String(p.name || '').replace(/-copy\d+$/i, '') : k);
      }).join(', ') + ')' : '';
      var msg = 'Optimized: ' + onPlate + ' piece' + (onPlate === 1 ? '' : 's') + ' on the plate' + counts +
        (added ? ', ' + added + ' added' : '') +
        ' - ' + fmt(r.fill * 100) + '% of the bed covered, gap ' + fmt(s.gap) + ' mm, edge ' + fmt(s.edge) + ' mm, ' +
        r.starts + ' tries';
      if (blockers.length) msg += ', around ' + blockers.length + ' locked piece' + (blockers.length === 1 ? '' : 's') + ', which did not move';
      if (zone.length) msg += ', clear of the printer\'s no-print corner';
      if (r.unplaced.length) msg += '. ' + r.unplaced.length + ' did not fit - beside the plate on the right';
      if (tower) msg = tower.words + '. ' + msg.replace(/^Optimized: /, 'Each tier: ');
      setStatus(msg, r.unplaced.length > 0 || !!(tower && tower.bad));
    }

    // a piece seated off the plate by an earlier run is in play again like any other
    if (changed) finishUi();
    setTimeout(tick, 0);
  }

  /* Undo of an Optimize: the plate exactly as it was (snapshot), copies gone. */
  window.nsoNestUndo = function (entry) {
    nsoWorldRestore(entry.snap);
    setStatus(entry.label || 'Undo: Optimize reverted');
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindCard);
  else bindCard();
})();
