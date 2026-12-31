/* ============================================================
   Cut card, Notch: From / To.

   The notch is set by where its middle sits (the blade's slider) and how wide
   it is (Notch width). A notch meant to clear a tab is known by its ends
   instead - "from 0 to 10 up the wall" - and working that back to a middle and
   a width by hand is a sum to get wrong. From and To are the notch's two ends:
   typed, they set the slider to the middle and Notch width to the gap; the
   slider and the width moved, they follow.

   On which scale. With the blade lying flat (its plane level on the plate) the
   ends are heights up from the bottom of the piece, whichever way the slider
   happens to count (a flat blade's slider can run down from the top). Any other
   way the blade stands, they are on the slider's own scale.

   The slider steps in 0.1 mm, so the middle the ends ask for can sit off its
   grid: the slider goes to the nearest step and the notch carries the rest
   (state.cutBlade.nshift, app-cut.js cutBladeSpec), so the ends are exactly
   the numbers typed - until the slider is moved.
   ============================================================ */

/** How the slider's mm reads as From / To: { flat, toUser(mm), toMm(u) }, or null with no piece. */
function cutNotchSpanMap(m) {
  const f = m ? cutFrame(m) : null;
  if (!f) return null;
  const same = { flat: false, toUser: mm => mm, toMm: u => u };
  if (!f.mesh) return same;
  f.mesh.updateMatrixWorld(true);
  const nW = f.normal.clone().transformDirection(f.mesh.matrixWorld);
  if (Math.abs(nW.y) < 0.98) return same;
  // The plane is n.x = origin + mm in the piece's frame; its height on the plate, from the piece's bottom.
  const yAt = mm => f.normal.clone().multiplyScalar(f.origin + mm).applyMatrix4(f.mesh.matrixWorld).y;
  const bottom = new THREE.Box3().setFromObject(f.mesh).min.y;
  const y0 = yAt(0) - bottom, s = yAt(1) - yAt(0);
  if (!(Math.abs(s) > 1e-6)) return same;
  return { flat: true, toUser: mm => y0 + s * mm, toMm: u => (u - y0) / s };
}

// two places: an end typed as 1.25 reads back 1.25 (to one place it read 1.3, and typing the other end then took that)
const r1Span = v => String(Math.round(v * 100) / 100);

/** The From / To boxes read off the blade: its middle and Notch width. */
function cutNotchSpanSync() {
  if (typeof document === 'undefined') return;
  const from = document.getElementById('cut-notch-from'), to = document.getElementById('cut-notch-to');
  const label = document.getElementById('cut-notch-span-label');
  const b = state.cutBlade, m = getActiveModel();
  // Turn 90: the button shows it, and From / To - ends along the blade's travel - have nothing to say then
  const turn = document.getElementById('btn-cut-notch-turn');
  if (turn && b) turn.setAttribute('aria-pressed', b.nturn ? 'true' : 'false');
  const spanRow = from && from.closest('.cut-slide-row');
  if (spanRow && b) spanRow.hidden = !!b.nturn;
  cutNotchLengthSync();
  if (!from || !to || !b || b.mode !== 'notch' || !m) return;
  const info = getCutPlaneLocal(m), map = cutNotchSpanMap(m);
  if (!info || !map) return;
  const w = NSO_Notch.sizes(b).kerf, mid = info.mm + (info.blade && info.blade.shift || 0);
  const a = map.toUser(mid - w / 2), c = map.toUser(mid + w / 2);
  if (document.activeElement !== from) from.value = r1Span(Math.min(a, c));
  if (document.activeElement !== to) to.value = r1Span(Math.max(a, c));
  const row = from.closest('.cut-slide-row');
  const what = map.flat ? 'mm up from the bottom of the piece' : 'mm on the slider\'s scale';
  if (label) label.title = 'From / to: ' + what;
  if (row) row.title = 'Where the notch starts and ends (' + what + '). Type them and the blade moves to the middle and ' +
    'Notch width becomes the gap; move the blade or the width and they follow.';
}

/** From / To typed: the blade to the middle, Notch width to the gap. -> { mm, width } or null (refused, said why). */
function cutNotchSetSpan(fromVal, toVal) {
  const m = getActiveModel(), map = cutNotchSpanMap(m);
  const a = Number(fromVal), c = Number(toVal);
  if (!map || !isFinite(a) || !isFinite(c)) return null;
  const lo = Math.min(a, c), hi = Math.max(a, c), w = Math.round((hi - lo) * 100) / 100;
  if (!(w >= NSO_Notch.MIN_KERF_MM)) {
    if (typeof setStatus === 'function') setStatus('Notch not moved: From and To are under ' + NSO_Notch.MIN_KERF_MM + ' mm apart.', true);
    cutNotchSpanSync();
    return null;
  }
  const b = cutBladeState(), want = map.toMm((lo + hi) / 2);
  b.nwidth = w;
  b.nshift = 0;
  setCutMm(want);
  const got = getCutPlaneLocal(m).mm;
  b.nshift = want - got;              // the slider's 0.1 mm step (or its stop 1 mm in from an end): the notch carries the rest
  b.nshiftAt = got;
  cutBladeRefresh();
  return { mm: getCutPlaneLocal(m).mm, width: w };
}

