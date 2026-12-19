/* ============================================================
   Draw > Bridge two walls - click two points, the corner between them filled. docs/DRAW.md.
   After app-asm-editor.js (whose stage it borrows as a SOLO mode, as Draw > Connect does), nso_sketch.js
   (NSO_Sketch.bridge, regionAt, extrude), nso_slicer.js (the cut) and app-connect.js (NSO_connectCommit).

   WHY IT EXISTS. The owner merged two pipe clips into a straddle and wanted the edges run into each other's side,
   as one unit - "less of a draw, more of a click two points, snap a ribbon in, and fill the middle". The Draw
   editor sees a piece from above only, and a corner between two walls of an upright piece cannot be drawn there.

   THE STAGE shows the plate's pieces as they stand.
     1  Click a point on one wall.
     2  Click a point on the other wall (the same piece, or another).
     3  The bridge stands between them as a GHOST:
          Fill the corner  everything between the straight line from the first point to the second and the
                           walls - a gusset, a fillet, the corner filled solid;
          Ribbon           a web of Thickness behind that line (the fill, where the corner is shallower).
        run through the depth the two walls share (Front / Back inset shorten it), grown Bite into the walls.
     4  Weld it in. One Undo.

   HOW. The two points and the two walls' normals give the bridge's plane: its normal is the direction both walls
   run along (n1 x n2; for two walls facing each other across a gap, n1 x (B - A)). The piece is cut in that plane
   half way between the two points (NSO_Slicer.sliceMesh); the cut is a flat drawing, and the corner on it is
   NSO_Sketch.bridge - a Fill area closed by a guide from one point to the other: the edge on the walls exact,
   bite into them, the face from point to point flat and stood FLUSH_GAP past the line. That outline is stood up
   through the depth (ending flush with the walls' end faces) and carried back to the plate. A bite deeper than the
   walls' edge rounds fills those rounds where the bridge meets them, so its ends run on as one face with the walls.

   PAINT SCOPE: WHOLE-PIECE on every piece it welds (a boolean replaces every triangle); a painted one is refused.
   ============================================================ */
