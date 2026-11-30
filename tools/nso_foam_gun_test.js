#!/usr/bin/env node
/* The GUN (nso_foam_gun.js): point into a gap, it fills plate to face.
   In Node, with the vendored kernel (vendor/manifold).

     node tools/nso_foam_gun_test.js       exit 0 = every gate held

   GATES
     1. a through-slot in a block: one shot fills it plate to face, the exact
        prism's volume, one closed solid, genus down by one
     2. a slot closed at the bottom: floor to face; closed at the top: plate to
        ceiling; a slot in the middle of a wall: floor to ceiling
     3. a chamber behind a 0.4 mm mouth: filled, its mouth closed flush with the
        outside; nothing past the piece's own box
     4. amount 50: half the height, half the volume
     5. a click in open air, a click above the piece: refused in words, the soup
        handed back as it went in
     6. float noise on the top and bottom faces (2e-5 mm): fills as if flat
     7. a painted wall the foam fills against stands it down; paint elsewhere does not
     8. fixtures/welded_gaps.stl (a welded part: float-noise faces, needles, a
        wall pinched to nothing, a hairline crack): its four gaps, shot one after
        another, each closed, ending with no hole through it (genus 0)
     9. the hairline slit left where the crack reached the outside: a click on the
        top face beside it (reach) fills it out to its flared mouth
    10. the notch's outer channel (its mouth shut at its narrowest by the notch
        shot): a shot into it bridges the arm's end to the S-curve
    11. FLOAT: a step between two welded faces (a ramp to the high corner), a
        V-groove down a wall, a pit in a top face, refusals, and
        fixtures/welded_step.stl's seam
    12. FLOAT across a round hole and a turned hex hole in a face: filled whole,
        no staircase of slivers left (the coax wall plate's report)
    13. SCAN and SPRAY MANY: a plate with a screw hole, slits and a sealed
        sliver - every gap found, the slivers told from the hole, filled in one
        spray to one shell; amount, refusal, cancel
    14. FLOAT across a hole through a hex boss hanging behind a plate's skin
        (the coax wall plate): the hole filled, nothing of the open back beside
        the boss
*/
'use strict';
const path = require('path');
const { readSTL } = require('./nso_stl_io.js');
const GUN = require('../nso_foam_gun.js');
const FOAM = require('../nso_foam.js');
const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0;
const FAILED = [];
function check(name, cond, detail) {
  console.log('  ' + (cond ? 'ok    ' : 'FAIL  ') + name + (detail !== undefined ? '   ' + detail : ''));
  if (cond) pass++; else { fail++; FAILED.push(name); }
}
const rel = (a, b) => Math.abs(a - b) / Math.max(1e-12, Math.abs(b));
function vol(s) {
  let v = 0;
  for (let o = 0; o + 8 < s.length; o += 9) {
    v += s[o] * (s[o + 4] * s[o + 8] - s[o + 5] * s[o + 7]) - s[o + 1] * (s[o + 3] * s[o + 8] - s[o + 5] * s[o + 6]) +
         s[o + 2] * (s[o + 3] * s[o + 7] - s[o + 4] * s[o + 6]);
  }
  return v / 6;
}
function bounds(s) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < s.length; i += 3) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], s[i + a]); hi[a] = Math.max(hi[a], s[i + a]); }
  return { lo, hi };
}

