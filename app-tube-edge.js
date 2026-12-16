// ===================== Tube edge: the card =====================
// The geometry is nso_tube_edge.js (headless, tools/nso_tube_edge_test.js);
// this file is the card on it, in Finish -> Shape, beside Bend.
// docs/TUBE-EDGE.md.
//
// Reducer, Roll or Neck; Way Out for a Roll (In refuses: not yet); Walls
// (Both, Outside only, Bore only) for Neck; then the verb's numbers:
//   Reducer  New Ø and New bore (the new pipe's outside and bore, set apart:
//            the same change to both keeps the wall), Transition (mm along
//            the wall from the tube's Ø to the new), Run (mm of the new pipe
//            straight on, 0 for none), Profile Straight or Trumpet,
//            Keep length (cut the transition and run into the wall so the
//            tube ends where it did; the length rings then stand down the
//            tube from the end, and are dragged the same way) -
//            NSO_TubeEdge.reducer; the angles are derived, in the readout
//   Roll     Radius, Angle (90 / 180 / 270 offered, any typed up to 360)
//   Neck     Length, Δr (below 0 pinches, above 0 bulges), Profile Smooth or
//            Funnel - nso_tube_neck.js, a band anywhere along the tube
// and Set or Cancel.
//
// While the card is open:
//   - a GHOST of the result sits on the piece, drawn as Bend's is (amber,
//     0.75), from the very soup Set would commit: every change runs
//     NSO_tubeEdgeRaw and the ghost is what came back. A refusal takes the
//     ghost away and the readout says why;
//   - an amber RING marks the end being treated, drawn through the piece -
//     for Neck, two rings mark the band's two ends and a third its waist
//     (the handles, below);
//   - a click on the piece picks the end nearest the click (captured ahead
//     of select-and-drag, so the click does not move the piece). Bend's
//     "where" interaction, for an end. For Neck the click is where the band
//     is centred, along the tube.
//   - NECK HANDLES: three rings on the tube, each one a grab. The two END
//     rings are the band's length: drag one along the axis and the Length
//     changes by twice the move, the centre held. The WAIST ring is Δr: drag
//     it toward the axis to pinch, away to bulge. The BAND - anywhere between
//     the end rings - drags along the axis and moves the neck; a press on it
//     that does not travel is still the click that centres the band there.
//     Steps of 0.5 mm, 0.1 with Shift (the Length moves two steps, one per
//     end). Arrow keys: Up / Down move the band 1 mm along the axis (Up is
//     the way the axis goes up the screen), Left / Right Δr -1 / +1; Shift
//     0.1 - Rotate's rails convention. Escape puts a drag back where it
//     started, and with no drag shuts the card. Hover names the handle's
//     value in the readout. The Length / Δr fields are the readouts: the
//     handles write them and the ghost follows, as typing does. A press on a
//     handle is taken at the window, ahead of app-core and OrbitControls, so
//     no drag here ever orbits the camera.
//   - REDUCER HANDLES: four rings. At the transition's end, the OD ring on
//     the new outside and the ID ring on the new bore: drag either toward or
//     away from the axis and that is New Ø / New bore (the ring follows the
//     pointer, so 2.5 mm in is Ø −5). The T ring, outside both in that same
//     plane, drags along the axis: the Transition. The R ring at the run's
//     far end drags along the axis: the Run - shown while Run > 0; with Run
//     0, Shift + a press on the T ring pulls a run out of it (an R drag from
//     the T plane). Up / Down step the length ring last touched (T before
//     any), Left / Right the Ø ring last touched (OD before any); 1 mm, 0.1
//     with Shift. While a handle is in hand the piece carries its MEASURE:
//     a chip with the ring's Ø ("Ø33.26") or, for T and R, a dimension line
//     along the axis between the two planes and its length ("12.1 mm"); both
//     follow the handle and go on the release. Hover names the value in the
//     readout.
//   - WALLS moves Neck's handles onto the face that moves: the bore with
//     Bore only, the outside with Outside only and with Both. Hover names
//     the face (Wall, Outside, Bore).
//
// CYLINDERS (Shape → Cylinders, btn-cylinders) opens this same card in rod
// mode (state.tubeEdge.rod): Neck on a solid rod, its axis read off the rod's
// closed end - a heading in place of Verb, no Walls (a rod's one face is its
// outside), the same ghost, rings and keys. Either button takes the card over
// from the other; Set's undo type is 'rodNeckReplace'. docs/TUBE-EDGE.md,
// "Cylinders".
//
// SQUARE TUBES (the card's chk-te-square toggle, Tubes only): Reducer, Neck and
// Branch on a tube whose section is a square wall round a square bore -
// nso_square_tube.js. The same fields, read as sides (mm across the flats) and
// Δ as a change of half-side; Roll and Keep length are not offered. Squares mark
// the end, the band and the branch in place of rings (they are not handles:
// type, slide, or for a branch press and drag as Tubes → Branch). A row adds a
// new square tube to the plate to start a tree from. Undo types
// 'squareReducerReplace', 'squareNeckReplace', 'squareBranchReplace'.
// docs/TUBE-EDGE.md, "Square tubes".
//
// Set commits through the sculpt commit (undo type 'tubeEdgeReplace', or
// 'tubeNeckReplace' for a neck), so one Undo puts the whole piece back, and
// the piece re-seats on the plate the way any bake does. Several necks on one
// tube are several Sets, each its own Undo.
//
// PAINT SCOPE: WHOLE-PIECE. Per the scoping rule in docs/HANDOFF.md: the end
// face is taken out and the wall rebuilt past it, and the commit re-seats the
// whole piece, so no paint can be promised to land where it was. Any paint
// stands it down, naming the count: nsoMaskCount(m) is the whole test.

var TUBE_EDGE_GHOST_COLOR = 0xf59e0b;      // Bend's ghost
var TUBE_EDGE_RING_COLOR = 0xffc83d;       // Bend's marker frame
var TUBE_EDGE_RENDER_ORDER = 20;
var TUBE_EDGE_WAIST_COLOR = 0xff8a3d;      // the neck's waist ring, told from its two ends
var TUBE_EDGE_HOT_COLOR = 0xffffff;        // the handle under the pointer, or in hand
var TUBE_NECK_STEP_MM = 0.5;               // a drag's step (the fields' own)
var TUBE_NECK_KEY_MM = 1;                  // an arrow key
var TUBE_NECK_FINE_MM = 0.1;               // either, with Shift
var TUBE_NECK_HIT_PX = 8;                  // how near a ring the pointer must be to take it
var TUBE_NECK_SLOP_PX = 4;                 // a press on the band that travels less is a click
var TUBE_EDGE_DIM_COLOR = 0xffc83d;        // the Reducer's dimension line while a length ring is in hand

function NSO_teUI() {
  if (typeof state === 'undefined') return {};
  if (!state.tubeEdge) {
    state.tubeEdge = { open: false, modelId: null, soup: null, read: null, point: null, result: null, key: '',
                       ghost: null, ring: null, raf: 0, readVerb: '', hidPiece: null,
                       drag: null, hover: null, said: null, keyHandle: null, keyLen: null, keyDia: null,
                       dim: null, callout: null, diaFor: '', rod: false, neckMode: null };
  }
  return state.tubeEdge;
}
function NSO_teEl(id) { return (typeof document !== 'undefined') ? document.getElementById(id) : null; }
function NSO_teModel() {
  var m = (typeof getActiveModel === 'function') ? getActiveModel() : null;
  return (m && m.rawTris && m.rawAxis === 'zup') ? m : null;
}
function NSO_teMeshOf(m) {
  if (!m || typeof state === 'undefined') return null;
  var p = (state.placed || []).find(function (q) { return q && q.sourceId === m.id && q.mesh; });
  return p ? p.mesh : (state.previewMesh || null);
}
// Raw (z up) -> the piece's display frame: (x, z, -y) - centerOffset.
function NSO_teRawToDisplay(m, p) {
  var o = m.centerOffset || { x: 0, y: 0, z: 0 };
  return [p[0] - o.x, p[2] - o.y, -p[1] - o.z];
}
function NSO_teDisplayToRaw(m, d) {
  var o = m.centerOffset || { x: 0, y: 0, z: 0 };
  return [d.x + o.x, -(d.z + o.z), d.y + o.y];
}

// Keep length ticked on the Reducer's card.
function NSO_teKeepOn() { var el = NSO_teEl('chk-te-keep'); return !!(el && el.checked); }

/* The card's numbers as NSO_tubeEdgeRaw opts. */
function NSO_teOpts() {
  function num(id) { var el = NSO_teEl(id); return el && el.value !== '' ? +el.value : null; }
  function val(id, d) { var el = NSO_teEl(id); return el ? el.value : d; }
  var B = NSO_teUI(), verb = NSO_teVerb();
  // Walls (Both / Outside only / Bore only), Neck's: the card's
  // sel-te-walls when it has one, Both when it does not; a rod's one face
  // (Cylinders) is its outside
  var walls = NSO_teWallsVal();
  if (verb === 'branch') {
    // Cylinders → Branch (nso_rod_branch.js): Tip Ø blank is the same as Ø
    // Tubes → Branch is the same verb on a tube (opts.tube): a Bore Ø too
    var bo = { verb: 'branch', rod: !!B.rod, point: B.point, dia: num('inp-te-br-dia'), tipDia: num('inp-te-br-tip'),
               length: num('inp-te-br-len'), angle: num('inp-te-br-angle') };
    if (!B.rod) { bo.tube = true; bo.boreDia = num('inp-te-br-bore'); }
    return bo;
  }
  if (verb === 'neck') {
    var no = { verb: 'neck', point: B.point, length: num('inp-te-neck-length'), dr: num('inp-te-neck-dr'),
               profile: val('sel-te-neck-profile', 'smooth'), walls: walls };
    if (B.rod) no.rod = true;
    return no;
  }
  if (verb === 'reducer') {
    // Run: blank is 0 (no run); a blank Transition the engine asks for
    var ro = { verb: 'reducer', point: B.point, od2: num('inp-te-od2'), id2: num('inp-te-id2'), transitionMm: num('inp-te-trans'),
               runMm: num('inp-te-run') || 0, profile: val('sel-te-profile', 'straight') };
    // Keep length: the transition and run are cut into the wall, the tube ends where it did
    // (nso_tube_edge.js section 8). Left off the options when off, so they are what they were.
    if (NSO_teKeepOn()) ro.keepLength = true;
    return ro;
  }
  return { verb: verb, direction: val('sel-te-dir', 'out'), point: B.point, radius: num('inp-te-radius'), angle: num('inp-te-roll-angle') };
}

/* ---------------------------------------------------------------- drawing */

function NSO_teRemoveGhost() {
  var B = NSO_teUI();
  if (B.ghost) {
    if (B.ghost.parent) B.ghost.parent.remove(B.ghost);
    if (B.ghost.geometry) B.ghost.geometry.dispose();
    if (B.ghost.material) B.ghost.material.dispose();
    B.ghost = null;
  }
  // a neck's ghost hid the piece it stands in: show it again
  if (B.hidPiece) { B.hidPiece.visible = true; B.hidPiece = null; }
}
function NSO_teRemoveRing() {
  var B = NSO_teUI();
  if (B.ring) {
    if (B.ring.parent) B.ring.parent.remove(B.ring);
    B.ring.traverse(function (o) { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    B.ring = null;
  }
}
function NSO_teClear() { NSO_teRemoveGhost(); NSO_teRemoveRing(); NSO_teHideCallout(); }

// hidePiece: a neck's ghost lies inside the piece wherever it pinches, so
// while it is up the piece itself is hidden (the ghost is the whole result,
// and the band's rings mark where it changed); NSO_teRemoveGhost shows it.
function NSO_teSetGhost(m, tris, hidePiece) {
  NSO_teRemoveGhost();
  if (typeof THREE === 'undefined' || !state.scene || !tris || typeof rawResultToDisplayGeometry !== 'function') return;
  var geo = rawResultToDisplayGeometry(tris, m.centerOffset);
  var g = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    color: TUBE_EDGE_GHOST_COLOR, transparent: true, opacity: 0.75, metalness: 0.05, roughness: 0.5,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
  g.name = 'tubeEdgeGhost';
  g.userData.tubeEdgeGhost = true;
  g.userData.skipXray = true;
  g.matrixAutoUpdate = false;
  nsoHelpers.attach(state.scene, g, 'tube-edge');
  NSO_teUI().ghost = g;
  var mesh = hidePiece ? NSO_teMeshOf(m) : null;
  if (mesh && mesh.visible) { mesh.visible = false; NSO_teUI().hidPiece = mesh; }
  NSO_teFollow();
}

// The end being treated: its two circles, amber, read through the piece.
function NSO_teSetRing(m, end) {
  NSO_teRemoveRing();
  if (typeof THREE === 'undefined' || !state.scene || !end) return;
  var group = new THREE.Group();
  group.name = 'tubeEdgeRing';
  group.matrixAutoUpdate = false;
  var C = end.center, e1 = end.frame.e1, e2 = end.frame.e2;
  [end.Ro, end.Ri].forEach(function (r) {
    var pts = [];
    for (var i = 0; i < 96; i++) {
      var a = 2 * Math.PI * i / 96, c = Math.cos(a) * r, s = Math.sin(a) * r;
      pts.push(NSO_teRawToDisplay(m, [C[0] + c * e1[0] + s * e2[0], C[1] + c * e1[1] + s * e2[1], C[2] + c * e1[2] + s * e2[2]]));
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts.flat()), 3));
    var line = new THREE.LineLoop(geo, new THREE.LineBasicMaterial({ color: TUBE_EDGE_RING_COLOR, transparent: true, depthTest: false, depthWrite: false }));
    line.renderOrder = TUBE_EDGE_RENDER_ORDER; line.userData.skipXray = true; line.userData.tubeEdgeRing = true;
    line.raycast = function () {}; line.frustumCulled = false;
    group.add(line);
  });
  // the Reducer's handles: OD, ID and T at the transition's end, R at the run's
  var g = NSO_teReducerGeom(), B = NSO_teUI();
  if (g) {
    var hot = B.drag ? B.drag.handle : B.hover;
    NSO_teReducerRings(g).forEach(function (q) {
      group.add(NSO_teCircle(m, g, NSO_teAxisPoint(g, q[1]), q[2], hot === q[0] ? TUBE_EDGE_HOT_COLOR : q[3], q[0], q[3]));
    });
  }
  group.userData.center = NSO_teRawToDisplay(m, C);
  nsoHelpers.attach(state.scene, group, 'tube-edge');
  NSO_teUI().ring = group;
  NSO_teFollow();
}
// One handle circle: centre O (raw), radius rad, in the plane of g.e1 / g.e2.
function NSO_teCircle(m, g, O, rad, color, handle, baseColor) {
  var pts = [];
  for (var i = 0; i < 96; i++) {
    var ang = 2 * Math.PI * i / 96, c = Math.cos(ang) * rad, s = Math.sin(ang) * rad;
    pts.push(NSO_teRawToDisplay(m, [O[0] + c * g.e1[0] + s * g.e2[0], O[1] + c * g.e1[1] + s * g.e2[1], O[2] + c * g.e1[2] + s * g.e2[2]]));
  }
  var geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts.flat()), 3));
  var line = new THREE.LineLoop(geo, new THREE.LineBasicMaterial({ color: color, transparent: true, depthTest: false, depthWrite: false }));
  line.renderOrder = TUBE_EDGE_RENDER_ORDER; line.userData.skipXray = true; line.userData.tubeEdgeRing = true;
  line.userData.teHandle = handle; line.userData.teColor = baseColor;
  line.raycast = function () {}; line.frustumCulled = false;
  return line;
}

