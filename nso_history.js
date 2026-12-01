/* ============================================================
   One editable history per piece, shared by the Lathe and the Router. docs/HISTORY.md.

   Headless: no DOM, no Three.js. Runs under node (tools/nso_history_test.js) and as a classic
   script in the page. Needs nso_lathe.js (+ app-wheel.js) for a Lathe step and nso_router.js
   (+ nso_csg.js) for a Router step. app-history.js is the page's half: it keeps the history on
   the piece, carries it through Undo and through a pose bake, and bakes it when some other tool
   rewrites the mesh.

   history = {
     v      NSO_HISTORY_VERSION - the format, for a saved project
     base   the mesh the history starts from (raw frame: Z up, mm). The same array as the piece's
            mesh while there are no steps; a second copy once there are
     steps  in replay order. At most one Lathe step, and it is always first: turning makes the
            piece round, and a Router cut made after it is made on the turned piece
              { kind: 'lathe',  piece, recipe, frame }   piece: the profile the Lathe read (the
                       Wheel's { outer, inner, ... }); recipe: its pulls; frame: where the turned
                       piece sits in the raw frame ({ R: 3 x 3 rows, t }: raw = R p + t)
              { kind: 'router', op }                     an operation (nso_router.js), which also
                       keeps what it last removed: op.removed, op.removedKey, op.drift
     soup   the mesh the history made - the piece's mesh while the history holds
     baked  { by, steps } when another tool rewrote the mesh and the steps before it were baked in
   }

   A history object is never edited in place: every change makes a new one, so an Undo entry that
   holds the old one by reference holds exactly what the piece had.
   ============================================================ */

var NSO_HISTORY_VERSION = 1;
var NSO_HISTORY_DRIFT = 0.05;          // a cut whose removed volume moves by more than this (of itself) is flagged

function NSO_historyNew(base) { return { v: NSO_HISTORY_VERSION, base: base, steps: [], soup: base }; }

function NSO_historyLathe(h) {
  var s = h && h.steps;
  for (var i = 0; s && i < s.length; i++) if (s[i].kind === 'lathe') return s[i];
  return null;
}
function NSO_historyRouterOps(h) {
  return ((h && h.steps) || []).filter(function (s) { return s.kind === 'router'; }).map(function (s) { return s.op; });
}

/* A new history with these steps (the Lathe step, or null, then the Router ops). */
function NSO_historyWith(h, latheStep, ops) {
  var steps = [];
  if (latheStep) steps.push(latheStep);
  (ops || []).forEach(function (op, i) { var o = JSON.parse(JSON.stringify(op)); o.order = i; steps.push({ kind: 'router', op: o }); });
  return { v: NSO_HISTORY_VERSION, base: h.base, steps: steps, soup: h.soup };
}

/* ------------------------------------------------------------ frames: raw = R p + t */
function NSO_frameIdentity() { return { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] }; }
function NSO_frameApplyP(F, p) {
  var R = F.R;
  return [R[0][0] * p[0] + R[0][1] * p[1] + R[0][2] * p[2] + F.t[0],
          R[1][0] * p[0] + R[1][1] * p[1] + R[1][2] * p[2] + F.t[1],
          R[2][0] * p[0] + R[2][1] * p[1] + R[2][2] * p[2] + F.t[2]];
}
function NSO_frameApplyV(F, v) { return NSO_frameApplyP({ R: F.R, t: [0, 0, 0] }, v); }
function NSO_frameCompose(A, B) {          // A after B
  var R = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (var i = 0; i < 3; i++) for (var j = 0; j < 3; j++) R[i][j] = A.R[i][0] * B.R[0][j] + A.R[i][1] * B.R[1][j] + A.R[i][2] * B.R[2][j];
  return { R: R, t: NSO_frameApplyP(A, B.t) };
}
function NSO_frameIsIdentity(F) {
  if (!F) return true;
  for (var i = 0; i < 3; i++) { if (Math.abs(F.t[i]) > 1e-12) return false; for (var j = 0; j < 3; j++) if (Math.abs(F.R[i][j] - (i === j ? 1 : 0)) > 1e-12) return false; }
  return true;
}
function NSO_frameSoup(F, soup) {
  var out = new Float32Array(soup.length);
  for (var i = 0; i < soup.length; i += 3) {
    var p = NSO_frameApplyP(F, [soup[i], soup[i + 1], soup[i + 2]]);
    out[i] = p[0]; out[i + 1] = p[1]; out[i + 2] = p[2];
  }
  return out;
}

/* ------------------------------------------------------------ replay */
var NSO_historyLatheCache = (typeof WeakMap === 'function') ? new WeakMap() : null;

