/* app-beds.js - up to six plates (beds) in one scene. docs/BEDS.md is the contract.

   THE ONE IDEA. state.models, state.placed, state.undoStack, state.redoStack,
   state.editId, state.plateLock and the children of state.modelGroup ARE THE
   ACTIVE BED'S. Every tool, card and function in the app already reads those, so
   none of them can reach a piece on another bed: the other beds' lists are not
   there to be read. Making another bed active swaps the lists, moves the meshes
   across, and nothing else needs to know.

   The active bed stands at the world origin, as the one plate always did, so
   every coordinate in the app (a pick, a drag, a pose, an export) is the active
   bed's own and a piece's x / z mean the same wherever its bed sits. The other
   beds stand beside it in Bambu Studio's order - 1 2 3 across the back row, 4 5 6
   across the front row under them - one gap apart, and a change of active bed
   moves the camera by the step the beds move, so on screen nothing moves. This is
   G-scope's own scheme (app-microscope.js, "Two plates, side by side").

   An inactive bed keeps: its lists and stacks, a group at its offset holding its
   piece meshes, and its floor (the shared plate material, its own grid, border,
   corner ticks and label). With one bed none of that exists and the app is what it
   was.

   A piece moved between beds is two Undo entries that name each other (bedMoveOut
   on the bed it left, bedMoveIn on the bed it landed on), because each bed has its
   own Undo line. Undo on either one puts the piece back in a single step, provided
   the other half is the last step of its own bed; otherwise it says which bed to
   undo first. A move is not redoable. */
