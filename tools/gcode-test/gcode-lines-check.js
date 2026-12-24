#!/usr/bin/env node
/*
 * nso-gcode-lines.js check suite - dependency free, no browser.
 *
 * Three tiers, in order of how much they prove:
 *
 *  1. FLOW MODEL. widthFromExtrusion / areaFromWidth are exact inverses, and
 *     the width formula is the published stadium cross-section, checked against
 *     hand-computed numbers.
 *  2. GROUND TRUTH. fixtures/3mf/toolpath-ground-truth.gcode.3mf is written by
 *     make-fixture.js from a table of known widths and angles; every move read
 *     back must match the width, height, angle, length and feature it was
 *     written with, and the built geometry must MEASURE that width and angle.
 *     Nothing here is a default: the check asserts meta.assumed is false.
 *  3. REAL FILE. The same measurements over real Bambu Studio slices. Two are
 *     committed (fixtures/3mf/tabletop.gcode.3mf and
 *     supportwithinsupport.gcode.3mf) so this tier runs by default;
 *     NSO_GCODE_REAL=/path/to/a.gcode.3mf points it at others instead. The
 *     hand-verified measurements off those two files live in
 *     tools/gcode-test/gcode-zfilter-check.js.
 *  4. PLAY (a guard). What G-scope's Play row stands on: the parse's `motions`
 *     (the moves that lay nothing) and playTimeline. The rules: each kind is
 *     read as what it is, with its feed rate; nothing after the last line laid
 *     but its wipe, retraction and first Z move; every step starts where the
 *     one before ended; the times add up.
 *
 * Run: node tools/gcode-test/gcode-lines-check.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const G = require('../../nso-gcode-lines.js');

const REPO = path.join(__dirname, '..', '..');
let pass = 0, fail = 0;
const failures = [];

function ok(cond, what) {
  if (cond) { pass++; } else { fail++; failures.push(what); console.log('  FAIL ' + what); }
}
function near(a, b, eps, what) {
  const d = Math.abs(a - b);
  ok(d <= eps, what + ' (got ' + a + ', want ' + b + ', delta ' + d.toExponential(2) + ')');
}
function section(t) { console.log('\n' + t); }

// ===========================================================================
section('1. Flow model');
// ===========================================================================
{
  // Exact inverses over a realistic spread of widths and heights.
  let worst = 0;
  for (const h of [0.08, 0.12, 0.2, 0.28, 0.3]) {
    for (const w of [0.3, 0.38, 0.42, 0.45, 0.6, 0.8]) {
      if (w <= h) continue;
      const area = G.areaFromWidth(w, h);
      const dist = 12.345;
      const dE = area * dist / (Math.PI * 1.75 * 1.75 / 4);
      const back = G.widthFromExtrusion(dE, dist, h, 1.75);
      worst = Math.max(worst, Math.abs(back - w));
    }
  }
  ok(worst < 1e-12, 'width -> E -> width round-trips exactly (worst ' + worst.toExponential(2) + ')');

  // A hand-computable case: a square cross-section of w = h has area
  // h*(h-h) + PI h^2/4 = PI h^2 / 4, i.e. a pure semicircle pair.
  near(G.areaFromWidth(0.2, 0.2), Math.PI * 0.04 / 4, 1e-15, 'w = h gives the circular area');

  // Width scales linearly with E once h and distance are fixed, because the
  // stadium term is constant. Doubling E raises w by exactly area/h.
  const h = 0.2, dist = 10, filArea = Math.PI * 1.75 * 1.75 / 4;
  const w1 = G.widthFromExtrusion(0.3, dist, h, 1.75);
  const w2 = G.widthFromExtrusion(0.6, dist, h, 1.75);
  near(w2 - w1, (0.3 * filArea / dist) / h, 1e-12, 'width is linear in E at fixed h');

  // Degenerate inputs produce no line rather than a NaN.
  ok(G.widthFromExtrusion(0, 10, 0.2, 1.75) === 0, 'zero E -> no width');
  ok(G.widthFromExtrusion(-0.5, 10, 0.2, 1.75) === 0, 'retraction -> no width');
  ok(G.widthFromExtrusion(0.3, 0, 0.2, 1.75) === 0, 'zero distance -> no width');
  ok(G.widthFromExtrusion(0.3, 10, 0, 1.75) === 0, 'zero height -> no width');
}

// ===========================================================================
section('2. Parser state machine');
// ===========================================================================
{
  const filArea = Math.PI * 1.75 * 1.75 / 4;
  const eFor = (w, h, d) => G.areaFromWidth(w, h) * d / filArea;

  // Relative E (M83), Bambu's mode.
  const rel = G.parseGcode([
    'G90', 'M83', 'G92 E0',
    '; CHANGE_LAYER', '; Z_HEIGHT: 0.2', '; LAYER_HEIGHT: 0.2',
    '; FEATURE: Outer wall',
    'G1 X0 Y0 F12000',
    'G1 X10 Y0 E' + eFor(0.42, 0.2, 10),
    '; filament_diameter = 1.75'
  ].join('\n'));
  ok(rel.moves.length === 1, 'M83: one extrusion move');
  near(rel.moves[0].width, 0.42, 1e-9, 'M83: width recovered');
  ok(rel.meta.absoluteE === false && rel.meta.eModeFromFile, 'M83 detected from the file');

  // The pressure advance a print runs at is a G-scope flag on its layer: NSO's own, Studio's override, not the start block's.
  const pa = G.parseGcode([
    'G90', 'M83', 'M900 K0.0 L1000 M10 ; start block',
    '; CHANGE_LAYER', '; Z_HEIGHT: 0.2', '; LAYER_HEIGHT: 0.2',
    'M900 K0.025 L1000 M10 ; NSO pressure advance',
    'M900 K0.03 L1000 M10 ; Override pressure advance value',
    '; FEATURE: Outer wall', 'G1 X0 Y0 F12000', 'G1 X10 Y0 E' + eFor(0.42, 0.2, 10)
  ].join('\n'));
  const paEv = (pa.events || []).filter(e => e.kind === 'pa');
  ok(paEv.length === 2 && /K 0\.025 \(the filament's/.test(paEv[0].text) && /K 0\.03 \(the slicer's/.test(paEv[1].text),
     'pressure advance for the whole print is flagged on its layer (' + paEv.map(e => e.text).join(' | ') + ')');

  // A PA band names its K and the speed its walls run at.
  const pb = G.parseGcode(['G90', 'M83', '; CHANGE_LAYER', '; Z_HEIGHT: 0.4', '; LAYER_HEIGHT: 0.2',
    'M900 K0.02 L1000 M10 ; NSO PA test: K 0.02 from z 0.2, lines at 165 mm/s',
    '; FEATURE: Outer wall', 'G1 X0 Y0 F12000', 'G1 X10 Y0 E' + eFor(0.42, 0.2, 10)].join('\n'));
  const pbEv = (pb.events || []).filter(e => e.kind === 'pa');
  ok(pbEv.length === 1 && pbEv[0].text === 'Pressure advance K 0.02 (pressure advance band), walls at 165 mm/s', 'a PA band\'s flag names its K and its walls\' speed (' + pbEv.map(e => e.text) + ')');

  // A max flow band past the printer's top speed says so on G-scope's slider.
  const fo = G.parseGcode(['G90', 'M83', '; CHANGE_LAYER', '; Z_HEIGHT: 0.2', '; LAYER_HEIGHT: 0.2',
    "; NSO flow test: 40 mm3/s from z 22 - needs 552 mm/s, past the printer's 500: not a test",
    '; FEATURE: Outer wall', 'G1 X0 Y0 F12000', 'G1 X10 Y0 E' + eFor(0.42, 0.2, 10)].join('\n'));
  const foEv = (fo.events || []).filter(e => e.kind === 'flow');
  ok(foEv.length === 1 && /40 mm\u00b3\/s would need 552 mm\/s, past the printer's 500/.test(foEv[0].text), 'a flow band past the top speed is named on its flag (' + foEv.map(e => e.text) + ')');

  // A strand laid in air (NSO's waves, 2026-12-19) is not squashed to the layer height: an Overhang wall / Bridge line whose flow over the
  // layer height reads far wider than the file's LINE_WIDTH is drawn at the LINE_WIDTH; any other feature keeps its measured width.
  const wv = G.parseGcode(['G90', 'M83', '; CHANGE_LAYER', '; Z_HEIGHT: 0.2', '; LAYER_HEIGHT: 0.2',
    '; FEATURE: Overhang wall', '; LINE_WIDTH: 0.437', 'G1 X0 Y0 F240', 'G1 X10 Y0 E' + (0.15 * 10 / (Math.PI * 0.875 * 0.875)).toFixed(5),
    '; FEATURE: Overhang wall', 'G1 X10 Y1', 'G1 X0 Y1 E' + (0.15 * 10 / (Math.PI * 0.875 * 0.875)).toFixed(5),
    '; FEATURE: Outer wall', '; LINE_WIDTH: 0.42', 'G1 X0 Y2', 'G1 X10 Y2 E' + (0.15 * 10 / (Math.PI * 0.875 * 0.875)).toFixed(5)].join('\n')).moves;
  ok(wv.length === 3 && Math.abs(wv[0].width - 0.437) < 1e-9 && wv[0].widthSource === 'tag' && wv[1].width > 0.75 && wv[1].widthSource === 'flow' &&
    wv[2].width > 0.75 && wv[2].widthSource === 'flow',
    'a wave strand (Overhang wall, 0.15 mm\u00b3 a mm at 0.2 mm) is drawn at its LINE_WIDTH 0.437, not the 0.78 its flow squashed would be; with no LINE_WIDTH since its feature tag, or as a wall, its flow (' +
    wv.map(q => q.width.toFixed(3) + ' ' + q.widthSource) + ')');

  // Absolute E (M82): the same physical move written as a running total.
  const e1 = eFor(0.42, 0.2, 10);
  const abs = G.parseGcode([
    'G90', 'M82', 'G92 E0',
    '; CHANGE_LAYER', '; Z_HEIGHT: 0.2', '; LAYER_HEIGHT: 0.2',
    '; FEATURE: Outer wall',
    'G1 X0 Y0 F12000',
    'G1 X10 Y0 E' + e1,
    'G1 X10 Y10 E' + (e1 + e1),
    '; filament_diameter = 1.75'
  ].join('\n'));
  ok(abs.moves.length === 2, 'M82: two extrusion moves');
  near(abs.moves[0].width, 0.42, 1e-9, 'M82: first width recovered');
  near(abs.moves[1].width, 0.42, 1e-9, 'M82: second width from the E DELTA, not the total');
  ok(abs.meta.absoluteE === true, 'M82 detected from the file');

  // Travels, retractions and Z hops are not lines.
  const noise = G.parseGcode([
    'G90', 'M83', 'G92 E0',
    '; CHANGE_LAYER', '; Z_HEIGHT: 0.2', '; LAYER_HEIGHT: 0.2',
    '; FEATURE: Outer wall',
    'G1 X0 Y0 F12000',
    'G1 E0.8 F1800',            // prime, no XY
    'G1 Z5 F12000',             // hop
    'G1 X10 Y0 F12000',         // travel, no E
    'G1 Z0.2 F12000',
    'G1 E-0.8 F1800',           // retract
    'G0 X20 Y0 E1',             // G0 with E - still a move, kept
    '; filament_diameter = 1.75'
  ].join('\n'));
  ok(noise.moves.length === 0, 'travel, prime, retract and Z hop produce no lines');

  // G92 E0 mid-file must not be read as a huge negative extrusion.
  const reset = G.parseGcode([
    'G90', 'M82', 'G92 E0',
    '; CHANGE_LAYER', '; Z_HEIGHT: 0.2', '; LAYER_HEIGHT: 0.2',
    '; FEATURE: Inner wall',
    'G1 X0 Y0 F12000',
    'G1 X10 Y0 E' + e1,
    'G92 E0',
    'G1 X10 Y10 E' + e1,
    '; filament_diameter = 1.75'
  ].join('\n'));
  ok(reset.moves.length === 2, 'G92 E0: both moves kept');
  near(reset.moves[1].width, 0.42, 1e-9, 'G92 E0 rebases the extruder, no phantom width');

  // Feature grouping, and the layer index.
  const grouped = G.parseGcode([
    'G90', 'M83', 'G92 E0',
    '; CHANGE_LAYER', '; Z_HEIGHT: 0.2', '; LAYER_HEIGHT: 0.2',
    '; FEATURE: Outer wall',
    'G1 X0 Y0 F12000', 'G1 X10 Y0 E' + eFor(0.42, 0.2, 10),
    '; FEATURE: Support interface',
    'G1 X0 Y5 F12000', 'G1 X10 Y5 E' + eFor(0.40, 0.2, 10),
    '; CHANGE_LAYER', '; Z_HEIGHT: 0.4', '; LAYER_HEIGHT: 0.2',
    '; FEATURE: Outer wall',
    'G1 X0 Y0 F12000', 'G1 X10 Y0 E' + eFor(0.42, 0.2, 10),
    '; filament_diameter = 1.75'
  ].join('\n'));
  ok(grouped.features.length === 2, 'two feature groups');
  ok(grouped.features.map(f => f.name).join('|') === 'Outer wall|Support interface',
     'feature groups keep print order');
  ok(grouped.features[0].moves.length === 2, 'Outer wall spans both layers');
  ok(grouped.layers.length === 2, 'two layers');
  ok(grouped.moves[2].layer === 1, 'layer 2 moves carry layer index 1');
  near(grouped.moves[2].z, 0.4, 1e-12, 'layer 2 prints at its Z_HEIGHT');
  // A curved layer's line that runs level before any move of it carries a Z (the owner's nonplanar domes, 2026-12-24: "got a few floating
  // walls" - a rim wall's first stretch drawn at the layer's tag, the dome's crown): the nozzle came down to it, so it is drawn where it is.
  const curved = G.parseGcode([
    'G90', 'M83', 'G92 E0',
    '; CHANGE_LAYER', '; Z_HEIGHT: 5', '; LAYER_HEIGHT: 0.2',
    '; FEATURE: Outer wall',
    'G1 Z5.4 F12000', 'G1 X0 Y0 F12000', 'G1 Z5', 'G1 Z3',
    'G1 X10 Y0 E' + eFor(0.42, 0.2, 10),
    'G1 X20 Y0 Z3.5 E' + eFor(0.42, 0.2, 10),
    '; filament_diameter = 1.75'
  ].join('\n'));
  near(curved.moves[0].z, 3, 1e-12, 'a level line the nozzle came down to, under its layer tag, is drawn where it is laid');
  near(curved.moves[1].z, 3.5, 1e-12, '...and the climbing line after it at its own height');
  near(grouped.moves[1].width, 0.40, 1e-9, 'Support interface width recovered');

  // Height from the measured Z step when the file names no LAYER_HEIGHT.
  const noTag = G.parseGcode([
    'G90', 'M83', 'G92 E0',
    '; CHANGE_LAYER', '; Z_HEIGHT: 0.2',
    '; FEATURE: Outer wall',
    'G1 X0 Y0 F12000', 'G1 X10 Y0 E' + eFor(0.42, 0.2, 10),
    '; CHANGE_LAYER', '; Z_HEIGHT: 0.45',
    '; FEATURE: Outer wall',
    'G1 X0 Y0 F12000', 'G1 X10 Y0 E1',
    '; filament_diameter = 1.75'
  ].join('\n'));
  near(noTag.moves[0].height, 0.2, 1e-12, 'first layer height is its own Z');
  ok(noTag.moves[0].heightSource === 'firstLayer', 'first-layer height source reported');
  near(noTag.moves[1].height, 0.25, 1e-12, 'later layer height is the measured Z step');
  ok(noTag.moves[1].heightSource === 'zstep', 'Z-step height source reported');

  // A file that names nothing is honest about it.
  const bare = G.parseGcode([
    '; CHANGE_LAYER', '; FEATURE: Outer wall',
    'G1 X0 Y0 F12000', 'G1 X10 Y0 E1'
  ].join('\n'));
  ok(bare.meta.assumed === true, 'a file with no settings is flagged as assumed');
  ok(bare.warnings.some(w => /filament_diameter/.test(w)), 'missing filament_diameter warned');
  ok(bare.warnings.some(w => /M82 nor M83/.test(w)), 'missing E mode warned');

  // Arc moves flatten into chords that carry the extrusion by length.
  const arc = G.parseGcode([
    'G90', 'M83', 'G92 E0',
    '; CHANGE_LAYER', '; Z_HEIGHT: 0.2', '; LAYER_HEIGHT: 0.2',
    '; FEATURE: Outer wall',
    'G1 X10 Y0 F12000',
    'G3 X0 Y10 I-10 J0 E' + eFor(0.42, 0.2, Math.PI * 10 / 2),
    '; filament_diameter = 1.75'
  ].join('\n'));
  ok(arc.moves.length > 20, 'G3 flattened into chords (' + arc.moves.length + ')');
  const arcLen = arc.moves.reduce((s, m) => s + m.length, 0);
  near(arcLen, Math.PI * 10 / 2, 0.02, 'chords recover the arc length');
  const arcW = arc.moves.reduce((s, m) => s + m.width, 0) / arc.moves.length;
  near(arcW, 0.42, 2e-3, 'chord widths match the arc width');
}

// ===========================================================================
section('3. Flat-line geometry');
// ===========================================================================
{
  const mv = { index: 0, x0: 0, y0: 0, x1: 10, y1: 0, z: 0.2, width: 0.42, height: 0.2 };
  const p = G.extrudeFlatLine(mv);
  ok(p.length === 12 * 9, '12 triangles per move');

  const xs = [], ys = [], zs = [];
  for (let i = 0; i < p.length; i += 3) { xs.push(p[i]); ys.push(p[i + 1]); zs.push(p[i + 2]); }
  near(Math.max(...ys) - Math.min(...ys), 0.42, 1e-7, 'measured width across the move = 0.42');
  near(Math.max(...zs) - Math.min(...zs), 0.2, 1e-7, 'measured height = 0.2');
  near(Math.max(...zs), 0.2, 1e-7, 'the nozzle Z is the TOP of the bead');
  near(Math.min(...zs), 0.0, 1e-7, 'the bead sits on the layer below');
  near(Math.max(...xs) - Math.min(...xs), 10, 1e-6, 'measured length = 10');

  // Closed shell: every undirected edge used exactly twice.
  function edgeCheck(pos) {
    const key = (a, b) => a < b ? a + '|' + b : b + '|' + a;
    const vid = new Map(); const ids = [];
    for (let i = 0; i < pos.length; i += 3) {
      const k = pos[i].toFixed(6) + ',' + pos[i + 1].toFixed(6) + ',' + pos[i + 2].toFixed(6);
      if (!vid.has(k)) vid.set(k, vid.size);
      ids.push(vid.get(k));
    }
    const counts = new Map();
    for (let t = 0; t < ids.length; t += 3) {
      for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
        const k = key(ids[t + a], ids[t + b]);
        counts.set(k, (counts.get(k) || 0) + 1);
      }
    }
    let bad = 0; counts.forEach(c => { if (c !== 2) bad++; });
    return { verts: vid.size, badEdges: bad };
  }
  const ec = edgeCheck(p);
  ok(ec.verts === 8, 'the shell has 8 distinct corners');
  ok(ec.badEdges === 0, 'the shell is closed - every edge used twice');

  // Signed volume is positive, i.e. the winding faces outwards.
  function signedVolume(pos) {
    let v = 0;
    for (let i = 0; i < pos.length; i += 9) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = pos.slice(i, i + 9);
      v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    }
    return v;
  }
  near(signedVolume(p), 10 * 0.42 * 0.2, 1e-6, 'signed volume = length x width x height, positive');

  // A 30-degree move measures 30 degrees, and its width is still across.
  const ang = Math.PI / 6;
  const d = 8;
  const mv2 = { index: 1, x0: 1, y0: 2, x1: 1 + d * Math.cos(ang), y1: 2 + d * Math.sin(ang),
                z: 0.4, width: 0.45, height: 0.2 };
  const p2 = G.extrudeFlatLine(mv2);
  // Project the corners onto the along / across axes and measure the extents.
  const ux = Math.cos(ang), uy = Math.sin(ang), nx = -uy, ny = ux;
  let aMin = Infinity, aMax = -Infinity, cMin = Infinity, cMax = -Infinity;
  for (let i = 0; i < p2.length; i += 3) {
    const rx = p2[i] - mv2.x0, ry = p2[i + 1] - mv2.y0;
    const along = rx * ux + ry * uy, across = rx * nx + ry * ny;
    aMin = Math.min(aMin, along); aMax = Math.max(aMax, along);
    cMin = Math.min(cMin, across); cMax = Math.max(cMax, across);
  }
  near(aMax - aMin, d, 1e-6, '30-degree move: measured length = 8');
  near(cMax - cMin, 0.45, 1e-7, '30-degree move: measured width across = 0.45');
  near(Math.atan2(mv2.y1 - mv2.y0, mv2.x1 - mv2.x0) * 180 / Math.PI, 30, 1e-9,
       '30-degree move: measured angle = 30 degrees');

  // Triangle -> move mapping, which is what picking in the viewport needs.
  const built = G.buildLineGeometry([mv, mv2]);
  ok(built.positions.length === 2 * 12 * 9, 'two moves -> 24 triangles');
  ok(G.moveOfTriangle(built, 0) === 0 && G.moveOfTriangle(built, 11) === 0,
     'triangles 0..11 belong to move 0');
  ok(G.moveOfTriangle(built, 12) === 1 && G.moveOfTriangle(built, 23) === 1,
     'triangles 12..23 belong to move 1');
  ok(G.moveOfTriangle(built, 24) === -1, 'past the end -> no move');
}

// ===========================================================================
section('4. Ground-truth fixture, end to end');
// ===========================================================================
const FIXTURE = path.join(REPO, 'fixtures', '3mf', 'toolpath-ground-truth.gcode.3mf');
const EXPECTED = FIXTURE.replace(/\.3mf$/, '.expected.json');

async function groundTruth() {
  if (!fs.existsSync(FIXTURE) || !fs.existsSync(EXPECTED)) {
    fail++; failures.push('ground-truth fixture missing - run node tools/gcode-test/make-fixture.js');
    console.log('  FAIL fixture missing');
    return;
  }
  const want = JSON.parse(fs.readFileSync(EXPECTED, 'utf8'));
  const bytes = new Uint8Array(fs.readFileSync(FIXTURE));
  const res = await G.readSlicedGcode3MF(bytes, { name: 'toolpath-ground-truth.gcode.3mf' });

  ok(res.part === 'Metadata/plate_1.gcode', 'read Metadata/plate_1.gcode out of the archive');
  ok(res.plate === 1, 'plate 1 picked by default');
  ok(res.parsed.meta.filamentDiameterFromFile, 'filament diameter came from the file');
  near(res.parsed.meta.filamentDiameter, want.filamentDiameter, 1e-12, 'filament diameter = 1.75');
  ok(res.parsed.meta.assumed === false,
     'NOTHING was assumed - every width, height and diameter came from the file');
  ok(res.parsed.meta.heightSources.tag === res.parsed.moves.length,
     'every height came from the file\'s own LAYER_HEIGHT tag');
  ok(res.parsed.layers.length === want.layers, want.layers + ' layers');
  ok(res.parsed.moves.length === want.moves.length,
     want.moves.length + ' extrusion moves (travels, primes and retracts dropped)');

  let wWorst = 0, aWorst = 0, lWorst = 0, zWorst = 0, hWorst = 0, featBad = 0, layBad = 0;
  for (let i = 0; i < Math.min(res.parsed.moves.length, want.moves.length); i++) {
    const got = res.parsed.moves[i], exp = want.moves[i];
    wWorst = Math.max(wWorst, Math.abs(got.width - exp.width));
    hWorst = Math.max(hWorst, Math.abs(got.height - exp.height));
    aWorst = Math.max(aWorst, Math.abs(got.angle - exp.angle));
    lWorst = Math.max(lWorst, Math.abs(got.length - exp.length));
    zWorst = Math.max(zWorst, Math.abs(got.z - exp.z));
    if (got.feature !== exp.feature) featBad++;
    if (got.layer !== exp.layer) layBad++;
  }
  ok(wWorst < 1e-4, 'every width matches the fixture (worst ' + wWorst.toExponential(2) + ' mm)');
  ok(hWorst < 1e-12, 'every height matches (worst ' + hWorst.toExponential(2) + ' mm)');
  ok(aWorst < 1e-9, 'every angle matches (worst ' + (aWorst * 180 / Math.PI).toExponential(2) + ' deg)');
  ok(lWorst < 1e-4, 'every length matches (worst ' + lWorst.toExponential(2) + ' mm)');
  ok(zWorst < 1e-9, 'every Z matches');
  ok(featBad === 0, 'every move lands in the feature the slicer tagged');
  ok(layBad === 0, 'every move lands in the right layer');

  // Groups are separately addressable, which is what "separately selectable"
  // has to mean at this layer of the stack.
  const names = res.groups.map(g => g.name);
  ok(names.includes('Support interface'), 'Support interface is its own group');
  ok(names.includes('Outer wall') && names.includes('Support'), 'walls and support are separate groups');
  const si = res.groups.find(g => g.name === 'Support interface');
  ok(si.moves.length === 3 * want.layers, 'Support interface has 3 lines on each of ' + want.layers + ' layers');
  ok(si.built.positions.length === si.moves.length * 12 * 9, 'Support interface geometry is complete');
  ok(si.moves.every(m => Math.abs(m.width - 0.40) < 1e-4), 'Support interface lines measure 0.40 mm wide');

  const total = res.groups.reduce((s, g) => s + g.moves.length, 0);
  ok(total === res.parsed.moves.length, 'the groups partition the moves - none lost, none doubled');
}

// ===========================================================================
section('5. Solidity of an extracted group - the Extract standard');
// ===========================================================================
/*
 * WHAT "WATERTIGHT" MEANS FOR A TOOLPATH OBJECT, precisely.
 *
 * A toolpath is a stack of beads, and in a real print those beads touch and
 * overlap - that is what fuses a part together. So the exported object is a
 * UNION OF TOUCHING CLOSED SOLIDS, not one manifold surface, exactly like any
 * multi-part STL. Two properties are what actually matter, and both are
 * asserted here:
 *
 *   - NO LEAKS. The whole assembly has zero open (count == 1) edges, so there
 *     is no hole anywhere for a slicer to fall through.
 *   - EVERY BEAD IS A SOLID. Each move's shell closes on itself and has
 *     positive signed volume, so none of them is inside-out or torn.
 *
 * What is NOT asserted is strict two-manifoldness over the assembly. Where one
 * bead sits squarely on the one below, their shared face is used by both
 * shells, and an edge there has count 4. `stl_watertight_check.py --odd` counts
 * that as a failure; it is not one, it is two solids in contact. Run that
 * checker WITHOUT `--odd` on these exports (the leak and degeneracy test) - see
 * docs/GCODE-TOOLPATH-IMPORT.md.
 */
