/* THREE, OrbitControls, STLLoader loaded as globals from index.html */

// ===================== Plate Presets =====================
const PLATES = {
  a1mini: { name: 'Bambu A1 Mini', w: 180, d: 180 },
  a1:     { name: 'Bambu A1 / X1C', w: 256, d: 256 },
  // exclude: the printer's no-print area [x0, y0, x1, y1] in its own mm, from the front-left corner (Studio's bed_exclude_area: the P1S's
  // 18 x 28 corner, where the wiper and purge chute are). Drawn on the plate (buildPlateExclude); Slice refuses a piece in it (app-print.js).
  p1s:    { name: 'Bambu P1S', w: 256, d: 256, exclude: [0, 0, 18, 28] },
  prusa:  { name: 'Prusa MK4 / MK3S', w: 250, d: 210 },
  ender:  { name: 'Creality Ender 3', w: 220, d: 220 },
  custom: { name: 'Custom', w: 180, d: 180 }
};

// ===================== State =====================
const state = {
  plate: 'a1mini',
  models: [],
  placed: [],
  scene: null,
  camera: null,
  renderer: null,
  controls: null,
  plateMesh: null,
  plateGrid: null,
  // Plate grid: 'on' | 'off' | 'auto'. On at load; auto = visible only while
  // a piece is actually being positioned. Snap is a separate, off-by-default
  // assist.
  plateGridMode: 'on',
  plateGridSnap: false,
  plateGridAutoHoldUntil: 0,
  plateBorder: null,
  plateTicks: [],
  modelGroup: null,
  ready: false,
  selectedIndex: -1,
  raycaster: null,
  pointer: null,
  editId: null,
  cutT: 0.5,
  cutDragging: false,
  cutDragFrom: null,     // where a blade drag started on the piece (its frame)
  cutHelper: null,
  previewMesh: null,
  cutterOpen: false,
  cutTool: null,         // 'cut' | 'crop': which card armed the cutter (app-cut.js)
  cutMiterDeg: 0,        // the Cut card's mitre wheel; 0 = square
  cropAxis: null,        // Crop X / Crop Z (app-crop.js); null = as resolveAxis decides
  moveDragging: false,
  moveIndex: -1,
  moveGrab: { x: 0, z: 0, y: 0 },
  moveGrabbing: false,      // Lift's drop (app-grab-drop.js) carries this drag
  moveMoved: false,         // a flat drag has moved the piece: the release settles its height
  moveUndoFrom: null,
  rightPress: null,   // a right press not yet a pan or a click (onCanvasContextMenu)
  undoStack: [],
  redoStack: [],      // entries Undo took off undoStack, newest last (redoLast)
  cameraFramed: false,
  cutAxis: null,
  // The plate lock (app-poslock.js): one flag for the whole arrangement,
  // deliberately NOT a per-piece m.posLock. Read through nsoPlateLocked().
  plateLock: false,
  joinPartnerId: null,
  joinHullId: null,
  joinPickMode: false,
  joinArmed: null,
  joinSession: false,
  /* The Subtract card picks its own A and B (app-join.js, startSubtractFlow) on
     the Join slots, so the Join card is not visited. True while that run of picks
     owns the session: the click on A arms B by itself, and shutting the card
     ends it. clearJoinSlots() puts it down with the slots. */
  subtractFlow: false,
  joinFaceA: null,
  joinFaceB: null,
  /* Triple join's third slot. Held here with the rest of the Join slots so
     the one place that clears a Join session clears this too - a stale C is
     exactly the kind of leftover that makes a pair tool act on a piece the
     user thinks they retired. See app-join-triple.js. */
  joinThirdId: null,
  joinFaceC: null,
  joinUseFaces: false,
  faceHelper: null,
  softenArmed: false,
  capArmed: false,
  // Center lock: armed = the next canvas click picks the target point on A;
  // target = the point it picked, tagged with the piece it was picked on.
  centerLockArmed: false,
  centerLockTarget: null,
  // The one stored face pick: set by storeFacePick, read by getFacePick.
  facePick: null,
  edgeTreat: 'fillet',
  xray: false
};

let nextId = 1;
function getSTLLoader() {
  if (typeof THREE === 'undefined') throw new Error('THREE missing');
  const Ctor = THREE.STLLoader;
  if (!Ctor) throw new Error('THREE.STLLoader missing - check script tags');
  return new Ctor();
}
const loader = { parse: function (data) { return getSTLLoader().parse(data); } };

const NUDGE_MM = 2;
const UNDO_MAX = 40;
const MIN_CUT_SIDE_MM = 1; // allow 1 mm steps; still refuse zero-width
const KERF_MM = 1.0; // material removed at the blade — join still kisses this
const SPLIT_VIEW_GAP_MM = 8; // extra plate space after split so edges are readable. Not cut.
const PIECE_COLOR = 0x38bdf8;
const SELECT_COLOR = 0xf43f5e;
const CHAMFER_MM = 0.8; // mild soft edge on cut face (bevel band)
const CHAMFER_MITER = 2.0; // miter limit - sharp corners become bevels

function updateUndoBtn() {
  const btn = document.getElementById('btn-undo');
  if (!btn) return;
  const has = state.undoStack.length > 0;
  btn.disabled = !has;
  btn.classList.toggle('is-ready', has);
  btn.title = has ? ('Undo (' + state.undoStack.length + ') - Ctrl+Z') : 'Nothing to undo yet';
  const redo = document.getElementById('btn-redo');
  if (redo) {
    const any = state.redoStack.length > 0;
    redo.disabled = !any;
    redo.classList.toggle('is-ready', any);
    redo.title = any ? ('Redo (' + state.redoStack.length + ') - Shift+Ctrl+Z') : 'Nothing to redo';
  }
  if (typeof nsoCtxMenuRefresh === 'function') nsoCtxMenuRefresh();
}
/* ---- GEOMETRY LIFECYCLE ---------------------------------------------------
   three.js keeps the renderer's state for every geometry it has drawn - the
   GPU buffers, the bindings that hold its attribute arrays, its count in
   renderer.info - until dispose() is called. The geometry OBJECT can be
   collected and the arrays stay (measured: perf-bisect yaw+undo, +1 geometry
   and ~65 MB a cycle on the vase). A geometry is disposed exactly when
   nothing the user can still reach names it. Reachable is: the plate
   (state.models, state.placed, with each piece's mesh and poseHome), whatever
   is in the scene, every entry still on state.undoStack, every item on
   state.redoStack (the entry and the plate snapshot taken before its Undo).

   The moments a geometry stops being reachable are where entries leave the two
   stacks. Each of those places hands nsoReleaseGeometries the geometries the
   leaving entries named, AFTER the stacks hold what stays; it keeps any that
   something still names and disposes the rest. Undo itself disposes nothing: the
   geometry it takes off the piece is on state.redoStack.

   poseHome.chain is a WeakSet and only answers "is this geometry one of the
   run?" about the piece's current geometry, so it names nothing a geometry
   needs to be kept for. Dispose is never fatal: a geometry drawn again after
   it is uploaded again. */
function nsoGeometriesNamed(root, into) {
  const seen = new Set();
  (function walk(v, depth) {
    if (!v || typeof v !== 'object' || depth > 8 || seen.has(v)) return;
    if (v.isBufferGeometry) { into.add(v); return; }
    if (v.isObject3D) {
      v.traverse(o => { if (o.geometry && o.geometry.isBufferGeometry) into.add(o.geometry); });
      return;
    }
    seen.add(v);
    if (Array.isArray(v)) {
      if (v.length && typeof v[0] !== 'object') return;      // a list of numbers, not of things
      v.forEach(x => walk(x, depth + 1));
    } else {
      const tag = Object.prototype.toString.call(v), proto = Object.getPrototypeOf(v);
      if (tag === '[object Map]' || tag === '[object Set]') v.forEach(x => walk(x, depth + 1));
      else if (proto === null || Object.getPrototypeOf(proto) === null) Object.keys(v).forEach(k => walk(v[k], depth + 1));   // a plain object, not a Vector3 or a Material
    }
  })(root, 0);
  return into;
}
function nsoReleaseGeometries(candidates) {
  const gone = new Set((candidates || []).filter(g => g && g.isBufferGeometry));
  if (!gone.size) return 0;
  const held = new Set();
  nsoGeometriesNamed(state.models, held);
  nsoGeometriesNamed(state.placed, held);
  nsoGeometriesNamed(state.scene, held);
  nsoGeometriesNamed(state.undoStack, held);
  nsoGeometriesNamed(state.redoStack, held);
  // the beds that are not active (app-beds.js): their lists and both of their stacks
  if (typeof NSO_BEDS !== 'undefined') NSO_BEDS.stashedRoots().forEach(r => nsoGeometriesNamed(r, held));
  let n = 0;
  gone.forEach(g => { if (!held.has(g) && typeof g.dispose === 'function') { g.dispose(); n++; } });
  return n;
}
/* What a pose bake or a Seal named: the geometry it took the piece off
   (entry.prevGeometry) and the one it put on, which geoOf(index) (a pose bake,
   by placed index) or geoOfModel(modelId) (a Seal, by model) reads off whatever
   shows the piece after the op - the plate snapshot of a redo item, or the live
   piece. The other ops in UNDO_REPLACE_LABEL swap a geometry the same way and
   still leak it; each joins the sealReplace test below once it is checked. */
function nsoPoseBakeGeometries(entry, geoOf, geoOfModel) {
  const out = [];
  if (!entry) return out;
  if (entry.type === 'stepGroup') (entry.steps || []).forEach(s => out.push(...nsoPoseBakeGeometries(s, geoOf, geoOfModel)));
  else if (entry.type === 'poseBake') { out.push(entry.prevGeometry); if (geoOf) out.push(...[].concat(geoOf(entry.index))); }
  else if (entry.type === 'sealReplace') { out.push(entry.prevGeometry); if (geoOfModel) out.push(...[].concat(geoOfModel(entry.modelId))); }
  return out;
}
/* The geometries a stack item named when it left: an undo entry on its own
   (what it took the piece off), a redo item with its snapshot (and what it put on). */
function nsoLeavingGeometries(items) {
  const out = [];
  (items || []).forEach(it => {
    if (it && it.post) {
      const post = it.post;
      out.push(...nsoPoseBakeGeometries(it.entry, i => {
        const e = post.placed && post.placed[i];
        return e ? [e.geo, e.fields && e.fields.geometry] : [];
      }, id => {
        const g = [];
        (post.models || []).forEach(e => { if (e.ref && e.ref.id === id) g.push(e.fields && e.fields.geometry); });
        (post.placed || []).forEach(e => { if (e.fields && e.fields.sourceId === id) g.push(e.geo, e.fields.geometry); });
        return g;
      }));
    } else out.push(...nsoPoseBakeGeometries(it, null));
  });
  return out;
}
/* The redo stack emptied: its items leave. Releases after the caller has
   settled what stays on the stacks. */
function nsoDropRedo() {
  const left = state.redoStack;
  state.redoStack = [];
  return nsoLeavingGeometries(left);
}
function pushUndo(entry) {
  if (!entry || !entry.type) return;
  // A new action: what Undo had set aside can no longer be re-applied.
  const leaving = nsoDropRedo();
  // A mesh swap and the paint on it belong to the same step: snapshot the
  // paint here so one Undo puts back both without every call site knowing.
  if (entry.prevMask === undefined && entry.modelId != null && typeof nsoMaskSnapshot === 'function') {
    const mm = state.models.find(x => x.id === entry.modelId);
    if (mm) entry.prevMask = nsoMaskSnapshot(mm);
  }
  // The non-solid flag is part of the same step for the same reason: a bake
  // that hands back a piece carrying a second, free-hanging shell sets it
  // (Skin's free layer), so one Undo has to take it off with the geometry.
  if (entry.prevNonSolid === undefined && entry.modelId != null) {
    const mn = state.models.find(x => x.id === entry.modelId);
    if (mn) entry.prevNonSolid = !!mn.nonSolid;
  }
  // And the skin provenance record (app-skin.js), for the third time the same
  // reason: a Skin bake writes it about the geometry it just made, so undoing
  // that geometry has to take the record with it or the piece would claim a
  // relief it no longer has.
  if (entry.prevSkin === undefined && entry.modelId != null) {
    const ms = state.models.find(x => x.id === entry.modelId);
    if (ms) entry.prevSkin = ms.skin || null;
  }
  // And the piece's editable history (app-history.js, the Lathe and the Router): one Undo puts back the mesh and
  // the steps that made it. Histories are never edited in place, so the reference is the history as it was.
  if (entry.prevHistory === undefined && entry.modelId != null) {
    const mh = state.models.find(x => x.id === entry.modelId);
    if (mh) entry.prevHistory = mh.history || null;
  }
  state.undoStack.push(entry);
  if (state.undoStack.length > UNDO_MAX) leaving.push(...nsoLeavingGeometries([state.undoStack.shift()]));
  nsoReleaseGeometries(leaving);
  updateUndoBtn();
}
function clearUndo() {
  const leaving = nsoLeavingGeometries(state.undoStack).concat(nsoDropRedo());
  state.undoStack = [];
  nsoReleaseGeometries(leaving);
  updateUndoBtn();
}
/* The ops that undo by putting one piece's geometry back, and what each one
   calls itself on the status line. It is the gate as well as the label: a type
   absent from here is not handled by that branch, so a new op is one row, not a
   condition in two places that can disagree. Read with hasOwnProperty, never as
   a bare truthiness test: an entry type of 'constructor' would otherwise walk
   the prototype chain and enter a branch that expects prevGeometry. */
const UNDO_REPLACE_LABEL = {
  softenReplace: 'Undo: Soften reverted',
  capReplace: 'Undo: Cap reverted',
  sealReplace: 'Undo: Seal reverted',
  solidifyReplace: 'Undo: Solidify reverted',
  thickenReplace: 'Undo: Thicken reverted',
  smoothReplace: 'Undo: Smooth reverted',
  skinReplace: 'Undo: Skin reverted',
  textureReplace: 'Undo: Texture reverted',
  carveReplace: 'Undo: Carve reverted',
  notchReplace: 'Undo: Notch reverted',
  punchReplace: 'Undo: Punch reverted',
  threadExtend: 'Undo: thread length put back',
  textReplace: 'Undo: Text reverted',
  weaveReplace: 'Undo: Weave reverted',
  wrapReplace: 'Undo: Wrap reverted',
  scaleReplace: 'Undo: Scale reverted',
  deleteReplace: 'Undo: Delete reverted',
  brushReplace: 'Undo: Brush reverted',
  seatSurfaceReplace: 'Undo: Seat here reverted',
  dropSeatReplace: 'Undo: Drop reverted',
  extendReplace: 'Undo: Extend reverted',
  bendReplace: 'Undo: Bend reverted',
  tubeEdgeReplace: 'Undo: Tube edge reverted',
  tubeNeckReplace: 'Undo: Neck reverted',
  rodNeckReplace: 'Undo: Cylinder neck reverted',
  rodBranchReplace: 'Undo: Branch reverted',
  tubeBranchReplace: 'Undo: Tube branch reverted',
  squareReducerReplace: 'Undo: Square reducer reverted',
  squareNeckReplace: 'Undo: Square neck reverted',
  squareBranchReplace: 'Undo: Square branch reverted',
  closeReplace: 'Undo: Close reverted',
  mirrorReplace: 'Undo: Mirror reverted',
  cropReplace: 'Undo: Crop reverted',
  plateCutReplace: 'Undo: Whole-plate cut reverted',
  cropMove: 'Undo: Move reverted',
  wheelReplace: 'Undo: Pottery Wheel reverted',
  latheReplace: 'Undo: Lathe reverted',
  routerReplace: 'Undo: Router cut reverted',
  hollowReplace: 'Undo: Hollow reverted',
  fillReplace: 'Undo: Fill reverted',
  fattenReplace: 'Undo: Fatten reverted',
  attachReplace: 'Undo: Attach reverted',
  interlockReplace: 'Undo: Interlock reverted',
  bossReplace: 'Undo: Step / Boss reverted',
  drawConnectReplace: 'Undo: Draw > Connect reverted',
  blendReplace: 'Undo: Blend reverted',
  featureSizeReplace: 'Undo: Feature size reverted',
  scaleZonesReplace: 'Undo: Scale zones reverted',
  detachReplace: 'Undo: Detach reverted',
  reattachReplace: 'Undo: Reattach reverted',
  stockReplace: 'Undo: Stock adjustment reverted',
  ringReplace: 'Undo: Ring / rod size reverted',
  offsetReplace: 'Undo: Offset reverted',
  liftReplace: 'Undo: Lift reverted',
  foamReplace: 'Undo: Foam reverted',
  patchReplace: 'Undo: Patch reverted',
  bridgeReplace: 'Undo: Bridge reverted',
  pullReplace: 'Undo: Pull reverted',
  limbReplace: 'Undo: Limb reverted',
  mergeShellsReplace: 'Undo: Merge shells reverted'
};

/* Undo, then the helper rule (nso-helpers.js): a helper drawn after the step
   just undone shows state that is gone, so its tool redraws it or it goes. */
function undoLast() {
  const top = state.undoStack[state.undoStack.length - 1];
  const before = top ? nsoWorldSnapshot() : null;
  const fpBefore = top ? nsoWorldFingerprint() : '';
  const r = undoLastStep();
  if (r && r.refused) return r;     // a bed move that cannot be undone yet (app-beds.js): nothing happened
  if (typeof nsoHelpers !== 'undefined') nsoHelpers.afterUndo();
  if (top) {
    const expect = nsoWorldFingerprint();
    let leaving;
    if (top.onUndone || before.volatile || expect === fpBefore) {
      // not redoable: nothing is set aside, and what the Undo took off leaves with the old line
      leaving = nsoDropRedo().concat(nsoLeavingGeometries([{ entry: top, post: before }]));
    } else {
      state.redoStack.push({ entry: top, post: before, expect: expect });
      leaving = state.redoStack.length > UNDO_MAX ? nsoLeavingGeometries([state.redoStack.shift()]) : [];
    }
    nsoReleaseGeometries(leaving);
    updateUndoBtn();
  }
  if (typeof cutAfterPoseUndo === 'function') cutAfterPoseUndo();      // the Cut card's Rotate piece wheel reads the pose that came back
  if (typeof nsoPaintSelLook === 'function') nsoPaintSelLook();   // a Select all group still standing: its look on the meshes the Undo put back
  return r;
}

/* REDO. Undo sets the entry it took off aside on state.redoStack, with the
   plate as it stood the moment BEFORE the Undo - the post-action state, which
   the entry itself does not hold (entries keep the state to go back TO).
   Redo puts that snapshot back and the entry back on the undo stack, so one
   Redo is one step forward and the Undo after it is the entry's own Undo. The
   tool is never re-run.

   The snapshot is the plate's two lists and what rides with them, taken by
   reference where the app only ever swaps (geometry, rawTris, meshes) and by
   value where it edits in place (size, centerOffset, the pose numbers).
   pushUndo empties the stack: any new action ends the line. So does a plate
   that is not the one the Undo left (nsoWorldFingerprint) - an upload, a
   Clear plate, an Optimize and the rest of what has no Undo of its own would
   otherwise be overwritten by a Redo. Steps with an onUndone (G-scope Lift,
   the Supports card) keep state of their own that a snapshot of the plate
   does not hold; they are not redoable and an Undo of one empties the stack. */
const REDO_LABEL = {
  movePlaced: 'move re-applied', groupMovePlaced: 'group move re-applied', posePlaced: 'pose re-applied', addModels: 'clone re-applied', nestRestore: 'Optimize re-applied',
  splitReplace: 'Cut re-applied', joinReplace: 'Join re-applied', subtractReplace: 'Subtract re-applied',
  removePlaced: 'piece removed again', removeModel: 'model removed again',
  plateCutReplace: 'whole-plate cut re-applied'
};
function nsoCopyFields(o) {
  const f = Object.assign({}, o);
  ['size', 'centerOffset'].forEach(k => {
    const v = o[k];
    if (v && typeof v === 'object') f[k] = (typeof v.clone === 'function') ? v.clone() : { x: v.x, y: v.y, z: v.z };
  });
  return f;
}
function nsoRestoreFields(o, f) {
  Object.keys(o).forEach(k => { if (!(k in f)) delete o[k]; });
  Object.assign(o, nsoCopyFields(f));
}
function nsoWorldFingerprint() {
  const g = x => (x && x.geometry && x.geometry.uuid) || '';
  const ms = state.models.map(m => [m.id, g(m), m.rawTris ? m.rawTris.length : 0, m.nonSolid ? 1 : 0, m.posLock ? 1 : 0,
    (typeof nsoMaskCount === 'function') ? nsoMaskCount(m) : 0].join(':'));
  const ps = state.placed.map(p => [p.sourceId, g(p), p.x, p.z, p.rotY || 0, p.flipX ? 1 : 0, p.tipX || 0, p.tipZ || 0,
    p.tiltX || 0, p.tiltZ || 0, p.liftY || 0].join(':'));
  return ms.join('|') + '#' + ps.join('|') + '#' + (state.plateLock ? 1 : 0);
}
function nsoWorldSnapshot() {
  const snap = { models: [], placed: [], volatile: false };
  state.models.forEach(m => snap.models.push({
    ref: m, fields: nsoCopyFields(m),
    mask: (typeof nsoMaskSnapshot === 'function') ? nsoMaskSnapshot(m) : null
  }));
  state.placed.forEach(p => {
    if (p.mesh && p.mesh.userData && p.mesh.userData.editPreview) snap.volatile = true;
    const f = nsoCopyFields(p);
    f.outline = null;
    const mt = p.mesh && p.mesh.material;
    snap.placed.push({
      ref: p, fields: f, mesh: p.mesh || null,
      geo: p.mesh ? p.mesh.geometry : null,   // a pose bake's Undo swaps it on the same mesh
      pos: p.mesh ? p.mesh.position.clone() : null,
      rot: p.mesh ? p.mesh.rotation.clone() : null,
      scl: p.mesh ? p.mesh.scale.clone() : null,
      look: (mt && mt.color) ? { color: mt.color.getHex(), emissive: mt.emissive ? mt.emissive.getHex() : 0,
                                 emissiveIntensity: mt.emissiveIntensity } : null
    });
  });
  snap.editId = state.editId;
  snap.selectedIndex = state.selectedIndex;
  snap.plateLock = !!state.plateLock;
  snap.cutterOpen = !!state.cutterOpen;
  snap.cutT = state.cutT;
  return snap;
}
/* The snapshot keeps outline: null, so the restore below writes null over the live p.outline. The selOutline it
   named is still parented on the mesh; left there, the refreshOutline after the restore has nothing to strip
   and adds a second (every Redo, one more). Take it off the mesh and dispose it before the reference goes. */
function nsoDropOutline(p) {
  const o = p && p.outline;
  if (!o) return;
  if (o.parent) o.parent.remove(o);
  if (o.geometry) o.geometry.dispose();
  if (o.material) o.material.dispose();
}
/* The other way an outline is left behind: it is a CHILD of its mesh, so a mesh taken off the plate (the piece was
   rebuilt, an Undo swapped it) goes on carrying the line it had, and a Redo that puts the mesh back puts the line back
   with it - next to the one refreshOutline then draws. p.outline names only the live one; strip what the mesh holds. */
function nsoDropStrayOutlines(mesh) {
  if (!mesh || !mesh.children) return;
  mesh.children.filter(c => c && c.name === 'selOutline').forEach(o => {
    mesh.remove(o);
    if (o.geometry) o.geometry.dispose();
    if (o.material) o.material.dispose();
  });
}
function nsoWorldRestore(snap) {
  const keep = new Set(snap.placed.map(e => e.mesh).filter(Boolean));
  state.placed.forEach(p => {
    if (!p.mesh) return;
    if (p.mesh.parent) p.mesh.parent.remove(p.mesh);
    if (!keep.has(p.mesh) && p.mesh.material && !Array.isArray(p.mesh.material)) p.mesh.material.dispose();
  });
  state.models = snap.models.map(e => { nsoRestoreFields(e.ref, e.fields); return e.ref; });
  state.placed = snap.placed.map((e, i) => {
    nsoDropOutline(e.ref);
    nsoRestoreFields(e.ref, e.fields);
    const p = e.ref;
    if (e.mesh) {
      p.mesh = e.mesh;
      if (e.geo) p.mesh.geometry = e.geo;
      p.mesh.position.copy(e.pos); p.mesh.rotation.copy(e.rot); p.mesh.scale.copy(e.scl);
      p.mesh.userData.placedIndex = i;
      nsoDropStrayOutlines(p.mesh);
      const mt = p.mesh.material;
      if (mt && e.look) { mt.color.setHex(e.look.color); mt.emissive.setHex(e.look.emissive); mt.emissiveIntensity = e.look.emissiveIntensity; }
      if (state.modelGroup) state.modelGroup.add(p.mesh);
      p.mesh.updateMatrixWorld(true);
    }
    nsoInvalidatePlacedBounds(p);
    return p;
  });
  snap.models.forEach(e => {
    if (e.mask && typeof nsoMaskRestore === 'function') nsoMaskRestore(e.ref, e.mask);
  });
  state.plateLock = snap.plateLock;
  removeCutHelper();
  state.previewMesh = null;
  state.cutterOpen = snap.cutterOpen;
  if (snap.cutT != null) state.cutT = snap.cutT;
  state.editId = state.models.some(m => m.id === snap.editId) ? snap.editId : null;
  state.selectedIndex = (snap.selectedIndex >= 0 && snap.selectedIndex < state.placed.length) ? snap.selectedIndex : -1;
  state.placed.forEach(p => { if (typeof refreshOutline === 'function') refreshOutline(p); });
  renderModelList(); updateOptimizeButton(); updateCutterUI(); updateEditSize(); updateAdjustUI();
  if (typeof nsoMaskRepaint === 'function') nsoMaskRepaint();
  if (typeof nsoPosLockRefresh === 'function') nsoPosLockRefresh();
}
function clearRedo() {
  nsoReleaseGeometries(nsoDropRedo());
  updateUndoBtn();
}
/* Undo that is not the user's: a tool taking back its own live preview. It
   sets nothing aside for Redo. */
function undoLastDiscard() {
  const top = state.undoStack[state.undoStack.length - 1];
  // a pose bake (or Seal) taken back for good: what it put on the piece leaves with the entry
  const leaving = nsoPoseBakeGeometries(top, i => state.placed[i] && state.placed[i].mesh && state.placed[i].mesh.geometry, id => {
    const m = state.models.find(x => x.id === id), p = state.placed.find(x => x && x.sourceId === id);
    return [m && m.geometry, p && p.geometry, p && p.mesh && p.mesh.geometry];
  });
  const r = undoLastStep();
  if (typeof nsoHelpers !== 'undefined') nsoHelpers.afterUndo();
  nsoReleaseGeometries(leaving);
  return r;
}
function redoLast() {
  const r = state.redoStack[state.redoStack.length - 1];
  if (!r) { setStatus('Nothing to redo'); updateUndoBtn(); return; }
  if (nsoWorldFingerprint() !== r.expect) {
    clearRedo();
    setStatus('Nothing to redo - the plate changed after that Undo');
    return;
  }
  state.redoStack.pop();
  if (typeof nsoHelpers !== 'undefined') nsoHelpers.teardown('redo');
  if (typeof removeFaceHelper === 'function') removeFaceHelper();
  /* a pose bake goes forward the way it went the first time: the outline is moved to the geometry Redo puts back */
  if (r.entry.type === 'poseBake' && r.entry.outlineM && typeof nsoOutlineCarry === 'function') {
    const at = r.post.placed[r.entry.index];
    if (at && at.geo && at.ref === state.placed[r.entry.index]) nsoOutlineCarry(at.ref, at.geo, r.entry.outlineM);
  }
  nsoWorldRestore(r.post);
  state.undoStack.push(r.entry);
  if (state.undoStack.length > UNDO_MAX) nsoReleaseGeometries(nsoLeavingGeometries([state.undoStack.shift()]));
  updateUndoBtn();
  const say = r.entry.redoLabel || REDO_LABEL[r.entry.type] ||
    (UNDO_REPLACE_LABEL[r.entry.type] || '').replace(/^Undo: /, '').replace(/ reverted$/, ' re-applied');
  setStatus('Redo: ' + (say || r.entry.label || 'step re-applied'));
  if (typeof cutAfterPoseUndo === 'function') cutAfterPoseUndo();
  if (typeof nsoPaintSelLook === 'function') nsoPaintSelLook();
}

/* Every Undo branch puts back a piece's geometry its own way; the history that made that geometry
   (entry.prevHistory, taken by pushUndo) comes back with it here, once, for all of them. */