/* The neck as the handles see it, from the read and the card - not from the
   last result, so the rings stay up (and can be dragged back) through a
   refusal: the axis, the centre h0 (mm along the axis from the end it was
   read off; B.point projected, else the middle), the band's ends ha / hb,
   the wall's outside radius there and the waist's (Ro + Δr). Null when there
   is no tube read or no Length to draw. */
function NSO_teNeckGeom() {
  var B = NSO_teUI(), m = NSO_teModel();
  if (!m || !B.read || !B.read.ok || B.readVerb !== 'neck' || NSO_teVerb() !== 'neck') return null;
  var tb = B.read.tube, C = tb.center, a = tb.axis;
  var NL = NSO_teEl('inp-te-neck-length'), ND = NSO_teEl('inp-te-neck-dr');
  var L = NL ? +NL.value : NaN, dr = ND && ND.value !== '' ? +ND.value : 0;
  if (!(L > 0) || !isFinite(L)) return null;
  if (!isFinite(dr)) dr = 0;
  var h0 = (tb.hMin + tb.hMax) / 2, walls = NSO_teWallsVal(), atEnd = null;
  if (B.point) h0 = (B.point[0] - C[0]) * a[0] + (B.point[1] - C[1]) * a[1] + (B.point[2] - C[2]) * a[2];
  // one face: a band that reaches an end is laid from it, Length in (the
  // engine's socket / spigot, nso_tube_neck.js) - and drawn there
  if (walls !== 'both' && L < tb.lengthMm && h0 >= tb.hMin - 1e-4 && h0 <= tb.hMax + 1e-4 && (h0 + L / 2 >= tb.hMax - 1e-6 || h0 - L / 2 <= tb.hMin + 1e-6)) {
    atEnd = h0 + L / 2 >= tb.hMax - 1e-6 ? 'top' : 'bottom';
    h0 = atEnd === 'top' ? tb.hMax - L / 2 : tb.hMin + L / 2;
  }
  // the band's own radii once a preview has read them there, else the end's
  var bd = B.result && B.result.band && B.result.band.Ro != null ? B.result.band : null;
  var Ro = bd ? bd.Ro : tb.endRo, Ri = bd ? bd.Ri : tb.endRi;
  // the handles sit on the face that moves: the bore with Bore only, else the outside
  var Rf = walls === 'bore' ? Ri : Ro;
  return { kind: 'neck', m: m, tube: tb, C: C, a: a, e1: tb.frame.e1, e2: tb.frame.e2, h0: h0, L: L, dr: dr, walls: walls, atEnd: atEnd,
           ha: h0 - L / 2, hb: h0 + L / 2, Ro: Ro, Ri: Ri, Rf: Rf, Rw: Math.max(0.05, Rf + dr) };
}
function NSO_teWallsVal() {
  if (NSO_teUI().rod) return 'outside';
  var el = NSO_teEl('sel-te-walls'); return el && el.value ? el.value : 'both';
}

/* The Reducer as its handles see it, from the read end and the card (so the
   rings stay up through a refusal): New Ø / New bore (the tube's own when
   blank), the Transition T and the Run (0 when blank). Each face ends at u0 +
   T along the wall at its target radius - the engine's construction
   (nso_tube_edge.js, the reducer's direct section) - at heights hO / hI along
   the end's outward axis; hT is the transition's end plane (the higher), hR
   the run's far end. The length rings sit outside both the tube and the new
   outside, at Rlen. Null with no end read. */
function NSO_teReducerGeom() {
  var B = NSO_teUI(), m = NSO_teModel();
  if (!m || !B.read || !B.read.ok || !B.read.end || B.readVerb !== 'end' || NSO_teVerb() !== 'reducer') return null;
  var end = B.read.end, keep = NSO_teKeepOn();
  function num(id, d) { var el = NSO_teEl(id), v = el && el.value !== '' ? +el.value : NaN; return isFinite(v) ? v : d; }
  var od2 = num('inp-te-od2', 2 * end.Ro), id2 = num('inp-te-id2', 2 * end.Ri), T = Math.max(0, num('inp-te-trans', 0)), run = Math.max(0, num('inp-te-run', 0));
  var lean = end.leanDeg * Math.PI / 180, c = Math.cos(lean), sn = Math.sin(lean), u0 = Math.max(0, -end.rimMm * sn);
  function hAt(r) { var v = (r - end.Ro - (u0 + T) * sn) / c; return -v * sn + (u0 + T) * c; }
  var rO = Math.max(0.05, od2 / 2), rI = Math.max(0.05, id2 / 2), hO = hAt(rO), hI = hAt(rI), hT = Math.max(hO, hI), rMax = Math.max(end.Ro, rO);
  var hR = hT + run, dimT = [0, hT], dimR = [hT, hR];
  if (keep) {
    // KEEP LENGTH lays the section down the tube from the end (nso_tube_edge.js, section 8), the
    // wall square to the axis: the Ø rings stand on the end ring itself (the new Ø is there), the
    // R ring a Run down, the T ring a Transition below that - where the tube's own Ø resumes.
    // Heights are along the outward axis, so they are negative.
    hO = 0; hI = 0; hR = -run; hT = -(run + T); dimR = [0, hR]; dimT = [hR, hT];
  }
  return { kind: 'reducer', m: m, end: end, C: end.center, a: end.axis, e1: end.frame.e1, e2: end.frame.e2, keep: keep,
           od2: od2, id2: id2, T: T, run: run, rO: rO, rI: rI, hO: hO, hI: hI, hT: hT, hR: hR, dimT: dimT, dimR: dimR,
           Rlen: rMax + Math.max(2, 0.12 * rMax) };
}
// The R ring is up while there is a run, or while it is in hand (a drag
// down to 0 keeps hold of it until the release). With Keep length it is always
// up: at Run 0 it stands on the end, outside the Ø rings, ready to be pulled
// down the tube (there is no Shift + T to pull one out of the T ring there).
function NSO_teRunShown(g) {
  var B = NSO_teUI();
  return !!g && g.kind === 'reducer' && (g.keep || g.run > 0 || !!(B.drag && B.drag.handle === 'r'));
}
// Which way a length ring's drag along the axis changes its length: outward (+1) lengthens a
// plain Reducer's Transition and Run, which stand out past the end; with Keep length they run
// down the tube, so inward (-1) does.
function NSO_teLenSign(g) { return g && g.keep ? -1 : 1; }
// The Reducer's rings: [handle, height, radius, colour] - the Ø rings in the
// waist's orange, the length rings in the end ring's amber.
function NSO_teReducerRings(g) {
  var q = [['od', g.hO, g.rO, TUBE_EDGE_WAIST_COLOR], ['id', g.hI, g.rI, TUBE_EDGE_WAIST_COLOR], ['t', g.hT, g.Rlen, TUBE_EDGE_RING_COLOR]];
  if (NSO_teRunShown(g)) q.push(['r', g.hR, g.Rlen, TUBE_EDGE_RING_COLOR]);
  return q;
}
// The handles' geometry, whichever verb has them.
function NSO_teGeom() { return NSO_teNeckGeom() || NSO_teReducerGeom(); }
function NSO_teAxisPoint(g, h) { return [g.C[0] + h * g.a[0], g.C[1] + h * g.a[1], g.C[2] + h * g.a[2]]; }

// The neck's handles: the outside circle at each end of the band ('a' the
// lower end along the axis, 'b' the upper) and the waist's ('waist').
function NSO_teSetNeckRings(m) {
  NSO_teRemoveRing();
  var g = NSO_teNeckGeom();
  if (typeof THREE === 'undefined' || !state.scene || !g) return;
  var B = NSO_teUI(), hot = B.drag ? B.drag.handle : B.hover;
  var group = new THREE.Group();
  group.name = 'tubeEdgeRing';
  group.matrixAutoUpdate = false;
  [['a', g.ha, g.Rf, TUBE_EDGE_RING_COLOR], ['b', g.hb, g.Rf, TUBE_EDGE_RING_COLOR], ['waist', g.h0, g.Rw, TUBE_EDGE_WAIST_COLOR]].forEach(function (q) {
    var pts = [], O = NSO_teAxisPoint(g, q[1]), rad = q[2], e1 = g.e1, e2 = g.e2;
    for (var i = 0; i < 96; i++) {
      var ang = 2 * Math.PI * i / 96, c = Math.cos(ang) * rad, s = Math.sin(ang) * rad;
      pts.push(NSO_teRawToDisplay(m, [O[0] + c * e1[0] + s * e2[0], O[1] + c * e1[1] + s * e2[1], O[2] + c * e1[2] + s * e2[2]]));
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts.flat()), 3));
    var line = new THREE.LineLoop(geo, new THREE.LineBasicMaterial({ color: hot === q[0] ? TUBE_EDGE_HOT_COLOR : q[3], transparent: true, depthTest: false, depthWrite: false }));
    line.renderOrder = TUBE_EDGE_RENDER_ORDER; line.userData.skipXray = true; line.userData.tubeEdgeRing = true;
    line.userData.teHandle = q[0]; line.userData.teColor = q[3];
    line.raycast = function () {}; line.frustumCulled = false;
    group.add(line);
  });
  group.userData.center = NSO_teRawToDisplay(m, NSO_teAxisPoint(g, g.h0));
  group.userData.band = [g.ha, g.hb];
  group.userData.waist = { h: g.h0, r: g.Rw };
  state.scene.add(group);
  B.ring = group;
  NSO_teFollow();
}
// Light the handle under the pointer (or in hand), the others their own colour.
function NSO_teLight(handle) {
  var B = NSO_teUI();
  if (!B.ring) return;
  B.ring.children.forEach(function (o) {
    if (o.userData.teHandle) o.material.color.setHex(o.userData.teHandle === handle ? TUBE_EDGE_HOT_COLOR : o.userData.teColor);
  });
}

/* ------------------------------------------------------- the neck handles */

// The pointer's ray in the piece's raw frame: { o, d }, d a unit vector.
function NSO_teRawRay(m, clientX, clientY) {
  var mesh = NSO_teMeshOf(m);
  if (!mesh || !state.raycaster || !state.camera || !state.renderer) return null;
  setPointerFromEvent({ clientX: clientX, clientY: clientY });
  state.raycaster.setFromCamera(state.pointer, state.camera);
  mesh.updateMatrixWorld(true);
  var inv = new THREE.Matrix4().copy(mesh.matrixWorld).invert();
  var o = state.raycaster.ray.origin.clone().applyMatrix4(inv);
  var p = state.raycaster.ray.origin.clone().add(state.raycaster.ray.direction).applyMatrix4(inv).sub(o);
  var O = NSO_teDisplayToRaw(m, o), d = [p.x, -p.z, p.y], n = Math.hypot(d[0], d[1], d[2]);
  return n > 0 ? { o: O, d: [d[0] / n, d[1] / n, d[2] / n] } : null;
}
// A raw point on the screen, in client pixels.
function NSO_teScreen(m, raw) {
  var mesh = NSO_teMeshOf(m);
  var v = new THREE.Vector3().fromArray(NSO_teRawToDisplay(m, raw)).applyMatrix4(mesh.matrixWorld).project(state.camera);
  var r = state.renderer.domElement.getBoundingClientRect();
  return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height, z: v.z };
}

/* What is under the pointer: the nearest ring within TUBE_NECK_HIT_PX on
   screen (Neck's 'a', 'b', 'waist'; the Reducer's 'od', 'id', 't' and, with
   a Run, 'r' - the first listed wins a tie), else for a neck 'band'
   when the ray meets the tube between the end rings, else null.
   NSO_teNeckHitAt also gives the raw point taken hold of (on the ring, or
   where the ray meets the tube). */