async function solidity() {
  const bytes = new Uint8Array(fs.readFileSync(FIXTURE));
  const res = await G.readSlicedGcode3MF(bytes);
  const group = res.groups.find(g => g.name === 'Support interface');
  ok(!!group, 'Support interface group is there to extract');

  const pos = group.built.positions;
  const key = (a, b) => (a < b ? a + '|' + b : b + '|' + a);
  const vid = new Map(); const ids = [];
  for (let i = 0; i < pos.length; i += 3) {
    const k = pos[i].toFixed(6) + ',' + pos[i + 1].toFixed(6) + ',' + pos[i + 2].toFixed(6);
    if (!vid.has(k)) vid.set(k, vid.size);
    ids.push(vid.get(k));
  }
  const counts = new Map();
  for (let t = 0; t < ids.length; t += 3) {
    for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
      const k = key(ids[t + a], ids[t + b]);
      counts.set(k, (counts.get(k) || 0) + 1);
    }
  }
  let open = 0, degen = 0;
  counts.forEach(c => { if (c === 1) open++; });
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i], ay = pos[i+1], az = pos[i+2];
    const bx = pos[i+3], by = pos[i+4], bz = pos[i+5];
    const cx = pos[i+6], cy = pos[i+7], cz = pos[i+8];
    const ux = bx-ax, uy = by-ay, uz = bz-az, vx = cx-ax, vy = cy-ay, vz = cz-az;
    const nx = uy*vz-uz*vy, ny = uz*vx-ux*vz, nz = ux*vy-uy*vx;
    if (Math.sqrt(nx*nx+ny*ny+nz*nz) / 2 < 1e-12) degen++;
  }
  ok(open === 0, 'extracted group has NO open edges - nothing leaks');
  ok(degen === 0, 'extracted group has no degenerate triangles');

  // Every bead individually: closed, and positive volume.
  let notClosed = 0, notPositive = 0, volSum = 0, wantVol = 0;
  for (let m = 0; m < group.moves.length; m++) {
    const shell = pos.subarray(m * G.FLOATS_PER_MOVE, (m + 1) * G.FLOATS_PER_MOVE);
    const sv = new Map(); const si = [];
    for (let i = 0; i < shell.length; i += 3) {
      const k = shell[i].toFixed(6) + ',' + shell[i+1].toFixed(6) + ',' + shell[i+2].toFixed(6);
      if (!sv.has(k)) sv.set(k, sv.size);
      si.push(sv.get(k));
    }
    const sc = new Map();
    for (let t = 0; t < si.length; t += 3) {
      for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
        const k = key(si[t + a], si[t + b]);
        sc.set(k, (sc.get(k) || 0) + 1);
      }
    }
    let bad = 0; sc.forEach(c => { if (c !== 2) bad++; });
    if (bad) notClosed++;
    let vol = 0;
    for (let i = 0; i < shell.length; i += 9) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = Array.from(shell.slice(i, i + 9));
      vol += (ax*(by*cz-bz*cy) - ay*(bx*cz-bz*cx) + az*(bx*cy-by*cx)) / 6;
    }
    if (!(vol > 0)) notPositive++;
    volSum += vol;
    wantVol += group.moves[m].length * group.moves[m].width * group.moves[m].height;
  }
  ok(notClosed === 0, 'all ' + group.moves.length + ' bead shells are closed');
  ok(notPositive === 0, 'all ' + group.moves.length + ' bead shells have positive volume - none inside-out');
  // Positions are a Float32Array, so this compares at float32 precision, not double.
  ok(Math.abs(volSum - wantVol) / wantVol < 1e-6,
     'total extracted volume = sum of length x width x height (rel. error ' +
     (Math.abs(volSum - wantVol) / wantVol).toExponential(2) + ')');

  // The extracted object contains the Support interface and NOTHING else: its
  // bounding box must sit clear of every other feature's beads.
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    minX = Math.min(minX, pos[i]); maxX = Math.max(maxX, pos[i]);
    minY = Math.min(minY, pos[i+1]); maxY = Math.max(maxY, pos[i+1]);
  }
  const others = res.parsed.moves.filter(m => m.feature !== 'Support interface');
  const strayInside = others.filter(m =>
    m.y0 > minY && m.y0 < maxY && m.x0 > minX && m.x0 < maxX);
  ok(strayInside.length === 0,
     'no other feature\'s moves fall inside the extracted bounds - the object is the interface alone');
  console.log('  extracted: ' + group.moves.length + ' beads, ' + (pos.length / 9) +
              ' triangles, bounds X ' + minX.toFixed(2) + '..' + maxX.toFixed(2) +
              ' Y ' + minY.toFixed(2) + '..' + maxY.toFixed(2));
}

