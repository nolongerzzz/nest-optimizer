/* ============================================================
   Lathe - the card. (The geometry is nso_lathe.js, on the Pottery Wheel's profile engine.)

   A tool of its own on the bar: open it with a round piece selected and the piece is on the
   Lathe - read from its mesh (or, if the Lathe turned it before, with every pull it had). The
   piece on the plate does not change until something on the card moves.

     Pulls         as many as you like. + Add pull puts one in the middle (or double-click the
                   piece: a pull at that height). Click a pull in the list to edit it; its own
                   buttons duplicate it, move it up or down the order, park it, or remove it.
     the pull      At / Amount / Reach / Flat / Lean, a Shape (Smooth, Round, Bell, Bead, V) and,
                   on an open piece, what the Wall does (Follow, Outside only, Rebuild inside)
     Keep          Height (a lathe: the clay comes and goes) or Clay (the wheel's rule: the clay
                   is conserved and the height gives)
     Trim, Rim +   a flat foot, and height added at the rim
     Facets        how many flats round the piece

   drag a slider   the piece changes live, as a PREVIEW: nothing is set, no Undo step
   let go          that is Set: one Undo step. The recipe stays editable - pulls are never baked
   a ball          every pull that cuts wears a yellow ball on the piece (the one being edited is
                   bigger, and its reach is drawn in rings): drag it out or in for the Amount, up
                   or down for At
   Escape          puts a preview away

   Like the wheel's preview, a preview never touches the piece: the placed mesh wears a
   throwaway geometry and the original goes back when the preview ends.
   ============================================================ */
