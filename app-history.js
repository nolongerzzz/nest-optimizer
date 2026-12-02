/* ============================================================
   The piece's history, on the page. docs/HISTORY.md. (The headless half is nso_history.js.)

   m.history is the one editable history the Lathe and the Router share. This file keeps it true:

   - COMMIT. A Lathe or Router change commits the mesh and the history together (nsoHistoryCommit),
     one Undo step. pushUndo (app-core.js) puts the history the piece had on every Undo entry and
     Undo puts it back, so the history always comes back with its mesh. Redo's plate snapshot
     carries it as a field of the piece.
   - TURN. A pose bake or a yaw that rewrites the mesh as a rigid turn turns the history with it
     (nsoHistoryTurn): every step stays editable.
   - ANYTHING ELSE that rewrites the mesh cannot be replayed. Where the mesh is committed - the
     piece's rawTris is set - the history is checked once the setting code has run: if it no longer
     made this mesh, it is BAKED - the mesh becomes the new base, the steps are no longer editable -
     and the status line says so in one line. Undo of that tool brings the steps back.
   ============================================================ */
(function () {
  'use strict';
  if (typeof NSO_historyNew !== 'function') return;

  var watched = (typeof WeakSet === 'function') ? new WeakSet() : null;
  var pending = [], queued = false;

  /* Watch a piece's rawTris: setting it schedules a check, after the code that set it has finished (it may set
     the history next). Only pieces that have a history are watched. */
  function watch(m) {
    if (!m || !watched || watched.has(m)) return;
    watched.add(m);
    var val = m.rawTris;
    Object.defineProperty(m, 'rawTris', {
      configurable: true, enumerable: true,
      get: function () { return val; },
      set: function (v) { if (v !== val) { val = v; later(m); } }
    });
  }
  function later(m) {
    if (pending.indexOf(m) < 0) pending.push(m);
    if (queued) return;
    queued = true;
    Promise.resolve().then(function () {
      queued = false;
      var list = pending; pending = [];
      list.forEach(function (x) { reconcile(x, false); });
    });
  }

  /* What rewrote the mesh: the Undo entry on top, in the Undo button's own words. */
  function who() {
    var top = (typeof state !== 'undefined' && state.undoStack) ? state.undoStack[state.undoStack.length - 1] : null;
    var lab = top && typeof UNDO_REPLACE_LABEL !== 'undefined' ? UNDO_REPLACE_LABEL[top.type] : null;
    if (lab) return lab.replace(/^Undo: /, '').replace(/ reverted$/, '');
    return top && top.label ? String(top.label).replace(/^Undo: /, '') : 'another tool';
  }

  function stepWords(h) {
    var nl = 0, nr = 0;
    h.steps.forEach(function (s) { if (s.kind === 'lathe') nl++; else nr++; });
    var parts = [];
    if (nl) parts.push('the Lathe\'s turning');
    if (nr) parts.push(nr + ' Router cut' + (nr === 1 ? '' : 's'));
    return parts.join(' and ') + (nl + nr === 1 ? ' is' : ' are');
  }

  /* Is the history still what made the mesh? If not, bake it (quiet: no status line). -> the history, or null */
  function reconcile(m, quiet) {
    var h = m && m.history;
    if (!h) return null;
    if (h.soup === m.rawTris) return h;
    if (!h.steps.length || !m.rawTris) { m.history = null; return null; }
    var by = who(), words = stepWords(h);
    m.history = { v: NSO_HISTORY_VERSION, base: m.rawTris, steps: [], soup: m.rawTris, baked: { by: by, steps: h.steps.length, words: words } };
    if (!quiet && typeof setStatus === 'function') {
      var el = document.getElementById('status'), cur = el ? el.textContent : '';
      var line = by + ' rewrote ' + (m.name || 'the piece') + ': ' + words + ' baked in and no longer editable (Undo brings ' + (h.steps.length === 1 ? 'it' : 'them') + ' back)';
      setStatus(cur && !/baked in and no longer editable/.test(cur) ? cur + ' - ' + line : line, true);
    }
    return m.history;
  }

  /* The piece's history, checked; a fresh one (no steps) if it has none. */
  window.nsoHistoryOf = function (m) {
    if (!m) return null;
    reconcile(m, true);
    if (!m.history) m.history = NSO_historyNew(m.rawTris);
    watch(m);
    return m.history;
  };

  /* Commit a mesh and the history that made it: one Undo step (the Undo entry holds the history before). */
  window.nsoHistoryCommit = function (m, soup, h, undoType, line) {
    if (typeof NSO_sculptCommitRaw !== 'function') return false;
    watch(m);
    var ok = NSO_sculptCommitRaw(m, soup, undoType, line);
    if (ok === false) return false;
    var nh = { v: NSO_HISTORY_VERSION, base: h.base, steps: h.steps, soup: m.rawTris };
    if (!nh.steps.length) nh.base = m.rawTris;        // nothing to replay: no second copy of the mesh
    m.history = nh;
    return true;
  };

  /* Keep a history that changed without changing the mesh (a name, a parked pull that cut nothing). No Undo step. */
  window.nsoHistoryKeep = function (m, h) {
    watch(m);
    m.history = { v: NSO_HISTORY_VERSION, base: h.base, steps: h.steps, soup: m.rawTris };
  };

  /* A rigid turn of the mesh: raw' = A raw. Called by the code that turns, with the soup before and after. */
  window.nsoHistoryTurn = function (m, oldSoup, newSoup, A) {
    if (!m || !m.history) return;
    var h = m.history;
    if (h.soup !== oldSoup) return;                 // already stale: the check will bake it
    watch(m);
    m.history = NSO_historyCarry(h, A, newSoup);
  };

  /* For a save: the history if it made the piece's mesh as it is now, else null (and baked). */
  window.nsoHistoryCurrent = function (m) {
    var h = reconcile(m, true);
    return h && h.soup === m.rawTris && h.steps.length ? h : null;
  };

  /* raw frame -> the placed mesh's own: display = (x, z, -y) of raw less an offset, read off the geometry itself
     (vertex 0, checked at a second vertex), else the box centre the app centres on. */
  window.nsoRawOffsetOf = function (m, geo) {
    var raw = m.rawTris, pos = geo && geo.attributes && geo.attributes.position && geo.attributes.position.array;
    if (pos && raw && pos.length === raw.length && raw.length >= 9) {
      var off = [raw[0] - pos[0], raw[2] - pos[1], -raw[1] - pos[2]];
      var k = Math.floor(raw.length / 6) * 3;
      if (Math.abs(raw[k] - off[0] - pos[k]) < 1e-3 && Math.abs(raw[k + 2] - off[1] - pos[k + 1]) < 1e-3 && Math.abs(-raw[k + 1] - off[2] - pos[k + 2]) < 1e-3) return off;
    }
    var co = typeof computeCenterOffsetFromRaw === 'function' && raw ? computeCenterOffsetFromRaw(raw) : { x: 0, y: 0, z: 0 };
    return [co.x, co.y, co.z];
  };

  window.nsoHistoryReconcile = function (m) { return reconcile(m, false); };
})();