// ===========================================================================
section('6. Refusals');
// ===========================================================================
async function refusals() {
  const plain = path.join(REPO, 'fixtures', '3mf', 'pa_pattern.3mf');
  if (fs.existsSync(plain)) {
    let msg = '';
    try { await G.readSlicedGcode3MF(new Uint8Array(fs.readFileSync(plain))); }
    catch (e) { msg = e.message; }
    ok(/No sliced toolpath/.test(msg), 'an unsliced project is refused with a useful message');
    ok(/gcode\.3mf/.test(msg), 'the message says what kind of file to bring instead');
  }
  let junkMsg = '';
  try { await G.readSlicedGcode3MF(new Uint8Array([1, 2, 3, 4, 5])); }
  catch (e) { junkMsg = e.message; }
  ok(junkMsg.length > 0 && !/undefined/.test(junkMsg), 'junk bytes are reported, not thrown raw');
}

// ===========================================================================
section('7. Real Bambu Studio slice (NSO_GCODE_REAL)');
// ===========================================================================
async function realFile() {
  // Two real sliced files are now committed, so this tier runs by default
  // instead of skipping - it was the documented open item. NSO_GCODE_REAL still
  // overrides, to point the same measurements at any other slice.
  const COMMITTED = [
    path.join(REPO, 'fixtures', '3mf', 'tabletop.gcode.3mf'),
    path.join(REPO, 'fixtures', '3mf', 'supportwithinsupport.gcode.3mf')
  ].filter(f => fs.existsSync(f));
  const p = process.env.NSO_GCODE_REAL || COMMITTED.join(path.delimiter);
  if (!p) {
    console.log('  SKIPPED - no real slice found and NSO_GCODE_REAL is unset.');
    return;
  }
  for (const one of p.split(path.delimiter).filter(Boolean)) {
    const label = path.basename(one);
    if (!fs.existsSync(one)) { fail++; failures.push(label + ': not found'); console.log('  FAIL ' + label + ' not found'); continue; }
    const res = await G.readSlicedGcode3MF(new Uint8Array(fs.readFileSync(one)), { name: label });
    ok(res.parsed.moves.length > 0, label + ': extrusion moves found (' + res.parsed.moves.length + ')');
    ok(res.parsed.layers.length > 0, label + ': layers found (' + res.parsed.layers.length + ')');
    ok(res.parsed.features.length > 0, label + ': feature groups found (' + res.parsed.features.length + ')');
    ok(res.parsed.meta.filamentDiameterFromFile, label + ': filament diameter read from the file');
    ok(res.parsed.meta.assumed === false, label + ': nothing assumed - all numbers came from the file');
    // Fold, never spread: a real slice is hundreds of thousands of moves and
    // `Math.min(...arr)` blows the argument limit long before that.
    const span = (key) => res.parsed.moves.reduce(
      (a, m) => (m[key] < a[0] ? a[0] = m[key] : 0, m[key] > a[1] ? a[1] = m[key] : 0, a),
      [Infinity, -Infinity]);
    const [lo, hi] = span('width');
    ok(lo > 0.05 && hi < 3.0, label + ': widths are physically plausible (' +
       lo.toFixed(3) + ' .. ' + hi.toFixed(3) + ' mm)');
    const [hLo, hHi] = span('height');
    ok(hLo > 0.01 && hHi < 1.5, label + ': heights are plausible (' +
       hLo.toFixed(3) + ' .. ' + hHi.toFixed(3) + ' mm)');
    console.log('  ' + label + ': features = ' + res.parsed.features.map(f => f.name).join(', '));
    console.log('  ' + label + ': ' + res.parsed.layers.length + ' layers, ' +
                res.parsed.moves.length + ' moves, widths ' + lo.toFixed(3) + '-' + hi.toFixed(3) + ' mm');
  }
}