function NSO_teNeckHit(clientX, clientY) { var h = NSO_teNeckHitAt(clientX, clientY); return h ? h.handle : null; }
function NSO_teNeckHitAt(clientX, clientY) {
  var B = NSO_teUI(), g = NSO_teGeom();
  if (!g || !B.ring || !NSO_teMeshOf(g.m)) return null;
  var best = null, bd = TUBE_NECK_HIT_PX;
  var rings = g.kind === 'reducer' ? NSO_teReducerRings(g) : [['a', g.ha, g.Rf], ['b', g.hb, g.Rf], ['waist', g.h0, g.Rw]];
  rings.forEach(function (q) {
    var O = NSO_teAxisPoint(g, q[1]), prev = null, prevRaw = null;
    for (var i = 0; i <= 48; i++) {
      var ang = 2 * Math.PI * i / 48, c = Math.cos(ang) * q[2], s = Math.sin(ang) * q[2];
      var raw = [O[0] + c * g.e1[0] + s * g.e2[0], O[1] + c * g.e1[1] + s * g.e2[1], O[2] + c * g.e1[2] + s * g.e2[2]];
      var P = NSO_teScreen(g.m, raw);
      if (prev && P.z < 1 && prev.z < 1) {
        var ex = P.x - prev.x, ey = P.y - prev.y, L2 = ex * ex + ey * ey;
        var t = L2 > 0 ? Math.max(0, Math.min(1, ((clientX - prev.x) * ex + (clientY - prev.y) * ey) / L2)) : 0;
        var d = Math.hypot(clientX - prev.x - t * ex, clientY - prev.y - t * ey);
        // the waist wins a tie: at Δr 0 it is the one ring inside the band
        if (d < bd || (d <= bd && q[0] === 'waist')) {
          bd = d;
          best = { handle: q[0], at: [prevRaw[0] + t * (raw[0] - prevRaw[0]), prevRaw[1] + t * (raw[1] - prevRaw[1]), prevRaw[2] + t * (raw[2] - prevRaw[2])] };
        }
      }
      prev = P; prevRaw = raw;
    }
  });
  if (best || g.kind === 'reducer') return best;
  // the band: the ray against the cylinder the tube's outside makes there
  var ray = NSO_teRawRay(g.m, clientX, clientY);
  if (!ray) return null;
  var R = Math.max(g.Ro, g.Rw), a = g.a, w = [ray.o[0] - g.C[0], ray.o[1] - g.C[1], ray.o[2] - g.C[2]];
  var da = ray.d[0] * a[0] + ray.d[1] * a[1] + ray.d[2] * a[2], wa = w[0] * a[0] + w[1] * a[1] + w[2] * a[2];
  var dp = [ray.d[0] - da * a[0], ray.d[1] - da * a[1], ray.d[2] - da * a[2]], wp = [w[0] - wa * a[0], w[1] - wa * a[1], w[2] - wa * a[2]];
  var A = dp[0] * dp[0] + dp[1] * dp[1] + dp[2] * dp[2], Bq = 2 * (dp[0] * wp[0] + dp[1] * wp[1] + dp[2] * wp[2]);
  var Cq = wp[0] * wp[0] + wp[1] * wp[1] + wp[2] * wp[2] - R * R, disc = Bq * Bq - 4 * A * Cq;
  if (!(A > 1e-12) || disc < 0) return null;
  var t0 = (-Bq - Math.sqrt(disc)) / (2 * A);
  if (!(t0 > 0)) return null;
  var h = wa + t0 * da;
  if (!(h >= g.ha && h <= g.hb)) return null;
  return { handle: 'band', at: [ray.o[0] + t0 * ray.d[0], ray.o[1] + t0 * ray.d[1], ray.o[2] + t0 * ray.d[2]] };
}

/* The plane a drag is read on: it holds the axis's direction and faces the
   camera as near as such a plane can. On it, a pointer is h (mm along the
   axis) and s (mm out from the axis line). The band and the end rings are
   read on the plane through the point taken hold of, so that point stays
   under the pointer as it slides; the waist on the plane through the axis
   itself, so "toward the axis" is toward the axis as it is seen, from
   anywhere on the ring. */
function NSO_teDragPlane(g, ray, through, ringH) {
  var a = g.a, da = ray.d[0] * a[0] + ray.d[1] * a[1] + ray.d[2] * a[2];
  // A radial ring (Ø rings, the waist) seen steeply - from above, down the axis - is read on its OWN
  // plane, square to the axis at the ring's height: there the pointer is the radius directly. The
  // plane through the axis that faces the camera lies edge-on to a steep view (a 3 mm drag read as 1.5
  // at 75°, and nothing at all straight down), and the ring's plane is at its best exactly then.
  if (ringH != null && Math.abs(da) >= TUBE_RING_PLANE_COS) {
    return { O: NSO_teAxisPoint(g, ringH), C: g.C, a: a, n: a };
  }
  var n = [ray.d[0] - da * a[0], ray.d[1] - da * a[1], ray.d[2] - da * a[2]], L = Math.hypot(n[0], n[1], n[2]);
  if (!(L > 1e-6)) return null;                     // looking straight down the axis
  return { O: through || g.C, C: g.C, a: a, n: [n[0] / L, n[1] / L, n[2] / L] };
}
// Past this (the camera's ray against the axis: cos 45°), a radial ring is read on its own plane.
var TUBE_RING_PLANE_COS = Math.SQRT1_2;
function NSO_teOnPlane(pl, ray) {
  var dn = ray.d[0] * pl.n[0] + ray.d[1] * pl.n[1] + ray.d[2] * pl.n[2];
  if (Math.abs(dn) < 1e-9) return null;
  var t = ((pl.O[0] - ray.o[0]) * pl.n[0] + (pl.O[1] - ray.o[1]) * pl.n[1] + (pl.O[2] - ray.o[2]) * pl.n[2]) / dn;
  var v = [ray.o[0] + t * ray.d[0] - pl.C[0], ray.o[1] + t * ray.d[1] - pl.C[1], ray.o[2] + t * ray.d[2] - pl.C[2]];
  var h = v[0] * pl.a[0] + v[1] * pl.a[1] + v[2] * pl.a[2];
  return { h: h, s: Math.hypot(v[0] - h * pl.a[0], v[1] - h * pl.a[1], v[2] - h * pl.a[2]) };
}

function NSO_teFmtMm(v) {
  var r = Math.round(v * 100) / 100;
  return Math.abs(r * 10 - Math.round(r * 10)) < 1e-6 ? r.toFixed(1) : r.toFixed(2);
}
function NSO_teSigned(v) { var s = NSO_teFmtMm(Math.abs(v)); return (v > 0 ? '+' : v < 0 ? '−' : '') + s; }
// A handle's value, in words: what hover and a drag put in the readout.
var NSO_TE_FACE_WORDS = { both: 'Wall', outside: 'Outside', bore: 'Bore' };
function NSO_teHandleText(handle) {
  var g = NSO_teGeom();
  if (!g) return '';
  // the face the handle moves, first: "Bore Δr +3.0 mm"
  var face = NSO_TE_FACE_WORDS[g.walls] || 'Wall';
  if (handle === 'od') return 'New Ø' + g.od2.toFixed(2) + ' mm';
  if (handle === 'id') return 'New bore Ø' + g.id2.toFixed(2) + ' mm';
  if (handle === 't') return 'Transition ' + NSO_teFmtMm(g.T) + ' mm';
  if (handle === 'r') return 'Run ' + NSO_teFmtMm(g.run) + ' mm';
  if (handle === 'waist') return face + ' Δr ' + NSO_teSigned(g.dr) + ' mm';
  if (handle === 'band') return 'Centre ' + NSO_teFmtMm(Math.max(0, -g.h0)) + ' mm in';
  return 'Length ' + NSO_teFmtMm(g.L) + ' mm';
}
// The readout with a handle's value in front of what the preview said.
function NSO_teSayHandle(handle) {
  var B = NSO_teUI(), last = B.said || { text: '—', bad: false }, t = NSO_teHandleText(handle);
  var el = NSO_teEl('te-readout');
  if (el) { el.textContent = t ? t + ' · ' + last.text : last.text; el.classList.toggle('is-bad', !!last.bad); }
}

/* Set the neck to { h0, L, dr } (any left out stay): the band's centre goes
   in B.point (on the axis), the numbers in the fields - the fields are the
   readouts - and the preview runs, as it does for typing. The band is kept on
   the tube: the centre and the Length stop where an end ring meets an end. */
function NSO_teNeckSet(v) {
  var B = NSO_teUI(), g = NSO_teNeckGeom();
  if (!g) return false;
  var tb = g.tube, L = v.L != null ? v.L : g.L, h0 = v.h0 != null ? v.h0 : g.h0, dr = v.dr != null ? v.dr : g.dr;
  L = Math.max(TUBE_NECK_FINE_MM, L);
  if (g.atEnd && v.L != null && v.h0 == null) {
    // a step at an end grows and shrinks from that end, which stays put
    L = Math.min(L, tb.lengthMm - TUBE_NECK_FINE_MM);
    h0 = g.atEnd === 'top' ? tb.hMax - L / 2 : tb.hMin + L / 2;
  } else if (L <= tb.lengthMm) {
    if (v.h0 != null) h0 = Math.min(tb.hMax - L / 2, Math.max(tb.hMin + L / 2, h0));
    else if (v.L != null) L = Math.min(L, 2 * Math.min(h0 - tb.hMin, tb.hMax - h0));
  }
  dr = Math.max(-g.Rf, dr);
  B.point = NSO_teAxisPoint(g, h0);
  var NL = NSO_teEl('inp-te-neck-length'), ND = NSO_teEl('inp-te-neck-dr');
  if (NL && v.L != null) NL.value = NSO_teFmtMm(L);
  if (ND && v.dr != null) ND.value = NSO_teFmtMm(dr);
  NSO_tePreview();
  return true;
}
/* Set the Reducer to { od2, id2, T, run } (any left out stays): the numbers
   in their fields - the fields are the readouts - Ø to the hundredth, the
   lengths 0 at the least. The preview runs, as for typing. */
function NSO_teReducerSet(v) {
  if (!NSO_teReducerGeom()) return false;
  [['od2', 'inp-te-od2'], ['id2', 'inp-te-id2'], ['T', 'inp-te-trans'], ['run', 'inp-te-run']].forEach(function (q) {
    var el = NSO_teEl(q[1]);
    if (v[q[0]] == null || !el) return;
    var x = Math.round(v[q[0]] * 100) / 100;
    el.value = q[0] === 'od2' || q[0] === 'id2' ? x.toFixed(2) : NSO_teFmtMm(Math.max(0, x));
  });
  NSO_tePreview();
  return true;
}
// Snap a move to its step: whole steps of the move, so a centre the click put
// off the grid keeps its fraction.
function NSO_teSnap(d, fine) { var st = fine ? TUBE_NECK_FINE_MM : TUBE_NECK_STEP_MM; return Math.round(d / st) * st; }

// Which way Up goes along the axis: +1 when the axis runs up the screen.
function NSO_teUpSign(g, h) {
  if (h == null) h = g.h0;
  var p = NSO_teScreen(g.m, NSO_teAxisPoint(g, h)), q = NSO_teScreen(g.m, NSO_teAxisPoint(g, h + 1));
  if (Math.abs(q.y - p.y) > 1e-3) return q.y < p.y ? 1 : -1;
  var up = NSO_teRawToDisplay(g.m, [g.C[0] + g.a[0], g.C[1] + g.a[1], g.C[2] + g.a[2]])[1] - NSO_teRawToDisplay(g.m, g.C)[1];
  return up >= 0 ? 1 : -1;
}
// One arrow key: 'up' / 'down' move the band (the Reducer: the length ring
// last under the pointer or in hand, T before any; R only while it is up),
// 'left' / 'right' Δr (the Reducer: the Ø ring last touched, OD before any).
function NSO_teNeckKey(key, fine) {
  var g = NSO_teGeom(), B = NSO_teUI();
  if (!g) return false;
  var st = fine ? TUBE_NECK_FINE_MM : TUBE_NECK_KEY_MM;
  if (g.kind === 'reducer') {
    var up = (key === 'up' ? 1 : -1) * NSO_teUpSign(g, g.hT) * NSO_teLenSign(g) * st, v = {}, h;
    if (key === 'left' || key === 'right') {
      h = B.keyDia === 'id' ? 'id' : 'od';
      v[h + '2'] = g[h + '2'] + (key === 'right' ? st : -st);
    } else if (B.keyLen === 'r' && NSO_teRunShown(g)) { h = 'r'; v.run = g.run + up; }
    else { h = 't'; v.T = g.T + up; }
    NSO_teReducerSet(v);
    NSO_teSayHandle(h);
    return true;
  }
  if (key === 'left' || key === 'right') {
    NSO_teNeckSet({ dr: Math.round((g.dr + (key === 'right' ? st : -st)) * 100) / 100 });
    NSO_teSayHandle('waist');
  } else {
    NSO_teNeckSet({ h0: g.h0 + (key === 'up' ? 1 : -1) * NSO_teUpSign(g) * st });
    NSO_teSayHandle('band');
  }
  return true;
}

/* The cursor over a handle: a resize along the axis as it lies on screen for
   an end ring, across it for the waist, a hand for the band. */
var NSO_TE_CURSORS = ['te-cur-ew', 'te-cur-nwse', 'te-cur-ns', 'te-cur-nesw', 'te-cur-grab', 'te-cur-grabbing'];
function NSO_teCursor(handle, grabbing) {
  var cv = state.renderer && state.renderer.domElement;
  if (!cv) return;
  NSO_TE_CURSORS.forEach(function (c) { cv.classList.remove(c); });
  var g = handle ? NSO_teGeom() : null;
  if (!g) return;
  if (handle === 'band') { cv.classList.add(grabbing ? 'te-cur-grabbing' : 'te-cur-grab'); return; }
  var h0 = g.kind === 'reducer' ? g.hT : g.h0;
  var p = NSO_teScreen(g.m, NSO_teAxisPoint(g, h0)), q = NSO_teScreen(g.m, NSO_teAxisPoint(g, h0 + 1));
  var ang = Math.atan2(-(q.y - p.y), q.x - p.x) * 180 / Math.PI + (handle === 'waist' || handle === 'od' || handle === 'id' ? 90 : 0);
  var k = ((Math.round(ang / 45) % 4) + 4) % 4;      // 0 ew, 1 nesw, 2 ns, 3 nwse (screen y up)
  cv.classList.add(['te-cur-ew', 'te-cur-nesw', 'te-cur-ns', 'te-cur-nwse'][k]);
}
function NSO_teHover(handle) {
  var B = NSO_teUI();
  if (B.hover === handle) return;
  B.hover = handle;
  NSO_teTouch(handle);                       // what the arrows step next
  NSO_teLight(handle);
  NSO_teCursor(handle, false);
  if (handle) NSO_teSayHandle(handle);
  else if (B.said) NSO_teReadout(B.said.text, B.said.bad);
}

