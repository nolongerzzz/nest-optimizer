#!/usr/bin/env node
// Headless self-test for nso_lathe.js (the Lathe) and the shaped pull it added to app-wheel.js.
//
//   node tools/nso_lathe_test.js        exit 0 = every gate held
//
// Loads the shipped files with vm in index.html's order (nso_stock.js, app-sculpt.js,
// app-extend.js, app-wheel.js, nso_lathe.js), as tools/nso_wheel_test.js does.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const ctx = {
  Math, Map, Set, console, Array, Object, Number, String, JSON, isFinite, Error, Date,
  Float32Array, Float64Array, Int32Array, Uint32Array, Uint8Array, ArrayBuffer,
  NSO_Thickness: require(path.join(ROOT, 'nso_thickness.js')),
  NSO_Printer: require(path.join(ROOT, 'nso_printer.js'))
};
vm.createContext(ctx);
for (const f of ['nso_stock.js', 'app-sculpt.js', 'app-extend.js', 'app-wheel.js', 'nso_lathe.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
}
const W = ctx;

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ok    ' + name + (detail ? '   ' + detail : '')); }
  else { fail++; console.log('  FAIL  ' + name + (detail ? '   ' + detail : '')); }
}
const near = (a, b, t) => Math.abs(a - b) <= t;

/* the pieces: a thrown vase read back from its mesh (what the Lathe sees), and a solid spindle */
const vrec = W.NSO_wheelNewRecipe({}); vrec.open = 0.85; vrec.tall = 2.5; vrec.ball.wall = 2.5;
const vaseRead = W.NSO_wheelRelathe(W.NSO_wheelRevolve(W.NSO_wheelBuild(vrec).piece));
const vase = vaseRead.piece;
const srec = W.NSO_wheelNewRecipe({}); srec.ball.ballRadius = 20;
const solid = W.NSO_wheelRelathe(W.NSO_wheelRevolve(W.NSO_wheelBuild(srec).piece)).piece;
const span = p => W.NSO_wheelSpan(p.outer);
const H = p => span(p).hi - span(p).lo;

console.log('\n1. the new falloffs');
for (const k of ['bell', 'bead', 'vee', 'cosine', 'biweight']) {
  const f = W.NSO_wheelFalloff(k);
  check(k + ': 1 at the centre, 0 at the end of its reach, never rising', near(f(0), 1, 1e-12) && near(f(1), 0, 1e-12) &&
    [0, 0.1, 0.3, 0.5, 0.7, 0.9, 1].every((u, i, a) => i === 0 || f(u) <= f(a[i - 1]) + 1e-12));
}

console.log('\n2. the shaped pull (flat top, a reach of its own each side)');
{
  const solidB = W.NSO_latheBase(solid); solidB.budget.added = 1e15;    // the Lathe's: only the wall gates it
  const zc = span(solid).lo + 0.5 * H(solid), dr = 2, flat = 3, tLo = 2, tHi = 8;
  const r = W.NSO_wheelPull(solidB, { z: zc, dr: dr, flat: flat, taperLo: tLo, taperHi: tHi, kernel: 'cosine', refine: true });
  check('it is done', r.ok, r.reason);
  const d = z => W.NSO_wheelRadiusAt(r.piece.outer, z) - W.NSO_wheelRadiusAt(solid.outer, z);
  check('the full Amount all across the flat top', [-flat, -1.5, 0, 1.5, flat].every(o => near(d(zc + o), dr, 0.03)), [-flat, 0, flat].map(o => d(zc + o).toFixed(3)).join(' '));
  check('nothing past the reach below (2 mm) and above (8 mm)', near(d(zc - flat - tLo - 0.3), 0, 0.02) && near(d(zc + flat + tHi + 0.3), 0, 0.02));
  check('...and the long side is still pulling where the short side has stopped', d(zc + flat + 4) > 0.5 && near(d(zc - flat - 2.1), 0, 0.02),
    d(zc + flat + 4).toFixed(3) + ' vs ' + d(zc - flat - 2.1).toFixed(3));
}

console.log('\n3. the Lathe: as many pulls as you like');
{
  const r = W.NSO_latheNewRecipe();
  const shapes = ['smooth', 'round', 'bell', 'bead', 'vee'];
  for (let i = 0; i < 20; i++) r.pulls.push(W.NSO_latheNewPull({ z: (i + 0.5) / 20, dr: i % 2 ? -0.6 : 0.8, wide: 0.02, shape: shapes[i % 5] }));
  const t0 = Date.now();
  const b = W.NSO_latheBuild(vase, r);
  const ms = Date.now() - t0;
  check('twenty pulls, every one cutting', b.ok && b.pulls.length === 20 && b.pulls.every(s => s.state === 'ok'), b.pulls.map(s => s.state[0]).join(''));
  check('fast enough to preview (' + ms + ' ms)', ms < 1500);
  check('Keep height: the piece is as tall as it was', near(H(b.piece), H(vase), 1e-6), H(vase).toFixed(3) + ' -> ' + H(b.piece).toFixed(3));
  check('the wall clears the nozzle floor', W.NSO_wheelWall(b.piece).pass);
  r.keep = 'clay';
  const c = W.NSO_latheBuild(vase, r);
  check('Keep clay: the volume is conserved (the height gives)', near(W.NSO_wheelVolume(c.piece), W.NSO_wheelVolume(vase), 1e-6 * W.NSO_wheelVolume(vase)) && !near(H(c.piece), H(vase), 1e-3),
    W.NSO_wheelVolume(vase).toFixed(1) + ' / ' + W.NSO_wheelVolume(c.piece).toFixed(1));
}