/* ---- Turn 90: where the turned notch sits -------------------------------
   Turned, the notch runs the whole way along the plane the slider moves, so sliding that plane moves nothing. What
   places it is where it sits ACROSS the face - the click. So while it is turned the slider, the mm box, the arrows
   and a drag move that point: mm up from the bottom when "across" is upward on the piece, else from the low side. */

/** The turned notch's place: { val, max, w, dir, axis, up, info }, or null when the blade is not a turned notch. */
function cutNotchTurnedState(info) {
  const b = state.cutBlade;
  if (!b || b.mode !== 'notch' || !b.nturn) return null;
  const m = getActiveModel();
  const f = info || (m ? getCutPlaneLocal(m) : null);
  if (!f || !f.blade || !f.blade.turned) return null;
  const w = f.blade.entry.wAxis, name = ['x', 'y', 'z'][w], upw = f.upCut.getComponent(w);
  const dir = upw < -0.5 ? -1 : 1, lo = f.bbox.min[name], hi = f.bbox.max[name];
  return { val: dir > 0 ? f.blade.wCentre - lo : hi - f.blade.wCentre, max: hi - lo,
           w: w, dir: dir, up: Math.abs(upw) > 0.5, info: f };
}

/** Move the clicked place `delta` mm along the cut frame's axis `ax`, staying on the face. */
function cutNotchShift(f, ax, delta) {
  const at = state.cutBladeAt, d = f.blade.entry.dAxis;
  if (!at || !delta) return;
  const step = new THREE.Vector3().setComponent(ax, delta);
  if (at.normal) {
    // a face that slopes across the notch: go in or out with it
    const n = at.normal.clone();
    if (f.turn) n.transformDirection(f.turn);
    const nd = n.getComponent(d);
    if (Math.abs(nd) >= NSO_Notch.LEAN_MIN) step.setComponent(d, -n.getComponent(ax) * delta / nd);
  }
  if (f.frame) step.applyMatrix4(f.frame);
  at.local.add(step);
}

/** The slider, the box and the arrows while turned: the notch's middle to `mm`, on the 0.1 mm grid, on the piece. */
function cutNotchTurnedSet(mm) {
  const st = cutNotchTurnedState();
  if (!st || !isFinite(mm)) return;
  const want = Math.min(st.max, Math.max(0, Math.round(mm * 10) / 10));
  cutNotchShift(st.info, st.w, st.dir * (want - st.val));
  syncCutUI();
  updateCutHelper();
}

/* ---- Notch length, and moving a short notch along its run -------------- */

/** Where a short notch sits along its run: { val, min, max, dir, up, info }, or null when it runs the whole face. */
function cutNotchAlongState(info) {
  const m = getActiveModel();
  const f = info || (m ? getCutPlaneLocal(m) : null);
  const run = f && f.blade && f.blade.run;
  if (!run || !run.short || !state.cutBladeAt || state.cutBladeAt.modelId !== (m && m.id)) return null;
  const upw = f.upCut.getComponent(run.axis), dir = upw < -0.5 ? -1 : 1;
  return { val: dir > 0 ? run.centre - run.lo : run.hi - run.centre, min: run.len / 2, max: run.full - run.len / 2,
           dir: dir, up: Math.abs(upw) > 0.5, info: f };
}

function cutNotchAlongSet(mm) {
  const st = cutNotchAlongState();
  if (!st || !isFinite(mm)) return;
  const run = st.info.blade.run, want = Math.min(st.max, Math.max(st.min, Math.round(mm * 10) / 10));
  cutNotchShift(st.info, run.axis, (st.dir > 0 ? run.lo + want : run.hi - want) - run.raw);
  syncCutUI();
  updateCutHelper();
}

/** Notch length, mm. The face's whole length, or more, is "full": it then follows whatever face is clicked. */
function cutNotchLengthSet(mm) {
  const m = getActiveModel(), info = m ? getCutPlaneLocal(m) : null;
  const run = info && info.blade && info.blade.run;
  if (!run || !isFinite(mm) || !(mm > 0)) return;
  cutBladeState().nlen = mm >= run.full - 0.05 ? null : Math.max(NSO_Notch.MIN_WIDTH_MM, mm);
  cutBladeRefresh();
}