function undoLastStep() {
  const top = state.undoStack[state.undoStack.length - 1];
  const r = undoLastStepCore();
  if (top && top.prevHistory !== undefined && top.modelId != null) {
    const m = state.models.find(x => x.id === top.modelId);
    if (m) m.history = top.prevHistory;
  }
  return r;
}
function undoLastStepCore() {
  if (typeof removeFaceHelper === 'function') removeFaceHelper();
  const entry = state.undoStack.pop();
  updateUndoBtn();
  if (!entry) { setStatus('Nothing to undo'); return; }
  if (entry.type === 'stepGroup') {
    // One press that ran several ordinary steps (the Join card's JOIN: lock,
    // seat, lock, seat). Each step is undone by its own branch, last first,
    // so one Undo backs out the whole press.
    (entry.steps || []).slice().reverse().forEach(step => {
      state.undoStack.push(step);
      undoLastStep();
    });
    updateUndoBtn();
    setStatus(entry.label || 'Undo: reverted');
    return;
  }
  if (entry.type === 'nestRestore') {
    // Optimize (app-nest.js): the whole plate back as it was, the copies it added gone
    if (typeof nsoNestUndo === 'function') nsoNestUndo(entry);
    else nsoWorldRestore(entry.snap);
    return;
  }
  if (entry.type === 'addModels') {
    const ids = new Set(entry.ids || []);
    state.models = state.models.filter(m => !ids.has(m.id));
    // Remove cloned pieces from the plate too
    const kept = [];
    state.placed.forEach(p => {
      if (p && p.sourceId != null && ids.has(p.sourceId)) {
        if (p.mesh && p.mesh.parent) p.mesh.parent.remove(p.mesh);
        if (p.mesh && p.mesh.material) {
          if (Array.isArray(p.mesh.material)) p.mesh.material.forEach(m => m.dispose());
          else p.mesh.material.dispose();
        }
      } else {
        kept.push(p);
      }
    });
    state.placed = kept;
    state.placed.forEach((p, i) => { if (p.mesh) p.mesh.userData.placedIndex = i; });
    state.selectedIndex = -1;
    if (entry.editId != null && state.models.some(m => m.id === entry.editId)) state.editId = entry.editId;
    else state.editId = state.models.length ? state.models[state.models.length - 1].id : null;
    if (entry.cutT != null) state.cutT = entry.cutT;
    renderModelList(); updateOptimizeButton(); updateCutterUI(); updateEditSize(); updateAdjustUI();
    /* Cut's one-piece preview rebuilds the plate from a single model and empties
       state.placed. Crop's card is armed with no blade and keeps the whole plate
       up, and its CROP is an addModels step: its Undo must leave the plate alone. */
    if (state.cutterOpen && state.editId && state.cutTool !== 'crop') showEditPreview();
    else if (!state.models.length) { clearDisplayMeshes(); removeCutHelper(); state.previewMesh = null; }
    setStatus('Undo: removed cloned pieces');
    return;
  }
  if (entry.type === 'supportSwap') {
    // G-scope's individual support edits (app-gscope-support.js): Remove takes
    // one support piece off, Apply replaces it with a regenerated one. Undo
    // takes any piece the step added back off, and puts every removed piece
    // back - its model AND its placed entry, mesh and exact position kept -
    // where it was. One support is one whole piece, so this is the addModels /
    // removePlaced pair folded into one step, and it restores the model list
    // too, which removePlaced does not.
    const added = new Set(entry.addedIds || []);
    state.models = state.models.filter(m => !added.has(m.id));
    const kept = [];
    state.placed.forEach(p => {
      if (p && p.sourceId != null && added.has(p.sourceId)) {
        if (p.mesh && p.mesh.parent) p.mesh.parent.remove(p.mesh);
      } else {
        kept.push(p);
      }
    });
    state.placed = kept;
    (entry.removed || []).slice().reverse().forEach(r => {
      if (r.model && !state.models.some(m => m.id === r.model.id)) {
        state.models.splice(Math.min(r.modelIndex, state.models.length), 0, r.model);
      }
      if (r.placed) {
        state.placed.splice(Math.min(r.placedIndex, state.placed.length), 0, r.placed);
        if (r.placed.mesh && state.modelGroup) state.modelGroup.add(r.placed.mesh);
      }
    });
    state.placed.forEach((p, i) => { if (p.mesh) p.mesh.userData.placedIndex = i; });
    state.selectedIndex = -1;
    renderModelList(); updateOptimizeButton(); updateEditSize(); updateAdjustUI();
    // The Supports card (app-supports-card.js) keeps what it knows about a
    // piece - its beacon edits, the spots a build could not reach - with the
    // step, and puts it back here, as featureSwap's onUndone does for Lift.
    if (typeof entry.onUndone === 'function') {
      try { entry.onUndone(); } catch (err) { console.error('[undo] onUndone', err); }
    }
    setStatus(entry.label || 'Undo: support edit reverted');
    return;
  }
  if (entry.type === 'featureSwap') {
    // Detach and Reattach (app-detach.js): one step that changed two things.
    // One piece's geometry was swapped (entry.replace, a step of a type in
    // UNDO_REPLACE_LABEL) AND a piece was added (Detach: the flange) or used
    // up (Reattach: the flange, now part of the piece it went on). Pieces
    // added come off, pieces used up go back where they were, then the swap
    // is undone by the one branch that undoes swaps.
    const added = new Set(entry.addedIds || []);
    state.models = state.models.filter(m => !added.has(m.id));
    const keptPlaced = [];
    state.placed.forEach(p => {
      if (p && p.sourceId != null && added.has(p.sourceId)) {
        if (p.mesh && p.mesh.parent) p.mesh.parent.remove(p.mesh);
      } else {
        keptPlaced.push(p);
      }
    });
    state.placed = keptPlaced;
    (entry.removed || []).slice().reverse().forEach(r => {
      if (r.model && !state.models.some(m => m.id === r.model.id)) {
        state.models.splice(Math.min(r.modelIndex, state.models.length), 0, r.model);
      }
      if (r.placed) {
        state.placed.splice(Math.min(r.placedIndex, state.placed.length), 0, r.placed);
        if (r.placed.mesh && state.modelGroup) state.modelGroup.add(r.placed.mesh);
      }
    });
    state.placed.forEach((p, i) => { if (p.mesh) p.mesh.userData.placedIndex = i; });
    state.selectedIndex = -1;
    if (entry.replace) {
      state.undoStack.push(entry.replace);
      undoLastStep();
    }
    renderModelList(); updateOptimizeButton(); updateEditSize(); updateAdjustUI();
    if (typeof window.nsoDetachRefresh === 'function') window.nsoDetachRefresh();
    // A step taken in a view over the plate (G-scope's Lift) redraws that view.
    if (typeof entry.onUndone === 'function') {
      try { entry.onUndone(); } catch (err) { console.error('[undo] onUndone', err); }
    }
    setStatus(entry.label || 'Undo: reverted');
    return;
  }
  if (entry.type === 'splitReplace') {
    // Remove the two halves, restore the single original, clear plate view
    const ids = new Set(entry.newIds || []);
    const keptSiblings = (entry.siblings && entry.siblings.length)
      ? entry.siblings.slice()
      : state.models.filter(m => !ids.has(m.id) && (!entry.source || m.id !== entry.source.id));
    state.models = keptSiblings.slice();
    if (entry.source) {
      state.models.push(entry.source);
      state.editId = entry.source.id;
    } else if (entry.editId != null) {
      state.editId = entry.editId;
    }
    if (entry.cutT != null) state.cutT = entry.cutT;
    /* A cut made with the Cut card open leaves it open (entry.cutMemo, app-cut.js cutBladeMemo): the piece is back and the blade goes
       back on it where it stood. A cut made with the card shut still closes it, as before. */
    const keepCutter = !!(entry.cutMemo && entry.source);
    state.cutterOpen = keepCutter;
    state.previewMesh = null;
    state.selectedIndex = -1;
    removeCutHelper();
    clearPlaced();
    clearDisplayMeshes();
    renderModelList();
    updateOptimizeButton();
    updateCutterUI();
    updateEditSize();
    if (state.models.length >= 1) layoutUndoModels(state.models);
    updateAdjustUI();
    updateUndoBtn();
    setStatus('Undo: ' + state.models.length + ' piece(s) on plate');
    if (keepCutter && typeof cutRestoreAfterUndo === 'function') cutRestoreAfterUndo(entry.cutMemo, entry.source.id);
    return;
  }
  if (entry.type === 'joinReplace') {
    const mA = state.models.find(x => x.id === entry.aId);
    if (!mA) { setStatus('Undo: piece no longer exists'); return; }
    if (entry.aPrevMask !== undefined && typeof nsoMaskRestore === 'function') nsoMaskRestore(mA, entry.aPrevMask);
    mA.geometry = entry.aPrevGeometry;
    mA.rawTris = entry.aPrevRawTris;
    mA.rawAxis = entry.aPrevRawAxis;
    mA.centerOffset = entry.aPrevCenterOffset;
    mA.size = { x: entry.aPrevSize.x, y: entry.aPrevSize.y, z: entry.aPrevSize.z };

    // Restore B into the library.
    const bIdx = Math.min(entry.bSnapshot ? state.models.length : 0, state.models.length);
    if (entry.bSnapshot) state.models.splice(bIdx, 0, entry.bSnapshot);

    const placedA = state.placed.find(p => p && p.sourceId === mA.id);
    if (placedA) {
      const px = placedA.x, pz = placedA.z;
      if (placedA.mesh && state.modelGroup) {
        state.modelGroup.remove(placedA.mesh);
        if (placedA.mesh.material) {
          if (Array.isArray(placedA.mesh.material)) placedA.mesh.material.forEach(mt => mt.dispose());
          else placedA.mesh.material.dispose();
        }
      }
      const matA = new THREE.MeshStandardMaterial({
        color: 0x38bdf8, metalness: 0.05, roughness: 0.4,
        emissive: 0x0a3a5c, emissiveIntensity: 0.25
      });
      const meshA = new THREE.Mesh(mA.geometry, matA);
      meshA.position.set(px, mA.size.y / 2 + 0.3, pz);
      meshA.userData.sourceId = mA.id;
      state.modelGroup.add(meshA);
      placedA.mesh = meshA;
      placedA.geometry = mA.geometry;
      placedA.width = mA.size.x;
      placedA.depth = mA.size.z;
      placedA.height = mA.size.y;
      // Join/Subtract cleared A's pose when they drew the result at
      // identity. Undo puts the pre-op geometry back, so the pose goes back
      // with it, on the record and on the mesh.
      if (entry.aPrevPose) {
        Object.assign(placedA, entry.aPrevPose);
        nsoReseatPlacedPose(placedA);
      }
    }
    if (entry.bSnapshot && entry.poseB && state.modelGroup) {
      const matB = new THREE.MeshStandardMaterial({
        color: 0x4ade80, metalness: 0.05, roughness: 0.4,
        emissive: 0x14532d, emissiveIntensity: 0.2
      });
      const meshB = new THREE.Mesh(entry.bSnapshot.geometry, matB);
      meshB.position.set(entry.poseB.x, entry.bSnapshot.size.y / 2 + 0.3, entry.poseB.z);
      meshB.userData.sourceId = entry.bSnapshot.id;
      state.modelGroup.add(meshB);
      const insertAt = (entry.placedBIndex >= 0 && entry.placedBIndex <= state.placed.length)
        ? entry.placedBIndex : state.placed.length;
      state.placed.splice(insertAt, 0, {
        mesh: meshB, geometry: entry.bSnapshot.geometry, name: entry.bSnapshot.name,
        x: entry.poseB.x, z: entry.poseB.z,
        width: entry.bSnapshot.size.x, depth: entry.bSnapshot.size.z, height: entry.bSnapshot.size.y,
        yaw: 0, rotY: 0, flipX: false, tipX: 0, overflow: false, sourceId: entry.bSnapshot.id, outline: null
      });
      reindexPlacedMeshes();
    }
    updateEditSize();
    renderModelList();
    updateAdjustUI();
    updateUndoBtn();
    setStatus('Undo: Join reverted - two pieces restored');
    return;
  }
  if (entry.type === 'subtractReplace') {
    const mA = state.models.find(x => x.id === entry.aId);
    if (!mA) { setStatus('Undo: piece no longer exists'); return; }
    if (entry.aPrevMask !== undefined && typeof nsoMaskRestore === 'function') nsoMaskRestore(mA, entry.aPrevMask);
    mA.geometry = entry.aPrevGeometry;
    mA.rawTris = entry.aPrevRawTris;
    mA.rawAxis = entry.aPrevRawAxis;
    mA.centerOffset = entry.aPrevCenterOffset;
    mA.size = { x: entry.aPrevSize.x, y: entry.aPrevSize.y, z: entry.aPrevSize.z };

    const bIdx = Math.min(entry.bSnapshot ? state.models.length : 0, state.models.length);
    if (entry.bSnapshot) state.models.splice(bIdx, 0, entry.bSnapshot);

    const placedA = state.placed.find(p => p && p.sourceId === mA.id);
    if (placedA) {
      const px = placedA.x, pz = placedA.z;
      if (placedA.mesh && state.modelGroup) {
        state.modelGroup.remove(placedA.mesh);
        if (placedA.mesh.material) {
          if (Array.isArray(placedA.mesh.material)) placedA.mesh.material.forEach(mt => mt.dispose());
          else placedA.mesh.material.dispose();
        }
      }
      const matA = new THREE.MeshStandardMaterial({
        color: 0x38bdf8, metalness: 0.05, roughness: 0.4,
        emissive: 0x0a3a5c, emissiveIntensity: 0.25
      });
      const meshA = new THREE.Mesh(mA.geometry, matA);
      meshA.position.set(px, mA.size.y / 2 + 0.3, pz);
      meshA.userData.sourceId = mA.id;
      state.modelGroup.add(meshA);
      placedA.mesh = meshA;
      placedA.geometry = mA.geometry;
      placedA.width = mA.size.x;
      placedA.depth = mA.size.z;
      placedA.height = mA.size.y;
      // Join/Subtract cleared A's pose when they drew the result at
      // identity. Undo puts the pre-op geometry back, so the pose goes back
      // with it, on the record and on the mesh.
      if (entry.aPrevPose) {
        Object.assign(placedA, entry.aPrevPose);
        nsoReseatPlacedPose(placedA);
      }
    }
    if (entry.bSnapshot && entry.poseB && state.modelGroup) {
      const matB = new THREE.MeshStandardMaterial({
        color: 0x4ade80, metalness: 0.05, roughness: 0.4,
        emissive: 0x14532d, emissiveIntensity: 0.2
      });
      const meshB = new THREE.Mesh(entry.bSnapshot.geometry, matB);
      meshB.position.set(entry.poseB.x, entry.bSnapshot.size.y / 2 + 0.3, entry.poseB.z);
      meshB.userData.sourceId = entry.bSnapshot.id;
      state.modelGroup.add(meshB);
      const insertAt = (entry.placedBIndex >= 0 && entry.placedBIndex <= state.placed.length)
        ? entry.placedBIndex : state.placed.length;
      state.placed.splice(insertAt, 0, {
        mesh: meshB, geometry: entry.bSnapshot.geometry, name: entry.bSnapshot.name,
        x: entry.poseB.x, z: entry.poseB.z,
        width: entry.bSnapshot.size.x, depth: entry.bSnapshot.size.z, height: entry.bSnapshot.size.y,
        yaw: 0, rotY: 0, flipX: false, tipX: 0, overflow: false, sourceId: entry.bSnapshot.id, outline: null
      });
      reindexPlacedMeshes();
    }
    updateEditSize();
    renderModelList();
    updateAdjustUI();
    updateUndoBtn();
    setStatus('Undo: Subtract reverted - two pieces restored');
    return;
  }
  if (entry.type === 'nonSolidReplace') {
    const m = state.models.find(x => x.id === entry.modelId);
    if (!m) { setStatus('Undo: piece no longer exists'); return; }
    m.nonSolid = !!entry.prev;
    if (typeof nsoNonSolidRefresh === 'function') nsoNonSolidRefresh();
    updateUndoBtn();
    setStatus('Undo: non-solid flag ' + (m.nonSolid ? 'restored' : 'cleared') + ' on ' + m.name);
    return;
  }
  if (entry.type === 'posLockReplace') {
    const m = state.models.find(x => x.id === entry.modelId);
    if (!m) { setStatus('Undo: piece no longer exists'); return; }
    m.posLock = !!entry.prev;
    updateAdjustUI();
    if (typeof nsoPosLockRefresh === 'function') nsoPosLockRefresh();
    updateUndoBtn();
    setStatus('Undo: position lock ' + (m.posLock ? 'restored' : 'cleared') + ' on ' + m.name);
    return;
  }
  if (entry.type === 'plateLockReplace') {
    state.plateLock = !!entry.prev;
    updateAdjustUI();
    if (typeof nsoPosLockRefresh === 'function') nsoPosLockRefresh();
    updateUndoBtn();
    setStatus('Undo: plate lock ' + (state.plateLock ? 'restored' : 'cleared') +
      ' - the per-piece locks were never touched by it');
    return;
  }
  /* Paint filament (app-mask.js): the piece's colours before the click, back as they were */
  if (entry.type === 'paintReplace') {
    const m = state.models.find(x => x.id === entry.modelId);
    if (!m) { setStatus('Undo: piece no longer exists'); return; }
    m.paint = entry.prevPaint || null;
    if (m.paint) m.paint.rev = (m.paint.rev || 0) + 1;
    if (entry.prevMask && typeof nsoMaskRestore === 'function') nsoMaskRestore(m, entry.prevMask);   /* Yellow -> filament took the yellow off */
    updateUndoBtn();
    setStatus('Undo: filament paint reverted on "' + m.name + '"');
    return;
  }
  if (entry.type === 'maskReplace') {
    const m = state.models.find(x => x.id === entry.modelId);
    if (!m) { setStatus('Undo: piece no longer exists'); return; }
    if (typeof nsoMaskRestore === 'function') nsoMaskRestore(m, entry.prevMask);
    else m.faceMask = { exclude: entry.prevMask || [] };
    updateUndoBtn();
    const undoSel = (typeof nsoMaskSelected === 'function') ? nsoMaskSelected(m) : null;
    setStatus('Undo: paint reverted - ' +
      ((m.faceMask && m.faceMask.exclude) ? m.faceMask.exclude.length : 0) + ' face(s) excluded, target ' +
      (undoSel && typeof nsoMaskFaceName === 'function' ? nsoMaskFaceName(undoSel).replace(/^the /, '') : 'none'));
    return;
  }
  /* One branch for every op that swaps a piece's geometry in place. A carve is
     one of them: the blade is never a placed piece, so unlike Subtract there is
     no partner to put back - only this piece's geometry. A brush stroke is
     another: the whole drag is one swap, so one entry puts the whole stroke
     back rather than one dab of it. */
  if (Object.prototype.hasOwnProperty.call(UNDO_REPLACE_LABEL, entry.type)) {
    const m = state.models.find(x => x.id === entry.modelId);
    if (!m) { setStatus('Undo: piece no longer exists'); return; }
    // the paint set is part of the piece's state, so one step puts back both
    if (entry.prevMask !== undefined && typeof nsoMaskRestore === 'function') nsoMaskRestore(m, entry.prevMask);
    if (entry.prevNonSolid !== undefined && !!m.nonSolid !== entry.prevNonSolid) {
      m.nonSolid = entry.prevNonSolid;
      if (typeof nsoNonSolidRefresh === 'function') nsoNonSolidRefresh();
    }
    if (entry.prevSkin !== undefined) m.skin = entry.prevSkin;
    m.geometry = entry.prevGeometry;
    m.rawTris = entry.prevRawTris;
    m.rawAxis = entry.prevRawAxis;
    m.centerOffset = entry.prevCenterOffset;
    m.size = { x: entry.prevSize.x, y: entry.prevSize.y, z: entry.prevSize.z };
    const placedEntry = state.placed.find(p => p && p.sourceId === m.id);
    if (placedEntry) {
      const px = placedEntry.x, pz = placedEntry.z;
      if (placedEntry.mesh && state.modelGroup) {
        state.modelGroup.remove(placedEntry.mesh);
        if (placedEntry.mesh.material) {
          if (Array.isArray(placedEntry.mesh.material)) placedEntry.mesh.material.forEach(mt => mt.dispose());
          else placedEntry.mesh.material.dispose();
        }
      }
      const mat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8, metalness: 0.05, roughness: 0.4,
        emissive: 0x0a3a5c, emissiveIntensity: 0.25
      });
      const mesh = new THREE.Mesh(m.geometry, mat);
      mesh.position.set(px, m.size.y / 2 + 0.3, pz);
      mesh.userData.sourceId = m.id;
      mesh.userData.placedIndex = state.placed.indexOf(placedEntry);
      state.modelGroup.add(mesh);
      placedEntry.mesh = mesh;
      placedEntry.geometry = m.geometry;
      placedEntry.width = m.size.x;
      placedEntry.depth = m.size.z;
      placedEntry.height = m.size.y;
      // The old geometry is back in the piece's own frame and the pose on the
      // record still stands, so put it on the fresh mesh. Without this an
      // Undo of Mirror on a posed piece drew it unposed while the record and
      // the export kept the pose. An op with a prevPose re-seats it below.
      if (!entry.prevPose) nsoReseatPlacedPose(placedEntry);
    } else if (state.cutterOpen && state.editId === m.id) {
      showEditPreview();
    }
    /* The paint was put back at the top of this branch, but nsoMaskRestore
       repaints against whatever mesh was in the scene AT THAT MOMENT - the
       post-op one, which no longer has the faces the restored lists name. The
       overlay it built was therefore empty, and nothing rebuilt it once the
       old mesh went back in below. So the lists came back and the yellow and
       the pink did not, which reads as "undo lost my paint". Repaint here,
       after the placed instance is re-seated, and it lands on the geometry the
       clicks were made against. */
    if (typeof nsoMaskRepaint === 'function') nsoMaskRepaint();
    /* An op that moved the piece as well as reshaping it puts the pose back
       here, in the SAME entry, so it is still one Undo per op. Seat here is
       the first: it bakes a free rotation into the soup (the pose model
       cannot hold one - see app-seat-surface.js) and then re-fits x / z /
       liftY to it, so restoring the geometry alone would leave the piece
       in the seated position with its old shape. */
    if (entry.prevPose && placedEntry) {
      placedEntry.x = entry.prevPose.x; placedEntry.z = entry.prevPose.z;
      placedEntry.rotY = entry.prevPose.rotY || 0;
      placedEntry.flipX = !!entry.prevPose.flipX;
      placedEntry.tipX = entry.prevPose.tipX || 0;
      placedEntry.tipZ = entry.prevPose.tipZ || 0;
      placedEntry.liftY = entry.prevPose.liftY || 0;
      placedEntry.tiltX = entry.prevPose.tiltX || 0;
      placedEntry.tiltZ = entry.prevPose.tiltZ || 0;
      nsoInvalidatePlacedBounds(placedEntry);
      applyMeshRotation(placedEntry);
      if (typeof refreshOutline === 'function') refreshOutline(placedEntry);
      applyPlacedXZ(placedEntry, placedEntry.x, placedEntry.z);
    }
    updateEditSize();
    renderModelList();
    updateUndoBtn();
    setStatus(UNDO_REPLACE_LABEL[entry.type]);
    return;
  }
  if (entry.type === 'removeModel') {
    const m = entry.model;
    if (!m) return;
    const at = Math.min(entry.index ?? state.models.length, state.models.length);
    state.models.splice(at, 0, m);
    if (entry.editId != null) state.editId = entry.editId;
    renderModelList(); updateOptimizeButton(); updateCutterUI(); updateEditSize();
    if (state.cutterOpen && state.editId) showEditPreview();
    setStatus('Undo: restored model ' + (m.name || ''));
    return;
  }
  if (entry.type === 'removePlaced') {
    const p = entry.item;
    if (!p) return;
    const at = Math.min(entry.index ?? state.placed.length, state.placed.length);
    if (!p.mesh && p.geometry) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8, metalness: 0.05, roughness: 0.4,
        emissive: 0x0a3a5c, emissiveIntensity: 0.25
      });
      p.mesh = new THREE.Mesh(p.geometry, mat);
    }
    if (p.mesh && state.modelGroup) {
      p.mesh.position.set(p.x, nsoBelowOrigin(p.mesh, p.height) + 0.2 + (p.liftY || 0), p.z);
      state.modelGroup.add(p.mesh);
    }
    state.placed.splice(at, 0, p);
    reindexPlacedMeshes();
    state.selectedIndex = at;
    updateAdjustUI();
    setStatus('Undo: restored piece on plate');
    return;
  }
  if (entry.type === 'movePlaced') {
    const p = state.placed[entry.index];
    if (!p) return;
    applyPlacedXZ(p, entry.x, entry.z);
    restoreMeshY(p, entry.meshY);
    state.selectedIndex = entry.index;
    updateAdjustUI();
    setStatus('Undo: moved piece back');
    return;
  }
  if (entry.type === 'groupMovePlaced') {
    // A Select all group dragged together: every piece back where it was picked up, the group still selected.
    (entry.items || []).forEach(it => {
      const p = state.placed[it.index];
      if (!p) return;
      applyPlacedXZ(p, it.x, it.z);
      restoreMeshY(p, it.meshY);
    });
    updateAdjustUI();
    setStatus('Undo: moved ' + (entry.items || []).length + ' pieces back');
    return;
  }
  if (entry.type === 'poseBake') {
    nsoUndoPoseBake(entry);
    return;
  }
  if (entry.type === 'bedMoveOut' || entry.type === 'bedMoveIn') {
    // A piece dragged from one bed onto another (app-beds.js): one half on each bed's line,
    // either one puts it back.
    return NSO_BEDS.undoMove(entry);
  }
  if (entry.type === 'posePlaced') {
    const p = state.placed[entry.index];
    if (!p) return;
    p.x = entry.x; p.z = entry.z;
    p.rotY = entry.rotY || 0;
    p.flipX = !!entry.flipX;
    p.tipX = entry.tipX || 0;
    p.tipZ = entry.tipZ || 0;
    p.liftY = entry.liftY || 0;
    p.tiltX = entry.tiltX || 0;
    p.tiltZ = entry.tiltZ || 0;
    if (entry.bakedQ !== undefined) p.bakedQ = entry.bakedQ ? entry.bakedQ.slice() : null;
    p.width = entry.width; p.depth = entry.depth; p.height = entry.height;
    if (p.mesh) {
      applyMeshRotation(p);
      if (typeof refreshOutline === 'function') refreshOutline(p);
    }
    applyPlacedXZ(p, p.x, p.z);
    restoreMeshY(p, entry.meshY);
    state.selectedIndex = entry.index;
    updateAdjustUI();
    setStatus('Undo: restored pose');
    return;
  }
  setStatus('Undo: unknown action');
}

// ===================== Three.js Setup =====================
function initThree() {
  const container = document.getElementById('viewport');

  // Force a real size even if CSS hasn't fully applied yet
  let width = container.clientWidth || 600;
  let height = container.clientHeight || 400;
  if (height < 100) height = 400;

  state.scene = new THREE.Scene();
  state.scene.background = new THREE.Color(0x0b1a33);

  state.camera = new THREE.PerspectiveCamera(45, width / height, 1, 2000);
  state.camera.position.set(140, 160, 200);

  state.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  state.renderer.setSize(width, height);
  state.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  state.renderer.setClearColor(0x0b1a33, 1);
  container.innerHTML = ''; // clear any previous content
  container.appendChild(state.renderer.domElement);
  const cv = state.renderer.domElement;
  cv.style.display = 'block';
  cv.style.width = '100%';
  cv.style.height = '420px';
  cv.style.background = '#0b1a33';

  state.controls = new THREE.OrbitControls(state.camera, state.renderer.domElement);
  state.controls.enableDamping = true;
  state.controls.target.set(0, 0, 0);
  // Orbit only while left-dragging the plate (toggled in pointer handlers)
  state.controls.enableRotate = true;
  /* Right-drag pans, in screen space: the plate follows the pointer at any
     orbit angle. A right press that does not travel is still the click that
     selects a piece and opens the context menu - see onCanvasContextMenu. */
  state.controls.enablePan = true;
  state.controls.screenSpacePanning = true;
  // Custom wheel handler below - Orbit zoom disabled so we can invert direction
  state.controls.enableZoom = false;
  state.controls.mouseButtons = {
    LEFT: THREE.MOUSE.ROTATE,
    MIDDLE: THREE.MOUSE.DOLLY,
    RIGHT: THREE.MOUSE.PAN
  };
  // Keep the orbit centre near the plate (see leashOrbitTarget)
  installOrbitLeash(state.camera, state.controls);
  // ...and at the depth of what each drag grabs (see reseatOrbitTarget)
  installOrbitReseat(state.controls, state.renderer.domElement, mainViewReseatPick);

  // Lights
  const ambient = new THREE.AmbientLight(0xffffff, 0.75);
  state.scene.add(ambient);
  const dir = new THREE.DirectionalLight(0xffffff, 0.9);
  dir.position.set(80, 150, 100);
  state.scene.add(dir);

  state.modelGroup = new THREE.Group();
  state.scene.add(state.modelGroup);

  /* Every raycast in the app goes through Mesh.raycast. For a big piece that
     was a walk of all its triangles (58 ms a ray at 947k); nso_bvh.js answers
     it from the piece's tree and asks three's own test about the few
     triangles the ray can reach. Small meshes are left to three. */
  if (window.NSO_BVH) window.NSO_BVH.installThree(THREE);
  state.raycaster = new THREE.Raycaster();
  state.pointer = new THREE.Vector2();

  buildPlateMesh();
  if (state.camera && state.controls) {
    state.camera.position.set(160, 180, 200);
    state.controls.target.set(0, 0, 0);
    state.controls.update();
  }
  state.ready = true;
  animate();

  window.addEventListener('resize', onResize);
  // Capture phase so we can gate OrbitControls before it sees the event
  state.renderer.domElement.addEventListener('pointerdown', onCanvasPointerDown, true);
  state.renderer.domElement.addEventListener('contextmenu', onCanvasContextMenu);
  // Invert scroll zoom: scroll-in / wheel-up -> closer; scroll-out -> farther
  state.renderer.domElement.addEventListener('wheel', onViewportWheel, { passive: false, capture: true });
  window.addEventListener('pointermove', onCanvasPointerMove);
  window.addEventListener('pointerup', onCanvasPointerUp);
  window.addEventListener('pointercancel', onCanvasPointerUp);
  window.addEventListener('pointerdown', (e) => {
    const menu = document.getElementById('ctx-menu');
    if (!menu || menu.classList.contains('hidden')) return;
    if (menu.contains(e.target)) return;
    hideCtxMenu();
  }, true);
  wireCtxMenu();

  // Force one more resize after layout settles
  setTimeout(onResize, 150);
  setTimeout(onResize, 500);
}

function freezeCamera() {
  if (!state.camera || !state.controls) return null;
  return {
    px: state.camera.position.x,
    py: state.camera.position.y,
    pz: state.camera.position.z,
    tx: state.controls.target.x,
    ty: state.controls.target.y,
    tz: state.controls.target.z
  };
}

function restoreCamera(snap) {
  if (!snap || !state.camera || !state.controls) return;
  state.camera.position.set(snap.px, snap.py, snap.pz);
  state.controls.target.set(snap.tx, snap.ty, snap.tz);
  state.controls.update();
}

/* WHEEL ZOOM TOWARD THE CURSOR. three 0.147 has no zoomToCursor, so it is
   done here, on top of OrbitControls (whose own zoom stays off).

   The wheel scales the camera AND the orbit target together about one
   anchor point. The view direction does not change, so the anchor stays on
   the same pixel - exactly, not approximately - while everything else
   scales about it. The camera-to-target distance scales by the same factor,
   which is what the 15..1200 clamp is applied to; at a limit nothing moves.

   The anchor is the first visible piece under the cursor (X-ray pieces
   included: wireframe and depthTest off change how a mesh is drawn, not how
   it is raycast). Failing that it is the plate's plane (y = 0) under the
   cursor, while that point is inside the camera's far plane, and CLAMPED to
   the plate rectangle plus WHEEL_ANCHOR_MARGIN_MM: off the plate it is the
   nearest point of that rectangle, so an off-plate scroll zooms toward the
   nearest plate edge and never past it. That plane is infinite - a cursor
   near the horizon met it hundreds of mm off the plate, and every scroll-out
   scaled the orbit target further from the plate, until orbit swung around
   empty space. Failing both (above the horizon, or past the far plane), the
   orbit target - which is the zoom this replaced. A trackpad pinch arrives
   as a ctrlKey wheel event and takes the same path.

   After each wheel step the target is also held on the leash below. */
const WHEEL_ZOOM_MIN = 15;
const WHEEL_ZOOM_MAX = 1200;
const WHEEL_ANCHOR_MARGIN_MM = 10;
const _wheelRay = new THREE.Raycaster();
const _wheelNdc = new THREE.Vector2();
const _wheelGround = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

function nsoVisibleInScene(obj) {
  for (let o = obj; o; o = o.parent) if (!o.visible) return false;
  return true;
}

// The world point under (clientX, clientY), or null.
function wheelZoomAnchor(clientX, clientY) {
  const rect = state.renderer.domElement.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  _wheelNdc.set(((clientX - rect.left) / rect.width) * 2 - 1,
                -((clientY - rect.top) / rect.height) * 2 + 1);
  _wheelRay.setFromCamera(_wheelNdc, state.camera);
  _wheelRay.near = state.camera.near;
  _wheelRay.far = state.camera.far;
  if (state.modelGroup) {
    const hits = _wheelRay.intersectObjects(state.modelGroup.children, true);
    for (let i = 0; i < hits.length; i++) {
      // ray.at(distance), not hit.point: on the ray itself, so the pixel holds
      if (hits[i].object.isMesh && nsoVisibleInScene(hits[i].object)) {
        return _wheelRay.ray.at(hits[i].distance, new THREE.Vector3());
      }
    }
  }
  const g = _wheelRay.ray.intersectPlane(_wheelGround, new THREE.Vector3());
  if (!g || g.distanceTo(_wheelRay.ray.origin) > state.camera.far) return null;
  const plate = getCurrentPlate() || { w: 180, d: 180 };
  const hw = (plate.w || 180) / 2 + WHEEL_ANCHOR_MARGIN_MM;
  const hd = (plate.d || 180) / 2 + WHEEL_ANCHOR_MARGIN_MM;
  if (typeof NSO_BEDS !== 'undefined' && NSO_BEDS.count() > 1) {
    // several beds: the nearest point of the whole layout (app-beds.js), the active bed standing at the origin
    const L = NSO_BEDS.layoutBox(), m = WHEEL_ANCHOR_MARGIN_MM;
    g.set(Math.min(L.maxx + m, Math.max(L.minx - m, g.x)), 0, Math.min(L.maxz + m, Math.max(L.minz - m, g.z)));
    return g;
  }
  g.set(Math.min(hw, Math.max(-hw, g.x)), 0, Math.min(hd, Math.max(-hd, g.z)));
  return g;
}

/* Scale camera and target about `anchor` so the target distance becomes
   clamp(distance * factor). Returns the factor actually applied (1 = held at
   a limit, nothing moved). */
function dollyAbout(camera, controls, anchor, factor, minD, maxD) {
  const d = camera.position.distanceTo(controls.target);
  if (!(d > 0) || !(factor > 0)) return 1;
  const next = Math.min(maxD, Math.max(minD, d * factor));
  const s = next / d;
  if (Math.abs(s - 1) < 1e-9) return 1;   // at a limit (to rounding): hold still
  camera.position.sub(anchor).multiplyScalar(s).add(anchor);
  controls.target.sub(anchor).multiplyScalar(s).add(anchor);
  controls.update();
  return s;
}

function onViewportWheel(event) {
  event.preventDefault();
  event.stopPropagation();
  if (!state.camera || !state.controls) return;
  const delta = event.deltaY;
  if (!delta) return;
  // Flipped: deltaY < 0 (scroll up / in) -> closer; deltaY > 0 -> farther
  const scale = Math.pow(0.95, Math.min(8, Math.abs(delta) * 0.01));
  const factor = delta < 0 ? scale : 1 / scale;
  const anchor = wheelZoomAnchor(event.clientX, event.clientY) || state.controls.target.clone();
  dollyAbout(state.camera, state.controls, anchor, factor, WHEEL_ZOOM_MIN, wheelZoomMax());
  if (leashOrbitTarget(state.camera, state.controls)) state.controls.update();
}

// the framing of a 3 x 2 block of beds stands farther back than the 1200 mm one plate is held to
function wheelZoomMax() {
  return (typeof NSO_BEDS !== 'undefined' && NSO_BEDS.count() > 1)
    ? Math.max(WHEEL_ZOOM_MAX, 1.6 * NSO_BEDS.frameView(state.camera).distance) : WHEEL_ZOOM_MAX;
}

/* THE LEASH. The orbit target may not sit more than one plate diagonal from
   the plate's centre (the origin). Past that it is moved to the nearest point
   at that distance, and the camera moves with it by the same vector, so the
   camera's offset from the target - and with it the view direction and the
   zoom - is unchanged: the view slides, it does not jump or turn. Run after
   every wheel step (above) and on every OrbitControls 'change', which covers
   a pan or orbit drag and the damping that runs on after its 'end'. Frame
   (framePlateHome) puts the target at the plate's centre, well inside.
   Returns true when it moved anything. */
const _leashShift = new THREE.Vector3();

function orbitLeashReach() {
  const plate = getCurrentPlate() || { w: 180, d: 180 };
  // one plate diagonal from the active bed's centre, plus how far the farthest other bed stands (app-beds.js)
  return Math.hypot(plate.w || 180, plate.d || 180) +
    ((typeof NSO_BEDS !== 'undefined' && NSO_BEDS.count() > 1) ? NSO_BEDS.layoutReach() : 0);
}

function leashOrbitTarget(camera, controls) {
  if (!camera || !controls) return false;
  const reach = orbitLeashReach();
  const t = controls.target;
  const r = t.length();
  if (!(r > reach)) return false;
  _leashShift.copy(t).multiplyScalar(reach / r - 1);
  t.add(_leashShift);
  camera.position.add(_leashShift);
  return true;
}

/* No controls.update() here: this runs inside update()'s own 'change'
   dispatch, and camera and target moved together, so the camera's
   orientation is already right. */
function installOrbitLeash(camera, controls) {
  controls.addEventListener('change', () => leashOrbitTarget(camera, controls));
}

/* THE ORBIT TARGET IS RE-SEATED AT EVERY DRAG. OrbitControls pans by the
   target's depth (a pixel of drag moves a point AT the target's depth one
   pixel) and orbits about the target. Wheel zoom scales camera and target
   about the point under the cursor, which keeps the ratio of the target's
   depth to that point's - and pan and orbit keep it too - so after a long
   bout of zooming, panning and orbiting over pieces at different depths the
   target is left wherever the arithmetic put it: often far in front of what
   is on screen. Then a pan moves the picture a fraction of the pointer's
   travel ("dragging uphill") and an orbit swings about a point in mid-air,
   until Frame puts the target back.

   So at the press that starts a drag (OrbitControls' 'start'), the target is
   slid ALONG THE VIEW LINE to the depth of what is grabbed: for a pan, the
   point under the pointer, which then follows the pointer exactly; for an
   orbit or a middle-drag dolly, what is at the centre of the view (failing
   that, under the pointer), so the orbit turns about what is being looked
   at. The camera does not move and the target stays on its view line, so
   the picture does not change by a pixel - only what the next drag does.
   Nothing under the pointer (sky, past the far plane), a depth that would
   leave the leash, or the same depth: the target is left as it is. The
   depth is held to the wheel's own [min, max] distance.

   Returns true when the target moved. No controls.update(): camera and
   view direction are unchanged, and inside 'start' the next update is the
   drag's own. */
const _reseatFwd = new THREE.Vector3();

function reseatOrbitTarget(camera, controls, point, minD, maxD, accept) {
  if (!camera || !controls || !point) return false;
  const fwd = _reseatFwd.copy(controls.target).sub(camera.position);
  const d0 = fwd.length();
  if (!(d0 > 0)) return false;
  fwd.divideScalar(d0);
  const depth = point.clone().sub(camera.position).dot(fwd);
  if (!(depth > 0)) return false;
  const d = Math.min(maxD, Math.max(minD, depth));
  if (Math.abs(d - d0) <= 1e-9 * d0) return false;
  const t = camera.position.clone().addScaledVector(fwd, d);
  if (accept && !accept(t)) return false;
  controls.target.copy(t);
  return true;
}

/* Wire the re-seat to a viewport: `pick(press)` gets the press that started
   the drag ({ x, y, button, pan }) and re-seats the target for its own view
   (its own anchor, limits and leash). The press is recorded in the capture phase, so
   before OrbitControls' own pointerdown dispatches 'start'; a 'start' with no
   press behind it (a wheel step that dispatches one) re-seats nothing. */
function installOrbitReseat(controls, el, pick) {
  let press = null;
  el.addEventListener('pointerdown', (e) => {
    const rec = press = {
      x: e.clientX, y: e.clientY, button: e.button,
      // OrbitControls' own mapping: right pans; left pans with ctrl / meta / shift
      pan: e.button === 2 || (e.button === 0 && !!(e.ctrlKey || e.metaKey || e.shiftKey))
    };
    // only for this press's own dispatch
    setTimeout(() => { if (press === rec) press = null; }, 0);
  }, true);
  controls.addEventListener('start', () => {
    const p = press;
    press = null;
    if (p) pick(p);
  });
}

function mainViewReseatPick(press) {
  const cam = state.camera, c = state.controls;
  const rect = state.renderer.domElement.getBoundingClientRect();
  const at = press.pan ? wheelZoomAnchor(press.x, press.y)
    : (wheelZoomAnchor(rect.left + rect.width / 2, rect.top + rect.height / 2) || wheelZoomAnchor(press.x, press.y));
  if (!at) return false;
  const reach = orbitLeashReach();
  return reseatOrbitTarget(cam, c, at, WHEEL_ZOOM_MIN, wheelZoomMax(), (t) => t.length() <= reach);
}

function onResize() {
  if (!state.renderer || !state.camera) return;
  const container = document.getElementById('viewport');
  if (!container) return;
  const w = Math.max(1, container.clientWidth || 600);
  const h = Math.max(1, container.clientHeight || 400);
  if (h < 50) return;

  state.camera.aspect = w / h;
  state.camera.updateProjectionMatrix();
  // false = don't let three.js write CSS that can blow past the grid column
  state.renderer.setSize(w, h, false);
  const canvas = state.renderer.domElement;
  if (canvas) {
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    canvas.style.maxWidth = '100%';
    canvas.style.maxHeight = '100%';
  }
}

function updatePlateByView() {
  if (!state.plateMesh || !state.camera || !state.plateMesh.material) return;
  const mat = state.plateMesh.material;
  const above = state.camera.position.y > 1.5;
  if (state.xray) {
    mat.opacity = 0.18;
    mat.transparent = true;
    mat.depthWrite = false;
    mat.depthTest = true;
    mat.color.setHex(0x1a2230);
    if ('emissiveIntensity' in mat) mat.emissiveIntensity = 0.04;
  } else if (above) {
    mat.opacity = 0.96;
    mat.transparent = true;
    mat.depthWrite = true;
    mat.depthTest = true;
    mat.color.setHex(0x16181c);
    if ('emissiveIntensity' in mat) mat.emissiveIntensity = 0.08;
  } else {
    mat.opacity = 0.08;
    mat.transparent = true;
    mat.depthWrite = false;
    mat.depthTest = true;
    mat.color.setHex(0x121416);
    if ('emissiveIntensity' in mat) mat.emissiveIntensity = 0.05;
  }
}

/* ===================== Draw on change =====================
   The loop used to call renderer.render() on every animation frame whether or
   not anything had moved. On a laptop's integrated GPU (an Intel Iris Plus 640
   measured 20-35 ms a draw for a bare plate, MSAA on) that is the whole frame
   budget spent redrawing a picture that is identical to the last one, 60 times
   a second, for as long as the tab is open - and the GPU is the same one the
   browser composites the window on, so everything else slows with it.

   So a frame is drawn only when one of these holds:
     - the camera moved (OrbitControls.update() says so, damping included);
     - the scene's SIGNATURE changed: every object's visibility and world
       matrix, its geometry's buffers and draw range, its material's look, a
       light's strength, the canvas size. Read as numbers, so no tool has to
       remember to ask for a redraw - the same idea as app-fit.js's watch;
     - input is in progress: any press, drag, wheel, key, edit or click holds
       full-rate drawing for RENDER_ACTIVE_MS afterwards;
     - RENDER_IDLE_MS has passed since the last draw. A safety net for what a
       signature cannot see (a shader uniform, a texture changed in place): a
       stale picture heals within a quarter second instead of staying wrong.
   nsoWakeRender(ms) asks for full-rate drawing for a while - for code that
   animates something the signature cannot see. ?render=always (or
   localStorage nso.render.always = 1) puts the old every-frame loop back. */
const RENDER_IDLE_MS = 250;
const RENDER_ACTIVE_MS = 800;
const nsoRenderGate = {
  until: 0, last: 0, sig: NaN, drawn: 0, skipped: 0,
  always: (function () {
    try {
      return /[?&]render=always\b/.test(window.location.search) ||
             window.localStorage.getItem('nso.render.always') === '1';
    } catch (e) { return false; }
  })()
};
function nsoWakeRender(ms) {
  const t = performance.now() + (ms == null ? RENDER_ACTIVE_MS : ms);
  if (t > nsoRenderGate.until) nsoRenderGate.until = t;
}
window.nsoWakeRender = nsoWakeRender;
/* G-scope (app-microscope.js) has a view and a loop of its own and shares this
   gate's rules, so it asks the same two questions of it. */
window.nsoInputActive = function () { return performance.now() < nsoRenderGate.until; };
window.nsoRenderAlways = function () { return nsoRenderGate.always; };
window.nsoRenderStats = function () {
  return { drawn: nsoRenderGate.drawn, skipped: nsoRenderGate.skipped, always: nsoRenderGate.always };
};
(function wireRenderWake() {
  const onInput = function (e) {
    // A hover over the toolbar or a card changes nothing in the picture.
    if (e.type === 'pointermove' && !e.buttons) {
      // Only a canvas has anything to redraw under a hover (this one's, or G-scope's).
      if (!e.target || e.target.tagName !== 'CANVAS') return;
    }
    nsoWakeRender();
  };
  ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'keydown', 'keyup', 'input',
   'change', 'click', 'dblclick', 'contextmenu', 'dragover', 'drop', 'touchstart',
   'touchmove', 'touchend'].forEach(function (t) {
    window.addEventListener(t, onInput, { capture: true, passive: true });
  });
  window.addEventListener('resize', function () { nsoWakeRender(); });
  document.addEventListener('visibilitychange', function () { nsoWakeRender(); });
})();

/* THE BROWSER'S OWN RIGHT-CLICK MENU (Inspect, Back, Save as...) is shut
   everywhere except the regions that opt in with data-native-menu: the HUD box
   at the bottom right of the main viewport and the bubble at the bottom right
   of G-scope. A right-click that lands on a button, a menu or a card then does
   nothing, so it cannot misfire while you work. The page's own right-click
   (the plate menu, the right-drag pan) listens on the canvas and is untouched:
   this only cancels the browser's default, in the capture phase, and stops
   nothing. */
(function wireNativeMenuGate() {
  document.addEventListener('contextmenu', function (e) {
    const t = e.target;
    if (t && typeof t.closest === 'function' && t.closest('[data-native-menu]')) return;
    e.preventDefault();
  }, true);
})();

function nsoRenderMatSig(m) {
  /* three r147 draws a transparent double-sided material in two passes and
     bumps its version twice on EVERY draw, so reading the version of one would
     see its own last frame as a change and never settle. Its look is still
     read below; a bare needsUpdate on one is caught by the idle redraw. */
  const selfBumps = m.transparent && m.side === THREE.DoubleSide;
  let h = m.id * 0.11 + (selfBumps ? 0 : m.version * 17) + m.opacity * 19 + (m.visible ? 3 : 0) +
          (m.wireframe ? 41 : 0) + m.side * 43 + (m.depthWrite ? 53 : 0) + (m.transparent ? 59 : 0);
  if (m.color) h += m.color.r * 23 + m.color.g * 29 + m.color.b * 31;
  if (m.emissive) h += m.emissive.r * 61 + m.emissive.g * 67 + m.emissive.b * 71;
  if (m.emissiveIntensity != null) h += m.emissiveIntensity * 73;
  if (m.map) h += m.map.version * 37;
  if (m.clippingPlanes) h += m.clippingPlanes.length * 79;
  return h;
}

/* One number for everything the picture depends on. NaN (anything unreadable)
   never equals itself, so a surprise draws every frame - the old behaviour -
   rather than freezing a stale picture. */
