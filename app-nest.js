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
    var d = { gap: 1.0, edge: 0.5, fill: 'off', effort: 'normal' };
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
    return s;
  }

  function bindCard() {
    var s = load();
    var g = $('opt-gap'), e = $('opt-edge'), f = $('opt-fill'), q = $('opt-effort');
    if (g) g.value = s.gap;
    if (e) e.value = s.edge;
    if (f) f.value = s.fill;
    if (q) q.value = s.effort;
    [g, e, f, q].forEach(function (el) { if (el) el.addEventListener('change', function () { save(settings()); }); });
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
    var btn = $('btn-optimize');
    var s = settings();
    save(s);
    if (typeof closeCutter === 'function') closeCutter(true);
    var plate = getCurrentPlate();

    var isHeld = function (p) { return typeof nsoPosLockedPlaced === 'function' && nsoPosLockedPlaced(p); };
    var snap = nsoWorldSnapshot();
    var changed = false;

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
    if (!items.length) {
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
      pushUndo({ type: 'nestRestore', snap: snap, label: 'Undo: Optimize reverted' });
      state.selectedIndex = -1;
      finishUi();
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
      setStatus(msg, r.unplaced.length > 0);
    }

    // a piece seated off the plate by an earlier run is in play again like any other
    if (changed) finishUi();
    setTimeout(tick, 0);
  };

  /* Undo of an Optimize: the plate exactly as it was (snapshot), copies gone. */
  window.nsoNestUndo = function (entry) {
    nsoWorldRestore(entry.snap);
    setStatus(entry.label || 'Undo: Optimize reverted');
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindCard);
  else bindCard();
})();