(function () {
  'use strict';
  if (typeof NSO_AsmEditor === 'undefined' || !NSO_AsmEditor.mode || typeof NSO_Sketch === 'undefined') return;
  var SK = NSO_Sketch;
  var COL = { pick: 0xfacc15, wall: 0xfb923c, ghost: 0x4ade80 };
  var L = null, K;
  var prefs = { mode: 'fill', thickness: 1.2, bite: 0.1, front: 0, back: 0, depth: 'full' };

  function R() { return K.stage(); }
  function E() { return K.session(); }
  function el(id) { return K.$('dg-' + id); }
  function f2(x) { return (Math.round(x * 100) / 100).toFixed(2); }
  function num(id, d) { var v = parseFloat(el(id).value); return isFinite(v) ? v : d; }

  /* ---------------------------------------------------------------- the panel */

  function panel(body) {
    var h = K.h;
    function field(id, label, title, attrs) {
      var a = { type: 'number', id: 'dg-' + id, step: '0.1', inputmode: 'decimal', 'aria-label': title };
      for (var k in (attrs || {})) a[k] = attrs[k];
      return h('label', { cls: 'asm-il-field', title: title }, [h('span', { text: label }), h('input', a)]);
    }
    [
      h('button', { type: 'button', cls: 'asm-chip asm-chip-target', id: 'dg-chip-a', title: 'The first point. Click to start again.' }, [
        h('span', { cls: 'asm-chip-n', text: '1' }), h('span', { cls: 'asm-chip-text', id: 'dg-chip-a-text', text: 'Click a point on one wall' })]),
      h('button', { type: 'button', cls: 'asm-chip asm-chip-target', id: 'dg-chip-b', title: 'The second point. Click to pick it again.' }, [
        h('span', { cls: 'asm-chip-n', text: '2' }), h('span', { cls: 'asm-chip-text', id: 'dg-chip-b-text', text: 'Click a point on the other wall' })]),
      h('div', { cls: 'asm-ed-adjust', id: 'dg-set' }, [
        h('div', { cls: 'asm-ed-label', text: 'Between the two points' }),
        h('div', { cls: 'asm-il-seg', role: 'group', 'aria-label': 'Bridge' }, [
          h('button', { type: 'button', cls: 'asm-il-opt', id: 'dg-mode-fill', 'data-dg-mode': 'fill', text: 'Fill the corner', title: 'Everything between the line from point to point and the walls, filled solid: a gusset' }),
          h('button', { type: 'button', cls: 'asm-il-opt', id: 'dg-mode-ribbon', 'data-dg-mode': 'ribbon', text: 'Ribbon', title: 'A web of Thickness behind the line from point to point' })
        ]),
        h('div', { cls: 'asm-ed-label', text: 'Through' }),
        h('div', { cls: 'asm-il-seg', role: 'group', 'aria-label': 'Depth' }, [
          h('button', { type: 'button', cls: 'asm-il-opt', id: 'dg-depth-full', 'data-dg-depth': 'full', text: 'The full thickness', title: 'Front to back of the piece where the bridge is - flush with its faces, past rounded edges' }),
          h('button', { type: 'button', cls: 'asm-il-opt', id: 'dg-depth-faces', 'data-dg-depth': 'faces', text: 'The flat faces', title: 'Only as far as both picked walls run flat - stopping short of rounded edges' })
        ]),
        h('div', { cls: 'asm-il-grid' }, [
          field('thickness', 'Thickness', 'The ribbon\'s thickness, behind the line, mm', { min: '0.2' }),
          field('bite', 'Bite', 'How far it reaches into the walls, mm. Some is needed: a bridge that only touches a wall cannot be welded to it. Past the walls\' rounded edges (1.2 for 1 mm rounds) and its ends run on flush with them', { min: '0.02', step: '0.05' }),
          field('front', 'Front inset', 'Start this far in from the front end of the depth the two walls share, mm', { min: '0' }),
          field('back', 'Back inset', 'Stop this far in from its back end, mm', { min: '0' })
        ]),
        h('p', { cls: 'asm-ed-readout', id: 'dg-readout', 'aria-live': 'polite' }),
        h('div', { cls: 'asm-ed-row' }, [h('button', { type: 'button', cls: 'btn btn-primary', id: 'dg-apply', text: 'Weld it in', title: 'Weld the bridge the ghost shows into the piece. One Undo.' })])
      ])
    ].forEach(function (x) { body.appendChild(x); });
    el('chip-a').addEventListener('click', function () { if (L && !E().busy) { toStart(); K.syncPanel(); } });
    el('chip-b').addEventListener('click', function () { if (L && L.a && !E().busy) { L.b = null; L.step = 'b'; redraw(); K.syncPanel(); } });
    Array.prototype.forEach.call(body.querySelectorAll('[data-dg-mode]'), function (b) {
      b.addEventListener('click', function () { if (E() && !E().busy) { prefs.mode = b.getAttribute('data-dg-mode'); changed(); } });
    });
    Array.prototype.forEach.call(body.querySelectorAll('[data-dg-depth]'), function (b) {
      b.addEventListener('click', function () { if (E() && !E().busy) { prefs.depth = b.getAttribute('data-dg-depth'); changed(); } });
    });
    ['thickness', 'bite', 'front', 'back'].forEach(function (k) {
      el(k).value = String(prefs[k]);
      el(k).addEventListener('change', function () { var v = num(k, prefs[k]); if (v >= 0) prefs[k] = v; changed(); });
    });
    el('apply').addEventListener('click', apply);
  }

  /* ---------------------------------------------------------------- the plan */

  function plan() {
    if (!L || !L.a || !L.b) return { ok: false, reason: 'pick two points' };
    var A = L.a.point, B = L.b.point, nA = L.a.face.n, nB = L.b.face.n, V = K.V;
    var AB = B.clone().sub(A);
    if (AB.length() < 0.2) return { ok: false, reason: 'the two points are too close together' };
    /* the direction both walls run along: the bridge's depth */
    var axis = nA.clone().cross(nB);
    if (axis.length() < 0.2) axis = nA.clone().cross(AB.clone().normalize());
    if (axis.length() < 1e-3) return { ok: false, reason: 'those two walls do not make a corner or a gap the bridge can run along - pick points on two walls that meet, or face each other' };
    axis.normalize();
    var e1 = AB.clone().addScaledVector(axis, -AB.dot(axis));
    if (e1.length() < 0.2) return { ok: false, reason: 'the second point is straight along the wall from the first - pick it on the other wall' };
    e1.normalize();
    var e2 = axis.clone().cross(e1), o = A;
    function to2(p) { var d = p.clone().sub(o); return [d.dot(e1), d.dot(e2), d.dot(axis)]; }
    /* the pieces it may join, cut in the plane half way between the two points */
    var pieces = [L.a.face.piece];
    if (L.b.face.piece !== L.a.face.piece) pieces.push(L.b.face.piece);
    var zc = to2(B)[2] / 2, frameSoup = [];
    pieces.forEach(function (pc) {
      var s = pc.soup;
      for (var i = 0; i < s.length; i += 3) { var q = to2(V(s[i], s[i + 1], s[i + 2])); frameSoup.push(q[0], q[1], q[2]); }
    });
    if (typeof NSO_Slicer === 'undefined' || !NSO_Slicer.sliceMesh) return { ok: false, reason: 'the slicer (nso_slicer.js) did not load' };
    var sec = NSO_Slicer.sliceMesh(new Float32Array(frameSoup), [{ sliceZ: zc }]).sections[0];
    var loops = ((sec && sec.loops) || []).filter(function (Lp) { return Lp.length >= 3; }).map(function (Lp) { return Lp.map(function (p) { return [p[0], p[1]]; }); });
    if (!loops.length) return { ok: false, reason: 'the cut between the two points found nothing to fill against' };
    var a2 = to2(A), b2 = to2(B);
    var br = SK.bridge(loops, [a2[0], a2[1]], [b2[0], b2[1]], { mode: prefs.mode, thickness: prefs.thickness, bite: prefs.bite });
    if (!br.ok) return { ok: false, reason: br.reason };
    /* the depth: where the two walls both run, shortened by the insets; flush with the ends the walls reach */
    function span(face) { var lo = Infinity, hi = -Infinity; face.pts.forEach(function (p) { var z = p.clone().sub(o).dot(axis); if (z < lo) lo = z; if (z > hi) hi = z; }); return [lo, hi]; }
    var sa = span(L.a.face), sb = span(L.b.face), z0 = Math.max(sa[0], sb[0]), z1 = Math.min(sa[1], sb[1]);
    if (!(z1 - z0 > 0.1)) return { ok: false, reason: 'the two walls do not run alongside each other - there is no depth they share' };
    if (prefs.depth === 'full') {
      /* the full thickness: as far as BOTH walls run front to back, each read off the piece itself near its own point
         (its vertices within a couple of millimetres of the point, across the cut) - out to the faces past any rounded
         edge (the owner's clips: edges rounded 1 mm, the flat faces 8 of the 10), but no further than the shallower
         wall (the lower clip is 22 deep, the upper 10: the bridge is 10) */
      var reachA = reach(a2), reachB = reach(b2);
      if (reachA && reachB) { var lo2 = Math.max(reachA[0], reachB[0]), hi2 = Math.min(reachA[1], reachB[1]); if (hi2 - lo2 > 0.1) { z0 = Math.min(z0, lo2); z1 = Math.max(z1, hi2); } }
    }
    /* a wall built of long triangles has few corners near any point: look a little wider until it shows its depth */
    function reach(p2) {
      var radii = [1.5, 3, 6];
      for (var k = 0; k < radii.length; k++) {
        var r = Math.max(radii[k], prefs.bite + 1), lo3 = Infinity, hi3 = -Infinity;
        frameSoupPts(frameSoup, function (x, y, z) { if (Math.hypot(x - p2[0], y - p2[1]) <= r) { if (z < lo3) lo3 = z; if (z > hi3) hi3 = z; } });
        if (hi3 - lo3 > 0.1) return [lo3, hi3];
      }
      return null;
    }
    /* the ends stop ON the walls' end faces, flush, not 0.02 past them: a 0.02 lip reads as an edge, and Blend's Round
       edges cut a groove along it (the owner's straddle: "overcooked the rounding without aligning the outside walls").
       The union takes the coplanar ends cleanly (both sides of the straddle: mesh check PASS). */
    var g = 0;
    var from = prefs.front > 0 ? z0 + prefs.front : z0 - g, to = prefs.back > 0 ? z1 - prefs.back : z1 + g;
    if (!(to - from > 0.1)) return { ok: false, reason: 'the insets leave no depth' };
    var ex = SK.extrude([br.pts], from, to);
    if (!ex.ok) return { ok: false, reason: ex.reason };
    var s0 = ex.soup, w = new Float32Array(s0.length), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (var i = 0; i < s0.length; i += 3) {
      for (var k = 0; k < 3; k++) {
        var vk = o.getComponent(k) + e1.getComponent(k) * s0[i] + e2.getComponent(k) * s0[i + 1] + axis.getComponent(k) * s0[i + 2];
        w[i + k] = vk; if (vk < lo[k]) lo[k] = vk; if (vk > hi[k]) hi[k] = vk;
      }
    }
    return { ok: true, soup: w, pieces: pieces, area: br.area, depth: to - from, mode: prefs.mode, volume: ex.volume,
             box: new THREE.Box3(V(lo[0], lo[1], lo[2]), V(hi[0], hi[1], hi[2])), closedGap: br.closedGap };
  }

  function frameSoupPts(fs, fn) { for (var i = 0; i < fs.length; i += 3) fn(fs[i], fs[i + 1], fs[i + 2]); }

  /* ---------------------------------------------------------------- drawing */

  function dot(p, color) {
    var m = new THREE.Mesh(new THREE.SphereGeometry(Math.max(0.4, 0.012 * K.stageBox(E().pieces).getSize(K.V(0, 0, 0)).length()), 16, 12),
      new THREE.MeshBasicMaterial({ color: color, depthTest: false, transparent: true, opacity: 0.95 }));
    m.position.copy(p.point).add(p.face.piece.offset);
    m.renderOrder = 8;
    R().group.add(m);
    return m;
  }
  function redraw() {
    if (!L) return;
    ['ghost', 'markA', 'markB', 'dotA', 'dotB'].forEach(function (k) { K.disposeObj(L[k]); L[k] = null; });
    L.plan = null;
    if (L.a) { L.markA = K.markFor(L.a.face, COL.wall, 0.22); L.dotA = dot(L.a, COL.pick); }
    if (L.b) { L.markB = K.markFor(L.b.face, COL.wall, 0.22); L.dotB = dot(L.b, COL.pick); }
    if (!(L.a && L.b)) return;
    var P = plan();
    L.plan = P;
    if (!P.ok) return;
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P.soup, 3));
    g.computeVertexNormals();
    var grp = new THREE.Group();
    grp.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: COL.ghost, transparent: true, opacity: 0.7, depthWrite: false, depthTest: false,
      metalness: 0, roughness: 0.6, emissive: COL.ghost, emissiveIntensity: 0.25, side: THREE.DoubleSide })));
    grp.add(new THREE.LineSegments(new THREE.EdgesGeometry(g, 30), new THREE.LineBasicMaterial({ color: 0xf8fafc, transparent: true, opacity: 0.6, depthTest: false })));
    grp.position.copy(L.a.face.piece.offset);
    grp.renderOrder = 5;
    R().group.add(grp);
    L.ghost = grp;
  }

  function toStart() {
    L.a = null; L.b = null; L.step = 'a'; L.plan = null;
    K.disposeObj(L.hoverMark); L.hoverMark = null; L.hoverFace = null;
    redraw();
  }
  function changed() { if (!L) return; redraw(); K.syncPanel(); }

  function sync() {
    if (!L) return;
    var busy = !!E().busy, set = !!(L.a && L.b), P = L.plan;
    el('chip-a-text').textContent = L.a ? K.nameOf(L.a.face.piece) + ' · ' + K.faceWord(L.a.face) : 'Click a point on one wall';
    el('chip-b-text').textContent = L.b ? K.nameOf(L.b.face.piece) + ' · ' + K.faceWord(L.b.face) : 'Click a point on the other wall';
    el('chip-a').classList.toggle('is-set', !!L.a); el('chip-a').classList.toggle('is-now', L.step === 'a');
    el('chip-b').classList.toggle('is-set', !!L.b); el('chip-b').classList.toggle('is-now', L.step === 'b');
    Array.prototype.forEach.call(el('set').querySelectorAll('[data-dg-depth]'), function (b) {
      var on = b.getAttribute('data-dg-depth') === prefs.depth; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.disabled = busy;
    });
    Array.prototype.forEach.call(el('set').querySelectorAll('[data-dg-mode]'), function (b) {
      var on = b.getAttribute('data-dg-mode') === prefs.mode; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.disabled = busy;
    });
    el('thickness').disabled = busy || prefs.mode !== 'ribbon';
    ['bite', 'front', 'back'].forEach(function (k) { el(k).disabled = busy; });
    var out = el('readout');
    if (!set) { out.textContent = ''; out.classList.remove('is-bad'); }
    else if (!P || !P.ok) { out.textContent = (P && P.reason) || ''; out.classList.add('is-bad'); }
    else {
      out.classList.remove('is-bad');
      out.textContent = (P.mode === 'ribbon' ? 'Ribbon ' + f2(prefs.thickness) + ' mm thick' : 'The corner filled') + ': ' + f2(P.area) + ' mm² across, ' + f2(P.depth) + ' mm deep, ' + f2(prefs.bite) + ' mm into the walls' +
        (P.pieces.length > 1 ? ' · joins ' + P.pieces.map(function (p) { return K.nameOf(p); }).join(' and ') + ' into one' : '') + (P.closedGap ? ' · a gap under ' + f2(P.closedGap) + ' mm closed' : '');
    }
    el('apply').disabled = busy || !(P && P.ok);
  }

  /* ---------------------------------------------------------------- Apply */

  function tidy(soup) {
    if (typeof NSO_Repair === 'undefined' || !NSO_Repair.commit) return { soup: soup, words: '' };
    var r;
    try { r = NSO_Repair.commit(soup, {}); } catch (e) { return { soup: soup, words: '' }; }
    if (!r || !r.ok || !r.report || !r.report.applied || !r.rawTris) return { soup: soup, words: '' };
    var v0 = Math.abs(K.soupVolume(soup)), v1 = Math.abs(K.soupVolume(r.rawTris));
    if (!(Math.abs(v1 - v0) <= 1e-6 * Math.max(1, v0))) return { soup: soup, words: '' };
    var n = 0;
    (r.report.stages || []).forEach(function (st) { if (st.applied && st.name === 'degenerate') n += st.removed || 0; });
    return { soup: r.rawTris, words: n ? 'tidied ' + n + ' zero-area triangle' + (n === 1 ? '' : 's') : 'tidied' };
  }

  async function apply() {
    if (!L || !L.plan || !L.plan.ok || E().busy) return false;
    var S = E(), P = plan();
    if (!P.ok) { K.say(P.reason, true); return false; }
    S.busy = true; K.syncPanel(); K.say('Working…');
    var result;
    try { result = P.pieces.length > 1 ? await weldTwo(P) : await weldOne(P); }
    catch (err) { console.error('[draw-gusset]', err); result = { ok: false, reason: (err && err.message) || String(err) }; }
    if (typeof renderModelList === 'function') renderModelList();
    if (typeof updateUndoBtn === 'function') updateUndoBtn();
    S.busy = false;
    L.last = result;
    if (result.ok) {
      if (typeof setStatus === 'function') setStatus('Draw > Bridge two walls: ' + result.text);
      toStart(); K.buildPieces(); K.frameBox(K.stageBox(S.pieces), true);
    }
    K.syncPanel();
    K.say(result.ok ? result.text + '. Click two more points for the next, or Return.' : 'Nothing changed - ' + result.reason, !result.ok);
    return result.ok;
  }

  async function weldOne(P) {
    var piece = P.pieces[0];
    var w = await K.toolShare(piece, P.soup, 'union', { label: 'Welding the bridge in',
      noJoin: function (name) { return 'the bridge would not be joined to ' + name + ' - give it a little more Bite'; } });
    if (!w.ok) return w;
    var td = tidy(w.soup);
    w.soup = td.soup;
    var r = { ok: false, reason: 'the commit was rejected' };
    await K.asOneStep('Undo: Draw > Bridge two walls reverted', async function () {
      if (K.commitShare(w, 'drawConnectReplace')) r = { ok: true, text: (P.mode === 'ribbon' ? 'ribbon' : 'corner fill') + ' welded into ' + K.nameOf(piece) + (td.words ? ' (' + td.words + ')' : '') };
    });
    return r;
  }

  async function weldTwo(P) {
    if (typeof NSO_unionSoups !== 'function' || typeof NSO_connectCommit !== 'function') return { ok: false, reason: 'the boolean kernel or app-connect.js did not load' };
    var painted = P.pieces.some(function (pc) { var m = state.models.find(function (x) { return x && x.id === pc.id; }); return m && typeof nsoMaskCount === 'function' && nsoMaskCount(m) > 0; });
    if (painted) return { ok: false, reason: 'a piece it joins has painted faces - the boolean replaces every triangle; clear the paint first' };
    var acc = P.soup, vAcc = Math.abs(K.soupVolume(acc));
    for (var i = 0; i < P.pieces.length; i++) {
      var pc = P.pieces[i], s = meshToWorldSoup(pc.placed.mesh), vp = Math.abs(K.soupVolume(s));
      var u = await NSO_unionSoups(s, acc, { label: 'Bridging ' + K.nameOf(pc) });
      if (u.cancelled) return { ok: false, reason: 'stopped' };
      if (!u.ok || !u.soup) return { ok: false, reason: K.nameOf(pc) + ': the union ' + (u.reason ? '- ' + u.reason : 'missed') };
      var vu = Math.abs(K.soupVolume(u.soup));
      if (vu > vp + vAcc - 1e-4) return { ok: false, reason: 'the bridge does not reach into ' + K.nameOf(pc) + ' - give it a little more Bite' };
      acc = u.soup; vAcc = vu;
    }
    var td = tidy(acc);
    acc = td.soup;
    var models = P.pieces.map(function (pc) { return state.models.find(function (x) { return x && x.id === pc.id; }); });
    var names = P.pieces.map(function (pc) { return K.nameOf(pc); });
    var up = new Float32Array(acc.length);
    for (var j = 0; j < acc.length; j += 3) { up[j] = acc[j]; up[j + 1] = -acc[j + 2]; up[j + 2] = acc[j + 1]; }
    var c = NSO_connectCommit(up, models, 'bridge');
    if (!c.ok) return c;
    return { ok: true, text: 'bridge welded - ' + names.join(' and ') + ' are one piece' + (td.words ? ' (' + td.words + ')' : ''), id: c.id };
  }

  /* ---------------------------------------------------------------- the mode */

  K = NSO_AsmEditor.mode('drawgusset', {
    label: 'Bridge',
    /* a tab on the Assemble editor, between Mate and Blend: merge, bridge, blend without leaving the stage */
    title: 'Click a point on one wall and one on another: the corner between them filled, or a ribbon across it',
    asPlaced: true,
    panel: panel,
    enter: function () { L = { step: 'a', a: null, b: null, plan: null, last: null, ghost: null, markA: null, markB: null, dotA: null, dotB: null, hoverMark: null, hoverFace: null }; toStart(); },
    leave: function () { if (!L) return; ['ghost', 'markA', 'markB', 'dotA', 'dotB', 'hoverMark'].forEach(function (k) { K.disposeObj(L[k]); }); L = null; },
    restart: function () { if (L) toStart(); },
    banner: function () {
      if (!L || L.step === 'a') return ['1', 'Click a point on one wall', 'where the bridge starts - the corner between two walls, or across a gap'];
      if (L.step === 'b') return ['2', 'Click a point on the other wall', 'the same piece, or another'];
      return ['3', 'Fill the corner, or a ribbon', 'the green ghost is what Weld it in adds · Escape picks the second point again'];
    },
    hover: function (hit) {
      if (!L) return;
      if (L.step === 'set' || !hit) { K.disposeObj(L.hoverMark); L.hoverMark = null; L.hoverFace = null; R().dom.style.cursor = hit ? 'pointer' : ''; return; }
      R().dom.style.cursor = 'crosshair';
      if (L.hoverFace !== hit.face) { K.disposeObj(L.hoverMark); L.hoverMark = K.markFor(hit.face, COL.wall, 0.45); L.hoverFace = hit.face; }
    },
    clearHover: function () { if (L) { K.disposeObj(L.hoverMark); L.hoverMark = null; L.hoverFace = null; } },
    click: function (hit) {
      if (!L || !hit) return;
      K.disposeObj(L.hoverMark); L.hoverMark = null; L.hoverFace = null;
      var p = { point: hit.point.clone(), face: hit.face };
      if (L.step === 'a') { L.a = p; L.step = 'b'; }
      else if (L.step === 'b') { L.b = p; L.step = 'set'; }
      else { L.b = p; }                                               // a third click moves the second point
      redraw();
      if (L.step === 'set') K.frameBox(viewBox(), true);
      K.syncPanel();
    },
    escape: function () {
      if (!L || L.step === 'a') return false;
      if (L.step === 'set') { L.b = null; L.step = 'b'; } else toStart();
      redraw(); K.syncPanel();
      return true;
    },
    sync: sync,
    view: function () { return viewBox(); },
    info: function () {
      if (!L) return null;
      var P = L.plan;
      return { step: L.step, mode: prefs.mode, depthMode: prefs.depth, a: L.a ? { id: L.a.face.piece.id, point: L.a.point.toArray(), n: L.a.face.n.toArray() } : null,
        b: L.b ? { id: L.b.face.piece.id, point: L.b.point.toArray(), n: L.b.face.n.toArray() } : null,
        plan: P ? (P.ok ? { area: P.area, depth: P.depth, volume: P.volume, pieces: P.pieces.map(function (p) { return p.id; }), box: { min: P.box.min.toArray(), max: P.box.max.toArray() }, ghost: !!L.ghost } : { error: P.reason }) : null,
        last: L.last };
    }
  });
  function viewBox() {
    var b = K.stageBox(E().pieces);
    return b;
  }

  function bind() {
    var b = document.getElementById('btn-draw-gusset');
    if (b) b.addEventListener('click', function () {
      if (typeof NSO_connectShut === 'function') NSO_connectShut();
      NSO_AsmEditor.open('drawgusset');
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