function nsoRenderSignature() {
  const scene = state.scene, cam = state.camera, cv = state.renderer.domElement;
  let h = cv.width * 3 + cv.height * 5 + state.renderer.getPixelRatio() * 7 + cam.zoom * 11 + cam.fov * 13 + cam.aspect * 17;
  const ce = cam.matrixWorld.elements;
  for (let k = 0; k < 16; k++) h += ce[k] * (k + 1);
  let n = 0;
  scene.traverse(function (o) {
    n++;
    const w = (n % 13) + 1;
    if (o.visible) h += n * 1.7;
    const e = o.matrixWorld.elements;
    for (let k = 0; k < 16; k++) h += e[k] * (k + 1) * w;
    h += o.renderOrder * 0.3 + o.layers.mask * 0.001;
    if (o.isLight) h += o.intensity * 47 + (o.color ? o.color.r + o.color.g + o.color.b : 0) * 49;
    const g = o.geometry;
    if (g) {
      h += g.id * 0.37;
      const a = g.attributes;
      for (const key in a) h += a[key].version * 11 + a[key].count * 0.01;
      if (g.index) h += g.index.version * 13 + g.index.count * 0.01;
      h += Math.min(g.drawRange.start, 1e9) * 0.002 + Math.min(g.drawRange.count, 1e9) * 0.003;
    }
    if (o.isInstancedMesh) h += o.count * 0.7 + o.instanceMatrix.version * 5;
    const m = o.material;
    if (m) {
      if (Array.isArray(m)) for (let i = 0; i < m.length; i++) h += nsoRenderMatSig(m[i]);
      else h += nsoRenderMatSig(m);
    }
  });
  if (scene.background && scene.background.isColor) h += scene.background.r * 83 + scene.background.g * 89 + scene.background.b * 97;
  return h + n * 0.5;
}

function animate() {
  requestAnimationFrame(animate);
  // update() returns false when the camera did not move; anything else counts as moved.
  const moved = state.controls ? state.controls.update() !== false : false;
  updatePlateByView();
  applyPlateGridVisibility();
  // G-scope covers the whole window (an opaque fixed panel): a frame drawn
  // under it is never seen, and it halved G-scope's own frame rate.
  if (window.NSO_MICROSCOPE && window.NSO_MICROSCOPE.isOpen()) return;
  if (!(state.renderer && state.scene && state.camera)) return;
  const G = nsoRenderGate, now = performance.now();
  /* a painted piece's colours (app-paint-view.js): added, refreshed or dropped before the gate looks, so they draw this frame */
  if (window.NSO_PaintView) { try { window.NSO_PaintView.sync(); } catch (e) { console.warn('colours:', e); } }
  state.scene.updateMatrixWorld();
  state.camera.updateMatrixWorld();
  const sig = nsoRenderSignature();
  if (G.always || moved || sig !== G.sig || now < G.until || now - G.last >= RENDER_IDLE_MS) {
    G.sig = sig;
    G.last = now;
    G.drawn++;
    state.renderer.render(state.scene, state.camera);
  } else {
    G.skipped++;
  }
}

/* ===================== Plate reference grid =====================
   A flat, world-aligned grid owned by the build plate. It is plate furniture,
   exactly like plateMesh / plateBorder / plateTicks: built by buildPlateMesh,
   added straight to state.scene and never to state.modelGroup, so no piece
   transform can move or rotate it. It sits in the plate's own plane, which is
   why a piece resting flat on the bed shows it on its underside for free - the
   two surfaces coincide.

   The bed is a plane at y = 0 (hitPlateXZ intersects exactly that plane), so
   the grid is a plane too. There is no curvature anywhere on this path and
   nothing here needs to handle any.

   It is drawn but never picked. raycast() is a no-op on both line sets, and
   hitPlateSurface does not list the grid among its targets - plateMesh already
   covers the same footprint, so plate-drag orbit is unaffected. The one and
   only way this grid can move a piece is grid-snap, a separate control that
   is off by default. */
const PLATE_GRID_STEP_MM = 10;        // minor spacing, and the snap lattice pitch
const PLATE_GRID_MAJOR_EVERY = 5;     // a heavier line every 5th minor line (50 mm)
const PLATE_GRID_Y = 0.15;            // above the bed at 0, below the border at 0.3
const PLATE_GRID_AUTO_HOLD_MS = 900;  // how long 'auto' lingers after a nudge

/* Put onto each line set in place of Object3D.prototype.raycast, so no ray
   can ever report a hit on the grid. */
function plateGridNeverRaycast() {}

function buildPlateGrid(p) {
  const hw = p.w / 2;
  const hd = p.d / 2;
  const minor = [];
  const major = [];
  const line = (arr, x1, z1, x2, z2) => arr.push(x1, 0, z1, x2, 0, z2);

  // Lines on the world lattice (multiples of the step from the plate centre),
  // clipped to the real plate - w and d, not a square of max(w, d).
  const kx = Math.floor(hw / PLATE_GRID_STEP_MM);
  for (let k = -kx; k <= kx; k++) {
    const x = k * PLATE_GRID_STEP_MM;
    line(k % PLATE_GRID_MAJOR_EVERY === 0 ? major : minor, x, -hd, x, hd);
  }
  const kz = Math.floor(hd / PLATE_GRID_STEP_MM);
  for (let k = -kz; k <= kz; k++) {
    const z = k * PLATE_GRID_STEP_MM;
    line(k % PLATE_GRID_MAJOR_EVERY === 0 ? major : minor, -hw, z, hw, z);
  }

  const group = new THREE.Group();
  group.position.y = PLATE_GRID_Y;
  group.userData.plateGrid = true;
  const addSet = (verts, color, opacity) => {
    if (!verts.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    const seg = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
      color: color, transparent: true, opacity: opacity, depthWrite: false
    }));
    seg.raycast = plateGridNeverRaycast;   // purely visual - invisible to every pick
    seg.userData.skipXray = true;
    group.add(seg);
  };
  addSet(minor, 0x363d49, 0.8);
  addSet(major, 0x5a6578, 0.95);
  return group;
}

function disposePlateGrid(group) {
  if (!group) return;
  group.children.forEach(function (c) {
    if (c.geometry) c.geometry.dispose();
    if (c.material) c.material.dispose();
  });
}

function plateGridNow() {
  return (typeof performance !== 'undefined' && performance.now)
    ? performance.now() : Date.now();
}

/* 'auto' asks one question: is a piece being positioned right now? A pointer
   drag is the clear case; a nudge or a rotate is a positioning act too, but an
   instantaneous one, so those hold the grid up for a beat afterwards. */
function plateGridAutoActive() {
  if (state.moveDragging) return true;
  return plateGridNow() < (state.plateGridAutoHoldUntil || 0);
}

function plateGridWantsVisible() {
  if (state.plateGridMode === 'on') return true;
  if (state.plateGridMode === 'off') return false;
  return plateGridAutoActive();
}

function applyPlateGridVisibility() {
  if (state.plateGrid) state.plateGrid.visible = plateGridWantsVisible();
  if (typeof NSO_BEDS !== 'undefined' && NSO_BEDS.count() > 1) NSO_BEDS.setGridVisible(plateGridWantsVisible());
}

function holdPlateGridAuto(ms) {
  state.plateGridAutoHoldUntil = Math.max(
    state.plateGridAutoHoldUntil || 0,
    plateGridNow() + (ms || PLATE_GRID_AUTO_HOLD_MS)
  );
  applyPlateGridVisibility();
}

function syncPlateGridUI() {
  const sel = document.getElementById('plate-grid-show');
  if (sel && sel.value !== state.plateGridMode) sel.value = state.plateGridMode;
  const chk = document.getElementById('chk-plate-grid-snap');
  if (chk) chk.checked = !!state.plateGridSnap;
}

function setPlateGridMode(mode) {
  if (mode !== 'on' && mode !== 'off' && mode !== 'auto') return;
  state.plateGridMode = mode;
  applyPlateGridVisibility();
  syncPlateGridUI();
}

function setPlateGridSnap(on) {
  state.plateGridSnap = !!on;
  let note = state.plateGridSnap ? 'Grid snap on' : 'Grid snap off';
  /* Snap with the grid switched off is a legal state and stays reachable - the
     two controls are genuinely independent - but it is not one to fall into by
     accident, because the assist would pull pieces toward lines nobody can
     see. So turning snap on while the grid is off promotes the grid to auto,
     once, and says so. Set the grid back to off afterwards and snap keeps
     working: this is a signpost, not a constraint. */
  if (state.plateGridSnap && state.plateGridMode === 'off') {
    setPlateGridMode('auto');
    note += ' - grid shown while positioning so the lattice is visible';
  }
  syncPlateGridUI();
  setStatus(note);
}

/* ---- grid-snap: a soft pull, never a lock ----------------------------------
   Within the pull radius R, the cursor's offset d from the nearest lattice
   line maps to

       f(d) = sign(d) * R * ((1 - S) * u + S * u^2),   u = |d| / R

   Three properties are what make this an assist rather than a constraint:

     f(R) = R    - continuous with the untouched region outside the radius,
                   so nothing jumps as the pull starts or stops.
     f(0) = 0    - the lattice line is exactly reachable, not merely approached.
     f'(d) >= 1 - S > 0 everywhere - strictly increasing. The piece moves
                   whenever the cursor moves, in the same direction, so a drag
                   away from a line can never be blocked or reversed.

   S is how hard the detent bites. At S = 0.8 the piece tracks the cursor at
   20% speed right on the line, and the largest offset the assist can ever
   apply is max(d - f(d)) = S*R/4 = 1 mm. R = half the step, so every point on
   the bed is inside exactly one line's pull and the field has no seams. */
const PLATE_GRID_SNAP_STRENGTH = 0.8;
const PLATE_GRID_SNAP_RADIUS_MM = PLATE_GRID_STEP_MM / 2;

function plateGridSnapAxis(v) {
  const near = Math.round(v / PLATE_GRID_STEP_MM) * PLATE_GRID_STEP_MM;
  const d = v - near;
  const a = Math.abs(d);
  if (a >= PLATE_GRID_SNAP_RADIUS_MM) return v;
  const u = a / PLATE_GRID_SNAP_RADIUS_MM;
  const pulled = PLATE_GRID_SNAP_RADIUS_MM *
    ((1 - PLATE_GRID_SNAP_STRENGTH) * u + PLATE_GRID_SNAP_STRENGTH * u * u);
  return near + (d < 0 ? -pulled : pulled);
}

/* Applied to the piece's own placement origin (p.x / p.z), so the pull is
   toward the nearest grid intersection under the piece's own centre. Returns
   the point untouched when snap is off - this is the whole of the coupling
   between the grid and anything that moves. */
function plateGridSnapXZ(x, z) {
  if (!state.plateGridSnap) return { x: x, z: z };
  return { x: plateGridSnapAxis(x), z: plateGridSnapAxis(z) };
}

/* THE NO-PRINT AREA (the owner, 2026-12-11: a 230 x 240 sheet "spans the entire plate, and I can't slice it" - Studio shows the P1S's
   corner, NSO didn't): the plate's `exclude` rectangle, filled red and hatched, outlined, just above the floor. Printer X is the scene's x
   from the plate's left edge; printer Y runs to the back, the scene's -z (zUpToYUp). Never picked. Null for a plate without one. */
function buildPlateExclude(p) {
  const ex = p && p.exclude;
  if (!ex || !(ex[2] > ex[0]) || !(ex[3] > ex[1])) return null;
  const x0 = ex[0] - p.w / 2, x1 = ex[2] - p.w / 2, z0 = p.d / 2 - ex[3], z1 = p.d / 2 - ex[1];
  const group = new THREE.Group();
  group.name = 'nsoPlateExclude';
  group.userData.plateExclude = true;
  const fill = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0), new THREE.MeshBasicMaterial({
    color: 0xef4444, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide }));
  fill.rotation.x = -Math.PI / 2;
  fill.position.set((x0 + x1) / 2, 0.2, (z0 + z1) / 2);
  const lines = [x0, z0, x1, z0, x1, z0, x1, z1, x1, z1, x0, z1, x0, z1, x0, z0];
  /* hatching at 45 degrees, 4 mm apart, clipped to the rectangle */
  for (let c = x0 - (z1 - z0); c < x1; c += 4) {
    const ax = Math.max(x0, c), bx = Math.min(x1, c + (z1 - z0));
    if (bx - ax > 0.1) lines.push(ax, z1 - (ax - c), bx, z1 - (bx - c));
  }
  const verts = [];
  for (let i = 0; i < lines.length; i += 4) verts.push(lines[i], 0.32, lines[i + 1], lines[i + 2], 0.32, lines[i + 3]);
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  const outline = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.9, depthWrite: false }));
  [fill, outline].forEach(function (o) { o.raycast = plateGridNeverRaycast; o.userData.skipXray = true; group.add(o); });
  return group;
}

function disposePlateExclude(group) {
  if (!group) return;
  group.children.forEach(function (c) { if (c.geometry) c.geometry.dispose(); if (c.material) c.material.dispose(); });
}

function buildPlateMesh() {
  if (state.plateMesh) {
    state.scene.remove(state.plateMesh);
    if (state.plateMesh.geometry) state.plateMesh.geometry.dispose();
  }
  if (state.plateGrid) {
    state.scene.remove(state.plateGrid);
    disposePlateGrid(state.plateGrid);
    state.plateGrid = null;
  }
  if (state.plateBorder) {
    state.scene.remove(state.plateBorder);
    state.plateBorder = null;
  }
  if (state.plateExclude) {
    state.scene.remove(state.plateExclude);
    disposePlateExclude(state.plateExclude);
    state.plateExclude = null;
  }
  if (state.plateTicks && state.plateTicks.length) {
    state.plateTicks.forEach(t => {
      state.scene.remove(t);
      if (t.geometry) t.geometry.dispose();
      if (t.material) t.material.dispose();
    });
  }
  state.plateTicks = [];

  const p = getCurrentPlate();
  const geo = new THREE.PlaneGeometry(p.w, p.d);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x16181c,
    metalness: 0.05,
    roughness: 0.85,
    emissive: 0x0a0b0d,
    emissiveIntensity: 0.08,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.96,
    depthWrite: true
  });
  state.plateMesh = new THREE.Mesh(geo, mat);
  state.plateMesh.rotation.x = -Math.PI / 2;
  state.plateMesh.position.y = 0;
  state.plateMesh.receiveShadow = true;
  state.scene.add(state.plateMesh);

  // Reference grid on the floor - plate furniture, not a child of any piece
  state.plateGrid = buildPlateGrid(p);
  state.scene.add(state.plateGrid);
  applyPlateGridVisibility();

  // Bright cyan border so plate edge is obvious
  const edges = new THREE.EdgesGeometry(geo);
  const border = new THREE.LineSegments(
    edges,
    new THREE.LineBasicMaterial({ color: 0x38bdf8, linewidth: 2 })
  );
  border.rotation.x = -Math.PI / 2;
  border.position.y = 0.3;
  state.scene.add(border);
  state.plateBorder = border;

  // The printer's no-print area (the P1S's front-left corner), where Slice will not put a piece
  state.plateExclude = buildPlateExclude(p);
  if (state.plateExclude) state.scene.add(state.plateExclude);

  // Corner ticks for orientation
  const tickMat = new THREE.LineBasicMaterial({ color: 0xfbbf24 });
  const tickLen = Math.min(p.w, p.d) * 0.06;
  const hw = p.w / 2;
  const hd = p.d / 2;
  const corners = [
    [[-hw, 0.35, -hd], [-hw + tickLen, 0.35, -hd], [-hw, 0.35, -hd + tickLen]],
    [[hw, 0.35, -hd], [hw - tickLen, 0.35, -hd], [hw, 0.35, -hd + tickLen]],
    [[-hw, 0.35, hd], [-hw + tickLen, 0.35, hd], [-hw, 0.35, hd - tickLen]],
    [[hw, 0.35, hd], [hw - tickLen, 0.35, hd], [hw, 0.35, hd - tickLen]]
  ];
  corners.forEach(pts => {
    const g = new THREE.BufferGeometry().setFromPoints(
      pts.map(v => new THREE.Vector3(v[0], v[1], v[2]))
    );
    const line = new THREE.Line(g, tickMat);
    state.scene.add(line);
    state.plateTicks.push(line);
  });

  // More than one bed (app-beds.js): the others' floors and every label, built to this size
  if (typeof NSO_BEDS !== 'undefined') NSO_BEDS.afterPlateBuilt();

  // Frame camera only once on first plate build - never on upload/cutter/rebuild
  if (state.controls && !state.cameraFramed) {
    framePlateHome();
    state.cameraFramed = true;
  }
}

function getCurrentPlate() {
  if (state.plate === 'custom') {
    var ch = document.getElementById('custom-h');
    return {
      name: 'Custom',
      w: Number(document.getElementById('custom-w').value) || 180,
      d: Number(document.getElementById('custom-d').value) || 180,
      // Build height. PLATES has never carried one - the packer only ever
      // needed a footprint - and nso_printer.js is the thing that does.
      h: Number(ch && ch.value) || 180
    };
  }
  return PLATES[state.plate];
}

// ===================== Model Loading =====================
// Try to match Bambu (Z-up) in Three.js (Y-up).
// rotateX(-90 deg) is the standard mapping; export inverts it.
function zUpToYUp(geometry) {
  geometry.rotateX(-Math.PI / 2);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

const IMPORT_EXT_RE = /\.(stl|3mf|gcode|gco|g)$/i;
const IMPORT_GCODE_RE = /\.(gcode|gco|g)$/i;

/* `origin` is for a caller that fetched the bytes itself: the library passes
   { source: 'library', load: <its catalog entry> } so Import > Recent files the
   load under the library and can fetch the same file again. A file, a drop and
   a Recent row of a file pass nothing. A piece is remembered once it has
   actually come in, never for a file that failed to parse. */
function handleFiles(files, origin) {
  const list = Array.from(files).filter(f => IMPORT_EXT_RE.test(f.name));

  if (!list.length) {
    setStatus('Please use STL, 3MF or G-code files', true);
    return;
  }

  list.forEach(file => {
    /* The file is read, parsed and placed some turns later. Until then the active bed may not change
       (app-beds.js busyReason): the piece lands on the bed it was loaded onto. */
    state.importsPending = (state.importsPending || 0) + 1;
    let settled = false;
    const settle = () => { if (!settled) { settled = true; state.importsPending = Math.max(0, (state.importsPending || 1) - 1); } };
    const reader = new FileReader();
    reader.onerror = () => { settle(); setStatus(`Could not read ${file.name}`, true); };
    reader.onload = (e) => {
      // A plain .gcode (PrusaSlicer, OrcaSlicer) is a slice too: to G-scope, not onto the plate.
      if (IMPORT_GCODE_RE.test(file.name)) {
        settle();
        if (window.NSO_MICROSCOPE) { window.NSO_MICROSCOPE.openFile(file.name, e.target.result); nsoCloseTopCard('menu-import'); }
        else setStatus(`G-scope is not loaded - ${file.name} was not opened`, true);
        return;
      }
      if (/\.3mf$/i.test(file.name)) {
        // A sliced project carries a toolpath (`Metadata/plate_N.gcode`) and
        // no readable model objects. It goes to G-scope - the one G-code tool -
        // and NOT onto the plate: a slice is something you look through, and
        // what leaves G-scope does so through its Export or Crop, by choice.
        // Recognised by CONTENT, never by the name: `.gcode.3mf` is not one
        // extension, and a slice renamed to `plate.3mf` used to fall through
        // to import3MF and fail with "No objects found in this 3MF".
        if (window.NSO_MICROSCOPE && window.NSO_MICROSCOPE.isSliced(e.target.result)) {
          settle();
          window.NSO_MICROSCOPE.openFile(file.name, e.target.result);
          nsoCloseTopCard('menu-import');
          return;
        }
        import3MF(file.name, e.target.result).then(result => {
          if (result && result.objects && result.objects.length) {
            noteRecentLoad(file, origin);
            nsoCloseTopCard('menu-import');      // the model is on the plate: the Import card has done its job
          }
        }).then(settle, settle);
        return;
      }
      try {
        const geometry = loader.parse(e.target.result);
        if (!geometry.attributes || !geometry.attributes.position) {
          throw new Error('Invalid geometry');
        }
        addModelFromZUpGeometryAsync(file.name, geometry).then(id => {
          if (id != null) {
            noteRecentLoad(file, origin);
            nsoCloseTopCard('menu-import');      // the model is on the plate: the Import card has done its job
          }
        }).then(settle, settle);
      } catch (err) {
        settle();
        console.error(err);
        setStatus(`Failed to load ${file.name}. Try re-exporting as binary STL.`, true);
      }
    };
    reader.readAsArrayBuffer(file);
  });
}

/* A top-row card (Import, Export) is a <details>; it closes by losing `open`.
   Called once the work it was opened for has finished - the piece is on the
   plate, the file has been handed to the browser - never earlier, so a failed
   load or a cancelled export leaves the card up for another try. */
function nsoCloseTopCard(id) {
  const card = document.getElementById(id);
  if (card && card.open) card.open = false;
}

function noteRecentLoad(file, origin) {
  if (window.NSORecent) window.NSORecent.noteLoad(file, origin);
}

/**
 * The one ingest path for imported geometry. `geometry` is non-indexed, in the
 * file's own axes (Z up, millimetres, untranslated) - what STLLoader hands
 * back for an STL and what the 3MF reader builds per object.
 */
function addModelFromZUpGeometry(name, geometry, opts) {
  // Capture the raw triangle soup BEFORE rotateX/center - original
  // file axes, untranslated. This is what the sandbox cut engine
  // was validated against; the display mesh below is a transformed
  // copy for viewport/UI purposes only and is never read by rawCut.
  const rawTris = new Float32Array(geometry.attributes.position.array);
  geometry = zUpToYUp(geometry);
  geometry.computeVertexNormals();
  // Compute the center offset ourselves (THREE's .center() doesn't
  // return it) so Split can invert it later to map a display-space
  // plane back into raw, untranslated coordinates.
  geometry.computeBoundingBox();
  const bb = geometry.boundingBox;
  const centerOffset = {
    x: (bb.min.x + bb.max.x) / 2,
    y: (bb.min.y + bb.max.y) / 2,
    z: (bb.min.z + bb.max.z) / 2
  };
  geometry.center();
  // Extra options ride through untouched, so the scene restore can ingest a
  // piece without the auto-placement and status line a fresh upload wants.
  const options = Object.assign({}, opts || {},
    { rawTris: rawTris, rawAxis: 'zup', centerOffset: centerOffset });
  return addModel(name, geometry, options);
}

/**
 * addModelFromZUpGeometry for an import. A small piece goes in exactly as it
 * always did (synchronously - the promise is only for the caller that wants
 * one). A big piece is registered but NOT put on the plate until its tree is
 * built (nso_bvh.js, in a worker, with a progress line), so that the first
 * thing the user can click is already something a click can be answered for
 * in microseconds, and the page is never held while the tree is made.
 */
function addModelFromZUpGeometryAsync(name, geometry, opts) {
  const n = geometry && geometry.attributes && geometry.attributes.position
    ? geometry.attributes.position.count / 3 : 0;
  if (!(window.NSO_BVH && window.NSO_BVH.isBig(n))) {
    return Promise.resolve(addModelFromZUpGeometry(name, geometry, opts));
  }
  const options = Object.assign({}, opts || {});
  const wasSilent = !!options.silent;
  options.silent = true;                       // registered now, placed once indexed
  const t0 = performance.now();
  setStatus(`Indexing ${name} (${n.toLocaleString()} triangles)...`);
  const id = addModelFromZUpGeometry(name, geometry, options);
  if (id == null) return Promise.resolve(id);
  const model = state.models.find(x => x.id === id);
  // Until it is placed the active bed may not change (app-beds.js busyReason): it lands on the bed it started on.
  state.importsPending = (state.importsPending || 0) + 1;
  const settled = () => { state.importsPending = Math.max(0, (state.importsPending || 1) - 1); };
  return window.NSO_BVH.ensureGeometry(model.geometry).then(r => { settled(); return r; }, e => { settled(); throw e; }).then(() => {
    if (!wasSilent && state.models.indexOf(model) >= 0) {
      placeNewModel(id, name, options);
      setStatus(`Loaded: ${name} (${model.size.x.toFixed(0)}x${model.size.y.toFixed(0)}x${model.size.z.toFixed(0)} mm, ` +
                `${n.toLocaleString()} triangles, indexed in ${((performance.now() - t0) / 1000).toFixed(1)} s)`);
    }
    return id;
  });
}

/**
 * Where a project file put its pieces, as plate-centred placements.
 *
 * `objects` are nso-3mf-read.js's, in the slicer's plate frame (front-left
 * corner origin, Y away from the viewer, Z up). The mapping is
 * buildPlacedObjects3MF's run backwards: Studio X = x + plate.w / 2 and
 * Studio Y = -z + plate.d / 2, so x = X - w / 2 and z = d / 2 - Y, taken at the
 * centre of each piece's footprint (a model is centred on its bounding box when
 * it comes in, and a piece with no pose sits with that centre on x, z).
 *
 * @returns {{at: Array<{x:number,z:number}>|null, outside: number}}
 *          at is null - and outside counts the pieces whose footprint is not
 *          entirely on the plate - when any piece would not fit it
 */
function savedPlacements3MF(objects, plate) {
  const SLACK = 0.01;                       // mm: a piece touching the bed edge fits
  const at = [];
  let outside = 0;
  objects.forEach(obj => {
    const p = obj.positions;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i + 2 < p.length; i += 3) {
      if (p[i] < x0) x0 = p[i];
      if (p[i] > x1) x1 = p[i];
      if (p[i + 1] < y0) y0 = p[i + 1];
      if (p[i + 1] > y1) y1 = p[i + 1];
    }
    const fits = x0 >= -SLACK && x1 <= plate.w + SLACK && y0 >= -SLACK && y1 <= plate.d + SLACK;
    if (!fits) outside++;
    at.push({ x: (x0 + x1) / 2 - plate.w / 2, z: plate.d / 2 - (y0 + y1) / 2 });
  });
  return { at: outside ? null : at, outside };
}

/**
 * A Bambu project laid out over several plates, as NSO's beds (app-beds.js). Studio stands its plates in a grid -
 * compute_colum_count: ceil-ish of the square root of the count - plate i at column i % cols, row i / cols, each a
 * plate and a fifth further on (x right, rows going -Y), and writes every piece in that one frame. Each object is put
 * on the plate its footprint stands on, at its place there, re-centred on this app's plate. Plates with nothing on
 * them are dropped (the owner's stars, 2026-12-02: Studio's plate 1 empty, the stars on 2 and 3 - they come in as
 * Plates 1 and 2). The bed size is the project's printable_area when it has one, else this app's plate.
 *
 * @returns {{bed:number[], at:Array<{x:number,z:number}>, plates:number}|null} null when a piece stands on no plate,
 *          would not fit this app's plate, or the file uses more plates than the app holds
 */
function bambuPlates3MF(objects, plateCount, projectSettings, plate, maxBeds) {
  if (!(plateCount > 1)) return null;
  let bw = plate.w, bd = plate.d;
  const area = projectSettings && projectSettings.printable_area;
  if (Array.isArray(area) && area.length >= 3) {
    const pts = area.map(v => String(v).split('x').map(Number));
    if (pts.every(q => q.length === 2 && isFinite(q[0]) && isFinite(q[1]))) {
      bw = Math.max(...pts.map(q => q[0])) - Math.min(...pts.map(q => q[0]));
      bd = Math.max(...pts.map(q => q[1])) - Math.min(...pts.map(q => q[1]));
    }
  }
  const root = Math.sqrt(plateCount), cols = root > Math.round(root) ? Math.round(root) + 1 : Math.round(root);
  const sx = bw * 1.2, sy = bd * 1.2, SLACK = 0.05;
  const studio = [], at = [];
  for (const obj of objects) {
    const p = obj.positions;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i + 2 < p.length; i += 3) {
      if (p[i] < x0) x0 = p[i]; if (p[i] > x1) x1 = p[i];
      if (p[i + 1] < y0) y0 = p[i + 1]; if (p[i + 1] > y1) y1 = p[i + 1];
    }
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const col = Math.floor(cx / sx), row = Math.floor((bd - cy) / sy);
    if (col < 0 || col >= cols || row < 0) return null;
    const k = row * cols + col;
    if (k >= plateCount) return null;
    const ox = col * sx, oy = -row * sy;
    const lx0 = x0 - ox, lx1 = x1 - ox, ly0 = y0 - oy, ly1 = y1 - oy;
    if (lx0 < -SLACK || ly0 < -SLACK || lx1 > bw + SLACK || ly1 > bd + SLACK) return null;
    /* on this app's plate: the piece where it stood, the plates' centres matched */
    const x = (lx0 + lx1) / 2 - bw / 2, z = bd / 2 - (ly0 + ly1) / 2;
    if (Math.abs(x) + (x1 - x0) / 2 > plate.w / 2 + SLACK || Math.abs(z) + (y1 - y0) / 2 > plate.d / 2 + SLACK) return null;
    studio.push(k); at.push({ x, z });
  }
  const used = [...new Set(studio)].sort((a, b) => a - b);
  if (used.length < 2 || used.length > (maxBeds || 6)) return null;
  return { bed: studio.map(k => used.indexOf(k)), at, plates: used.length };
}

/**
 * 3MF import. nso-3mf-read.js pulls one triangle soup per build item out of the
 * archive (millimetres, Z up, transforms applied); each becomes its own model,
 * named from the file's own object names.
 *
 * TWO ROUTES, decided by what the file carries:
 *
 *   an NSO scene block   Metadata/nso_scene.json, written by this app's own
 *                        export. The plate comes back as it was left: pose,
 *                        locks, seat gaps, skin, paint, the non-solid flags.
 *   anything else        geometry only - a file straight from Bambu Studio or
 *                        MakerWorld has no such part and nothing here assumes
 *                        one. A block this build cannot read takes the same
 *                        route, with a console warning. Two or more objects
 *                        land where the file has them (savedPlacements3MF), or
 *                        side by side as for an STL when one would be off the plate.
 *
 * Print settings, materials and everything else in the archive are still
 * ignored on both routes.
 */
function import3MF(filename, arrayBuffer) {
  if (!window.NSO3MFRead) {
    setStatus('3MF reader failed to load - check console', true);
    return Promise.resolve(null);
  }
  setStatus(`Reading ${filename}...`);
  /* A big file is read in a worker: the XML of a 947,000-triangle piece is 81 MB
     and took 5 s of the page's thread, a window that could not be clicked. The
     small ones - everything the checks import - are read where they always were. */
  const inPage = () => window.NSO3MFRead.parse3MF(new Uint8Array(arrayBuffer), { name: filename });
  const parsing = (arrayBuffer.byteLength >= 4 * 1024 * 1024 && window.NSO_Work && window.NSO_Work.isAvailable())
    ? window.NSO_Work.run('3mf', ['nso-3mf-read.js'], 'NSO3MFRead.parse3MFTransfer',
                          [new Uint8Array(arrayBuffer), { name: filename }]).promise.catch(err => {
        console.warn(`${filename}: background read failed (${err && err.message}); reading here`);
        return inPage();
      })
    : inPage();
  return parsing
    .then(result => {
      result.warnings.forEach(w => console.warn(`${filename}: ${w}`));

      const scene = readSceneBlock(filename, result);
      if (scene) {
        const restored = restoreSceneFrom3MF(filename, result, scene);
        if (restored != null) {
          if (restored) {
            setStatus(`Restored ${restored} piece(s) from ${filename} - ` +
                      (scene.scope === 'plate' ? 'plate, poses and per-piece state as saved'
                                               : 'piece and its state as saved'));
          } else {
            setStatus(`${filename}: the saved scene had nothing this build could rebuild`, true);
          }
          return result;
        }
      }

      /* A Studio project's own settings, kept under the file's name: the Print card slices with them when the plate's parts are this
         file's (app-print.js plateProject) - the same settings the project was sliced with in Studio. */
      if (result.projectSettings) {
        window.nsoProjects = window.nsoProjects || {};
        window.nsoProjects[filename] = { config: result.projectSettings, objects: result.objectSettings || [] };
      }

      /* Two or more objects and no scene block: a project from Studio or
         MakerWorld, with every piece already laid out on its plate. Each piece
         keeps the XY the file gave it, unless one would fall off this plate -
         then the whole set goes in as it always did. */
      /* ...one object too (the owner, 2026-12-11: a P1S sheet Studio held clear of the no-print corner came in centred, in it): where
         the file has it, when it fits; else the middle, as an STL */
      const solo = !scene && result.objects.length === 1;
      const kept = (!scene && result.objects.length >= 1)
        ? savedPlacements3MF(result.objects, getCurrentPlate()) : null;
      /* ...a project over several plates: each piece onto its own plate (bambuPlates3MF), the beds added as they are
         needed - from the active one when it is empty, else after the last */
      const B = typeof NSO_BEDS !== 'undefined' ? NSO_BEDS : null;
      let onPlates = kept && !kept.at && B ? bambuPlates3MF(result.objects, result.plateCount, result.projectSettings, getCurrentPlate(), B.MAX) : null;
      const base = onPlates ? B.importBase(onPlates.plates) : -1;
      if (base < 0) onPlates = null;
      let loaded = 0;
      const painted = [];
      let chain = Promise.resolve();
      result.objects.forEach((obj, i) => {
        chain = chain.then(() => {
          const geometry = new THREE.BufferGeometry();
          geometry.setAttribute('position', new THREE.BufferAttribute(obj.positions, 3));
          /* sourceFile: the file the piece came out of - a 3MF's objects carry their designer's names, and an export is named after the file */
          /* paint: a Studio project's painted colours, and each part's own filament (nso_paint.js, docs/MULTICOLOR.md) */
          const paint = obj.paint && window.NSO_Paint ? window.NSO_Paint.make(obj.paint.codes, obj.paint.flip, obj.paint.ext, obj.paint.colours) : null;
          if (paint) painted.push(obj.name + ': ' + window.NSO_PaintView.describe({ paint }));
          const o3 = Object.assign({ srcVertexIds: obj.vertexIds || null, sourceFile: filename, paint }, kept && kept.at ? { at: kept.at[i] } : {},
                                   onPlates ? { at: onPlates.at[i], bed: base + onPlates.bed[i] } : kept && !kept.at && !solo ? { pack: true } : {});
          return addModelFromZUpGeometryAsync(obj.name, geometry, o3)
            .then(id => { if (id) loaded++; });
        });
      });
      return chain.then(() => {
        if (onPlates) B.importDone(base);
        if (loaded === 1 && solo && kept && kept.at) {
          setStatus(`Loaded ${result.objects[0].name} from ${filename} - at its position in the file`);
        } else if (loaded > 1) {
          setStatus(`Loaded ${loaded} objects from ${filename}` +
                    (result.application ? ` (${result.application})` : '') +
                    (onPlates ? ` - on Plates ${base + 1} to ${base + onPlates.plates}, each where the file has it`
                      : kept ? (kept.at ? ' - each at its position in the file'
                                        : ' - did not fit one plate at its saved positions; laid out over as many plates as it needs') : ''));
        } else if (!loaded) {
          setStatus(`${filename}: no usable geometry found`, true);
        }
        /* painted in colours: said once, after the load's own line */
        if (loaded && painted.length) setStatus(`Loaded ${filename} - painted in colour: ${painted.join('; ')}`);
        return result;
      });
    })
    .catch(err => {
      console.error(err);
      setStatus(`Failed to load ${filename}: ${err && err.message ? err.message : 'not a readable 3MF'}`, true);
      return null;
    });
}

function addModel(name, geometry, opts) {
  const options = opts || {};
  const id = nextId++;
  const bbox = new THREE.Box3().setFromBufferAttribute(geometry.attributes.position);
  const size = new THREE.Vector3();
  bbox.getSize(size);

  // Sanity check
  if (size.x < 0.1 || size.y < 0.1 || size.z < 0.1) {
    setStatus(`${name} looks empty or invalid`, true);
    return null;
  }

  // Center so red plane and clip share the same origin every time
  geometry.center();
  geometry.computeBoundingBox();
  const size2 = new THREE.Vector3();
  geometry.boundingBox.getSize(size2);

  state.models.push({
    id,
    name: name.replace(/\.stl$/i, ''),
    sourceFile: options.sourceFile || null,            // the file it was opened from, when that is not its name (a 3MF's object)
    geometry,
    quantity: 1,
    size: { x: size2.x, y: size2.y, z: size2.z },
    orientedGeometry: null,
    // Raw-mesh cut engine data - original file axes, untranslated. Only
    // present when loaded via handleFiles (or handed over by a raw-engine
    // verb); absent on programmatically rebuilt models, which Split cuts on
    // their display mesh with the same engine (splitBothSides, app-cut.js).
    rawTris: options.rawTris || null,
    rawAxis: options.rawAxis || null,
    centerOffset: options.centerOffset || null,
    // A 3MF's own vertex indexing, one id per soup vertex (nso-3mf-read.js vertexIds): the 3MF export writes it back
    // while it still lines up with the geometry (nsoIndexForExport), so shells that touch stay apart
    srcVertexIds: options.srcVertexIds || null,
    // Painted filament colours from a Studio project (nso_paint.js), while the triangles are the ones they were read with
    paint: options.paint || null
  });

  if (!options.keepSelection) {
    state.cutT = 0.5;
  }
  renderModelList();
  updateOptimizeButton();
  updateEditSize();
  if (!options.silent) placeNewModel(id, name, options);
  return id;
}

/** What a fresh upload does once it exists: onto the plate beside what is
    there (or into the open cutter), and the status line that says so. */