/* A drag. Begun on a press on a handle; the plane it is read on is fixed at
   the press (the camera does not move during it). The band's press is a
   click until it travels TUBE_NECK_SLOP_PX. */
// The fields a drag writes, so Escape can put them back as they were.
var NSO_TE_DRAG_FIELDS = ['inp-te-neck-length', 'inp-te-neck-dr', 'inp-te-od2', 'inp-te-id2', 'inp-te-trans', 'inp-te-run'];
// The handle touched last, by kind: what Up / Down (a length ring) and Left /
// Right (a Ø ring) step next.
function NSO_teTouch(handle) {
  var B = NSO_teUI();
  if (!handle) return;
  B.keyHandle = handle;
  if (handle === 't' || handle === 'r') B.keyLen = handle;
  if (handle === 'od' || handle === 'id') B.keyDia = handle;
}
function NSO_teDragBegin(hit, ev) {
  var B = NSO_teUI(), g = NSO_teGeom(), ray = g && NSO_teRawRay(g.m, ev.clientX, ev.clientY), handle = hit.handle;
  // with no run, Shift + the T ring pulls one out of it: an R drag from the T plane
  if (handle === 't' && ev.shiftKey && g && g.kind === 'reducer' && !(g.run > 0) && !g.keep) handle = 'r';
  // the waist and the Ø rings are read on the plane through the axis ("toward the axis")
  var radial = handle === 'waist' || handle === 'od' || handle === 'id';
  var ringH = handle === 'od' ? g.hO : handle === 'id' ? g.hI : handle === 'waist' ? g.h0 : null;
  var pl = ray && NSO_teDragPlane(g, ray, radial ? null : hit.at, radial ? ringH : null), at = pl && NSO_teOnPlane(pl, ray);
  if (!at) return false;
  var fields = {};
  NSO_TE_DRAG_FIELDS.forEach(function (id) { var el = NSO_teEl(id); if (el) fields[id] = el.value; });
  B.drag = { handle: handle, x0: ev.clientX, y0: ev.clientY, moved: handle !== 'band', plane: pl, at0: at,
             h0: g.h0, L: g.L, dr: g.dr, od2: g.od2, id2: g.id2, T: g.T, run: g.run, side: NSO_teSide(g, hit.at),
             undo: { point: B.point ? B.point.slice() : null, fields: fields } };
  NSO_teTouch(handle);
  if (state.controls) state.controls.enabled = false;
  NSO_teLight(handle);
  NSO_teCursor(handle, true);
  NSO_teSayHandle(handle);
  NSO_teShowCallout();
  return true;
}
function NSO_teDragMove(ev) {
  var B = NSO_teUI(), D = B.drag, g = NSO_teGeom();
  if (!D || !g) return;
  if (!D.moved) {
    if (Math.hypot(ev.clientX - D.x0, ev.clientY - D.y0) < TUBE_NECK_SLOP_PX) return;
    D.moved = true;
  }
  var ray = NSO_teRawRay(g.m, ev.clientX, ev.clientY), at = ray && NSO_teOnPlane(D.plane, ray);
  if (!at) return;
  var fine = !!ev.shiftKey, dh = NSO_teSnap(at.h - D.at0.h, fine) * NSO_teLenSign(g), v;
  // the Reducer's: a Ø ring follows the pointer, so its Ø moves twice the radius
  if (D.handle === 'od') v = { od2: D.od2 + NSO_teSnap(2 * (at.s - D.at0.s), fine) };
  else if (D.handle === 'id') v = { id2: D.id2 + NSO_teSnap(2 * (at.s - D.at0.s), fine) };
  else if (D.handle === 't') v = { T: Math.max(0, D.T + dh) };
  else if (D.handle === 'r') v = { run: Math.max(0, D.run + dh) };       // the run's far end: along the axis only
  else if (D.handle === 'band') v = { h0: D.h0 + dh };
  // a step at an end: the ring off the end moves its own end, the end's stays
  else if (g.atEnd && (D.handle === 'a' || D.handle === 'b')) {
    var free = g.atEnd === 'top' ? 'a' : 'b';
    v = { L: D.handle === free ? D.L + (free === 'a' ? -dh : dh) : D.L };
  }
  else if (D.handle === 'a') v = { L: D.L - 2 * dh };
  else if (D.handle === 'b') v = { L: D.L + 2 * dh };
  else v = { dr: Math.round((D.dr + NSO_teSnap(at.s - D.at0.s, fine)) * 100) / 100 };
  var key = JSON.stringify(v);
  if (key !== D.last) { D.last = key; if (g.kind === 'reducer') NSO_teReducerSet(v); else NSO_teNeckSet(v); }
  NSO_teSayHandle(D.handle);
  NSO_teShowCallout();
}
// End a drag: kept (a release), or put back where it began (Escape, or the
// card going away). A band press that never travelled is the placing click.
function NSO_teDragEnd(keep, ev) {
  var B = NSO_teUI(), D = B.drag;
  if (!D) return;
  B.drag = null;
  if (state.controls) state.controls.enabled = true;
  if (!keep && D.moved) {
    B.point = D.undo.point;
    Object.keys(D.undo.fields).forEach(function (id) { var el = NSO_teEl(id); if (el) el.value = D.undo.fields[id]; });
    NSO_tePreview();
  } else if (keep && !D.moved && ev) {
    NSO_tePlaceAt(D.x0, D.y0);
  }
  // the measure goes with the release; the R ring let go of at Run 0 goes too
  NSO_teHideCallout();
  var m = NSO_teModel();
  if (D.handle === 'r' && m && B.read && B.read.ok && B.read.end) NSO_teSetRing(m, B.read.end);
  B.hover = null;
  NSO_teLight(null);
  NSO_teCursor(null);
  if (B.said) NSO_teReadout(B.said.text, B.said.bad);
}

// The click that places the neck (or picks an end): the point on the piece
// under (x, y). False when the click misses the piece.
function NSO_tePlaceAt(clientX, clientY) {
  var B = NSO_teUI(), m = NSO_teModel(), mesh = m && NSO_teMeshOf(m);
  if (!mesh) return false;
  setPointerFromEvent({ clientX: clientX, clientY: clientY });
  state.raycaster.setFromCamera(state.pointer, state.camera);
  var hits = state.raycaster.intersectObject(mesh, false);
  if (!hits.length) return false;
  mesh.updateMatrixWorld(true);
  var local = hits[0].point.clone().applyMatrix4(new THREE.Matrix4().copy(mesh.matrixWorld).invert());
  B.point = NSO_teDisplayToRaw(m, local);
  if (NSO_teVerb() === 'neck' && B.read && B.read.ok && B.readVerb === 'neck') NSO_tePreview(); else NSO_teLoad();
  return true;
}

function NSO_teFollow() {
  var B = NSO_teUI(), m = NSO_teModel(), mesh = m && NSO_teMeshOf(m);
  if (!mesh) return;
  mesh.updateMatrixWorld(true);
  [B.ghost, B.ring, B.dim].forEach(function (o) {
    if (!o) return;
    o.matrix.copy(mesh.matrixWorld);
    o.matrixWorldNeedsUpdate = true;
  });
  if (B.callout && !B.callout.hidden) NSO_tePlaceCallout();
}

/* ------------------------------------------- the Reducer's on-piece measure */

// The unit radial direction (raw) at a point near the axis: which side of the
// tube a handle was taken hold of, so its measure is drawn there.
function NSO_teSide(g, p) {
  if (!p) return g.e1;
  var w = [p[0] - g.C[0], p[1] - g.C[1], p[2] - g.C[2]], h = w[0] * g.a[0] + w[1] * g.a[1] + w[2] * g.a[2];
  var e = [w[0] - h * g.a[0], w[1] - h * g.a[1], w[2] - h * g.a[2]], L = Math.hypot(e[0], e[1], e[2]);
  return L > 1e-9 ? [e[0] / L, e[1] / L, e[2] / L] : g.e1;
}
function NSO_teAt(g, h, r, dir) { var O = NSO_teAxisPoint(g, h); return [O[0] + r * dir[0], O[1] + r * dir[1], O[2] + r * dir[2]]; }
/* While a Reducer handle is in hand: MEASURE's chip (.measure-label) on the
   piece - the ring's Ø on the OD / ID ring where it was taken hold of, or for
   T and R a dimension line along the axis between the two planes (the end's
   and the transition's end; that and the run's end), ticked at both, its
   length on the chip at its middle. Drawn from the handles' own geometry,
   so it follows the handle; NSO_teHideCallout takes it away. */
function NSO_teShowCallout() {
  var B = NSO_teUI(), D = B.drag, g = NSO_teReducerGeom(), m = g && g.m;
  if (!D || !g || typeof THREE === 'undefined' || !state.scene || typeof document === 'undefined') { NSO_teHideCallout(); return; }
  var dir = D.side || g.e1, text, anchor, from = null, to = null, R = g.Rlen + Math.max(1, 0.06 * g.Rlen);
  if (D.handle === 'od' || D.handle === 'id') {
    var od = D.handle === 'od';
    text = 'Ø' + (od ? g.od2 : g.id2).toFixed(2);
    anchor = NSO_teAt(g, od ? g.hO : g.hI, od ? g.rO : g.rI, dir);
  } else if (D.handle === 't' || D.handle === 'r') {
    from = (D.handle === 't' ? g.dimT : g.dimR)[0]; to = (D.handle === 't' ? g.dimT : g.dimR)[1];
    text = NSO_teFmtMm(D.handle === 't' ? g.T : g.run) + ' mm';
    anchor = NSO_teAt(g, (from + to) / 2, R, dir);
  } else { NSO_teHideCallout(); return; }
  // the dimension line: along the axis at R, ticks reaching in to the length rings
  if (B.dim) { if (B.dim.parent) B.dim.parent.remove(B.dim); B.dim.geometry.dispose(); B.dim.material.dispose(); B.dim = null; }
  if (from != null) {
    var tick = R - g.Rlen, pts = [NSO_teAt(g, from, R, dir), NSO_teAt(g, to, R, dir),
                                  NSO_teAt(g, from, R - tick, dir), NSO_teAt(g, from, R + tick, dir),
                                  NSO_teAt(g, to, R - tick, dir), NSO_teAt(g, to, R + tick, dir)].map(function (p) { return NSO_teRawToDisplay(m, p); });
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts.flat()), 3));
    var line = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: TUBE_EDGE_DIM_COLOR, transparent: true, depthTest: false, depthWrite: false }));
    line.name = 'tubeEdgeDim'; line.renderOrder = TUBE_EDGE_RENDER_ORDER; line.userData.skipXray = true;
    line.userData.teDim = D.handle; line.userData.from = from; line.userData.to = to;
    line.raycast = function () {}; line.frustumCulled = false; line.matrixAutoUpdate = false;
    nsoHelpers.attach(state.scene, line, 'tube-edge');
    B.dim = line;
  }
  var chip = B.callout;
  if (!chip || !chip.isConnected) {
    var home = document.querySelector('.viewport-section') || document.body;
    chip = document.createElement('div');
    chip.id = 'te-callout';
    chip.className = 'measure-label te-callout';
    home.appendChild(chip);
    B.callout = chip;
  }
  chip.textContent = text;
  chip.dataset.handle = D.handle;
  B.calloutAt = anchor;
  chip.hidden = false;
  NSO_teFollow();
}
// The chip at its anchor's place on the screen, in its host's coordinates.
function NSO_tePlaceCallout() {
  var B = NSO_teUI(), chip = B.callout, m = NSO_teModel();
  if (!chip || !B.calloutAt || !m || !NSO_teMeshOf(m) || !state.renderer) return;
  var P = NSO_teScreen(m, B.calloutAt), host = chip.offsetParent || chip.parentNode, h = host.getBoundingClientRect();
  chip.style.left = Math.round(P.x - h.left) + 'px';
  chip.style.top = Math.round(P.y - h.top) + 'px';
  if (P.z > 1) chip.hidden = true;            // behind the camera
}
function NSO_teHideCallout() {
  var B = NSO_teUI();
  if (B.dim) { if (B.dim.parent) B.dim.parent.remove(B.dim); B.dim.geometry.dispose(); B.dim.material.dispose(); B.dim = null; }
  if (B.callout) { B.callout.hidden = true; B.callout.textContent = ''; }
  B.calloutAt = null;
}

/* ---------------------------------------------------------------- the card */

