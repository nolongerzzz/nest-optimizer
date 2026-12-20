/* ============================================================
   Blend - the step after Mate and Bridge: blend the rough edges they leave. docs/DRAW.md "Blend".
   A tab on the Assemble editor's stage (Mate | Interlock | Bridge | Blend), so a piece is merged, bridged and
   blended without leaving the stage. After app-asm-editor.js, nso_mesh_edges.js (Soften's Pick-edges kernel),
   nso_foam_gun.js (Float), app-mask.js (the raw frame) and nso_csg.js (the booleans).

   WHY IT EXISTS. The owner's flow (2026-12-19): two pipe clips merged into one straddle (Mate), the corners between
   them filled (Bridge) - "what I'd like is a next step ... a 'blend rough edges' type step, that uses either float
   for a corner, or soften behind the scenes. So it can be a flow that merges, bridges, and blends."

   TWO TOOLS, both an existing engine behind the scenes, on the piece's own raw triangles:
     Round edges   the piece's sharp straight edges drawn on it - white the outside ones, orange the inside
                   corners. Click the ones to blend: an outside edge is rounded (or beveled) at R, an inside corner
                   gets a fillet of R. Apply. (NSO_MeshEdges.run - Soften > Pick edges, exactly.)
     Float a seam  click a point one side of a groove, a step or a seam, and one the other side: the dip between is
                   filled up to a straight edge resting on the high spots, along its whole run. (NSO_FoamGun.float -
                   Fill & fix > Float, exactly.)
   Each Apply is one Undo; the piece does not move.

   PAINT SCOPE: WHOLE-PIECE (both rebuild the piece's triangles); a painted piece is refused in words.
   ============================================================ */