function placeNewModel(id, name, options) {
  const model = state.models.find(x => x.id === id);
  if (!model) return;
  const size2 = model.size;
  /* Cut's armed cutter shows one piece alone (showEditPreview empties the plate).
     Crop's card is armed with no blade and keeps the plate: a piece imported while
     it is open - the cutter for Piece or Outline - lands on the plate beside the rest. */
  if (state.cutterOpen && state.cutTool !== 'crop' && !options.keepSelection && !options.at && !(typeof cutPlateOn === 'function' && cutPlateOn())) {
    /* (A 3MF that keeps the file's own positions - options.at - is a plate laid out, not one piece to cut: it goes down where the file puts it.)
       The piece just loaded is the one the cutter works on: showEditPreview shows getActiveModel(), which is state.editId, and
       nothing else sets it on an upload - so with the Cut card open and nothing picked the preview was skipped, the plate stayed
       empty, and the status line still said "cutter open, slide red plane". */
    state.editId = id;
    showEditPreview();
    renderModelList();                                       // the list marks the picked piece
    updateEditSize();                                        // and the card's size line and blade follow it
    if (typeof updateCutterUI === 'function') updateCutterUI();   // and Cut is live again (it was off with no piece to cut)
    setStatus(`Loaded: ${name} (${size2.x.toFixed(0)}x${size2.y.toFixed(0)}x${size2.z.toFixed(0)} mm) - cutter open, slide red plane`);
  } else if (!options.keepSelection) {
    // Offset new uploads so they don't stack on existing plate pieces
    let x = 0, z = 0;
    const B = typeof NSO_BEDS !== 'undefined' ? NSO_BEDS : null;
    if (options.at) {
      // A 3MF import that keeps the file's own positions (savedPlacements3MF, bambuPlates3MF) says where - and on which plate.
      if (options.bed != null && B) B.seatOn(model, options.bed);
      x = options.at.x;
      z = options.at.z;
    } else if (state.placed.length || options.pack) {
      /* the first free spot on this plate, else on the next - a plate added when they are all full (app-beds.js seat). Each new
         piece used to go 4 mm right of the last: 36 stars ran off the plate and off the screen (the owner, 2026-12-02) */
      const spot = B ? B.seat(model) : null;
      if (spot) { x = spot.x; z = spot.z; }
      else if (state.placed.length) {
        const maxX = Math.max(...state.placed.map(p => p.x + (p.width || 0) / 2));
        x = maxX + size2.x / 2 + 4;
      }
    }
    placeModelMovable(model, x, z);
    if (B && B.count() > 1 && typeof renderModelList === 'function') renderModelList();
    setStatus(`Loaded: ${name} (${size2.x.toFixed(0)}x${size2.y.toFixed(0)}x${size2.z.toFixed(0)} mm) - drag to move, Open cutter, or Optimize`);
  }
}

// Clear display meshes only - never dispose shared model geometries
function clearDisplayMeshes() {
  if (!state.modelGroup) return;
  const kids = state.modelGroup.children.slice();
  for (let i = 0; i < kids.length; i++) {
    const child = kids[i];
    state.modelGroup.remove(child);
    if (child.material) {
      if (Array.isArray(child.material)) child.material.forEach(m => m.dispose());
      else child.material.dispose();
    }
    // Do NOT dispose geometry - it may be shared with state.models
  }
  // Safety: empty group
  while (state.modelGroup.children.length) {
    state.modelGroup.remove(state.modelGroup.children[0]);
  }
}

// Show a single model on the plate so upload has immediate feedback

/** Put a library model on the plate as a movable piece (does not wipe other pieces). */
function applyPlacedOrientation(entry, ori) {
  if (!entry || !ori) return;
  entry.rotY = ori.rotY || 0;
  entry.flipX = !!ori.flipX;
  entry.tipX = ori.tipX || 0;
  entry.tipZ = ori.tipZ || 0;
  entry.tiltX = ori.tiltX || 0;
  entry.tiltZ = ori.tiltZ || 0;
  entry.liftY = ori.liftY || 0;
  if (typeof applyMeshRotation === 'function') applyMeshRotation(entry);
}

function placeModelMovable(model, x, z) {
  if (!model || !model.geometry || !state.modelGroup) return null;
  // Avoid duplicate plate instances of same source unless caller wants clones (clones are new models)
  const mat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8, metalness: 0.05, roughness: 0.4,
    emissive: 0x0a3a5c, emissiveIntensity: 0.25
  });
  const mesh = new THREE.Mesh(model.geometry, mat);
  const h = model.size.y / 2 + 0.3;
  const px = (typeof x === 'number') ? x : 0;
  const pz = (typeof z === 'number') ? z : 0;
  mesh.position.set(px, h, pz);
  mesh.userData.placedIndex = state.placed.length;
  mesh.userData.sourceId = model.id;
  state.modelGroup.add(mesh);
  const entry = {
    mesh,
    geometry: model.geometry,
    name: model.name,
    x: px,
    z: pz,
    width: model.size.x,
    depth: model.size.z,
    height: model.size.y,
    yaw: 0,
    rotY: 0,
    flipX: false,
    tipX: 0,
    overflow: false,
    sourceId: model.id,
    outline: null
  };
  state.placed.push(entry);
  /* SEATED ON THE BED'S FLOOR (0.2, settlePlacedOnBed) - not size / 2 + 0.3, which left a piece that was never dragged 0.1 mm above every
     piece that was: the owner's wave ladder (2026-12-03) sliced its undragged 10 mm piece from layer 2, a bridge on air with no first layer,
     and the P1S refused the file ("unable to parse", 0500-4003). */
  if (typeof settlePlacedOnBed === 'function') settlePlacedOnBed(entry);
  const exportBtn = document.getElementById('btn-export-stl');
  if (exportBtn) exportBtn.disabled = false;
  updateAdjustUI();
  return entry;
}

function framePlateHome() {
  if (!state.camera || !state.controls) return;
  const plate = (typeof getCurrentPlate === 'function') ? getCurrentPlate() : { w: 180, d: 180 };
  const w = plate.w || 180;
  const d = plate.d || 180;
  // more than one bed (app-beds.js): every bed in the frame, seen from the front like Bambu Studio's plate view
  if (typeof NSO_BEDS !== 'undefined' && NSO_BEDS.count() > 1) {
    const v = NSO_BEDS.frameView(state.camera);
    state.camera.far = Math.max(state.camera.far, v.distance * 3);
    state.camera.updateProjectionMatrix();
    state.controls.target.set(v.target.x, v.target.y, v.target.z);
    state.camera.position.set(v.position.x, v.position.y, v.position.z);
    state.controls.update();
    return;
  }
  if (state.camera.far > 2000) { state.camera.far = 2000; state.camera.updateProjectionMatrix(); }
  state.controls.target.set(0, 6, 0);
  state.camera.position.set(w * 1.08, Math.max(w, d) * 0.92, d * 1.18);
  state.controls.update();
}

function frameSelectedPiece() {
  framePlateHome();
  setStatus('Camera: plate view');
}

/* How many plates have pieces on them: the active plate's state.placed plus
   each other plate's stashed list (app-beds.js info()). One plate, the app as
   it always was, is 1 with a piece and 0 without. */
function nsoPlatesInPlay() {
  if (typeof NSO_BEDS !== 'undefined' && NSO_BEDS && typeof NSO_BEDS.info === 'function') {
    return NSO_BEDS.info().filter(function (r) { return r.placed > 0; }).length;
  }
  return state.placed.length > 0 ? 1 : 0;
}

/* CLEAR PLATE IS A WIPE. The pieces go off the plate AND out of state.models,
   with everything that named them: the two stacks (an entry names a model, a
   piece, a geometry that would be put back on a plate that is no longer
   there), the edit, Join and cutter ids, the selection, the Supports card's
   host. The geometries they held are released through nsoReleaseGeometries
   (GEOMETRY LIFECYCLE above) once nothing names them. A piece comes back by
   being loaded again - Import > From File, From Library or Recent - as a new
   model. Clear plate is not undoable and never was: the Undo line is emptied,
   not added to. Other callers of clearPlaced (a cut, Optimize, Join) re-place
   pieces and keep state.models; only this function wipes it. Returns how many
   geometries it disposed, for the check. */
function clearPlateOnly() {
  /* A FRESH START WHEN THIS IS THE ONLY PLATE IN PLAY. With one plate holding
     pieces (the common, single-plate case) Clearing it leaves nothing in play
     anywhere, so every armed mode is disarmed and every tool, card and menu is
     closed - leaveTool(), the same gesture as a double-click on the canvas -
     and the app starts over. With pieces on more than one plate the other
     plates' work is still in play, so Clear plate stays what it was: this
     plate's wipe and the helper teardown below, nothing more. Counted BEFORE
     the wipe. */
  if (nsoPlatesInPlay() <= 1 && typeof leaveTool === 'function') leaveTool();
  // Every tool closed and every helper gone first, while the pieces they
  // were drawn on are still there to close against (nso-helpers.js).
  nsoHelpers.teardown('clear-plate');
  if (window.NSO_SUPPORTS_CARD) {
    // the Supports card's host, tips, circles and erasures go with the pieces - this bed's, and not another's
    if (typeof NSO_BEDS !== 'undefined' && NSO_BEDS.count() > 1 && NSO_SUPPORTS_CARD.forget) NSO_SUPPORTS_CARD.forget(state.models.map(m => m.id));
    else NSO_SUPPORTS_CARD.forgetAll();
  }
  // the Supports Blockers are this bed's too: they were put round the pieces that are going
  if (window.NSO_SUPPORT_BLOCKERS) window.NSO_SUPPORT_BLOCKERS.forget();
  // Named before anything is dropped: the models, the plate, and what both stacks hold.
  const leaving = new Set();
  [state.models, state.placed, state.undoStack, state.redoStack].forEach(root => nsoGeometriesNamed(root, leaving));
  clearPlaced();
  removeCutHelper();
  state.models = [];
  state.undoStack = [];
  state.redoStack = [];
  state.editId = null;
  state.cutT = 0.5;
  state.previewMesh = null;
  state.selectedIndex = -1;
  state.moveIndex = -1;
  state.moveDragging = false;
  state.cutterOpen = false;
  state.cutTool = null;
  state.cutDragging = false;
  // Join keeps ids of its own (A is editId; B, the hull, C and their faces): its one reset
  // (app-join.js) also drops the Center lock target picked on A. The stored face pick names a piece too.
  if (typeof clearJoinSlots === 'function') clearJoinSlots();
  else { state.joinPartnerId = null; state.joinThirdId = null; state.joinHullId = null; state.joinFaceA = state.joinFaceB = state.joinFaceC = null; }
  if (typeof clearFacePick === 'function') clearFacePick();
  // Nothing on the plate, the stacks or the scene names them now: what is left is disposed.
  const released = nsoReleaseGeometries(Array.from(leaving));
  updateUndoBtn();          // Undo and Redo both off, and the right-click menu follows
  renderModelList();
  updateOptimizeButton();
  updateEditSize();
  updateCutterUI();
  updateAdjustUI();
  setStatus('Plate cleared - the loaded pieces are in Import > Recent. Upload or Open cutter still work.');
  return released;
}

function cloneSelectedModel(opts) {
  const m = getActiveModel();
  if (!m) {
    const p = state.selectedIndex >= 0 ? state.placed[state.selectedIndex] : null;
    if (p && p.sourceId != null) {
      const found = state.models.find(x => x.id === p.sourceId);
      if (found) state.editId = found.id;
    }
  }
  const src = getActiveModel();
  if (!src || !src.geometry) {
    setStatus('Select a model to clone', true);
    return;
  }
  // Clone works on a piece that is on the plate; a loaded piece that was
  // cleared off it is loaded again from Import > Recent.
  if (!modelIsOnPlate(src)) {
    setStatus('Select a piece on the plate to clone', true);
    return;
  }
  // The Clone button reads the count box; the right-click menu asks for one copy.
  const n = (opts && typeof opts.count === 'number')
    ? Math.max(1, Math.min(20, opts.count))
    : Math.max(1, Math.min(20, Number(document.getElementById('clone-count')?.value) || 1));
  /* CLONES LAND NEXT TO THE PIECE, THE WAY AN IMPORT DOES.
     They used to be dealt into a grid that started in the plate's corner, so
     the first clone appeared far from the piece it copied and the rest queued
     along the plate's edge. placeNewModel() (From File, From Library) puts a
     new piece just right of the rightmost piece, 4 mm clear; a clone does the
     same, in line with the piece it copies, alternating sides so the row
     grows outward from the original in both directions. */
  const gap = 4;
  const srcPlaced = (state.selectedIndex >= 0 && state.placed[state.selectedIndex]
      && state.placed[state.selectedIndex].sourceId === src.id)
    ? state.placed[state.selectedIndex]
    : state.placed.find(p => p.sourceId === src.id);
  const rowZ = srcPlaced ? srcPlaced.z : 0;
  /* EACH CLONE TAKES THE FREE SPOT NEAREST THE PLATE'S CENTRE.
     Clones used to stack on one side of the original, so pressing Clone
     several times walked the copies off the plate while the other half of
     the plate stayed empty. Now each clone looks at the original's row first:
     it can go just right or just left of that row, and it takes whichever
     spot is on the plate and nearer the centre. When the row is full, the
     clone starts a new row in front of or behind it (in the same order:
     nearest first). Only pieces in a row's depth band set its edges, so a
     piece in another row does not push clones away. A clone NEVER hangs
     off the plate: when no spot fits, the clone goes to the next plate with
     room, or a plate is added for it (NSO_BEDS.cloneOverflow); only when
     that cannot be done (six plates, or a piece bigger than the plate) is it
     not made, and the status line says how many did not fit. */
  const plate = (typeof getCurrentPlate === 'function' && getCurrentPlate()) || { w: 180, d: 180 };
  const halfW = src.size.x / 2, halfD = src.size.z / 2;
  /* Anchor on the ORIGINAL piece, not the selection: after a clone the
     selection moves to the clone, and anchoring on it made later rows
     drift toward one edge. */
  const origPlaced = state.placed.find(p => p.name === src.name.replace(/-copy\d+$/i, '')) || srcPlaced;
  let homeX = origPlaced ? origPlaced.x : 0;
  let homeZ = origPlaced ? origPlaced.z : rowZ;
  const rowStep = src.size.z + gap;
  const fitsPlate = (x, z) => Math.abs(x) + halfW <= plate.w / 2 + 0.01
    && Math.abs(z) + halfD <= plate.d / 2 + 0.01;
  function rowSpots(z) {
    const band = state.placed.filter(p =>
      Math.abs(p.z - z) < (p.depth || 0) / 2 + halfD + gap / 2);
    // An empty row lines up with the original; the plate centre is the fallback.
    if (!band.length) return { xs: [homeX, 0], ordered: true };
    const right = Math.max(...band.map(p => p.x + (p.width || 0) / 2));
    const left = Math.min(...band.map(p => p.x - (p.width || 0) / 2));
    return { xs: [right + halfW + gap, left - halfW - gap], ordered: false };
  }
  function nextSpot() {
    const maxRows = Math.max(1, Math.ceil(plate.d / rowStep)) + 1;
    for (let k = 0; k <= maxRows; k++) {
      for (const sign of (k === 0 ? [1] : [1, -1])) {
        const z = homeZ + sign * k * rowStep;
        const r = rowSpots(z);
        const xs = r.ordered ? r.xs : r.xs.sort((a, b) => Math.abs(a) - Math.abs(b));
        const hit = xs.find(x => fitsPlate(x, z));
        if (hit !== undefined) return { x: hit, z };
      }
    }
    return null;
  }
  /* Copy names continue from the highest number already used, so cloning
     one at a time gives -copy1, -copy2, ... instead of -copy1 every time. */
  const baseName = src.name.replace(/-copy\d+$/i, '');
  const copyRe = new RegExp('^' + baseName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '-copy(\\d+)$', 'i');
  let copyNum = 0;
  nsoAllModels().forEach(m => {
    const mm = copyRe.exec(m.name || '');
    if (mm) copyNum = Math.max(copyNum, Number(mm[1]));
  });
  const newIds = [];
  let firstPlaced = null;
  let noRoom = 0;
  /* PAST THE TIDY ROWS: when no row has a box-shaped spot left, the clone
     is fitted between the real shapes, turned if that is what fits
     (app-clone-fit.js). Built on the first miss and kept for this press,
     so each clone after it fits around the one before. */
  let fitter, fitGap = 2, shapeFits = 0;
  {
    const g = Number(document.getElementById('gap')?.value);
    if (g >= 0 && isFinite(g) && document.getElementById('gap')) fitGap = Math.min(g, gap);
  }
  /* The clones made on the active bed so far get their one Undo entry there
     (each bed has its own Undo line), and the first of them is selected. */
  let made = 0, overflowed = false, overflowWhy = '';
  const bedsUsed = [];
  function flushBed() {
    if (!newIds.length) return;
    made += newIds.length;
    if (window.NSO_BEDS) bedsUsed.push(window.NSO_BEDS.activeNumber());
    /* The undo entry records the editId as it was BEFORE the selection moves,
       so it must be pushed first - it is what Undo puts back. */
    pushUndo({ type: 'addModels', ids: newIds.slice(), editId: state.editId, cutT: state.cutT });
    /* SELECT THE CLONE THROUGH THE APP'S ONE SELECTION PATH.
       This used to set state.editId = newIds[0] behind selectPlaced's back,
       which left the two halves of "what is selected" naming different
       pieces: the Edit card, the model list and every getActiveModel() tool
       followed the clone, while the red outline in the viewport - and
       state.selectedIndex, which the pose buttons and Attach read - stayed on
       the ORIGINAL. Measured: five tools in a row acted on a piece the user
       could not see was selected. selectPlaced moves both, and clears the
       outline it is taking the selection away from. */
    if (firstPlaced != null && firstPlaced >= 0 && typeof selectPlaced === 'function') {
      selectPlaced(firstPlaced);
    } else {
      state.editId = newIds[0];
    }
    newIds.length = 0;
    firstPlaced = null;
  }
  /* A piece that fits an empty plate never runs out of room: another plate takes it. */
  const fitsEmptyPlate = fitsPlate(0, 0);
  for (let i = 0; i < n; i++) {
    let spot = nextSpot();
    if (!spot && typeof window.nsoCloneFitter === 'function') {
      if (fitter === undefined) fitter = window.nsoCloneFitter(src, plate, fitGap) || null;
      const s2 = fitter && fitter.find({ x: homeX, z: homeZ });
      if (s2) { fitter.occupy(s2); spot = s2; spot.fit = true; shapeFits++; }
    }
    if (!spot && overflowed && window.NSO_BEDS && window.NSO_BEDS.spotOn) {
      /* a plate that already had pieces: its first box-shaped free spot */
      const s3 = window.NSO_BEDS.spotOn(window.NSO_BEDS.activeIndex(), src.size.x, src.size.z);
      if (s3) spot = { x: s3.x, z: s3.z };
    }
    if (!spot && fitsEmptyPlate && window.NSO_BEDS && typeof window.NSO_BEDS.cloneOverflow === 'function') {
      /* NO ROOM HERE: the next plate with room, or a new plate (the owner, 2026-12-16). */
      flushBed();
      const r = window.NSO_BEDS.cloneOverflow(src.size.x, src.size.z);
      if (r && !r.error) {
        overflowed = true;
        homeX = 0; homeZ = 0;        // an empty plate takes the clone at its centre
        fitter = undefined;          // the fitter was built on the plate left behind
        i--;                         // this clone is still to be made, on the plate now active
        continue;
      }
      overflowWhy = r && r.error ? r.error : '';
    }
    if (!spot) { noRoom = n - i; break; }
    const geo = src.geometry.clone();
    geo.computeBoundingBox();
    const name = baseName + '-copy' + (++copyNum);
    /* A CLONE OF A RAW PIECE IS A RAW PIECE.
       addModel() only records rawTris when it is handed them, and this call
       used to hand it the display geometry alone - so every clone arrived
       with rawTris null and every raw tool refused it by name: "Fatten needs
       a raw piece", "Hollow needs a raw piece", "Smooth needs a raw piece".
       Honest refusals about a piece that should never have been in that
       state, because src.rawTris was in hand the whole time.

       The three fields transfer verbatim: the clone's display geometry is
       src.geometry.clone(), addModel() re-centres it and the source was
       already centred, so that is a no-op and the same centerOffset still
       maps the same raw soup onto it. The soup is COPIED rather than shared -
       two models pointing at one buffer is an aliasing bug waiting for the
       first tool that writes in place, and clone already pays the same order
       of memory for geometry.clone(). */
    const id = addModel(name, geo, {
      keepSelection: true,
      silent: true,
      rawTris: (src.rawTris && src.rawTris.length) ? new Float32Array(src.rawTris) : null,
      srcVertexIds: src.srcVertexIds ? new Int32Array(src.srcVertexIds) : null,
      paint: src.paint && window.NSO_Paint ? window.NSO_Paint.clone(src.paint) : null,
      rawAxis: src.rawAxis || null,
      centerOffset: src.centerOffset
        ? { x: src.centerOffset.x, y: src.centerOffset.y, z: src.centerOffset.z }
        : null
    });
    if (id == null) continue;
    newIds.push(id);
    const model = state.models.find(x => x.id === id);
    if (!model) continue;
    const entry = placeModelMovable(model, spot.x, spot.z);
    if (entry && spot.fit) { if (spot.rotY) { entry.rotY = spot.rotY; applyMeshRotation(entry); } }
    else if (entry && fitter) {
      /* a row spot taken after a shape fit: the fitter must know it is taken */
      fitter = undefined;
    }
    if (entry && firstPlaced === null) firstPlaced = state.placed.indexOf(entry);
  }
  flushBed();
  renderModelList();
  updateOptimizeButton();
  updateEditSize();
  updateUndoBtn();
  const where = overflowed && bedsUsed.length
    ? ' onto Plate' + (bedsUsed.length > 1 ? 's ' + bedsUsed.join(', ') : ' ' + bedsUsed[0])
      + ' (no room left on the plate it was on)'
    : '';
  if (noRoom) {
    const why = overflowWhy ? ' - ' + overflowWhy
      : (!fitsEmptyPlate ? ' - the piece is bigger than the plate' : '');
    setStatus((made ? 'Cloned ' + made + ' x ' + baseName + where + '; ' : '')
      + 'no room on the plate for ' + noRoom + (made ? ' more' : ' clone' + (noRoom > 1 ? 's' : '')) + why, true);
  } else if (overflowed) {
    setStatus('Cloned ' + made + ' x ' + baseName + where + ' - Undo on each plate takes back its own clones');
  } else {
    setStatus('Cloned ' + made + ' x ' + baseName
      + (shapeFits ? (shapeFits === made ? ' into the gaps between pieces' : ' (' + shapeFits + ' fitted into the gaps)') : ' next to the piece'));
  }
}

function previewModelOnPlate(geometry, size) {
  if (!state.scene || !state.modelGroup) {
    setStatus('3D view not ready - refresh the page', true);
    return;
  }

  clearDisplayMeshes();
  state.placed = []; // preview is not a real pack
  const exportBtn = document.getElementById('btn-export-stl');
  if (exportBtn) exportBtn.disabled = true;

  // Auto-orient for a sensible preview (same logic as Optimize)
  let geo;
  let h = size.y;
  try {
    const best = autoOrient(geometry);
    geo = best.geometry;
    h = best.size.y;
  } catch (e) {
    geo = geometry.clone();
    geo.center();
  }

  const mat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    metalness: 0.05,
    roughness: 0.4,
    emissive: 0x0a3a5c,
    emissiveIntensity: 0.25
  });
  const cam = freezeCamera();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(0, h / 2 + 0.3, 0);
  state.modelGroup.add(mesh);
  restoreCamera(cam);
}

/* THE PIECES CARD IS THE PLATE. A loaded piece that is not on the plate any
   more (after Clear plate) is not a row here; Import > Recent is how it comes
   back (app-recent.js). A model is on the plate when a placed piece comes from
   it - or when it is the one piece the cutter is showing alone, which
   showEditPreview draws with state.placed emptied. state.models itself is
   untouched: this is only what the card, Quantity, Optimize and Clone read. */
function modelIsOnPlate(m) {
  if (!m) return false;
  if (state.placed.some(p => p && p.sourceId === m.id)) return true;
  const pv = state.previewMesh;
  return !!(pv && pv.userData && pv.userData.editPreview && m.id === state.editId);
}

function modelsOnPlate() {
  return state.models.filter(modelIsOnPlate);
}

/* Which rows the card was last drawn for. The card is redrawn when this
   changes (updateAdjustUI asks), so a piece landing on the plate or leaving
   it shows without every caller that moves one having to say so. */
var piecesListSig = null;
function syncPiecesList() {
  const sig = modelsOnPlate().map(m => m.id).join(',');
  if (sig === piecesListSig) return;
  renderModelList();
  updateOptimizeButton();
}

function renderModelList() {
  const el = document.getElementById('model-list');
  el.innerHTML = '';
  const onPlate = modelsOnPlate();
  piecesListSig = onPlate.map(m => m.id).join(',');
  // a Select all group (or the Supports card's lit plate) is the selection: every one of its rows is lit
  const grpIds = new Set(typeof nsoSelAllPieces === 'function' ? nsoSelAllPieces().concat(nsoLitPieces()).map(p => p.sourceId) : []);

  onPlate.forEach(m => {
    const row = document.createElement('div');
    let cls = 'model-item';
    if (grpIds.size ? grpIds.has(m.id) : m.id === state.editId) cls += ' active';
    if (m.id === state.joinPartnerId) cls += ' join-partner';
    row.className = cls;
    row.dataset.editId = String(m.id);
    row.innerHTML = `
      <span class="name" title="${m.name}">${m.name}</span>
      <div class="qty">
        <input type="number" min="1" max="30" value="${m.quantity}" data-id="${m.id}" />
      </div>
      <button class="remove" data-id="${m.id}" title="Remove">x</button>
    `;
    el.appendChild(row);
  });
  // The non-solid tag rides on the row it belongs to (app-nonsolid.js).
  if (typeof nsoNonSolidRefresh === 'function') nsoNonSolidRefresh();
  // So does the locked tag, and the outline on the mesh (app-poslock.js) -
  // every bake that swaps a mesh rebuilds the list, so this is where the
  // outline lands on the new mesh.
  if (typeof nsoPosLockRefresh === 'function') nsoPosLockRefresh();
  // And this is where the defect overlay (app-defects.js) notices the swap and
  // drops itself: the marks were children of the mesh the bake replaced, so a
  // stale check can never stay drawn over new geometry.
  if (typeof nsoDefectsRefresh === 'function') nsoDefectsRefresh();

  el.querySelectorAll('.model-item').forEach(row => {
    row.addEventListener('click', (e) => {
      if (e.target.closest('.qty') || e.target.closest('.remove')) return;
      const id = Number(row.dataset.editId);
      if (state.joinSession && state.joinArmed) {
        assignJoinClick(id);
        return;
      }
      state.editId = id;
      state.cutT = 0.5;
      const placedIdx = state.placed.findIndex(function (p) { return p && p.sourceId === id; });
      if (placedIdx >= 0) selectPlaced(placedIdx);
      else {
        renderModelList();
        updateEditSize();
        if (state.cutterOpen) {
          const mesh = getCutterTargetMesh();
          if (mesh) {
            removeCutHelper();
            state.previewMesh = mesh;
            buildCutHelper();
          }
        }
        if (typeof updateJoinUI === 'function') updateJoinUI();
      }
      return;
      state.cutT = 0.5;
      renderModelList();
      updateEditSize();
      if (state.cutterOpen) {
        showEditPreview();
        setStatus('Cutter on ' + (getActiveModel() ? getActiveModel().name : ''));
      } else {
        setStatus('Selected ' + (getActiveModel() ? getActiveModel().name : '') + ' - Open cutter to cut, or Optimize to nest');
      }
    });
  });

  el.querySelectorAll('.qty input').forEach(input => {
    input.addEventListener('change', (e) => {
      const id = Number(e.target.dataset.id);
      const model = state.models.find(m => m.id === id);
      if (model) {
        model.quantity = Math.max(1, Math.min(30, Number(e.target.value) || 1));
        e.target.value = model.quantity;
      }
    });
  });

  el.querySelectorAll('.remove').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const id = Number(e.target.dataset.id);
      state.models = state.models.filter(m => m.id !== id);
      if (state.editId === id) {
        state.editId = state.models.length ? state.models[state.models.length - 1].id : null;
        state.cutT = 0.5;
      }
      renderModelList();
      updateOptimizeButton();
      if (state.editId) showEditPreview();
      else {
        clearPlaced();
        removeCutHelper();
      }
    });
  });
  if (typeof updateJoinUI === 'function') updateJoinUI();
}

function updateOptimizeButton() {
  const btn = document.getElementById('btn-optimize');
  if (btn) btn.disabled = modelsOnPlate().length === 0;
}

// ===================== Orientation =====================
// density = pack more, but NEVER on a thin edge
// supports = lowest overhangs
function scoreOrientation(geometry, mode = 'density') {
  const bbox = new THREE.Box3().setFromBufferAttribute(geometry.attributes.position);
  const size = new THREE.Vector3();
  bbox.getSize(size);
  const footprint = size.x * size.z;
  const height = size.y;
  const maxSide = Math.max(size.x, size.z);
  const minSide = Math.min(size.x, size.z);
  const baseAspect = maxSide / Math.max(minSide, 0.1);
  const stability = footprint / Math.max(height * height, 1);

  // Hard ban: thin-edge / tip poses (min base width < 18mm or crazy aspect)
  const MIN_BASE = 18;
  const isThinEdge = minSide < MIN_BASE || baseAspect > 3.2 || stability < 0.18;

  let score;
  if (isThinEdge) {
    score = 1e9; // banned
  } else if (mode === 'density') {
    score = footprint * 0.5 + maxSide * 3 + height * 0.4;
  } else {
    score = height * 3.0 - footprint * 0.01 + maxSide * 0.2;
  }
  return { score, size, footprint, height, maxSide, baseAspect, stability, isThinEdge };
}

function autoOrient(geometry, mode = 'density') {
  const rotations = [
    [0, 0, 0],
    [Math.PI / 2, 0, 0],
    [-Math.PI / 2, 0, 0],
    [0, 0, Math.PI / 2],
    [0, 0, -Math.PI / 2],
    [Math.PI, 0, 0],
    [Math.PI / 2, 0, Math.PI / 2],
    [Math.PI / 2, 0, -Math.PI / 2],
    [-Math.PI / 2, 0, Math.PI / 2],
    [-Math.PI / 2, 0, -Math.PI / 2],
    [0, Math.PI / 2, 0],
    [0, -Math.PI / 2, 0],
    [Math.PI / 2, Math.PI / 2, 0],
    [-Math.PI / 2, Math.PI / 2, 0]
  ];

  let best = null;

  rotations.forEach(([rx, ry, rz]) => {
    const geo = geometry.clone();
    geo.rotateX(rx);
    geo.rotateY(ry);
    geo.rotateZ(rz);
    geo.computeBoundingBox();
    geo.center();
    const result = scoreOrientation(geo, mode);
    if (!best || result.score < best.score) {
      best = { geometry: geo, ...result, rot: [rx, ry, rz] };
    }
  });

  return best;
}

// ===================== Nesting =====================
// Footprints: 0 deg, 90 deg, +/-45 deg yaw. AABB expands at 45 deg.
function footprintsFor(geo, size, allowRotate) {
  const list = [{ geometry: geo, width: size.x, depth: size.z, height: size.y, rotY: 0 }];
  if (!allowRotate) return list;
  list.push({ geometry: geo, width: size.z, depth: size.x, height: size.y, rotY: Math.PI / 2 });
  const w45 = size.x * Math.SQRT1_2 + size.z * Math.SQRT1_2;
  const d45 = w45;
  list.push({ geometry: geo, width: w45, depth: d45, height: size.y, rotY: Math.PI / 4 });
  list.push({ geometry: geo, width: w45, depth: d45, height: size.y, rotY: -Math.PI / 4 });
  return list;
}

/* Cut a rectangle out of a list of free rectangles, keeping the (up to four)
   strips that survive around it. Used to reserve the ground a locked piece is
   already standing on before anything is packed. */
function subtractFreeRect(rects, box) {
  const EPS = 1e-6;
  const out = [];
  for (const r of rects) {
    const ox0 = Math.max(r.x, box.minx);
    const ox1 = Math.min(r.x + r.w, box.maxx);
    const oz0 = Math.max(r.z, box.minz);
    const oz1 = Math.min(r.z + r.d, box.maxz);
    if (!(ox1 > ox0 + EPS && oz1 > oz0 + EPS)) { out.push(r); continue; }   // misses this rect
    if (ox0 > r.x + EPS) out.push({ x: r.x, z: r.z, w: ox0 - r.x, d: r.d });
    if (ox1 < r.x + r.w - EPS) out.push({ x: ox1, z: r.z, w: r.x + r.w - ox1, d: r.d });
    if (oz0 > r.z + EPS) out.push({ x: r.x, z: r.z, w: r.w, d: oz0 - r.z });
    if (oz1 < r.z + r.d - EPS) out.push({ x: r.x, z: oz1, w: r.w, d: r.z + r.d - oz1 });
  }
  return out;
}

/* `blockers` are world-space XZ footprints ({minx,maxx,minz,maxz}) that the
   packer must not place on: the pieces the user locked, which keep the pose
   they already have. They are inflated by `gap` so a packed piece lands the
   same clearance away from a locked neighbour as from a packed one. */
function packModels(instances, plate, gap, allowRotate, blockers) {
  const placed = [];
  let freeRects = [{ x: -plate.w / 2, z: -plate.d / 2, w: plate.w, d: plate.d }];
  if (blockers && blockers.length) {
    for (const b of blockers) {
      freeRects = subtractFreeRect(freeRects, {
        minx: b.minx - gap, maxx: b.maxx + gap, minz: b.minz - gap, maxz: b.maxz + gap
      });
    }
    freeRects.sort((a, b2) => a.z - b2.z || a.x - b2.x);
  }

  // Largest footprint first
  const sorted = [...instances].sort((a, b) => (b.width * b.depth) - (a.width * a.depth));

  for (const inst of sorted) {
    // Candidate footprints: as-is + 90 deg yaw if allowed
    const candidates = footprintsFor(inst.geometry, {
      x: inst.width, y: inst.height, z: inst.depth
    }, allowRotate);

    // Also try other base orientations of the source model if attached
    if (inst.orientOptions && inst.orientOptions.length) {
      for (const opt of inst.orientOptions) {
        for (const fp of footprintsFor(opt.geometry, opt.size, allowRotate)) {
          candidates.push(fp);
        }
      }
    }

    let best = null;

    for (const cand of candidates) {
      for (let i = 0; i < freeRects.length; i++) {
        const r = freeRects[i];
        if (cand.width + gap <= r.w + 0.01 && cand.depth + gap <= r.d + 0.01) {
          // Prefer bottom-left, then minimize leftover strip waste
          const waste = (r.w * r.d) - (cand.width * cand.depth);
          const score = r.z * 5000 + r.x * 10 + waste * 0.01;
          if (!best || score < best.score) {
            best = {
              x: r.x, z: r.z,
              w: cand.width, d: cand.depth,
              score, rectIdx: i,
              geometry: cand.geometry,
              rotY: cand.rotY || 0,
              height: cand.height
            };
          }
        }
      }
    }

    if (!best) {
      const overflowIndex = placed.filter(p => p.overflow).length;
      placed.push({
        ...inst,
        x: 0,
        z: 0,
        width: inst.width,
        depth: inst.depth,
        rotated: false,
        rotY: 0,
        overflow: true,
        meshOffsetY: overflowIndex * (inst.height + 2)
      });
      continue;
    }

    placed.push({
      ...inst,
      geometry: best.geometry,
      x: best.x + best.w / 2,
      z: best.z + best.d / 2,
      width: best.w,
      depth: best.d,
      height: best.height,
      rotated: Math.abs(best.rotY) > 0.1,
      rotY: best.rotY,
      overflow: false
    });

    // Split free rect (guillotine)
    const r = freeRects[best.rectIdx];
    freeRects.splice(best.rectIdx, 1);
    const usedW = best.w + gap;
    const usedD = best.d + gap;

    // Two split heuristics - keep both leftover rects when large enough
    if (r.w - usedW > 1.5) {
      freeRects.push({ x: r.x + usedW, z: r.z, w: r.w - usedW, d: r.d });
    }
    if (r.d - usedD > 1.5) {
      freeRects.push({ x: r.x, z: r.z + usedD, w: Math.min(usedW, r.w), d: r.d - usedD });
    }

    freeRects.sort((a, b) => a.z - b.z || a.x - b.x);
  }

  return placed;
}