function NSO_teReadout(text, bad) {
  var el = NSO_teEl('te-readout');
  if (el) { el.textContent = text; el.classList.toggle('is-bad', !!bad); }
  NSO_teUI().said = { text: text, bad: !!bad };     // what a handle's hover puts back
}
function NSO_teSyncRows() {
  var verb = NSO_teVerb(), rod = !!NSO_teUI().rod;
  // Cylinders: the card on a solid rod - Neck alone, its one face the outside
  var vr = NSO_teEl('te-verb-row'), rh = NSO_teEl('te-rod-head');
  if (vr) vr.hidden = rod;
  if (rh) rh.hidden = !rod;
  ['te-reducer-rows'].forEach(function (id) { var el = NSO_teEl(id); if (el) el.hidden = verb !== 'reducer'; });
  ['te-roll-rows'].forEach(function (id) { var el = NSO_teEl(id); if (el) el.hidden = verb !== 'roll'; });
  ['te-neck-rows'].forEach(function (id) { var el = NSO_teEl(id); if (el) el.hidden = verb !== 'neck'; });
  ['te-branch-rows'].forEach(function (id) { var el = NSO_teEl(id); if (el) el.hidden = verb !== 'branch'; });
  ['te-br-bore-row'].forEach(function (id) { var el = NSO_teEl(id); if (el) el.hidden = verb !== 'branch' || rod; });
  ['te-dir-row'].forEach(function (id) { var el = NSO_teEl(id); if (el) el.hidden = verb !== 'roll'; });
  ['te-walls-row'].forEach(function (id) { var el = NSO_teEl(id); if (el) el.hidden = verb !== 'neck' || rod; });
  // Square tubes: no Roll, no Keep length; the sizes read as sides
  var sq = NSO_teSquareOn(), sr = NSO_teEl('te-square-row'), nr = NSO_teEl('te-sq-new-rows'), ro = NSO_teEl('opt-te-roll');
  if (sr) sr.hidden = rod;
  if (nr) nr.hidden = !sq;
  if (ro) { ro.hidden = sq; ro.disabled = sq; }
  var vs = NSO_teEl('sel-te-verb');
  if (sq && vs && vs.value === 'roll') vs.value = 'reducer';
  var kp = NSO_teEl('chk-te-keep'), kl = kp && kp.closest ? kp.closest('label') : null;
  if (kl) kl.hidden = sq;
  if (typeof document !== 'undefined' && document.querySelectorAll) {
    Array.prototype.forEach.call(document.querySelectorAll('#te-panel [data-sq]'), function (el) {
      el.textContent = sq ? el.getAttribute('data-sq') : el.getAttribute('data-round');
    });
  }
}
function NSO_teSyncButtons() {
  var B = NSO_teUI(), go = NSO_teEl('btn-te-go');
  if (go) go.disabled = !(B.result && B.result.ok) || !!B.busy;
}

function NSO_teVerb() {
  if (NSO_teUI().rod) return (NSO_teEl('sel-te-rod-verb') || {}).value === 'branch' ? 'branch' : 'neck';
  var v = (NSO_teEl('sel-te-verb') || {}).value || 'reducer';
  return v === 'roll' && NSO_teSquareOn() ? 'reducer' : v;
}
// What the piece is read for: a neck's axis, a branch's parent rod, or a tube's end.
function NSO_teReadKind() {
  var v = NSO_teVerb(), k = v === 'neck' ? 'neck' : v === 'branch' ? 'branch' : 'end';
  return NSO_teSquareOn() ? 'sq-' + k : k;
}
// What the card is working on, in words: 'Cylinder neck' / 'Branch' for a rod, else the verb's.
function NSO_teName(neck) {
  var B = NSO_teUI();
  if (NSO_teSquareOn()) return { reducer: 'Square reducer', neck: 'Square neck', branch: 'Square branch' }[NSO_teVerb()] || 'Square tubes';
  if (B.rod) return NSO_teVerb() === 'branch' ? 'Branch' : 'Cylinder neck';
  if (NSO_teVerb() === 'branch') return 'Tube branch';
  return neck ? 'Neck' : 'Tube edge';
}

// Read the selected piece (the end nearest B.point, else the top end; for a
// neck, the tube's axis) and fill the card's blank fields from the wall.
function NSO_teLoad() {
  var B = NSO_teUI(), m = NSO_teModel(), neck = NSO_teVerb() === 'neck';
  if (!m || m.id !== B.modelId) B.point = null;
  B.modelId = m ? m.id : null; B.soup = m ? m.rawTris : null; B.result = null; B.key = '';
  B.readVerb = NSO_teReadKind();
  if (!m) {
    B.read = null;
    NSO_teReadout(B.rod ? 'Select a solid rod or cylinder to ' + (B.readVerb === 'branch' ? 'grow a branch from.' : 'neck.')
                        : NSO_teSquareOn() ? 'Select a square tube to reduce, neck or branch - or Add square tube to start one.' : 'Select a tube to reduce, expand, roll or neck.', true);
    NSO_teClear(); NSO_teSyncButtons(); return;
  }
  if (NSO_teSquareOn()) { NSO_teSqLoad(B, m); return; }
  if (B.readVerb === 'branch') { NSO_teBranchLoad(B, m); return; }
  var rd;
  try { rd = neck ? NSO_tubeNeckRead(m.rawTris, B.rod ? { rod: true } : undefined) : NSO_tubeEdgeRead(m.rawTris, { point: B.point }); }
  catch (err) { rd = { ok: false, reason: (err && err.message) || String(err) }; }
  B.read = rd;
  if (!rd.ok) { NSO_teReadout(NSO_teName(neck) + ': ' + rd.reason, true); NSO_teClear(); NSO_teSyncButtons(); return; }
  if (neck) {
    // blank fields take defaults from the wall at the end: 7.5 walls long, in
    // by 2.5 walls (a 1.6 mm wall: 12 mm, -4). A rod has no wall: 1.5 radii
    // long, in by a quarter of its radius (Ø30.84: 23 mm, -4). Switching
    // between Tube edge's Neck and Cylinders starts from the new one's defaults.
    var mode = B.rod ? 'rod' : 'tube', fresh = B.neckMode != null && B.neckMode !== mode;
    B.neckMode = mode;
    var NL = NSO_teEl('inp-te-neck-length'), ND = NSO_teEl('inp-te-neck-dr');
    if (B.rod) {
      var Rr = rd.tube.endRo;
      if (NL && (fresh || NL.value === '')) NL.value = String(Math.max(4, Math.round(1.5 * Rr)));
      if (ND && (fresh || ND.value === '')) ND.value = String(-Math.max(0.5, Math.round(Rr / 2) / 2));
    } else {
      var tw = rd.tube.endRo - rd.tube.endRi;
      if (NL && (fresh || NL.value === '')) NL.value = String(Math.max(4, Math.round(7.5 * tw)));
      if (ND && (fresh || ND.value === '')) ND.value = String(-Math.max(0.5, Math.round(5 * tw) / 2));
    }
    NSO_teRemoveRing();
    NSO_teSetSliderRanges();
    NSO_tePreview();
    return;
  }
  {
    // blank fields take defaults from the wall; typed ones are kept. The new
    // Ø are the end's own + 4 (a wall-held 2 mm flare) whenever the end's Ø
    // is not the one they were typed for - another tube, or this one after a
    // Set - and kept otherwise
    var t = rd.end.wallMm, e = rd.end, dfor = e.Ro.toFixed(4) + '/' + e.Ri.toFixed(4);
    var OD = NSO_teEl('inp-te-od2'), ID = NSO_teEl('inp-te-id2'), TR = NSO_teEl('inp-te-trans'), RU = NSO_teEl('inp-te-run');
    var R = NSO_teEl('inp-te-radius'), RA = NSO_teEl('inp-te-roll-angle');
    if (OD && (OD.value === '' || B.diaFor !== dfor)) OD.value = (2 * e.Ro + 4).toFixed(2);
    if (ID && (ID.value === '' || B.diaFor !== dfor)) ID.value = (2 * e.Ri + 4).toFixed(2);
    B.diaFor = dfor;
    if (TR && TR.value === '') TR.value = '10';
    if (RU && RU.value === '') RU.value = '0';
    if (R && R.value === '') R.value = String(Math.max(1, Math.round(3 * t) / 2));
    if (RA && RA.value === '') RA.value = '180';
  }
  NSO_teSetRing(m, rd.end);
  NSO_tePreview();
}

/* ---------------------------------------------------------------- sliders */

// Each number of Neck and Branch has a slider beside its box (app-live-slider.js
// binds the pair: the slider writes the box, and the preview follows it at the
// pace it can keep). The box stays the number - typed, written by a ring handle
// or the branch drag - and the slider is put back in step with it on every
// preview. Tip Ø's box may be blank (the same as Ø): its slider then sits at Ø.
var NSO_TE_SLIDERS = [['rng-te-neck-length', 'inp-te-neck-length'], ['rng-te-neck-dr', 'inp-te-neck-dr'],
                      ['rng-te-br-dia', 'inp-te-br-dia'], ['rng-te-br-bore', 'inp-te-br-bore'], ['rng-te-br-tip', 'inp-te-br-tip'],
                      ['rng-te-br-len', 'inp-te-br-len'], ['rng-te-br-angle', 'inp-te-br-angle']];
function NSO_teBindSliders() {
  if (typeof window === 'undefined' || !window.nsoLiveSlider) return;
  NSO_TE_SLIDERS.forEach(function (q) {
    window.nsoLiveSlider.bind({ slider: q[0], box: q[1], onLive: function () { NSO_tePreview(); } });
  });
}
function NSO_teSyncSliders() {
  NSO_TE_SLIDERS.forEach(function (q) {
    var sl = NSO_teEl(q[0]), bx = NSO_teEl(q[1]);
    if (!sl || !bx) return;
    var v = bx.value !== '' ? bx.value : (q[1] === 'inp-te-br-tip' ? (NSO_teEl('inp-te-br-dia') || {}).value : '');
    if (v !== '' && v != null && isFinite(+v)) sl.value = String(+v);
  });
}
// The sliders' ranges, from what was read: a neck's from the tube or rod (its
// length; Δr from pinching it to 2 nozzle widths to bulging it by its radius),
// a branch's from the rod pressed (Ø and Tip Ø up to that rod's Ø, Length up to
// 3 of it, at least 60 mm).
function NSO_teSliderRange(id, lo, hi, step) {
  var sl = NSO_teEl(id);
  if (!sl || !(hi > lo)) return;
  sl.min = String(lo); sl.max = String(hi); if (step) sl.step = String(step);
}
function NSO_teSetSliderRanges() {
  var B = NSO_teUI(), rd = B.read;
  if (!rd || !rd.ok) return;
  var r1 = function (x) { return Math.round(x * 10) / 10; };
  if (rd.tube && typeof rd.tube === 'object') {
    var tb = rd.tube, R = tb.endRo;
    NSO_teSliderRange('rng-te-neck-length', 0.5, Math.max(1, r1(tb.lengthMm)), 0.5);
    NSO_teSliderRange('rng-te-neck-dr', -Math.max(0.1, r1(R - 0.4)), Math.max(0.5, r1(R)), 0.1);
  } else if (rd.parent) {
    var D = rd.at ? 2 * rd.at.r : 2 * rd.parent.Ro;
    NSO_teSliderRange('rng-te-br-dia', 0.8, Math.max(1, r1(D - 0.2)), 0.1);
    NSO_teSliderRange('rng-te-br-tip', 0.8, Math.max(1, r1(D - 0.2)), 0.1);
    if (rd.tube) NSO_teSliderRange('rng-te-br-bore', 0.8, Math.max(1, r1((rd.at ? 2 * rd.at.ri : 2 * rd.parent.Ri) - 0.2)), 0.1);
    NSO_teSliderRange('rng-te-br-len', 0.5, Math.max(60, Math.round(3 * D)), 0.5);
  }
  NSO_teSyncSliders();
}

// Run the treatment on the current numbers; show the ghost or say why not.
function NSO_tePreview() {
  NSO_teSyncSliders();
  var B = NSO_teUI(), m = NSO_teModel();
  var kind = NSO_teReadKind();
  if (B.open && m && (B.readVerb !== kind || (kind === 'neck' && B.read && B.read.ok && !!B.read.rod !== !!B.rod) ||
                      (kind === 'branch' && B.read && B.read.ok && !!B.read.tube !== !B.rod))) { NSO_teLoad(); return B.result; }
  if (!B.open || !m || !B.read || !B.read.ok) { NSO_teSyncButtons(); return null; }
  if (NSO_teSquareOn()) return NSO_teSqPreview(B, m);
  if (kind === 'branch') return NSO_teBranchPreview(B, m);
  var o = NSO_teOpts(), neck = o.verb === 'neck';
  var key = m.id + '|' + JSON.stringify(o);
  if (B.key === key && B.soup === m.rawTris && B.result) { NSO_teSyncButtons(); return B.result; }
  o.read = B.read;
  var r;
  try { r = neck ? NSO_tubeNeckRaw(m.rawTris, o) : NSO_tubeEdgeRaw(m.rawTris, o); }
  catch (err) { r = { ok: false, reason: (err && err.message) || String(err) }; }
  B.result = r; B.key = key; B.soup = m.rawTris;
  if (neck) NSO_teSetNeckRings(m); else NSO_teSetRing(m, B.read.end);
  var aligned = (typeof NSO_bendFrameMatches === 'function') ? NSO_bendFrameMatches(m) : true;
  if (r.ok) {
    if (aligned) NSO_teSetGhost(m, r.tris, neck); else NSO_teRemoveGhost();
    NSO_teReadout(r.reason + ' · ' + r.counts.trisIn + ' → ' + r.counts.trisOut + ' faces' +
      (aligned ? '' : ' · (no ghost: the piece was turned since it was loaded)'));
  } else {
    NSO_teRemoveGhost();
    NSO_teReadout(NSO_teName(neck) + ': ' + r.reason, true);
  }
  NSO_teSyncButtons();
  return r;
}