(function () {
  'use strict';
  if (typeof NSO_AsmEditor === 'undefined' || !NSO_AsmEditor.mode) return;
  var COL = { convex: 0xf8fafc, concave: 0xfb923c, pick: 0xfacc15, hover: 0x38bdf8, dot: 0xfacc15 };
  var L = null, K;
  var prefs = { tool: 'round', R: 1, shape: 'round' };

  function R() { return K.stage(); }
  function E() { return K.session(); }
  function el(id) { return K.$('bl-' + id); }
  function f2(x) { return (Math.round(x * 100) / 100).toFixed(2); }

  /* ---------------------------------------------------------------- the piece's raw frame */

  function modelOf(piece) { return state.models.find(function (x) { return x && x.id === piece.id; }); }
  function rawOk(m) { return !!(m && m.rawTris && m.rawAxis === 'zup' && m.rawTris.length >= 9 && typeof nsoRawFrameOf === 'function'); }
  /* world <-> raw for one piece (its plate mesh's matrix and the raw frame, as toolShare maps) */
  function mapper(piece) {
    var m = modelOf(piece), f = nsoRawFrameOf(m), mesh = piece.placed.mesh;
    mesh.updateMatrixWorld(true);
    var M = mesh.matrixWorld.clone(), inv = M.clone().invert(), v = new THREE.Vector3();
    return {
      m: m,
      toRaw: function (w) { v.copy(w).applyMatrix4(inv); return nsoRawPointFromLocal(f, [v.x, v.y, v.z]); },
      toWorld: function (r) { var lp = nsoLocalPointFromRaw(f, r); return new THREE.Vector3(lp[0], lp[1], lp[2]).applyMatrix4(M); },
      dirToRaw: function (w0, d) {
        var a = this.toRaw(w0), b = this.toRaw(w0.clone().add(d)), x = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(x[0], x[1], x[2]) || 1;
        return [x[0] / l, x[1] / l, x[2] / l];
      }
    };
  }

  /* ---------------------------------------------------------------- the panel */

  function panel(body) {
    var h = K.h;
    [
      h('div', { cls: 'asm-il-seg', role: 'group', 'aria-label': 'Blend tool' }, [
        h('button', { type: 'button', cls: 'asm-il-opt', id: 'bl-tool-round', 'data-bl-tool': 'round', text: 'Round edges', title: 'Click the edges to blend: an outside edge rounded, an inside corner filleted (Soften > Pick edges)' }),
        h('button', { type: 'button', cls: 'asm-il-opt', id: 'bl-tool-float', 'data-bl-tool': 'float', text: 'Float a seam', title: 'Click one side of a groove or seam and the other: filled to a straight edge (Fill & fix > Float)' })
      ]),
      h('p', { cls: 'asm-il-note', id: 'bl-note' }),
      h('div', { cls: 'asm-ed-adjust', id: 'bl-round' }, [
        h('div', { cls: 'asm-il-seg', role: 'group', 'aria-label': 'Shape' }, [
          h('button', { type: 'button', cls: 'asm-il-opt', id: 'bl-shape-round', 'data-bl-shape': 'round', text: 'Round', title: 'A quarter-round of R' }),
          h('button', { type: 'button', cls: 'asm-il-opt', id: 'bl-shape-chamfer', 'data-bl-shape': 'chamfer', text: 'Bevel', title: 'A straight chamfer of R' })
        ]),
        h('div', { cls: 'asm-il-grid' }, [h('label', { cls: 'asm-il-field', title: 'The radius, mm (held to what each wall has room for)' }, [h('span', { text: 'R' }),
          h('input', { type: 'number', id: 'bl-r', min: '0.1', step: '0.1', value: String(prefs.R), inputmode: 'decimal', 'aria-label': 'Radius in mm' })])]),
        h('div', { cls: 'asm-ed-row' }, [
          h('button', { type: 'button', cls: 'btn btn-secondary', id: 'bl-clear', text: 'Clear picks', title: 'Take every picked edge off' }),
          h('button', { type: 'button', cls: 'btn btn-primary', id: 'bl-apply', text: 'Blend them', title: 'Round / fillet the picked edges. One Undo.' })
        ])
      ]),
      h('p', { cls: 'asm-ed-readout', id: 'bl-readout', 'aria-live': 'polite' })
    ].forEach(function (x) { body.appendChild(x); });
    Array.prototype.forEach.call(body.querySelectorAll('[data-bl-tool]'), function (b) { b.addEventListener('click', function () { if (!E().busy) { prefs.tool = b.getAttribute('data-bl-tool'); reset(); } }); });
    Array.prototype.forEach.call(body.querySelectorAll('[data-bl-shape]'), function (b) { b.addEventListener('click', function () { prefs.shape = b.getAttribute('data-bl-shape'); K.syncPanel(); }); });
    el('r').addEventListener('change', function () { var v = parseFloat(el('r').value); if (v > 0) prefs.R = v; K.syncPanel(); });
    el('clear').addEventListener('click', function () { if (L) { L.picks = []; drawLines(); K.syncPanel(); } });
    el('apply').addEventListener('click', applyRound);
  }

  /* ---------------------------------------------------------------- Round edges: the lines */

  function setPiece(piece) {
    if (L.piece === piece) return true;
    L.piece = piece; L.picks = []; L.lines = null; L.map = null;
    var m = modelOf(piece);
    if (!rawOk(m)) { K.say(K.nameOf(piece) + ' has no untransformed triangles to work on', true); L.piece = null; return false; }
    if (typeof NSO_MeshEdges === 'undefined') { K.say('Round edges needs nso_mesh_edges.js', true); return false; }
    L.map = mapper(piece);
    L.lines = NSO_MeshEdges.lines(m.rawTris);
    L.world = L.lines.map(function (ln) { return [L.map.toWorld(ln.p0), L.map.toWorld(ln.p1)]; });
    drawLines();
    return true;
  }
  function drawLines() {
    K.disposeObj(L.lineObj); L.lineObj = null;
    if (prefs.tool !== 'round' || !L.lines) return;
    var groups = { convex: [], concave: [], pick: [], hover: [] };
    L.world.forEach(function (w, i) {
      if (!shown(i)) return;
      var g = L.picks.indexOf(i) >= 0 ? 'pick' : (i === L.hover ? 'hover' : (L.lines[i].convex ? 'convex' : 'concave'));
      groups[g].push(w[0].x, w[0].y, w[0].z, w[1].x, w[1].y, w[1].z);
    });
    var grp = new THREE.Group();
    Object.keys(groups).forEach(function (k) {
      if (!groups[k].length) return;
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(groups[k]), 3));
      grp.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: COL[k], transparent: true, opacity: k === 'pick' || k === 'hover' ? 1 : 0.7, depthTest: k === 'pick' || k === 'hover' ? false : true })));
    });
    grp.position.copy(L.piece.offset);
    grp.renderOrder = 7;
    R().group.add(grp);
    L.lineObj = grp;
  }
  /* A rounded edge comes in as dozens of facet edges a tenth of a millimetre long (the owner's clips: 1294 lines, most
     of them so): nothing to blend, and they bury the real ones under the pointer. Only lines MIN_LINE or longer are
     drawn and picked. */
  var MIN_LINE = 0.5;
  function shown(i) { return (!L.lines[i].curve && L.lines[i].len >= MIN_LINE) || L.picks.indexOf(i) >= 0; }   // a curve (Soften's, nso_mesh_edges.js) is not offered here
  /* the line nearest the pointer on the screen, within 10 px */
  function lineAt(e) {
    if (!L.world) return -1;
    var rect = R().dom.getBoundingClientRect(), mx = e.clientX - rect.left, my = e.clientY - rect.top, best = -1, bd = 10;
    function scr(p) { var q = p.clone().add(L.piece.offset).project(R().camera); return [(q.x + 1) / 2 * rect.width, (1 - q.y) / 2 * rect.height, q.z]; }
    L.world.forEach(function (w, i) {
      if (!shown(i)) return;
      var a = scr(w[0]), b = scr(w[1]);
      if (a[2] > 1 || b[2] > 1) return;
      var dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((mx - a[0]) * dx + (my - a[1]) * dy) / l2)) : 0;
      var d = Math.hypot(mx - a[0] - dx * t, my - a[1] - dy * t);
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  }

  async function applyRound() {
    if (!L || !L.piece || !L.picks.length || E().busy) return false;
    var piece = L.piece, m = modelOf(piece), S = E();
    var painted = typeof nsoMaskCount === 'function' ? nsoMaskCount(m) : 0;
    if (painted) { K.say(painted + ' painted face(s) on ' + K.nameOf(piece) + ' - blending rebuilds every triangle. Clear the paint first.', true); return false; }
    S.busy = true; K.syncPanel(); K.say('Blending ' + L.picks.length + ' edge' + (L.picks.length === 1 ? '' : 's') + '…');
    var mode = prefs.shape === 'chamfer' ? 'chamfer' : 'round';
    var base = m.rawTris, result, fills = L.picks.filter(function (id) { return !L.lines[id].convex; }), rounds = L.picks.filter(function (id) { return L.lines[id].convex; });
    try {
      /* Inside corners first, then the outside edges read again off the filleted piece and rounded. In one go, a fillet
         and a round that meet at a corner cross each other there (the owner's straddle: a bridge's toe filleted with its
         sloped edge rounded - 4 piercing triangles; each alone, and in this order, clean). */
      var soup = base, words = [], concave = 0, clamped = 0;
      var passes = fills.length && rounds.length ? [fills, rounds] : [L.picks];
      for (var k = 0; k < passes.length && !result; k++) {
        var lines = k === 0 ? L.lines : NSO_MeshEdges.lines(soup), ids = passes[k];
        if (k > 0) ids = ids.map(function (id) { return findAgain(L.lines[id], lines); }).filter(function (x) { return x >= 0; });
        if (!ids.length) continue;
        var res = await NSO_MeshEdges.run(soup, ids.map(function (id) { return { id: id, R: prefs.R, mode: mode }; }), nsoUnionSoups, nsoSubtractSoups, { lines: lines });
        if (!res.ok) { result = { ok: false, reason: res.reason || 'the boolean refused' }; break; }
        soup = res.soup; concave += res.build.concave || 0; clamped += (res.build.clamped || []).length;
      }
      if (!result) {
        var sB = nsoSealScore(base), sW = nsoSealScore(soup);
        var pB = NSO_Repair.inspect(base, {}).selfIntersections || 0, pW = NSO_Repair.inspect(soup, {}).selfIntersections || 0;
        if (sW.open > sB.open || sW.nm > sB.nm) result = { ok: false, reason: 'the blend did not close cleanly (non-manifold ' + sB.nm + ' -> ' + sW.nm + ') - try a smaller R' };
        else if (pW > pB) result = { ok: false, reason: 'the blend crosses itself where those edges meet (' + (pW - pB) + ' piercing triangles) - blend them one at a time, or a smaller R' };
        else {
          var n = L.picks.length;
          result = await commit(piece, soup, n + ' edge' + (n === 1 ? '' : 's') + ' ' + (mode === 'chamfer' ? 'beveled' : 'blended') + ' at R ' + f2(prefs.R) +
            (concave ? ' (' + concave + ' inside corner' + (concave === 1 ? '' : 's') + ' filleted)' : '') + (clamped ? ' (' + clamped + ' held to the wall)' : ''));
        }
      }
    } catch (err) { console.error('[blend]', err); result = { ok: false, reason: (err && err.message) || String(err) }; }
    return finish(result);
  }

  /* the same edge on a piece that has changed: the line running the same way whose middle is nearest the old one's */
  function findAgain(old, lines) {
    var mid = [0, 1, 2].map(function (k) { return (old.p0[k] + old.p1[k]) / 2; }), best = -1, bd = Math.max(0.3, prefs.R * 1.5);
    lines.forEach(function (ln, i) {
      if (ln.curve || ln.convex !== old.convex || Math.abs(ln.dir[0] * old.dir[0] + ln.dir[1] * old.dir[1] + ln.dir[2] * old.dir[2]) < 0.99) return;
      var lm = [0, 1, 2].map(function (k) { return (ln.p0[k] + ln.p1[k]) / 2; }), d = Math.hypot(lm[0] - mid[0], lm[1] - mid[1], lm[2] - mid[2]);
      if (d < bd && ln.len > old.len * 0.5) { bd = d; best = i; }
    });
    return best;
  }

  /* ---------------------------------------------------------------- Float a seam */

  async function floatSeam(a, b) {
    var piece = a.face.piece, m = modelOf(piece), S = E();
    if (b.face.piece !== piece) { K.say('Float works across one piece - pick both points on the same piece (Mate or Bridge them into one first)', true); return false; }
    if (!rawOk(m)) { K.say(K.nameOf(piece) + ' has no untransformed triangles to work on', true); return false; }
    if (typeof NSO_FoamGun === 'undefined') { K.say('Float needs nso_foam_gun.js', true); return false; }
    var painted = typeof nsoMaskCount === 'function' ? nsoMaskCount(m) : 0;
    if (painted) { K.say(painted + ' painted face(s) on ' + K.nameOf(piece) + ' - Float rebuilds every triangle. Clear the paint first.', true); return false; }
    var mp = mapper(piece);
    S.busy = true; K.syncPanel(); K.say('Floating…');
    var result;
    try {
      var res = await NSO_FoamGun.float({ rawTris: m.rawTris, skipList: [] },
        { point: mp.toRaw(a.point), normal: mp.dirToRaw(a.point, a.face.n) }, { point: mp.toRaw(b.point), normal: mp.dirToRaw(b.point, b.face.n) },
        { up: mp.dirToRaw(a.point, new THREE.Vector3(0, 1, 0)) });
      if (!res.ok || !res.changed) result = { ok: false, reason: (res.reason || 'nothing to float there').replace(/^Float: /, '') };
      else result = await commit(piece, res.mesh, res.reason ? res.reason.replace(/\.$/, '') : 'floated');
    } catch (err) { console.error('[blend float]', err); result = { ok: false, reason: (err && err.message) || String(err) }; }
    return finish(result);
  }

  /* ---------------------------------------------------------------- commit */

  /* a new raw soup for the piece: tidied (Check & repair's pass, kept when it keeps the volume) and committed where the
     piece stands (the editor's commitShare), one Undo */
  async function commit(piece, soup, words) {
    var specks = dropSpecks(soup);
    if (specks.dropped) { soup = specks.soup; words += ' (' + specks.dropped + ' loose speck' + (specks.dropped === 1 ? '' : 's') + ' dropped)'; }
    if (typeof NSO_Repair !== 'undefined' && NSO_Repair.commit) {
      try {
        var r = NSO_Repair.commit(soup, {});
        if (r && r.ok && r.report && r.report.applied && r.rawTris && Math.abs(Math.abs(K.soupVolume(r.rawTris)) - Math.abs(K.soupVolume(soup))) <= 1e-6 * Math.max(1, Math.abs(K.soupVolume(soup)))) soup = r.rawTris;
      } catch (e) { /* keep the soup as it came */ }
    }
    var mp = mapper(piece), box = new THREE.Box3();
    for (var i = 0; i < soup.length; i += 3) box.expandByPoint(mp.toWorld([soup[i], soup[i + 1], soup[i + 2]]));
    var w = { piece: piece, model: mp.m, soup: soup, box: box, tris: soup.length / 9 }, out = { ok: false, reason: 'the commit was rejected' };
    await K.asOneStep('Undo: Blend reverted', async function () {
      if (K.commitShare(w, 'blendReplace')) out = { ok: true, text: words + ' on ' + K.nameOf(piece) };
    });
    return out;
  }
  /* Float can leave a loose sliver or two beside its fill (the owner's straddle: two shells 0.03 mm thick, a few
     hundredths of a mm³, touching nothing - the mesh check passes them, a slicer prints them as dust). A shell under
     SPECK_MM3 is dropped, unless it is all there is. */
  var SPECK_MM3 = 0.5;
  function dropSpecks(soup) {
    var n = soup.length / 9, key = new Map(), id = new Int32Array(n * 3), par = [];
    for (var v = 0; v < n * 3; v++) {
      var k = Math.round(soup[v * 3] * 1e4) + ',' + Math.round(soup[v * 3 + 1] * 1e4) + ',' + Math.round(soup[v * 3 + 2] * 1e4), q = key.get(k);
      if (q === undefined) { q = par.length; par.push(q); key.set(k, q); }
      id[v] = q;
    }
    function F(a) { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; }
    for (var t = 0; t < n; t++) { var r0 = F(id[t * 3]); par[F(id[t * 3 + 1])] = r0; par[F(id[t * 3 + 2])] = r0; }
    var vol = new Map();
    for (t = 0; t < n; t++) {
      var o = t * 9, r = F(id[t * 3]), ax = soup[o], ay = soup[o + 1], az = soup[o + 2], bx = soup[o + 3], by = soup[o + 4], bz = soup[o + 5], cx = soup[o + 6], cy = soup[o + 7], cz = soup[o + 8];
      vol.set(r, (vol.get(r) || 0) + (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6);
    }
    if (vol.size < 2) return { soup: soup, dropped: 0 };
    var gone = new Set();
    vol.forEach(function (x, r) { if (Math.abs(x) < SPECK_MM3) gone.add(r); });
    if (!gone.size || gone.size === vol.size) return { soup: soup, dropped: 0 };
    var out = [];
    for (t = 0; t < n; t++) if (!gone.has(F(id[t * 3]))) for (var j = 0; j < 9; j++) out.push(soup[t * 9 + j]);
    return { soup: soup instanceof Float32Array ? new Float32Array(out) : out, dropped: gone.size };
  }
  function finish(result) {
    var S = E();
    if (typeof renderModelList === 'function') renderModelList();
    if (typeof updateUndoBtn === 'function') updateUndoBtn();
    S.busy = false;
    L.last = result;
    if (result.ok) {
      if (typeof setStatus === 'function') setStatus('Blend: ' + result.text);
      var keep = L.piece ? L.piece.id : null;
      K.buildPieces();
      reset();
      if (keep != null && prefs.tool === 'round') { var p = E().pieces.find(function (q) { return q.id === keep; }); if (p) setPiece(p); }
    }
    K.syncPanel();
    K.say(result.ok ? result.text + '.' : 'Nothing changed - ' + result.reason, !result.ok);
    return result.ok;
  }

  /* ---------------------------------------------------------------- steps */

  function reset() {
    if (!L) return;
    ['lineObj', 'dotA', 'hoverMark'].forEach(function (k) { K.disposeObj(L[k]); L[k] = null; });
    L.piece = null; L.lines = null; L.world = null; L.picks = []; L.hover = -1; L.a = null; L.hoverFace = null;
    K.syncPanel();
  }
  function dot(p) {
    var m = new THREE.Mesh(new THREE.SphereGeometry(Math.max(0.4, 0.012 * K.stageBox(E().pieces).getSize(K.V(0, 0, 0)).length()), 16, 12),
      new THREE.MeshBasicMaterial({ color: COL.dot, depthTest: false, transparent: true, opacity: 0.95 }));
    m.position.copy(p.point).add(p.face.piece.offset); m.renderOrder = 8; R().group.add(m);
    return m;
  }

  function sync() {
    if (!L) return;
    var busy = !!E().busy;
    Array.prototype.forEach.call(K.$('asm-blend-body').querySelectorAll('[data-bl-tool]'), function (b) { var on = b.getAttribute('data-bl-tool') === prefs.tool; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.disabled = busy; });
    Array.prototype.forEach.call(K.$('asm-blend-body').querySelectorAll('[data-bl-shape]'), function (b) { var on = b.getAttribute('data-bl-shape') === prefs.shape; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.disabled = busy; });
    el('round').hidden = prefs.tool !== 'round';
    el('round').style.display = prefs.tool !== 'round' ? 'none' : '';   // the panel's own display would show it
    el('note').textContent = prefs.tool === 'round'
      ? (L.piece ? K.nameOf(L.piece) + ': ' + L.lines.filter(function (_, i) { return shown(i); }).length + ' edges - white outside, orange inside corners. Click the ones to blend (' + L.picks.length + ' picked).' : 'Click a piece: its edges are drawn on it.')
      : (L.a ? 'First point down - click the other side of the seam.' : 'Click one side of a groove or seam, then the other.');
    el('apply').disabled = busy || !L.picks.length;
    el('clear').disabled = busy || !L.picks.length;
    el('r').disabled = busy;
    var out = el('readout');
    out.textContent = L.last ? (L.last.ok ? L.last.text : L.last.reason) : ''; out.classList.toggle('is-bad', !!(L.last && !L.last.ok));
  }

  K = NSO_AsmEditor.mode('blend', {
    label: 'Blend',
    title: 'Blend the rough edges: round or fillet the edges you click, or float a seam to a straight edge',
    asPlaced: true,
    panel: panel,
    enter: function () { L = { piece: null, lines: null, world: null, picks: [], hover: -1, a: null, lineObj: null, dotA: null, hoverMark: null, hoverFace: null, last: null }; reset(); },
    leave: function () { if (!L) return; ['lineObj', 'dotA', 'hoverMark'].forEach(function (k) { K.disposeObj(L[k]); }); L = null; },
    restart: function () { if (L) reset(); },
    banner: function () {
      if (prefs.tool === 'float') return L && L.a ? ['2', 'Click the other side of the seam', 'filled to a straight edge resting on the high spots'] : ['1', 'Click one side of a groove or seam', 'Float: then the other side'];
      return L && L.piece ? ['2', 'Click the edges to blend', 'white: outside edges, rounded · orange: inside corners, filleted · then Blend them'] : ['1', 'Click a piece', 'its sharp edges are drawn on it'];
    },
    hover: function (hit, e) {
      if (!L) return;
      if (prefs.tool === 'round' && L.piece) {
        var i = lineAt(e);
        if (i !== L.hover) { L.hover = i; drawLines(); }
        R().dom.style.cursor = i >= 0 ? 'pointer' : (hit ? 'crosshair' : '');
        return;
      }
      if (prefs.tool === 'float') {
        R().dom.style.cursor = hit ? 'crosshair' : '';
        if (hit && L.hoverFace !== hit.face) { K.disposeObj(L.hoverMark); L.hoverMark = K.markFor(hit.face, COL.hover, 0.3); L.hoverFace = hit.face; }
        if (!hit) { K.disposeObj(L.hoverMark); L.hoverMark = null; L.hoverFace = null; }
        return;
      }
      R().dom.style.cursor = hit ? 'pointer' : '';
    },
    clearHover: function () { if (L) { K.disposeObj(L.hoverMark); L.hoverMark = null; L.hoverFace = null; } },
    click: function (hit, e) {
      if (!L || E().busy) return;
      if (prefs.tool === 'round') {
        if (L.piece) {
          var i = lineAt(e);
          if (i >= 0) { var at = L.picks.indexOf(i); if (at >= 0) L.picks.splice(at, 1); else L.picks.push(i); drawLines(); K.syncPanel(); return; }
        }
        if (hit) { setPiece(hit.piece); K.syncPanel(); }
        return;
      }
      if (!hit) return;
      var p = { point: hit.point.clone(), face: hit.face };
      if (!L.a) { L.a = p; L.dotA = dot(p); K.syncPanel(); return; }
      var a = L.a; L.a = null; K.disposeObj(L.dotA); L.dotA = null;
      floatSeam(a, p);
    },
    escape: function () {
      if (!L) return false;
      if (L.a) { L.a = null; K.disposeObj(L.dotA); L.dotA = null; K.syncPanel(); return true; }
      if (L.picks.length) { L.picks = []; drawLines(); K.syncPanel(); return true; }
      if (L.piece) { reset(); return true; }
      return false;
    },
    sync: sync,
    info: function () {
      if (!L) return null;
      return { tool: prefs.tool, piece: L.piece ? L.piece.id : null, lines: L.lines ? L.lines.map(function (ln, i) { return { id: i, convex: ln.convex, len: ln.len, p0: L.world[i][0].toArray(), p1: L.world[i][1].toArray() }; }) : null,
        picks: L.picks.slice(), a: L.a ? L.a.point.toArray() : null, last: L.last };
    },
    /* for the checks: pick edges by id, as clicks would */
    pick: function (ids) { if (L && L.piece) { L.picks = ids.slice(); drawLines(); K.syncPanel(); } }
  });

  function bind() {
    var b = document.getElementById('btn-draw-blend');
    if (b) b.addEventListener('click', function () { if (typeof NSO_connectShut === 'function') NSO_connectShut(); NSO_AsmEditor.open('blend'); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