// Color mesh faces by overhang: green = OK, red = needs support
function applyOverhangColors(geometry) {
  const geo = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  geo.computeVertexNormals();
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const vA = new THREE.Vector3(), vB = new THREE.Vector3(), vC = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const threshold = Math.cos((45 * Math.PI) / 180); // 45 deg overhang

  for (let i = 0; i < pos.count; i += 3) {
    vA.fromBufferAttribute(pos, i);
    vB.fromBufferAttribute(pos, i + 1);
    vC.fromBufferAttribute(pos, i + 2);
    normal.crossVectors(vB.clone().sub(vA), vC.clone().sub(vA)).normalize();
    // Faces pointing down/sideways past threshold need support
    const dot = normal.dot(up);
    const needsSupport = dot < threshold && dot > -0.95; // skip near-downward bed faces slightly
    // Stronger: any face more than 45 deg from up
    const bad = normal.dot(up) < threshold;
    const r = bad ? 0.95 : 0.25;
    const g = bad ? 0.25 : 0.85;
    const b = bad ? 0.2 : 0.45;
    for (let k = 0; k < 3; k++) {
      colors[(i + k) * 3] = r;
      colors[(i + k) * 3 + 1] = g;
      colors[(i + k) * 3 + 2] = b;
    }
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geo;
}

// ===================== Optimize =====================
function runOptimize() {
  const btn = document.getElementById('btn-optimize');
  /* The plate lock holds the ARRANGEMENT, and a repack is the one operation
     that rebuilds the arrangement wholesale - so it is the one non-move
     operation the plate lock refuses. A per-piece lock does not refuse it;
     it pins that piece and the rest packs around it (below). */
  if (typeof nsoPlateLocked === 'function' && nsoPlateLocked()) {
    setStatus('Plate locked - Optimize refused; the arrangement is held. Press Unlock plate to repack', true);
    return;
  }
  /* The nester (nso_nest.js + app-nest.js): real footprints at any heading, and Fill. The
     box packer below stays as the fallback for a page that does not load it. */
  /* The button runs it a start at a time (the page stays live, a second press stops it); a
     call from code - no click event - gets the plate back done. */
  if (typeof nsoNestOptimize === 'function') {
    const ev = arguments[0];
    return nsoNestOptimize({ sync: !(ev && ev.type === 'click') });
  }
  btn.disabled = true;
  setStatus('Optimizing...');
  closeCutter(true);

  try {
    /* These four controls are optional: the Pack card ships only the button,
       so every read has to stand on its own. Defaults are the conservative
       ones - keep the uploaded orientation, do not yaw pieces the user
       placed, 2 mm between neighbours. */
    const optFlag = (id, dflt) => {
      const el = document.getElementById(id);
      return el ? !!el.checked : dflt;
    };
    const autoOrientFace = optFlag('opt-auto-orient', false);
    const preferSupports = optFlag('opt-orient', false);
    const allowRotate = optFlag('opt-rotate', false);
    const gapEl = document.getElementById('gap');
    const gap = Number(gapEl && gapEl.value) || 2;
    const plate = getCurrentPlate();

    /* Locked pieces are not repacked. They keep the pose AND the mesh they
       already have - the ground they stand on is taken out of the packer's
       free space, and only the pieces that are not locked are laid out again
       around them. `nsoPosLockedPlaced` is the same accessor the move gate
       reads; nothing here re-derives a lock. */
    const isHeld = p => typeof nsoPosLockedPlaced === 'function' && nsoPosLockedPlaced(p);
    const held = (state.placed || []).filter(p => p && p.mesh && isHeld(p));
    const heldPerModel = new Map();
    held.forEach(p => heldPerModel.set(p.sourceId, (heldPerModel.get(p.sourceId) || 0) + 1));
    const blockers = held.map(p => placedFootprint(p));
    /* the printer's no-print corner (PLATES exclude): kept clear like a locked piece */
    const exZ = plate.exclude;
    if (exZ && exZ[2] > exZ[0] && exZ[3] > exZ[1]) {
      blockers.push({ minx: exZ[0] - plate.w / 2, maxx: exZ[2] - plate.w / 2, minz: plate.d / 2 - exZ[3], maxz: plate.d / 2 - exZ[1] });
    }

    // Top N orientations so packer can pick per-instance
    function topOrients(geometry, mode, n = 4) {
      const rotations = [
        [0, 0, 0], [Math.PI / 2, 0, 0], [-Math.PI / 2, 0, 0],
        [0, 0, Math.PI / 2], [0, 0, -Math.PI / 2], [Math.PI, 0, 0],
        [Math.PI / 2, 0, Math.PI / 2], [-Math.PI / 2, 0, Math.PI / 2]
      ];
      const scored = [];
      rotations.forEach(([rx, ry, rz]) => {
        const geo = geometry.clone();
        geo.rotateX(rx); geo.rotateY(ry); geo.rotateZ(rz);
        geo.computeBoundingBox(); geo.center();
        const result = scoreOrientation(geo, mode || 'density');
        scored.push({ geometry: geo, size: result.size, score: result.score, isThinEdge: result.isThinEdge });
      });
      scored.sort((a, b) => a.score - b.score);
      // Prefer printable poses only; fall back to all if none pass
      const printable = scored.filter(s => !s.isThinEdge && s.score < 1e8);
      const pool = printable.length ? printable : scored;
      return pool.slice(0, n);
    }

    function buildInstances(mode) {
      const instances = [];
      // Only what is on the plate: a piece that was cleared off it is in
      // Import > Recent, not in this pack.
      for (const model of modelsOnPlate()) {
        // Each locked copy of this model is already on the plate and stays
        // there, so the packer is asked for that many fewer.
        const want = Math.max(0, model.quantity - (heldPerModel.get(model.id) || 0));
        if (!want) continue;
        const orients = mode ? topOrients(model.geometry, mode, 5) : [{
          geometry: (() => { const g = model.geometry.clone(); g.center(); return g; })(),
          size: model.size,
          score: 0
        }];
        const primary = orients[0];
        const orientOptions = orients.slice(1).map(o => ({
          geometry: o.geometry,
          size: { x: o.size.x, y: o.size.y, z: o.size.z }
        }));
        for (let i = 0; i < want; i++) {
          instances.push({
            sourceId: model.id,
            name: model.name,
            geometry: primary.geometry,
            width: primary.size.x,
            depth: primary.size.z,
            height: primary.size.y,
            orientOptions
          });
        }
      }
      return instances;
    }

    // Default: keep upload orientation (works for any file).
    // Optional auto-orient when user enables it.
    const candidates = [];
    if (autoOrientFace) {
      candidates.push({ mode: 'density', instances: buildInstances('density') });
      candidates.push({ mode: 'supports', instances: buildInstances('supports') });
    }
    candidates.push({ mode: null, instances: buildInstances(null) }); // as uploaded

    let bestPlaced = null;
    let bestFitted = -1;
    let bestMode = 'as-uploaded';

    for (const c of candidates) {
      const placedTry = packModels(c.instances, plate, gap, allowRotate, blockers);
      const fitted = placedTry.filter(p => !p.overflow).length;
      if (fitted > bestFitted) {
        bestFitted = fitted;
        bestPlaced = placedTry;
        bestMode = c.mode || 'as-uploaded';
      }
    }

    const placed = bestPlaced;

    // Clear only what is being repacked - a held piece keeps the very mesh it
    // has, so a bake (Skin, Soften, Repair) on a locked piece survives a
    // repack of everything around it, and so does its lock outline, which is
    // a child of that mesh.
    const keepMeshes = new Set(held.map(p => p.mesh));
    if (state.modelGroup) {
      state.modelGroup.children.slice().forEach(child => {
        if (keepMeshes.has(child)) return;
        state.modelGroup.remove(child);
        if (child.material) {
          if (Array.isArray(child.material)) child.material.forEach(m => m.dispose());
          else child.material.dispose();
        }
        // Do NOT dispose geometry - it may be shared with state.models
      });
    }
    state.placed = held.concat(placed);

    const showSupports = preferSupports; // reuse checkbox: when on, tint overhangs

    placed.forEach((p) => {
      let geo = p.geometry.clone();
      if (showSupports) {
        geo = applyOverhangColors(geo);
      }
      const mat = new THREE.MeshStandardMaterial({
        color: showSupports ? 0xffffff : 0x60a5fa,
        metalness: 0.08,
        roughness: 0.55,
        vertexColors: showSupports
      });
      if (p.overflow) {
        mat.vertexColors = false;
        mat.color.setHSL(0.05, 0.75, 0.55);
      }
      const mesh = new THREE.Mesh(geo, mat);
      const yOff = p.meshOffsetY || 0;
      mesh.position.set(p.x, p.height / 2 + 0.2 + yOff, p.z);
      mesh.rotation.y = p.rotY || (p.rotated ? Math.PI / 2 : 0);
      p.mesh = mesh;
      p.rotY = p.rotY || (p.rotated ? Math.PI / 2 : 0);
      state.modelGroup.add(mesh);
    });
    // Held pieces come first in state.placed, so every index moved; the
    // pick path reads mesh.userData.placedIndex, so restamp them all.
    reindexPlacedMeshes();

    state.selectedIndex = -1;
    renderModelList();
    updateAdjustUI();

    // Keep plate visible - do not reframe camera after packing
    if (!state.plateMesh || !state.plateGrid) buildPlateMesh();

    // The held pieces are on the plate and count towards the plate, so every
    // readout below is over state.placed, not over the pieces just packed.
    const totalRequested = modelsOnPlate().reduce((s, m) => s + m.quantity, 0);
    const onPlate = state.placed.filter(p => !p.overflow);
    const fitted = onPlate.length;
    const totalArea = plate.w * plate.d;
    const usedArea = onPlate.reduce((sum, p) => sum + (p.width || 0) * (p.depth || 0), 0);
    const fill = totalArea > 0 ? ((usedArea / totalArea) * 100).toFixed(1) : 0;

    /* The stats panel and the results table are optional, the same way the
       four Pack controls above are: the shipped Pack card is the button
       alone. Write to whichever of them is on the page and let the rest be -
       the status line below carries the same numbers either way. */
    const statsEl = document.getElementById('stats');
    if (statsEl) statsEl.classList.remove('hidden');
    const setText = (id, text) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };
    setText('stat-count', `${fitted} models`);
    setText('stat-fill', `${fill}% fill`);
    setText('stat-time', `${totalRequested - fitted} left`);

    const resultsEl = document.getElementById('results');
    if (resultsEl) {
      resultsEl.innerHTML = `
      <div class="result-row"><span>Placed</span><strong>${fitted} / ${totalRequested}</strong></div>
      <div class="result-row"><span>Plate fill</span><strong>${fill}%</strong></div>
      <div class="result-row"><span>Mode</span><strong>${bestMode}${showSupports ? ' + support tint' : ''}</strong></div>
      <div class="result-row"><span>Gap</span><strong>${gap} mm</strong></div>
      <div class="result-row"><span>Locked, kept</span><strong>${held.length}</strong></div>
    `;
    }

    updateExportButton();

    const overflowCount = state.placed.filter(p => p.overflow).length;
    const around = held.length
      ? ` around ${held.length} locked piece${held.length === 1 ? '' : 's'}, which did not move`
      : '';
    if (overflowCount > 0) {
      setStatus(`${fitted} fitted${around}, ${overflowCount} need manual place - click orange model(s) to rotate/nudge`, true);
    } else {
      setStatus(`Packed ${placed.length} model${placed.length === 1 ? '' : 's'}${around} - ready to export`, false);
    }
  } catch (err) {
    console.error(err);
    setStatus('Optimize failed. Check console.', true);
  }

  btn.disabled = false;
}

function clearPlaced() {
  if (state.placed && state.placed.length) {
    state.placed.forEach(p => {
      if (p && p.mesh) {
        if (p.mesh.parent) p.mesh.parent.remove(p.mesh);
        if (p.mesh.material) {
          if (Array.isArray(p.mesh.material)) p.mesh.material.forEach(m => m.dispose());
          else p.mesh.material.dispose();
        }
      }
      if (p && p.outline && p.outline.parent) p.outline.parent.remove(p.outline);
    });
  }
  state.placed = [];
  clearDisplayMeshes();
  const stats = document.getElementById('stats');
  if (stats) stats.classList.add('hidden');
  const exportBtn = document.getElementById('btn-export-stl');
  if (exportBtn) exportBtn.disabled = true;
  state.selectedIndex = -1;
}

// ===================== Manual Adjust =====================
function setPointerFromEvent(event) {
  const rect = state.renderer.domElement.getBoundingClientRect();
  state.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  state.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
}

/* The pointer on the horizontal plane at height `y` (the bed, y = 0, when
   left out). */
function hitPlateXZ(y) {
  if (!state.raycaster || !state.camera) return null;
  state.raycaster.setFromCamera(state.pointer, state.camera);
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(y || 0));
  const hit = new THREE.Vector3();
  if (!state.raycaster.ray.intersectPlane(plane, hit)) return null;
  return hit;
}

function settlePlacedOnBed(p) {
  if (!p || !p.mesh) return;
  if (p.overflow || p.meshOffsetY) {
    p.overflow = false;
    p.meshOffsetY = 0;
    if (p.mesh.material && !p.mesh.material.vertexColors) {
      const hue = 0.55 + ((state.selectedIndex >= 0 ? state.selectedIndex : 0) % 8) * 0.03;
      p.mesh.material.color.setHSL(hue, 0.65, 0.55);
    }
  }
  const yKeep = p.mesh.position.y;
  p.mesh.position.y = 0;
  p.mesh.updateMatrixWorld(true);
  const bb = meshLocalBox3(p.mesh);
  p.mesh.position.y = 0.2 - bb.min.y + (p.liftY || 0);
}

function clearFenceLines() {
  if (!state.fenceGroup || !state.modelGroup) return;
  state.modelGroup.remove(state.fenceGroup);
  state.fenceGroup.traverse(function (c) {
    if (c.geometry) c.geometry.dispose();
    if (c.material) c.material.dispose();
  });
  state.fenceGroup = null;
}

if (typeof nsoHelpers !== 'undefined') nsoHelpers.owner('fence', { clear: clearFenceLines });

function showFenceLines(skipIdx) {
  clearFenceLines();
  if (!state.modelGroup || !state.placed) return;
  const g = new THREE.Group();
  const mat = new THREE.LineBasicMaterial({ color: 0xff2a2a, depthTest: false });
  const y = 0.35;
  for (let i = 0; i < state.placed.length; i++) {
    if (i === skipIdx) continue;
    const q = state.placed[i];
    if (!q) continue;
    const fp = placedFootprint(q);
    const pts = [
      [fp.minx, fp.minz, fp.maxx, fp.minz],
      [fp.maxx, fp.minz, fp.maxx, fp.maxz],
      [fp.maxx, fp.maxz, fp.minx, fp.maxz],
      [fp.minx, fp.maxz, fp.minx, fp.minz]
    ];
    for (let e = 0; e < 4; e++) {
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(pts[e][0], y, pts[e][1]),
        new THREE.Vector3(pts[e][2], y, pts[e][3])
      ]);
      g.add(new THREE.Line(geo, mat));
    }
  }
  state.fenceGroup = g;
  nsoHelpers.attach(state.modelGroup, g, 'fence');
}

/* Square both pieces onto the bed baseline (world box bottom on 0.2) - the
   Join-side step Align edges and the plate weld share. Each piece keeps its
   own liftY: a piece Seat (support) has stacked 0.18 mm above the other, or
   one the user Raised, stays exactly where settlePlacedOnBed put it. The
   step used to force both bottoms onto 0.2 outright, which dropped a seated
   bit through the hull to the plate while the record still said liftY 20.18
   (scene and export disagreed). An unlifted piece squares as before, bit for
   bit: 0.2 + 0 is 0.2. */
function matchPlacedBottoms(a, b) {
  if (!a || !b || !a.mesh || !b.mesh) return;
  settlePlacedOnBed(a);
  settlePlacedOnBed(b);
  a.mesh.updateMatrixWorld(true);
  b.mesh.updateMatrixWorld(true);
  const ba = meshLocalBox3(a.mesh);
  const bb = meshLocalBox3(b.mesh);
  a.mesh.position.y += 0.2 + (a.liftY || 0) - ba.min.y;
  b.mesh.position.y += 0.2 + (b.liftY || 0) - bb.min.y;
}

/* Undo of a pose or a move: put the mesh back at the height it had, exactly
   (see snapshotPlacedPose's meshY). Entries recorded without it keep the
   re-derived height. */
function restoreMeshY(p, y) {
  if (!p || !p.mesh || typeof y !== 'number' || !isFinite(y)) return;
  p.mesh.position.y = y;
  p.mesh.updateMatrixWorld(true);
  if (typeof refreshOutline === 'function') refreshOutline(p);
}

function applyPlacedXZ(p, x, z) {
  if (!p) return;
  p.x = x;
  p.z = z;
  if (p.mesh) {
    p.mesh.position.x = p.x;
    p.mesh.position.z = p.z;
    settlePlacedOnBed(p);
  }
}

function placedFootprint(p, x, z) {
  const px = (x == null) ? p.x : x;
  const pz = (z == null) ? p.z : z;
  if (p.mesh) {
    const savedX = p.mesh.position.x;
    const savedZ = p.mesh.position.z;
    p.mesh.position.x = px;
    p.mesh.position.z = pz;
    p.mesh.updateMatrixWorld(true);
    const bb = meshLocalBox3(p.mesh);
    p.mesh.position.x = savedX;
    p.mesh.position.z = savedZ;
    p.mesh.updateMatrixWorld(true);
    return { minx: bb.min.x, maxx: bb.max.x, minz: bb.min.z, maxz: bb.max.z };
  }
  const hx = Math.max(1, p.width || 10) / 2;
  const hz = Math.max(1, p.depth || 10) / 2;
  return { minx: px - hx, maxx: px + hx, minz: pz - hz, maxz: pz + hz };
}

/* Free plate: the spot nearest `near` ({ x, z }, the bed's middle when left
   out) where `entry`'s footprint sits wholly on the bed and at least
   NSO_FREE_GAP from every other placed piece's. Footprints are each piece's
   real box as posed (placedFootprint, the one drag uses), so a turned piece
   is judged by the room it takes. Returns { x, z, onBed } - onBed false when
   the bed has no such spot, and then a spot just past everything, still
   clear of every piece.
   Written for Picture (app-relief.js, which seats a slab nearest the middle).
   Lift used it too until its lifted pieces began landing where they stood
   (app-lift-plate.js). Search on a NSO_FREE_STEP grid. */
const NSO_FREE_GAP = 4;          /* mm between pieces - what addModel leaves */
const NSO_FREE_STEP = 2;         /* mm, the search grid */
function nsoFreeSpot(entry, near) {
  const GAP = NSO_FREE_GAP, STEP = NSO_FREE_STEP;
  const plate = (typeof getCurrentPlate === 'function' && getCurrentPlate()) || { w: 180, d: 180 };
  const self = placedFootprint(entry, 0, 0);
  const others = state.placed.filter(p => p && p !== entry).map(p => placedFootprint(p));
  const cx = near && isFinite(near.x) ? near.x : 0, cz = near && isFinite(near.z) ? near.z : 0;
  function clear(x, z) {
    for (let i = 0; i < others.length; i++) {
      const o = others[i];
      if (x + self.maxx > o.minx - GAP && x + self.minx < o.maxx + GAP &&
          z + self.maxz > o.minz - GAP && z + self.minz < o.maxz + GAP) return false;
    }
    return true;
  }
  const x0 = -plate.w / 2 - self.minx, x1 = plate.w / 2 - self.maxx;
  const z0 = -plate.d / 2 - self.minz, z1 = plate.d / 2 - self.maxz;
  if (x0 <= x1 && z0 <= z1) {
    if (clear(cx, cz) && x0 <= cx && cx <= x1 && z0 <= cz && cz <= z1) return { x: cx, z: cz, onBed: true };
    let best = null, bd = Infinity;
    const xs = [], zs = [];
    let v;
    for (v = x0; v <= x1 + 1e-9; v += STEP) xs.push(v);
    if (xs[xs.length - 1] < x1 - 1e-9) xs.push(x1);
    for (v = z0; v <= z1 + 1e-9; v += STEP) zs.push(v);
    if (zs[zs.length - 1] < z1 - 1e-9) zs.push(z1);
    for (let j = 0; j < zs.length; j++) {
      for (let i = 0; i < xs.length; i++) {
        const d = (xs[i] - cx) * (xs[i] - cx) + (zs[j] - cz) * (zs[j] - cz);
        if (d < bd && clear(xs[i], zs[j])) { bd = d; best = { x: xs[i], z: zs[j], onBed: true }; }
      }
    }
    if (best) return best;
  }
  let maxx = -plate.w / 2;
  others.forEach(o => { if (o.maxx > maxx) maxx = o.maxx; });
  return { x: Math.max(maxx, plate.w / 2) + GAP - self.minx, z: 0, onBed: false };
}

/* GENERATED PIECES ONTO MORE PLATES (2026-12-16). A generator calls this once its
   new pieces are placed (nsoFreeSpot) and its addModels Undo entry pushed: every one
   of them that sits past the plate's edge goes onto the next plate with room, a
   plate added when needed (app-beds.js spill). Then the first of them on the plate
   left active is selected. Returns { moved, stuck, plates, note }: note is the words
   for the status line ('' when nothing moved), and stuck counts the pieces still past
   the edge (bigger than the plate, or six plates full). */
/* The models on every plate, not only the active one's: a generator or Clone numbers its new piece over these, so a
   piece made on Plate 2 does not take a name a piece on Plate 1 already has. */
function nsoAllModels() {
  return (typeof NSO_BEDS !== 'undefined' && NSO_BEDS.allModels) ? NSO_BEDS.allModels() : (state.models || []);
}

function nsoSpillToPlates(ids) {
  const B = typeof NSO_BEDS !== 'undefined' ? NSO_BEDS : null;
  const want = new Set(ids || []);
  const res = (B && B.spill) ? B.spill(ids) : { moved: 0, stuck: 0, plates: [] };
  if (!res.moved && B && B.spill) {
    /* nothing moved: count what is past the edge, for the generator's own warning */
    const pl = (typeof getCurrentPlate === 'function' && getCurrentPlate()) || { w: 180, d: 180 };
    res.stuck = state.placed.filter(p => {
      if (!p || !want.has(p.sourceId)) return false;
      const f = placedFootprint(p);
      return f.minx < -pl.w / 2 - 0.01 || f.maxx > pl.w / 2 + 0.01 || f.minz < -pl.d / 2 - 0.01 || f.maxz > pl.d / 2 + 0.01;
    }).length;
  }
  if (res.moved) {
    const i = state.placed.findIndex(p => p && want.has(p.sourceId));
    if (i >= 0 && typeof selectPlaced === 'function') selectPlaced(i);
    renderModelList(); updateOptimizeButton(); updateEditSize();
    if (typeof updateAdjustUI === 'function') updateAdjustUI();
    updateUndoBtn();
  }
  res.note = res.moved
    ? ' ' + res.moved + ' did not fit this plate - on Plate' + (res.plates.length > 1 ? 's ' + res.plates.join(', ') : ' ' + res.plates[0])
      + ' (Plate ' + NSO_BEDS.activeNumber() + ' is active; Undo on each plate takes back its own).'
    : '';
  if (res.stuck) res.note += ' ' + res.stuck + ' still sit' + (res.stuck > 1 ? '' : 's') + ' past the plate edge (bigger than the plate, or six plates full).';
  return res;
}

function footprintsOverlap(a, b, pad) {
  const g = pad == null ? 0.02 : pad;
  const ox = Math.min(a.maxx, b.maxx) - Math.max(a.minx, b.minx);
  const oz = Math.min(a.maxz, b.maxz) - Math.max(a.minz, b.minz);
  return ox > g && oz > g;
}

function jigBoxesFor(q) {
  return [];
}

function poseOverlapsOthers(p, selfIdx, x, z) {
  const fp = placedFootprint(p, x, z);
  for (let i = 0; i < state.placed.length; i++) {
    if (i === selfIdx) continue;
    const q = state.placed[i];
    if (!q) continue;
    if (footprintsOverlap(fp, placedFootprint(q))) return true;
    const jigs = jigBoxesFor(q);
    for (let j = 0; j < jigs.length; j++) {
      if (footprintsOverlap(fp, jigs[j], 0.02)) return true;
    }
  }
  return false;
}

function resolveDragPose(p, selfIdx, fromX, fromZ, toX, toZ) {
  /* Free movement: the piece goes where the pointer puts it, with only the
     bed grid's pull when Snap to grid is on. Neighbours do not pull it into
     contact or wall it off - it may pass over and through another piece,
     and an overlap at release stays (the fit / overlap paint shows it).
     Butting two pieces together exactly is ALIGN's and Join's job. */
  const g = plateGridSnapXZ(toX, toZ);
  applyPlacedXZ(p, g.x, g.z);
}

function startMoveDrag(idx, event, group) {
  /* ...except a piece Lift left in the air, in the Crop card Lift is a button of: grabbing it to drop it elsewhere is Lift's own. */
  const liftedOne = state.cutTool === 'crop' && typeof NSO_LIFT_PLATE !== 'undefined' && NSO_LIFT_PLATE.ownsDrop && NSO_LIFT_PLATE.ownsDrop(state.placed[idx]);
  if (state.cutterOpen && !liftedOne && !cropCardIdle()) {
    setStatus('Cutter open - close cutter to move pieces');
    return false;
  }
  /* Vertical placement owns the piece while it is on. A drag on an eye-level
     view moves it in a plane you cannot judge from there, which is the
     opposite of what the mode is for - the arrows and the slider are the
     whole input. Refused here, beside every other reason a drag does not
     start, rather than by unbinding anything. */
  if (state.moveVertical) {
    setStatus('Vertical placement is on - use the arrows or the slider, or clear the box');
    return false;
  }
  const p = state.placed[idx];
  if (!p || !p.mesh) return false;
  // Position lock (app-poslock.js): a locked piece is still selectable, but
  // the drag never starts and nothing is pushed to undo.
  if (typeof nsoPosLockBlocks === 'function' && nsoPosLockBlocks(p, 'drag')) return false;
  /* A Select all group moves as one: every piece by the same step, so none of it may be held. */
  if (group && typeof nsoPosLockBlocks === 'function' && group.some(q => q !== p && nsoPosLockBlocks(q, 'drag'))) return false;
  setPointerFromEvent(event);
  /* The grab offset is read on the plane of the piece's own bottom - the
     bed for a piece on it, as it always was; a piece in the air is held
     by the point under it, not by where the ray meets the bed far below. */
  const hit = hitPlateXZ(p.liftY || 0);
  if (!hit) return false;
  state.moveDragging = true;
  state.moveIndex = idx;
  applyPlateGridVisibility();
  state.moveUndoFrom = { index: idx, x: p.x, z: p.z, meshY: p.mesh ? p.mesh.position.y : null };
  /* the group's other pieces, each where it was picked up: the drag carries them by the held piece's step */
  state.moveGroup = (group && group.length > 1) ? group.filter(q => q && q.mesh).map(q => ({
    p: q, index: state.placed.indexOf(q), x: q.x, z: q.z, meshY: q.mesh.position.y
  })) : null;
  /* A plate drag is flat: XY only, nothing under the pointer is read. The one
     exception is Lift's own drop (app-lift-plate.js): a piece Lift left in
     the air, grabbed and carried, rests on what it is let go over
     (app-grab-drop.js). Nothing else calls the grab. */
  state.moveGrabbing = !state.moveGroup && !!(typeof NSO_LIFT_PLATE !== 'undefined' && NSO_LIFT_PLATE.ownsDrop && NSO_LIFT_PLATE.ownsDrop(p) &&
    typeof nsoGrab !== 'undefined' && nsoGrab.begin(p, idx, event));
  state.moveMoved = false;
  state.moveGrab.x = p.x - hit.x;
  state.moveGrab.z = p.z - hit.z;
  state.moveGrab.y = p.liftY || 0;      // the plane the grab was read on: the drag reads the pointer on the same one
  if (state.controls) state.controls.enabled = false;
  if (state.renderer && state.renderer.domElement) {
    state.renderer.domElement.style.cursor = 'grabbing';
  }
  try { event.target.setPointerCapture(event.pointerId); } catch (e) {}
  showFenceLines(idx);
  return true;
}

function dragMovePlaced(event) {
  if (!state.moveDragging) return;
  const p = state.placed[state.moveIndex];
  if (!p) return;
  /* Lift's drop: over another piece or over nothing the grab places it; over
     the plate it hands the pointer back, and the piece is set down there. */
  if (state.moveGrabbing && nsoGrab.move(event)) return;
  setPointerFromEvent(event);
  // a piece Lift's drop sets down is read on the bed; a flat drag on the plane it was grabbed on
  const hit = hitPlateXZ(state.moveGrabbing ? 0 : state.moveGrab.y);
  if (!hit) return;
  const nx = hit.x + state.moveGrab.x;
  const nz = hit.z + state.moveGrab.z;
  if (state.moveGrabbing) { resolveDragPose(p, state.moveIndex, p.x, p.z, nx, nz); return; }
  /* Flat: x and z, and nothing else. Height is not touched until the release,
     and no geometry is read here - not a ray, not a box, not a vertex. */
  const g = plateGridSnapXZ(nx, nz);
  p.x = g.x;
  p.z = g.z;
  if (p.mesh) { p.mesh.position.x = g.x; p.mesh.position.z = g.z; }
  if (state.moveGroup) nsoMoveGroupBy(g.x - state.moveUndoFrom.x, g.z - state.moveUndoFrom.z);
  state.moveMoved = true;
}

/* The Select all group follows the held piece: every other piece where it was picked up, plus the same step. */
function nsoMoveGroupBy(dx, dz) {
  const G = state.moveGroup;
  if (!G) return;
  const held = state.placed[state.moveIndex];
  G.forEach(e => {
    if (e.p === held) return;
    e.p.x = e.x + dx; e.p.z = e.z + dz;
    if (e.p.mesh) { e.p.mesh.position.x = e.p.x; e.p.mesh.position.z = e.p.z; }
  });
}

/* Escape mid-drag puts a flat drag back where it was picked up (Lift's drop
   has its own, app-grab-drop.js): no Undo, nothing moved. */
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !state.moveDragging || state.moveGrabbing) return;
  e.preventDefault();
  e.stopPropagation();
  const p = state.placed[state.moveIndex], f = state.moveUndoFrom;
  if (p && f) {
    p.x = f.x;
    p.z = f.z;
    if (p.mesh) { p.mesh.position.x = f.x; p.mesh.position.z = f.z; }
    if (state.moveGroup) nsoMoveGroupBy(0, 0);
  }
  const many = !!state.moveGroup;
  state.moveMoved = false;
  state.moveEscaped = true;         // not a click: a group put back stays the selection (nsoEndGroupDrag)
  try { endMoveDrag(); } finally { state.moveEscaped = false; }
  setStatus(many ? 'Put back - the pieces are where they were picked up. Nothing changed.'
                 : 'Put back - the piece is where it was picked up. Nothing changed.');
}, true);

function endMoveDrag() {
  if (!state.moveDragging) return;
  clearFenceLines();
  const idx = state.moveIndex;
  const from = state.moveUndoFrom;
  const grabbing = state.moveGrabbing, flat = state.moveMoved, group = state.moveGroup;
  state.moveGroup = null;
  state.moveDragging = false;
  state.moveGrabbing = false;
  state.moveMoved = false;
  state.moveIndex = -1;
  state.moveUndoFrom = null;
  if (state.controls) {
    state.controls.enabled = true;
    state.controls.enableRotate = false;
  }
  if (state.renderer && state.renderer.domElement) {
    state.renderer.domElement.style.cursor = '';
  }
  /* Lift's drop onto a piece, into the air, or an Escape: the grab finished
     it, its one Undo and its words included. */
  const grab = grabbing ? nsoGrab.end() : null;
  updateExportButton();
  if (grab && grab.handled) return;
  if (idx >= 0 && state.placed[idx] && from) {
    const p = state.placed[idx];
    /* The one place height is settled after a flat drag: the piece's lowest
       point on the plate (settlePlacedOnBed, nso-bounds.js), read once from
       the pose bounds the piece already has - a translation never
       invalidates them, so a piece that has not turned is not re-scanned. */
    if (flat) settlePlacedOnBed(p);
    if (group) return nsoEndGroupDrag(idx, from, group, flat);
    /* A press on a piece always starts a drag, so a plain click (or an
       Alt-click, which also re-aims the view) ends here too. Only a drag
       that really moved the piece - the same test that decides the undo
       entry - says so; otherwise the status is left as the click left it.
       A piece carried down out of the air came down as well as across, so
       its Undo is the whole pose it was picked up in. */
    const pose = grab && grab.from;
    const wasUp = !!(pose && pose.liftY > 0);
    let refusedMove = false;
    const moved = Math.abs(p.x - from.x) > 0.01 || Math.abs(p.z - from.z) > 0.01 ||
      (wasUp && Math.abs((p.liftY || 0) - pose.liftY) > 1e-6);
    /* Let go over another bed (app-beds.js): the piece moves to it, keeping its pose, as one Undo step
       on each bed's line. Over its own bed, or over no bed, it is the move it always was. */
    if (moved && !wasUp && !grabbing && typeof NSO_BEDS !== 'undefined') {
      const to = NSO_BEDS.dropTarget(p, from);
      if (to >= 0 && NSO_BEDS.movePiece(idx, to, from)) return;
      refusedMove = to >= 0 && NSO_BEDS.refused();     // it said why it would not: the line below must not talk over it
    }
    if (moved) {
      if (wasUp) pushUndo(pose);
      else pushUndo({ type: 'movePlaced', index: from.index, x: from.x, z: from.z, meshY: from.meshY });
    }
    if (moved && wasUp) setStatus('Set down on the plate, from ' + pose.liftY.toFixed(2) + ' mm up. One Undo (Ctrl+Z) puts it back.');
    else if (!refusedMove && !reportJoinFlushGap() && moved) setStatus('Moved model #' + (idx + 1));
  }
}

/* The release of a drag on a Select all group. Not moved: it was a click, and a click on one piece of the group
   selects that piece alone (Escape puts the group back first and never gets here as a click). Let go over another
   plate: the whole group goes there (app-beds.js, moveGroup), one Undo. Otherwise every piece moved by the same step:
   one Undo (groupMovePlaced) puts them all back, and the group stays selected. */
function nsoEndGroupDrag(idx, from, group, flat) {
  const p = state.placed[idx];
  const moved = Math.abs(p.x - from.x) > 0.01 || Math.abs(p.z - from.z) > 0.01;
  if (!moved) {
    if (!state.moveEscaped) selectPlaced(idx);
    return;
  }
  if (flat) group.forEach(e => { if (e.p !== p && state.placed.indexOf(e.p) >= 0) settlePlacedOnBed(e.p); });
  if (typeof NSO_BEDS !== 'undefined' && NSO_BEDS.moveGroup) {
    const to = NSO_BEDS.dropTarget(p, from);
    if (to >= 0) {
      if (NSO_BEDS.moveGroup(group, to)) return;
      /* refused (it said why): every piece back where it was picked up */
      group.forEach(e => { if (state.placed.indexOf(e.p) >= 0) { applyPlacedXZ(e.p, e.x, e.z); restoreMeshY(e.p, e.meshY); } });
      return;
    }
  }
  pushUndo({ type: 'groupMovePlaced', items: group.map(e => ({ index: state.placed.indexOf(e.p), x: e.x, z: e.z, meshY: e.meshY })) });
  if (!reportJoinFlushGap()) setStatus('Moved ' + group.length + ' pieces - one Undo (Ctrl+Z) puts them all back');
}

/* Where the pointer puts the blade, along the blade's own travel axis.

   The travel axis is the plane's normal (cutFrame's `normal`): the piece's
   long axis when square, turned by the mitre otherwise. The blade's place is
   its offset along that axis, so the pointer's place along it IS the blade's
   place, at every mitre, with nothing to divide by.

   `hitWorld` is the point a click landed on the piece: the blade goes
   through it. A drag (no point) reads the pointer on a plane that holds the
   travel axis and faces the camera as squarely as it can, through a point
   on the blade (where the drag began on the piece, or the blade's own
   centre) - so the blade follows the pointer along its axis whether it lies
   flat or stands on end (a horizontal plane at the piece's centre, the old
   drag plane, holds a standing piece's axis only edge-on). */
function cutTFromPointer(hitWorld, hit) {
  // Follow strand: a drag reads the pointer against the cord's centre line, not against the blade's straight travel.
  if (!hitWorld && state.cutFollowDragging && typeof cutFollowDragTo === 'function') { cutFollowDragTo(); return; }
  const m = getActiveModel();
  const f = m ? cutFrame(m) : null;
  if (!f || !f.mesh) return;
  f.mesh.updateMatrixWorld(true);
  const toLocal = new THREE.Matrix4().copy(f.mesh.matrixWorld).invert();
  let n = f.normal;
  let local = null;
  if (hitWorld) {
    local = hitWorld.clone().applyMatrix4(toLocal);
    // A drag that follows reads the pointer at the depth the click landed.
    state.cutDragFrom = local.clone();
    // Where the click landed and which way that face looks, in the piece's
    // frame: a SIZED blade anchors here and goes in against that face
    // (app-cut.js, cutBladeSpec). The full blade ignores it.
    state.cutBladeAt = { modelId: m.id, local: local.clone(),
      normal: hit && hit.face && hit.face.normal ? hit.face.normal.clone() : null };
    /* A SIZED or NOTCH blade clicked on a face that lies in its own plane - the top of a wall under a flat
       blade - stays at the height it was set to: the click says WHERE across the piece (cutBladeSpec goes in
       through the edge nearest it), not how high. Moved to the click, the blade sat on the top face, half of
       it in the air over the piece, and missed. */
    const bl = state.cutBlade, fn = state.cutBladeAt.normal;
    /* A NOTCH clicked on a face that stands parallel to an UPRIGHT blade cannot go into it from there (it landed
       on top instead): the mitre turns a quarter and the blade stands across the face that was clicked. */
    if (bl && bl.mode === 'notch' && fn && Math.abs(fn.clone().normalize().dot(n)) > 0.9 &&
        Math.abs(n.clone().transformDirection(f.mesh.matrixWorld).y) < 0.5) {
      setCutMiter((cutMiterDeg() + 90) % 180);
      const turnedTo = cutFrame(m);
      if (turnedTo) { Object.assign(f, turnedTo); n = f.normal; }
    }
    if (bl && bl.sized && fn && Math.abs(fn.clone().normalize().dot(n)) > 0.9) {
      // this press drags nothing: the view's own controls, stopped for a drag, come back now
      if (state.controls) state.controls.enabled = true;
      state.cutDragging = false;            // nor does the press drag it there: the slider and the arrows set the height
      state.cutDragFrom = null;
      syncCutUI();
      updateCutHelper();
      return;
    }
  } else {
    // Notch turned 90, or shortened: the drag moves it about on the face (app-cut-notch-span.js).
    if (typeof cutNotchFaceDrag === 'function' && cutNotchFaceDrag()) return;
    if (state.raycaster && state.camera) state.raycaster.setFromCamera(state.pointer, state.camera);
    const ray = state.raycaster.ray;
    let at = state.cutDragFrom && state.cutDragging ? state.cutDragFrom.clone() : null;
    if (!at) {
      // The blade's own centre: the piece's centre carried along n to the plane.
      const C = f.bbox.getCenter(new THREE.Vector3());
      at = C.addScaledVector(n, f.origin + cutMmAt(state.cutT == null ? 0.5 : state.cutT, f.span) - n.dot(C));
    }
    const P = at.applyMatrix4(f.mesh.matrixWorld);
    const d = n.clone().transformDirection(f.mesh.matrixWorld);
    const nrm = ray.direction.clone().addScaledVector(d, -ray.direction.dot(d));
    const plane = nrm.lengthSq() > 1e-6
      ? new THREE.Plane().setFromNormalAndCoplanarPoint(nrm.normalize(), P)
      : new THREE.Plane(new THREE.Vector3(0, 1, 0), -P.y);
    const hit = new THREE.Vector3();
    if (!ray.intersectPlane(plane, hit)) return;
    local = hit.applyMatrix4(toLocal);
  }
  state.cutT = snapCutT((n.dot(local) - f.origin) / f.span, f.span);
  syncCutUI();
  updateCutHelper();
}

function onCanvasPointerMove(event) {
  noteRightPressMove(event);
  if (typeof nsoRotate !== 'undefined' && nsoRotate.dragging()) {
    event.preventDefault();
    nsoRotate.moveDrag(event.clientX, event.clientY);
    return;
  }
  if (state.cutDragging) {
    event.preventDefault();
    setPointerFromEvent(event);
    cutTFromPointer();
    return;
  }
  if (state.editYawDragging) {
    event.preventDefault();
    const dx = event.clientX - state.editYawLastX;
    state.editYawLastX = event.clientX;
    // Low sensitivity: ~0.15 deg per pixel - controllable, not gyro
    if (Math.abs(dx) > 0) rotateActiveModelY(dx * 0.15);
    return;
  }
  if (state.moveDragging) {
    event.preventDefault();
    dragMovePlaced(event);
  }
}

function clearPointerState() {
  state.cutDragging = false;
  if (state.cutFollowDragging && typeof cutFollowEndDrag === 'function') cutFollowEndDrag();
  if (state.moveDragging) endMoveDrag();
  state.moveDragging = false;
  if (state.controls) {
    state.controls.enabled = true;
    state.controls.enableRotate = false;
  }
}

function onCanvasPointerUp(event) {
  if (typeof nsoRotate !== 'undefined' && nsoRotate.dragging()) nsoRotate.endDrag();
  if (state.cutDragging) {
    state.cutDragging = false;
    if (state.controls) state.controls.enabled = true;
  }
  if (state.cutFollowDragging && typeof cutFollowEndDrag === 'function') cutFollowEndDrag();   // put the blade down where it slid to
  if (state.editYawDragging) {
    state.editYawDragging = false;
    if (state.controls) state.controls.enabled = true;
  }
  if (state.moveDragging) endMoveDrag();
  endRightPress(event);
  // Orbit only while actively dragging the plate
  setOrbitFromPlate(false);
  if (typeof NSO_BEDS !== 'undefined') NSO_BEDS.releasePress(event);
}

