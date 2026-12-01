// ===================== Lathe: turn a round piece, as many pulls as you like ==========
// The headless half of the Lathe (app-lathe.js is the card). No DOM, no Three.js, no app
// state: the same file runs under node for tools/nso_lathe_test.js and as a classic script
// in the browser.
//
// The Lathe grew out of the Pottery Wheel's "Edit on wheel" button and now stands on its
// own. It takes ANY piece that is a solid of revolution - one the wheel threw, one saved and
// re-imported, a vase from somewhere else - reads its profile from its mesh (the wheel's own
// NSO_wheelRelathe: half-plane cuts through the axis, a round check, the vessel split), and
// turns it. What it does NOT do is throw: there is no ball, no Flatten, no Open, no Lip.
// Those stay on the Wheel, which makes a piece; the Lathe works on one that exists.
//
// It borrows the wheel's geometry rather than copying it - the profile, the pull, the trim,
// the rim, the two gates (the nozzle floor on the wall, and - in Keep clay mode - the clay),
// the revolve. So app-wheel.js must be loaded first; without it this file refuses by name.
//
// ---------------------------------------------------------------------------
// THE PIECE IS A RECIPE
// ---------------------------------------------------------------------------
// Like the wheel's sliders, the Lathe never bakes. It holds the profile it read (the BASE)
// and a recipe, and rebuilds the piece from the base every time anything moves:
//
//   base  ->  pull 1  ->  pull 2  ->  ...  ->  pull n  ->  trim  ->  rim +
//
// so every pull stays editable, in any order, for as long as the piece is on the Lathe.
//
// recipe = {
//   pulls  [ pull, ... ]      as many as you like, applied top of the list first
//   keep   'height'           the pulls move the wall and the piece keeps its height (clay
//                             comes and goes, as on a real lathe) - the default
//          'clay'            the wheel's rule: the clay is conserved, so pulling the wall out
//                             makes the piece a little shorter and pushing it in taller
//   trim   mm off the base, leaving a flat foot (0: none)
//   rim    mm added at the rim, by Extend (needs a straight wall; 0: none)
//   segments  facets round the piece (null: the wheel's 96)
// }
//
// pull = {
//   on     false parks it: kept in the list, applied nowhere
//   name   what the list calls it ('' -> "Pull n")
//   z      where, as a fraction of the piece's height (0 the foot, 1 the rim), measured on the
//          piece as it is when this pull's turn comes
//   dr     mm out (+) or in (-) at its centre
//   wide   how far it reaches either side, as a fraction of the height
//   flat   a flat top this far either side of z (fraction of the height) at the full dr: a band
//   lean   -1 .. 1: the reach shifts below (-) or above (+) z, a lopsided belly or a shoulder
//   shape  smooth  the wheel's own cosine (Tube Edge's Smooth neck)  - leaves the wall tangent
//          round   the strict API's biweight - a fuller, rounder swell
//          bell    a Gaussian - a long soft swell with a narrow crown
//          bead    a half-round bead out, a cove in - meets the wall square
//          vee     straight flanks - a V groove in, a crisp ridge out
//   wall   follow   (an open piece) the inside moves with the outside: the wall keeps its thickness
//          outside  only the outside moves: the wall gets thicker or thinner there (a groove cut
//                   into the wall, a band standing proud of it) - held by the nozzle floor
//          rebuild  the inside is rebuilt from the new outside at the piece's wall thickness
// }
//
// A pull that cannot be done whole is CLAMPED to as much as the wall (and in Keep clay mode,
// the clay) allows, and says so - the wheel's NSO_wheelPullClamped. A limit is never a dead
// slider.

var NSO_LATHE_SHAPES = { smooth: 'cosine', round: 'biweight', bell: 'bell', bead: 'bead', vee: 'vee' };
var NSO_LATHE_SHAPE_NAMES = { smooth: 'Smooth', round: 'Round', bell: 'Bell', bead: 'Bead', vee: 'V' };
var NSO_LATHE_WALLS = { follow: 'Follow', outside: 'Outside only', rebuild: 'Rebuild inside' };
var NSO_LATHE_LEAN_MAX = 0.9;          // a lean of 1 would leave one side no reach at all - a cliff

function NSO_latheNeedWheel() {
  if (typeof NSO_wheelPullClamped !== 'function' || typeof NSO_wheelRelathe !== 'function') {
    throw new Error('app-wheel.js is not loaded - the Lathe turns with the Pottery Wheel\'s profile engine and will not carry a copy of it');
  }
}