/** The Length and Along rows read off the blade. */
function cutNotchLengthSync() {
  const row = document.getElementById('cut-notch-len-row'), along = document.getElementById('cut-notch-along-row');
  const b = state.cutBlade, m = getActiveModel();
  if (!row || !along || !b) return;
  const info = b.mode === 'notch' && m ? getCutPlaneLocal(m) : null;
  const run = info && info.blade && info.blade.run;
  const st = run ? cutNotchAlongState(info) : null;
  row.hidden = !run;
  along.hidden = !st;
  const put = (id, val, min, max) => {
    const el = document.getElementById(id);
    if (!el || document.activeElement === el) return;          // in the hand: its scale and value are left alone
    el.min = String(min); el.max = String(max); el.value = String(val);
  };
  const r1 = v => Math.round(v * 10) / 10;
  if (run) {
    put('cut-notch-len-s', r1(run.len), 0.2, r1(run.full));
    put('cut-notch-len', r1(run.len), 0.2, 1000);
  }
  if (st) {
    put('cut-notch-along-s', r1(st.val), r1(st.min), r1(st.max));
    put('cut-notch-along', r1(st.val), r1(st.min), r1(st.max));
    along.title = 'Where the middle of the notch sits along its length, mm ' + (st.up ? 'up from the bottom' : 'from the low side') + '.';
  }
}

/** A drag while the notch is turned or short: it moves about on the face with the pointer. False when it is neither
    (the drag is then the blade's usual slide). Read against where the drag began, so nothing is lost to the 0.1 mm
    steps, and taking hold moves nothing. */
let cutNotchGrab = null;
function cutNotchFaceDrag() {
  const b = state.cutBlade, m = getActiveModel();
  if (!b || b.mode !== 'notch' || !m) return false;
  const info = getCutPlaneLocal(m);
  const turned = cutNotchTurnedState(info), short = cutNotchAlongState(info);
  if (!turned && !short) return false;
  const mesh = cutMeshOf(m), at = state.cutBladeAt;
  if (!mesh || !at || !state.camera || !state.raycaster || !state.cutDragFrom) return true;
  mesh.updateMatrixWorld(true);
  state.raycaster.setFromCamera(state.pointer, state.camera);
  const k = ['x', 'y', 'z'].indexOf(info.axis), d = info.blade.entry.dAxis, w = info.blade.entry.wAxis;
  const normal = at.normal ? at.normal.clone() : (() => {
    const v = new THREE.Vector3().setComponent(d, 1);
    return info.frame ? v.applyMatrix4(info.frame) : v;
  })();
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal.transformDirection(mesh.matrixWorld),
    state.cutDragFrom.clone().applyMatrix4(mesh.matrixWorld));
  const hit = new THREE.Vector3();
  if (!state.raycaster.ray.intersectPlane(plane, hit)) return true;
  hit.applyMatrix4(new THREE.Matrix4().copy(mesh.matrixWorld).invert());
  if (info.turn) hit.applyMatrix4(info.turn);                  // cut frame
  if (!cutNotchGrab || cutNotchGrab.key !== state.cutDragFrom) {
    const run = short && info.blade.run;
    cutNotchGrab = { key: state.cutDragFrom, from: hit, mm: info.mm, across: turned && turned.val,
                     along: run ? run.centre : null };
    return true;
  }
  const g = cutNotchGrab, delta = hit.clone().sub(g.from);
  if (turned) {
    cutNotchTurnedSet(g.across + turned.dir * delta.getComponent(w));
  } else {
    setCutMm(g.mm + delta.getComponent(k));                    // along the blade's travel, as the slider does
  }
  const now = cutNotchAlongState();
  if (now && g.along != null) {
    const run = now.info.blade.run, to = g.along + delta.getComponent(run.axis);
    cutNotchAlongSet(now.dir > 0 ? to - run.lo : run.hi - to);
  }
  return true;
}

function cutNotchSpanWire() {
  if (typeof document === 'undefined') return;
  const from = document.getElementById('cut-notch-from'), to = document.getElementById('cut-notch-to');
  if (!from || !to || from.dataset.nsoWired === '1') return;
  from.dataset.nsoWired = '1';
  // On change (leaving the box, or Enter), not on every keystroke: half-typed, "1" of "10" would move the blade.
  const apply = () => cutNotchSetSpan(from.value, to.value);
  from.addEventListener('change', apply);
  to.addEventListener('change', apply);
  [from, to].forEach(el => el.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); el.blur(); } }));
  const turn = document.getElementById('btn-cut-notch-turn');
  if (turn) turn.addEventListener('click', () => cutNotchTurn());
  [['cut-notch-len-s', 'input', cutNotchLengthSet], ['cut-notch-len', 'change', cutNotchLengthSet],
   ['cut-notch-along-s', 'input', cutNotchAlongSet], ['cut-notch-along', 'change', cutNotchAlongSet]].forEach(w => {
    const el = document.getElementById(w[0]);
    if (el) el.addEventListener(w[1], () => w[2](Number(el.value)));
  });
}

/** Notch Turn 90: the width runs across the face (centred on the click) and the notch runs the face's length, or back. */
function cutNotchTurn(on) {
  const b = cutBladeState();
  b.nturn = on == null ? !b.nturn : !!on;
  cutBladeRefresh();
  return b.nturn;
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', cutNotchSpanWire);
  else cutNotchSpanWire();
}