// The two buttons that open this card: Tube edge, and Cylinders (rod mode,
// Neck on a solid rod). The one the card is open for shows it.
function NSO_teSyncOpeners() {
  var B = NSO_teUI();
  [['btn-tube-edge', false], ['btn-cylinders', true]].forEach(function (q) {
    var b = NSO_teEl(q[0]), on = !!B.open && !!B.rod === q[1];
    if (!b) return;
    b.setAttribute('aria-expanded', on ? 'true' : 'false');
    b.classList.toggle('is-on', on);
  });
}
// rod: true opens the card as Cylinders (Neck on a solid rod). Opened for the
// other one while up, the card switches over, the piece read again.
function NSO_teOpen(rod) {
  var B = NSO_teUI(), panel = NSO_teEl('te-panel'), wasOpen = B.open;
  if (typeof NSO_bendUI === 'function' && NSO_bendUI().open && typeof NSO_bendClose === 'function') NSO_bendClose();
  if (wasOpen && !!B.rod !== !!rod) {
    if (B.drag) NSO_teDragEnd(false);
    NSO_teHover(null);
    B.point = null; B.result = null; B.key = ''; B.keyHandle = null; B.keyLen = null; B.keyDia = null;
    NSO_teClear();
  }
  B.rod = !!rod;
  B.open = true;
  NSO_teBindSliders();                       // once (a second bind hands back the first)
  if (panel) panel.hidden = false;
  NSO_teSyncOpeners();
  NSO_teSyncRows();
  NSO_teLoad();
  if (!wasOpen) NSO_teTick();
}
function NSO_teClose() {
  var B = NSO_teUI(), panel = NSO_teEl('te-panel');
  if (B.drag) NSO_teDragEnd(false);
  if (B.bdrag) NSO_teBranchEnd(false);
  NSO_teHover(null);
  B.open = false; B.result = null; B.key = ''; B.keyHandle = null; B.keyLen = null; B.keyDia = null;
  if (panel) panel.hidden = true;
  NSO_teSyncOpeners();
  NSO_teClear();
  if (B.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(B.raf);
  B.raf = 0;
}

/* ------------------------------------------------- Cylinders → Branch */

// Read the rod the press is on (B.point; none yet: any rod with a round end)
// and fill the branch's blank fields from it: Ø a third of the rod's (to 0.5 mm:
// shoot-like, and slim enough that Limb takes a grab anywhere along it),
// Length 1.5 of the rod's Ø, Angle 45°. A typed Ø too wide for the rod just
// pressed is set back to that rod's half, so branches off branches start right.
function NSO_teBranchLoad(B, m) {
  var rd;
  try { rd = NSO_rodBranchRead(m.rawTris, { point: B.point, tube: !B.rod }); }
  catch (err) { rd = { ok: false, reason: (err && err.message) || String(err) }; }
  B.read = rd;
  NSO_teRemoveRing();
  if (!rd.ok) { NSO_teReadout(NSO_teName(false) + ': ' + rd.reason, true); NSO_teClear(); NSO_teSyncButtons(); return; }
  var D = rd.at ? 2 * rd.at.r : 2 * rd.parent.Ro, nozzle = (typeof NSO_rbNozzle === 'function') ? NSO_rbNozzle() : 0.4;
  var DI = NSO_teEl('inp-te-br-dia'), LE = NSO_teEl('inp-te-br-len'), AN = NSO_teEl('inp-te-br-angle');
  var fit = Math.max(2 * nozzle, Math.round(2 * D / 3) / 2);
  if (DI && (DI.value === '' || (rd.at && !(+DI.value < D - 0.1)))) DI.value = String(fit);
  // a tube's branch: its bore keeps the tube's own wall (the Ø less two walls), and
  // starts over when it is blank, no narrower than the Ø, or wider than the tube's bore
  var BO = NSO_teEl('inp-te-br-bore');
  if (!B.rod && BO && rd.parent) {
    var wallT = rd.parent.Ro - rd.parent.Ri, bmax = rd.at ? 2 * rd.at.ri - 0.2 : 2 * rd.parent.Ri - 0.2;
    if (BO.value === '' || !(+BO.value < +DI.value) || !(+BO.value < bmax)) BO.value = String(Math.max(2 * nozzle, Math.round(10 * (+DI.value - 2 * wallT)) / 10));
  }
  if (LE && LE.value === '') LE.value = String(Math.max(2, Math.round(1.5 * D)));
  if (AN && AN.value === '') AN.value = '45';
  NSO_teSetSliderRanges();
  NSO_tePreview();
}

// The branch's ghost (the branch alone: Set welds it on) and two amber rings,
// where it leaves the wall and at its tip.
function NSO_teBranchPreview(B, m) {
  var o = NSO_teOpts(), key = m.id + '|' + JSON.stringify(o);
  if (B.key === key && B.soup === m.rawTris && B.result) { NSO_teSyncButtons(); return B.result; }
  if (!o.point) {
    B.result = null; B.key = key; B.soup = m.rawTris;
    NSO_teRemoveGhost(); NSO_teRemoveRing();
    NSO_teReadout('Press on the side of the ' + (B.rod ? 'rod' : 'tube') + ' where the branch grows out, and drag outward - the branch follows the pointer.');
    NSO_teSyncButtons();
    return null;
  }
  o.read = B.read;
  var r;
  try { r = NSO_rodBranchPlan(m.rawTris, o); }
  catch (err) { r = { ok: false, reason: (err && err.message) || String(err) }; }
  B.result = r; B.key = key; B.soup = m.rawTris;
  if (r.read && r.read.ok) B.read = r.read;
  var aligned = (typeof NSO_bendFrameMatches === 'function') ? NSO_bendFrameMatches(m) : true;
  if (r.ok) {
    if (aligned) NSO_teSetGhost(m, r.branch.soup, false); else NSO_teRemoveGhost();
    NSO_teSetBranchRings(m, r.branch);
    NSO_teReadout(r.reason + ' · Set welds it on' + (aligned ? '' : ' · (no ghost: the piece was turned since it was loaded)'));
  } else {
    NSO_teRemoveGhost(); NSO_teRemoveRing();
    NSO_teReadout(NSO_teName(false) + ': ' + r.reason, true);
  }
  NSO_teSyncButtons();
  return r;
}
function NSO_teSetBranchRings(m, br) {
  NSO_teRemoveRing();
  if (typeof THREE === 'undefined' || !state.scene || !br) return;
  var group = new THREE.Group(), g = { e1: br.u, e2: br.v };
  group.name = 'tubeEdgeRing';
  group.matrixAutoUpdate = false;
  group.add(NSO_teCircle(m, g, br.wall, br.rootR, TUBE_EDGE_WAIST_COLOR, null, TUBE_EDGE_WAIST_COLOR));
  group.add(NSO_teCircle(m, g, br.tip, br.tipR, TUBE_EDGE_RING_COLOR, null, TUBE_EDGE_RING_COLOR));
  nsoHelpers.attach(state.scene, group, 'tube-edge');
  NSO_teUI().ring = group;
  NSO_teFollow();
}

// A press on the piece: the branch's root goes there (read, preview), and a
// drag from it pulls the branch out - its tip follows the pointer on the
// plane through the rod's axis and the press (Length and Angle written to
// their fields, 0.5 mm / 1° steps, 0.1 with Shift). False when it misses.
function NSO_teBranchBegin(ev) {
  var B = NSO_teUI();
  if (!NSO_tePlaceAt(ev.clientX, ev.clientY)) return false;
  var rd = B.read;
  if (!rd || !rd.ok || !rd.at) return true;
  var a = rd.parent.axis, e = rd.at.e;
  var n = [a[1] * e[2] - a[2] * e[1], a[2] * e[0] - a[0] * e[2], a[0] * e[1] - a[1] * e[0]];
  var fields = {};
  ['inp-te-br-len', 'inp-te-br-angle'].forEach(function (id) { var el = NSO_teEl(id); if (el) fields[id] = el.value; });
  B.bdrag = { x0: ev.clientX, y0: ev.clientY, moved: false, S: rd.at.S, a: a, e: e, n: n, undo: fields };
  if (state.controls) state.controls.enabled = false;
  var f = document.activeElement, card = NSO_teEl('te-panel');
  if (f && card && card.contains(f) && typeof f.blur === 'function') f.blur();
  return true;
}
function NSO_teBranchMove(ev) {
  var B = NSO_teUI(), D = B.bdrag, m = NSO_teModel();
  if (!D || !m) return;
  if (!D.moved) {
    if (Math.hypot(ev.clientX - D.x0, ev.clientY - D.y0) < TUBE_NECK_SLOP_PX) return;
    D.moved = true;
  }
  var ray = NSO_teRawRay(m, ev.clientX, ev.clientY);
  if (!ray) return;
  // the branch's own plane; seen edge-on, the plane through the root facing
  // the camera, the point then taken into the branch's plane
  var N = Math.abs(ray.d[0] * D.n[0] + ray.d[1] * D.n[1] + ray.d[2] * D.n[2]) > 0.2 ? D.n : ray.d;
  var dn = ray.d[0] * N[0] + ray.d[1] * N[1] + ray.d[2] * N[2];
  if (Math.abs(dn) < 1e-9) return;
  var t = ((D.S[0] - ray.o[0]) * N[0] + (D.S[1] - ray.o[1]) * N[1] + (D.S[2] - ray.o[2]) * N[2]) / dn;
  var v = [ray.o[0] + t * ray.d[0] - D.S[0], ray.o[1] + t * ray.d[1] - D.S[1], ray.o[2] + t * ray.d[2] - D.S[2]];
  var along = v[0] * D.a[0] + v[1] * D.a[1] + v[2] * D.a[2], out = v[0] * D.e[0] + v[1] * D.e[1] + v[2] * D.e[2];
  if (!(out > 0.25)) return;                       // the pointer behind the wall: no branch that way
  var fine = !!ev.shiftKey, lst = fine ? 0.1 : TUBE_NECK_STEP_MM, ast = fine ? 0.1 : 1;
  var deg = Math.atan2(out, along) * 180 / Math.PI;
  deg = Math.max(NSO_RB_MIN_DEG, Math.min(NSO_RB_MAX_DEG, Math.round(deg / ast) * ast));
  var len = Math.max(lst, Math.round(Math.hypot(along, out) / lst) * lst);
  var LE = NSO_teEl('inp-te-br-len'), AN = NSO_teEl('inp-te-br-angle');
  var ls = String(Math.round(len * 10) / 10), as = String(Math.round(deg * 10) / 10);
  if (LE && AN && (LE.value !== ls || AN.value !== as)) { LE.value = ls; AN.value = as; NSO_tePreview(); }
}
function NSO_teBranchEnd(keep) {
  var B = NSO_teUI(), D = B.bdrag;
  if (!D) return;
  B.bdrag = null;
  if (state.controls) state.controls.enabled = true;
  if (!keep && D.moved) {
    Object.keys(D.undo).forEach(function (id) { var el = NSO_teEl(id); if (el) el.value = D.undo[id]; });
    NSO_tePreview();
  }
}

// Set: the branch welded on (NSO_rodBranchRaw: the app's boolean, then its
// gates). One Undo. The card stays up, the root cleared, for the next branch.
function NSO_teBranchSet() {
  var B = NSO_teUI(), m = NSO_teModel();
  if (!m || B.busy) return Promise.resolve(null);
  var painted = (typeof nsoMaskCount === 'function') ? nsoMaskCount(m) : 0;
  if (painted > 0) {
    if (typeof setStatus === 'function') setStatus('Branch stood down - ' + painted + ' painted face(s); it welds a new rod on and re-seats the piece. Clear paint to branch it.', true);
    return Promise.resolve(null);
  }
  var o = NSO_teOpts(), soup = m.rawTris, nm = NSO_teName(false);
  if (B.read && B.read.ok) o.read = B.read;
  B.busy = true; NSO_teSyncButtons();
  NSO_teReadout('Welding the branch on…');
  return NSO_rodBranchRaw(soup, o).then(function (r) {
    B.busy = false;
    if (m !== NSO_teModel() || m.rawTris !== soup) {
      if (typeof setStatus === 'function') setStatus('Branch not set - the piece changed while it was welded on', true);
      NSO_teLoad();
      return r;
    }
    if (!r.ok) {
      if (typeof setStatus === 'function') setStatus(nm + ' refused - piece unchanged (' + r.reason + ')', true);
      NSO_teReadout(nm + ': ' + r.reason, true);
      NSO_teSyncButtons();
      return r;
    }
    var txt = nm + ' done - ' + r.reason + '; ' + r.counts.trisIn + ' → ' + r.counts.trisOut + ' faces';
    B.point = null;
    NSO_sculptCommitRaw(m, r.tris, o.tube ? 'tubeBranchReplace' : 'rodBranchReplace', txt);
    NSO_teLoad();
    NSO_teReadout('Branch welded on. Press the ' + (o.tube ? 'tube' : 'rod') + ' (or the new branch) for the next one - or Limb bends it.');
    return r;
  }, function (err) {
    B.busy = false; NSO_teSyncButtons();
    var why = (err && err.message) || String(err);
    if (typeof setStatus === 'function') setStatus(nm + ' failed - piece unchanged (' + why + ')', true);
    NSO_teReadout(nm + ': ' + why, true);
    return null;
  });
}

/* ------------------------------------------------------------ Square tubes */

// The toggle: Tubes only (Cylinders is a round rod's).
function NSO_teSquareOn() {
  if (NSO_teUI().rod) return false;
  var el = NSO_teEl('chk-te-square');
  return !!(el && el.checked);
}
// The piece's square ends, read once per soup (every preview asks the same piece).
function NSO_teSqEnds(B, m) {
  if (!B.sqEnds || B.sqEnds.soup !== m.rawTris) {
    try { B.sqEnds = NSO_squareTubeEnds(m.rawTris); }
    catch (err) { B.sqEnds = { ok: false, reason: (err && err.message) || String(err), soup: m.rawTris }; }
  }
  return B.sqEnds;
}
function NSO_teSqOpts() {
  function num(id) { var el = NSO_teEl(id); return el && el.value !== '' ? +el.value : null; }
  function val(id, d) { var el = NSO_teEl(id); return el ? el.value : d; }
  var B = NSO_teUI(), verb = NSO_teVerb();
  if (verb === 'branch') {
    return { verb: 'branch', square: true, point: B.point, dia: num('inp-te-br-dia'), boreDia: num('inp-te-br-bore'), tipDia: num('inp-te-br-tip'),
             length: num('inp-te-br-len'), angle: num('inp-te-br-angle') };
  }
  if (verb === 'neck') {
    return { verb: 'neck', square: true, point: B.point, length: num('inp-te-neck-length'), dr: num('inp-te-neck-dr'),
             profile: val('sel-te-neck-profile', 'smooth'), walls: NSO_teWallsVal() };
  }
  return { verb: 'reducer', square: true, point: B.point, side2: num('inp-te-od2'), bore2: num('inp-te-id2'), transitionMm: num('inp-te-trans'),
           runMm: num('inp-te-run') || 0, profile: val('sel-te-profile', 'straight') };
}

// Read the selected piece as a square tube and fill the card's blank fields from it.
function NSO_teSqLoad(B, m) {
  var verb = NSO_teVerb(), E = NSO_teSqEnds(B, m), rd, r1 = function (x) { return Math.round(x * 10) / 10; };
  NSO_teRemoveRing();
  try {
    rd = verb === 'branch' ? NSO_squareBranchRead(m.rawTris, { point: B.point, ends: E })
                           : NSO_squareTubeRead(m.rawTris, { point: B.point, ends: E, verb: NSO_teName(false) });
  } catch (err) { rd = { ok: false, reason: (err && err.message) || String(err) }; }
  B.read = rd;
  if (!rd.ok) { NSO_teReadout(NSO_teName(false) + ': ' + rd.reason, true); NSO_teClear(); NSO_teSyncButtons(); return; }
  if (verb === 'branch') {
    // defaults off the tube pressed: half its side, the bore keeping its wall, 1.5 sides out at 45°
    var par = rd.parent, side = rd.at ? 2 * rd.at.r : 2 * par.Ro, wall = par.Ro - par.Ri, nozzle = (typeof NSO_sqNozzle === 'function') ? NSO_sqNozzle() : 0.4;
    var DI = NSO_teEl('inp-te-br-dia'), BO = NSO_teEl('inp-te-br-bore'), LE = NSO_teEl('inp-te-br-len'), AN = NSO_teEl('inp-te-br-angle');
    if (DI && (DI.value === '' || !(+DI.value < side - 0.1))) DI.value = String(Math.max(4 * nozzle, Math.round(side) / 2));
    if (BO && (BO.value === '' || !(+BO.value < +DI.value) || !(+BO.value < 2 * par.Ri - 0.2))) BO.value = String(Math.max(2 * nozzle, r1(+DI.value - 2 * wall)));
    if (LE && LE.value === '') LE.value = String(Math.max(2, Math.round(1.5 * side)));
    if (AN && AN.value === '') AN.value = '45';
    NSO_teSliderRange('rng-te-br-dia', 0.8, Math.max(1, r1(side - 0.2)), 0.1);
    NSO_teSliderRange('rng-te-br-tip', 0.8, Math.max(1, r1(side - 0.2)), 0.1);
    NSO_teSliderRange('rng-te-br-bore', 0.8, Math.max(1, r1(2 * par.Ri - 0.2)), 0.1);
    NSO_teSliderRange('rng-te-br-len', 0.5, Math.max(60, Math.round(3 * side)), 0.5);
    NSO_tePreview();
    return;
  }
  var e = rd.end, t = e.wallMm;
  if (verb === 'neck') {
    // 7.5 walls long, in by 2.5 walls - Tubes' Neck defaults, for a square wall
    var fresh = B.neckMode != null && B.neckMode !== 'square';
    B.neckMode = 'square';
    var NL = NSO_teEl('inp-te-neck-length'), ND = NSO_teEl('inp-te-neck-dr');
    if (NL && (fresh || NL.value === '')) NL.value = String(Math.max(4, Math.round(7.5 * t)));
    if (ND && (fresh || ND.value === '')) ND.value = String(-Math.max(0.5, Math.round(5 * t) / 2));
    NSO_teSliderRange('rng-te-neck-length', 0.5, Math.max(60, r1(4 * e.a)), 0.5);
    NSO_teSliderRange('rng-te-neck-dr', -Math.max(0.1, r1(e.b - 0.4)), Math.max(0.5, r1(e.a)), 0.1);
    NSO_tePreview();
    return;
  }
  // Reducer: a new end's sides start 4 mm under its own (the trunk narrowing), kept while it is the same end
  var dfor = 'sq:' + e.a.toFixed(4) + '/' + e.b.toFixed(4);
  var OD = NSO_teEl('inp-te-od2'), ID = NSO_teEl('inp-te-id2'), TR = NSO_teEl('inp-te-trans'), RU = NSO_teEl('inp-te-run');
  var dn = 2 * e.b - 4 >= 1 ? 4 : 0;
  if (OD && (OD.value === '' || B.diaFor !== dfor)) OD.value = (2 * e.a - dn).toFixed(2);
  if (ID && (ID.value === '' || B.diaFor !== dfor)) ID.value = (2 * e.b - dn).toFixed(2);
  B.diaFor = dfor;
  if (TR && TR.value === '') TR.value = '10';
  if (RU && RU.value === '') RU.value = '0';
  NSO_tePreview();
}

// One square outline (raw centre O, half-side r, in the plane of u / v).
function NSO_teSquareLine(m, O, u, v, r, color) {
  var pts = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(function (s) {
    return NSO_teRawToDisplay(m, [O[0] + r * (s[0] * u[0] + s[1] * v[0]), O[1] + r * (s[0] * u[1] + s[1] * v[1]), O[2] + r * (s[0] * u[2] + s[1] * v[2])]);
  });
  var geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts.flat()), 3));
  var line = new THREE.LineLoop(geo, new THREE.LineBasicMaterial({ color: color, transparent: true, depthTest: false, depthWrite: false }));
  line.renderOrder = TUBE_EDGE_RENDER_ORDER; line.userData.skipXray = true; line.userData.tubeEdgeRing = true;
  line.raycast = function () {}; line.frustumCulled = false;
  return line;
}
// The squares that mark what the card works on: [[centre, u, v, half-side, colour], ...].
function NSO_teSetSquares(m, list) {
  NSO_teRemoveRing();
  if (typeof THREE === 'undefined' || !state.scene || !list.length) return;
  var group = new THREE.Group();
  group.name = 'tubeEdgeRing';
  group.matrixAutoUpdate = false;
  list.forEach(function (q) { if (q[3] > 0) group.add(NSO_teSquareLine(m, q[0], q[1], q[2], q[3], q[4])); });
  nsoHelpers.attach(state.scene, group, 'tube-edge');
  NSO_teUI().ring = group;
  NSO_teFollow();
}
function NSO_teSqMarks(o, r, rd) {
  var A = TUBE_EDGE_RING_COLOR, Wc = TUBE_EDGE_WAIST_COLOR;
  if (o.verb === 'branch') {
    var b = r && r.branch;
    return b ? [[b.wall, b.u, b.v, b.rootR, Wc], [b.tip, b.u, b.v, b.tipR, A]] : [];
  }
  var e = (r && r.end) || (rd && rd.end);
  if (!e) return [];
  function at(h) { return NSO_sqAt(e, 0, 0, h); }
  if (o.verb === 'neck') {
    var n = r && r.neck;
    if (!n) return [[e.center, e.e1, e.e2, e.a, A]];
    var face = n.walls === 'bore' ? n.b : n.a;
    return [[at(n.ha), e.e1, e.e2, face, A], [at(n.hb), e.e1, e.e2, face, A], [at(n.h0), e.e1, e.e2, Math.max(0.05, face + n.dr), Wc]];
  }
  var q = r && r.reducer, L = [[e.center, e.e1, e.e2, e.a, A], [e.center, e.e1, e.e2, e.b, A]];
  if (q) { L.push([at(q.T), e.e1, e.e2, q.a2, Wc]); L.push([at(q.T), e.e1, e.e2, q.b2, Wc]); }
  return L;
}