// ===========================================================================
// 8. Play's motions and timeline (a guard)
// ===========================================================================
const PLAY_KINDS = new Set(['travel', 'retract', 'unretract', 'wipe', 'zmove']);

/** A layer's printing moves as G-scope lists them (app-microscope.js's segments). */
function layerList(P, L) {
  const list = [];
  for (let k = L.moveStart; k < L.moveEnd; k++) {
    const m = P.moves[k];
    list.push({ id: k, x0: m.x0, y0: m.y0, x1: m.x1, y1: m.y1, z: m.z, layer: m.layer, mv: m });
  }
  return list;
}
/** The timeline's two rules: times add up, and each step starts where the one before ended. */
function timelineHolds(tl, label) {
  let t = 0, timeBad = 0, gap = 0, at = '';
  tl.items.forEach((it, i) => {
    if (Math.abs(it.t0 - t) > 1e-9 || !(it.dur > 0)) timeBad++;
    t += it.dur;
    if (i) {
      const p = tl.items[i - 1], d = Math.hypot(it.x0 - p.x1, it.y0 - p.y1, it.z0 - p.z1);
      if (d > gap) { gap = d; at = p.kind + ' -> ' + it.kind + ' at step ' + i; }
    }
  });
  ok(timeBad === 0 && Math.abs(t - tl.T) < 1e-6, label + ': the times add up - each step starts as the last ends, and they sum to T (' + timeBad + ' off)');
  ok(gap < 1e-6, label + ': every step starts where the one before ended (worst gap ' + gap.toFixed(4) + ' mm' + (at ? ', ' + at : '') + ')');
  let n = 0, endsOk = true;
  tl.items.forEach((it) => { if (it.kind === 'print') { if (Math.abs(tl.printEnd[n] - (it.t0 + it.dur)) > 1e-9) endsOk = false; n++; } });
  ok(endsOk && n === tl.printEnd.length, label + ': printEnd is each printing move\'s end time (' + n + ' moves)');
}