function setOrbitFromPlate(allow) {
  if (!state.controls) return;
  state.controls.enableRotate = !!allow;
  // keep zoom; right-drag pan is never gated here
}

function isPlateObject(obj) {
  if (!obj) return false;
  if (obj === state.plateMesh || obj === state.plateGrid || obj === state.plateBorder) return true;
  if (state.plateGrid && obj.parent === state.plateGrid) return true;
  if (state.plateTicks && state.plateTicks.indexOf(obj) >= 0) return true;
  return false;
}

function hitPlateSurface(event) {
  if (!state.renderer || !state.camera) return false;
  setPointerFromEvent(event);
  state.raycaster.setFromCamera(state.pointer, state.camera);
  const targets = [];
  if (state.plateMesh) targets.push(state.plateMesh);
  // plateGrid is deliberately absent: it is purely visual and must not be
  // pickable. plateMesh covers the same footprint, so plate-drag orbit is
  // unchanged by its absence.
  if (state.plateBorder) targets.push(state.plateBorder);
  if (state.plateTicks && state.plateTicks.length) targets.push(...state.plateTicks);
  if (!targets.length) return false;
  const hits = state.raycaster.intersectObjects(targets, false);
  return hits.length > 0;
}

function hideCtxMenu() {
  const menu = document.getElementById('ctx-menu');
  if (menu) menu.classList.add('hidden');
}

function showCtxMenu(clientX, clientY) {
  const menu = document.getElementById('ctx-menu');
  if (!menu) return;
  menu.classList.remove('hidden');
  const pad = 8;
  const w = menu.offsetWidth || 140;
  const h = menu.offsetHeight || 44;
  let x = clientX;
  let y = clientY;
  if (x + w > window.innerWidth - pad) x = window.innerWidth - w - pad;
  if (y + h > window.innerHeight - pad) y = window.innerHeight - h - pad;
  if (x < pad) x = pad;
  if (y < pad) y = pad;
  menu.style.left = x + 'px';
  menu.style.top = y + 'px';
}

function pickPlacedIndexFromEvent(event) {
  if (!state.renderer || !state.camera || !state.modelGroup) return -1;
  setPointerFromEvent(event);
  state.raycaster.setFromCamera(state.pointer, state.camera);
  const hits = nsoHelpers.pieceHits(state.raycaster.intersectObjects(state.modelGroup.children, false));
  if (!hits.length) return -1;
  const idx = hits[0].object.userData.placedIndex;
  return typeof idx === 'number' ? idx : -1;
}

/* RIGHT BUTTON: PAN OR CLICK, DECIDED BY MOVEMENT. OrbitControls pans on
   every right drag (RIGHT: PAN); a right press that travels more than
   RIGHT_PAN_SLOP pixels before release is that pan and nothing else. One that
   does not is the click it always was: select the piece under the pointer and
   open the context menu. Neither can be decided at the press, and the
   browser's contextmenu event comes at the press on Linux and macOS but after
   the release on Windows - so the press is recorded here and the click is
   acted on at whichever of release and contextmenu comes second.

   A camera gesture, not a tool: it is not routed through nsoInputMode, it
   does not select, and it pushes nothing to undo. The contextmenu event is
   always cancelled on the canvas, so the browser's menu never shows mid-pan. */
const RIGHT_PAN_SLOP = 4;

function beginRightPress(event) {
  state.rightPress = { x: event.clientX, y: event.clientY, moved: false, up: false, menu: null };
}

function noteRightPressMove(event) {
  const rp = state.rightPress;
  if (!rp || rp.up || rp.moved) return;
  if (Math.hypot(event.clientX - rp.x, event.clientY - rp.y) > RIGHT_PAN_SLOP) rp.moved = true;
}

function endRightPress(event) {
  const rp = state.rightPress;
  if (!rp || rp.up || !event) return;
  if (event.type === 'pointercancel') { state.rightPress = null; return; }
  if (event.button !== 2) return;
  noteRightPressMove(event);
  rp.up = true;
  if (!rp.menu) return;             // contextmenu still to come (Windows)
  state.rightPress = null;
  if (!rp.moved) openCanvasContextMenu(rp.menu);
}

function onCanvasContextMenu(event) {
  event.preventDefault();
  const rp = state.rightPress;
  if (rp && !rp.up) {               // at the press (Linux, macOS): wait for the release
    rp.menu = event;
    return;
  }
  if (rp) {                         // after the release (Windows)
    state.rightPress = null;
    if (rp.moved) return;
  }
  openCanvasContextMenu(event);
}

function openCanvasContextMenu(event) {
  // a right click on a bed that is not active makes it active first: Delete plate and the rest act on the active one
  if (typeof NSO_BEDS !== 'undefined') NSO_BEDS.activateUnder(event);
  const idx = state.placed.length ? pickPlacedIndexFromEvent(event) : -1;
  /* A piece, or the bare plate: the menu has Undo, Redo, Export plate and Clear
     plate for the plate and greys the piece items on it. Off the plate, in the
     background, there is still no menu. */
  if (idx < 0 && !hitPlateSurface(event)) {
    hideCtxMenu();
    return;
  }
  /* A right click on a piece of a Select all group keeps the group: the menu then
     acts on all of it (Delete) and greys the single-piece items. Anywhere else
     it selects that piece alone, as ever (selectPlaced ends the group). */
  const inGroup = idx >= 0 && nsoSelAllPieces().indexOf(state.placed[idx]) >= 0;
  if (idx >= 0 && !inGroup) selectPlaced(idx);
  const menu = document.getElementById('ctx-menu');
  if (menu) menu.dataset.piece = idx >= 0 && !inGroup ? String(idx) : '';
  state.ctxClick = { x: event.clientX, y: event.clientY };   // where "Add Supports Blocker..." puts its box
  nsoCtxMenuRefresh();
  showCtxMenu(event.clientX, event.clientY);
  if (inGroup) setStatus(nsoSelAllPieces().length + ' pieces selected - Delete pieces or press Delete');
  else if (idx >= 0) setStatus('Selected #' + (idx + 1) + ' - Delete piece or press Delete');
}

/* ---- the right-click menu's items ----
   Undo / Redo / Clear plate / Delete are the app's own functions; Clone and
   Mirror act on the piece the menu opened on (selectPlaced made it the
   selection), and the two Export items open the Export card on the button for
   that piece or for the plate. Each item greys when it has nothing to do. */
function nsoCtxHasPiece() {
  const menu = document.getElementById('ctx-menu');
  const at = menu ? menu.dataset.piece : '';
  return !!(at !== '' && at != null && state.placed[+at]);
}
/* SELECT ALL. The app holds ONE selected piece (state.selectedIndex); "all the
   pieces on this plate" is a group beside it, state.multiSel (placed entries),
   drawn exactly as a selected piece is drawn - the rose body and the white
   outline (nsoPaintSelLook). While it stands selectedIndex is -1, so no
   single-piece verb can land on an arbitrary piece; the group answers Delete
   (one Undo step per piece), Clear plate, the Scale card's Whole x (every
   piece, one Undo), and a drag on any of its pieces (the whole group moves, to
   another plate as well), and selecting anything else, switching plate,
   deleting or clearing ends it (clearSelectionOutline). */
function nsoSelAllPieces() {
  const g = state.multiSel;
  if (!g || !g.length) return [];
  return g.filter(p => state.placed.indexOf(p) >= 0);
}
/* Pieces drawn as selected without being a selection: the Supports card's
   "Generate for plate" lights every piece it will build for (state.litSel).
   clearSelectionOutline ends it with the rest of the selection's look. */
function nsoLitPieces() {
  const g = state.litSel;
  if (!g || !g.length) return [];
  return g.filter(p => state.placed.indexOf(p) >= 0);
}
/* Does this piece wear the selection's look: the one selected piece, a piece of
   the Select all group, or one the Supports card lit for the plate. */
function nsoLooksSelected(p) {
  if (!p) return false;
  if (state.placed[state.selectedIndex] === p) return true;
  return nsoSelAllPieces().indexOf(p) >= 0 || nsoLitPieces().indexOf(p) >= 0;
}
/* Every piece of the group (or the lit set) in the one selected look - the
   colour paintJoinHighlights gives the selected piece and the white outline
   refreshOutline draws for it. Idempotent: called again after a bake, an Undo
   or a plate move rebuilt a mesh, it puts the look back on the new one. */
function nsoPaintSelLook() {
  const grp = nsoSelAllPieces().concat(nsoLitPieces());
  if (!grp.length) return 0;
  if (typeof paintJoinHighlights === 'function') paintJoinHighlights();
  else grp.forEach(p => {
    if (!p.mesh || !p.mesh.material) return;
    p.mesh.material.color.setHex(SELECT_COLOR);
    p.mesh.material.emissive = new THREE.Color(0x9f1239);
    p.mesh.material.emissiveIntensity = 0.4;
  });
  grp.forEach(p => { if (p.mesh && typeof refreshOutline === 'function') refreshOutline(p); });
  return grp.length;
}
function nsoSelectAllOnPlate() {
  if (!state.placed.length) { setStatus('Nothing on the plate to select', true); return { ok: false, reason: 'empty plate' }; }
  clearSelectionOutline();
  state.selectedIndex = -1;
  if (typeof nsoInputMode !== 'undefined' && nsoInputMode) setTimeout(function () { nsoInputMode.refresh(); }, 0);
  const group = state.placed.filter(p => p && p.mesh);
  state.multiSel = group;
  nsoPaintSelLook();
  renderModelList();                // every row of the group lit in the Pieces card
  updateAdjustUI();
  if (typeof updateEditSize === 'function') updateEditSize();     // the Scale card reads the group
  setStatus('Selected all ' + group.length + (group.length === 1 ? ' piece' : ' pieces') +
    ' on this plate - drag one to move them all (onto another plate too), Scale\'s Whole x sizes them all, Delete removes them; click one piece to select it alone');
  return { ok: true, count: group.length };
}
function nsoCtxMenuRefresh() {
  const menu = document.getElementById('ctx-menu');
  if (!menu) return;
  const piece = nsoCtxHasPiece();
  const group = nsoSelAllPieces().length;
  const on = (id, yes) => { const el = document.getElementById(id); if (el) el.disabled = !yes; };
  on('ctx-undo', state.undoStack.length > 0);
  on('ctx-redo', state.redoStack.length > 0);
  on('ctx-clone', piece);
  on('ctx-mirror', piece);
  on('ctx-select-all', state.placed.length > 0);
  on('ctx-split', piece);
  on('ctx-export', piece);
  on('ctx-export-plate', state.placed.length > 0);
  on('ctx-clear-plate', state.placed.length > 0);
  on('ctx-delete-plate', typeof NSO_BEDS !== 'undefined' && NSO_BEDS.canDelete());
  on('ctx-delete', piece || group > 0);
  const del = document.getElementById('ctx-delete');
  if (del) del.textContent = group > 1 ? 'Delete ' + group + ' pieces' : 'Delete piece';
  const mac = /Mac|iPhone|iPad/.test((typeof navigator !== 'undefined' && navigator.platform) || '');
  const key = (id, mac_, other) => { const el = document.getElementById(id); if (el) el.textContent = mac ? mac_ : other; };
  key('ctx-undo-key', '\u2318Z', 'Ctrl+Z');
  key('ctx-redo-key', '\u21E7\u2318Z', 'Ctrl+Y');
}

/* Which axis of the piece's own soup lies along the plate's X, and so which one
   "across X" reflects. The pose is Rx * Ry * Rz (applyMeshRotation): tip, flip
   and tilt-X turn about X and leave it alone; a yaw of 0 or 180 degrees leaves
   the soup's X on the plate's X, a yaw of 90 puts the soup's Y there (display
   z is minus soup y). Any other yaw, or a roll that is not a half turn, has no
   soup axis on plate X, and Mirror stands down rather than reflect another
   plane. Plate X is the frame used until the piece's own frame (pieceFrame)
   exists. */
function nsoCtxMirrorAxis(p) {
  const rotY = p.rotY != null ? p.rotY : (p.rotated ? Math.PI / 2 : 0);
  const roll = (p.tipZ || 0) * (Math.PI / 2) + ((p.tiltZ || 0) * Math.PI / 180);
  const quarters = v => { const q = v / (Math.PI / 2); return Math.abs(q - Math.round(q)) < 1e-6 ? Math.round(q) : null; };
  const r = quarters(rotY), z = quarters(roll);
  if (r == null || z == null || (z % 2) !== 0) return null;
  return (r % 2) === 0 ? 'x' : 'y';
}
function nsoCtxMirrorAcrossX() {
  const p = state.placed[state.selectedIndex];
  const m = getActiveModel();
  if (!p || !m || typeof NSO_mirrorSelectedModel !== 'function') {
    setStatus('Select a piece first', true);
    return { ok: false, reason: 'no selection' };
  }
  const axis = nsoCtxMirrorAxis(p);
  if (!axis) {
    setStatus('Mirror across X needs the piece square to the plate (a quarter-turn yaw, no roll) - unchanged', true);
    return { ok: false, reason: 'off-axis pose' };
  }
  if (!m.rawTris || m.rawAxis !== 'zup') {
    setStatus('Mirror needs a raw piece - unchanged', true);
    return { ok: false, reason: 'no rawTris' };
  }
  const k = axis === 'x' ? 0 : 1;
  let lo = Infinity, hi = -Infinity;
  for (let i = k; i < m.rawTris.length; i += 3) {
    const c = m.rawTris[i];
    if (c < lo) lo = c;
    if (c > hi) hi = c;
  }
  // The plane through the centre of the piece's extent; the card's own gates
  // (exact float32 mirror, cross-section bit for bit) decide whether it holds.
  return NSO_mirrorSelectedModel({ axis: axis, plane: (lo + hi) / 2 });
}
/* Open the Export card with the button for this piece, or for the plate, in
   front: the format chooser and the cooling profile are the card's own. */
function nsoCtxOpenExport(which) {
  const card = document.getElementById('menu-export');
  if (!card) return;
  card.open = true;
  const btn = document.getElementById(which === 'plate' ? 'btn-export-stl' : 'btn-export-model');
  if (btn && typeof btn.focus === 'function') btn.focus();
  setStatus(which === 'plate'
    ? 'Export: pick the format, then Export plate'
    : 'Export: pick the format, then Download selected');
}
function wireCtxMenu() {
  const menu = document.getElementById('ctx-menu');
  if (!menu || menu.dataset.nsoWired === '1') return;
  menu.dataset.nsoWired = '1';
  const item = (id, fn) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('click', () => { if (el.disabled) return; hideCtxMenu(); fn(); });
  };
  item('ctx-undo', () => undoLast());
  item('ctx-redo', () => redoLast());
  item('ctx-select-all', () => nsoSelectAllOnPlate());
  item('ctx-split', () => {
    if (window.NSO_SPLIT_PARTS) window.NSO_SPLIT_PARTS.split();     // app-split-parts.js: says why in the status line if it cannot
    else setStatus('Split to parts did not load - check console', true);
  });
  item('ctx-clone', () => cloneSelectedModel({ count: 1 }));
  item('ctx-mirror', () => nsoCtxMirrorAcrossX());
  item('ctx-support-blocker', () => {
    // a ghost box where the right click was: no support is made inside it (app-support-blockers.js, docs/SUPPORT-BLOCKERS.md)
    if (window.NSO_SUPPORT_BLOCKERS) window.NSO_SUPPORT_BLOCKERS.addAtClient(state.ctxClick);
    else setStatus('Supports Blocker did not load - check console', true);
  });
  item('ctx-export', () => nsoCtxOpenExport('piece'));
  item('ctx-export-plate', () => nsoCtxOpenExport('plate'));
  item('ctx-clear-plate', () => clearPlateOnly());
  item('ctx-delete-plate', () => NSO_BEDS.deleteActive());
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !menu.classList.contains('hidden')) hideCtxMenu();
  }, true);
}

/* The Crop card is open but doing nothing: no shape picked (or lent to the Foam gun) and Lift not armed. Then a press on a
   piece is the ordinary one - select it, drag it to move it - as with no card open; with a shape up, or Lift armed, it
   is the tool's. */
function cropCardIdle() {
  return state.cutTool === 'crop' && typeof NSO_CropCard !== 'undefined' && !!NSO_CropCard.idle && NSO_CropCard.idle() &&
    !(typeof NSO_LIFT_PLATE !== 'undefined' && NSO_LIFT_PLATE.isArmed && NSO_LIFT_PLATE.isArmed());
}

/* Lift is a button in the Crop card, and what it lifts is left in the air to be grabbed and dropped somewhere
   else. With the Crop card open a press on a piece only picks it (the cutter has no move), so a piece Lift left in the
   air is the exception: a press on it is the ordinary select-and-move, whether or not Lift is still open. */
function cropYieldsToLifted() {
  if (state.cutTool !== 'crop' || typeof NSO_LIFT_PLATE === 'undefined' || !NSO_LIFT_PLATE.ownsDrop || !state.modelGroup) return false;
  const h = nsoHelpers.pieceHits(state.raycaster.intersectObjects(state.modelGroup.children, false))[0];
  const idx = h && h.object.userData.placedIndex;
  return typeof idx === 'number' && !!state.placed[idx] && NSO_LIFT_PLATE.ownsDrop(state.placed[idx]);
}

function onCanvasPointerDown(event) {
  state.rightPress = null;
  /* The rotation handles are hit-tested first and swallow the event. That is
     the point of a separate grab target: a click on the PIECE still means
     select-and-move, exactly as before, and only a ring's arrowheads rotate
     (app-rotate-handles.js; the ring itself is the track and is never hit).

     ONLY WHILE ROTATE OWNS THE INPUT. Being hit-tested first is a strong
     claim on the pointer, and it used to be made on nothing but the group
     being visible - which it was for as long as anything was selected. A drag
     that landed on the ball rotated the piece from the Tip menu and from the
     Move menu, where the user had asked for neither and the guide had drawn
     itself unbidden. app-rotate-handles now empties the group when it loses
     the menu, so there is nothing here to hit; the check is repeated here
     because this is the code doing the claiming. */
  if (typeof nsoRotate !== 'undefined' && typeof state !== 'undefined' &&
      state.raycaster && state.camera && event.button === 0 &&
      (typeof nsoInputMode === 'undefined' || !nsoInputMode || nsoInputMode.owns('menu-rotate'))) {
    var rotG = state.scene && state.scene.getObjectByName('nso-rotate-handles');
    if (rotG && rotG.visible && rotG.children.length) {
      setPointerFromEvent(event);
      state.raycaster.setFromCamera(state.pointer, state.camera);
      var rh = state.raycaster.intersectObjects(rotG.children, true)
        .find(function (h) { return h.object && h.object.userData.nsoRotateHandle; });
      if (rh) {
        var axis = rh.object.userData.nsoRotateHandle;
        var c = state.renderer.domElement.getBoundingClientRect();
        var o = rotG.position.clone().project(state.camera);
        var cx = c.left + (o.x * 0.5 + 0.5) * c.width;
        var cy = c.top + (-o.y * 0.5 + 0.5) * c.height;
        if (nsoRotate.beginDrag(axis, event.clientX, event.clientY, cx, cy, event.shiftKey)) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
      }
    }
  }
  if (!state.renderer || !state.camera) return;

  // Right press: a pan if it travels, else select + menu on release
  // (onCanvasContextMenu). Rotate stays off so OrbitControls only pans.
  if (event.button === 2) {
    setOrbitFromPlate(false);
    beginRightPress(event);
    return;
  }

  if (event.button !== 0) return;

  setPointerFromEvent(event);
  state.raycaster.setFromCamera(state.pointer, state.camera);
  hideCtxMenu();

  /* Paint mode owns a click that lands on a piece. Stand down so it cannot
     also start a move drag - app-mask.js runs its own handler on this same
     canvas right after this one and does the painting there. Only a click
     that paint would actually take is given up, so orbiting the plate while
     painting still works. */
  if (typeof window.nsoMaskTakesClick === 'function' && window.nsoMaskTakesClick(event)) {
    setOrbitFromPlate(false);
    return;
  }

  /* Carve owns a click that lands on a piece, for the same reason paint does:
     app-core binds this handler inside initThree() while the document is still
     parsing, so it is always the earlier listener and a fall-through here would
     start a move drag under the carve and report "Moved model #N" over its
     status. app-carve.js decides, where its own hit test lives. */
  if (typeof window.nsoCarveTakesClick === 'function' && window.nsoCarveTakesClick(event)) {
    setOrbitFromPlate(false);
    return;
  }

  /* Extract bit (app-extract-bit.js) owns a click on a piece while it is armed: the click chooses the void, and a
     fall-through would start a move drag under it. */
  if (typeof window.nsoExtractTakesClick === 'function' && window.nsoExtractTakesClick(event)) {
    setOrbitFromPlate(false);
    return;
  }

  /* Lift (app-lift-plate.js, Subtract's LIFT) owns a click on a piece while
     it is armed, on Carve's terms: the click lifts the feature under it, or
     points Lift at another piece. A fall-through would start a move drag. */
  if (typeof window.nsoLiftTakesClick === 'function' && window.nsoLiftTakesClick(event)) {
    setOrbitFromPlate(false);
    return;
  }

  /* Mold (app-mold.js, Gen+) owns a click on the piece it is making a mold
     of: the click names the pour point, and the sprue is re-routed from it.
     A click on any other piece, or off the pieces, falls through - so
     picking another piece to mold still works. */
  if (typeof window.nsoMoldTakesClick === 'function' && window.nsoMoldTakesClick(event)) {
    setOrbitFromPlate(false);
    return;
  }

  /* Patch (app-patch.js, Add's PATCH) owns a click on a hole while it is armed:
     the click fills the loop under the pointer. A fall-through would start a
     move drag under it. */
  if (typeof window.nsoPatchTakesClick === 'function' && window.nsoPatchTakesClick(event)) {
    setOrbitFromPlate(false);
    return;
  }

  /* Seat here owns a click that lands on a piece, on the same terms as paint
     and carve: app-seat-surface.js decides, where its own hit test lives, and
     a fall-through would start a move drag under the seat. Asked after carve
     and before measure because it bakes, and a measurement must never
     swallow a click a baking tool would have taken. */
  if (typeof window.nsoSeatHereTakesClick === 'function' && window.nsoSeatHereTakesClick(event)) {
    setOrbitFromPlate(false);
    return;
  }

  /* Attach owns a click that lands on a piece, on the same terms: the click
     names the point a generated blank is seated at, and app-assemble.js
     decides, where its own hit test lives. Asked here for the same reason
     Seat here is - it bakes, so it must be ahead of measure. */
  if (typeof window.nsoAttachTakesClick === 'function' && window.nsoAttachTakesClick(event)) {
    setOrbitFromPlate(false);
    return;
  }
  /* Reattach (app-detach.js) owns a click on a piece for the same reason:
     the click names where a detached flange's root is seated, and it bakes. */
  if (typeof window.nsoReattachTakesClick === 'function' && window.nsoReattachTakesClick(event)) {
    setOrbitFromPlate(false);
    return;
  }

  /* The brush owns a PRESS that lands on a piece, on the same terms again.
     app-brush.js binds its own handler on this canvas after this one, and a
     fall-through here would start a move drag UNDER the stroke and report
     "Moved model #N" over the brush's own status.

     Asked with Carve and Seat here, ahead of Measure, on the same rule they
     cite: the brush bakes, so it wins a contested click over the one tool
     that cannot change the piece. Unlike the other three it owns the whole
     drag, not just the press - the stroke runs until pointerup. */
  if (typeof window.nsoBrushTakesPointer === 'function' && window.nsoBrushTakesPointer(event)) {
    setOrbitFromPlate(false);
    return;
  }

  /* Pull (app-pull.js) owns a PRESS that lands on a piece while it is armed,
     on the brush's terms: the press is a pin or the start of a grab, and a
     fall-through here would start a move drag UNDER it and report "Moved
     model #N" over Pull's own status. Asked beside the brush for the same
     reason - it bakes, so it wins a contested press over Measure. */
  if (typeof window.nsoPullTakesPointer === 'function' && window.nsoPullTakesPointer(event)) {
    setOrbitFromPlate(false);
    return;
  }

  /* Limb (app-limb.js) owns a press on a piece while it is armed, on Pull's
     terms: the press is a grab or a click on a limb, and a fall-through here
     would start a move drag under it. */
  if (typeof window.nsoLimbTakesPointer === 'function' && window.nsoLimbTakesPointer(event)) {
    setOrbitFromPlate(false);
    return;
  }

  /* Foam (app-foam.js) owns a PRESS that lands on the ghosted piece while
     it is on: the press is the spray, held until pointerup, or a click on a
     hollow that chooses it. On the brush's terms - its own handler on this
     canvas does the work, and a fall-through here would start a move drag
     under the spray. Ahead of Measure, which cannot change the piece. */
  if (typeof window.nsoFoamTakesPointer === 'function' && window.nsoFoamTakesPointer(event)) {
    setOrbitFromPlate(false);
    return;
  }

  /* The Pottery Wheel's handles (app-wheel-live.js) own a PRESS that lands on one of
     them: the press starts a drag that writes to the Wheel's sliders, and a fall-through
     here would start a move drag under it and push a "Moved model" Undo entry on release.
     The wheel's own handler runs first on this canvas (capture), so by the time it is
     asked here the drag has begun. */
  if (typeof window.nsoWheelTakesPointer === 'function' && window.nsoWheelTakesPointer(event)) {
    setOrbitFromPlate(false);
    return;
  }
  /* The Lathe's pull balls (app-lathe.js), on the same terms as the Wheel's. */
  if (typeof window.nsoLatheTakesPointer === 'function' && window.nsoLatheTakesPointer(event)) {
    setOrbitFromPlate(false);
    return;
  }
  /* The Router (app-router.js) owns a press on the piece it is working on while its card is open: the press is a
     click that picks a face or an edge, and a fall-through would start a move drag under it. */
  if (typeof window.nsoRouterTakesPointer === 'function' && window.nsoRouterTakesPointer(event)) {
    setOrbitFromPlate(false);
    return;
  }

  /* Measure owns a click that lands on a piece, on the same terms again -
     app-measure.js binds its own handler on this canvas after this one and
     takes the measurement there. Measuring changes nothing on the piece, so a
     measure click must not also drag it across the plate.

     It is asked LAST of the five because it is the only one that cannot
     change the piece: if two modes are somehow armed at once, the one that
     bakes should win the click rather than have a measurement swallow it.
     app-measure.js's enter() disarms the others anyway, so this is the
     backstop, not the mechanism. */
  if (typeof window.nsoMeasureTakesClick === 'function' && window.nsoMeasureTakesClick(event)) {
    setOrbitFromPlate(false);
    return;
  }

  /* Not while the live Soften card is open (app-soften-live.js): there a click
     names a face for the preview, on release, and bakes nothing. */
  if (state.softenArmed && state.modelGroup && event.button === 0 &&
      !(window.nsoSoftenLive && window.nsoSoftenLive.on())) {
    const sHits = state.raycaster.intersectObjects(state.modelGroup.children, true);
    if (sHits.length) {
      let obj = sHits[0].object;
      while (obj && obj.userData.placedIndex == null && obj.parent) obj = obj.parent;
      const idx = obj && obj.userData ? obj.userData.placedIndex : undefined;
      if (typeof idx === 'number' && state.placed[idx]) {
        selectPlaced(idx);
        // Store the clicked plane first; applySoftenOnFace reads only that.
        // storeFacePick highlights the loop and reports its own reason if
        // the click cannot be described as a face.
        const face = storeFacePick(sHits[0]);
        if (face) {
          state.softenArmed = false;
          applySoftenOnFace(face);
        }
        event.stopPropagation();
        return;
      }
    }
  }

  if (state.capArmed && state.modelGroup && event.button === 0) {
    const cHits = state.raycaster.intersectObjects(state.modelGroup.children, true);
    if (cHits.length) {
      let obj = cHits[0].object;
      while (obj && obj.userData.placedIndex == null && obj.parent) obj = obj.parent;
      const idx = obj && obj.userData ? obj.userData.placedIndex : undefined;
      if (typeof idx === 'number' && state.placed[idx]) {
        selectPlaced(idx);
        const face = storeFacePick(cHits[0]);
        if (face) {
          state.capArmed = false;
          applyCapOnFace(face);
        }
        event.stopPropagation();
        return;
      }
    }
  }

  /* Tip on face, armed. Same shape as the Cap and Soften blocks above and
     in the same routing order they established: raycast the model group,
     resolve the hit to a placed piece, select it, act, and swallow the
     click. What differs is only what is done with the hit - the triangle's
     world normal, which is all "put that face on the plate" needs and the
     one thing that works for a curved pick or an edge too. */
  if (state.tipFaceArmed && state.modelGroup && event.button === 0) {
    const tHits = state.raycaster.intersectObjects(state.modelGroup.children, true);
    if (tHits.length) {
      let obj = tHits[0].object;
      while (obj && obj.userData.placedIndex == null && obj.parent) obj = obj.parent;
      const idx = obj && obj.userData ? obj.userData.placedIndex : undefined;
      if (typeof idx === 'number' && state.placed[idx]) {
        selectPlaced(idx);
        if (typeof nsoTipOrient !== 'undefined' && nsoTipOrient.tipOnFaceFromHit(tHits[0]))
          nsoTipOrient.setArmed(false);
        event.stopPropagation();
        return;
      }
    }
  }

  /* Center lock with a target pick armed owns a click that lands on a piece.
     It has to come before the Join block: by the time Center lock is useful A
     and B are both picked, and Join deliberately lets that click fall through
     so B can be dragged. */
  if (state.centerLockArmed && typeof window.nsoCenterLockTakesClick === 'function'
      && window.nsoCenterLockTakesClick(event)) {
    setOrbitFromPlate(false);
    event.stopPropagation();
    return;
  }

  if (state.joinSession && state.modelGroup) {
    const jHits = state.raycaster.intersectObjects(state.modelGroup.children, true);
    if (jHits.length) {
      let obj = jHits[0].object;
      while (obj && obj.userData.placedIndex == null && obj.parent) obj = obj.parent;
      const idx = obj && obj.userData ? obj.userData.placedIndex : undefined;
      if (typeof idx === 'number' && state.placed[idx] && state.placed[idx].sourceId != null) {
        const sid = state.placed[idx].sourceId;
        const planar = capturePlanarFace(jHits[0]);
        if (state.joinArmed) {
          assignJoinClick(sid, planar);
          if (planar) showPlanarHighlight(jHits[0].object, planar);
          event.stopPropagation();
          return;
        }
        // Both picked: do not swallow the click — fall through so B can slide.
      }
    }
  }

  // Cutter open: clicking a piece puts the blade on it, where the click
  // landed. Do this BEFORE helper hit-test so the plane cannot trap the
  // other half - and look past the blade's own (invisible, oversized) grab
  // sheet, which lies in front of much of the piece: a click there is a
  // click on the piece.
  if (state.cutterOpen && state.modelGroup && !cropCardIdle() && !cropYieldsToLifted()) {
    const inBlade = o => { for (let n = o; n; n = n.parent) if (n === state.cutHelper) return true; return false; };
    const modelHits = state.raycaster.intersectObjects(state.modelGroup.children, true)
      .filter(h => !inBlade(h.object));
    /* The ball on the blade's top end, and the bar it stands on, are the blade's handle: a press that reaches them before it
       is drawn (over the piece, always) takes hold of the blade, it is not a click on the piece
       behind. On every blade: on the Sized blade and the Notch the handle once let the press through, so taking hold of it
       dropped the blade onto whatever face lay behind - the next wall over. A click on the piece itself still places them. */
    const handle = state.cutHelper && !state.cutHideBlade
      ? state.cutHelper.children.filter(c => c.userData && (c.userData.cutBall || c.userData.cutBar)) : [];
    const ballHit = handle.length ? state.raycaster.intersectObjects(handle, false)[0] || null : null;
    // The handle is drawn over everything (no depth test): where the pointer sees it, it is what is pressed, even when
    // the ball stands behind a wall in depth.
    if (modelHits.length && !ballHit) {
      let obj = modelHits[0].object;
      while (obj && obj.userData.placedIndex == null && obj.parent) obj = obj.parent;
      const idx = obj && obj.userData ? obj.userData.placedIndex : undefined;
      if (typeof idx === 'number' && state.placed[idx]) {
        const p = state.placed[idx];
        if (p.sourceId != null) {
          setOrbitFromPlate(false);
          if (state.joinSession && state.joinArmed) {
            const faceHit = modelHits[0];
            const face = captureJoinFace(faceHit);
            assignJoinClick(p.sourceId, face);
            if (state.joinUseFaces && face) showFaceHighlight(faceHit);
            event.stopPropagation();
            return;
          }
          if (p.sourceId !== state.editId) selectPlaced(idx);
          // Crop's card: the click picks the piece; there is no blade to drop. Nor has the whole-plate blade.
          // (Hide blade: the same - the click picks the piece and the blade, hidden, is not placed or dragged.)
          if (state.cutTool === 'crop' || state.cutHideBlade || (typeof cutPlateOn === 'function' && cutPlateOn())) { event.stopPropagation(); return; }
          // Follow strand: the click finds the cord under it and the blade stands square across it there.
          if (typeof cutFollowOn === 'function' && cutFollowOn()) { cutFollowFromHit(modelHits[0]); event.stopPropagation(); return; }
          // Cut's card: the blade drops where the click landed, square to the
          // piece's length; holding the button drags it along.
          state.cutDragging = true;
          if (state.controls) state.controls.enabled = false;
          cutTFromPointer(modelHits[0].point, modelHits[0]);
          event.stopPropagation();
          return;
        }
      }
    }
  }

  // Cutter plane drag - never orbit (not while the blade is hidden: a hidden blade answers no press)
  if (state.cutHelper && !state.cutHideBlade) {
    const cutHits = state.raycaster.intersectObject(state.cutHelper, true);
    if (cutHits.length) {
      setOrbitFromPlate(false);
      // Follow strand: a drag on the blade slides it along the cord it is square across, not off it.
      if (typeof cutFollowOn === 'function' && cutFollowOn()) { cutFollowBeginDrag(); event.stopPropagation(); return; }
      state.cutDragging = true;
      /* The drag reads the pointer on a plane through the point taken hold of - on the blade's sheet or frame, or on the ball at
         its top end, which stands well off the blade's centre - so taking hold moves nothing. */
      {
        const gm = getActiveModel(), gf = gm ? cutFrame(gm) : null;
        const hu = cutHits[0].object.userData || {};
        const ballOfHit = (hu.cutBall || hu.cutBar) ? state.cutHelper.children.find(c => c.userData && c.userData.cutBall) : null;
        const gp = ballOfHit
          ? new THREE.Vector3().setFromMatrixPosition(ballOfHit.matrixWorld)             // the ball or its bar: by the ball's centre, which is on the blade's plane
          : cutHits[0].point;
        state.cutDragFrom = gf && gf.mesh ? gp.clone().applyMatrix4(new THREE.Matrix4().copy(gf.mesh.matrixWorld).invert()) : null;
      }
      if (state.controls) state.controls.enabled = false;
      cutTFromPointer();
      event.stopPropagation();
      return;
    }
  }

  // Models / pieces take priority over plate orbit
  if (state.modelGroup) {
    const modelHits = nsoHelpers.pieceHits(state.raycaster.intersectObjects(state.modelGroup.children, false));
    if (modelHits.length) {
      setOrbitFromPlate(false);
      const idx = modelHits[0].object.userData.placedIndex;
      if (typeof idx === 'number' && state.placed.length) {
        const hit = state.placed[idx];
        if (state.joinSession && state.joinArmed && hit && hit.sourceId != null) {
          const faceHit = modelHits[0];
          const face = captureJoinFace(faceHit);
          assignJoinClick(hit.sourceId, face);
          if (state.joinUseFaces && face) showFaceHighlight(faceHit);
          event.stopPropagation();
          return;
        }
        if (state.cutterOpen && hit && hit.sourceId != null && !cropCardIdle() && !(state.cutTool === 'crop' && typeof NSO_LIFT_PLATE !== 'undefined' && NSO_LIFT_PLATE.ownsDrop && NSO_LIFT_PLATE.ownsDrop(hit))) {
          if (hit.sourceId !== state.editId) selectPlaced(idx);
          if (state.cutTool === 'crop' || state.cutHideBlade || (typeof cutPlateOn === 'function' && cutPlateOn())) { event.stopPropagation(); return; }
          if (typeof cutFollowOn === 'function' && cutFollowOn()) { cutFollowFromHit(modelHits[0]); event.stopPropagation(); return; }
          state.cutDragging = true;
          if (state.controls) state.controls.enabled = false;
          cutTFromPointer(modelHits[0].point, modelHits[0]);
          event.stopPropagation();
          return;
        }
        /* A press on a piece of the Select all group takes hold of the whole group: a drag moves every piece
           of it (onto another plate as well), a plain click selects that piece alone (endMoveDrag). */
        const grp = nsoSelAllPieces();
        if (grp.length > 1 && hit && grp.indexOf(hit) >= 0) {
          startMoveDrag(idx, event, grp);
          event.stopPropagation();
          return;
        }
        if (hit && hit.sourceId != null) selectPlaced(idx);
        startMoveDrag(idx, event);
        event.stopPropagation();
        return;
      }
      // Cutter open: left-drag on the piece = controlled Yaw only (not free orbit)
      if (state.cutterOpen && modelHits[0].object.userData.editPreview) {
        state.editYawDragging = true;
        state.editYawLastX = event.clientX;
        if (state.controls) state.controls.enabled = false;
        event.stopPropagation();
        return;
      }
      // preview mesh or non-placed - still block orbit
      event.stopPropagation();
      return;
    }
  }

  // A press on a bed that is not active is remembered: released as a click it makes that bed active
  // (app-beds.js); dragged it orbits, as a press on the floor always did.
  if (typeof NSO_BEDS !== 'undefined') NSO_BEDS.notePress(event);

  // Left-drag on plate OR empty background -> orbit (pieces still steal drag above)
  if (hitPlateSurface(event)) {
    setOrbitFromPlate(true);
    return;
  }

  setOrbitFromPlate(true);
}

function clearSelectionOutline() {
  const hadGroup = !!((state.multiSel && state.multiSel.length) || (state.litSel && state.litSel.length));
  state.multiSel = null;           // a Select all group ends with any other selection change
  state.litSel = null;             // and so does the Supports card's lit plate (it puts its own back)
  if (hadGroup && typeof document !== 'undefined' && document.getElementById('model-list')) renderModelList();     // its rows go dark with it
  state.placed.forEach((p, i) => {
    if (p.mesh) {
      if (p.outline) {
        p.mesh.remove(p.outline);
        if (p.outline.geometry) p.outline.geometry.dispose();
        if (p.outline.material) p.outline.material.dispose();
        p.outline = null;
      }
      if (p.mesh.material) {
        const hue = p.overflow ? 0.05 : (0.55 + (i % 8) * 0.03);
        p.mesh.material.color.setHSL(hue, 0.7, 0.55);
        p.mesh.material.emissive = new THREE.Color(0x000000);
        p.mesh.material.emissiveIntensity = 0;
      }
    }
  });
}