// Run the square verb on the current numbers: the ghost, the squares, the readout.
function NSO_teSqPreview(B, m) {
  var o = NSO_teSqOpts(), key = 'sq|' + m.id + '|' + JSON.stringify(o);
  if (B.key === key && B.soup === m.rawTris && B.result) { NSO_teSyncButtons(); return B.result; }
  if (o.verb === 'branch' && !o.point) {
    B.result = null; B.key = key; B.soup = m.rawTris;
    NSO_teRemoveGhost(); NSO_teRemoveRing();
    NSO_teReadout('Press on a side of the square tube where the branch grows out, and drag outward - the branch follows the pointer.');
    NSO_teSyncButtons();
    return null;
  }
  o.ends = NSO_teSqEnds(B, m);
  var r;
  try {
    if (o.verb === 'branch') { o.read = B.read; r = NSO_squareBranchPlan(m.rawTris, o); }
    else r = o.verb === 'neck' ? NSO_squareTubeNeck(m.rawTris, o) : NSO_squareTubeReducer(m.rawTris, o);
  } catch (err) { r = { ok: false, reason: (err && err.message) || String(err) }; }
  B.result = r; B.key = key; B.soup = m.rawTris;
  if (o.verb === 'branch' && r.read && r.read.ok) B.read = r.read;
  var aligned = (typeof NSO_bendFrameMatches === 'function') ? NSO_bendFrameMatches(m) : true;
  NSO_teSetSquares(m, NSO_teSqMarks(o, r.ok ? r : null, B.read));
  if (r.ok) {
    var tris = o.verb === 'branch' ? r.branch.soup : r.tris;
    if (aligned) NSO_teSetGhost(m, tris, o.verb === 'neck'); else NSO_teRemoveGhost();
    NSO_teReadout(r.reason + (o.verb === 'branch' ? ' · Set welds it on' : ' · ' + r.counts.trisIn + ' → ' + r.counts.trisOut + ' faces') +
      (aligned ? '' : ' · (no ghost: the piece was turned since it was loaded)'));
  } else {
    NSO_teRemoveGhost();
    NSO_teReadout(NSO_teName(false) + ': ' + r.reason, true);
  }
  NSO_teSyncButtons();
  return r;
}

// Set: the reducer or neck as the ghost shows (one Undo), or the branch welded on
// (Tubes → Branch's booleans; the card stays up, its root cleared, for the next).
function NSO_teSqSet() {
  var B = NSO_teUI(), m = NSO_teModel(), nm = NSO_teName(false);
  if (!m || B.busy) return Promise.resolve(null);
  var painted = (typeof nsoMaskCount === 'function') ? nsoMaskCount(m) : 0;
  if (painted > 0) {
    if (typeof setStatus === 'function') setStatus(nm + ' stood down - ' + painted + ' painted face(s); it rebuilds the wall and re-seats the piece. Clear paint first.', true);
    return Promise.resolve(null);
  }
  var o = NSO_teSqOpts(), soup = m.rawTris, key = 'sq|' + m.id + '|' + JSON.stringify(o);
  o.ends = NSO_teSqEnds(B, m);
  if (o.verb !== 'branch') {
    var r = B.result && B.key === key && B.soup === soup ? B.result : (o.verb === 'neck' ? NSO_squareTubeNeck(soup, o) : NSO_squareTubeReducer(soup, o));
    if (!r.ok) {
      if (typeof setStatus === 'function') setStatus(nm + ' refused - piece unchanged (' + r.reason + ')', true);
      return Promise.resolve(r);
    }
    NSO_sculptCommitRaw(m, r.tris, o.verb === 'neck' ? 'squareNeckReplace' : 'squareReducerReplace',
                        nm + ' done - ' + r.reason + '; ' + r.counts.trisIn + ' → ' + r.counts.trisOut + ' faces');
    B.point = null;
    NSO_teLoad();
    return Promise.resolve(r);
  }
  B.busy = true; NSO_teSyncButtons();
  NSO_teReadout('Welding the square branch on…');
  return NSO_squareBranchRaw(soup, o).then(function (r2) {
    B.busy = false;
    if (m !== NSO_teModel() || m.rawTris !== soup) {
      if (typeof setStatus === 'function') setStatus('Square branch not set - the piece changed while it was welded on', true);
      NSO_teLoad();
      return r2;
    }
    if (!r2.ok) {
      if (typeof setStatus === 'function') setStatus(nm + ' refused - piece unchanged (' + r2.reason + ')', true);
      NSO_teReadout(nm + ': ' + r2.reason, true);
      NSO_teSyncButtons();
      return r2;
    }
    B.point = null;
    NSO_sculptCommitRaw(m, r2.tris, 'squareBranchReplace', nm + ' done - ' + r2.reason + '; ' + r2.counts.trisIn + ' → ' + r2.counts.trisOut + ' faces');
    NSO_teLoad();
    NSO_teReadout('Square branch welded on. Press the tube (or the new branch) for the next one - Reducer narrows its tip, Limb bends it.');
    return r2;
  }, function (err) {
    B.busy = false; NSO_teSyncButtons();
    var why = (err && err.message) || String(err);
    if (typeof setStatus === 'function') setStatus(nm + ' failed - piece unchanged (' + why + ')', true);
    NSO_teReadout(nm + ': ' + why, true);
    return null;
  });
}