console.log('\n4. a pull\'s own switches');
{
  const r = W.NSO_latheNewRecipe();
  r.pulls.push(W.NSO_latheNewPull({ z: 0.5, dr: 3, wide: 0.1 }));
  const on = W.NSO_latheBuild(vase, r);
  r.pulls[0].on = false;
  const off = W.NSO_latheBuild(vase, r);
  check('a parked pull cuts nothing', off.pulls[0].state === 'off' && W.NSO_wheelSameProfile(off.piece, W.NSO_latheBase(vase)));
  check('...and an empty recipe is the piece as it was read', W.NSO_wheelSameProfile(W.NSO_latheBuild(vase, W.NSO_latheNewRecipe()).piece, W.NSO_latheBase(vase)) &&
    W.NSO_latheIsEmpty(r) && !W.NSO_latheIsEmpty({ pulls: [], trim: 1 }));
  r.pulls[0].on = true;
  const zc = span(vase).lo + 0.5 * H(vase);
  const iBefore = W.NSO_wheelRadiusAt(vase.inner, zc), iFollow = W.NSO_wheelRadiusAt(on.piece.inner, zc);
  r.pulls[0].wall = 'outside';
  const outside = W.NSO_latheBuild(vase, r);
  const iOut = W.NSO_wheelRadiusAt(outside.piece.inner, zc);
  check('Wall Follow: the inside moves with the outside', near(iFollow - iBefore, 3, 0.05), (iFollow - iBefore).toFixed(3));
  check('Wall Outside: the inside stays put and the wall is 3 mm thicker there', near(iOut, iBefore, 1e-6) &&
    near(W.NSO_wheelRadiusAt(outside.piece.outer, zc) - iOut, W.NSO_wheelRadiusAt(vase.outer, zc) - iBefore + 3, 0.05));
  r.pulls[0].dr = -20;
  const deep = W.NSO_latheBuild(vase, r);
  check('an Outside groove deeper than the wall is held at the nozzle floor, and says so', deep.ok && deep.pulls[0].state === 'clamped' &&
    /nozzle floor/.test(deep.notes.join(' ')) && W.NSO_wheelWall(deep.piece).pass, deep.notes[0]);
  r.pulls[0].wall = 'follow'; r.pulls[0].dr = 2;
  const s1 = W.NSO_latheBuild(vase, r);
  r.pulls[0].shape = 'vee';
  const s2 = W.NSO_latheBuild(vase, r);
  check('the Shape changes the cut', !W.NSO_wheelSameProfile(s1.piece, s2.piece));
  r.pulls[0].lean = 0.8;
  const s3 = W.NSO_latheBuild(vase, r);
  const g = W.NSO_lathePullGeom(vase, r.pulls[0]);
  check('Lean moves the reach upward: longer above than below', g.taperHi > 5 * g.taperLo && !W.NSO_wheelSameProfile(s2.piece, s3.piece), g.taperLo.toFixed(2) + ' / ' + g.taperHi.toFixed(2));
}

console.log('\n5. the order is the recipe\'s');
{
  const a = W.NSO_latheNewPull({ z: 0.3, dr: 2, wide: 0.1 }), b = W.NSO_latheNewPull({ z: 0.7, dr: -1.5, wide: 0.1, shape: 'bead' });
  const ab = W.NSO_latheBuild(vase, { pulls: [a, b], keep: 'height' }), ba = W.NSO_latheBuild(vase, { pulls: [b, a], keep: 'height' });
  check('two pulls that do not touch come out the same either way round', ab.ok && ba.ok &&
    near(W.NSO_wheelVolume(ab.piece), W.NSO_wheelVolume(ba.piece), 1e-3 * W.NSO_wheelVolume(vase)));
  const clone = W.NSO_latheCloneRecipe({ pulls: [a, b], keep: 'clay', trim: 1, rim: 0, segments: 128 });
  check('a recipe clones whole (pulls copied, not shared)', clone.pulls[0] !== a && clone.pulls[0].id === a.id && clone.keep === 'clay' && clone.segments === 128 &&
    W.NSO_latheSameRecipe(clone, { pulls: [a, b], keep: 'clay', trim: 1, rim: 0, segments: 128 }));
}

console.log('\n6. the whole piece');
{
  const t = W.NSO_latheBuild(vase, { pulls: [], keep: 'height', trim: 2 });
  check('Trim takes 2 mm off the base', near(span(t.piece).lo - span(vase).lo, 2, 1e-6));
  const big = W.NSO_latheBuild(vase, { pulls: [], keep: 'height', trim: 999 });
  check('...and stops short of the cavity floor, saying so', big.ok && /held/.test(big.notes.join(' ')) && W.NSO_wheelWall(big.piece).pass, big.notes[0]);
  const sg = W.NSO_latheBuild(solid, { pulls: [], keep: 'height', segments: 160 });
  check('Facets: the piece is turned with 160 flats', sg.piece.segments === 160 && W.NSO_wheelRevolve(sg.piece).length > W.NSO_wheelRevolve(solid).length);
  const reb = W.NSO_latheBuild(vase, { pulls: [W.NSO_latheNewPull({ z: 0.5, dr: 0, wall: 'rebuild' })], keep: 'height' });
  check('Wall Rebuild with no Amount still rebuilds the inside (a real edit)', reb.ok && reb.pulls[0].state === 'ok');
  check('a solid piece ignores the wall switches (there is no inside)', W.NSO_latheBuild(solid, { pulls: [W.NSO_latheNewPull({ z: 0.5, dr: 0, wall: 'rebuild' })] }).pulls[0].state === 'idle');
  check('the description reads the size, the volume change and how many cut', /Ø[\d.]+ × [\d.]+ mm, [\d.]+ cm³/.test(W.NSO_latheDescribe(t)));
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