function playHandBuilt() {
  section('8a. Play: a hand-built file');
  const text = [
    '; filament_diameter = 1.75', 'M83', 'G90',
    '; CHANGE_LAYER', '; Z_HEIGHT: 0.2', '; LAYER_HEIGHT: 0.2',
    'G1 Z0.2 F600',
    'G1 X10 Y10 F12000',                 // travel 14.142 mm at 200 mm/s
    'G1 E0.8 F1800',                     // unretract 0.8 mm at 30 mm/s
    '; FEATURE: Outer wall', '; LINE_WIDTH: 0.42',
    'G1 X20 Y10 E0.5 F3000',             // print 10 mm at 50 mm/s
    'G1 X20 Y20 E0.5',                   // print, the modal F
    'G1 E-0.8 F1800',                    // retract
    '; WIPE_START', 'G1 X18 Y20 F6000', '; WIPE_END',   // wipe 2 mm at 100 mm/s
    'G1 Z0.6 F600',                      // Z hop 0.4 mm at 10 mm/s
    'G1 X30 Y30 F12000',                 // travel 15.620 mm
    'G1 Z0.2 F600',                      // Z down
    'G1 E0.8 F1800',                     // unretract
    'G1 X40 Y30 E0.5 F3000',             // print 10 mm
    'G1 E-0.8 F1800',                    // retract
    'G1 Z1 F600',                        // the first Z move after the last line: kept
    'G1 X0 Y200 F12000'                  // end G-code parking: no layer's, dropped
  ].join('\n');
  const P = G.parseGcode(text);
  const want = [
    ['travel', 0, 12000], ['unretract', 0, 1800], ['retract', 2, 1800], ['wipe', 2, 6000],
    ['zmove', 2, 600], ['travel', 2, 12000], ['zmove', 2, 600], ['unretract', 2, 1800],
    ['retract', 3, 1800], ['zmove', 3, 600]
  ];
  const got = P.motions.map((m) => [m.kind, m.after, m.f]);
  ok(JSON.stringify(got) === JSON.stringify(want), 'each motion read as what it is, after the move it follows, with its feed rate (got ' + JSON.stringify(got) + ')');
  ok(P.moves.every((m) => m.f === 3000), 'printing moves carry their feed rate, the modal F included');
  ok(P.motions.every((m) => m.layer === 0), 'every motion belongs to the layer it is in');

  const by = G.motionsByAfter(P), list = layerList(P, P.layers[0]);
  const tl = G.playTimeline(list, by);
  const sec = (mm, mms) => mm / mms;
  const wantSteps = [
    ['travel', sec(Math.hypot(10, 10), 200)], ['unretract', sec(0.8, 30)],
    ['print', sec(10, 50)], ['print', sec(10, 50)],
    ['retract', sec(0.8, 30)], ['wipe', sec(2, 100)], ['zmove', sec(0.4, 10)],
    ['travel', sec(Math.hypot(12, 10), 200)], ['zmove', sec(0.4, 10)], ['unretract', sec(0.8, 30)],
    ['print', sec(10, 50)], ['retract', sec(0.8, 30)], ['zmove', sec(0.8, 10)]
  ];
  ok(JSON.stringify(tl.items.map((it) => it.kind)) === JSON.stringify(wantSteps.map((w) => w[0])),
    'the timeline is the file in order: ' + tl.items.map((it) => it.kind).join(', '));
  let worst = 0;
  tl.items.forEach((it, i) => { if (wantSteps[i]) worst = Math.max(worst, Math.abs(it.dur - wantSteps[i][1])); });
  ok(worst < 1e-9, 'each step takes its length over its feed rate (worst ' + worst.toExponential(2) + ' s)');
  near(tl.T, wantSteps.reduce((a, w) => a + w[1], 0), 1e-9, 'the layer takes the sum of its steps');
  timelineHolds(tl, 'hand-built');

  // An isolation: the moves either side of a gap meet in one straight jump, and the gap's own motions are not shown.
  const iso = G.playTimeline([list[0], list[2]], by);
  ok(iso.items.map((it) => it.kind).join(',') === 'travel,unretract,print,jump,print,retract,zmove',
    'moves not next to each other in the file meet in a jump (got ' + iso.items.map((it) => it.kind).join(',') + ')');
  timelineHolds(iso, 'isolated');
  const none = G.playTimeline(list, null);
  ok(none.items.every((it) => it.kind === 'print') && !none.motions, 'a parse with no motions plays its moves alone');
}