// Add square tube: a new piece on the plate at the row's Side, Wall and Length,
// selected (Stock's drop: one 'addModels' Undo, the nearest free spot).
function NSO_teSqAdd() {
  function num(id, d) { var el = NSO_teEl(id), v = el && el.value !== '' ? +el.value : NaN; return isFinite(v) ? v : d; }
  function say(t, bad) { if (typeof setStatus === 'function') setStatus(t, !!bad); }
  var side = num('inp-te-sq-side', 20), wall = num('inp-te-sq-wall', 1.6), len = num('inp-te-sq-len', 60);
  var mk = NSO_squareTubeSoup(side, side - 2 * wall, len);
  if (!mk.ok) { say('Square tube not added: ' + mk.reason, true); NSO_teReadout('Add square tube: ' + mk.reason, true); return mk; }
  if (typeof THREE === 'undefined' || typeof addModelFromZUpGeometry !== 'function') { say('Square tubes needs the viewport', true); return { ok: false }; }
  var top = 0;
  (typeof nsoAllModels === 'function' ? nsoAllModels() : (state.models || [])).forEach(function (q) { var h = /^square tube (\d+)$/.exec((q && q.name) || ''); if (h) top = Math.max(top, +h[1]); });
  var name = 'square tube ' + (top + 1), editBefore = state.editId, cutBefore = state.cutT;
  var g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(mk.soup), 3));
  var id = addModelFromZUpGeometry(name, g, { keepSelection: true, silent: true });
  if (id == null) { say('Square tube not added - the new piece looked empty', true); return { ok: false }; }
  var made = state.models.find(function (q) { return q && q.id === id; });
  if (typeof pushUndo === 'function') pushUndo({ type: 'addModels', ids: [id], editId: editBefore, cutT: cutBefore });
  var sel = state.selectedIndex >= 0 ? state.placed[state.selectedIndex] : null, want = { x: 0, z: 0 };
  if (sel && sel.mesh) {
    var fp = (typeof placedFootprint === 'function') ? placedFootprint(sel) : null;
    want = { x: (fp ? fp.maxx : sel.x + (sel.width || 0) / 2) + 10 + made.size.x / 2, z: fp ? (fp.minz + fp.maxz) / 2 : sel.z };
  }
  var entry = placeModelMovable(made, want.x, want.z), at = { x: want.x, z: want.z, onBed: true };
  if (entry && typeof nsoFreeSpot === 'function') at = nsoFreeSpot(entry, want);
  if (entry && typeof applyPlacedXZ === 'function') applyPlacedXZ(entry, at.x, at.z);
  var idx = entry ? state.placed.indexOf(entry) : -1;
  if (idx >= 0 && typeof selectPlaced === 'function') selectPlaced(idx);
  /* no room here: onto the next plate with room, a plate added if need be (app-core.js nsoSpillToPlates) */
  var sp = typeof nsoSpillToPlates === 'function' ? nsoSpillToPlates([id]) : null;
  if (sp && sp.moved) { idx = state.selectedIndex; at = { x: at.x, z: at.z, onBed: !sp.stuck }; }
  if (typeof renderModelList === 'function') renderModelList();
  if (typeof updateOptimizeButton === 'function') updateOptimizeButton();
  if (typeof updateEditSize === 'function') updateEditSize();
  if (typeof updateAdjustUI === 'function') updateAdjustUI();
  say('Added ' + name + ' - ' + mk.reason + (sp && sp.moved ? '.' + sp.note : (at.onBed ? '' : '. The plate has no free room left - it sits past the edge.')), !at.onBed);
  NSO_teUI().point = null;
  NSO_teLoad();
  return { ok: true, modelId: id, name: name };
}

// Tube edge's session, for the helper registry (nso-helpers.js) - Bend's
// contract: leave-tool and Clear close it, an Undo under it reloads it.
if (typeof nsoHelpers !== 'undefined') nsoHelpers.owner('tube-edge', {
  live: function () { return !!NSO_teUI().open; },
  close: NSO_teClose,
  clear: NSO_teClear,
  refresh: NSO_teLoad
});

// Per frame while open: follow the piece, and start over when the selection
// or the piece's soup changes under the card (another bake, Undo, another piece).
function NSO_teTick() {
  var B = NSO_teUI();
  if (!B.open) return;
  // Bend and Tube edge share the piece and the click: one card at a time.
  if (typeof NSO_bendUI === 'function' && NSO_bendUI().open) { NSO_teClose(); return; }
  var m = NSO_teModel();
  if ((m ? m.id : null) !== B.modelId || (m && m.rawTris !== B.soup)) NSO_teLoad();
  else NSO_teFollow();
  B.raf = (typeof requestAnimationFrame === 'function') ? requestAnimationFrame(NSO_teTick) : 0;
}

// PAINT SCOPE: WHOLE-PIECE - see the header and docs/HANDOFF.md.
function NSO_teSelectedModel(opts) {
  var m = NSO_teModel();
  if (!m) { if (typeof setStatus === 'function') setStatus('Select a piece first', true); return { ok: false, reason: 'no selection' }; }
  var painted = (typeof nsoMaskCount === 'function') ? nsoMaskCount(m) : 0;
  if (painted > 0) {
    if (typeof setStatus === 'function') {
      setStatus((NSO_teUI().rod ? 'Cylinders stood down - ' + painted + ' painted face(s); it rebuilds the outside and re-seats the piece. Clear paint to neck it.'
                                : 'Tube edge stood down - ' + painted + ' painted face(s); it rebuilds the wall and re-seats the piece. Clear paint to reduce, roll or neck.'), true);
    }
    return { ok: false, reason: 'painted faces: ' + painted, painted: painted };
  }
  var B = NSO_teUI(), r;
  var o = opts || NSO_teOpts(), neck = o.verb === 'neck', name = o.rod ? 'Cylinder neck' : neck ? 'Neck' : 'Tube edge';
  var key = m.id + '|' + JSON.stringify(o);
  if (!opts && B.result && B.key === key && B.soup === m.rawTris) r = B.result;
  else r = neck ? NSO_tubeNeckRaw(m.rawTris, o) : NSO_tubeEdgeRaw(m.rawTris, o);
  if (!r.ok) {
    if (typeof setStatus === 'function') setStatus(name + ' refused - piece unchanged (' + r.reason + ')', true);
    return r;
  }
  var txt = name + ' done - ' + r.reason + '; ' + r.counts.trisIn + ' → ' + r.counts.trisOut + ' faces';
  NSO_sculptCommitRaw(m, r.tris, o.rod ? 'rodNeckReplace' : neck ? 'tubeNeckReplace' : 'tubeEdgeReplace', txt);
  return r;
}

if (typeof document !== 'undefined') {
  (function wireTubeEdge() {
    function onDown(ev) {
      var B = NSO_teUI();
      if (!B.open || ev.button !== 0 || !state.raycaster || !state.camera || !state.renderer) return;
      if (ev.target !== state.renderer.domElement) return;
      if (B.drag) NSO_teDragEnd(false);
      if (B.bdrag) NSO_teBranchEnd(false);
      // Branch: a press on a rod is the branch's root, and a drag pulls it out
      if (NSO_teVerb() === 'branch') {
        if (B.busy || !NSO_teBranchBegin(ev)) return;
        ev.stopImmediatePropagation();
        ev.preventDefault();
        return;
      }
      // a neck's handle first: a ring, or the band between the end rings
      var hit = NSO_teNeckHitAt(ev.clientX, ev.clientY);
      if (hit && NSO_teDragBegin(hit, ev)) {
        // the press keeps the focus where it was; out of a field, so the
        // arrows are the handles' after the drag
        var f = document.activeElement, card = NSO_teEl('te-panel');
        if (f && card && card.contains(f) && typeof f.blur === 'function') f.blur();
        ev.stopImmediatePropagation();
        ev.preventDefault();
        return;
      }
      if (!NSO_tePlaceAt(ev.clientX, ev.clientY)) return;
      ev.stopImmediatePropagation();
      ev.preventDefault();
    }
    // A drag in hand takes every move and the release, ahead of app-core's
    // window listeners; with none, a move over the canvas is a hover.
    function onMove(ev) {
      var B = NSO_teUI();
      if (B.drag) { NSO_teDragMove(ev); ev.stopImmediatePropagation(); ev.preventDefault(); return; }
      if (B.bdrag) { NSO_teBranchMove(ev); ev.stopImmediatePropagation(); ev.preventDefault(); return; }
      if (!B.open || NSO_teVerb() === 'roll' || !state.renderer || ev.target !== state.renderer.domElement || ev.buttons) {
        if (B.hover) NSO_teHover(null);
        return;
      }
      NSO_teHover(NSO_teNeckHit(ev.clientX, ev.clientY));
    }
    function onUp(ev) {
      var B = NSO_teUI();
      if (B.bdrag) { NSO_teBranchEnd(ev.type === 'pointerup'); ev.stopImmediatePropagation(); return; }
      if (!B.drag) return;
      NSO_teDragEnd(ev.type === 'pointerup', ev);
      ev.stopImmediatePropagation();
    }
    // Arrows and Escape while the card is open on Neck or the Reducer (Rotate's
    // rails convention): text fields keep their own arrows and Escape.
    var NECK_KEYS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
    function onKey(ev) {
      var B = NSO_teUI();
      if (!B.open || NSO_teVerb() === 'roll' || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (ev.key === 'Escape' && B.bdrag) {
        NSO_teBranchEnd(false);
        ev.preventDefault(); ev.stopImmediatePropagation();
        return;
      }
      if (ev.key === 'Escape' && B.drag) {
        NSO_teDragEnd(false);
        ev.preventDefault(); ev.stopImmediatePropagation();
        return;
      }
      var t = ev.target, text = t && ((t.tagName === 'INPUT' && t.type !== 'checkbox') || t.tagName === 'TEXTAREA' || t.isContentEditable);
      if (text || (t && t.tagName === 'SELECT' && ev.key !== 'Escape')) return;
      // a top-bar menu that owns the arrows (Rotate, Tip, Move) keeps them:
      // one press is answered once (app-input-mode.js)
      var IM = window.nsoInputMode, owner = IM && IM.active && IM.active();
      if (owner && IM.registered && IM.registered().indexOf(owner) >= 0) return;
      if (ev.key === 'Escape') {
        NSO_teClose();
        ev.preventDefault(); ev.stopImmediatePropagation();
        return;
      }
      var k = NECK_KEYS[ev.key];
      if (!k || B.drag || !NSO_teGeom()) return;
      NSO_teNeckKey(k, ev.shiftKey);
      ev.preventDefault(); ev.stopImmediatePropagation();
    }
    function wire() {
      var btn = NSO_teEl('btn-tube-edge');
      if (!btn || btn.dataset.nsoWired === '1') return;
      btn.dataset.nsoWired = '1';
      // each opener shuts the card when it is up for it, and takes it over when it is up for the other
      btn.addEventListener('click', function () { var B = NSO_teUI(); if (B.open && !B.rod) NSO_teClose(); else NSO_teOpen(false); });
      var cyl = NSO_teEl('btn-cylinders');
      if (cyl) cyl.addEventListener('click', function () { var B = NSO_teUI(); if (B.open && B.rod) NSO_teClose(); else NSO_teOpen(true); });
      var go = NSO_teEl('btn-te-go'), cancel = NSO_teEl('btn-te-cancel');
      if (go) go.addEventListener('click', function () {
        if (NSO_teSquareOn()) { NSO_teSqSet(); return; }
        if (NSO_teVerb() === 'branch') { NSO_teBranchSet(); return; }
        try {
          var r = NSO_teSelectedModel();
          if (r && r.ok) NSO_teClose();
        } catch (err) {
          console.error('[tube edge]', err);
          if (typeof setStatus === 'function') setStatus(NSO_teName(NSO_teVerb() === 'neck') + ' failed - piece unchanged (' + ((err && err.message) || err) + ')', true);
        }
      });
      if (cancel) cancel.addEventListener('click', NSO_teClose);
      NSO_teBindSliders();
      var rv = NSO_teEl('sel-te-rod-verb');
      if (rv) rv.addEventListener('change', function () {
        // a neck's band and a branch's root are different places
        var B = NSO_teUI();
        if (B.bdrag) NSO_teBranchEnd(false);
        if (B.drag) NSO_teDragEnd(false);
        B.point = null; B.keyHandle = null; B.keyLen = null; B.keyDia = null;
        NSO_teClear(); NSO_teSyncRows(); NSO_tePreview();
      });
      var sqc = NSO_teEl('chk-te-square');
      if (sqc) sqc.addEventListener('change', function () {
        // round and square read different ends: start over from the default
        var B = NSO_teUI();
        if (B.bdrag) NSO_teBranchEnd(false);
        if (B.drag) NSO_teDragEnd(false);
        B.point = null; B.keyHandle = null; B.keyLen = null; B.keyDia = null;
        NSO_teClear(); NSO_teSyncRows();
        if (B.open) NSO_teLoad();
      });
      var sqn = NSO_teEl('btn-te-sq-new');
      if (sqn) sqn.addEventListener('click', function () { NSO_teSqAdd(); });
      var verb = NSO_teEl('sel-te-verb');
      if (verb) verb.addEventListener('change', function () {
        // an end's click and a neck's are different places: a switch between
        // them starts from the default (the top end, the middle of the tube)
        var B = NSO_teUI();
        if (B.readVerb && B.readVerb !== NSO_teReadKind()) B.point = null;
        B.keyHandle = null; B.keyLen = null; B.keyDia = null;
        NSO_teSyncRows(); NSO_tePreview();
      });
      ['sel-te-dir', 'sel-te-walls', 'sel-te-profile', 'chk-te-keep', 'inp-te-od2', 'inp-te-id2', 'inp-te-trans', 'inp-te-run', 'inp-te-radius', 'inp-te-roll-angle',
       'inp-te-neck-length', 'inp-te-neck-dr', 'sel-te-neck-profile', 'inp-te-br-bore', 'inp-te-br-dia', 'inp-te-br-tip', 'inp-te-br-len', 'inp-te-br-angle'].forEach(function (id) {
        var el = NSO_teEl(id);
        if (el) el.addEventListener('change', NSO_tePreview);
      });
      // Capture on window: ahead of app-core's canvas handler, so a click that
      // picks the end does not also start a drag or a selection.
      window.addEventListener('pointerdown', onDown, true);
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
      window.addEventListener('pointercancel', onUp, true);
      window.addEventListener('keydown', onKey, true);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
    else wire();
  })();
}