var NSO_latheSeq = 0;
function NSO_latheNewPull(over) {
  NSO_latheSeq++;
  return Object.assign({ id: 'p' + Date.now().toString(36) + NSO_latheSeq, on: true, name: '',
                         z: 0.5, dr: 0, wide: 0.2, flat: 0, lean: 0, shape: 'smooth', wall: 'follow' }, over || {});
}

function NSO_latheNewRecipe() {
  return { pulls: [], keep: 'height', trim: 0, rim: 0, segments: null };
}

function NSO_latheClonePull(p) { return Object.assign({}, p); }

function NSO_latheCloneRecipe(r) {
  r = r || NSO_latheNewRecipe();
  return { pulls: (r.pulls || []).map(NSO_latheClonePull), keep: r.keep === 'clay' ? 'clay' : 'height',
           trim: r.trim || 0, rim: r.rim || 0, segments: r.segments || null };
}

function NSO_latheSameRecipe(a, b) {
  return JSON.stringify(NSO_latheCloneRecipe(a)) === JSON.stringify(NSO_latheCloneRecipe(b));
}

function NSO_latheIsEmpty(r) {
  if (!r) return true;
  if ((r.trim || 0) > 1e-9 || (r.rim || 0) > 1e-9 || r.segments) return false;
  for (var i = 0; i < (r.pulls || []).length; i++) {
    var p = r.pulls[i];
    if (p.on !== false && Math.abs(p.dr || 0) > 1e-9) return false;
    if (p.on !== false && p.wall === 'rebuild') return false;
  }
  return true;
}

function NSO_latheLabel(p, i) { return (p && p.name) ? p.name : 'Pull ' + (i + 1); }

/* The piece the Lathe turns, from the one it read. In Keep height mode a lathe is not bound
   by a ball of clay - the budget is opened right up and only the wall floor gates a pull. */
function NSO_latheBase(piece) {
  var V = NSO_wheelVolume(piece);
  var b = {
    outer: NSO_wheelClone(piece.outer), inner: piece.inner ? NSO_wheelClone(piece.inner) : null,
    nozzle: piece.nozzle, wall: piece.wall, segments: piece.segments, target: piece.target || null, sizing: piece.sizing || null,
    ops: (piece.ops || ['loaded']).slice(), budget: { start: V, added: 0, trimmed: 0 }
  };
  if (piece.press) b.press = piece.press;
  return b;
}

function NSO_latheRMax(piece) {
  var r = 0, i;
  for (i = 0; i < piece.outer.length; i++) if (piece.outer[i].r > r) r = piece.outer[i].r;
  return r;
}

/* The numbers a pull turns into on the piece as it is now: where (mm), how wide each side (mm),
   the flat top (mm). Shared with the card's handles and rings, so what is drawn is what is cut. */
function NSO_lathePullGeom(piece, p) {
  var sp = NSO_wheelSpan(piece.outer), H = Math.max(1e-6, sp.hi - sp.lo);
  var z = sp.lo + Math.min(1, Math.max(0, p.z == null ? 0.5 : p.z)) * H;
  var half = Math.max(0.5, (p.wide == null ? 0.2 : p.wide) * H);
  var lean = Math.max(-1, Math.min(1, p.lean || 0)) * NSO_LATHE_LEAN_MAX;
  var flat = Math.max(0, (p.flat || 0) * H);
  return { z: z, H: H, lo: sp.lo, hi: sp.hi, flat: flat, taperLo: half * (1 - lean), taperHi: half * (1 + lean),
           from: z - flat - half * (1 - lean), to: z + flat + half * (1 + lean) };
}

/* Build what a recipe says, on a base. Never refuses a pull that has a smaller version of
   itself: it clamps and says so in `notes` and in that pull's own entry of `pulls`.
     { ok, piece, notes: [..], pulls: [{ state: 'off'|'idle'|'ok'|'clamped'|'refused', note, got }],
       ranges: { dr: { min, max }, trim: { max }, rim: { max } }, volume: { before, after } }   */