var NSO_BEDS = (function () {
  'use strict';

  var MAX_BEDS = 6;
  var COLS = 3;                    // 1 2 3 across the back row, then 4 5 6
  var GAP_FRAC = 0.2;              // the gap between neighbours, of the plate's longer side (Bambu Studio's 1.2 stride)
  var LIT = 0x38bdf8, DIM = 0x3a404c;      // G-scope's outline colours (FLOOR_LIT, FLOOR_DIM)
  var CLICK_SLOP = 4;              // px a press may travel and still be a click
  var NOOP = function () {};

  var beds = [];                   // the layout, in number order; beds[0] is Plate 1
  var active = 0;
  var bedSeq = 0, moveSeq = 0;
  var pressed = null;              // a left press that started on a bed that is not active
  var activeLabel = null;          // the active bed's label, in the scene at the origin
  var refused = false;             // the last movePiece said no, in words, and that is what the status line should keep
  var sized = null, resized = false;   // the plate size the floors were last built to, and whether it has just changed

  function say(msg, err) { if (typeof setStatus === 'function') setStatus(msg, !!err); }

  // ---------------------------------------------------------------- the beds

  function newBed() {
    return {
      id: ++bedSeq, group: null, pieces: null, floor: null,
      models: [], placed: [], undoStack: [], redoStack: [], editId: null, plateLock: false, blockers: []
    };
  }

  /* The first bed is the live state; it exists from the first time anyone asks. */
  function ensure() {
    if (!beds.length) { beds.push(newBed()); active = 0; }
  }

  function groupsOf(b) {
    if (!b.group) {
      b.group = new THREE.Group();
      b.group.name = 'nsoBed:' + b.id;
      b.pieces = new THREE.Group();
      b.pieces.name = 'nsoBedPieces:' + b.id;
      b.group.add(b.pieces);
    }
    return b;
  }

  function count() { return beds.length || 1; }
  function activeIndex() { return beds.length ? active : 0; }
  function activeNumber() { return activeIndex() + 1; }
  function bedById(id) { for (var i = 0; i < beds.length; i++) if (beds[i].id === id) return beds[i]; return null; }
  function indexOfBed(b) { return beds.indexOf(b); }
  function holder(b) { return b === beds[active] ? state : b; }     // whose lists are the bed's right now

  // ---------------------------------------------------------------- the layout

  function plate() { return getCurrentPlate(); }
  function gapMm() { var p = plate(); return GAP_FRAC * Math.max(p.w, p.d); }
  function strideX() { return plate().w + gapMm(); }
  function strideZ() { return plate().d + gapMm(); }
  function slotOf(i) { return { col: i % COLS, row: Math.floor(i / COLS) }; }

  /* Where bed i's centre is, in the frame of bed `from` (the active one when left out). */
  function offsetOf(i, from) {
    var a = slotOf(i), b = slotOf(from == null ? active : from);
    return { x: (a.col - b.col) * strideX(), z: (a.row - b.row) * strideZ() };
  }

  /* Every bed's rectangle, in the active bed's frame. */
  function layoutBox() {
    var p = plate(), minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
    for (var i = 0; i < count(); i++) {
      var o = offsetOf(i);
      minx = Math.min(minx, o.x - p.w / 2); maxx = Math.max(maxx, o.x + p.w / 2);
      minz = Math.min(minz, o.z - p.d / 2); maxz = Math.max(maxz, o.z + p.d / 2);
    }
    return { minx: minx, maxx: maxx, minz: minz, maxz: maxz,
             cx: (minx + maxx) / 2, cz: (minz + maxz) / 2, w: maxx - minx, d: maxz - minz };
  }

  /* WHERE THE CAMERA STANDS to see every bed: in front of the block and above it, looking at its centre, as
     Bambu Studio's plate view does (1 2 3 reads left to right, 4 5 6 under them), far enough back that the
     whole block is in the frame at the camera's own aspect. One bed never comes here: its framing is the
     app's own (framePlateHome). */
  function frameView(camera) {
    var L = layoutBox(), vfov = (camera && camera.fov ? camera.fov : 45) * Math.PI / 180;
    var aspect = (camera && camera.aspect) || 1.5, e = 52 * Math.PI / 180, az = 8 * Math.PI / 180;
    var th = Math.tan(vfov / 2);
    var screenH = L.d * Math.sin(e) + 70 * Math.cos(e);
    var dist = Math.max((L.w / 2 * 1.45) / (th * aspect), (screenH / 2 * 1.3) / th);   // wide: the left column covers the edge of the view
    return {
      target: { x: L.cx, y: 6, z: L.cz },
      position: { x: L.cx + dist * Math.cos(e) * Math.sin(az), y: dist * Math.sin(e), z: L.cz + dist * Math.cos(e) * Math.cos(az) },
      distance: dist
    };
  }

  /* How far the farthest bed's centre stands from the active one: what the orbit leash adds to its reach. */
  function layoutReach() {
    var r = 0;
    for (var i = 0; i < beds.length; i++) { var o = offsetOf(i); r = Math.max(r, Math.hypot(o.x, o.z)); }
    return r;
  }

  /* The bed whose rectangle holds (x, z) in the active frame, not counting the active one; -1 for none. */
  function bedAt(x, z) {
    var p = plate();
    for (var i = 0; i < beds.length; i++) {
      if (i === active) continue;
      var o = offsetOf(i);
      if (Math.abs(x - o.x) <= p.w / 2 && Math.abs(z - o.z) <= p.d / 2) return i;
    }
    return -1;
  }

  // ---------------------------------------------------------------- the floors

  function floorLabel(text, side) {
    var c = document.createElement('canvas');
    c.width = 512; c.height = 80;
    var g = c.getContext('2d');
    g.font = '600 50px system-ui, -apple-system, Segoe UI, sans-serif';
    g.textBaseline = 'middle';
    g.fillStyle = '#e2e8f0';
    g.fillText(text, 4, 42);
    var tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    var w = Math.min(60, side * 0.4), h = w * 80 / 512;
    var m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({
      map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide
    }));
    m.rotation.x = -Math.PI / 2;
    m.userData.w = w; m.userData.h = h; m.userData.skipXray = true;
    return m;
  }

  /* G-scope's place for it: lying on the floor in front of the bed, at its left. */
  function seatLabel(label, p) {
    label.position.set(-p.w / 2 + label.userData.w / 2, 0.02, p.d / 2 + label.userData.h / 2 + 1.5);
  }

  function disposeTree(o) {
    o.traverse(function (n) {
      if (n.geometry) n.geometry.dispose();
      if (n.material && !n.userData.sharedMaterial) {
        if (n.material.map) n.material.map.dispose();
        n.material.dispose();
      }
    });
  }

  /* An inactive bed's floor: the shared plate material on its own plane, a grid, a dim border, the
     corner ticks and its label - the same furniture buildPlateMesh gives the active one. */
  function buildFloor(i) {
    var p = plate();
    var g = new THREE.Group();
    g.name = 'nsoBedFloor:' + (i + 1);
    var geo = new THREE.PlaneGeometry(p.w, p.d);
    var mesh = new THREE.Mesh(geo, state.plateMesh.material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.receiveShadow = true;
    mesh.userData.sharedMaterial = true;
    mesh.userData.skipXray = true;
    g.add(mesh);
    var grid = buildPlateGrid(p);
    grid.visible = plateGridWantsVisible();
    g.add(grid);
    var border = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: DIM }));
    border.rotation.x = -Math.PI / 2;
    border.position.y = 0.3;
    g.add(border);
    var ex = typeof buildPlateExclude === 'function' ? buildPlateExclude(p) : null;     /* the printer's no-print area, as on the active plate */
    if (ex) g.add(ex);
    var tickMat = new THREE.LineBasicMaterial({ color: 0xfbbf24 });
    var tl = Math.min(p.w, p.d) * 0.06, hw = p.w / 2, hd = p.d / 2;
    [[[-hw, 0.35, -hd], [-hw + tl, 0.35, -hd], [-hw, 0.35, -hd + tl]],
     [[hw, 0.35, -hd], [hw - tl, 0.35, -hd], [hw, 0.35, -hd + tl]],
     [[-hw, 0.35, hd], [-hw + tl, 0.35, hd], [-hw, 0.35, hd - tl]],
     [[hw, 0.35, hd], [hw - tl, 0.35, hd], [hw, 0.35, hd - tl]]].forEach(function (pts) {
      var tg = new THREE.BufferGeometry().setFromPoints(pts.map(function (v) { return new THREE.Vector3(v[0], v[1], v[2]); }));
      g.add(new THREE.Line(tg, tickMat));
    });
    var label = floorLabel('Plate ' + (i + 1), Math.min(p.w, p.d));
    seatLabel(label, p);
    label.material.opacity = 0.45;
    g.add(label);
    return g;
  }

  /* buildPlateMesh has just built the active bed's floor at the origin. Rebuild everyone else's, and the
     labels, which exist only while there is more than one bed. */
  function afterPlateBuilt() {
    var p0 = plate();
    if (sized && (sized.w !== p0.w || sized.d !== p0.d)) resized = true;
    sized = { w: p0.w, d: p0.d };
    if (activeLabel) {
      if (activeLabel.parent) activeLabel.parent.remove(activeLabel);
      disposeTree(activeLabel);
      activeLabel = null;
    }
    beds.forEach(function (b) {
      if (b.floor) {
        if (b.floor.parent) b.floor.parent.remove(b.floor);
        disposeTree(b.floor);
        b.floor = null;
      }
    });
    if (beds.length < 2 || !state.plateMesh) return;
    var p = plate();
    activeLabel = floorLabel('Plate ' + (active + 1), Math.min(p.w, p.d));
    seatLabel(activeLabel, p);
    activeLabel.raycast = NOOP;
    state.scene.add(activeLabel);
    beds.forEach(function (b, i) {
      if (i === active) return;
      groupsOf(b);
      b.floor = buildFloor(i);
      b.grids = [];
      b.floor.traverse(function (n) { if (n.userData && n.userData.plateGrid) b.grids.push(n); });
      b.group.add(b.floor);
    });
    layoutGroups();
    // buildPlateMesh drew the active border lit; it is the only lit one
    if (state.plateBorder && state.plateBorder.material) state.plateBorder.material.color.setHex(LIT);
  }

  function setGridVisible(on) {
    beds.forEach(function (b, i) {
      if (i === active || !b.grids) return;
      b.grids.forEach(function (n) { n.visible = on; });
    });
  }

  /* Every inactive bed's group where it stands now; the active bed's is out of the scene. */
  function layoutGroups() {
    beds.forEach(function (b, i) {
      if (!b.group) return;
      if (i === active) { if (b.group.parent) b.group.parent.remove(b.group); return; }
      var o = offsetOf(i);
      b.group.position.set(o.x, 0, o.z);
      if (b.group.parent !== state.scene) state.scene.add(b.group);
      b.group.updateMatrixWorld(true);
    });
  }

  // ---------------------------------------------------------------- busy

  /* Why the active bed may not change right now, or null. A job that will put its result onto "the plate"
     when it finishes must finish on the bed it started on. */
  function busyReason() {
    if (state.moveDragging) return 'Finish the drag first.';
    if (typeof NSO_BoolBusy !== 'undefined' && NSO_BoolBusy.active && NSO_BoolBusy.active())
      return 'A boolean is still running - wait for it, or press Escape, before changing plate.';
    if (typeof NSO_SUPPORTS_CARD !== 'undefined' && NSO_SUPPORTS_CARD.busy && NSO_SUPPORTS_CARD.busy())
      return 'Supports are still building - wait for them, or press Escape, before changing plate.';
    if (typeof NSO_CSG !== 'undefined' && NSO_CSG.loading && NSO_CSG.loading())
      return 'The boolean kernel is still loading - wait for it before changing plate.';
    if (state.importsPending > 0)
      return 'A file is still being read or a big piece indexed - wait for it before changing plate.';
    return null;
  }

  // ---------------------------------------------------------------- switching

  function moveChildren(from, to) {
    while (from.children.length) to.add(from.children[0]);
  }

  /* Every tool closed and every helper gone, while the pieces they were drawn on are still the plate's. */
  function closeEverything(why) {
    if (typeof nsoHelpers !== 'undefined') nsoHelpers.teardown(why);
    if (state.cutterOpen && typeof closeCutter === 'function') closeCutter(false);
    if (typeof clearJoinSlots === 'function') clearJoinSlots();
    if (typeof clearFacePick === 'function') clearFacePick();
  }

  function stash(b) {
    if (typeof clearSelectionOutline === 'function') clearSelectionOutline();
    state.selectedIndex = -1;
    groupsOf(b);
    b.models = state.models; b.placed = state.placed;
    b.undoStack = state.undoStack; b.redoStack = state.redoStack;
    b.editId = state.editId; b.plateLock = !!state.plateLock;
    b.blockers = state.supportBlockers || [];        // the Supports Blockers (app-support-blockers.js) stand on their own bed
    moveChildren(state.modelGroup, b.pieces);
  }

  function load(b) {
    groupsOf(b);
    state.models = b.models; state.placed = b.placed;
    state.undoStack = b.undoStack; state.redoStack = b.redoStack;
    state.editId = b.editId; state.plateLock = !!b.plateLock;
    state.supportBlockers = b.blockers || [];
    b.models = b.placed = b.undoStack = b.redoStack = null; b.blockers = null;
    moveChildren(b.pieces, state.modelGroup);
    state.selectedIndex = -1;
    state.moveIndex = -1;
    state.cutT = 0.5;
    state.previewMesh = null;
  }

  function refreshUI() {
    var stats = document.getElementById('stats');
    if (stats && stats.classList) stats.classList.add('hidden');
    renderModelList();
    updateOptimizeButton();
    updateEditSize();
    updateCutterUI();
    updateAdjustUI();
    updateUndoBtn();
    if (typeof nsoMaskRepaint === 'function') nsoMaskRepaint();
    if (typeof nsoPosLockRefresh === 'function') nsoPosLockRefresh();
    syncButtons();
  }

  function shiftView(dx, dz) {
    if (!state.camera || !state.controls || (!dx && !dz)) return;
    state.controls.enableDamping = false;
    state.controls.update();
    state.controls.enableDamping = true;
    state.camera.position.x += dx; state.camera.position.z += dz;
    state.controls.target.x += dx; state.controls.target.z += dz;
    state.controls.update();
  }

  /* Make bed i the active one. discard: the bed that was active is gone (Delete plate), so it is not stashed. */
  function swap(i, o) {
    o = o || {};
    var old = o.discard ? null : beds[active];
    var d = old ? offsetOf(i, active) : null;
    if (old) {
      if (o.teardown !== false) closeEverything('plate-switch');
      stash(old);
    }
    active = i;
    load(beds[i]);
    layoutGroups();
    buildPlateMesh();                 // the active floor at the origin; afterPlateBuilt does the rest
    if (d) shiftView(-d.x, -d.z);
    refreshUI();
  }

  function activate(i, opts) {
    ensure();
    if (i < 0 || i >= beds.length) return false;
    if (i === active) return true;
    var why = busyReason();
    if (why) { say(why, true); return false; }
    swap(i, opts);
    say('Plate ' + (i + 1) + ' is active - the Pieces card, every tool and Export act on it.');
    return true;
  }

  function add() {
    ensure();
    if (beds.length >= MAX_BEDS) {
      say('Six plates is the most - right-click a plate > Delete plate to make room.', true);
      return false;
    }
    var why = busyReason();
    if (why) { say(why, true); return false; }
    beds.push(newBed());
    swap(beds.length - 1);
    framePlateHome();                 // every plate in view, now there is one more
    say('Plate ' + beds.length + ' added and active - empty. Import, or drag a piece onto it.');
    return true;
  }

  /* DELETE PLATE: the active bed and its pieces go (the wipe Clear plate does, for this bed only; no Undo),
     the beds after it move up one number, and the next one becomes active. */
  function deleteActive() {
    ensure();
    if (beds.length < 2) { say('Only one plate - there is nothing to delete.', true); return false; }
    var why = busyReason();
    if (why) { say(why, true); return false; }
    var gone = active, n = gone + 1;
    clearPlateOnly();
    var dead = beds.splice(gone, 1)[0];
    if (dead.group) { if (dead.group.parent) dead.group.parent.remove(dead.group); }
    var next = Math.min(gone, beds.length - 1);
    swap(next, { discard: true });
    framePlateHome();
    say('Plate ' + n + ' deleted with its pieces - Plate ' + (next + 1) + ' is active. There is no Undo for that.');
    return true;
  }

  function canDelete() { return count() > 1; }

  /* A plate size change keeps every bed's pieces (updatePlateInfo): the plate picker is also the printer the
     Slice card slices for, so a layout has to survive switching between machines. A bed's pieces sit in its group
     in that bed's own plate-centred frame, and afterPlateBuilt -> layoutGroups has already moved each group to its
     new offset, so there is nothing left to do here but note that the change has been seen. */
  function plateSizeChanged() {
    resized = false;
  }

  // ---------------------------------------------------------------- clicks

  /* Which bed is under the pointer: the active bed's floor, or any other bed's floor, label or piece. */
  function pickBed(event) {
    if (beds.length < 2 || !state.renderer || !state.camera) return -1;
    setPointerFromEvent(event);
    state.raycaster.setFromCamera(state.pointer, state.camera);
    var targets = [state.plateMesh, state.modelGroup];
    beds.forEach(function (b, i) { if (i !== active && b.group) targets.push(b.group); });
    var hits = state.raycaster.intersectObjects(targets.filter(Boolean), true);
    for (var h = 0; h < hits.length; h++) {
      var o = hits[h].object;
      if (o === state.plateMesh) return active;
      for (var n = o; n; n = n.parent) {
        if (n === state.modelGroup) return active;
        for (var j = 0; j < beds.length; j++) if (beds[j].group === n) return j;
      }
    }
    return -1;
  }

  /* A left press that reached the floor or the background (a piece, or a tool, would have taken it
     earlier). If it is on a bed that is not active, remember it: a click there makes that bed active, a
     drag orbits and activates nothing - the press itself changes nothing, so orbit and selection are as ever. */
  function notePress(event) {
    pressed = null;
    if (beds.length < 2) return;
    var i = pickBed(event);
    if (i < 0 || i === active) return;
    pressed = { id: beds[i].id, x: event.clientX, y: event.clientY };
  }

  function releasePress(event) {
    var p = pressed;
    pressed = null;
    if (!p || !event || event.type === 'pointercancel' || event.button !== 0) return;
    if (Math.hypot(event.clientX - p.x, event.clientY - p.y) > CLICK_SLOP) return;
    var b = bedById(p.id);
    if (b) activate(indexOfBed(b));
  }

  /* A right click on a bed that is not active makes it active first: Delete plate acts on the active one. */
  function activateUnder(event) {
    if (beds.length < 2) return false;
    var i = pickBed(event);
    if (i < 0 || i === active) return false;
    return activate(i);
  }

  /* The bed a flat drag was dropped over: the one the piece's own origin (p.x, p.z) is over, other than the
     active bed; -1 when it is over the active bed or over no bed. */
  function dropTarget(p, from) {
    if (beds.length < 2 || !p) return -1;
    var pl = plate();
    // a piece that started off its own bed (placed past the edge, say) is being moved about, not carried off it
    if (from && (Math.abs(from.x) > pl.w / 2 || Math.abs(from.z) > pl.d / 2)) return -1;
    return bedAt(p.x, p.z);
  }

  // ---------------------------------------------------------------- moving a piece between beds

  function takeOff(b, p, m) {
    var h = holder(b);
    var pi = h.placed.indexOf(p); if (pi >= 0) h.placed.splice(pi, 1);
    var mi = m ? h.models.indexOf(m) : -1; if (mi >= 0) h.models.splice(mi, 1);
    if (p.mesh && p.mesh.parent) p.mesh.parent.remove(p.mesh);
    h.placed.forEach(function (q, i) { if (q.mesh) q.mesh.userData.placedIndex = i; });
    if (b === beds[active]) {
      state.selectedIndex = -1;
      if (m && state.editId === m.id) state.editId = null;
      if (m && state.joinPartnerId === m.id) state.joinPartnerId = null;
    }
  }

  function putOn(p, m, placedIndex, modelIndex) {
    if (m && state.models.indexOf(m) < 0) state.models.splice(Math.min(Math.max(modelIndex, 0), state.models.length), 0, m);
    state.placed.splice(Math.min(Math.max(placedIndex, 0), state.placed.length), 0, p);
    if (p.mesh) state.modelGroup.add(p.mesh);
    reindexPlacedMeshes();
    return state.placed.indexOf(p);
  }

  /* A piece that cannot go alone: another piece on this bed is the same model (a quantity of several), it has
     supports (their own pieces, tied to it by id), or it is a support. They stay together, so none is moved. */
  function moveRefusal(p, m) {
    if (!m) return null;
    var name = p.name || m.name || 'This piece';
    if (state.placed.some(function (q) { return q !== p && q.sourceId === p.sourceId; }))
      return name + ' has copies of the same model on this plate - it stays here (a model moves between plates whole).';
    if (m.nsoSupport) return name + ' is a support - supports stay with the piece they hold up.';
    if (state.models.some(function (x) { return x.nsoSupport && x.nsoSupport.hostSourceId === m.id; }))
      return name + ' has supports on this plate - remove them first, or they would be left holding up nothing.';
    return null;
  }

  /* The piece at index idx of the active bed, dropped over bed `to`: it keeps its pose, lands on that bed's
     floor where it was let go, joins that bed's Pieces list and that bed becomes active. `from` is the pose
     it was picked up in. Two Undo entries, one on each bed's line (see the head of this file). */
  function movePiece(idx, to, from) {
    var p = state.placed[idx], T = beds[to], S = beds[active];
    refused = false;
    if (!p || !p.mesh || !T || !S || T === S) return false;
    var m = p.sourceId != null ? state.models.find(function (x) { return x.id === p.sourceId; }) || null : null;
    var why = busyReason();
    if (why) { say(why, true); refused = true; return false; }
    var tied = moveRefusal(p, m);
    if (tied) { say(tied, true); refused = true; return false; }
    var off = offsetOf(to);
    var tx = p.x - off.x, tz = p.z - off.z;
    var id = ++moveSeq;
    closeEverything('plate-move');
    pushUndo({
      type: 'bedMoveOut', moveId: id, toBed: T.id, index: idx, modelIndex: m ? state.models.indexOf(m) : -1,
      model: m, item: p, pose: { x: from.x, z: from.z, meshY: from.meshY }, onUndone: NOOP
    });
    if (typeof clearSelectionOutline === 'function') clearSelectionOutline();
    takeOff(S, p, m);
    swap(to, { teardown: false });
    p.x = tx; p.z = tz;
    p.mesh.position.x = tx; p.mesh.position.z = tz;
    var at = putOn(p, m, state.placed.length, state.models.length);
    settlePlacedOnBed(p);
    nsoInvalidatePlacedBounds(p);
    pushUndo({
      type: 'bedMoveIn', moveId: id, fromBed: S.id, index: at, modelIndex: m ? state.models.indexOf(m) : -1,
      model: m, item: p, onUndone: NOOP
    });
    selectPlaced(at);
    say('Moved ' + (p.name || 'the piece') + ' to Plate ' + (to + 1) + ' - Plate ' + (to + 1) +
        ' is active. One Undo (Ctrl+Z) puts it back.');
    return true;
  }

  /* A Select all group dropped over bed `to`: every piece goes, each keeping its pose and its place relative to the
     others, as ONE move - one pair of Undo entries, as for one piece, each holding the whole group. `group` is the
     drag's record: [{ p, index, x, z, meshY }], the pose each was picked up in. A copy, a support or a host may go
     only with what it is tied to (moveRefusal), so the group is refused when it would leave one of those behind. */
  function moveGroup(group, to) {
    var T = beds[to], S = beds[active];
    refused = false;
    group = (group || []).filter(function (e) { return e && e.p && e.p.mesh && state.placed.indexOf(e.p) >= 0; });
    if (!group.length || !T || !S || T === S) return false;
    if (group.length === 1) return movePiece(state.placed.indexOf(group[0].p), to, group[0]);
    var why = busyReason();
    if (why) { say(why, true); refused = true; return false; }
    var going = group.map(function (e) { return e.p; });
    var modelOf = function (p) { return p.sourceId != null ? state.models.find(function (x) { return x.id === p.sourceId; }) || null : null; };
    var ids = {};
    going.forEach(function (p) { if (p.sourceId != null) ids[p.sourceId] = true; });
    for (var k = 0; k < going.length; k++) {
      var p0 = going[k], m0 = modelOf(p0), name = p0.name || (m0 && m0.name) || 'A piece';
      if (state.placed.some(function (q) { return going.indexOf(q) < 0 && q.sourceId === p0.sourceId; })) {
        say(name + ' has copies of the same model left on this plate - select them all to move them together.', true);
        refused = true; return false;
      }
      if (m0 && m0.nsoSupport && !ids[m0.nsoSupport.hostSourceId]) {
        say(name + ' is a support - supports stay with the piece they hold up.', true);
        refused = true; return false;
      }
      if (m0 && state.models.some(function (x) { return x.nsoSupport && x.nsoSupport.hostSourceId === m0.id && !ids[x.id]; })) {
        say(name + ' has supports on this plate that are not moving with it - remove them first.', true);
        refused = true; return false;
      }
    }
    var off = offsetOf(to), id = ++moveSeq;
    closeEverything('plate-move');
    // in plate order, so Undo can put each back at its own index
    var out = group.map(function (e) {
      var m = modelOf(e.p);
      return { item: e.p, model: m, index: state.placed.indexOf(e.p), modelIndex: m ? state.models.indexOf(m) : -1,
               pose: { x: e.x, z: e.z, meshY: e.meshY } };
    }).sort(function (a, b) { return a.index - b.index; });
    pushUndo({ type: 'bedMoveOut', moveId: id, toBed: T.id, group: out, onUndone: NOOP });
    if (typeof clearSelectionOutline === 'function') clearSelectionOutline();
    out.forEach(function (e) { takeOff(S, e.item, e.model); });
    swap(to, { teardown: false });
    var into = out.map(function (e) {
      var p = e.item;
      p.x -= off.x; p.z -= off.z;
      p.mesh.position.x = p.x; p.mesh.position.z = p.z;
      var at = putOn(p, e.model, state.placed.length, state.models.length);
      settlePlacedOnBed(p);
      nsoInvalidatePlacedBounds(p);
      return { item: p, model: e.model, index: at, modelIndex: e.model ? state.models.indexOf(e.model) : -1 };
    });
    pushUndo({ type: 'bedMoveIn', moveId: id, fromBed: S.id, group: into, onUndone: NOOP });
    reselectGroup(into.map(function (e) { return e.item; }));
    say('Moved ' + out.length + ' pieces to Plate ' + (to + 1) + ' - Plate ' + (to + 1) +
        ' is active and they are still selected. One Undo (Ctrl+Z) puts them all back.');
    return true;
  }

  /* The group is still the selection on the bed it landed on (or came back to). */
  function reselectGroup(pieces) {
    if (typeof clearSelectionOutline === 'function') clearSelectionOutline();
    state.selectedIndex = -1;
    state.multiSel = pieces.slice();
    if (typeof nsoPaintSelLook === 'function') nsoPaintSelLook();
    if (typeof updateAdjustUI === 'function') updateAdjustUI();
    if (typeof updateEditSize === 'function') updateEditSize();
  }

  /* UNDO of a move, from either half. The piece goes back to the bed it left, at the pose it left in, and
     that bed is active. The other half must be the last step of its own bed's line - a move cannot be taken
     back from under later steps on that bed, whose numbers it would shift. Returns { refused } when it
     could not, with the entry put back; { gone } when the other half no longer exists, and then the entry
     is just dropped (it can no longer be undone). */
  function undoMove(entry) {
    var isIn = entry.type === 'bedMoveIn';
    var why = busyReason();
    if (why) {
      state.undoStack.push(entry);
      updateUndoBtn();
      say(why, true);
      return { refused: true };
    }
    var other = bedById(isIn ? entry.fromBed : entry.toBed);
    var partner = isIn ? 'bedMoveOut' : 'bedMoveIn';
    var at = -1;
    if (other && other !== beds[active]) {
      for (var k = other.undoStack.length - 1; k >= 0; k--) {
        var e = other.undoStack[k];
        if (e && e.type === partner && e.moveId === entry.moveId) { at = k; break; }
      }
    }
    if (at < 0) {
      say('Undo: that move can no longer be undone - the other plate\'s history it belongs to is gone.', true);
      updateUndoBtn();
      return { gone: true };
    }
    if (at !== other.undoStack.length - 1) {
      state.undoStack.push(entry);
      updateUndoBtn();
      say('Undo the later steps on Plate ' + (indexOfBed(other) + 1) + ' first - the move is under them.', true);
      return { refused: true };
    }
    closeEverything('plate-move');
    var partnerEntry = other.undoStack.pop();
    var out = isIn ? partnerEntry : entry;
    var S = isIn ? other : beds[active];
    var T = isIn ? beds[active] : other;
    if (entry.group) {                     // a Select all group's move: every piece back, the group still selected
      var outG = (isIn ? partnerEntry : entry).group || [];
      if (typeof clearSelectionOutline === 'function') clearSelectionOutline();
      outG.forEach(function (e) { takeOff(T, e.item, e.model); });
      if (S !== beds[active]) swap(indexOfBed(S), { teardown: false });
      outG.slice().sort(function (a, b) { return a.modelIndex - b.modelIndex; }).forEach(function (e) {
        if (e.model && state.models.indexOf(e.model) < 0)
          state.models.splice(Math.min(Math.max(e.modelIndex, 0), state.models.length), 0, e.model);
      });
      outG.forEach(function (e) {            // ascending index: each lands where it was
        var p = e.item;
        putOn(p, e.model, e.index, e.modelIndex);
        p.x = e.pose.x; p.z = e.pose.z;
        applyPlacedXZ(p, p.x, p.z);
        restoreMeshY(p, e.pose.meshY);
        nsoInvalidatePlacedBounds(p);
      });
      reselectGroup(outG.map(function (e) { return e.item; }));
      updateUndoBtn();
      say('Undo: moved ' + outG.length + ' pieces back to Plate ' + (indexOfBed(S) + 1));
      return { ok: true };
    }
    var p = entry.item, m = entry.model;
    if (typeof clearSelectionOutline === 'function') clearSelectionOutline();
    takeOff(T, p, m);
    if (S !== beds[active]) swap(indexOfBed(S), { teardown: false });
    var back = putOn(p, m, out.index, out.modelIndex);
    p.x = out.pose.x; p.z = out.pose.z;
    applyPlacedXZ(p, p.x, p.z);
    restoreMeshY(p, out.pose.meshY);
    nsoInvalidatePlacedBounds(p);
    selectPlaced(back);
    updateUndoBtn();
    say('Undo: moved ' + (p.name || 'the piece') + ' back to Plate ' + (indexOfBed(S) + 1));
    return { ok: true };
  }

  // ---------------------------------------------------------------- what the other beds hold

  /* The lists and stacks of the beds that are not active, for the geometry lifecycle: a geometry one of
     them still names is not disposed. */
  function stashedRoots() {
    var out = [];
    beds.forEach(function (b, i) {
      if (i === active) return;
      [b.models, b.placed, b.undoStack, b.redoStack].forEach(function (r) { if (r) out.push(r); });
    });
    return out;
  }

  /* For the checks and the report: one row per bed. */
  function info() {
    ensure();
    return beds.map(function (b, i) {
      var on = i === active, h = holder(b);
      return { number: i + 1, id: b.id, active: on, models: h.models.length, placed: h.placed.length,
               undo: h.undoStack.length, redo: h.redoStack.length };
    });
  }

  // ---------------------------------------------------------------- an import over several plates

  /* IMPORT ONTO PLATES (2026-12-02, the owner: "populate the number of plates needed to hold all pieces"). An import is
     the job that holds the beds still (busyReason: importsPending), so these switch beds without asking it: a new piece
     is not on any bed's lists yet when it is moved - only in the active bed's models - so nothing is split. */
  var EDGE = 2, GAP = 3, STEP = 1;      // mm: off the plate's edge, between pieces, and the scan's step

  /* Bed i active (beds added up to it), for the import. */
  function importTo(i) {
    ensure();
    var grew = false;
    while (beds.length <= i && beds.length < MAX_BEDS) { beds.push(newBed()); grew = true; }
    if (i >= beds.length) return false;
    if (i !== active) swap(i);
    if (grew) { framePlateHome(); syncButtons(); }
    return true;
  }

  /* The model the import just made (on the active bed's models, not placed yet) taken to bed i. */
  function carry(model, i) {
    if (i === active) return true;
    var mi = state.models.indexOf(model);
    if (mi < 0) return false;
    var picked = state.editId === model.id;
    state.models.splice(mi, 1);
    if (picked) state.editId = null;
    if (!importTo(i)) { state.models.splice(mi, 0, model); if (picked) state.editId = model.id; return false; }
    state.models.push(model);
    if (picked) state.editId = model.id;
    return true;
  }

  /* Where a project over n plates starts: the active bed when nothing is on it, else a new bed after the last; -1 when
     there are not n beds left to have. */
  function importBase(n) {
    ensure();
    var b = state.placed.length ? beds.length : active;
    return b + n <= MAX_BEDS ? b : -1;
  }
  function importDone(base) {
    if (beds[base] && base !== active) swap(base);
    framePlateHome();
    syncButtons();
  }
  /* CLONE OVERFLOW (2026-12-16, the owner: "No more room? Clone gets called? Add a plate, and put the clone on the new
     plate."). The active bed has no spot for a w x d clone: the next bed after it with a free spot becomes active, else a
     new bed is added and made active. Returns { index, added } on the bed that is now active, or { error } in words
     (six plates full, or the app is busy). The clone itself is made by app-core.js on the bed this leaves active. */
  function cloneOverflow(w, d) {
    ensure();
    var why = busyReason();
    if (why) return { error: why };
    for (var i = active + 1; i < beds.length; i++) {
      if (spotOn(holder(beds[i]), w, d)) { swap(i); return { index: i, added: false }; }
    }
    if (beds.length >= MAX_BEDS) return { error: 'six plates is the most' };
    beds.push(newBed());
    swap(beds.length - 1);
    framePlateHome();
    syncButtons();
    return { index: beds.length - 1, added: true };
  }

  /* GENERATED PIECES THAT FOUND NO ROOM (2026-12-16, the owner: a wall mount "landed mostly off the one plate I was
     working on. I had to add two plates, just to start working with the fresh pieces"). A generator places its new pieces
     with nsoFreeSpot, which parks what does not fit past the plate's edge. spill(ids) takes each of those pieces (models
     ids, just made on the active bed, their addModels Undo entry the last on its line) to the next bed with room, adding
     beds as needed, up to six. Each bed that takes some gets its own addModels Undo entry for them, and they leave the
     active bed's entry. A piece bigger than the plate, or with six beds full, stays where it was put.
     The bed left active is the one the generator ran on when any of its pieces stayed there, else the first that took
     some. Returns { moved, stuck, plates: [numbers that took pieces] }. */
  function spill(ids) {
    ensure();
    var res = { moved: 0, stuck: 0, plates: [] };
    var want = {}; (ids || []).forEach(function (id) { want[id] = true; });
    var pl = plate(), E = 0.01;
    var fpOf = function (p) { return typeof placedFootprint === 'function' ? placedFootprint(p) : null; };
    var off = state.placed.filter(function (p) {
      if (!p || p.sourceId == null || !want[p.sourceId]) return false;
      var f = fpOf(p);
      return f && (f.minx < -pl.w / 2 - E || f.maxx > pl.w / 2 + E || f.minz < -pl.d / 2 - E || f.maxz > pl.d / 2 + E);
    });
    if (!off.length) return res;
    var fits = off.filter(function (p) { var f = fpOf(p); return f.maxx - f.minx <= pl.w + E && f.maxz - f.minz <= pl.d + E; });
    res.stuck = off.length - fits.length;
    if (!fits.length || busyReason() || typeof nsoFreeSpot !== 'function') { res.stuck = off.length; return res; }

    var home = active, grew = false, byBed = {};
    var recs = fits.map(function (p) {
      return { p: p, m: state.models.find(function (x) { return x.id === p.sourceId; }) || null, x: p.x, z: p.z };
    });
    var moving = {}; recs.forEach(function (r) { moving[r.p.sourceId] = true; });
    var top = state.undoStack[state.undoStack.length - 1];
    if (typeof clearSelectionOutline === 'function') clearSelectionOutline();
    recs.forEach(function (r) { takeOff(beds[home], r.p, r.m); });

    var cur = home + 1, back = [];
    recs.forEach(function (r) {
      for (;;) {
        if (cur >= beds.length) {
          if (beds.length >= MAX_BEDS) { back.push(r); return; }
          beds.push(newBed()); grew = true;
        }
        if (active !== cur) swap(cur, { teardown: false });
        putOn(r.p, r.m, state.placed.length, state.models.length);
        var at = nsoFreeSpot(r.p, { x: 0, z: 0 });
        if (at.onBed) {
          if (typeof applyPlacedXZ === 'function') applyPlacedXZ(r.p, at.x, at.z);
          else { r.p.x = at.x; r.p.z = at.z; r.p.mesh.position.x = at.x; r.p.mesh.position.z = at.z; }
          if (typeof nsoInvalidatePlacedBounds === 'function') nsoInvalidatePlacedBounds(r.p);
          (byBed[cur] = byBed[cur] || []).push(r.p.sourceId);
          res.moved++;
          return;
        }
        takeOff(beds[cur], r.p, r.m);
        cur++;
      }
    });
    /* each bed that took pieces: one Undo entry for them, on its own line */
    Object.keys(byBed).map(Number).sort(function (a, b) { return a - b; }).forEach(function (i) {
      if (active !== i) swap(i, { teardown: false });
      pushUndo({ type: 'addModels', ids: byBed[i].slice(), editId: null, cutT: state.cutT });
      res.plates.push(i + 1);
    });
    /* six beds full: what is left goes back where the generator put it */
    if (back.length) {
      if (active !== home) swap(home, { teardown: false });
      back.forEach(function (r) {
        delete moving[r.p.sourceId];
        r.p.x = r.x; r.p.z = r.z; r.p.mesh.position.x = r.x; r.p.mesh.position.z = r.z;
        putOn(r.p, r.m, state.placed.length, state.models.length);
      });
      res.stuck += back.length;
    }
    /* the generator's own Undo entry keeps only what stayed on its bed */
    var H = active === home ? state : beds[home];
    var stack = H.undoStack || [];
    if (top && top.type === 'addModels' && stack[stack.length - 1] === top) {
      top.ids = (top.ids || []).filter(function (id) { return !moving[id]; });
      if (!top.ids.length) stack.pop();
    }
    var stayed = (H.placed || []).some(function (p) { return p && want[p.sourceId]; });
    var end = stayed || !res.plates.length ? home : res.plates[0] - 1;
    if (active !== end) swap(end, { teardown: false });
    if (grew) framePlateHome();
    syncButtons();
    return res;
  }

  /* Every bed's models, the active bed's first: what a new piece's number is counted over (app-core.js nsoAllModels),
     so "Cradle 3" on Plate 2 is not a second "Cradle 1". */
  function allModels() {
    var out = (state.models || []).slice();
    beds.forEach(function (b, i) { if (i !== active && b.models) out = out.concat(b.models); });
    return out;
  }

  /* A 3MF's piece onto the bed its file puts it on (app-core.js bambuPlates3MF). */
  function seatOn(model, i) { return carry(model, i); }

  /* The footprints on a bed, in its own frame: [x0, z0, x1, z1] each. */
  function footprintsOf(h) {
    var out = [];
    (h.placed || []).forEach(function (p) {
      if (!p || !p.mesh || !p.mesh.geometry) return;
      var g = p.mesh.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      p.mesh.updateMatrix();
      var b = g.boundingBox.clone().applyMatrix4(p.mesh.matrix);
      out.push([b.min.x, b.min.z, b.max.x, b.max.z]);
    });
    return out;
  }
  /* The first free spot for a w x d footprint, back row first, left to right; null when there is none. */
  function spotOn(h, w, d) {
    var pl = plate(), rects = footprintsOf(h);
    var x0 = -pl.w / 2 + EDGE + w / 2, x1 = pl.w / 2 - EDGE - w / 2, z0 = -pl.d / 2 + EDGE + d / 2, z1 = pl.d / 2 - EDGE - d / 2;
    if (x0 > x1 + 1e-6 || z0 > z1 + 1e-6) return null;
    for (var z = z0; z <= z1 + 1e-6; z += STEP) {
      for (var x = x0; x <= x1 + 1e-6; x += STEP) {
        var hit = null;
        for (var k = 0; k < rects.length; k++) {
          var r = rects[k];
          if (x + w / 2 + GAP > r[0] && x - w / 2 - GAP < r[2] && z + d / 2 + GAP > r[1] && z - d / 2 - GAP < r[3]) { hit = r; break; }
        }
        if (!hit) return { x: x, z: z };
        x = Math.max(x, hit[2] + GAP + w / 2 - STEP);      // past the piece in the way
      }
    }
    return null;
  }
  /* SEAT: a new piece (not the first on an empty plate - that stands at the centre, as ever) onto the first free spot of the
     active bed, else of each bed after it, a bed added when they are all full. Returns where, on the bed it is now on;
     null when it fits no plate (too big, or six plates full): then it goes where it always went. */
  function seat(model) {
    ensure();
    var pl = plate(), w = model.size.x, d = model.size.z;
    if (w > pl.w - 2 * EDGE || d > pl.d - 2 * EDGE) return null;
    for (var i = active; i < MAX_BEDS; i++) {
      var at;
      if (i < beds.length) at = spotOn(holder(beds[i]), w, d);
      else at = { x: -pl.w / 2 + EDGE + w / 2, z: -pl.d / 2 + EDGE + d / 2 };
      if (at) return carry(model, i) ? at : null;
    }
    return null;
  }

  // ---------------------------------------------------------------- the + plate button

  function syncButtons() {
    var btn = document.getElementById('btn-add-plate');
    if (btn) {
      var full = count() >= MAX_BEDS;
      btn.disabled = full;
      btn.title = full ? 'Six plates is the most' : 'Add a plate (up to six): 1 2 3 across the back, 4 5 6 in front';
    }
    if (typeof nsoCtxMenuRefresh === 'function') nsoCtxMenuRefresh();
  }

  function wire() {
    var btn = document.getElementById('btn-add-plate');
    if (btn && btn.dataset.nsoWired !== '1') {
      btn.dataset.nsoWired = '1';
      btn.addEventListener('click', add);
    }
    syncButtons();
  }
  if (typeof document !== 'undefined' && document.getElementById) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
    else wire();
  }

  return {
    MAX: MAX_BEDS,
    count: count, activeIndex: activeIndex, activeNumber: activeNumber, canDelete: canDelete,
    add: add, activate: activate, deleteActive: deleteActive, movePiece: movePiece, moveGroup: moveGroup, refused: function () { return refused; }, undoMove: undoMove,
    afterPlateBuilt: afterPlateBuilt, setGridVisible: setGridVisible, plateSizeChanged: plateSizeChanged,
    layoutBox: layoutBox, frameView: frameView, layoutReach: layoutReach, offsetOf: offsetOf, bedAt: bedAt,
    pickBed: pickBed, notePress: notePress, releasePress: releasePress, activateUnder: activateUnder,
    dropTarget: dropTarget, busyReason: busyReason, stashedRoots: stashedRoots, info: info,
    importBase: importBase, importDone: importDone, seatOn: seatOn, seat: seat, cloneOverflow: cloneOverflow, spill: spill, allModels: allModels, spotOn: function (i, w, d) { ensure(); return beds[i] ? spotOn(holder(beds[i]), w, d) : null; }
  };
})();
if (typeof window !== 'undefined') window.NSO_BEDS = NSO_BEDS;