function selectPlaced(idx) {
  clearSelectionOutline();

  state.selectedIndex = idx;
  /* The open menu's guides belong to whatever is selected, so they move with
     it. Through nsoInputMode rather than by naming a module: this line used
     to call nsoRotate.refresh() alone, so Move's arrows were never told the
     selection had changed and stayed drawn around the piece before - or
     around nothing at all, once it was deselected. Asking the arbiter to
     refresh whoever owns the input covers every tool that draws one, and the
     next one added does not have to remember to edit this line. */
  if (typeof nsoInputMode !== 'undefined' && nsoInputMode)
    setTimeout(function () { nsoInputMode.refresh(); }, 0);
  else if (typeof nsoRotate !== 'undefined') setTimeout(function () { nsoRotate.refresh(); }, 0);
  const p = state.placed[idx];
  if (p && p.mesh) {
    p.mesh.material.emissive = new THREE.Color(0xdc2626);
    p.mesh.material.emissiveIntensity = 0.55;
  }
  // Keep Square-cut / Open cutter in sync with the plate selection
  if (p && p.sourceId != null) {
    const m = state.models.find(x => x.id === p.sourceId);
    if (m) {
      const isJoinBit = !!(state.joinSession && state.joinPartnerId != null && p.sourceId === state.joinPartnerId);
      if (!isJoinBit) {
        state.editId = m.id;
        if (state.joinSession) state.joinHullId = m.id;
      }
      updateEditSize();
      renderModelList();
      if (state.cutterOpen && !(typeof cutPlateOn === 'function' && cutPlateOn())) {
        removeCutHelper();
        state.previewMesh = p.mesh;
        if (state.cutT == null) state.cutT = 0.5;
        buildCutHelper();
        setStatus(state.cutTool === 'crop'
          ? 'Crop on ' + m.name + ' - set the box, then Crop.'
          : 'Cut on ' + m.name + ' - blade square across its length; slide, nudge or angle it, then Cut.');
      }
    }
  }
  updateAdjustUI();
  updateCutterUI();
  if (typeof updateJoinUI === 'function') updateJoinUI();
}

function updateExportButton() {
  // One plate button, whichever format #export-format selects.
  const exportBtn = document.getElementById('btn-export-stl');
  if (exportBtn) exportBtn.disabled = state.placed.length === 0;
}

function updateAdjustUI() {
  if (typeof applyXrayView === 'function') applyXrayView();
  const has = state.selectedIndex >= 0 && state.placed[state.selectedIndex];
  ['btn-rot-left', 'btn-rot-right', 'btn-flip', 'btn-tip', 'btn-flip-over', 'btn-tip-face', 'btn-to-plate', 'btn-tilt-up', 'btn-tilt-dn', 'btn-bank-up', 'btn-bank-dn', 'btn-nudge-left', 'btn-nudge-right', 'btn-nudge-fwd', 'btn-nudge-back', 'btn-delete-placed', 'btn-frame-selected']
    .forEach(id => {
      const el = document.getElementById(id);
      if (el) el.disabled = !has;
    });
  const cloneBtn = document.getElementById('btn-clone');
  if (cloneBtn) cloneBtn.disabled = !(has || modelIsOnPlate(getActiveModel()));
  const status = document.getElementById('adjust-status');
  if (status) {
    status.textContent = has
      ? `Selected #${state.selectedIndex + 1} - drag to move, right-click to delete`
      : (state.placed.length ? 'Left-drag a piece to move it' : 'No model selected');
  }
  const delModel = document.getElementById('btn-delete-model');
  if (delModel) delModel.disabled = !getActiveModel();
  if (typeof nsoNonSolidRefresh === 'function') nsoNonSolidRefresh();
  updateExportButton();
  // Last, so a locked selection greys the move/pose buttons just enabled above.
  if (typeof nsoPosLockRefresh === 'function') nsoPosLockRefresh();
  // The Check button names the selected piece, so it follows the selection.
  if (typeof nsoDefectsRefresh === 'function') nsoDefectsRefresh();
  // Last: the Pieces card follows what is on the plate.
  syncPiecesList();
}

function reindexPlacedMeshes() {
  state.placed.forEach((p, i) => {
    if (p.mesh) p.mesh.userData.placedIndex = i;
  });
}

function deleteSelectedPlaced() {
  hideCtxMenu();
  const grp = nsoSelAllPieces();
  if (grp.length) {                 // a Select all group: every piece, last first so each Undo puts one back in place
    const idxs = grp.map(p => state.placed.indexOf(p)).sort((a, b) => b - a);
    state.multiSel = null;
    idxs.forEach(i => { state.selectedIndex = i; deleteSelectedPlaced(); });
    setStatus('Deleted ' + idxs.length + (idxs.length === 1 ? ' piece' : ' pieces') + ' from plate - Undo (Ctrl+Z) puts them back one at a time');
    return;
  }
  const idx = state.selectedIndex;
  if (idx < 0 || !state.placed[idx]) {
    setStatus('Click or right-click a piece on the plate first', true);
    return;
  }
  const p = state.placed[idx];
  const name = p.name || ('#' + (idx + 1));
  pushUndo({
    type: 'removePlaced',
    index: idx,
    item: {
      name: p.name, x: p.x, z: p.z, yaw: p.yaw || 0,
      rotY: p.rotY || 0, flipX: !!p.flipX, tipX: p.tipX || 0,
      width: p.width, depth: p.depth, height: p.height,
      overflow: p.overflow, sourceId: p.sourceId,
      geometry: p.geometry, mesh: null, outline: null
    }
  });
  clearSelectionOutline();
  if (p.mesh && state.modelGroup) {
    state.modelGroup.remove(p.mesh);
    if (p.outline) {
      p.outline = null;
    }
    if (p.mesh.geometry && p.mesh.userData && p.mesh.userData.editPreview) {
      /* shared geo - do not dispose */
    } else if (p.mesh.material) {
      if (Array.isArray(p.mesh.material)) p.mesh.material.forEach(m => m.dispose());
      else p.mesh.material.dispose();
    }
  }
  const sourceId = p.sourceId;
  state.placed.splice(idx, 1);
  state.selectedIndex = -1;
  if (sourceId != null && !state.placed.some(function (x) { return x && x.sourceId === sourceId; })) {
    state.models = state.models.filter(function (m) { return m.id !== sourceId; });
    if (state.editId === sourceId) state.editId = null;
    if (state.joinPartnerId === sourceId) state.joinPartnerId = null;
    if (state.joinThirdId === sourceId) { state.joinThirdId = null; state.joinFaceC = null; }
    renderModelList();
  }
  reindexPlacedMeshes();
  updateAdjustUI();
  // refresh fill stats if present
  const stats = document.getElementById('stats');
  if (stats && !stats.classList.contains('hidden')) {
    const fitted = state.placed.filter(x => !x.overflow).length;
    const plate = getCurrentPlate();
    const totalArea = plate.w * plate.d;
    const usedArea = state.placed.filter(x => !x.overflow).reduce((s, x) => s + x.width * x.depth, 0);
    const fill = totalArea > 0 ? ((usedArea / totalArea) * 100).toFixed(1) : 0;
    document.getElementById('stat-count').textContent = fitted + ' models';
    document.getElementById('stat-fill').textContent = fill + '% fill';
  }
  setStatus('Deleted ' + name + ' from plate (' + state.placed.length + ' left)');
}

function deleteActiveModel() {
  const m = getActiveModel();
  if (!m) {
    setStatus('Select a model in the list first', true);
    return;
  }
  const id = m.id;
  const name = m.name;
  const idx = state.models.findIndex(x => x.id === id);
  pushUndo({ type: 'removeModel', model: m, index: idx, editId: state.editId });
  state.models = state.models.filter(x => x.id !== id);
  if (state.editId === id) {
    state.editId = state.models.length ? state.models[state.models.length - 1].id : null;
    state.cutT = 0.5;
  }
  // Also drop any placed instances from this source
  const kept = [];
  state.placed.forEach((p, i) => {
    if (p.sourceId === id) {
      if (p.mesh && state.modelGroup) {
        state.modelGroup.remove(p.mesh);
        if (p.mesh.material) {
          if (Array.isArray(p.mesh.material)) p.mesh.material.forEach(mat => mat.dispose());
          else p.mesh.material.dispose();
        }
      }
    } else {
      kept.push(p);
    }
  });
  state.placed = kept;
  state.selectedIndex = -1;
  if (typeof removeFaceHelper === 'function') removeFaceHelper();
  reindexPlacedMeshes();
  renderModelList();
  updateOptimizeButton();
  updateAdjustUI();
  updateCutterUI();
  if (state.cutterOpen && state.editId) {
    showEditPreview();
  } else if (!state.models.length) {
    clearPlaced();
    removeCutHelper();
    state.previewMesh = null;
  } else if (state.cutterOpen) {
    showEditPreview();
  }
  updateEditSize();
  setStatus('Deleted model ' + name + ' (waste/source removed)');
}

function snapshotPlacedPose(idx) {
  const p = state.placed[idx];
  if (!p) return null;
  return {
    type: 'posePlaced',
    index: idx,
    x: p.x, z: p.z,
    rotY: p.rotY || 0,
    flipX: !!p.flipX,
    tipX: p.tipX || 0,
    tipZ: p.tipZ || 0,
    liftY: p.liftY || 0,
    tiltX: p.tiltX || 0,
    tiltZ: p.tiltZ || 0,
    width: p.width, depth: p.depth, height: p.height,
    yaw: p.yaw || 0,
    bakedQ: p.bakedQ ? p.bakedQ.slice() : null,
    /* The mesh's own height, as it was. A piece dropped by ingest rests at
       +0.3 (m.size.y / 2 + 0.3) while every pose/move re-seats it on the
       0.2 baseline (applyMeshRotation, settlePlacedOnBed) - so re-deriving
       y on Undo put a freshly dropped piece back 0.1 mm lower than it was.
       Undo restores this value instead of re-deriving it. */
    meshY: p.mesh ? p.mesh.position.y : null
  };
}

/* The pose buttons - Rotate's 90° pair and Tip's four Tilts, and Tip's arrow
   keys, which call the same two functions - each turn the piece through
   nsoRotate.turn (app-rotate-handles.js), on the axis of the matching Rotate
   ring: the increment is composed with the piece's current orientation, and
   then BAKED (nsoBakePlacedPose): every pose action is complete when it ends.
   The ring axes below are the level sides of the piece's footprint
   (pieceFrame); "own X / own Z" is what they are on a piece lying as loaded.

     ⟲ / ⟳      'turn'  the plate's vertical
     Tilt ↑/↓   'fb'    the piece's own length (own X) - Lean front/back
     Tilt ←/→   'ss'    the piece's own width line (own Z) - Lean side/side

   They used to add to a pose field directly, and which axis that is depends
   on where the field sits in applyMeshRotation's XYZ Euler: tiltX is the
   outermost factor (the plate's X whatever the heading), rotY the middle
   (the piece's leaned up-axis), tiltZ the innermost (the piece's own Z).

   Each keeps what is its own around the turn: the lock check and its verb,
   one Undo point, the status line. The 90° buttons take the rings' hard snap
   so they land exactly on a quarter turn; the 15° tilts do not. */
function turnSelectedAbout(verb, ring, deg, opts) {
  const p = state.placed[state.selectedIndex];
  if (!p || !p.mesh) return null;
  if (typeof nsoPosLockBlocks === 'function' && nsoPosLockBlocks(p, verb)) return null;
  if (typeof nsoRotate === 'undefined' || !nsoRotate.turn) return null;
  pushUndo(snapshotPlacedPose(state.selectedIndex));
  nsoRotate.turn(ring, deg, opts);
  nsoBakePlacedPose(p);                 // the action is complete: baked, one Undo
  if (nsoRotate.refresh) nsoRotate.refresh();
  updateExportButton();
  return p;
}

/* dir +1 is 90° ⟳, clockwise seen from above: a NEGATIVE turn about the
   plate's up axis (right-handed, positive reads anticlockwise from above). */
function rotateSelected(dir) {
  const p = turnSelectedAbout('yaw', 'turn', -dir * 90, { snap: true });
  if (!p) return;
  p.rotated = Math.abs(Math.sin(p.rotY)) > 0.5;
  setStatus(`Yaw #${state.selectedIndex + 1}`);
}

function flipSelected() {
  const p = state.placed[state.selectedIndex];
  if (!p || !p.mesh) {
    setStatus('Select a piece first', true);
    return;
  }
  if (typeof nsoPosLockBlocks === 'function' && nsoPosLockBlocks(p, 'edge flip')) return;
  pushUndo(snapshotPlacedPose(state.selectedIndex));
  p.rotY = (p.rotY || 0) + Math.PI;
  applyMeshRotation(p);
  nsoBakePlacedPose(p);
  refreshOutline(p);
  updateExportButton();
  setStatus('Edge 180°');
}

// Tip 90 deg around X - cycles which face sits on the bed (any model)
function tipSelected() {
  const p = state.placed[state.selectedIndex];
  if (!p || !p.mesh) return;
  if (typeof nsoPosLockBlocks === 'function' && nsoPosLockBlocks(p, 'tip')) return;
  pushUndo(snapshotPlacedPose(state.selectedIndex));

  p.tipX = ((p.tipX || 0) + 1) % 4; // 0,1,2,3 -> 0,90,180,270 deg
  applyMeshRotation(p);
  nsoBakePlacedPose(p);                 // baked: the next Tip is 90 more from here
  refreshOutline(p);
  updateExportButton();
  setStatus('Tip X 90°');
}

function rollSelected() {
  const p = state.placed[state.selectedIndex];
  if (!p || !p.mesh) return;
  if (typeof nsoPosLockBlocks === 'function' && nsoPosLockBlocks(p, 'roll')) return;
  pushUndo(snapshotPlacedPose(state.selectedIndex));
  p.tipZ = ((p.tipZ || 0) + 1) % 4;
  applyMeshRotation(p);
  nsoBakePlacedPose(p);
  refreshOutline(p);
  updateExportButton();
  setStatus('Roll Z 90°');
}

function liftSelected(dir) {
  const p = state.placed[state.selectedIndex];
  if (!p || !p.mesh) return;
  if (typeof nsoPosLockBlocks === 'function' && nsoPosLockBlocks(p, 'raise/lower')) return;
  pushUndo(snapshotPlacedPose(state.selectedIndex));
  const step = 2;
  p.liftY = Math.max(0, Math.min(80, (p.liftY || 0) + dir * step));
  applyMeshRotation(p);
  refreshOutline(p);
  setStatus(p.liftY ? ('Lift ' + p.liftY.toFixed(0) + ' mm') : 'On plate');
}

/* Bring the selected piece down to rest on the plate, in one press.

   The vertical control is a ladder, and a ladder is useless for recovery. It
   was Raise and Lower at 2 mm a press when this was written; those buttons are
   retired and the Move menu's Vertical slider and arrows own the axis now, at
   0.25 mm a press. That made the arithmetic worse, not better: a piece Seat
   (support) has stacked on a 20 mm target comes back with liftY 20.18, which is
   eighty presses of the arrow. The slider can be dragged to zero in one go, but
   only for a piece whose record still agrees with where it is - a piece a seat
   left in the air over a target that has since been deleted or moved has liftY
   0 already and nothing under it at all.

   Which is the second half of it, and the half no vertical control can fix.
   Every one of them - liftSelected, the Vertical arrows, the slider - writes
   liftY and then calls applyMeshRotation, which rebuilds the mesh's rotation
   from the placed record's pose fields: rotY, flipX, tipX, tipZ, tiltX, tiltZ.
   A piece the seat laid on a slope carries a free quaternion none of those
   fields can hold, so the first step throws the angle the seat gave it away,
   and the piece is still in the air. (Undo cannot put it back either:
   snapshotPlacedPose carries the same fields. Both measured in
   tools/nso_bring_to_plate_test.js section 4.)

   This goes through settlePlacedOnBed instead, which measures the piece's own
   world box and only ever writes y: the lowest point of the piece lands on the
   bed baseline from any pose - a tilted piece on its lowest corner, a piece
   pushed out of the build volume back inside it, because settlePlacedOnBed
   clears the overflow flag and the offset with it.

   The vertical half of a move and nothing else - x, z and the piece's own
   rotation are untouched. One Undo, like every other pose button, and a
   locked piece refuses it exactly as it refuses the vertical step: btn-to-plate
   is in app-poslock's ADJUST_IDS and in updateAdjustUI's roster. */
function bringSelectedToPlate() {
  const p = state.placed[state.selectedIndex];
  if (!p || !p.mesh) return;
  if (typeof nsoPosLockBlocks === 'function' && nsoPosLockBlocks(p, 'bring to plate')) return;
  p.mesh.updateMatrixWorld(true);
  const wasAt = meshLocalBox3(p.mesh).min.y;
  /* already resting on it, and the record agrees: say so and touch nothing,
     so the Undo stack does not collect entries that undo nothing */
  if (!(p.liftY || 0) && Math.abs(wasAt - 0.2) <= 1e-6) {
    setStatus('Already on the plate');
    return;
  }
  pushUndo(snapshotPlacedPose(state.selectedIndex));
  p.liftY = 0;
  settlePlacedOnBed(p);
  p.mesh.updateMatrixWorld(true);
  refreshOutline(p);
  updateExportButton();
  const moved = wasAt - 0.2;
  setStatus('On the plate - ' + (moved < 0 ? 'up ' : 'down ') + Math.abs(moved).toFixed(2) + ' mm');
}

/* Tilt ←/→: 15° about the 'ss' lean ring's axis - a level side of the
   piece's footprint, its own width line (own Z) while it lies as loaded -
   end-over-end, never a yaw (app-rotate-handles.js leanAxes).
   dir +1 is Tilt →: a negative turn about own Z, which on a flat, un-turned
   piece lifts its LEFT end, as the title says; Tilt ← lifts the right. It
   used to be the other way round (+15 on tiltZ for →, lifting the right end
   under a title that said left). The status names the step. */
function bankSelected(dir) {
  const p = turnSelectedAbout('bank', 'ss', -dir * 15);
  if (!p) return;
  setStatus('Bank ' + (dir > 0 ? '→' : '←') + ' 15°');
}

/* Tilt ↑/↓: 15° about the 'fb' lean ring's axis - a level side of the
   piece's footprint, its own length (own X) while it lies as loaded - front
   edge over back. dir +1 is Tilt ↑: on a flat, un-turned piece +15 about X raises -Z, the
   far edge, as the title says. The status names the step: tiltX is the lean
   about the PLATE's X, which is not this once the piece has been turned. */
function tiltSelected(dir) {
  const p = turnSelectedAbout('pitch', 'fb', dir * 15);
  if (!p) return;
  setStatus('Tilt ' + (dir > 0 ? '↑' : '↓') + ' 15°');
}

/* How far below the mesh origin the piece's lowest point is, as it is posed.
   Half the height only for a piece whose posed box is centred on its origin;
   a baked, turned, re-posed piece is not (nso-bounds.js), and its lowest point
   is what has to land on the bed. */
function nsoBelowOrigin(mesh, height) {
  const off = (mesh && typeof nsoBounds !== 'undefined') ? nsoBounds.restOffsets(mesh) : null;
  return off ? -off.minY : (height || 0) / 2;
}

/* nsoBelowOrigin without a mesh: the placed entry's geometry under the pose its
   fields describe - the chain the exporters bake (Z, then Y, then X, which is
   applyMeshRotation's XYZ Euler). What the exporters and the scene's basis
   (pieceBasis3MF) both translate by, so the file and the screen agree. */
function nsoPoseBelow(p) {
  const tip = (p.tipX || 0) * (Math.PI / 2) + ((p.tiltX || 0) * Math.PI / 180);
  const flip = p.flipX ? Math.PI : 0;
  const rotY = p.rotY != null ? p.rotY : (p.rotated ? Math.PI / 2 : 0);
  const roll = (p.tipZ || 0) * (Math.PI / 2) + ((p.tiltZ || 0) * Math.PI / 180);
  const box = (typeof nsoBounds !== 'undefined' && p.geometry)
    ? nsoBounds.boxUnder(p.geometry, new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(tip + flip, rotY, roll, 'XYZ')))
    : null;
  return box ? -box.min[1] : (p.height || 0) / 2;
}

function applyMeshRotation(p) {
  const tip = (p.tipX || 0) * (Math.PI / 2) + ((p.tiltX || 0) * Math.PI / 180);
  const flip = p.flipX ? Math.PI : 0;
  const roll = (p.tipZ || 0) * (Math.PI / 2) + ((p.tiltZ || 0) * Math.PI / 180);
  p.mesh.rotation.set(tip + flip, p.rotY || 0, roll);
  p.mesh.updateMatrixWorld(true);
  const bbox = meshLocalBox3(p.mesh);
  const size = new THREE.Vector3();
  bbox.getSize(size);
  p.width = size.x;
  p.depth = size.z;
  p.height = size.y;
  const lift = p.liftY || 0;
  p.mesh.position.set(p.x, nsoBelowOrigin(p.mesh, p.height) + 0.2 + lift, p.z);
  if (p.overflow || p.meshOffsetY) {
    p.overflow = false;
    p.meshOffsetY = 0;
  }
}

/* The pose record and the mesh must say the same thing. Every rebuild of a
   placed mesh starts it at identity, so after one there are exactly two
   honest endings:

   - the new geometry is in the piece's own frame (a bake from rawTris or
     model.geometry - Mirror, Soften, Seal, an Undo): the pose still stands,
     so put it back on the mesh. nsoReseatPlacedPose.
   - the new geometry already carries the pose (Join and Subtract build from
     world soups, or rebuild at identity on purpose): the pose was consumed,
     so clear it off the record. nsoClearPlacedPose.

   Leaving the record posed while the mesh sits at identity is the bug these
   exist for. Nothing on screen shows it. The next bake that honours the
   record (NSO_sculptCommitRaw) re-applies the stale pose, and a piece that
   was edge-flipped before a Join comes out of a Mirror turned 180 degrees. */
function nsoPlacedIsPosed(p) {
  return !!(p && (p.rotY || p.tipX || p.tiltX || p.flipX || p.tipZ || p.tiltZ || p.liftY));
}
function nsoReseatPlacedPose(p) {
  nsoInvalidatePlacedBounds(p);
  if (nsoPlacedIsPosed(p) && p.mesh) applyMeshRotation(p);
}
/* The one invalidation every geometry rewrite goes through (nso-bounds.js):
   what was measured for the piece's geometry is forgotten, the geometry
   re-measures itself, and the width / depth / height every pose reads are
   taken off the posed vertices. Called from both endings of a rewrite -
   nsoReseatPlacedPose above (the bake keeps the pose) and nsoClearPlacedPose
   below (the rewrite consumes it) - so neither can leave a stale number. */
function nsoInvalidatePlacedBounds(p) {
  if (p && typeof nsoInvalidatePieceBounds === 'function') nsoInvalidatePieceBounds(p);
}
function nsoPlacedPoseSnapshot(p) {
  return {
    rotY: p.rotY || 0, rotated: !!p.rotated, flipX: !!p.flipX,
    tipX: p.tipX || 0, tipZ: p.tipZ || 0, tiltX: p.tiltX || 0, tiltZ: p.tiltZ || 0,
    liftY: p.liftY || 0
  };
}
function nsoClearPlacedPose(p) {
  if (!p) return;
  p.rotY = 0; p.rotated = false; p.flipX = false;
  p.tipX = 0; p.tipZ = 0; p.tiltX = 0; p.tiltZ = 0;
  p.liftY = 0;
  nsoInvalidatePlacedBounds(p);
}

/* ---- BAKE ON RELEASE ------------------------------------------------------
   Every pose action is COMPLETE when it ends (the owner's rule, 2026-10-21):
   the next action starts from a finished piece, so Rotate and Tip never fight
   over a half-applied pose. While a turn is in hand - a ring drag, a run of
   clicks or keys - the pose fields are its scratch state and the mesh shows
   the turn live. When the action ends, nsoBakePlacedPose writes the turn into
   the geometry itself:

   - the raw soup (or, for a piece without one, the display geometry) is
     turned by the mesh's rotation, and the display geometry rebuilt from it,
     centred as every bake centres it;
   - the mesh goes back to identity and the turn fields to 0 (rotY, tipX,
     tipZ, tiltX, tiltZ, flipX); x / z move by exactly what the re-centring
     moved, so not one vertex moves in the world;
   - the piece re-seats on its true lowest vertex at 0.2 + liftY (#220);
   - its paint, stored as raw planes (app-mask.js), turns with it;
   - and the footprint frame every tool reads (pieceFrame, nso-bounds.js) is
     simply measured again off the new vertices.

   One Undo per action, a geometry step: the verb's own pose snapshot (the
   Undo point it took at the press) becomes this entry's prevPose, so Undo
   puts back the previous geometry, mesh height and record bit for bit.

   p.bakedQ is the turn baked into the geometry since the piece was loaded.
   Nothing places, exports or aims by it; the Rotate rings' painted scale
   reads it (with the scratch turn) so their detents stay absolute (#229). */
function nsoPlacedIsTurned(p) {
  return !!(p && (p.rotY || p.tipX || p.tiltX || p.flipX || p.tipZ || p.tiltZ));
}
function nsoBakedQ(p) {
  const a = p && p.bakedQ;
  return a ? new THREE.Quaternion(a[0], a[1], a[2], a[3]) : new THREE.Quaternion();
}
/* raw <-> display: display = (x, z, -y) of raw; a display-space turn q is the
   raw-space turn that conjugates it. Its 3 x 3, row-major. */
function nsoRawTurnRows(q) {
  const col = v => { const d = new THREE.Vector3(v[0], v[2], -v[1]).applyQuaternion(q); return [d.x, -d.z, d.y]; };
  const c0 = col([1, 0, 0]), c1 = col([0, 1, 0]), c2 = col([0, 0, 1]);
  return [[c0[0], c1[0], c2[0]], [c0[1], c1[1], c2[1]], [c0[2], c1[2], c2[2]]];
}
function nsoTurnRaw(raw, R) {
  const out = new Float32Array(raw.length);
  const a = R[0], b = R[1], c = R[2];
  for (let i = 0; i < raw.length; i += 3) {
    const x = raw[i], y = raw[i + 1], z = raw[i + 2];
    out[i] = a[0] * x + a[1] * y + a[2] * z;
    out[i + 1] = b[0] * x + b[1] * y + b[2] * z;
    out[i + 2] = c[0] * x + c[1] * y + c[2] * z;
  }
  return out;
}
/* The paint's raw planes, turned with the soup: n -> R n about the raw origin,
   d unchanged. A face's axis-and-side survives a turn that sends its axis to
   an axis (a quarter turn); any other turn leaves the plane alone to name it,
   as a recessed face is named. */
function nsoTurnMaskPlanes(m, R) {
  const mask = m && m.faceMask;
  if (!mask) return;
  const turn = e => {
    if (!e || !Array.isArray(e.n)) return;
    const n = e.n, r = R.map(row => row[0] * n[0] + row[1] * n[1] + row[2] * n[2]);
    e.n = r.map(v => Math.abs(v) < 1e-12 ? 0 : Math.abs(Math.abs(v) - 1) < 1e-12 ? Math.sign(v) : v);
    const k = e.n.findIndex(v => Math.abs(Math.abs(v) - 1) < 1e-9);
    if (e.axisIdx != null) {
      if (k >= 0) { e.axisIdx = k; e.keepMin = e.n[k] < 0; }
      else { e.axisIdx = null; e.keepMin = null; }
    }
    if (e.dispAxis != null) {
      const dsp = [e.n[0], e.n[2], -e.n[1]], j = dsp.findIndex(v => Math.abs(Math.abs(v) - 1) < 1e-9);
      if (j >= 0) { e.dispAxis = j; e.dispSign = dsp[j] > 0 ? 1 : -1; }
      else { e.dispAxis = null; e.dispSign = null; }
      e.dispPlane = null;
    }
  };
  (mask.exclude || []).forEach(turn);
  (mask.select || []).forEach(turn);
}
/* Write the piece's turn into its geometry (see above). Returns true when
   there was a turn to bake. opts.undo === false: no Undo entry (a check that
   drives the engine); otherwise the verb's own pose snapshot on top of the
   stack, if it is this piece's, is folded into one geometry step. */
function nsoBakePlacedPose(p, opts) {
  opts = opts || {};
  if (!p || !p.mesh || !nsoPlacedIsTurned(p)) return false;
  const m = state.models.find(x => x && x.id === p.sourceId);
  const geo0 = p.mesh.geometry;
  if (!geo0 || !geo0.attributes || !geo0.attributes.position) return false;
  const idx = state.placed.indexOf(p);
  p.mesh.updateMatrixWorld(true);
  const q = p.mesh.quaternion.clone();
  const pos = p.mesh.position.clone();
  let bakeEntry = null;

  if (opts.undo !== false) {
    const top = state.undoStack[state.undoStack.length - 1];
    const prevPose = (top && top.type === 'posePlaced' && top.index === idx) ? state.undoStack.pop() : snapshotPlacedPose(idx);
    bakeEntry = {
      type: 'poseBake', index: idx, modelId: m ? m.id : null, prevPose: prevPose,
      prevGeometry: geo0,
      prevRawTris: m ? m.rawTris : null, prevRawAxis: m ? m.rawAxis : null,
      prevCenterOffset: m ? m.centerOffset : null,
      prevSize: m && m.size ? { x: m.size.x, y: m.size.y, z: m.size.z } : null
    };
    pushUndo(bakeEntry);
  }

  /* the piece as loaded (or as the last other op left it), kept for
     nsoPoseHome: the first bake after any other change records it */
  if (!nsoPoseHomeHolds(p, geo0)) {
    p.poseHome = { chain: new WeakSet(), geometry: geo0, rawTris: m ? m.rawTris : null, rawAxis: m ? m.rawAxis : null,
                   centerOffset: m ? m.centerOffset : null, size: m && m.size ? { x: m.size.x, y: m.size.y, z: m.size.z } : null,
                   mask: m && typeof nsoMaskSnapshot === 'function' ? nsoMaskSnapshot(m) : undefined,
                   history: m ? m.history || null : null,
                   bakedQ: p.bakedQ ? p.bakedQ.slice() : null };
  }

  let newGeo, shift;
  const raw = m && m.rawTris && m.rawAxis === 'zup' && m.rawTris.length >= 9 ? m.rawTris : null;
  if (raw) {
    /* the geometry is the raw soup in display axes less a centring offset o */
    let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < raw.length; i += 3) {
      const d = [raw[i], raw[i + 2], -raw[i + 1]];
      for (let k = 0; k < 3; k++) { if (d[k] < lo[k]) lo[k] = d[k]; if (d[k] > hi[k]) hi[k] = d[k]; }
    }
    if (!geo0.boundingBox) geo0.computeBoundingBox();
    const gc = geo0.boundingBox.getCenter(new THREE.Vector3());
    const o = new THREE.Vector3((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2).sub(gc);
    const R = nsoRawTurnRows(q);
    const newRaw = nsoTurnRaw(raw, R);
    newGeo = rawResultToDisplayGeometry(newRaw, { x: 0, y: 0, z: 0 });
    newGeo.computeBoundingBox();
    const c1 = newGeo.boundingBox.getCenter(new THREE.Vector3());
    newGeo.translate(-c1.x, -c1.y, -c1.z);
    newGeo.computeBoundingBox();
    newGeo.computeBoundingSphere();
    shift = c1.clone().sub(o.applyQuaternion(q));
    m.rawTris = newRaw;
    m.rawAxis = 'zup';
    if (typeof computeCenterOffsetFromRaw === 'function') m.centerOffset = computeCenterOffsetFromRaw(newRaw);
    nsoTurnMaskPlanes(m, R);
    // the Lathe / Router history turns with the soup, as the paint does: a turn is not an edit
    if (typeof nsoHistoryTurn === 'function') nsoHistoryTurn(m, raw, newRaw, { R: R, t: [0, 0, 0] });
  } else {
    newGeo = geo0.clone();
    newGeo.applyQuaternion(q);
    newGeo.computeBoundingBox();
    const c1 = newGeo.boundingBox.getCenter(new THREE.Vector3());
    newGeo.translate(-c1.x, -c1.y, -c1.z);
    newGeo.computeBoundingBox();
    newGeo.computeBoundingSphere();
    shift = c1;
  }
  const size = newGeo.boundingBox.getSize(new THREE.Vector3());
  /* The bake moves every vertex by v -> q v - shift (the display geometry is the raw soup turned, then centred), and
     a turn does not change a piece's edges, only where they are: the outline goes by the same matrix instead of being
     built again (app-sel-outline.js). The matrix rides on the Undo entry, which takes it back and forward. */
  const outlineM = new THREE.Matrix4().makeRotationFromQuaternion(q).setPosition(-shift.x, -shift.y, -shift.z);
  if (bakeEntry) bakeEntry.outlineM = outlineM.elements.slice();
  if (typeof nsoOutlineCarry === 'function') nsoOutlineCarry(p, newGeo, outlineM.elements);
  if (m) {
    m.geometry = newGeo;
    m.size = { x: size.x, y: size.y, z: size.z };
  }
  p.geometry = newGeo;
  p.mesh.geometry = newGeo;
  p.poseHome.chain.add(newGeo);
  p.bakedQ = q.clone().multiply(nsoBakedQ(p)).toArray();
  p.rotY = 0; p.rotated = false; p.flipX = false;
  p.tipX = 0; p.tipZ = 0; p.tiltX = 0; p.tiltZ = 0;
  p.x = pos.x + shift.x;
  p.z = pos.z + shift.z;
  nsoInvalidatePlacedBounds(p);
  applyMeshRotation(p);
  refreshOutline(p);
  if (typeof nsoMaskRepaint === 'function') nsoMaskRepaint();
  if (typeof updateEditSize === 'function') updateEditSize();
  if (typeof updateExportButton === 'function') updateExportButton();
  return true;
}
/* The piece's body orientation: the turn on its mesh (a turn in hand, or a
   pose a non-verb wrote) after the turns baked into its geometry. Where its
   load axes point now - what the checks measure a pose by. */
function nsoPieceBodyQ(p) {
  if (!p || !p.mesh) return new THREE.Quaternion();
  p.mesh.updateMatrixWorld(true);
  return p.mesh.quaternion.clone().multiply(nsoBakedQ(p));
}
/* For the checks: put a piece back exactly as it was before its pose bakes -
   the geometry (and raw soup, paint) the first of an unbroken run of them
   started from, the fields 0, the mesh at identity, re-seated where it
   stands. Returns false when no such run is on the piece (nothing baked, or
   another op has replaced the geometry since); the fields are zeroed anyway. */
function nsoPoseHomeHolds(p, g) {
  const h = p && p.poseHome;
  return !!(h && g && (h.geometry === g || h.chain.has(g)));
}
function nsoPoseHome(p) {
  if (!p || !p.mesh) return false;
  p.rotY = 0; p.rotated = false; p.flipX = false;
  p.tipX = 0; p.tipZ = 0; p.tiltX = 0; p.tiltZ = 0;
  const h = p.poseHome;
  const ok = nsoPoseHomeHolds(p, p.mesh.geometry);
  if (ok) {
    const m = state.models.find(x => x && x.id === p.sourceId);
    if (m) {
      m.geometry = h.geometry; m.rawTris = h.rawTris; m.rawAxis = h.rawAxis; m.centerOffset = h.centerOffset;
      if (h.size) m.size = { x: h.size.x, y: h.size.y, z: h.size.z };
      if (h.mask !== undefined && typeof nsoMaskRestore === 'function') nsoMaskRestore(m, h.mask);
      if (h.history !== undefined) m.history = h.history;
    }
    p.geometry = h.geometry;
    p.mesh.geometry = h.geometry;
    p.bakedQ = h.bakedQ ? h.bakedQ.slice() : null;
    p.poseHome = null;
  }
  nsoInvalidatePlacedBounds(p);
  applyMeshRotation(p);
  refreshOutline(p);
  return ok;
}
/* Undo of a pose bake: the previous geometry, record and height, exactly. */
function nsoUndoPoseBake(entry) {
  const p = state.placed[entry.index];
  const m = state.models.find(x => x && x.id === entry.modelId);
  if (!p || !p.mesh) { setStatus('Undo: piece no longer exists'); return; }
  if (m) {
    if (entry.prevMask !== undefined && typeof nsoMaskRestore === 'function') nsoMaskRestore(m, entry.prevMask);
    m.geometry = entry.prevGeometry;
    m.rawTris = entry.prevRawTris;
    m.rawAxis = entry.prevRawAxis;
    m.centerOffset = entry.prevCenterOffset;
    if (entry.prevSize) m.size = { x: entry.prevSize.x, y: entry.prevSize.y, z: entry.prevSize.z };
  }
  /* the outline goes back the way the bake took it (a no-op while the earlier geometry's edges are still kept) */
  if (entry.outlineM && typeof nsoOutlineCarry === 'function') {
    nsoOutlineCarry(p, entry.prevGeometry, new THREE.Matrix4().fromArray(entry.outlineM).invert().elements);
  }
  p.geometry = entry.prevGeometry;
  p.mesh.geometry = entry.prevGeometry;
  const e = entry.prevPose;
  p.x = e.x; p.z = e.z;
  p.rotY = e.rotY || 0; p.flipX = !!e.flipX; p.tipX = e.tipX || 0; p.tipZ = e.tipZ || 0;
  p.liftY = e.liftY || 0; p.tiltX = e.tiltX || 0; p.tiltZ = e.tiltZ || 0;
  p.bakedQ = e.bakedQ ? e.bakedQ.slice() : null;
  nsoInvalidatePlacedBounds(p);
  applyMeshRotation(p);
  applyPlacedXZ(p, p.x, p.z);
  restoreMeshY(p, e.meshY);
  refreshOutline(p);
  if (typeof nsoMaskRepaint === 'function') nsoMaskRepaint();
  state.selectedIndex = entry.index;
  updateEditSize();
  updateAdjustUI();
  updateUndoBtn();
  setStatus('Undo: restored pose');
}

function refreshOutline(p) {
  if (!p) return;
  if (p.outline) {
    if (p.mesh) p.mesh.remove(p.outline);
    if (p.outline.geometry) p.outline.geometry.dispose();
    if (p.outline.material) p.outline.material.dispose();
    p.outline = null;
  }
}

function nudgeSelected(dx, dz) {
  const p = state.placed[state.selectedIndex];
  if (!p || !p.mesh) return;
  if (typeof nsoPosLockBlocks === 'function' && nsoPosLockBlocks(p, 'nudge')) return;
  pushUndo({ type: 'movePlaced', index: state.selectedIndex, x: p.x, z: p.z, meshY: p.mesh.position.y });
  applyPlacedXZ(p, p.x + dx, p.z + dz);
  holdPlateGridAuto();
  updateExportButton();
  if (!reportJoinFlushGap()) setStatus(`Moved model #${state.selectedIndex + 1}`);
}