async function playReal() {
  section('8b. Play: real Bambu Studio slices');
  for (const name of ['tabletop.gcode.3mf', 'supportwithinsupport.gcode.3mf']) {
    const f = path.join(REPO, 'fixtures', '3mf', name);
    if (!fs.existsSync(f)) { ok(false, name + ': not found'); continue; }
    const P = (await G.readSlicedGcode3MF(new Uint8Array(fs.readFileSync(f)), { name })).parsed;
    ok(P.motions.length > 0 && P.motions.every((m) => PLAY_KINDS.has(m.kind)), name + ': ' + P.motions.length + ' motions, each a known kind');
    ok(P.motions.every((m) => m.f > 0) && P.moves.every((m) => m.f > 0), name + ': every move and motion has the file\'s feed rate');
    let order = true;
    for (let i = 1; i < P.motions.length; i++) if (P.motions[i].after < P.motions[i - 1].after) order = false;
    ok(order && P.motions.every((m) => m.after <= P.moves.length), name + ': motions in file order');
    const tail = P.motions.filter((m) => m.after === P.moves.length).map((m) => m.kind);
    ok(tail.length > 0 && tail[tail.length - 1] === 'zmove' && tail.slice(0, -1).every((k) => k === 'retract' || k === 'wipe'),
      name + ': after the last line, only its wipe and retraction and the first Z move (' + tail.join(', ') + ')');

    const by = G.motionsByAfter(P);
    let short = [], all = [];
    P.layers.forEach((L) => {
      const tl = G.playTimeline(layerList(P, L), by), ks = new Set(tl.items.map((it) => it.kind));
      if (L.index > 0 && L.index < P.layers.length - 1 && !['travel', 'retract', 'unretract', 'wipe'].every((k) => ks.has(k))) short.push(L.index);
      all.push(tl);
    });
    ok(short.length === 0, name + ': every layer between the first and last has travels, retractions, unretractions and wipes' + (short.length ? ' (not layers ' + short.slice(0, 8).join(', ') + ')' : ''));
    const mid = all[Math.floor(all.length / 2)];
    timelineHolds(mid, name + ' middle layer');
    let bad = 0;
    all.forEach((tl) => {
      let t = 0, g = 0;
      tl.items.forEach((it, i) => { if (Math.abs(it.t0 - t) > 1e-9) bad++; t += it.dur; if (i) { const p = tl.items[i - 1]; g = Math.max(g, Math.hypot(it.x0 - p.x1, it.y0 - p.y1, it.z0 - p.z1)); } });
      if (g > 1e-6 || Math.abs(t - tl.T) > 1e-6) bad++;
    });
    ok(bad === 0, name + ': on all ' + all.length + ' layers the times add up and the path never jumps');
  }
}

(async () => {
  await groundTruth();
  await solidity();
  await refusals();
  await realFile();
  playHandBuilt();
  await playReal();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  if (fail) { failures.forEach(f => console.log('  - ' + f)); process.exit(1); }
})().catch(e => { console.error(e); process.exit(1); });