(function () {
  'use strict';
  if (typeof document === 'undefined' || typeof NSO_latheBuild !== 'function') return;

  function $(id) { return document.getElementById(id); }
  function say(msg, bad) { if (typeof setStatus === 'function') setStatus(msg, !!bad); }

  /* ------------------------------------------------------------ the session
     S = { modelId, name, base, recipe, frame, h, soup, how }
     The Lathe's step lives in the piece's one history (nso_history.js, app-history.js), with the Router's
     cuts after it: base is the profile it read, frame where the turned piece sits in the raw frame, h the
     history, soup the mesh it last saw. Undo puts the history back with the mesh; anything that changes the
     mesh puts the piece on the Lathe again, from its history. */
  var S = null;
  var draft = null;          // the recipe being edited between a drag and its release
  var sel = 0;               // the pull the editor shows
  var last = null;           // the last build (for ranges, the per-pull states, the handles)
  var LIVE = null;           // the preview: { mesh, entry, origGeo, geo, origH, piece }
  var tried = { id: null, raw: null };   // the last piece the card tried to read, so a refusal is not retried every tick

  function model() {
    if (!S || typeof state === 'undefined' || !state.models) return null;
    return state.models.find(function (x) { return x && x.id === S.modelId; }) || null;
  }
  function entryOf(m) {
    if (!m || typeof state === 'undefined' || !state.placed) return null;
    for (var i = 0; i < state.placed.length; i++) if (state.placed[i] && state.placed[i].sourceId === m.id) return state.placed[i];
    return null;
  }
  function active() { return typeof getActiveModel === 'function' ? getActiveModel() : null; }
  function recipeNow() { return draft || (S ? S.recipe : NSO_latheNewRecipe()); }
  function edit() { if (!draft) draft = NSO_latheCloneRecipe(S.recipe); return draft; }

  function readout(text, bad) {
    var el = $('lathe-readout');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('carve-bad', !!bad);
  }

  function painted(m) { return (typeof nsoMaskCount === 'function') ? nsoMaskCount(m) : 0; }

  function cuts() { return S && S.h ? NSO_historyRouterOps(S.h).length : 0; }

  /* PUT A PIECE ON THE LATHE. Its Lathe step if its history has one (every pull it had), else read from the
     mesh its history starts from - before any Router cut, which stays after the Lathe's step. Nothing on the
     plate changes. */
  function putOn(m, quiet) {
    endPreview();
    if (!m) { S = null; return { ok: false, reason: 'nothing selected' }; }
    tried = { id: m.id, raw: m.rawTris };
    if (!m.rawTris || !m.rawTris.length) return refuse(m, 'it has no triangle data to read', quiet);
    var h = nsoHistoryOf(m), ls = NSO_historyLathe(h), base, recipe, frame, how;
    if (ls) {
      base = ls.piece; recipe = NSO_latheCloneRecipe(ls.recipe); frame = ls.frame; how = 'every pull it had';
    } else {
      var rl;
      try { rl = NSO_wheelRelathe(h.base); } catch (err) { rl = { ok: false, reason: (err && err.message) || String(err) }; }
      if (!rl.ok) return refuse(m, rl.reason, quiet);
      base = rl.piece; recipe = NSO_latheNewRecipe();
      frame = { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [rl.report.axis.x, rl.report.axis.y, 0] };
      how = 'read from its mesh, round to ' + rl.report.deviation.toFixed(2) + ' mm' + (rl.notes.length ? ' - ' + rl.notes.join('; ') : '');
    }
    var nc = NSO_historyRouterOps(h).length;
    if (nc) how += ' - its ' + nc + ' Router cut' + (nc === 1 ? ' is' : 's are') + ' kept, and cut again after the turning';
    if (h.baked) how += ' (' + h.baked.by + ' baked in its earlier steps)';
    S = { modelId: m.id, name: m.name, base: base, recipe: recipe, frame: frame, h: h, soup: m.rawTris, how: how };
    var b0 = build(recipe);
    S.piece = b0.ok ? b0.piece : base;
    draft = null;
    sel = Math.min(sel, Math.max(0, recipe.pulls.length - 1));
    if (!quiet) say('On the Lathe: ' + (m.name || 'the piece') + ' - ' + how, false);
    refresh();
    return { ok: true, how: how };
  }

  function refuse(m, why, quiet) {
    S = null; last = null; draft = null;
    var line = (m.name || 'That piece') + ' cannot go on the Lathe - ' + why;
    if (!quiet) say(line, true);
    readout(line, true);
    paint();
    return { ok: false, reason: why };
  }

  /* Is the piece still what the Lathe last saw? If anything changed it (an Undo, a Router cut, another tool) the
     session ends and the card puts the piece on the Lathe again, from its history. */
  function sync() {
    if (!S) return { ok: false, reason: 'Nothing on the Lathe - select a round piece' };
    var m = model();
    if (!m) { S = null; return { ok: false, reason: 'The piece on the Lathe is gone' }; }
    if (S.soup !== m.rawTris || m.history !== S.h) {
      S = null; draft = null;
      return { ok: false, changed: true, reason: (m.name || 'The piece') + ' changed - putting it on the Lathe again' };
    }
    return { ok: true, model: m };
  }

  /* ------------------------------------------------------------ preview */
  function endPreview() {
    var L = LIVE;
    LIVE = null;
    if (!L) return;
    if (L.mesh && L.geo && L.mesh.geometry === L.geo && L.origGeo) {
      L.mesh.geometry = L.origGeo;
      if (L.entry && typeof refreshOutline === 'function') refreshOutline(L.entry);
    }
    if (L.geo) L.geo.dispose();
  }

  function draw(piece, m) {
    var e = entryOf(m);
    if (!e || !e.mesh || typeof rawResultToDisplayGeometry !== 'function') return;
    if (LIVE && LIVE.mesh !== e.mesh) endPreview();
    if (!LIVE) LIVE = { mesh: e.mesh, entry: e, origGeo: e.mesh.geometry, geo: null, origH: m.size.y };
    /* the turned piece where its history puts it (the Lathe step's frame), in the placed mesh's own frame. A preview
       is the turning alone: the Router's cuts are cut again when it is set. */
    var off = nsoRawOffsetOf(m, LIVE.origGeo);
    var geo = rawResultToDisplayGeometry(NSO_frameSoup(S.frame, NSO_wheelRevolve(piece)), { x: off[0], y: off[1], z: off[2] });
    geo.computeBoundingBox(); geo.computeBoundingSphere();
    if (typeof NSO_wheelWear === 'function') NSO_wheelWear(geo, piece);
    var old = LIVE.geo;
    LIVE.mesh.geometry = geo; LIVE.geo = geo; LIVE.piece = piece;
    if (old) old.dispose();
    if (typeof refreshOutline === 'function') refreshOutline(e);
  }

  function build(r) {
    try { return NSO_latheBuild(S.base, r); } catch (err) { return { ok: false, reason: (err && err.message) || String(err) }; }
  }

  var queued = false;
  function preview() {
    if (queued) return;
    queued = true;
    var go = function () {
      queued = false;
      if (!S || !draft) return;
      var sy = sync();
      if (!sy.ok) { endPreview(); readout(sy.reason, true); return; }
      var n = painted(sy.model);
      if (n > 0) { readout('Lathe stood down - ' + n + ' painted face(s); it turns a new surface and keeps none of them. Clear paint first.', true); return; }
      var b = build(draft);
      if (!b.ok) { readout(b.reason, true); return; }
      last = b;
      draw(b.piece, sy.model);
      readout('Preview - ' + NSO_latheDescribe(b) + (b.notes.length ? ' - ' + b.notes.join('; ') : '') + '. Let go to set it.', b.notes.length > 0);
      paintList(); paintRanges(); placeHandles();
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(go); else setTimeout(go, 0);
  }

  /* SET: build the draft, put it on the piece as one Undo step, keep the recipe. */
  var setAgain = false;
  function set() {
    if (!S) return;
    if (busy) { setAgain = true; return { ok: false, reason: 'busy' }; }      // set again when the cuts are in
    var r = draft ? NSO_latheCloneRecipe(draft) : NSO_latheCloneRecipe(S.recipe);
    draft = null;
    endPreview();
    var sy = sync();
    if (!sy.ok) { readout(sy.reason, true); refresh(); return { ok: false, reason: sy.reason }; }
    var m = sy.model;
    if (NSO_latheSameRecipe(r, S.recipe)) { refresh(); return { ok: true, unchanged: true }; }
    var n = painted(m);
    if (n > 0) {
      say('Lathe stood down - ' + n + ' painted face(s); it turns a new surface and keeps none of them. Clear paint first.', true);
      refresh();
      return { ok: false, reason: 'painted' };
    }
    var b = build(r);
    if (!b.ok) { say(b.reason, true); refresh(); return b; }
    /* A change that leaves the shape as it was (a pull added at 0 mm, one moved while it cuts nothing, a name) is not an
       edit of the piece: the recipe is kept, and the piece and its Undo history are left alone. */
    var ops = NSO_historyRouterOps(S.h);
    var step = NSO_latheIsEmpty(r) ? null : { kind: 'lathe', piece: S.base, recipe: NSO_latheCloneRecipe(r), frame: S.frame };
    var nh = NSO_historyWith(S.h, step, ops);
    if (typeof NSO_wheelSameProfile === 'function' && NSO_wheelSameProfile(S.piece, b.piece) && (S.piece.segments || 96) === (b.piece.segments || 96)) {
      nsoHistoryKeep(m, nh);
      S.recipe = r; S.h = m.history;
      refresh();
      return { ok: true, unchanged: true };
    }
    var line = 'Lathe - ' + NSO_latheDescribe(b) + (b.notes.length ? ' - ' + b.notes.join('; ') : '');
    var finish = function (soup, hist, extra) {
      var done = nsoHistoryCommit(m, soup, hist, 'latheReplace', line + (extra || ''));
      if (done === false) { say('The Lathe could not update the piece - unchanged', true); refresh(); return { ok: false, reason: 'commit failed' }; }
      S.recipe = r; S.piece = b.piece; S.h = m.history; S.soup = m.rawTris;
      if (typeof NSO_wheelOutline === 'function' && !ops.length && NSO_frameIsIdentity2(S.frame)) NSO_wheelOutline(m, b.piece);
      refresh();
      return { ok: true, piece: b.piece, notes: b.notes };
    };
    /* no Router cuts: the turning alone, at once. A recipe back to nothing puts the very mesh the Lathe read back */
    if (!ops.length) return finish(NSO_historyStartSoup(nh), nh);
    /* Router cuts after it: they are cut again on the new turning (the kernel - async) */
    busy = true;
    readout('Cutting the Router\'s ' + ops.length + ' cut' + (ops.length === 1 ? '' : 's') + ' again on the new turning…', false);
    var h0 = S.h;
    return NSO_historyReplay(nh).then(function (rb) {
      busy = false;
      if (!S || model() !== m || S.h !== h0) return { ok: false, reason: 'the piece changed' };
      var moved = rb.per.filter(function (p) { return p.drift; }).length;
      if (setAgain) { setAgain = false; setTimeout(set, 0); }
      return finish(rb.soup, rb.history, ' - ' + ops.length + ' Router cut' + (ops.length === 1 ? '' : 's') + ' cut again' +
        (moved ? ' (' + moved + ' now remove' + (moved === 1 ? 's' : '') + ' a different amount: see the Router)' : ''));
    }, function (err) { busy = false; say('Lathe: ' + ((err && err.message) || err), true); refresh(); return { ok: false }; });
  }
  var busy = false;
  function NSO_frameIsIdentity2(F) {
    return !F || (F.R[0][0] === 1 && F.R[1][1] === 1 && F.R[2][2] === 1 && F.R[0][1] === 0 && F.R[0][2] === 0 && F.R[1][0] === 0 && F.R[1][2] === 0 && F.R[2][0] === 0 && F.R[2][1] === 0);
  }

  /* ------------------------------------------------------------ the card */
  var SLIDERS = {
    z:    { id: 'rng-lathe-z',    out: 'out-lathe-z',    get: function (p) { return Math.round(p.z * 1000) / 10; }, put: function (p, v) { p.z = v / 100; },
            fmt: function (v) { return v.toFixed(0) + ' %'; } },
    dr:   { id: 'rng-lathe-dr',   out: 'out-lathe-dr',   get: function (p) { return p.dr; }, put: function (p, v) { p.dr = Math.abs(v) < 0.05 ? 0 : v; },
            fmt: function (v) { return (v > 0 ? '+' : '') + v.toFixed(1) + ' mm'; } },
    wide: { id: 'rng-lathe-wide', out: 'out-lathe-wide', get: function (p) { return Math.round(p.wide * 1000) / 10; }, put: function (p, v) { p.wide = v / 100; },
            fmt: function (v) { return v.toFixed(0) + ' %'; } },
    flat: { id: 'rng-lathe-flat', out: 'out-lathe-flat', get: function (p) { return Math.round((p.flat || 0) * 1000) / 10; }, put: function (p, v) { p.flat = v / 100; },
            fmt: function (v) { return v < 0.05 ? 'none' : v.toFixed(0) + ' %'; } },
    lean: { id: 'rng-lathe-lean', out: 'out-lathe-lean', get: function (p) { return Math.round((p.lean || 0) * 100); }, put: function (p, v) { p.lean = Math.abs(v) < 2 ? 0 : v / 100; },
            fmt: function (v) { return Math.abs(v) < 2 ? 'even' : (v > 0 ? 'up ' : 'down ') + Math.abs(v).toFixed(0) + ' %'; } }
  };
  var FINISH = {
    trim: { id: 'rng-lathe-trim', out: 'out-lathe-trim', get: function (r) { return r.trim || 0; }, put: function (r, v) { r.trim = v < 0.05 ? 0 : v; },
            fmt: function (v) { return v < 0.05 ? 'none' : v.toFixed(1) + ' mm'; } },
    rim:  { id: 'rng-lathe-rim',  out: 'out-lathe-rim',  get: function (r) { return r.rim || 0; }, put: function (r, v) { r.rim = v < 0.05 ? 0 : v; },
            fmt: function (v) { return v < 0.05 ? 'none' : '+' + v.toFixed(1) + ' mm'; } },
    seg:  { id: 'rng-lathe-seg',  out: 'out-lathe-seg',  get: function (r) { return r.segments || 96; }, put: function (r, v) { r.segments = Math.round(v) === 96 ? null : Math.round(v); },
            fmt: function (v) { return Math.round(v) + ''; } }
  };

  function curPull(r) { r = r || recipeNow(); return r.pulls[sel] || null; }

  function setRead(d, v) { var o = $(d.out); if (o) o.textContent = d.fmt(v); }

  function paintRanges() {
    var R = last && last.ranges;
    var dr = $('rng-lathe-dr'), tr = $('rng-lathe-trim'), rm = $('rng-lathe-rim');
    if (R && dr && !held) { dr.min = String(R.dr.min); dr.max = String(R.dr.max); }
    if (R && tr && !held) { tr.max = String(Math.max(0.1, NSO_wheelStep(R.trim.max, 0.1, false))); }
    if (R && rm && !held) { rm.max = String(R.rim.max); }
  }

  function paintEditor() {
    var r = recipeNow(), p = curPull(r), ed = $('lathe-editor');
    if (ed) ed.hidden = !p;
    if (p) {
      Object.keys(SLIDERS).forEach(function (k) {
        var d = SLIDERS[k], el = $(d.id);
        if (!el) return;
        if (held !== d.id) el.value = String(d.get(p));
        setRead(d, parseFloat(el.value));
      });
      var nm = $('inp-lathe-name');
      if (nm && document.activeElement !== nm) { nm.value = p.name || ''; nm.placeholder = 'Pull ' + (sel + 1); }
      seg('lathe-shape-row', 'shape', p.shape || 'smooth');
      seg('lathe-wall-row', 'wall', p.wall || 'follow');
      var open = !!(S && S.base && S.base.inner);
      Array.prototype.forEach.call(document.querySelectorAll('#lathe-wall-row button'), function (b) {
        b.disabled = !open;
        b.title = open ? b.dataset.tip : 'This piece is solid - there is no inside for the wall to follow. ' + b.dataset.tip;
      });
      var t = $('lathe-editor-title');
      if (t) t.textContent = NSO_latheLabel(p, sel) + (p.on === false ? ' (parked)' : '');
    }
    Object.keys(FINISH).forEach(function (k) {
      var d = FINISH[k], el = $(d.id);
      if (!el) return;
      if (held !== d.id) el.value = String(d.get(r));
      setRead(d, parseFloat(el.value));
    });
    seg('lathe-keep-row', 'keep', r.keep === 'clay' ? 'clay' : 'height');
  }

  function seg(rowId, key, val) {
    Array.prototype.forEach.call(document.querySelectorAll('#' + rowId + ' button[data-' + key + ']'), function (b) {
      var on = b.dataset[key] === val;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function paintList() {
    var list = $('lathe-list'), r = recipeNow();
    if (!list) return;
    var cnt = $('lathe-count');
    if (cnt) cnt.textContent = r.pulls.length ? String(r.pulls.length) : '';
    list.textContent = '';
    if (!r.pulls.length) {
      var empty = document.createElement('p');
      empty.className = 'lathe-empty';
      empty.textContent = S ? 'No pulls yet. + Add pull, or double-click the piece where you want one.' : 'Put a piece on the Lathe to add pulls.';
      list.appendChild(empty);
      return;
    }
    var states = (last && last.pulls) || [];
    r.pulls.forEach(function (p, i) {
      var row = document.createElement('div');
      row.className = 'lathe-pull' + (i === sel ? ' sel' : '') + (p.on === false ? ' off' : '');
      row.dataset.index = String(i);
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', i === sel ? 'true' : 'false');
      var st = states[i] || {};
      var dot = mk('button', 'lathe-dot' + (st.state === 'clamped' ? ' warn' : st.state === 'refused' ? ' bad' : ''), p.on === false ? '○' : '●',
        p.on === false ? 'Parked - click to put it back to work' : 'Working - click to park it (it stays in the list, cutting nothing)');
      dot.dataset.act = 'toggle';
      var name = mk('span', 'lathe-name', NSO_latheLabel(p, i));
      var info = mk('span', 'lathe-info', (p.dr > 0 ? '+' : '') + (p.dr || 0).toFixed(1) + ' mm @ ' + Math.round((p.z || 0) * 100) + '% · ' +
        (NSO_LATHE_SHAPE_NAMES[p.shape] || 'Smooth'));
      if (st.note) info.title = st.note;
      var tools = mk('span', 'lathe-tools', '');
      [['dup', '⧉', 'Duplicate this pull (the copy goes just below it)'], ['up', '↑', 'Move it earlier: pulls are cut in list order'],
       ['down', '↓', 'Move it later'], ['del', '✕', 'Remove this pull']].forEach(function (t) {
        var b = mk('button', 'lathe-tool', t[1], t[2]);
        b.dataset.act = t[0];
        if ((t[0] === 'up' && i === 0) || (t[0] === 'down' && i === r.pulls.length - 1)) b.disabled = true;
        tools.appendChild(b);
      });
      row.appendChild(dot); row.appendChild(name); row.appendChild(info); row.appendChild(tools);
      list.appendChild(row);
    });
  }

  function mk(tag, cls, text, title) {
    var el = document.createElement(tag);
    el.className = cls;
    if (tag === 'button') { el.type = 'button'; el.classList.add('btn', 'btn-secondary'); }
    el.textContent = text;
    if (title) { el.title = title; el.setAttribute('aria-label', title); }
    return el;
  }

  function paint() {
    var on = !!S;
    ['btn-lathe-add', 'btn-lathe-reset'].forEach(function (id) { var b = $(id); if (b) b.disabled = !on; });
    var body = $('lathe-body');
    if (body) body.classList.toggle('lathe-idle', !on);
    paintList(); paintEditor(); paintRanges();
  }

  function refresh() {
    if (S) {
      var sy = sync();
      if (!sy.ok) { readout(sy.reason, true); last = null; paint(); removeHandles(); return; }
      var b = build(recipeNow());
      if (b.ok) {
        last = b;
        if (!LIVE) readout('On the Lathe: ' + (S.name || 'the piece') + ' - ' + NSO_latheDescribe(b) + (b.notes.length ? ' - ' + b.notes.join('; ') : ''), b.notes.length > 0);
      } else { last = null; readout(b.reason, true); }
    }
    paint();
    placeHandles();
  }

  /* ------------------------------------------------------------ editing */
  function change(fn, now) {
    if (!S) return;
    fn(edit());
    if (now) set(); else preview();
    paint();
  }

  function addPull(z) {
    change(function (r) {
      var after = r.pulls[sel];
      var p = NSO_latheNewPull({ z: z != null ? z : (r.pulls.length ? Math.min(0.95, Math.max(0.05, ((after ? after.z : 0.5) + 0.15) % 1)) : 0.5),
                                 dr: 0, wide: after ? after.wide : 0.2, shape: after ? after.shape : 'smooth' });
      r.pulls.splice(r.pulls.length ? sel + 1 : 0, 0, p);
      sel = r.pulls.length === 1 ? 0 : sel + 1;
    }, true);
  }

  function listAct(act, i) {
    change(function (r) {
      var p = r.pulls[i];
      if (!p) return;
      if (act === 'toggle') p.on = p.on === false;
      else if (act === 'dup') { var c = Object.assign({}, p, { name: p.name ? p.name + ' copy' : '' }); delete c.id; r.pulls.splice(i + 1, 0, NSO_latheNewPull(c)); sel = i + 1; }
      else if (act === 'up' && i > 0) { r.pulls.splice(i - 1, 0, r.pulls.splice(i, 1)[0]); sel = i - 1; }
      else if (act === 'down' && i < r.pulls.length - 1) { r.pulls.splice(i + 1, 0, r.pulls.splice(i, 1)[0]); sel = i + 1; }
      else if (act === 'del') { r.pulls.splice(i, 1); sel = Math.max(0, Math.min(sel > i ? sel - 1 : sel, r.pulls.length - 1)); }
    }, true);
  }

  var held = null, heldAt = 0;
  function bindSlider(d, onPull) {
    var el = $(d.id);
    if (!el || el.dataset.nsoWired === '1') return;
    el.dataset.nsoWired = '1';
    el.addEventListener('input', function () {
      held = d.id; heldAt = Date.now();
      var v = parseFloat(el.value);
      setRead(d, v);
      if (!S) return;
      var r = edit();
      if (onPull) { var p = r.pulls[sel]; if (!p) return; d.put(p, v); } else d.put(r, v);
      preview();
    });
    el.addEventListener('change', function () { held = null; if (S && draft) set(); });
  }

  /* ------------------------------------------------------------ handles on the piece */
  var HG = null, DRAG = null, hovered = null, bound = false;
  var HANDLE_PX = 7, HIT_PX = 14, YELLOW = 0xfacc15, DIM = 0xa16207;

  function cv() { return (typeof state !== 'undefined' && state && state.renderer) ? state.renderer.domElement : null; }
  function toScreen(v) {
    var r = cv().getBoundingClientRect(), p = v.clone().project(state.camera);
    return { x: r.left + (p.x * 0.5 + 0.5) * r.width, y: r.top + (-p.y * 0.5 + 0.5) * r.height };
  }
  function menuEl() { return $('menu-lathe'); }
  function menuOpen() {
    for (var d = menuEl(); d; d = d.parentElement && d.parentElement.closest('details')) if (!d.open) return false;
    return !!menuEl();
  }

  function removeHandles() {
    if (!HG) return;
    if (HG.group.parent) HG.group.parent.remove(HG.group);
    HG.group.traverse(function (o) { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    HG = null; hovered = null;
    var c = cv();
    if (c && !DRAG) c.style.cursor = '';
  }

  /* the frame the handles are placed in: the mesh's own, centred on its box, y up from its bottom */
  function frame(m) {
    var e = entryOf(m);
    if (!e || !e.mesh) return null;
    var mesh = e.mesh;
    mesh.updateMatrixWorld();
    var g = mesh.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    var bb = g.boundingBox;
    var right = new THREE.Vector3().setFromMatrixColumn(state.camera.matrixWorld, 0);
    right.y = 0;
    if (right.lengthSq() < 1e-9) right.set(1, 0, 0);
    right.normalize();
    var loc = right.transformDirection(new THREE.Matrix4().copy(mesh.matrixWorld).invert());
    return { mesh: mesh, cx: (bb.min.x + bb.max.x) / 2, cz: (bb.min.z + bb.max.z) / 2, y0: bb.min.y, alpha: Math.atan2(-loc.z, loc.x) };
  }
  function at(F, zLo, r, z) {
    return F.mesh.localToWorld(new THREE.Vector3(F.cx + r * Math.cos(F.alpha), F.y0 + (z - zLo), F.cz - r * Math.sin(F.alpha)));
  }

  function placeHandles() {
    try {
      var m = model();
      var piece = (LIVE && LIVE.piece) || (last && last.piece);
      if (!menuOpen() || !S || !m || !piece || !state.camera || !cv() || !entryOf(m)) { removeHandles(); return; }
      /* the balls ride the piece upright; a piece turned on its side since (a baked pose) is edited with the sliders */
      if (!NSO_frameIsIdentity2(S.frame)) { removeHandles(); return; }
      var F = frame(m);
      if (!F) { removeHandles(); return; }
      removeHandles();
      HG = { group: new THREE.Group(), items: [] };
      HG.group.name = 'latheHandles';
      state.scene.add(HG.group);
      var rect = cv().getBoundingClientRect(), zLo = piece.outer[0].z;
      var r = DRAG ? DRAG.now() : recipeNow();
      var sp = NSO_wheelSpan(piece.outer), H = Math.max(1e-6, sp.hi - sp.lo);
      function wpp(w) { return 2 * Math.tan(state.camera.fov * Math.PI / 360) * state.camera.position.distanceTo(w) / rect.height; }
      r.pulls.forEach(function (p, i) {
        if (p.on === false && i !== sel) return;
        if (!(Math.abs(p.dr || 0) > 1e-9) && i !== sel) return;
        var z = sp.lo + Math.min(1, Math.max(0, p.z)) * H;
        var w = at(F, zLo, NSO_wheelRadiusAt(piece.outer, z), z);
        var big = (i === sel ? 1.35 : 1) * (hovered === i || (DRAG && DRAG.i === i) ? 1.3 : 1);
        var mh = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12),
          new THREE.MeshBasicMaterial({ color: p.on === false ? DIM : YELLOW, depthTest: false, depthWrite: false, transparent: true, opacity: 0.95 }));
        mh.renderOrder = 30; mh.raycast = function () {};
        mh.position.copy(w); mh.scale.setScalar(HANDLE_PX * wpp(w) * big);
        HG.group.add(mh);
        HG.items.push({ i: i, world: w, alpha: F.alpha });
      });
      /* the reach of the pull being edited: a ring at its centre, fainter ones where it fades out */
      var p0 = r.pulls[sel];
      if (p0) {
        var g = NSO_lathePullGeom(piece, p0);
        var pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3();
        F.mesh.matrixWorld.decompose(pos, quat, scl);
        var flatQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
        [[g.z, 0.95], [g.z - g.flat, 0.5], [g.z + g.flat, 0.5], [g.from, 0.35], [g.to, 0.35]].forEach(function (zz, k) {
          if ((k === 1 || k === 2) && g.flat < 0.05) return;
          if (zz[0] <= sp.lo + 0.01 || zz[0] >= sp.hi - 0.01) return;
          var rr = NSO_wheelRadiusAt(piece.outer, zz[0]);
          if (rr < 0.05) return;
          var cw = F.mesh.localToWorld(new THREE.Vector3(F.cx, F.y0 + (zz[0] - zLo), F.cz));
          var ring = new THREE.Mesh(new THREE.TorusGeometry(rr, 1.4 * wpp(cw) / Math.max(1e-6, scl.x), 6, 72),
            new THREE.MeshBasicMaterial({ color: YELLOW, depthTest: false, depthWrite: false, transparent: true, opacity: zz[1] }));
          ring.renderOrder = 29; ring.raycast = function () {};
          ring.position.copy(cw); ring.quaternion.copy(quat).multiply(flatQ); ring.scale.copy(scl);
          HG.group.add(ring);
        });
      }
      if (typeof nsoWakeRender === 'function') nsoWakeRender(200);
    } catch (err) {
      if (typeof console !== 'undefined') console.warn('[lathe handles]', err);
    }
  }

  function nearest(ev) {
    if (!HG) return null;
    var best = null, bd = HIT_PX;
    HG.items.forEach(function (it) {
      var s = toScreen(it.world), d = Math.hypot(ev.clientX - s.x, ev.clientY - s.y);
      if (d < bd || (best && d === bd && it.i === sel)) { bd = d; best = it; }
    });
    return best;
  }

  /* screen pixels per mm along the handle's radial (a) and up (b) directions; a mouse delta back to mm (Cramer) */
  function axes(it, m) {
    var mesh = entryOf(m).mesh;
    mesh.updateMatrixWorld();
    var P = it.world;
    var Rw = new THREE.Vector3(Math.cos(it.alpha), 0, -Math.sin(it.alpha)).transformDirection(mesh.matrixWorld);
    var Uw = new THREE.Vector3(0, 1, 0).transformDirection(mesh.matrixWorld);
    var s0 = toScreen(P), sR = toScreen(P.clone().add(Rw)), sU = toScreen(P.clone().add(Uw));
    var a = { x: sR.x - s0.x, y: sR.y - s0.y }, b = { x: sU.x - s0.x, y: sU.y - s0.y };
    return { a: a, b: b, det: a.x * b.y - b.x * a.y };
  }
  function toMm(d, dx, dy) {
    if (Math.abs(d.det) < 1e-6) return { rad: dx / Math.max(1e-6, Math.hypot(d.a.x, d.a.y)), up: -dy / Math.max(1e-6, Math.hypot(d.b.x, d.b.y)) };
    return { rad: (dx * d.b.y - d.b.x * dy) / d.det, up: (d.a.x * dy - dx * d.a.y) / d.det };
  }

  function onDown(ev) {
    if (ev.button !== 0 || DRAG || !HG) return;
    var it = nearest(ev);
    if (!it) return;
    ev.stopPropagation(); ev.preventDefault();
    var m = model();
    if (!m) return;
    sel = it.i;
    var start = NSO_latheCloneRecipe(recipeNow());
    var piece = (last && last.piece) || S.base, sp = NSO_wheelSpan(piece.outer);
    DRAG = { i: it.i, start: start, x0: ev.clientX, y0: ev.clientY, ax: axes(it, m), spanH: Math.max(1, sp.hi - sp.lo), moved: false, pointerId: ev.pointerId,
             now: function () { return draft || start; } };
    draft = NSO_latheCloneRecipe(start);
    if (state.controls) state.controls.enabled = false;
    try { if (cv().setPointerCapture) cv().setPointerCapture(ev.pointerId); } catch (e) { /* synthetic */ }
    cv().style.cursor = 'grabbing';
    paint(); placeHandles();
  }

  function onMove(ev) {
    if (DRAG) {
      var dx = ev.clientX - DRAG.x0, dy = ev.clientY - DRAG.y0;
      if (Math.hypot(dx, dy) >= 2) DRAG.moved = true;
      var mm = toMm(DRAG.ax, dx, dy), r = NSO_latheCloneRecipe(DRAG.start), p = r.pulls[DRAG.i], p0 = DRAG.start.pulls[DRAG.i];
      var R = (last && last.ranges) || { dr: { min: -20, max: 20 } };
      p.dr = Math.min(R.dr.max, Math.max(R.dr.min, Math.round(((p0.dr || 0) + mm.rad) * 10) / 10));
      p.z = Math.min(1, Math.max(0, p0.z + mm.up / DRAG.spanH));
      draft = r;
      preview(); paintEditor();
      return;
    }
    var c = cv();
    if (!HG || !c || ev.target !== c) { if (hovered !== null) { hovered = null; if (c) c.style.cursor = ''; placeHandles(); } return; }
    var it = nearest(ev), k = it ? it.i : null;
    if (k === hovered) return;
    hovered = k;
    c.style.cursor = k !== null ? 'grab' : '';
    if (k !== null) readout(NSO_latheLabel(recipeNow().pulls[k], k) + ' - drag out or in for the amount, up or down to move it', false);
    else refresh();
    placeHandles();
  }

  function dragEnd(commit, ev) {
    var d = DRAG;
    if (!d) return;
    DRAG = null;
    var c = cv();
    if (c) { try { if (ev && c.releasePointerCapture) c.releasePointerCapture(d.pointerId); } catch (e) { /* synthetic */ } c.style.cursor = ''; }
    if (state.controls) state.controls.enabled = true;
    if (commit && d.moved) set();
    else { draft = null; endPreview(); refresh(); }
  }

  /* double-click the piece on the Lathe: a new pull at that height */
  function onDbl(ev) {
    if (!S || !menuOpen() || DRAG || typeof THREE === 'undefined') return;
    var m = model(), e = entryOf(m);
    if (!e || !e.mesh) return;
    var rect = cv().getBoundingClientRect();
    var ndc = new THREE.Vector2(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
    var rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, state.camera);
    var hit = rc.intersectObject(e.mesh, false)[0];
    if (!hit) return;
    var g = e.mesh.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    var local = e.mesh.worldToLocal(hit.point.clone());
    var f = (local.y - g.boundingBox.min.y) / Math.max(1e-6, g.boundingBox.max.y - g.boundingBox.min.y);
    ev.stopPropagation(); ev.preventDefault();
    addPull(Math.min(1, Math.max(0, f)));
    say('Lathe: a new pull at ' + Math.round(f * 100) + '% of the height - drag its ball, or set its Amount', false);
  }

  function bindCanvas() {
    if (bound || !cv()) return;
    bound = true;
    cv().addEventListener('pointerdown', onDown, true);
    cv().addEventListener('dblclick', onDbl, true);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', function (ev) { dragEnd(true, ev); });
    window.addEventListener('pointercancel', function (ev) { dragEnd(false, ev); });
    if (state.controls && state.controls.addEventListener) state.controls.addEventListener('change', placeHandles);
    window.addEventListener('resize', placeHandles);
  }

  /* app-core asks before it starts moving a piece across the plate: a press on a Lathe ball is ours */
  window.nsoLatheTakesPointer = function (ev) {
    return !!ev && ev.button === 0 && (!!DRAG || !!nearest(ev));
  };

  /* ------------------------------------------------------------ keeping in step */
  function watch() {
    bindCanvas();
    if (!menuOpen()) { if (LIVE) { draft = null; endPreview(); } removeHandles(); return; }
    if (LIVE || DRAG || (held && Date.now() - heldAt < 1500)) return;
    var a = active();
    if (S) {
      var m = model();
      if (busy) return;
      if (!m || m.rawTris !== S.soup || m.history !== S.h) {
        var sy = sync();
        if (!sy.ok && sy.changed && a) { putOn(a, true); return; }
        refresh();
        return;
      }
      if (a && a.id !== S.modelId) { putOn(a, false); return; }
      return;
    }
    if (!a) {
      if (tried.id !== null) { tried = { id: null, raw: null }; }
      readout('Select a round piece - a vase, a bowl, a spindle - and it goes on the Lathe.', false);
      paint();
      return;
    }
    if (tried.id === a.id && tried.raw === a.rawTris) return;
    putOn(a, false);
  }

  function wire() {
    if (!menuEl()) return;
    Object.keys(SLIDERS).forEach(function (k) { bindSlider(SLIDERS[k], true); });
    Object.keys(FINISH).forEach(function (k) { bindSlider(FINISH[k], false); });
    var add = $('btn-lathe-add');
    if (add) add.addEventListener('click', function () { addPull(); });
    var reset = $('btn-lathe-reset');
    if (reset) reset.addEventListener('click', function () {
      change(function (r) { r.pulls = []; r.trim = 0; r.rim = 0; r.segments = null; sel = 0; }, true);
    });
    var list = $('lathe-list');
    if (list) list.addEventListener('click', function (ev) {
      var row = ev.target.closest('.lathe-pull');
      if (!row) return;
      var i = parseInt(row.dataset.index, 10), b = ev.target.closest('button');
      if (b && b.dataset.act) { listAct(b.dataset.act, i); return; }
      if (sel !== i) { sel = i; paint(); placeHandles(); }
    });
    var nm = $('inp-lathe-name');
    if (nm) nm.addEventListener('change', function () { change(function (r) { var p = r.pulls[sel]; if (p) p.name = nm.value.trim().slice(0, 32); }, true); });
    [['lathe-shape-row', 'shape'], ['lathe-wall-row', 'wall']].forEach(function (pr) {
      var row = $(pr[0]);
      if (row) row.addEventListener('click', function (ev) {
        var b = ev.target.closest('button[data-' + pr[1] + ']');
        if (!b || b.disabled) return;
        change(function (r) { var p = r.pulls[sel]; if (p) p[pr[1]] = b.dataset[pr[1]]; }, true);
      });
    });
    var keep = $('lathe-keep-row');
    if (keep) keep.addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-keep]');
      if (b) change(function (r) { r.keep = b.dataset.keep; }, true);
    });
    menuEl().addEventListener('toggle', function () {
      if (!menuEl().open) { draft = null; endPreview(); removeHandles(); }
      else { tried = { id: null, raw: null }; watch(); refresh(); }
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && (LIVE || DRAG)) { if (DRAG) dragEnd(false); draft = null; endPreview(); refresh(); }
    });
    setInterval(watch, 300);
    paint();
  }

  /* For the checks and the console. */
  window.NSO_latheUI = {
    session: function () { return S; },
    recipe: function () { return S ? NSO_latheCloneRecipe(S.recipe) : null; },
    selected: function () { return sel; },
    select: function (i) { sel = i; paint(); placeHandles(); },
    putOn: function (m) { return putOn(m || active(), false); },
    setRecipe: function (r) { if (!S) return { ok: false, reason: 'nothing on the Lathe' }; draft = NSO_latheCloneRecipe(r); return set(); },
    addPull: addPull,
    handles: function () { return HG ? HG.items.map(function (it) { var s = toScreen(it.world); return { i: it.i, x: s.x, y: s.y }; }) : []; },
    end: function () { draft = null; endPreview(); }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