function NSO_latheBuild(base, recipe) {
  NSO_latheNeedWheel();
  if (!base || !base.outer || base.outer.length < 2) return { ok: false, reason: 'nothing on the Lathe' };
  recipe = recipe || NSO_latheNewRecipe();
  var piece = NSO_latheBase(base), notes = [], per = [], R = {};
  var conserve = recipe.keep === 'clay';
  if (!conserve) piece.budget.added = 1e15;        // a lathe is not short of clay - only the wall stops it
  var floor = NSO_wheelFloor(piece.nozzle);
  var rMax0 = NSO_latheRMax(piece);
  R.dr = { min: -Math.max(5, NSO_wheelStep(rMax0, 0.5, false)), max: Math.max(5, NSO_wheelStep(rMax0, 0.5, false)) };

  var pulls = recipe.pulls || [];
  for (var i = 0; i < pulls.length; i++) {
    var p = pulls[i], tag = NSO_latheLabel(p, i) + ': ';
    if (p.on === false) { per.push({ state: 'off' }); continue; }
    var rebuild = p.wall === 'rebuild' && !!piece.inner;
    if (!(Math.abs(p.dr || 0) > 1e-9) && !rebuild) { per.push({ state: 'idle' }); continue; }
    var g = NSO_lathePullGeom(piece, p);
    var opts = {
      z: g.z, dr: p.dr || 0, flat: g.flat, taperLo: g.taperLo, taperHi: g.taperHi, taper: Math.max(g.taperLo, g.taperHi),
      kernel: NSO_LATHE_SHAPES[p.shape] || 'cosine', refine: true, conserve: conserve,
      carryInner: p.wall !== 'outside', reshapeWall: rebuild
    };
    var r = rebuild && !(Math.abs(p.dr || 0) > 1e-9) ? NSO_wheelPull(piece, opts) : NSO_wheelPullClamped(piece, opts);
    if (r.ok) {
      piece = r.piece;
      if (r.clamped) {
        per.push({ state: 'clamped', got: r.got, note: 'held to ' + Math.round(100 * r.got) + '% - ' + r.limit });
        notes.push(tag + 'held to ' + (opts.dr * r.got).toFixed(1) + ' of ' + opts.dr.toFixed(1) + ' mm - ' + r.limit);
      } else per.push({ state: 'ok', got: 1 });
    } else {
      var why = NSO_wheelFirstSentence(r.reason || 'refused');
      per.push({ state: 'refused', note: why });
      notes.push(tag + why);
    }
  }

  /* TRIM: a flat foot, stopping short of the cavity floor */
  var ts = NSO_wheelSpan(piece.outer);
  var tmax = piece.inner ? piece.inner[0].z - floor - 0.1 : ts.hi - floor - 0.1;
  R.trim = { max: Math.max(0, tmax - ts.lo) };
  if (recipe.trim > 1e-9) {
    var zt = Math.min(ts.lo + recipe.trim, tmax);
    if (zt > ts.lo + 1e-6) {
      var t = NSO_wheelTrim(piece, { z: zt });
      if (t.ok) {
        piece = t.piece;
        if (ts.lo + recipe.trim > tmax + 1e-6) notes.push('Trim held to ' + (tmax - ts.lo).toFixed(1) + ' mm - the cavity floor is there');
      } else notes.push('Trim: ' + NSO_wheelFirstSentence(t.reason));
    } else notes.push('Trim: nothing to take off the base');
  }

  /* RIM +: Extend, on the straightest band of the wall */
  R.rim = { max: Math.max(20, NSO_wheelStep(NSO_wheelHeightOf(piece), 1, false)) };
  if (recipe.rim > 1e-9) {
    if (!conserve) piece.budget.added = 1e15;
    var rm = NSO_wheelExtendRim(piece, { delta: recipe.rim });
    if (rm.ok) piece = rm.piece;
    else notes.push('Rim + needs a straight wall' + (/best run is ([\d.]+) mm/.test(rm.reason) ? ' (the best run is ' + /best run is ([\d.]+) mm/.exec(rm.reason)[1] + ' mm)' : ''));
  }

  if (recipe.segments) piece.segments = Math.max(12, Math.min(512, Math.round(recipe.segments)));
  return { ok: true, piece: piece, notes: notes, pulls: per, ranges: R,
           volume: { before: NSO_wheelVolume(base), after: NSO_wheelVolume(piece) } };
}

/* One line on what is on the Lathe: its size, and the volume against what it started as. */
function NSO_latheDescribe(b) {
  var p = b.piece, rMax = NSO_latheRMax(p);
  if (p.inner) for (var i = 0; i < p.inner.length; i++) if (p.inner[i].r > rMax) rMax = p.inner[i].r;
  var dv = b.volume.after - b.volume.before;
  var line = 'Ø' + (2 * rMax).toFixed(1) + ' × ' + NSO_wheelHeightOf(p).toFixed(1) + ' mm, ' +
    (b.volume.after / 1000).toFixed(2) + ' cm³';
  if (Math.abs(dv) > 0.5) line += ' (' + (dv > 0 ? '+' : '') + (dv / 1000).toFixed(2) + ')';
  var on = 0;
  b.pulls.forEach(function (s) { if (s.state === 'ok' || s.state === 'clamped') on++; });
  line += ', ' + on + ' pull' + (on === 1 ? '' : 's') + ' cutting';
  return line;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { NSO_latheNewPull: NSO_latheNewPull, NSO_latheNewRecipe: NSO_latheNewRecipe, NSO_latheBuild: NSO_latheBuild };
}