(async function main() {
  const W = await (await import(path.join(ROOT, 'vendor', 'manifold', 'manifold.js'))).default();
  W.setup();
  const { Manifold } = W;
  const soupOf = m => {
    const mesh = m.getMesh(), tv = mesh.triVerts, vp = mesh.vertProperties, np = mesh.numProp, out = new Float32Array(tv.length * 3);
    for (let i = 0; i < tv.length; i++) for (let k = 0; k < 3; k++) out[i * 3 + k] = vp[tv[i] * np + k];
    return out;
  };
  const box = (sx, sy, sz, x, y, z) => Manifold.cube([sx, sy, sz], true).translate([x, y, z]);
  const block = () => box(40, 30, 20, 0, 0, 10);                      // z 0..20, the plate at 0
  const minus = (a, ...cut) => { let m = a; for (const c of cut) m = m.subtract(c); return soupOf(m); };
  const genus = s => { const n = s.length / 3, vp = Float32Array.from(s), tv = Uint32Array.from({ length: n }, (_, i) => i);
    const mesh = new W.Mesh({ numProp: 3, vertProperties: vp, triVerts: tv }); mesh.merge(); return new Manifold(mesh).genus(); };
  /* a shot at (x, y, z), from +x toward -x, hitting a wall at x */
  const shot = (soup, x, y, z, opts) => GUN.spray({ rawTris: soup, skipList: (opts && opts.skip) || [] },
    { point: [x, y, z], dir: [-1, 0, 0] }, Object.assign({ wasm: W }, opts || {}));
  function gateSolid(tag, src, r, expect, tol) {
    check(tag + ': set', r.ok && r.changed, r.reason);
    if (!(r.ok && r.changed)) return;
    const cs = FOAM.census(r.mesh);
    check(tag + ': closed, 2-manifold, nothing collapsed', cs.closed && !cs.degen, JSON.stringify(cs));
    check(tag + ': the piece gained the volume it says', Math.abs(vol(r.mesh) - vol(src) - r.addedVolume) < 1e-3,
          (vol(r.mesh) - vol(src)).toFixed(4) + ' vs ' + r.addedVolume.toFixed(4));
    if (expect != null) check(tag + ': added = the closed form', rel(r.addedVolume, expect) < (tol || 1e-4), r.addedVolume.toFixed(3) + ' vs ' + expect);
    const B0 = bounds(src), B1 = bounds(r.mesh);
    check(tag + ': nothing past the piece\'s own box', [0, 1, 2].every(a => B1.lo[a] >= B0.lo[a] - 1e-4 && B1.hi[a] <= B0.hi[a] + 1e-4));
  }

  console.log('\n== 1. a through-slot ==');
  const slot = minus(block(), box(20, 2, 30, 0, 0, 10));            // x -10..10, y -1..1, through
  const r1 = await shot(slot, -9, 0, 10);                           // seed just before the wall at x = -10... aim from inside the slot
  gateSolid('through-slot', slot, r1, 20 * 2 * 20);
  check('...plate to face', r1.reachesPlate && r1.reachesFace && r1.bridge === 0, JSON.stringify({ p: r1.reachesPlate, f: r1.reachesFace, b: r1.bridge }));
  check('...the hole through it is gone (genus 1 -> 0)', genus(slot) === 1 && genus(r1.mesh) === 0);
  check('...one prism: the words say plate to face', /from the plate to the face/.test(r1.reason), r1.reason);

  console.log('\n== 2. closed at one end, or both ==');
  const fromTop = minus(block(), box(20, 2, 12, 0, 0, 20));         // z 14..20 open at the top... depth 6
  const r2 = await shot(fromTop, -9, 0, 17);
  gateSolid('a slot open at the top only', fromTop, r2, 20 * 2 * 6);
  check('...floor to face', !r2.reachesPlate && r2.reachesFace, r2.reason);
  const fromBottom = minus(block(), box(20, 2, 12, 0, 0, 0));       // z 0..6, open at the plate
  const r3 = await shot(fromBottom, -9, 0, 3);
  gateSolid('a slot open at the plate only', fromBottom, r3, 20 * 2 * 6);
  check('...plate to ceiling', r3.reachesPlate && !r3.reachesFace, r3.reason);
  const sideways = minus(block(), box(20, 2, 30, 0, 14.5, 10));     // a groove y 13.5..15 along the +y face, 20 mm wide: open air
  const rs = await shot(sideways, -9, 14, 10);
  check('a 20 mm-wide, 1.5 mm-deep groove in the outside wall is not a gap: refused, not filled', !rs.ok && rs.kind === 'air', rs.reason);

  console.log('\n== 3. a chamber behind a 0.4 mm mouth ==');
  const chamber = box(10, 4, 30, 0, 5, 10), mouth = box(0.4, 10, 30, 0, 12, 10);   // mouth y 7..17 runs out of the +y wall (15)
  const notched = minus(block(), chamber, mouth);
  const r4 = await shot(notched, -4, 5, 10);
  gateSolid('the chamber', notched, r4, 20 * (10 * 4 + 0.4 * 8), 0.01);
  check('...its mouth closed flush with the outside (bridge > 0, said so)', r4.bridge > 0 && /mouth \(under 0\.4 mm at its narrowest\) closed flush/.test(r4.reason), r4.reason);
  check('...the piece is a plain block again (volume 40 x 30 x 20)', r4.ok && rel(vol(r4.mesh), 24000) < 0.002, r4.ok && vol(r4.mesh).toFixed(2));

  console.log('\n== 4. amount 50 ==');
  const r5 = await shot(slot, -9, 0, 10, { amount: 50 });
  gateSolid('half a spray', slot, r5, 20 * 2 * 10);
  check('...the level is half way up', r5.ok && Math.abs(r5.level - 10) < 1e-6, r5.level);

  console.log('\n== 5. refusals ==');
  const r6 = await shot(slot, 30, 0, 10);
  check('a click in open air: refused, in words, nothing changed', !r6.ok && r6.kind === 'air' && r6.mesh === slot && /not in a gap/.test(r6.reason), r6.reason);
  const r7 = await GUN.spray({ rawTris: slot }, { point: [0, 0, 25], dir: [0, 0, -1] }, { wasm: W });
  check('a click above the piece: refused, in words', !r7.ok && r7.kind === 'air' && /above or below/.test(r7.reason), r7.reason);

  console.log('\n== 6. float noise on the flat faces ==');
  const noisy = new Float32Array(slot), nudge = new Map();
  for (let i = 0; i < noisy.length; i += 3) {
    const k = noisy[i] + ',' + noisy[i + 1] + ',' + noisy[i + 2];
    if (!nudge.has(k)) nudge.set(k, (((nudge.size * 7919) % 11) - 5) * 4e-6);
    noisy[i + 2] = Math.fround(noisy[i + 2] + nudge.get(k));
  }
  const r8 = await shot(noisy, -9, 0, 10);
  gateSolid('the slot, its faces float noise', noisy, r8, 20 * 2 * 20, 1e-3);
  check('...still plate to face', r8.reachesPlate && r8.reachesFace);

  console.log('\n== 7. paint ==');
  let wallT = -1, farT = -1;
  for (let t = 0; t < slot.length / 9; t++) {
    const o = t * 9, xs = [slot[o], slot[o + 3], slot[o + 6]], ys = [slot[o + 1], slot[o + 4], slot[o + 7]];
    if (wallT < 0 && xs.every(x => Math.abs(x + 10) < 1e-5) && ys.every(y => Math.abs(y) <= 1 + 1e-5)) wallT = t;   // the slot's end wall
    if (farT < 0 && xs.every(x => Math.abs(x + 20) < 1e-5)) farT = t;                                                  // the block's outside
  }
  const r9 = await shot(slot, -9, 0, 10, { skip: [wallT] });
  check('a painted wall of the slot stands the gun down, in words', !r9.ok && r9.kind === 'painted' && r9.mesh === slot, r9.reason);
  const r10 = await shot(slot, -9, 0, 10, { skip: [farT] });
  check('paint on the block\'s outside does not', r10.ok && r10.changed, r10.reason);

  console.log('\n== 8. fixtures/welded_gaps.stl: four gaps, four shots ==');
  let soup = readSTL(path.join(ROOT, 'fixtures', 'welded_gaps.stl'));
  const g0 = genus(soup);
  const shots = [['the long slot', -9.6881, -3.4119, 1043.6], ['the bottom slot', -5.2702, -16.1904, 139.5],
                 ['the hairline crack', 1.7562, -16.3471, null], ['the notch (0.4 mm mouth)', -15.0237, 7.323, null]];
  for (const [name, x, y, expect] of shots) {
    const t0 = Date.now();
    const r = await GUN.spray({ rawTris: soup, skipList: [] }, { point: [x - 0.02, y, 0], dir: [-1, 0, 0] }, { wasm: W });
    const cs = r.ok && r.changed ? FOAM.census(r.mesh) : null;
    check(name + ': set, closed and 2-manifold (' + (Date.now() - t0) + ' ms)', r.ok && r.changed && cs.closed && cs.open === 0 && cs.nm === 0, r.reason);
    if (expect != null) check('...' + Math.round(expect) + ' mm³, its cross-section times the height', r.ok && rel(r.addedVolume, expect) < 0.01, r.ok && r.addedVolume.toFixed(1));
    if (r.ok && r.changed) soup = r.mesh;
  }
  check('the welded part: two holes through it before (genus ' + g0 + '), none after', g0 === 2 && genus(soup) === 0, genus(soup));

  console.log('\n== 9. the hairline slit the crack left to the outside (welded_gaps.stl, after the four shots) ==');
  /* About 0.9 mm long and 0.01-0.05 mm wide, flaring to the outside at (2.25, -18.8):
     thinner than the seed's step off its wall, and shut by a 0.01 mm closing at its
     narrowest. Seen from above, a click lands on the top face beside it. */
  const t9 = Date.now();
  const r9b = await GUN.spray({ rawTris: soup, skipList: [] }, { point: [2.14, -18.2, 13.55], dir: [0, 0, -1], reach: 0.05 }, { wasm: W });
  const cs9 = r9b.ok && r9b.changed ? FOAM.census(r9b.mesh) : null;
  check('a click on the top face 0.05 mm from it finds it, and fills it plate to face, closed (' + (Date.now() - t9) + ' ms)',
        r9b.ok && r9b.changed && cs9.closed && !cs9.degen && r9b.reachesPlate && r9b.reachesFace, r9b.reason);
  check('...out to its flared mouth, not just its narrowest point: 0.6 mm³ (0.023 mm² x 27.1 mm)', r9b.ok && r9b.addedVolume > 0.5 && r9b.addedVolume < 0.75,
        r9b.ok && r9b.addedVolume.toFixed(3));
  check('...and says so in numbers that are not 0', /0\.6\d mm³/.test(r9b.reason) && /under 0\.0\d+ mm at its narrowest/.test(r9b.reason), r9b.reason);
  const r9c = await GUN.spray({ rawTris: soup, skipList: [] }, { point: [2.6, -18.2, 13.55], dir: [0, 0, -1], reach: 0.1 }, { wasm: W });
  check('a click on the top face 0.4 mm from it is not a gap', !r9c.ok && r9c.kind === 'air', r9c.reason);
  if (r9b.ok && r9b.changed) soup = r9b.mesh;

  console.log('\n== 10. the notch\'s outer channel: from where its mouth was shut out to the arm\'s end ==');
  /* The notch shot shuts its 0.4 mm mouth at its narrowest (y 10.1). Above that a
     channel 0.3-0.6 mm wide runs 4 mm up between the arm tip's edge and the
     S-curve, open at the top: the outline's last curve. A shot into it takes it
     out to where the arm ends - the closing grows gently step by step there (1.74,
     1.85, 1.91, 1.96 mm²) - and the arm's edge then runs on into the S-curve. */
  const rCh = await GUN.spray({ rawTris: soup, skipList: [] }, { point: [-3.88, 12.3, 0], dir: [-1, 0, 0], reach: 0.05 }, { wasm: W });
  const csCh = rCh.ok && rCh.changed ? FOAM.census(rCh.mesh) : null;
  check('a shot into the channel fills it plate to face, closed', rCh.ok && rCh.changed && csCh.closed && !csCh.degen && rCh.reachesPlate && rCh.reachesFace, JSON.stringify(csCh));
  check('...out to the arm\'s end: about 2 mm² x 27.1 mm (50-60 mm³)', rCh.ok && rCh.addedVolume > 50 && rCh.addedVolume < 60, rCh.ok && rCh.addedVolume.toFixed(1));
  check('...its mouth named at its narrowest, not the closing that took it out', rCh.ok && /under 0\.8 mm at its narrowest/.test(rCh.reason), rCh.reason);
  if (rCh.ok && rCh.changed) {
    const again = await GUN.spray({ rawTris: rCh.mesh, skipList: [] }, { point: [-3.88, 12.3, 0], dir: [-1, 0, 0], reach: 0.05 }, { wasm: W });
    check('...and nothing is left there: the same shot again finds no gap', !(again.ok && again.changed && again.addedVolume > 0.5), again.reason);
  }

  console.log('\n== 11. FLOAT: two points, a straight edge resting on the high spots ==');
  const fl = (soup, a, an, b, bn, opts) => GUN.float({ rawTris: soup, skipList: [] }, { point: a, normal: an }, { point: b, normal: bn }, Object.assign({ wasm: W }, opts || {}));
  function gateFloat(tag, src, r, expect, tol) {
    check(tag + ': set', r.ok && r.changed, r.reason);
    if (!(r.ok && r.changed)) return;
    const cs = FOAM.census(r.mesh);
    check(tag + ': closed, 2-manifold, nothing collapsed', cs.closed && !cs.degen, JSON.stringify(cs));
    check(tag + ': gained the volume it says, and lost none (Float never cuts)', Math.abs(vol(r.mesh) - vol(src) - r.addedVolume) < 1e-3 && r.addedVolume > 0,
          (vol(r.mesh) - vol(src)).toFixed(4) + ' vs ' + r.addedVolume.toFixed(4));
    if (expect != null) check(tag + ': added = the closed form', rel(r.addedVolume, expect) < (tol || 0.02), r.addedVolume.toFixed(4) + ' vs ' + expect);
    const B0 = bounds(src), B1 = bounds(r.mesh);
    check(tag + ': nothing past the piece\'s own box', [0, 1, 2].every(a => B1.lo[a] >= B0.lo[a] - 1e-4 && B1.hi[a] <= B0.hi[a] + 1e-4));
  }
  /* Two blocks welded side by side, the right one's front 0.05 mm proud: a step at x = 0. */
  const stepped = soupOf(box(20, 10, 20, -10, 5, 10).add(box(20, 10.05, 20, 10, 4.975, 10)));    // fronts at y = 0 and y = -0.05
  const rf = await fl(stepped, [-6, 0, 15], [0, -1, 0], [8, -0.05, 4], [0, -1, 0]);
  gateFloat('a step between two welded faces, points 6 mm and 8 mm either side', stepped, rf, 0.5 * 6 * 0.05 * 20);
  check('...points side by side on a wall float up the wall, whatever height each was clicked at', rf.ok && rf.along && rf.along[2] === 1 && rf.reachesPlate && rf.reachesFace,
        JSON.stringify(rf.along));
  check('...and the edge rests on the high corner, not the line to the second point: the ramp ends at the step', rf.ok && rel(rf.addedVolume, 3) < 0.02,
        rf.ok && rf.addedVolume.toFixed(3) + ' (to the step: 6 x 0.05 / 2 x 20 = 3; the line to the second point would give 1.29)');
  /* A V-groove 1 mm wide, 0.3 mm deep, down the whole front wall. */
  const groove = soupOf(box(20, 10, 20, 0, 5, 10).subtract(W.Manifold.cylinder(30, 0.6, 0.6, 3).rotate([0, 0, 90]).translate([0, -0.3, -5])));
  const blockVol = vol(soupOf(box(20, 10, 20, 0, 5, 10)));
  const rg = await fl(groove, [-3, 0, 10], [0, -1, 0], [3, 0, 7], [0, -1, 0]);
  gateFloat("a V-groove down a wall, points either side of it", groove, rg, blockVol - vol(groove), 0.01);
  /* A pit in the top face: 2 x 2 mm, 0.3 deep. */
  const pit = soupOf(box(20, 10, 20, 0, 5, 10).subtract(box(2, 2, 0.6, 0, 5, 20)));
  const rp = await fl(pit, [-3, 5, 20], [0, 0, 1], [3, 5, 20], [0, 0, 1]);
  gateFloat('a pit in the top face, points either side across it', pit, rp, 2 * 2 * 0.3, 0.01);
  check('...a face floats across itself, square to the edge', rp.ok && rp.along && Math.abs(rp.along[1]) === 1, JSON.stringify(rp.along));
  const rflat = await fl(groove, [5, 0, 10], [0, -1, 0], [9, 0, 10], [0, -1, 0]);
  check('two points on a flat wall: nothing to float, in words', !rflat.ok && rflat.kind === 'flat' && rflat.mesh === groove && /already straight or proud/.test(rflat.reason), rflat.reason);
  const rnear = await fl(groove, [5, 0, 10], [0, -1, 0], [5.01, 0, 10], [0, -1, 0]);
  check('two points on top of each other: refused, in words', !rnear.ok && /too close together/.test(rnear.reason), rnear.reason);
  /* fixtures/welded_step.stl: two blocks welded with their fronts 0.054 mm apart at x = -10. */
  const ws = readSTL(path.join(ROOT, 'fixtures', 'welded_step.stl'));
  const t11 = Date.now();
  const rws = await fl(ws, [-12, -15.036, 5], [0, -1, 0], [-8, -15.09, 3], [0, -1, 0]);
  /* The oracle: the section at mid-height in shapely - the hull of the piece in
     the strip between the points, less the piece - 0.05063 mm² - x 38.52 mm. */
  gateFloat('welded_step.stl: the seam between the two fronts (' + (Date.now() - t11) + ' ms)', ws, rws, 0.050634 * 38.52, 0.02);

  /* A countersunk hole in a wall, in a band between two proud ledges - a slatwall's back
     wall between its bevel and its hook - standing on end: up runs along the band. */
  const csk = () => {
    const cyl = W.Manifold.cylinder(6, 2.54, 2.54, 64).rotate([-90, 0, 0]).translate([0, 4.41, 15]);          // y 4.41..10.41
    const cone = W.Manifold.cylinder(2.03, 4.31, 2.54, 64).rotate([-90, 0, 0]).translate([0, 2.38, 15]);       // y 2.38..4.41
    const mouth = W.Manifold.cylinder(1, 4.31 + 0.872, 4.31, 64).rotate([-90, 0, 0]).translate([0, 1.38, 15]); // past the face
    return cyl.add(cone).add(mouth);
  };
  const wallB = box(40, 6.35, 30, 0, 5.555, 15), ledges = box(40, 5.38, 4, 0, -0.31, 2).add(box(40, 5.38, 4, 0, -0.31, 28));
  const solidBand = wallB.add(ledges), holed = soupOf(solidBand.subtract(csk()));
  const holeVol = vol(soupOf(solidBand)) - vol(holed);
  const UP = { up: [1, 0, 0] };
  const rh = await fl(holed, [-8, 2.38, 15], [0, -1, 0], [8, 2.38, 15], [0, -1, 0], UP);
  gateFloat('a countersunk hole in a band between two ledges, points either side of it along the band', holed, rh, holeVol, 0.01);
  check('...points one above the other on a wall float along the wall: across the band, clear of the ledges', rh.ok && rh.along && Math.abs(rh.along[2]) === 1,
        JSON.stringify(rh.along));
  const coneAt = (th, y) => { const r = 2.54 + (4.41 - y) * (4.31 - 2.54) / 2.03; return [r * Math.cos(th), y, 15 + r * Math.sin(th)]; };
  const coneN = th => { const k = (4.31 - 2.54) / 2.03, l = Math.hypot(1, k); return [-Math.cos(th) / l, -k / l, -Math.sin(th) / l]; };
  const rc1 = await fl(holed, coneAt(Math.PI, 3.0), coneN(Math.PI), coneAt(0, 3.0), coneN(0), UP);
  check('points on the countersink\'s bevel: the hole floated up to them, not past them', rc1.ok && rc1.changed && rc1.addedVolume > 0.8 * holeVol && rc1.addedVolume < 0.97 * holeVol,
        rc1.ok && rc1.addedVolume.toFixed(1) + ' of ' + holeVol.toFixed(1));
  if (rc1.ok && rc1.changed) {
    const again = await fl(rc1.mesh, coneAt(Math.PI, 3.0), coneN(Math.PI), coneAt(0, 3.0), coneN(0), UP);
    check('...the same points again: nothing more to float there', !again.ok && again.kind === 'flat', again.reason);
    const rest = await fl(rc1.mesh, [-8, 2.38, 15], [0, -1, 0], [8, 2.38, 15], [0, -1, 0], UP);
    check('...points on the flat face round it take the rest: the hole is closed flush', rest.ok && rest.changed && Math.abs(rc1.addedVolume + rest.addedVolume - holeVol) < 0.01 * holeVol,
          rest.ok && (rc1.addedVolume + rest.addedVolume).toFixed(1) + ' of ' + holeVol.toFixed(1));
  }

  for (const [name, a, an, b, bn] of [['the right block\'s even front face', [-8, -15.09, 5], [0, -1, 0], [-4, -15.09, -2], [0, -1, 0]],
                                       ['the left block\'s even top face', [-14, -10, 19.24], [0, 0, 1], [-11, 5, 19.24], [0, 0, 1]]]) {
    const r = await fl(ws, a, an, b, bn);
    check('welded_step.stl: two points on ' + name + ' - nothing to float, nothing changed (its float noise is not a dip)',
          !r.ok && r.kind === 'flat' && r.mesh === ws, r.reason);
  }

  console.log('\n== 12. FLOAT across a hole: no staircase of slivers on walls that slant across the slabs ==');
  /* The owner's coax wall plate: Float across its centre hole left a staircase
     of slivers round the hole and along the hex boss - each slab's foam was its
     middle's outline, and a wall slanting across the slabs left the wide end's
     wedge at every step (genus 38 on a plain round hole). Each slab now holds
     its ends' outlines too, and the wedge past the pocket's last slab. */
  const sliceLoops = s => { const n = s.length / 3, mesh = new W.Mesh({ numProp: 3, vertProperties: Float32Array.from(s), triVerts: Uint32Array.from({ length: n }, (_, i) => i) });
    mesh.merge(); const m = new Manifold(mesh); let k = 0; for (let z = 0.1; z < 5; z += 0.4) k += m.slice(z).toPolygons().length - 1;
    return { loops: k, shells: m.decompose().length, genus: m.genus() }; };
  const plateM = () => box(60, 40, 5, 0, 0, 2.5);
  for (const [name, cutter] of [['a round hole (48 sides)', Manifold.cylinder(20, 4, 4, 48).translate([0, 0, -5])],
                                ['a hex hole turned 15 degrees', Manifold.cylinder(20, 6, 6, 6).rotate([0, 0, 15]).translate([0, 0, -5])]]) {
    const holed = soupOf(plateM().subtract(cutter)), want = 60 * 40 * 5 - vol(holed);
    const r = await fl(holed, [-9, 0, 5], [0, 0, 1], [9, 0, 5], [0, 0, 1]);
    gateFloat('Float across ' + name + ' in a plate\'s face', holed, r, want, 1e-4);
    const L = r.ok ? sliceLoops(r.mesh) : {};
    check('...the hole is gone whole: one shell, no hole through it, no sliver left in any section', L.loops === 0 && L.shells === 1 && L.genus === 0, JSON.stringify(L));
  }

  console.log('\n== 13. SCAN and SPRAY MANY: every gap found, the slivers filled in one spray ==');
  /* A plate with a 4 mm screw hole (a real opening), five slits 0.15 mm wide
     through it, slanted ones among them (what a float or a weld leaves), and a
     sealed sliver inside it (no click reaches it). */
  let sl = plateM().subtract(Manifold.cylinder(20, 2, 2, 32).translate([-20, 0, -5]));
  const slits = [[0, 10, 0], [5, 10, 30], [10, 10, -40], [15, -10, 60], [0, -10, 90]];
  for (const [x, y, a] of slits) sl = sl.subtract(box(3, 0.15, 20, 0, 0, 0).rotate([0, 0, a]).translate([x, y, 0]));
  sl = sl.subtract(box(4, 0.1, 2, 20, 0, 2.5));                  // sealed: z 1.5..3.5 inside the 5 mm plate
  const slivers = soupOf(sl), solidV = vol(soupOf(plateM().subtract(Manifold.cylinder(20, 2, 2, 32).translate([-20, 0, -5]))));
  const t13 = Date.now();
  const sc = await GUN.scan({ rawTris: slivers }, { wasm: W });
  const thin = sc.ok ? sc.gaps.filter(g => g.thin) : [], wide = sc.ok ? sc.gaps.filter(g => !g.thin) : [];
  check('scan: 7 gaps - the screw hole, five slits, the sealed sliver (' + (Date.now() - t13) + ' ms)', sc.ok && sc.gaps.length === 7, sc.reason);
  check('...six slivers, and the screw hole is not one (4 mm wide)', thin.length === 6 && wide.length === 1 && wide[0].width > 3.5 && wide[0].width < 4.1,
        JSON.stringify(sc.gaps.map(g => [g.thin, +g.width.toFixed(2)])));
  check('...each with a seed in it, a centre, its volume by its slabs, and its outline to draw', sc.ok && sc.gaps.every(g => g.seed.length === 3 && g.center.length === 3 &&
        g.volume > 0 && g.lines && g.lines.length % 6 === 0), '');
  check('...the slits\' volumes are what was cut (3 x 0.15 x 5 each)', thin.filter(g => g.reachesPlate && g.reachesFace).every(g => rel(g.volume, 2.25) < 0.02),
        thin.map(g => g.volume.toFixed(3)).join(', '));
  const t13b = Date.now();
  const rm = await GUN.sprayMany({ rawTris: slivers, skipList: [] }, thin, { wasm: W });
  gateSolid('sprayMany: the six slivers at once (' + (Date.now() - t13b) + ' ms)', slivers, rm, solidV - vol(slivers), 0.01);
  check('...in one spray: count 6, nothing skipped, said so', rm.ok && rm.count === 6 && rm.skipped.length === 0 && /into 6 gaps/.test(rm.reason), rm.reason);
  const Lm = rm.ok ? sliceLoops(rm.mesh) : {};
  check('...one shell left, the screw hole its only hole (genus 1)', Lm.shells === 1 && Lm.genus === 1, JSON.stringify(Lm));
  check('...the piece is the plate with its screw hole, to the volume', rm.ok && rel(vol(rm.mesh), solidV) < 1e-3, rm.ok && vol(rm.mesh).toFixed(3) + ' vs ' + solidV.toFixed(3));
  const sc2 = rm.ok ? await GUN.scan({ rawTris: rm.mesh }, { wasm: W }) : null;
  check('...and a scan of it finds only the screw hole', sc2 && sc2.ok && sc2.gaps.length === 1 && !sc2.gaps[0].thin, sc2 && sc2.reason);
  const rHalf = await GUN.sprayMany({ rawTris: slivers, skipList: [] }, thin.slice(0, 2), { wasm: W, amount: 50 });
  check('amount 50 rises half way over all of them together: half each slit\'s volume', rHalf.ok && rHalf.changed && rel(rHalf.addedVolume, 2.25) < 0.02 &&
        Math.abs(rHalf.level - 2.5) < 1e-6, rHalf.ok && rHalf.addedVolume.toFixed(3) + ' level ' + rHalf.level);
  const rn = await GUN.sprayMany({ rawTris: slivers, skipList: [] }, [], { wasm: W });
  check('no gaps chosen: refused in words, nothing changed', !rn.ok && rn.mesh === slivers && /no gaps chosen/.test(rn.reason), rn.reason);
  let stale = false;
  const rc = await GUN.sprayMany({ rawTris: slivers, skipList: [] }, thin, { wasm: W, cancelled: () => (stale = true) });
  check('cancelled part way: nothing changed, said so', !rc.ok && rc.mesh === slivers && rc.kind === 'stale' && stale && /stopped/.test(rc.reason), rc.reason);

  console.log('\n== 14. FLOAT across a hole through a boss behind a plate\'s skin: the hole, nothing behind ==');
  /* The coax wall plate: a 1.5 mm skin over an open back, a hex boss hanging
     from the skin, the hole through both. The straight edge's hull ran from the
     boss's foot to the skin's ends and held wedges of the open back beside the
     boss: Float filled them too (176 mm³ of steps outside a 318 mm³ hole). Only
     air that reaches the edge is floated now. */
  for (const [tag, z0] of [['the boss down to the plate', 0], ['the boss 0.5 mm short of the plate', 0.5]]) {
    const shell = box(60, 40, 5, 0, 0, 2.5).subtract(box(56, 36, 3.5, 0, 0, 1.75))
      .add(Manifold.cylinder(3.5 - z0, 7, 7, 6).rotate([0, 0, 15]).translate([0, 0, z0]));
    const plug = Manifold.cylinder(5 - z0, 4.75, 4.75, 48).translate([0, 0, z0]);
    const pc = soupOf(shell.subtract(Manifold.cylinder(20, 4.75, 4.75, 48).translate([0, 0, -5])));
    const filledV = shell.add(plug).volume(), holeV = filledV - vol(pc);
    for (const [a, b] of [[[-9, 0, 5], [9, 0, 5]], [[0, -9, 5], [0, 9, 5]], [[-6, -2, 5], [6, 2, 5]]]) {
      const r = await fl(pc, a, [0, 0, 1], b, [0, 0, 1]);
      check('Float across the coax hole, ' + tag + ', points ' + JSON.stringify(a) + ' ' + JSON.stringify(b) + ': the hole and nothing else',
            r.ok && r.changed && rel(r.addedVolume, holeV) < 1e-4 && rel(vol(r.mesh), filledV) < 1e-6 && FOAM.census(r.mesh).closed,
            r.ok && r.addedVolume.toFixed(3) + ' vs the hole ' + holeV.toFixed(3));
    }
  }

  console.log('\npassed ' + pass + ' check(s), ' + fail + ' failure(s)');
  if (fail) { FAILED.forEach(n => console.log('  FAILED: ' + n)); process.exit(1); }
})().catch(e => { console.error(e); process.exit(1); });