/* The mesh the Router starts from: the base, turned by the Lathe step if there is one. Synchronous. */
function NSO_historyStartSoup(h) {
  var ls = NSO_historyLathe(h);
  if (!ls) return h.base;
  if (NSO_historyLatheCache && NSO_historyLatheCache.has(ls)) return NSO_historyLatheCache.get(ls);
  var soup = NSO_historyLatheSoup(h.base, ls);
  if (NSO_historyLatheCache) NSO_historyLatheCache.set(ls, soup);
  return soup;
}
function NSO_historyLatheSoup(base, ls) {
  if (typeof NSO_latheIsEmpty === 'function' && NSO_latheIsEmpty(ls.recipe)) return base;    // nothing turned: the very mesh read
  var b = NSO_latheBuild(ls.piece, ls.recipe);
  if (!b.ok) return base;
  var soup = NSO_wheelRevolve(b.piece);
  return NSO_frameIsIdentity(ls.frame) ? soup : NSO_frameSoup(ls.frame, soup);
}

/* A short stable fingerprint of a string (FNV-1a), for op.removedKey. */
function NSO_historyHash(s) {
  var h = 0x811c9dc5;
  for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return ('0000000' + h.toString(16)).slice(-8);
}

/* Replay a history: the Lathe step, then every Router op in order.
   -> { ok, soup, per (one per Router op), history (a new one: soup set, each op's removed / drift updated) }
   An op keeps what it last removed. When the op itself is unchanged and that volume moves by more than
   NSO_HISTORY_DRIFT (a Lathe change moved the surface under it), op.drift = { was, now } - kept until the op
   is edited - so the card can say so. */
async function NSO_historyReplay(h) {
  var start = NSO_historyStartSoup(h), ops = NSO_historyRouterOps(h).map(function (o) { return JSON.parse(JSON.stringify(o)); });
  var b = ops.length ? await NSO_routerBuild(start, ops) : { ok: true, soup: start, per: [], notes: [] };
  ops.forEach(function (op, i) {
    var st = b.per[i] || {};
    if (st.state !== 'ok' && st.state !== 'idle') return;
    var now = st.state === 'ok' ? st.removed : 0;
    var key = NSO_historyHash(NSO_routerCutterKey(op));
    if (op.removed != null && op.removedKey === key) {
      var was = op.drift ? op.drift.was : op.removed;
      if (Math.abs(now - was) > NSO_HISTORY_DRIFT * Math.max(was, 1e-6)) op.drift = { was: was, now: now };
      else delete op.drift;
    } else delete op.drift;
    op.removed = now; op.removedKey = key;
    if (op.drift) st.drift = op.drift;
  });
  var nh = NSO_historyWith(h, NSO_historyLathe(h), ops);
  nh.soup = b.soup;
  return { ok: true, soup: b.soup, per: b.per, notes: b.notes, history: nh };
}

/* ------------------------------------------------------------ a rigid turn of the piece
   The mesh was turned (raw' = A raw, A rigid): turn the history with it, so every step stays
   editable - the base, each Router op's face frame, the Lathe step's frame. newSoup is the turned mesh,
   which the history then holds. */
function NSO_historyCarry(h, A, newSoup) {
  if (!h || !h.steps.length) return NSO_historyNew(newSoup);
  var steps = h.steps.map(function (s) {
    if (s.kind === 'lathe') return { kind: 'lathe', piece: s.piece, recipe: s.recipe, frame: NSO_frameCompose(A, s.frame || NSO_frameIdentity()) };
    var op = JSON.parse(JSON.stringify(s.op)), T = op.target;
    if (T && T.kind === 'face') {
      T.origin = NSO_frameApplyP(A, T.origin);
      T.n = NSO_frameApplyV(A, T.n); T.u = NSO_frameApplyV(A, T.u); T.v = NSO_frameApplyV(A, T.v);
    }
    delete op.removedKey;            // its key moved with it; the volume it removes did not
    return { kind: 'router', op: op };
  });
  var out = { v: NSO_HISTORY_VERSION, base: NSO_frameSoup(A, h.base), steps: steps, soup: newSoup };
  /* the removed volumes are kept: re-key them against the turned ops so a later replay compares like with like */
  steps.forEach(function (s) { if (s.kind === 'router' && s.op.removed != null) s.op.removedKey = NSO_historyHash(NSO_routerCutterKey(s.op)); });
  return out;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    NSO_HISTORY_VERSION: NSO_HISTORY_VERSION, NSO_historyNew: NSO_historyNew, NSO_historyLathe: NSO_historyLathe,
    NSO_historyRouterOps: NSO_historyRouterOps, NSO_historyWith: NSO_historyWith, NSO_historyStartSoup: NSO_historyStartSoup,
    NSO_historyReplay: NSO_historyReplay, NSO_historyCarry: NSO_historyCarry, NSO_frameIdentity: NSO_frameIdentity,
    NSO_frameSoup: NSO_frameSoup, NSO_frameCompose: NSO_frameCompose, NSO_frameApplyP: NSO_frameApplyP
  };
}