// ===================== Export =====================
// Three.js is Y-up. Bambu / most slicers are Z-up.
// Convert (x, y, z)_three -> (x, z, y)_slicer so the plate lies flat.
function buildCombinedGeometry() {
  const positions = [];
  // Pieces only: a helper that found its way onto the plate is never written.
  nsoHelpers.exportable(state.placed).forEach(p => {
    const geo = p.geometry.clone();
    /* Z, then Y, then X: the matrix Rx * Ry * Rz, which is what
       applyMeshRotation's XYZ Euler puts on screen. The other order agrees on
       one axis and not on two or three - a leaned-and-turned piece exported
       turned about a different axis from the one it was drawn on. */
    const tip = (p.tipX || 0) * (Math.PI / 2) + ((p.tiltX || 0) * Math.PI / 180);
    const flip = p.flipX ? Math.PI : 0;
    const rotY = p.rotY != null ? p.rotY : (p.rotated ? Math.PI / 2 : 0);
    const roll = (p.tipZ || 0) * (Math.PI / 2) + ((p.tiltZ || 0) * Math.PI / 180);
    if (roll) geo.rotateZ(roll);
    if (rotY) geo.rotateY(rotY);
    if (tip || flip) geo.rotateX(tip + flip);
    // liftY rides along: a piece Seated with a gap, or lifted, exports where
    // the scene shows it, not dropped back onto the plate. Its lowest point is
    // the posed geometry's, not half the recorded height: the two agree only
    // for a piece whose posed box is centred on its origin.
    geo.translate(p.x, nsoPoseBelow(p) + (p.liftY || 0), p.z);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i); // height in Three.js
      const z = pos.getZ(i);
      // Inverse of import: (x,y,z)_Yup -> (x,-z,y)_Zup for Bambu
      positions.push(x, -z, y);
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geo;
}

// Binary STL is smaller and more reliable than ASCII
function geometryToBinarySTL(geometry) {
  const pos = geometry.attributes.position;
  const numTriangles = Math.floor(pos.count / 3);
  const bufferLength = 84 + numTriangles * 50;
  const buffer = new ArrayBuffer(bufferLength);
  const view = new DataView(buffer);

  // 80-byte header
  const header = 'Nest Optimizer';
  for (let i = 0; i < 80; i++) {
    view.setUint8(i, i < header.length ? header.charCodeAt(i) : 0);
  }
  view.setUint32(80, numTriangles, true);

  let offset = 84;
  for (let i = 0; i < numTriangles; i++) {
    const i3 = i * 3;
    const ax = pos.getX(i3), ay = pos.getY(i3), az = pos.getZ(i3);
    const bx = pos.getX(i3 + 1), by = pos.getY(i3 + 1), bz = pos.getZ(i3 + 1);
    const cx = pos.getX(i3 + 2), cy = pos.getY(i3 + 2), cz = pos.getZ(i3 + 2);

    // Simple normal (not critical for import)
    view.setFloat32(offset, 0, true); offset += 4;
    view.setFloat32(offset, 0, true); offset += 4;
    view.setFloat32(offset, 0, true); offset += 4;

    view.setFloat32(offset, ax, true); offset += 4;
    view.setFloat32(offset, ay, true); offset += 4;
    view.setFloat32(offset, az, true); offset += 4;
    view.setFloat32(offset, bx, true); offset += 4;
    view.setFloat32(offset, by, true); offset += 4;
    view.setFloat32(offset, bz, true); offset += 4;
    view.setFloat32(offset, cx, true); offset += 4;
    view.setFloat32(offset, cy, true); offset += 4;
    view.setFloat32(offset, cz, true); offset += 4;

    view.setUint16(offset, 0, true); offset += 2; // attribute byte count
  }
  return buffer;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.style.display = 'none';
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 200);
}

/** The plate export's default name: nest_<plate>_<n>pcs (no extension). */
function plateExportDefaultName() {
  const plateName = getCurrentPlate().name.replace(/\s+/g, '_').replace(/[\/\\?%*:|"<>]/g, '');
  return `nest_${plateName}_${state.placed.length}pcs`;
}

/**
 * The plate export's file name, STL or 3MF: what the Export card's "Plate file name" holds, or the default when it is
 * empty. A typed .stl / .3mf is dropped (the format decides the extension) and characters no file name can hold become _.
 */
function plateExportFilename(ext) {
  const el = document.getElementById('export-plate-name');
  const typed = String(el && el.value || '').trim()
    .replace(/\.(stl|3mf)$/i, '')
    .replace(/[\/\\?%*:|"<>]/g, '_')
    .trim();
  return (typed || plateExportDefaultName()) + '.' + ext;
}

/** The name field's placeholder is the default as it stands now (the plate and its count change under it). */
function syncPlateExportName() {
  const el = document.getElementById('export-plate-name');
  if (el) el.placeholder = plateExportDefaultName();
}

function exportSTLs() {
  if (!state.placed.length) {
    setStatus('Nothing to export - run Optimize first', true);
    return;
  }

  setStatus('Building STL...');

  try {
    const geo = buildCombinedGeometry();
    const overlapNote = typeof nsoExportOverlapNote === 'function' ? nsoExportOverlapNote({ combined: geo }) : '';
    const buffer = geometryToBinarySTL(geo);
    const blob = new Blob([buffer], { type: 'application/octet-stream' });
    const filename = plateExportFilename('stl');

    downloadBlob(blob, filename);
    nsoCloseTopCard('menu-export');
    setStatus(`Downloaded ${filename}${overlapNote}`);
  } catch (err) {
    console.error(err);
    setStatus('Export failed - check console', true);
  }
}


// ===================== Export format (STL / 3MF) =====================
// One choice, #export-format, drives both export buttons and the right-click
// Export item: "Download selected" and "Export plate" each write STL or a
// Bambu Studio 3MF project depending on it. The cooling-profile row is only
// shown for 3MF because STL has nowhere to carry those settings.

const EXPORT_FORMAT_STORAGE_KEY = 'nso.exportFormat';
const EXPORT_FORMATS = ['stl', '3mf'];

function getExportFormat() {
  const sel = document.getElementById('export-format');
  const v = sel && sel.value;
  return EXPORT_FORMATS.indexOf(v) !== -1 ? v : 'stl';
}

/** Relabel the buttons and show / hide the cooling row for the current format. */
function updateExportFormatUI() {
  const fmt = getExportFormat();
  const label = fmt === '3mf' ? '3MF' : 'STL';
  const btnModel = document.getElementById('btn-export-model');
  if (btnModel) btnModel.textContent = 'Download selected ' + label;
  const btnPlate = document.getElementById('btn-export-stl');
  if (btnPlate) btnPlate.textContent = 'Export plate ' + label;
  const row = document.getElementById('cooling-profile-row');
  if (row) row.hidden = fmt !== '3mf';
}

function setupExportFormatUI() {
  const sel = document.getElementById('export-format');
  if (!sel) return;

  let saved = null;
  try { saved = localStorage.getItem(EXPORT_FORMAT_STORAGE_KEY); } catch (e) {}
  // 3MF is only offered when its modules actually loaded.
  const can3mf = !!(window.NSO3MF && window.NSOCoolingProfiles);
  if (!can3mf) {
    const opt = sel.querySelector('option[value="3mf"]');
    if (opt) opt.disabled = true;
  }
  sel.value = (EXPORT_FORMATS.indexOf(saved) !== -1 && (saved !== '3mf' || can3mf)) ? saved : 'stl';

  // the default name is shown whenever the Export card opens
  const menu = document.getElementById('menu-export');
  if (menu) menu.addEventListener('toggle', () => { if (menu.open) syncPlateExportName(); });
  syncPlateExportName();

  sel.addEventListener('change', () => {
    try { localStorage.setItem(EXPORT_FORMAT_STORAGE_KEY, sel.value); } catch (e) {}
    updateExportFormatUI();
    setStatus(sel.value === '3mf'
      ? 'Export format: 3MF - Bambu Studio project with the selected cooling profile baked in'
      : 'Export format: STL');
  });

  updateExportFormatUI();
}

/** "Export plate" - whole nested plate in the selected format. */
function exportPlate() {
  return getExportFormat() === '3mf' ? export3MF() : exportSTLs();
}

/** "Download selected" and right-click Export - the active model in the selected format. */
function exportSelected() {
  if (getExportFormat() === '3mf') return exportActiveModel3MF();
  // exportActiveModel lives in app-join.js; classic scripts, resolved at click time.
  if (typeof exportActiveModel === 'function') return exportActiveModel();
  setStatus('STL export is not available - check console', true);
}

// ===================== 3MF export (baked cooling settings) =====================
// Writes a Bambu Studio project with the selected cooling profile baked into
// Metadata/project_settings.config. The profile table lives in
// nso-cooling-profiles.js, the archive writer in nso-3mf.js; both are plain
// classic scripts loaded ahead of this one, and both also run under Node so
// tools/3mf-test can exercise the same code.

const COOLING_PROFILE_STORAGE_KEY = 'nso.coolingProfile';

function getCoolingProfileId() {
  const sel = document.getElementById('cooling-profile');
  if (sel && sel.value) return sel.value;
  const Profiles = window.NSOCoolingProfiles;
  return Profiles ? Profiles.DEFAULT_PROFILE_ID : 'default';
}

function updateCoolingProfileNote() {
  const Profiles = window.NSOCoolingProfiles;
  const note = document.getElementById('cooling-profile-note');
  if (!Profiles || !note) return;
  const profile = Profiles.getProfile(getCoolingProfileId());
  if (!profile) { note.textContent = ''; return; }
  note.textContent = profile.tuned
    ? profile.note
    : profile.note + ' Exports identical to Default for now.';
}

function setupCoolingProfileUI() {
  const Profiles = window.NSOCoolingProfiles;
  const sel = document.getElementById('cooling-profile');
  if (!Profiles || !sel) return;

  sel.innerHTML = '';
  Profiles.listProfiles().forEach(p => {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.label;
    sel.appendChild(opt);
  });

  let saved = null;
  try { saved = localStorage.getItem(COOLING_PROFILE_STORAGE_KEY); } catch (e) {}
  sel.value = Profiles.hasProfile(saved) ? saved : Profiles.DEFAULT_PROFILE_ID;

  sel.addEventListener('change', () => {
    try { localStorage.setItem(COOLING_PROFILE_STORAGE_KEY, sel.value); } catch (e) {}
    updateCoolingProfileNote();
    const profile = Profiles.getProfile(sel.value);
    setStatus('Cooling profile: ' + (profile ? profile.label : sel.value));
  });

  updateCoolingProfileNote();
}

/**
 * One 3MF object per placed piece, in absolute plate coordinates.
 *
 * The transform chain is buildCombinedGeometry()'s, kept per piece instead of
 * merged so Bambu Studio shows separate objects. The packer works plate-centred
 * with Three.js Y up; Bambu wants Z up with the plate origin at the front-left
 * corner, so the same (x, y, z) -> (x, -z, y) swap applies and then a shift by
 * half the plate.
 */
/**
 * A piece's triangle soup (Bambu axes) as a 3MF mesh: { vertices, triangles }.
 *
 * Welding by position (NSO3MF.indexTriangleSoup) joins two shells wherever they touch: the four supp_ref heads whose
 * stem and head are separate closed shells meeting at a ring came out with every ring edge shared by four faces, and
 * Studio marked them as mesh errors. So a piece read from a 3MF keeps the file's own indexing (model.srcVertexIds, one
 * id per soup vertex) - but only while it still lines up with this soup: one id per vertex, and every vertex sharing an
 * id at one position. A soup any tool rebuilt (another count, another order) fails that and is welded as before.
 */
function nsoIndexForExport(flat, model) {
  const ids = model && model.srcVertexIds;
  if (ids && ids.length * 3 === flat.length) {
    const at = new Map(), vertices = [], slot = new Int32Array(ids.length);
    let ok = true;
    for (let k = 0; k < ids.length; k++) {
      let j = at.get(ids[k]);
      const x = flat[3 * k], y = flat[3 * k + 1], z = flat[3 * k + 2];
      if (j === undefined) {
        j = vertices.length / 3;
        at.set(ids[k], j);
        vertices.push(x, y, z);
      } else if (Math.abs(vertices[3 * j] - x) > 1e-5 || Math.abs(vertices[3 * j + 1] - y) > 1e-5 || Math.abs(vertices[3 * j + 2] - z) > 1e-5) {
        ok = false;
        break;
      }
      slot[k] = j;
    }
    if (ok) {
      const triangles = [], src = [];
      for (let k = 0; k < slot.length; k += 3) {
        const a = slot[k], b = slot[k + 1], c = slot[k + 2];
        if (a !== b && b !== c && a !== c) { triangles.push(a, b, c); src.push(k / 3); }
      }
      return { vertices, triangles, kept: true, src };
    }
  }
  return window.NSO3MF.indexTriangleSoup(flat);
}

function buildPlacedObjects3MF() {
  const plate = getCurrentPlate();
  const halfW = plate.w / 2;
  const halfD = plate.d / 2;

  return nsoHelpers.exportable(state.placed).map((p, i) => {
    const geo = p.geometry.clone();
    /* Z, then Y, then X: the matrix Rx * Ry * Rz, which is what
       applyMeshRotation's XYZ Euler puts on screen. The other order agrees on
       one axis and not on two or three - a leaned-and-turned piece exported
       turned about a different axis from the one it was drawn on. */
    const tip = (p.tipX || 0) * (Math.PI / 2) + ((p.tiltX || 0) * Math.PI / 180);
    const flip = p.flipX ? Math.PI : 0;
    const rotY = p.rotY != null ? p.rotY : (p.rotated ? Math.PI / 2 : 0);
    const roll = (p.tipZ || 0) * (Math.PI / 2) + ((p.tiltZ || 0) * Math.PI / 180);
    if (roll) geo.rotateZ(roll);
    if (rotY) geo.rotateY(rotY);
    if (tip || flip) geo.rotateX(tip + flip);
    // liftY rides along: a piece Seated with a gap, or lifted, exports where
    // the scene shows it, not dropped back onto the plate. Its lowest point is
    // the posed geometry's, not half the recorded height: the two agree only
    // for a piece whose posed box is centred on its origin.
    geo.translate(p.x, nsoPoseBelow(p) + (p.liftY || 0), p.z);

    const pos = geo.attributes.position;
    const flat = [];
    for (let v = 0; v < pos.count; v++) {
      flat.push(
        pos.getX(v) + halfW,   // Bambu X
        -pos.getZ(v) + halfD,  // Bambu Y
        pos.getY(v)            // Bambu Z (height, plate at 0)
      );
    }
    const model = (state.models || []).find(m => m && m.id === p.sourceId);
    const mesh = nsoIndexForExport(flat, model);
    const out = {
      name: p.name || ('piece_' + (i + 1)),
      vertices: mesh.vertices,
      triangles: mesh.triangles
    };
    // A piece's own slicer settings (the Supports card's: its sheet is a thin
    // wall) ride along as the object's override in model_settings.config.
    if (model && model.slicerSettings) out.settings = Object.assign({}, model.slicerSettings);
    // Its filament colours (Paint filament, or a Studio project's paint), as Studio's paint_color on each triangle - while the
    // paint still fits the piece's triangles (the soup keeps their order; mesh.src: each written triangle's soup index)
    const pc = model && model.paint && window.NSO_Paint && window.NSO_Paint.fits(model.paint, flat.length) && mesh.src ? window.nsoPaintColorCodes(model.paint, mesh.src) : null;
    if (pc) out.paint = pc;
    // ...and a part's own settings (the Print card's Object scope), as Studio's keys: Studio and Orca open
    // them as the object's own (their Objects tab); the wave keys ride along for the Unlayered slicer.
    const own = model && typeof window.nsoObjectConfigKeys === 'function' ? window.nsoObjectConfigKeys(model) : null;
    if (own) out.settings = Object.assign(out.settings || {}, own);
    return out;
  });
}

// ===================== 3MF scene state =====================
// Save and restore the whole working plate through the same archive, in
// Metadata/nso_scene.json. nso-3mf-scene.js owns the schema and the transform
// maths; everything here is the app side of it - reading the live state out on
// export, and putting it back on import.
//
// WHERE EACH VALUE COMES FROM. Nothing below re-derives a value that the app
// already holds; each one is read through the accessor its own module
// publishes, so a change there reaches the file without a second definition
// drifting behind it:
//
//   position / pose   the placed entry's own fields, the ones every exporter
//                     already reads (x, z, liftY, rotY, flipX, tipX, tipZ,
//                     tiltX, tiltZ, yaw, rotated)
//   piece lock        nsoPosLocked(m)          app-poslock.js
//   plate lock        nsoPlateLocked()         app-poslock.js
//   seat gap          p.seat                   app-join.js, recorded by Seat
//   skin              m.skin                   app-skin.js, recorded by a bake
//   paint             nsoMaskSnapshot(m)       app-mask.js
//   non-solid         nsoNonSolid(m)           app-nonsolid.js
//
// A module that is not loaded simply contributes nothing - every read below is
// guarded, so the scene block degrades to "geometry and pose" rather than
// failing the export.

/** The model a placed piece was made from, or null. */
function modelOfPlaced(p) {
  if (!p || p.sourceId == null) return null;
  return state.models.find(m => m.id === p.sourceId) || null;
}

/** The centre of a geometry's own bounding box, without disturbing its cache. */
function geometryCenter(geo) {
  const bb = new THREE.Box3().setFromBufferAttribute(geo.attributes.position);
  const c = new THREE.Vector3();
  bb.getCenter(c);
  return c;
}

/**
 * The transform the export baked into one piece, expressed against the piece's
 * CENTRED geometry - which is what addModel hands back on the way in, so the
 * inverse lands on exactly the geometry a restore can re-ingest.
 *
 * NSO3MFScene.poseBasis() is the one definition of the chain; this only
 * re-anchors its origin onto the geometry's own centre.
 */
function pieceBasis3MF(p, plate) {
  const Scene = window.NSO3MFScene;
  const M = Scene.poseBasis({
    x: p.x, z: p.z,
    rotY: p.rotY, rotated: p.rotated, flipX: p.flipX,
    tipX: p.tipX, tipZ: p.tipZ, tiltX: p.tiltX, tiltZ: p.tiltZ,
    liftY: p.liftY, height: p.height, below: nsoPoseBelow(p)
  }, plate);
  const c = geometryCenter(p.geometry);
  const t = Scene.apply12(M, c.x, c.y, c.z);
  return M.slice(0, 9).concat([t[0], t[1], t[2]]);
}

/** Everything the scene block records for one placed piece. */
function capturePieceState(p, i, plate) {
  const m = modelOfPlaced(p);
  const paint = (m && typeof window.nsoMaskSnapshot === 'function')
    ? window.nsoMaskSnapshot(m) : null;
  return {
    name: p.name || ('piece_' + (i + 1)),
    sourceId: p.sourceId,
    basis: pieceBasis3MF(p, plate),
    centerOffset: (m && m.centerOffset) ? m.centerOffset : null,
    pose: {
      x: p.x, z: p.z, liftY: p.liftY || 0, overflow: !!p.overflow,
      rotY: (p.rotY != null ? p.rotY : (p.rotated ? Math.PI / 2 : 0)),
      yaw: p.yaw || 0, flipX: !!p.flipX,
      tipX: p.tipX || 0, tipZ: p.tipZ || 0,
      tiltX: p.tiltX || 0, tiltZ: p.tiltZ || 0,
      rotated: !!p.rotated,
      width: p.width, depth: p.depth, height: p.height
    },
    locked: !!(m && typeof window.nsoPosLocked === 'function' && window.nsoPosLocked(m)),
    seat: p.seat || null,
    skin: (m && m.skin) ? m.skin : null,
    paint: paint ? { exclude: paint.exclude, select: paint.select } : null,
    nonSolid: !!(m && typeof window.nsoNonSolid === 'function' && window.nsoNonSolid(m))
  };
}

/** The serialized scene block for the current plate, or null if unavailable. */
function buildPlateSceneJson() {
  const Scene = window.NSO3MFScene;
  if (!Scene) return null;
  const plate = getCurrentPlate();
  try {
    const block = Scene.capture({
      scope: 'plate',
      plate: {
        id: state.plate,
        name: plate.name,
        w: plate.w,
        d: plate.d,
        locked: !!(typeof window.nsoPlateLocked === 'function' && window.nsoPlateLocked())
      },
      selection: { placedIndex: state.selectedIndex, editId: state.editId },
      pieces: nsoHelpers.exportable(state.placed).map((p, i) => capturePieceState(p, i, plate))
    });
    return Scene.serialize(block);
  } catch (err) {
    // A scene block is an addition to the export, never a reason to lose it.
    console.error('3MF scene capture failed; exporting geometry only', err);
    return null;
  }
}

/**
 * The scene block for the one-model export route. The piece has no plate pose
 * on this route - buildActiveModelObject3MF centres it on the plate resting on
 * z = 0 - so `basis` is that placement and the pose fields are the identity.
 * Its model state (paint, skin, non-solid, lock) is the real thing.
 */
function buildModelSceneJson(m, basis) {
  const Scene = window.NSO3MFScene;
  if (!Scene || !basis) return null;
  const plate = getCurrentPlate();
  const paint = (typeof window.nsoMaskSnapshot === 'function') ? window.nsoMaskSnapshot(m) : null;
  try {
    const block = Scene.capture({
      scope: 'model',
      plate: { id: state.plate, name: plate.name, w: plate.w, d: plate.d, locked: false },
      selection: { placedIndex: null, editId: m.id },
      pieces: [{
        name: m.name || 'piece',
        sourceId: m.id,
        basis: basis,
        centerOffset: m.centerOffset || null,
        pose: {
          x: 0, z: 0, liftY: 0, overflow: false,
          rotY: 0, yaw: 0, flipX: false, tipX: 0, tipZ: 0, tiltX: 0, tiltZ: 0,
          rotated: false,
          width: m.size.x, depth: m.size.z, height: m.size.y
        },
        locked: !!(typeof window.nsoPosLocked === 'function' && window.nsoPosLocked(m)),
        seat: null,
        skin: m.skin || null,
        paint: paint ? { exclude: paint.exclude, select: paint.select } : null,
        nonSolid: !!(typeof window.nsoNonSolid === 'function' && window.nsoNonSolid(m))
      }]
    });
    return Scene.serialize(block);
  } catch (err) {
    console.error('3MF scene capture failed; exporting geometry only', err);
    return null;
  }
}

/* ---- restore ---- */

/**
 * The per-model half of a scene entry: the flags and lists that belong to the
 * piece itself rather than to where it sits. Each goes back through the setter
 * its own module publishes, so the indicators, the HUD and the undo stack all
 * see it the way a user setting it would.
 *
 * The lock is applied last: it blocks the move surface, and putting a piece
 * where it belongs is exactly what that surface does.
 */
function applyModelSceneState(m, so) {
  // Paint only when there is some: restoring an empty snapshot would leave a
  // piece that was never painted carrying a faceMask, where a fresh import
  // leaves it with none. The same thing to every consumer, but not the same
  // object, and the round-trip check compares objects.
  if (so.paint && (so.paint.exclude.length || so.paint.select.length) &&
      typeof window.nsoMaskRestore === 'function') {
    window.nsoMaskRestore(m, { exclude: so.paint.exclude, select: so.paint.select });
  }
  if (so.skin) m.skin = so.skin;
  if (so.nonSolid && typeof window.nsoNonSolidSet === 'function') {
    window.nsoNonSolidSet(m, true, { noUndo: true, silent: true });
  }
  if (so.locked && typeof window.nsoPosLockSet === 'function') {
    window.nsoPosLockSet(m, true, { noUndo: true, silent: true });
  }
}

/**
 * Rebuild one piece from its imported geometry and its scene entry.
 *
 * The imported soup is in plate coordinates. Inverting `basis` gives the
 * piece's centred display geometry back; adding the model's own centerOffset
 * and swapping Y up -> Z up gives its rawTris back IN THE FRAME IT HAD, which
 * is what makes the raw-space paint planes and the skin record meaningful
 * again rather than approximately right.
 *
 * @returns {object|null} the placed entry
 */
function restoreSceneObject(so, positions, vertexIds, filename) {
  const Scene = window.NSO3MFScene;
  const disp = Scene.transformSoup(so.inverse, positions);
  const C = so.centerOffset || { x: 0, y: 0, z: 0 };
  const raw = new Float32Array(disp.length);
  for (let i = 0; i + 2 < disp.length; i += 3) {
    const a = disp[i] + C.x, b = disp[i + 1] + C.y, c = disp[i + 2] + C.z;
    raw[i] = a;            // zUpToYUp is (x, y, z) -> (x, z, -y); this inverts it
    raw[i + 1] = -c;
    raw[i + 2] = b;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(raw, 3));
  const id = addModelFromZUpGeometry(so.name, geometry, { silent: true, srcVertexIds: vertexIds || null, sourceFile: filename || null });
  if (id == null) return null;
  const m = state.models.find(x => x.id === id);
  if (!m) return null;

  // ---- put it on the plate, then pose it ----
  const entry = placeModelMovable(m, so.pose.x, so.pose.z);
  if (!entry) return null;
  entry.name = so.name;
  entry.yaw = so.pose.yaw;
  entry.rotated = so.pose.rotated;
  applyPlacedOrientation(entry, so.pose);
  entry.overflow = !!so.pose.overflow;
  if (so.seat) entry.seat = so.seat;
  applyModelSceneState(m, so);
  return entry;
}

/**
 * Restore a whole plate from a scene block.
 *
 * Replacing the plate is the point of the feature - a half-restore into a
 * plate that already has pieces reproduces nothing - so a populated plate is
 * confirmed first, and a decline falls back to the plain geometry import.
 *
 * @returns {number|null} pieces restored, or null when the caller should do
 *          the ordinary geometry-only import instead
 */
function restoreSceneFrom3MF(filename, result, scene) {
  if (scene.objects.length !== result.objects.length) {
    console.warn(filename + ': scene block lists ' + scene.objects.length +
                 ' object(s) but the model has ' + result.objects.length +
                 ' - importing geometry only');
    return null;
  }

  const replacing = scene.scope === 'plate' && state.placed.length > 0;
  if (replacing) {
    const ok = window.confirm(
      filename + ' carries a saved NSO plate (' + scene.objects.length + ' piece(s)).\n\n' +
      'Restore it? The ' + state.placed.length + ' piece(s) now on the plate are removed. ' +
      'Cancel imports the geometry alongside them instead.');
    if (!ok) return null;
  }
  if (scene.scope === 'plate') {
    clearPlaced();
    restoreScenePlate(scene.plate);
  }

  let restored = 0;
  scene.objects.forEach((so, i) => {
    try {
      if (scene.scope === 'model') {
        // A one-model file has no plate arrangement to rebuild - the geometry
        // IS the model. It takes the ordinary import path, untouched, so this
        // route keeps the placement contract nso_export_roundtrip_test.js pins
        // for it; the block adds the piece's own flags and lists and nothing
        // else.
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(result.objects[i].positions, 3));
        const id = addModelFromZUpGeometry(so.name, geometry, { srcVertexIds: result.objects[i].vertexIds || null, sourceFile: filename });   // an export is named after the file opened (app-print.js fileName)
        if (id == null) return;
        const m = state.models.find(x => x.id === id);
        if (!m) return;
        applyModelSceneState(m, so);
        restored++;
      } else if (restoreSceneObject(so, result.objects[i].positions, result.objects[i].vertexIds, filename)) {
        restored++;
      }
    } catch (err) {
      console.error(filename + ': piece "' + so.name + '" could not be restored', err);
    }
  });

  if (scene.scope === 'plate' && typeof window.nsoPlateLockSet === 'function') {
    window.nsoPlateLockSet(!!scene.plate.locked, { noUndo: true, silent: true });
  }
  if (scene.selection.editId != null && restored) {
    // ids are handed out fresh on import, so the saved one cannot be reused;
    // select the piece that held it by its position in the file instead.
    const idx = scene.objects.findIndex(o => o.sourceId === scene.selection.editId);
    if (idx >= 0 && state.placed[idx]) selectPlaced(idx);
  }
  if (typeof updateAdjustUI === 'function') updateAdjustUI();
  if (typeof renderModelList === 'function') renderModelList();
  return restored;
}

/**
 * Put the plate preset back. The piece coordinates in a scene block are
 * plate-centred, so they only mean what they meant on the plate they were
 * saved from. Unknown preset ids are left alone rather than guessed at - the
 * pieces still land where the file says, on whatever plate is selected.
 */
function restoreScenePlate(saved) {
  if (!saved || !saved.id) return;
  const sel = document.getElementById('plate-select');
  if (saved.id === 'custom') {
    const w = document.getElementById('custom-w');
    const d = document.getElementById('custom-d');
    if (w && saved.w) w.value = saved.w;
    if (d && saved.d) d.value = saved.d;
  } else if (!PLATES[saved.id]) {
    return;
  }
  state.plate = saved.id;
  if (sel) sel.value = saved.id;
  const custom = document.getElementById('custom-size');
  if (custom) custom.classList.toggle('hidden', state.plate !== 'custom');
  if (typeof updatePlateInfo === 'function') updatePlateInfo();
}

/** The scene block of an imported 3MF, or null when there is none to use. */
function readSceneBlock(filename, result) {
  if (!result || !result.sceneJson || !window.NSO3MFScene) return null;
  try {
    return window.NSO3MFScene.parse(result.sceneJson);
  } catch (err) {
    // A block this build cannot read is a warning, never a failed import: the
    // geometry in the file is still good.
    console.warn(filename + ': ' + err.message + ' - importing geometry only');
    return null;
  }
}

/* The Bambu project template an exported 3MF is written from: the PLATE'S PRINTER, where there is one for it (fixtures/bambu-templates/) -
   a P1S plate exported from the A1 mini's template opened in Studio as an A1 mini project (the owner: "it's telling me it's configured for
   A1 mini"). A plate with no template of its own (A1, Prusa, Ender, custom) is written from the A1 mini's, as before. */
var NSO_BAMBU_TEMPLATES = { a1mini: 'a1mini-0.4', p1s: 'p1s-0.4' };
function nsoBambuTemplateFor(plateId) { return NSO_BAMBU_TEMPLATES[plateId == null ? state.plate : plateId] || 'a1mini-0.4'; }

function export3MF() {
  if (!window.NSO3MF || !window.NSOCoolingProfiles) {
    setStatus('3MF modules failed to load - check console', true);
    return Promise.resolve(null);
  }
  if (!state.placed.length) {
    setStatus('Nothing to export - run Optimize first', true);
    return Promise.resolve(null);
  }

  const profileId = getCoolingProfileId();
  setStatus('Building 3MF...');

  let objects;
  try {
    objects = buildPlacedObjects3MF();
  } catch (err) {
    console.error(err);
    setStatus('Export failed while reading the plate - check console', true);
    return Promise.resolve(null);
  }

  const plate = getCurrentPlate();
  const sceneJson = buildPlateSceneJson();
  const overlapNote = typeof nsoExportOverlapNote === 'function' ? nsoExportOverlapNote({ objects }) : '';
  /* a calibration test's bands as Studio's per-layer custom G-code (app-print.js studioLayerCodes): Studio slices the test with the same steps */
  const studio = typeof window.nsoStudioLayerCodes === 'function' ? window.nsoStudioLayerCodes() : null;
  /* the plate's project settings as its slice has them (app-print.js projectSettingsNow): the filament, the calibrated values, the plate */
  const proj = typeof window.nsoProjectSettingsNow === 'function' ? window.nsoProjectSettingsNow() : null;
  return window.NSO3MF.build3MF({ objects, profileId, plateName: plate.name, sceneJson, template: proj ? proj.template : nsoBambuTemplateFor(), layerGcode: studio ? studio.codes : null,
                                  projectSettings: proj ? proj.config : undefined, coolingValues: proj ? proj.cooling : undefined })
    .then(result => {
      const blob = new Blob([result.bytes], { type: 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml' });
      const filename = plateExportFilename('3mf');
      if (studio && (studio.codes.length || studio.notes.length)) setTimeout(() => setStatus(`${filename}: ${studio.codes.length} band change${studio.codes.length === 1 ? '' : 's'} for Studio's layer slider (open it as a project). ${studio.notes.join(' ')}`), 0);
      downloadBlob(blob, filename);
      nsoCloseTopCard('menu-export');
      const profile = window.NSOCoolingProfiles.getProfile(result.profileId);
      setStatus(`Downloaded ${filename} - cooling profile "${profile ? profile.label : result.profileId}" baked in` +
                (result.scene ? ' - scene saved, reopen this file to get the plate back' : '') + overlapNote);
      return result;
    })
    .catch(err => {
      console.error(err);
      setStatus('3MF export failed: ' + (err && err.message ? err.message : 'unknown error'), true);
      return null;
    });
}

/**
 * The active model alone, as a one-object 3MF with the cooling profile baked
 * in - the 3MF counterpart of exportActiveModel() in app-join.js.
 *
 * Same axis swap as the STL path, (x, y, z) -> (x, -z, y), and the same
 * non-finite-triangle filter. Unlike STL, a 3MF project carries placement, so
 * the piece is set down resting on z = 0 at the centre of the current plate
 * rather than left around the model's own origin.
 */
function buildActiveModelObject3MF(m) {
  let geo = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
  if (!geo.attributes || !geo.attributes.position) return null;
  if (geo === m.geometry) geo = geo.clone();
  const pos = geo.attributes.position;
  const flat = [];
  let dropped = 0;
  const triCount = Math.floor(pos.count / 3);
  for (let t = 0; t < triCount; t++) {
    const tri = [];
    let ok = true;
    for (let k = 0; k < 3; k++) {
      const i = t * 3 + k;
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) { ok = false; break; }
      tri.push(x, -z, y);
    }
    if (!ok) { dropped++; continue; }
    for (let k = 0; k < 9; k++) flat.push(tri[k]);
  }
  if (flat.length < 9) return null;

  // Rest on the plate, centred in X/Y.
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity;
  for (let i = 0; i < flat.length; i += 3) {
    if (flat[i] < minX) minX = flat[i];
    if (flat[i] > maxX) maxX = flat[i];
    if (flat[i + 1] < minY) minY = flat[i + 1];
    if (flat[i + 1] > maxY) maxY = flat[i + 1];
    if (flat[i + 2] < minZ) minZ = flat[i + 2];
  }
  const plate = getCurrentPlate();
  const dx = plate.w / 2 - (minX + maxX) / 2;
  const dy = plate.d / 2 - (minY + maxY) / 2;
  for (let i = 0; i < flat.length; i += 3) {
    flat[i] += dx;
    flat[i + 1] += dy;
    flat[i + 2] -= minZ;
  }

  // the file's own indexing only when no triangle was dropped and the geometry is the soup it was read as
  const mesh = nsoIndexForExport(flat, !dropped && !m.geometry.index ? m : null);
  // The same placement as a 12-number transform, for the scene block: model
  // space (x, y, z) -> file (x + dx, -z + dy, y - minZ), re-anchored onto the
  // geometry's own centre so inverting it lands on what addModel hands back.
  let basis = null;
  if (window.NSO3MFScene) {
    const M = [1, 0, 0, 0, 0, 1, 0, -1, 0, dx, dy, -minZ];
    const c = geometryCenter(geo);
    const t = window.NSO3MFScene.apply12(M, c.x, c.y, c.z);
    basis = M.slice(0, 9).concat([t[0], t[1], t[2]]);
  }
  return {
    name: m.name || 'piece',
    vertices: mesh.vertices,
    triangles: mesh.triangles,
    triCount: mesh.triangles.length / 3,
    dropped: dropped,
    basis: basis,
    settings: m.slicerSettings ? Object.assign({}, m.slicerSettings) : undefined
  };
}

function exportActiveModel3MF() {
  if (!window.NSO3MF || !window.NSOCoolingProfiles) {
    setStatus('3MF modules failed to load - check console', true);
    return Promise.resolve(null);
  }
  const m = typeof getActiveModel === 'function' ? getActiveModel() : null;
  if (!m || !m.geometry) {
    setStatus('Select a model in the list first (click its name), then Download selected 3MF', true);
    return Promise.resolve(null);
  }

  let object;
  try {
    object = buildActiveModelObject3MF(m);
  } catch (err) {
    console.error(err);
    setStatus('Export failed while reading the model - check console', true);
    return Promise.resolve(null);
  }
  if (!object) {
    setStatus('Export failed - mesh empty or invalid', true);
    return Promise.resolve(null);
  }

  // Same filename prompt as the STL path, so the two behave alike.
  const safe = String(m.name || 'piece').replace(/\.stl$/i, '').replace(/[\/\\?%*:|"<>]/g, '_');
  let filename = safe + '.3mf';
  try {
    const typed = window.prompt('Export as', filename);
    if (typed == null) {
      setStatus('Export cancelled');
      return Promise.resolve(null);
    }
    filename = String(typed).trim() || filename;
    if (!/\.3mf$/i.test(filename)) filename += '.3mf';
    filename = filename.replace(/[\/\\?%*:|"<>]/g, '_');
  } catch (e) {}

  const profileId = getCoolingProfileId();
  setStatus('Building 3MF...');
  const plate = getCurrentPlate();
  const sceneJson = buildModelSceneJson(m, object.basis);
  /* the piece's project settings as a slice of the plate has them (app-print.js projectSettingsNow): the filament, the calibrated values, the
     plate - the owner's one-piece export for the Unlayered slicer came out as Bambu PLA Basic's defaults (2026-12-07) */
  const proj = typeof window.nsoProjectSettingsNow === 'function' ? window.nsoProjectSettingsNow() : null;
  return window.NSO3MF.build3MF({ objects: [object], profileId, plateName: plate.name, sceneJson, template: proj ? proj.template : nsoBambuTemplateFor(),
                                  projectSettings: proj ? proj.config : undefined, coolingValues: proj ? proj.cooling : undefined })
    .then(result => {
      const blob = new Blob([result.bytes], { type: 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml' });
      downloadBlob(blob, filename);
      nsoCloseTopCard('menu-export');
      const profile = window.NSOCoolingProfiles.getProfile(result.profileId);
      setStatus(
        'Downloaded ' + filename + ' (' + object.triCount + ' tris' +
        (object.dropped ? ', skipped ' + object.dropped + ' bad' : '') +
        ') - cooling profile "' + (profile ? profile.label : result.profileId) + '" baked in'
      );
      return result;
    })
    .catch(err => {
      console.error(err);
      setStatus('3MF export failed: ' + (err && err.message ? err.message : 'unknown error'), true);
      return null;
    });
}



// ===================== Edit: square-cut / array =====================
