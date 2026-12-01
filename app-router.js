/* ============================================================
   Router - the card. (The geometry is nso_router.js; the bits are nso_router_bits.js.)
   docs/ROUTER.md.

   Pick a bit, click a flat face of the selected piece, click the face's edges the bit runs
   along, set the depth: the cut previews on the piece (the cutter a translucent orange ghost),
   and Apply makes it - one Undo step.

   Every cut is an OPERATION kept with the piece, in the order they were made (the list at the
   bottom of the card). Click one to edit it - another bit, another depth - and Apply rebuilds the
   piece from the mesh the Router started from, through every operation in order. ● parks one,
   ↑ ↓ reorder, ✕ removes; each of those is one Undo step too.

   Like the Lathe, a preview never touches the piece: the placed mesh wears a throwaway geometry
   and the original goes back when the preview ends (Escape, Cancel, or shutting the card).
   ============================================================ */
(function () {
  'use strict';
  if (typeof document === 'undefined' || typeof NSO_routerBuild !== 'function') return;

  function $(id) { return document.getElementById(id); }
  function say(msg, bad) { if (typeof setStatus === 'function') setStatus(msg, !!bad); }

  /* ------------------------------------------------------------ state
     S      the piece on the Router: { modelId, base, ops, soup } - soup is the mesh the Router
            last saw on the piece; base is the mesh it started from; ops the committed list
     D      the cut being made or edited: { mode: 'new' | 'edit', index, bit, depth, face, picked }
     LIVE   the preview on the piece */
  var S = null, D = null, LIVE = null, busy = false, seq = 0;
  var lastBuild = null;                // the committed ops' per-op states (the list's dots)
  var prefs = { bit: 'roundover-r4' };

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
  function painted(m) { return (typeof nsoMaskCount === 'function') ? nsoMaskCount(m) : 0; }
  function menuEl() { return $('menu-router'); }
  function menuOpen() {
    for (var d = menuEl(); d; d = d.parentElement && d.parentElement.closest('details')) if (!d.open) return false;
    return !!menuEl();
  }
  function readout(text, bad) {
    var el = $('router-readout');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('carve-bad', !!bad);
  }
  function wake() { if (typeof nsoWakeRender === 'function') nsoWakeRender(300); }

  /* ------------------------------------------------------------ the piece on the Router
     The ops are kept against the triangles they made (NSO_routerMemoOf), so Undo, which puts an
     older soup back by reference, brings that soup's ops back with it. Anything else that changes
     the piece makes a soup with no memo: the Router starts again from it. */
  function adopt(m) {
    var memo = NSO_routerMemoOf(m.rawTris);
    S = memo ? { modelId: m.id, base: memo.base, ops: NSO_routerCloneOps(memo.ops), soup: m.rawTris }
             : { modelId: m.id, base: m.rawTris, ops: [], soup: m.rawTris };
    m.routerOps = S.ops;
    lastBuild = null;
    if (S.ops.length) rebuildStates();
  }

  function sync() {
    var a = active();
    if (!a || !a.rawTris || !a.rawTris.length) {
      if (S) { endPreview(); clearOverlay(); }
      S = null; D = null;
      return false;
    }
    if (!S || S.modelId !== a.id || S.soup !== a.rawTris) {
      var same = S && S.modelId === a.id;
      endPreview(); clearOverlay();
      adopt(a);
      if (!same || (D && D.mode === 'edit')) D = null;
      else if (D) { D.face = null; D.picked = {}; }
      paint();
      return true;
    }
    return true;
  }

  /* the dots on the list: what each committed op does now (async; the kernel) */
  function rebuildStates() {
    var my = ++seq, s0 = S;
    NSO_routerBuild(S.base, S.ops).then(function (b) {
      if (S !== s0 || my !== seq) return;
      lastBuild = b; paintList();
    });
  }

  /* ------------------------------------------------------------ raw frame <-> the mesh's own
     The placed mesh is rawResultToDisplayGeometry(rawTris): raw (x, y, z) Z-up -> (x, z, -y), less an
     offset. The offset is read off the geometry itself (vertex 0, checked at a second vertex), and
     falls back to the box centre the app centres on. */
  function offsetOf(m, geo) {
    var raw = m.rawTris, pos = geo && geo.attributes && geo.attributes.position && geo.attributes.position.array;
    if (pos && pos.length === raw.length && raw.length >= 9) {
      var off = [raw[0] - pos[0], raw[2] - pos[1], -raw[1] - pos[2]];
      var k = Math.floor(raw.length / 6) * 3;
      if (Math.abs(raw[k] - off[0] - pos[k]) < 1e-3 && Math.abs(raw[k + 2] - off[1] - pos[k + 1]) < 1e-3 && Math.abs(-raw[k + 1] - off[2] - pos[k + 2]) < 1e-3) return off;
    }
    var co = typeof computeCenterOffsetFromRaw === 'function' ? computeCenterOffsetFromRaw(raw) : { x: 0, y: 0, z: 0 };
    return [co.x, co.y, co.z];
  }
  function toLocal(p, off) { return new THREE.Vector3(p[0] - off[0], p[2] - off[1], -p[1] - off[2]); }
  function toRaw(v, off) { return [v.x + off[0], -(v.z + off[2]), v.y + off[1]]; }

  /* ------------------------------------------------------------ the cut being made */
  function newDraft() {
    var b = NSO_routerBit(prefs.bit) || NSO_routerBits()[0];
    return { mode: 'new', index: -1, bit: b.id, depth: b.depth || 2, face: null, picked: {} };
  }
  function draftOp() {
    if (!D) return null;
    if (D.mode === 'edit') {
      var o = NSO_routerCloneOps(S.ops)[D.index];
      if (!o) return null;
      if (o.bit !== D.bit) { o.bit = D.bit; o.bitDef = null; o = NSO_routerNewOp(o); }
      o.depth = D.depth;
      return o;
    }
    if (!D.face || !Object.keys(D.picked).length) return null;
    var f = D.face.face;
    return NSO_routerNewOp({ bit: D.bit, depth: D.depth,
      target: { kind: 'face', origin: f.frame.origin, n: f.frame.n, u: f.frame.u, v: f.frame.v },
      path: NSO_routerEdgePath(f, Object.keys(D.picked)) });
  }
  function opsWithDraft() {
    var op = draftOp();
    if (!op) return null;
    var ops = NSO_routerCloneOps(S.ops);
    if (D.mode === 'edit') ops[D.index] = op; else ops.push(op);
    return NSO_routerCloneOps(ops);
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
    if (L.ghost) { if (L.ghost.parent) L.ghost.parent.remove(L.ghost); L.ghost.geometry.dispose(); L.ghost.material.dispose(); }
    wake();
  }

  function showPreview(m, soup, cutter) {
    var e = entryOf(m);
    if (!e || !e.mesh || typeof rawResultToDisplayGeometry !== 'function') return;
    if (LIVE && LIVE.mesh !== e.mesh) endPreview();
    if (!LIVE) LIVE = { mesh: e.mesh, entry: e, origGeo: e.mesh.geometry, geo: null, ghost: null };
    var off = offsetOf(m, LIVE.origGeo);
    var geo = rawResultToDisplayGeometry(soup, { x: off[0], y: off[1], z: off[2] });
    geo.computeBoundingSphere();
    var old = LIVE.geo;
    LIVE.mesh.geometry = geo; LIVE.geo = geo;
    if (old) old.dispose();
    if (LIVE.ghost) { LIVE.mesh.remove(LIVE.ghost); LIVE.ghost.geometry.dispose(); LIVE.ghost.material.dispose(); LIVE.ghost = null; }
    if (cutter) {
      var g2 = rawResultToDisplayGeometry(cutter, { x: off[0], y: off[1], z: off[2] });
      var gh = new THREE.Mesh(g2, new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.28, depthWrite: false }));
      gh.raycast = function () {}; gh.renderOrder = 20; gh.name = 'routerCutter';
      LIVE.mesh.add(gh); LIVE.ghost = gh;
    }
    if (typeof refreshOutline === 'function') refreshOutline(e);
    wake();
  }

  var pvTimer = null, pvSeq = 0;
  function preview() {
    clearTimeout(pvTimer);
    pvTimer = setTimeout(runPreview, 60);
  }
  function runPreview() {
    if (!S || !D || busy) return Promise.resolve(null);
    var m = model(), ops = opsWithDraft(), op = draftOp();
    if (!m || !ops) { endPreview(); paint(); return Promise.resolve(null); }
    var my = ++pvSeq;
    readout('Working out the cut…', false);
    return Promise.all([NSO_routerBuild(S.base, ops), NSO_routerCutterSoup(op)]).then(function (r) {
      if (my !== pvSeq || !D || !S) return null;
      var b = r[0], c = r[1], idx = D.mode === 'edit' ? D.index : ops.length - 1, st = b.per[idx] || {};
      D.last = b;
      showPreview(m, b.soup, c && c.ok ? c.soup : null);
      var line = 'Preview - ' + NSO_routerDescribe(op);
      if (st.state === 'ok') line += ': removes ' + st.removed.toFixed(1) + ' mm³' + (st.note ? ' (' + st.note + ')' : '') + '. ' + (D.mode === 'edit' ? 'Apply to update it.' : 'Apply to cut it.');
      else if (st.state === 'idle') line += ': reaches no material.';
      else line += ': ' + (st.note || 'cannot be cut');
      var others = b.notes.filter(function (n, i) { return i !== idx; });
      readout(line, st.state !== 'ok');
      if (others.length && st.state === 'ok') readout(line + ' Note: ' + others.join('; '), true);
      paint();
      return b;
    });
  }

  /* ------------------------------------------------------------ commit: one Undo step */
  function commit(ops, line) {
    var m = model();
    if (!S || !m || busy) return Promise.resolve({ ok: false, reason: busy ? 'busy' : 'nothing on the Router' });
    var n = painted(m);
    if (n > 0) {
      var why = 'Router stood down - ' + n + ' painted face(s); a cut rebuilds the surface and keeps none of them. Clear paint first.';
      say(why, true); readout(why, true);
      return Promise.resolve({ ok: false, reason: 'painted' });
    }
    busy = true; paint();
    ops = NSO_routerCloneOps(ops);
    var base = S.base;
    var any = ops.some(function (o) { return o.on !== false; });
    var p = any ? NSO_routerBuild(base, ops) : Promise.resolve({ ok: true, soup: base, per: ops.map(function () { return { state: 'off' }; }), notes: [] });
    return p.then(function (b) {
      busy = false;
      endPreview();
      if (!S || model() !== m) return { ok: false, reason: 'the piece changed' };
      var done = typeof NSO_sculptCommitRaw === 'function' ? NSO_sculptCommitRaw(m, b.soup, 'routerReplace', line) : false;
      if (done === false) { say('The Router could not update the piece - unchanged', true); paint(); return { ok: false, reason: 'commit failed' }; }
      NSO_routerRemember(m.rawTris, base, ops);
      S = { modelId: m.id, base: base, ops: ops, soup: m.rawTris };
      m.routerOps = S.ops;
      lastBuild = b;
      D = null;
      if (b.notes.length) say(line + ' - ' + b.notes.join('; '), true);
      paint(); drawOverlay();
      return { ok: true, per: b.per, notes: b.notes };
    }, function (err) {
      busy = false; paint();
      var why = (err && err.message) || String(err);
      say('Router: ' + why, true);
      return { ok: false, reason: why };
    });
  }

  function apply() {
    if (!D) return Promise.resolve({ ok: false, reason: 'nothing to apply' });
    var ops = opsWithDraft();
    if (!ops) return Promise.resolve({ ok: false, reason: 'pick a face and an edge first' });
    var op = draftOp();
    var line = (D.mode === 'edit' ? 'Router - updated: ' : 'Router - cut: ') + NSO_routerDescribe(op);
    var keep = { bit: D.bit, depth: D.depth };
    return commit(ops, line).then(function (r) {
      if (r.ok) { D = newDraft(); D.bit = keep.bit; D.depth = keep.depth; paint(); drawOverlay(); readout('Done. Click a face for the next cut, or a cut in the list to edit it.', false); }
      return r;
    });
  }

  function listAct(act, i) {
    if (!S || busy) return;
    var ops = NSO_routerCloneOps(S.ops), op = ops[i];
    if (!op) return;
    var what;
    if (act === 'toggle') { op.on = op.on === false; what = (op.on ? 'back on: ' : 'parked: ') + NSO_routerDescribe(op); }
    else if (act === 'up' && i > 0) { ops.splice(i - 1, 0, ops.splice(i, 1)[0]); what = 'moved earlier: ' + NSO_routerDescribe(op); }
    else if (act === 'down' && i < ops.length - 1) { ops.splice(i + 1, 0, ops.splice(i, 1)[0]); what = 'moved later: ' + NSO_routerDescribe(op); }
    else if (act === 'del') { ops.splice(i, 1); what = 'removed: ' + NSO_routerDescribe(op); }
    else return;
    if (D && D.mode === 'edit') D = null;
    endPreview();
    return commit(ops, 'Router - ' + what);
  }

  /* ------------------------------------------------------------ the face and its edges on the piece */
  var OV = null;     // { group, mesh, sides: [{ key, a, b }] }  a/b in world space
  function clearOverlay() {
    if (!OV) return;
    if (OV.group.parent) OV.group.parent.remove(OV.group);
    OV.group.traverse(function (o) { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    OV = null;
    wake();
  }

  function drawOverlay() {
    clearOverlay();
    if (!menuOpen() || !S || !D || !D.face || typeof THREE === 'undefined') return;
    var m = model(), e = entryOf(m);
    if (!m || !e || !e.mesh) return;
    var f = D.face.face, off = offsetOf(m, LIVE ? LIVE.origGeo : e.mesh.geometry);
    var group = new THREE.Group();
    group.name = 'routerFace';
    var raw = D.face.soup, pos = [];
    f.tris.forEach(function (t) { for (var k = 0; k < 3; k++) { var o = t * 9 + k * 3; var v = toLocal([raw[o], raw[o + 1], raw[o + 2]], off); pos.push(v.x, v.y, v.z); } });
    var fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    var fm = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.18, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide }));
    fm.raycast = function () {}; fm.renderOrder = 18;
    group.add(fm);
    var O = f.frame.origin, U = f.frame.u, V = f.frame.v, nl = toLocal(f.frame.n, [0, 0, 0]).normalize();
    function at(p) { return toLocal([O[0] + U[0] * p[0] + V[0] * p[1], O[1] + U[1] * p[0] + V[1] * p[1], O[2] + U[2] * p[0] + V[2] * p[1]], off).addScaledVector(nl, 0.02); }
    if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
    var rad = Math.max(0.12, 0.006 * ((m.geometry.boundingSphere && m.geometry.boundingSphere.radius) || 20));
    var sides = [];
    f.loops.forEach(function (L, li) {
      L.pts.forEach(function (p, si) {
        var key = li + ':' + si, a = at(p), b = at(L.pts[(si + 1) % L.pts.length]), on = !!D.picked[key];
        var lg = new THREE.BufferGeometry().setFromPoints([a, b]);
        var ln = new THREE.Line(lg, new THREE.LineBasicMaterial({ color: on ? 0xf97316 : 0xf8fafc, depthTest: false, transparent: true, opacity: on ? 1 : 0.85 }));
        ln.renderOrder = 31; ln.raycast = function () {};
        group.add(ln);
        if (on) {
          var dir = b.clone().sub(a), len = dir.length();
          if (len > 1e-6) {
            var cyl = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, len, 8, 1),
              new THREE.MeshBasicMaterial({ color: 0xf97316, depthTest: false, transparent: true, opacity: 0.95 }));
            cyl.position.copy(a).addScaledVector(dir, 0.5);
            cyl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
            cyl.renderOrder = 32; cyl.raycast = function () {};
            group.add(cyl);
          }
        }
        sides.push({ key: key, a: a, b: b });
      });
    });
    e.mesh.add(group);
    OV = { group: group, mesh: e.mesh, sides: sides };
    wake();
  }

  /* ------------------------------------------------------------ clicks on the piece */
  function cv() { return (typeof state !== 'undefined' && state && state.renderer) ? state.renderer.domElement : null; }
  function toScreen(local, mesh) {
    var r = cv().getBoundingClientRect(), p = mesh.localToWorld(local.clone()).project(state.camera);
    return { x: r.left + (p.x * 0.5 + 0.5) * r.width, y: r.top + (-p.y * 0.5 + 0.5) * r.height };
  }
  function segDist(px, py, a, b) {
    var dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
    var t = L2 > 0 ? Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / L2)) : 0;
    return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
  }
  function sideNear(ev) {
    if (!OV) return null;
    var best = null, bd = 9;
    OV.sides.forEach(function (s) {
      var d = segDist(ev.clientX, ev.clientY, toScreen(s.a, OV.mesh), toScreen(s.b, OV.mesh));
      if (d < bd) { bd = d; best = s; }
    });
    return best;
  }
  /* the triangle of the piece (as the Router sees it, not the preview) under the pointer */
  function triUnder(ev) {
    var m = model(), e = entryOf(m);
    if (!m || !e || !e.mesh || !state.camera) return null;
    var geo = LIVE ? LIVE.origGeo : e.mesh.geometry;
    var probe = new THREE.Mesh(geo);
    e.mesh.updateMatrixWorld();
    probe.matrixWorld.copy(e.mesh.matrixWorld);
    probe.matrixAutoUpdate = false;
    var rect = cv().getBoundingClientRect();
    var ndc = new THREE.Vector2(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
    var rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, state.camera);
    var hit = rc.intersectObject(probe, false)[0];
    if (!hit) return null;
    var off = offsetOf(m, geo), p = toRaw(e.mesh.worldToLocal(hit.point.clone()), off), raw = m.rawTris;
    function onTri(t) {
      var o = t * 9, A = [raw[o], raw[o + 1], raw[o + 2]], B = [raw[o + 3], raw[o + 4], raw[o + 5]], C = [raw[o + 6], raw[o + 7], raw[o + 8]];
      var n = NSO_rvCross(NSO_rvSub(B, A), NSO_rvSub(C, A)), L = NSO_rvLen(n);
      if (!(L > 0)) return Infinity;
      return Math.abs(NSO_rvDot(NSO_rvSub(p, A), n)) / L + (inside(A, B, C, n) ? 0 : 1e3);
    }
    function inside(A, B, C, n) {
      var s1 = NSO_rvDot(NSO_rvCross(NSO_rvSub(B, A), NSO_rvSub(p, A)), n), s2 = NSO_rvDot(NSO_rvCross(NSO_rvSub(C, B), NSO_rvSub(p, B)), n), s3 = NSO_rvDot(NSO_rvCross(NSO_rvSub(A, C), NSO_rvSub(p, C)), n);
      var eps = -1e-6 * NSO_rvDot(n, n);
      return s1 >= eps && s2 >= eps && s3 >= eps;
    }
    var t0 = hit.faceIndex;
    if (t0 != null && t0 * 9 < raw.length && onTri(t0) < 1e-2) return t0;
    var best = -1, bd = 1e-2;
    for (var t = 0; t < raw.length / 9; t++) { var d = onTri(t); if (d < bd) { bd = d; best = t; } }
    return best >= 0 ? best : null;
  }

  function pickFace(tri) {
    var m = model();
    if (!S || !m) return { ok: false, reason: 'nothing on the Router' };
    if (!D || D.mode === 'edit') D = newDraft();
    var f = NSO_routerFace(m.rawTris, tri);
    if (!f.ok) {
      D.face = null; D.picked = {};
      endPreview(); clearOverlay();
      readout(f.reason.charAt(0).toUpperCase() + f.reason.slice(1) + '.', true);
      paint();
      return f;
    }
    D.face = { face: f, soup: m.rawTris, tri: tri };
    D.picked = {};
    endPreview();
    drawOverlay();
    var n = 0; f.loops.forEach(function (L) { n += L.pts.length; });
    readout('Face picked (' + n + ' edge' + (n === 1 ? '' : 's') + ', drawn white). Click the edges the bit runs along, or All edges.', false);
    paint();
    return f;
  }

  function toggleSide(key, on) {
    if (!D || !D.face) return;
    if (on === undefined) on = !D.picked[key];
    if (on) D.picked[key] = 1; else delete D.picked[key];
    drawOverlay(); paint();
    if (Object.keys(D.picked).length) preview();
    else { endPreview(); readout('Click the edges the bit runs along, or All edges.', false); }
  }

  var press = null;
  function onDown(ev) {
    press = null;
    if (ev.button !== 0 || !menuOpen() || !S || busy) return;
    if (!sideNear(ev) && triUnder(ev) == null) return;
    press = { x: ev.clientX, y: ev.clientY, t: Date.now() };
  }
  function onUp(ev) {
    var p = press;
    press = null;
    if (!p || ev.button !== 0 || Math.hypot(ev.clientX - p.x, ev.clientY - p.y) > 5) return;
    var s = sideNear(ev);
    if (s && D && D.mode === 'new') { toggleSide(s.key); return; }
    var t = triUnder(ev);
    if (t == null) return;
    if (D && D.mode === 'new' && D.face && D.face.soup === model().rawTris && D.face.face.tris.indexOf(t) >= 0) return;   // the same face
    pickFace(t);
  }

  /* app-core asks before it starts moving a piece: a press on the piece under the Router is ours */
  window.nsoRouterTakesPointer = function (ev) {
    if (!ev || ev.button !== 0 || !menuOpen() || !S || busy) return false;
    var a = active();
    if (!a || a.id !== S.modelId) return false;
    try { return !!sideNear(ev) || triUnder(ev) != null; } catch (e) { return false; }
  };

  /* ------------------------------------------------------------ the card */
  function svgOf(bit) {
    var prof = NSO_routerProfile(bit), H = Math.max(prof[prof.length - 1][0], bit.cutLength || 0);
    var rMax = 0; prof.forEach(function (p) { rMax = Math.max(rMax, p[1]); });
    var top = H * 1.12, shank = Math.min(rMax * 0.55, Math.max(1.5, rMax * 0.35)), Ht = top + H * 0.45;
    var W = 2 * rMax * 1.08, sx = 40 / Math.max(W, Ht * 0.8), sy = 32 / Ht, s = Math.min(sx, sy);
    function X(r) { return (24 + r * s).toFixed(2); }
    function Y(h) { return (36 - h * s).toFixed(2); }
    var right = prof.map(function (p) { return X(p[1]) + ',' + Y(p[0]); });
    var left = prof.slice().reverse().map(function (p) { return X(-p[1]) + ',' + Y(p[0]); });
    var body = 'M' + right.join(' L') + ' L' + X(prof[prof.length - 1][1]) + ',' + Y(top) + ' L' + X(-prof[prof.length - 1][1]) + ',' + Y(top) + ' L' + left.join(' L') + ' Z';
    var sh = 'M' + X(shank) + ',' + Y(top) + ' L' + X(shank) + ',' + Y(Ht) + ' L' + X(-shank) + ',' + Y(Ht) + ' L' + X(-shank) + ',' + Y(top) + ' Z';
    var out = '<svg viewBox="0 0 48 40" width="48" height="40" aria-hidden="true"><path class="rb-shank" d="' + sh + '"/><path class="rb-cut" d="' + body + '"/>';
    if (bit.bearingRadius > 0) {
      var bh = Math.min(H * 0.35, bit.bearingRadius * 0.9);
      out += '<rect class="rb-bear" x="' + X(-bit.bearingRadius) + '" y="' + Y(0) + '" width="' + (2 * bit.bearingRadius * s).toFixed(2) + '" height="' + (bh * s).toFixed(2) + '" rx="1"/>';
    }
    return out + '</svg>';
  }

  function paintBits() {
    var row = $('router-bits');
    if (!row) return;
    var cur = D ? D.bit : prefs.bit;
    if (row.dataset.built !== '1') {
      row.textContent = '';
      NSO_routerBits().forEach(function (b) {
        var btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'router-bit';
        btn.dataset.bit = b.id;
        btn.title = b.name + ' - ' + (b.tip || '');
        btn.setAttribute('aria-label', b.name);
        btn.innerHTML = svgOf(b) + '<span>' + b.name.replace(/[<&]/g, '') + '</span>';
        row.appendChild(btn);
      });
      row.dataset.built = '1';
    }
    Array.prototype.forEach.call(row.querySelectorAll('.router-bit'), function (b) {
      var on = b.dataset.bit === cur;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.disabled = busy;
    });
  }

  function paintDepth() {
    var el = $('rng-router-depth'), out = $('out-router-depth');
    if (!el) return;
    var b = NSO_routerBit(D ? D.bit : prefs.bit);
    var max = b ? Math.min(30, b.cutLength || 10) : 10;
    el.max = String(max);
    var v = D ? D.depth : (b ? b.depth : 2);
    if (held !== el) el.value = String(v);
    if (out) out.textContent = (+el.value).toFixed(1) + ' mm';
    el.disabled = !S || busy;
  }

  function paintList() {
    var list = $('router-list'), cnt = $('router-count');
    if (!list) return;
    var ops = S ? S.ops : [];
    if (cnt) cnt.textContent = ops.length ? String(ops.length) : '';
    list.textContent = '';
    if (!ops.length) {
      var p = document.createElement('p');
      p.className = 'lathe-empty';
      p.textContent = S ? 'No cuts yet.' : 'Select a piece to start.';
      list.appendChild(p);
      return;
    }
    var states = (lastBuild && lastBuild.per) || [];
    ops.forEach(function (op, i) {
      var row = document.createElement('div'), st = states[i] || {}, sel = D && D.mode === 'edit' && D.index === i;
      row.className = 'lathe-pull router-op' + (sel ? ' sel' : '') + (op.on === false ? ' off' : '');
      row.dataset.index = String(i);
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', sel ? 'true' : 'false');
      var dot = mk('button', 'lathe-dot' + (st.state === 'idle' ? ' warn' : st.state === 'refused' ? ' bad' : ''), op.on === false ? '○' : '●',
        op.on === false ? 'Parked - click to put it back to work' : 'Cutting - click to park it (kept in the list, cutting nothing)');
      dot.dataset.act = 'toggle';
      var b = NSO_routerBitOf(op);
      var name = mk('span', 'lathe-name', op.name || (b ? b.name : '?'));
      var n = NSO_routerSideCount(op);
      var info = mk('span', 'lathe-info', (+op.depth).toFixed(1) + ' mm · ' + n + ' edge' + (n === 1 ? '' : 's'));
      if (st.note) info.title = st.note;
      var tools = mk('span', 'lathe-tools', '');
      [['up', '↑', 'Cut it earlier: cuts are made in list order'], ['down', '↓', 'Cut it later'], ['del', '✕', 'Remove this cut']].forEach(function (t) {
        var bt = mk('button', 'lathe-tool', t[1], t[2]);
        bt.dataset.act = t[0];
        if (busy || (t[0] === 'up' && i === 0) || (t[0] === 'down' && i === ops.length - 1)) bt.disabled = true;
        tools.appendChild(bt);
      });
      row.title = 'Click to edit this cut: its bit and depth';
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
    paintBits(); paintDepth(); paintList();
    var can = !!(S && D && !busy && (D.mode === 'edit' || (D.face && Object.keys(D.picked).length)));
    var ap = $('btn-router-apply');
    if (ap) { ap.disabled = !can; ap.textContent = D && D.mode === 'edit' ? 'Update' : 'Apply'; }
    var cancel = $('btn-router-cancel');
    if (cancel) cancel.disabled = !(D && (D.mode === 'edit' || D.face));
    var all = $('btn-router-all'), clr = $('btn-router-clear');
    var hasFace = !!(D && D.mode === 'new' && D.face);
    if (all) all.disabled = !hasFace || busy;
    if (clr) clr.disabled = !hasFace || busy || !Object.keys(D.picked).length;
    var body = $('router-body');
    if (body) { body.classList.toggle('router-idle', !S); body.classList.toggle('router-editing', !!(D && D.mode === 'edit')); }
  }

  function guide() {
    if (!S) { readout('Select a piece, then click a flat face of it.', false); return; }
    if (!D || (D.mode === 'new' && !D.face)) readout('Pick a bit, then click a flat face of the piece.', false);
  }

  function cancel() {
    endPreview();
    if (D && D.mode === 'edit') { D = newDraft(); clearOverlay(); }
    else if (D) { D.face = null; D.picked = {}; clearOverlay(); }
    paint(); guide();
  }

  var held = null;
  function wire() {
    if (!menuEl()) return;
    var row = $('router-bits');
    if (row) row.addEventListener('click', function (ev) {
      var b = ev.target.closest('.router-bit');
      if (!b || busy) return;
      var bit = NSO_routerBit(b.dataset.bit);
      if (!bit) return;
      prefs.bit = bit.id;
      if (!D) D = newDraft();
      if (D.bit !== bit.id) {
        D.bit = bit.id;
        if (D.mode === 'new') D.depth = bit.depth || D.depth;
        else D.depth = Math.min(D.depth, bit.cutLength || D.depth);
      }
      paint();
      if (D.mode === 'edit' || Object.keys(D.picked || {}).length) preview();
    });
    var dep = $('rng-router-depth');
    if (dep) {
      dep.addEventListener('input', function () {
        held = dep;
        if (!D) D = newDraft();
        D.depth = Math.round(parseFloat(dep.value) * 10) / 10;
        paintDepth();
        if (D.mode === 'edit' || Object.keys(D.picked || {}).length) preview();
      });
      dep.addEventListener('change', function () { held = null; });
    }
    var ap = $('btn-router-apply');
    if (ap) ap.addEventListener('click', function () { apply(); });
    var cn = $('btn-router-cancel');
    if (cn) cn.addEventListener('click', cancel);
    var all = $('btn-router-all');
    if (all) all.addEventListener('click', function () {
      if (!D || !D.face) return;
      D.face.face.loops.forEach(function (L, li) { L.pts.forEach(function (_, si) { D.picked[li + ':' + si] = 1; }); });
      drawOverlay(); paint(); preview();
    });
    var clr = $('btn-router-clear');
    if (clr) clr.addEventListener('click', function () { if (D) { D.picked = {}; endPreview(); drawOverlay(); paint(); guide(); } });
    var list = $('router-list');
    if (list) list.addEventListener('click', function (ev) {
      var r = ev.target.closest('.router-op');
      if (!r || busy) return;
      var i = parseInt(r.dataset.index, 10), b = ev.target.closest('button');
      if (b && b.dataset.act) { listAct(b.dataset.act, i); return; }
      editOp(i);
    });
    menuEl().addEventListener('toggle', function () {
      if (!menuEl().open) { endPreview(); clearOverlay(); D = null; }
      else { watch(); paint(); guide(); }
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && menuOpen() && (LIVE || (D && D.face))) cancel();
    });
    setInterval(watch, 300);
    paint();
  }

  function editOp(i) {
    if (!S || !S.ops[i]) return;
    var op = S.ops[i];
    D = { mode: 'edit', index: i, bit: op.bit, depth: +op.depth, face: null, picked: {} };
    clearOverlay();
    paint();
    readout('Editing ' + NSO_routerDescribe(op) + ' - change its bit or depth; Update rebuilds the piece through every cut.', false);
    preview();
  }

  var bound = false;
  function watch() {
    if (!bound && cv()) {
      bound = true;
      cv().addEventListener('pointerdown', onDown, true);
      window.addEventListener('pointerup', onUp, true);
    }
    if (!menuOpen()) { if (LIVE) endPreview(); if (OV) clearOverlay(); return; }
    if (busy) return;
    var before = S;
    sync();
    if (!S) { paint(); guide(); return; }
    if (before !== S) { paint(); guide(); }
  }

  /* For the checks and the console. */
  window.NSO_routerUI = {
    session: function () { return S; },
    ops: function () { return S ? NSO_routerCloneOps(S.ops) : null; },
    draft: function () { return D; },
    sync: function () { return sync(); },
    pickFace: function (tri) { sync(); return pickFace(tri); },
    pickSides: function (keys) { keys.forEach(function (k) { toggleSide(k, true); }); },
    setBit: function (id) { var b = document.querySelector('#router-bits .router-bit[data-bit="' + id + '"]'); if (b) b.click(); },
    setDepth: function (v) { var el = $('rng-router-depth'); el.value = String(v); el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); },
    preview: function () { clearTimeout(pvTimer); return runPreview(); },
    previewing: function () { return !!LIVE; },
    apply: apply,
    edit: editOp,
    act: listAct,
    cancel: cancel,
    sides: function () { return OV ? OV.sides.map(function (s) { var a = toScreen(s.a, OV.mesh), b = toScreen(s.b, OV.mesh); return { key: s.key, a: a, b: b }; }) : []; }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
