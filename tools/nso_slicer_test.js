#!/usr/bin/env node
/*
 * The in-house slicer's own suite - Tasks 2-6, against independent answers.
 *
 *   node tools/nso_slicer_test.js
 *
 *   1. sections   every layer's area against manifold-3d's OWN slicer
 *                 (Manifold.slice - a different implementation, same kernel
 *                 build) on closed repo meshes; loop orientation; an open mesh;
 *                 a mesh wound inside out.
 *   2. walls      loop positions and counts on walls of known thickness.
 *   3. infill     grid line spacing and angle read back off the G-code;
 *                 density actually scales the extrusion.
 *   4. shells     top / bottom layer counts on a plain box.
 *   5. overhang   cones either side of the threshold; a mushroom's cap; a
 *                 floating slab over the plate vs over the piece.
 *   6. G-code     through parseGcode: widths recovered, nothing assumed.
 *   7. conflicts  two objects sharing a layer.
 *   8. constants  every measured default present, with its source.
 *   9. thin walls Detect thin wall (classic): a wall under 1.05 x the bead is
 *                 ONE centre pass at the bead's width - a strip, a ring, a
 *                 loop with a serpentine joined to it (one path, loop then
 *                 serpentine), a fin on a block; 1.05 x the bead and up
 *                 unchanged; on for a support, off for a part unless asked;
 *                 and the repo meshes' G-code pinned byte for byte, flag off
 *                 and on (none of them has a thin wall 0.13 mm or wider).
 *  10. arachne   variable-width walls: thin strips one bead their own width,
 *                a strip shared out over its beads, the distribution count,
 *                the minimum feature / wall width, a wedge, the threshold
 *                angle; thick parts byte for byte as Classic; supports Classic.
 *  11. feet      two real Bambu slices of a 60 mm block (the owner's TPU
 *                anti-vibration feet): Arachne with two walls - every feature
 *                and inset as Bambu's; no walls, no shells, 3D honeycomb 10 %.
 */
'use strict';

const path = require('path');
const ROOT = path.join(__dirname, '..');
const SL = require('../nso_slicer.js');
const G = require('../nso-gcode-lines.js');
const { readSTL } = require('./nso_stl_io.js');
const crypto = require('crypto');

let pass = 0, fail = 0;
function check(what, cond, got) {
  if (cond) { pass++; console.log('  ok   ' + what + (got !== undefined ? '  [' + got + ']' : '')); }
  else { fail++; console.log('  FAIL ' + what + (got !== undefined ? '  [' + got + ']' : '')); }
}
function section(t) { console.log('\n== ' + t); }
const f4 = v => (+v).toFixed(4);

function quad(out, a, b, c, d) { out.push(...a, ...b, ...c, ...a, ...c, ...d); }
function prism(fp, z0, z1) {
  const out = [];
  const n = fp.length;
  for (let i = 1; i + 1 < n; i++) {
    out.push(fp[0][0], fp[0][1], z1, fp[i][0], fp[i][1], z1, fp[i + 1][0], fp[i + 1][1], z1);
    out.push(fp[0][0], fp[0][1], z0, fp[i + 1][0], fp[i + 1][1], z0, fp[i][0], fp[i][1], z0);
  }
  for (let i = 0; i < n; i++) {
    const p = fp[i], q = fp[(i + 1) % n];
    quad(out, [p[0], p[1], z0], [q[0], q[1], z0], [q[0], q[1], z1], [p[0], p[1], z1]);
  }
  return out;
}
const rect = (x0, x1, y0, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const rect0 = rect;
/** Upright cone frustum, n sides, radius r0 at z0 -> r1 at z1 (outward wound). */
function frustum(n, r0, r1, z0, z1) {
  const out = [];
  const P = (r, k, z) => [r * Math.cos(2 * Math.PI * k / n), r * Math.sin(2 * Math.PI * k / n), z];
  for (let k = 0; k < n; k++) {
    const a0 = P(r0, k, z0), b0 = P(r0, k + 1, z0), a1 = P(r1, k, z1), b1 = P(r1, k + 1, z1);
    quad(out, a0, b0, b1, a1);
    out.push(0, 0, z1, ...a1, ...b1);
    out.push(0, 0, z0, ...b0, ...a0);
  }
  return out;
}
(async () => {
  const wasm = await SL.loadKernel({});

  // =========================================================================
  section('1. Sections - exact, against manifold-3d\'s own Manifold.slice');
  // =========================================================================
  const meshes = [
    ['fixtures/box-20mm.stl'], ['fixtures/cylinder_r10h30_s64.stl'], ['fixtures/fixture_sphere_curved.stl'],
    ['fixtures/hinge_knuckle_box.stl'], ['fixtures/quick/shape-torus.stl'], ['fixtures/quick/shape-tube.stl']
  ];
  for (const [f] of meshes) {
    const soup = readSTL(path.join(ROOT, f));
    const planes = SL.slicePlanes(zMinOf(soup), zMaxOf(soup), SL.defaultsFor(0.4));
    const mine = SL.sliceMesh(soup, planes, { weldMm: 1e-4 });
    // manifold's slicer on the same triangles
    const n = soup.length / 9;
    const mesh = new wasm.Mesh({ numProp: 3, vertProperties: Float32Array.from(soup), triVerts: Uint32Array.from({ length: n * 3 }, (_, i) => i) });
    mesh.merge();
    const man = new wasm.Manifold(mesh);
    let worst = 0, open = 0;
    mine.sections.forEach((sec, i) => {
      const a = sec.loops.reduce((s, l) => s + SL.signedArea(l), 0);
      const cs = man.slice(planes[i].sliceZ);
      const b = cs.area();
      cs.delete();
      open += sec.openChains;
      worst = Math.max(worst, Math.abs(a - b) / Math.max(1, b));
    });
    man.delete();
    check(f + ': every layer\'s area equals Manifold.slice\'s (rel 1e-5), no open chains', worst < 1e-5 && open === 0,
          planes.length + ' layers, worst rel ' + worst.toExponential(2));
  }
  {
    const soup = readSTL(path.join(ROOT, 'fixtures/quick/shape-tube.stl'));
    const pl = SL.slicePlanes(zMinOf(soup), zMaxOf(soup), SL.defaultsFor(0.4));
    const sec = SL.sliceMesh(soup, pl, {}).sections[Math.floor(pl.length / 2)];
    const areas = sec.loops.map(SL.signedArea).sort((a, b) => b - a);
    check('a tube: the outer loop runs counter-clockwise (+area), the bore clockwise (-area)',
          sec.loops.length === 2 && areas[0] > 0 && areas[1] < 0, areas.map(v => v.toFixed(2)).join(', '));
    const inv = soup.slice();
    for (let i = 0; i < inv.length; i += 9) for (let k = 0; k < 3; k++) { const t = inv[i + 3 + k]; inv[i + 3 + k] = inv[i + 6 + k]; inv[i + 6 + k] = t; }
    const r0 = SL.sliceObjects([{ name: 't', soup }], SL.defaultsFor(0.4, { emitGcode: false }), wasm);
    const r1 = SL.sliceObjects([{ name: 't', soup: inv }], SL.defaultsFor(0.4, { emitGcode: false }), wasm);
    const same = r0.objects[0].layers.every((L, i) => Math.abs(L.areaMm2 - r1.objects[0].layers[i].areaMm2) < 1e-6);
    check('wound inside out: detected, read reversed, the same section areas', r1.objects[0].flipped && !r0.objects[0].flipped && same);
  }
  {
    const soup = readSTL(path.join(ROOT, 'fixtures/damage/shape-sphere_hole.stl'));
    const r = SL.sliceObjects([{ name: 'open', soup }], SL.defaultsFor(0.4, { emitGcode: false }), wasm);
    const st = r.objects[0].sectionStats;
    check('an open mesh is still sliced: its open chains are counted and closed across the gap, none dropped',
          r.ok && st.openChains > 0 && st.closedByGap > 0 && st.droppedChains === 0, JSON.stringify(st));
  }
  {
    const r = SL.sliceObjects([{ name: 'box', soup: prism(rect(0, 20, 0, 20), 0, 10) }], SL.defaultsFor(0.4, { emitGcode: false }), wasm);
    const pz = r.planes.map(p => p.printZ);
    check('layer stack: print z 0.2, 0.4 ... 10.0 for a 10 mm part at 0.2 mm', pz.length === 50 && Math.abs(pz[0] - 0.2) < 1e-9 &&
          Math.abs(pz[49] - 10) < 1e-9, pz.length + ' layers, ' + f4(pz[0]) + '..' + f4(pz[49]));
    const r2 = SL.sliceObjects([{ name: 'box', soup: prism(rect(0, 20, 0, 20), 0, 10) }],
      SL.defaultsFor(0.4, { layerMm: 0.3, firstLayerMm: 0.2, emitGcode: false }), wasm);
    check('first layer height honoured (0.2 then 0.3)', Math.abs(r2.planes[0].h - 0.2) < 1e-9 && Math.abs(r2.planes[1].printZ - 0.5) < 1e-9);
  }

  // =========================================================================
  section('2. Walls - measured offsets, real loop counts');
  // =========================================================================
  {
    const o = SL.defaultsFor(0.4, { emitGcode: false });
    const w = o.outerWallWidthMm, s = SL.spacingOf(w, 0.2);
    check('default wall width is the repo\'s measured floor: 0.42 at 0.4, 0.63 at 0.6',
          w === 0.42 && SL.defaultsFor(0.6).outerWallWidthMm === 0.63);
    const r = SL.sliceObjects([{ name: 'box', soup: prism(rect(0, 20, 0, 20), 0, 4) }], o, wasm);
    const L = r.objects[0].layers[10];
    const outer = L.paths.find(p => p.feature === 'Outer wall'), inner = L.paths.find(p => p.feature === 'Inner wall');
    const minX = p => Math.min(...p.pts.map(q => q[0]));
    check('outer wall centre w/2 inside the part', Math.abs(minX(outer) - w / 2) < 1e-6, f4(minX(outer)));
    check('inner wall one stadium spacing inside that', Math.abs(minX(inner) - minX(outer) - s) < 1e-6, f4(minX(inner) - minX(outer)));
    const thin = (t) => SL.sliceObjects([{ name: 'rib', soup: prism(rect(0, 20, 0, t), 0, 4) }], o, wasm).objects[0].layers[10];
    const t1 = thin(1.0), t2 = thin(2.0), t3 = thin(0.3);
    check('a 1.0 mm rib takes ONE wall (too thin for a second at 0.42)', t1.wallCount === 1, t1.wallCount);
    check('a 2.0 mm rib takes two', t2.wallCount === 2, t2.wallCount);
    check('a 0.3 mm fin - thinner than one line - takes none', t3.wallCount === 0, t3.wallCount);
    const o5 = SL.defaultsFor(0.4, { wallLoops: 5, emitGcode: false });
    const b5 = SL.sliceObjects([{ name: 'box', soup: prism(rect(0, 20, 0, 20), 0, 4) }], o5, wasm).objects[0].layers[10];
    check('wallLoops is honoured: 5 loops, each one spacing further in', b5.wallCount === 5 &&
      b5.paths.filter(p => /wall/.test(p.feature)).map(minX).sort((a, b) => a - b)
        .every((x, i, arr) => i === 0 || Math.abs(x - arr[i - 1] - s) < 1e-6));
  }

  // =========================================================================
  section('3. Infill - real line families, density-parameterised');
  // =========================================================================
  {
    const soup = prism(rect(0, 40, 0, 40), 0, 6);
    const run = d => {
      const r = SL.sliceObjects([{ name: 'b', soup }], SL.defaultsFor(0.4, { sparseDensity: d }), wasm);
      return G.parseGcode(r.gcode).moves.filter(m => m.feature === 'Sparse infill' && Math.abs(m.z - 3.0) < 1e-6);
    };
    const m15 = run(0.15), m30 = run(0.30);
    const s = SL.spacingOf(0.42, 0.2);
    const diag = m15.filter(m => Math.abs(Math.sin(2 * m.angle)) > 0.999 && m.length > 2);
    const fam45 = diag.filter(m => Math.cos(2 * (m.angle - Math.PI / 4)) > 0);
    const us = [...new Set(fam45.map(m => Math.round((m.y0 - m.x0) / Math.SQRT2 * 1e3) / 1e3))].sort((a, b) => a - b);
    const gaps = us.slice(1).map((u, i) => u - us[i]);
    check('grid, 15 %: both 45 and 135 deg families on one layer', fam45.length > 0 && diag.length > fam45.length);
    check('grid line spacing is 2 x spacing / density', gaps.length > 2 && gaps.every(g => Math.abs(g - 2 * s / 0.15) < 1e-3),
          f4(gaps[0]) + ' vs ' + f4(2 * s / 0.15));
    const len = ms => ms.reduce((a, m) => a + m.length, 0);
    const ratio = len(m30) / len(m15);
    check('doubling density doubles the sparse extrusion (lines only; anchors differ) - within 15 %', Math.abs(ratio - 2) < 0.3, ratio.toFixed(3));
    const rz = SL.sliceObjects([{ name: 'b', soup }], SL.defaultsFor(0.4, { sparsePattern: 'zigzag' }), wasm);
    const zz = G.parseGcode(rz.gcode).moves.filter(m => m.feature === 'Sparse infill');
    const angs = z => new Set(zz.filter(m => Math.abs(m.z - z) < 1e-6 && m.length > 2 && Math.abs(Math.sin(2 * m.angle)) > 0.999)
      .map(m => Math.round(((m.angle * 180 / Math.PI) % 180 + 180) % 180)));
    const a1 = angs(3.0), a2 = angs(3.2);
    check('zigzag: one family per layer, alternating 45 / 135', a1.size === 1 && a2.size === 1 && [...a1][0] !== [...a2][0],
          [...a1] + ' / ' + [...a2]);
    const rs = zz.filter(m => Math.abs(m.z - 3.0) < 1e-6);
    check('zigzag lines are joined: fewer runs than lines', new Set(rs.map(m => m.run)).size < rs.filter(m => m.length > 2).length);
    // every infill point inside the part's infill boundary
    const r = SL.sliceObjects([{ name: 'b', soup }], SL.defaultsFor(0.4), wasm);
    const inset = 0.42 / 2 + s + s * 0.85;
    const moves = G.parseGcode(r.gcode).moves;
    const topZ = Math.max(...moves.map(m => m.z));
    const within = (ms, d) => ms.flatMap(m => [[m.x0, m.y0], [m.x1, m.y1]])
      .filter(([x, y]) => x < d - 1e-3 || y < d - 1e-3 || x > 40 - d + 1e-3 || y > 40 - d + 1e-3).length;
    const body = moves.filter(m => /infill|surface|Bridge/.test(m.feature) && m.z < topZ - 1e-6);
    check('every infill bead centre stays inside the infill boundary (0.85 spacing in from the inner wall)', within(body, inset) === 0,
          within(body, inset) + ' outside of ' + body.length * 2);
    // top layer: only the outer wall, so its fill runs out to 0.85 spacing inside THAT
    const top = moves.filter(m => m.feature === 'Top surface' && Math.abs(m.z - topZ) < 1e-6);
    const insetTop = 0.21 + 0.85 * s;
    check('on the top layer the fill reaches out to the outer wall instead, and no further', within(top, insetTop) === 0 &&
          Math.min(...top.flatMap(m => [m.x0, m.x1])) < inset - 0.1, within(top, insetTop) + ' outside');
  }

  // =========================================================================
  section('4. Shells');
  // =========================================================================
  {
    const r = SL.sliceObjects([{ name: 'b', soup: prism(rect(0, 30, 0, 30), 0, 6) }], SL.defaultsFor(0.4, { emitGcode: false }), wasm);
    const kinds = r.objects[0].layers.map(L => L.areas.sparse > 1 ? 'sparse' : 'solid');
    const firstSparse = kinds.indexOf('sparse'), lastSparse = kinds.lastIndexOf('sparse');
    // top: max(top_shell_layers 3, ceil(top_shell_thickness 0.8 / 0.2)) = 4
    check('3 bottom solid layers; 4 top (top_shell_thickness 0.8 mm at 0.2 mm layers); sparse between',
          firstSparse === 3 && lastSparse === kinds.length - 5,
          'sparse ' + firstSparse + '..' + lastSparse + ' of ' + kinds.length);
    const L0 = r.objects[0].layers[0], Lt = r.objects[0].layers[kinds.length - 1];
    check('the first layer is Bottom surface, the last Top surface',
          L0.paths.some(p => p.feature === 'Bottom surface') && Lt.paths.some(p => p.feature === 'Top surface'));
    check('the first solid layer over sparse is a (internal) Bridge, as in the real slice',
          r.objects[0].layers[lastSparse + 1].paths.some(p => p.feature === 'Bridge'));
    check('only the outer wall on the top layer (top_one_wall_type = all top)',
          Lt.wallCount === 1 && !Lt.paths.some(p => p.feature === 'Inner wall'));
  }

  // =========================================================================
  section('5. Overhang - per-layer geometry, independent of the facet detector');
  // =========================================================================
  {
    // Inverted cones: the flank's slope from horizontal is atan(h / (r1 - r0)).
    const cone = deg => frustum(64, 3, 3 + 8 / Math.tan(deg * Math.PI / 180), 0, 8);
    const call = (deg, thr) => SL.sliceObjects([{ name: 'c', soup: cone(deg) }],
      SL.defaultsFor(0.4, { supportThresholdDeg: thr, emitGcode: false }), wasm).objects[0].overhang;
    const o25 = call(25, 30), o35 = call(35, 30), o40 = call(40, 45), o50 = call(50, 45);
    check('a flank 25 deg off horizontal needs support at the 30 deg threshold', o25.length === 1 && o25[0].layers > 30,
          o25.length + ' region, ' + (o25[0] ? o25[0].layers : 0) + ' layers');
    check('a flank 35 deg off horizontal does not', o35.length === 0, o35.length);
    check('at 45 deg: 40 needs support, 50 does not', o40.length === 1 && o50.length === 0, o40.length + ' / ' + o50.length);
    check('the overhanging flank is one linked region through every layer, standing on the plate',
          o25[0].firstLayer === 1 && o25[0].standsOn === 'plate');
    // mushroom: a 4 mm stem under a 16 mm cap
    const mush = prism(rect(-2, 2, -2, 2), 0, 6).concat(prism(rect(-8, 8, -8, 8), 6, 8));
    const om = SL.sliceObjects([{ name: 'm', soup: mush }], SL.defaultsFor(0.4, { emitGcode: false }), wasm).objects[0];
    const step = 0.2 / Math.tan(30 * Math.PI / 180);
    const expect = 256 - (4 + 2 * step) * (4 + 2 * step);
    check('a mushroom cap: one region at its first layer, area = cap - (stem grown by the printable step)',
          om.overhang.length === 1 && Math.abs(om.overhang[0].footprintMm2 - expect) < 0.05,
          om.overhang.length + ' region, ' + (om.overhang[0] ? om.overhang[0].footprintMm2.toFixed(3) : '-') + ' vs ' + expect.toFixed(3));
    check('... and its outer wall on that layer is tagged Overhang wall',
          om.layers[om.overhang[0].firstLayer].paths.some(p => p.feature === 'Overhang wall'));
    // a slab floating over a block vs over the plate
    const over = prism(rect(0, 10, 0, 10), 0, 4).concat(prism(rect(0, 10, 0, 10), 5, 6));
    const oo = SL.sliceObjects([{ name: 'o', soup: over }], SL.defaultsFor(0.4, { emitGcode: false }), wasm).objects[0].overhang;
    // a ledge at an edge's END: a 13.5 mm slab on a 10 mm block, flush along two edges - their midpoints are over the block, their ends over air.
    // Bambu calls those ends Overhang wall (Circular and Sphere's corner ledges, 15.2); judged at the midpoint alone they are never found
    const ledge = prism(rect(0, 10, 0, 10), 0, 4).concat(prism(rect(-2, 11.5, 0, 10), 4, 4.4));
    const ledgeLen = sub => {
      const L = SL.sliceObjects([{ name: 'l', soup: ledge }], SL.defaultsFor(0.4, { emitGcode: false, wallLoops: 1, overhangSubMm: sub }), wasm).objects[0].layers;
      const first = L.find(l => l.printZ > 4.01);
      return first.paths.filter(q => q.feature === 'Overhang wall').reduce((a, q) => a + q.pts.reduce((b, pt, i) => i ? b + Math.hypot(pt[0] - q.pts[i - 1][0], pt[1] - q.pts[i - 1][1]) : 0, 0), 0);
    };
    const lenOld = ledgeLen(0), lenNew = ledgeLen(0.2);
    // the two short sides hang whole (2 x ~9.6 mm); the long sides' hanging ends are 2 x (1.8 + 1.3) mm more, found only along the edge
    check('a slab flush along two edges, 3.1 mm of each hanging past its block at the ends: the midpoint alone finds the two short sides only, the edge judged along its length finds the ends as well',
          Math.abs(lenOld - 19.2) < 1 && Math.abs((lenNew - lenOld) - 6.2) < 1,
          'midpoint ' + lenOld.toFixed(2) + ' mm; along the edge ' + lenNew.toFixed(2) + ' mm');
    check('the default is the along-the-edge rule (overhangSubMm 0.2)', SL.defaultsFor(0.4).overhangSubMm === 0.2, SL.defaultsFor(0.4).overhangSubMm);
    check('a slab over the piece itself needs support standing on the MODEL', oo.length === 1 && oo[0].standsOn === 'model', oo[0] && oo[0].standsOn);
    const half = prism(rect(0, 10, 0, 10), 0, 4).concat(prism(rect(0, 20, 0, 10), 5, 6));
    const oh = SL.sliceObjects([{ name: 'h', soup: half }], SL.defaultsFor(0.4, { emitGcode: false }), wasm).objects[0].overhang;
    check('half over the piece, half over the plate: "both", split by area',
          oh.length === 1 && oh[0].standsOn === 'both' && Math.abs(oh[0].overModelMm2 - 100) < 0.5 && Math.abs(oh[0].overPlateMm2 - 100) < 0.5,
          oh[0] && oh[0].overModelMm2.toFixed(2) + ' / ' + oh[0].overPlateMm2.toFixed(2));
  }

  // =========================================================================
  section('6. G-code - through the importer G-scope uses');
  // =========================================================================
  {
    const soup = readSTL(path.join(ROOT, 'fixtures/fixture_sphere_curved.stl'));
    const r = SL.sliceObjects([{ name: 'sphere', soup }], SL.defaultsFor(0.4), wasm);
    const p = G.parseGcode(r.gcode);
    check('parseGcode reads it with nothing assumed (filament, E mode, every layer height from the file)', !p.meta.assumed && !p.warnings.length);
    check('one parsed layer per sliced layer', p.meta.layerCount === r.planes.length, p.meta.layerCount + ' / ' + r.planes.length);
    const wErr = p.moves.reduce((m, mv) => Math.max(m, Math.abs(mv.width - 0.42)), 0);
    check('every move\'s width recovered from its own E: 0.42 (to 2e-3; XY are written to 4 decimals)', wErr < 2e-3, wErr.toExponential(2));
    const zs = new Set(p.moves.map(m => m.z.toFixed(4)));
    check('every move prints at a sliced layer\'s Z', [...zs].every(z => r.planes.some(pl => Math.abs(pl.printZ - +z) < 1e-6)));
    const feats = new Set(p.features.map(f => f.name));
    const known = Object.keys(G.FEATURE_COLORS);
    check('every feature name is one G-scope already colours', [...feats].every(f => known.includes(f)), [...feats].join(', '));
    const loops = p.moves.filter(m => m.feature === 'Outer wall');
    const runs = new Set(loops.map(m => m.run));
    const nPaths = r.objects[0].layers.reduce((a, L) => a + L.paths.filter(q => q.feature === 'Outer wall').length, 0);
    check('each wall path prints as one continuous run: travel between paths, none within', runs.size === nPaths && nPaths < loops.length,
          runs.size + ' runs, ' + nPaths + ' paths, ' + loops.length + ' moves');
  }

  // =========================================================================
  section('7. Conflicts - two objects on one layer');
  // =========================================================================
  {
    const a = prism(rect(0, 10, 0, 10), 0, 5), b = prism(rect(9, 19, 0, 10), 2, 5), c = prism(rect(10.5, 19, 0, 10), 0, 5);
    const r = SL.sliceObjects([{ name: 'a', soup: a }, { name: 'b', soup: b }], SL.defaultsFor(0.4, { emitGcode: false }), wasm);
    const layers = r.conflicts.map(k => k.layer);
    check('overlapping objects: a conflict on every shared layer, numbered from 1, 10 mm^2 each',
          layers.length === 15 && layers[0] === 11 && r.conflicts.every(k => Math.abs(k.areaMm2 - 10) < 1e-6),
          layers[0] + '..' + layers[layers.length - 1] + ', ' + (r.conflicts[0] ? r.conflicts[0].areaMm2.toFixed(3) : '-'));
    const r2 = SL.sliceObjects([{ name: 'a', soup: a }, { name: 'c', soup: c }], SL.defaultsFor(0.4, { emitGcode: false }), wasm);
    check('0.5 mm apart: no conflict', r2.conflicts.length === 0, r2.conflicts.length);
  }

  // =========================================================================
  section('8. Constants and the kernel');
  // =========================================================================
  {
    const C = SL.CONSTANTS;
    const keys = ['wallWidth', 'bambuLine06', 'perimeterRule', 'supportThresholdDeg', 'treeTaper', 'treeWall', 'supportGap', 'interfaceStrand', 'flow'];
    check('every measured constant is present and cites its source', keys.every(k => C[k] && typeof C[k].source === 'string' && C[k].source.length > 40));
    check('the taper law is the tree module\'s own (2 mm tip, 5 deg)', C.treeTaper.tipDiameterMm === 2 && C.treeTaper.angleDeg === 5);
    check('the gap: 0.18 designed, 0.182 measured', C.supportGap.designMm === 0.18 && C.supportGap.measuredMm === 0.182);
    check('the interface: NSO 0.42 @ 1.2, Bambu 0.61 @ 1.09', C.interfaceStrand.nso.widthMm === 0.42 && C.interfaceStrand.nso.pitchMm === 1.2 &&
          C.interfaceStrand.bambuMeasured.widthMm === 0.61 && C.interfaceStrand.bambuMeasured.pitchMm === 1.09);
    const g = SL.geometry(wasm);
    const a = g.of([rect(0, 10, 0, 10)]); g.offset(a, -1); g.inter(a, g.of([rect(5, 15, 0, 10)]));
    const before = g.arenaSize(); g.free();
    check('the Clipper2 adapter frees every WASM object it made', before > 0 && g.arenaSize() === 0, before + ' freed');
    check('an empty polygon list is an empty section, not a crash (binding: polygons2vec reads polygons[0])',
          (() => { const h = SL.geometry(wasm); try { return h.of([]).isEmpty(); } finally { h.free(); } })());
  }

  // =========================================================================
  section('9. Thin walls - classic walls with Detect thin wall on');
  // =========================================================================
  {
    const W = SL.defaultsFor(0.4).outerWallWidthMm;            // 0.42
    /* a region (polygons with holes, Positive) extruded z0..z1, as a soup */
    const extrudeCS = (polys, z0, z1) => {
      const cs = new wasm.CrossSection(polys, 'Positive');
      const m = cs.extrude(z1 - z0), mesh = m.getMesh(), np = mesh.numProp, V = mesh.vertProperties, T = mesh.triVerts, out = [];
      for (let i = 0; i < T.length; i++) out.push(V[T[i] * np], V[T[i] * np + 1], V[T[i] * np + 2] + z0);
      cs.delete(); m.delete();
      return out;
    };
    const unionRects = rs => {
      const parts = rs.map(r => new wasm.CrossSection([rect(...r)], 'Positive'));
      const u = wasm.CrossSection.union(parts), polys = u.toPolygons();
      parts.forEach(c => c.delete()); u.delete();
      return polys;
    };
    const plen = p => { const q = p.closed ? p.pts.concat([p.pts[0]]) : p.pts; let l = 0; for (let i = 0; i + 1 < q.length; i++) l += Math.hypot(q[i + 1][0] - q[i][0], q[i + 1][1] - q[i][1]); return l; };
    const opts = over => SL.defaultsFor(0.4, Object.assign({ layerMm: 0.2, firstLayerMm: 0.2 }, over));
    const slice = (soup, over, ob) => SL.sliceObjects([Object.assign({ name: 't', soup }, ob || {})], opts(over), wasm);
    const live = r => r.objects[0].layers.filter(L => L.areaMm2 > 0);

    // a 0.40 x 20 strip, 1 mm tall: nothing without the flag, one pass with it
    const strip = (wd, len) => prism(rect(0, len, 0, wd), 0, 1);
    const off40 = slice(strip(0.40, 20)), on40 = slice(strip(0.40, 20), { detectThinWall: true });
    /* without the flag the classic inset keeps no loop - and the strip is Gap infill, one line (2026-11-20: Studio prints the thin board's 0.4 mm bar,
       Detect thin wall off; before gap infill nothing was drawn) */
    check('a 0.40 strip (under the bead): without Detect thin wall, no wall loop - the strip is one Gap infill line down its middle (no thin-wall pass)',
          live(off40).every(L => L.paths.length === 1 && L.paths[0].feature === 'Gap infill' && !L.paths[0].thinWall), live(off40).map(L => L.paths.map(q => q.feature).join('+')).join(' '));
    const ps = live(on40).map(L => L.paths);
    const p0 = ps[0][0];
    check('...with it, every layer is ONE open Outer wall pass at the bead\'s width, down the middle (y 0.200), its ends flush: half a bead in (x 0.200 - 19.800)',
          ps.length === 5 && ps.every(l => l.length === 1 && !l[0].closed && l[0].feature === 'Outer wall' && l[0].width === W && l[0].thinWall) &&
          ps.every(l => l[0].pts.every(q => Math.abs(q[1] - 0.2) < 0.022)) &&
          ps.every(l => { const xs = l[0].pts.map(q => q[0]); return Math.abs(Math.min(...xs) - 0.2) < 0.022 && Math.abs(Math.max(...xs) - 19.8) < 0.022; }),
          ps.length + ' layers; ' + p0.pts.map(q => q.map(f4).join(',')).join(' -> '));
    const pg = G.parseGcode(on40.gcode);
    const thinMoves = pg.moves.filter(m => m.feature === 'Outer wall');
    check('...and its G-code reads back at the bead\'s own width (flow for a full bead, as Bambu\'s thin wall: E/mm = its outer wall\'s)',
          thinMoves.length > 0 && thinMoves.every(m => Math.abs(m.width - W) < 2e-4), thinMoves.length + ' moves at ' + f4(thinMoves[0] && thinMoves[0].width));
    // 0.43: a sliver drawn round, out and back, without; one pass with
    const off43 = slice(strip(0.43, 20)), on43 = slice(strip(0.43, 20), { detectThinWall: true });
    const len43 = live(off43).map(L => L.paths.reduce((a, q) => a + plen(q), 0));
    check('a 0.43 strip: without the flag a closed sliver outline (two passes, out and back); with it ONE open pass, the same path count as 0.40',
          live(off43).every(L => L.paths.length === 1 && L.paths[0].closed) && len43.every(l => l > 39) &&
          live(on43).every((L, i) => L.paths.length === 1 && !L.paths[0].closed && Math.abs(plen(L.paths[0]) - plen(ps[i][0])) < 0.05),
          'without: ' + len43.map(l => l.toFixed(2)).join(' ') + ' mm; with: ' + live(on43).map(L => plen(L.paths[0]).toFixed(2)).join(' ') + ' mm');
    // 1.05 x the bead and up: walls as ever, byte for byte
    const thick = [0.45, 0.63, 1.0, 2.0].map(wd => { const a = slice(strip(wd, 20)).gcode, b = slice(strip(wd, 20), { detectThinWall: true }).gcode; return a === b; });
    check('strips of 0.45 / 0.63 / 1.0 / 2.0 mm (1.05 bead = ' + f4(1.05 * W) + ' and up): the same G-code with the flag as without', thick.every(Boolean), thick.join(' '));
    // a ring: one closed path round its middle
    const ring = (() => { const n = 96, P = r => Array.from({ length: n }, (_, k) => [r * Math.cos(2 * Math.PI * k / n), r * Math.sin(2 * Math.PI * k / n)]);
      return extrudeCS([P(5.2), P(4.8).reverse()], 0, 1); })();
    const rr = live(slice(ring, { detectThinWall: true }));
    const want = 2 * Math.PI * 5 * Math.cos(Math.PI / 96);   // the 96-gon's own centreline
    check('a 0.40 ring (r 5): ONE closed path a layer round its middle, its length the centreline\'s to 0.5 %',
          rr.every(L => L.paths.length === 1 && L.paths[0].closed && Math.abs(plen(L.paths[0]) / want - 1) < 0.005 &&
            L.paths[0].pts.every(q => Math.abs(Math.hypot(q[0], q[1]) - 5) < 0.03)),
          rr.map(L => L.paths.length + ' ' + (L.paths[0] && L.paths[0].closed ? 'closed ' : 'open ') + (L.paths[0] ? plen(L.paths[0]).toFixed(2) : '-')).join(' | ') + ' against ' + want.toFixed(2));
    // a loop with a serpentine joined to it at one point (the support sheet's shape)
    const PITCH = 0.84;
    const centre = [[[0.2, 0.2], [9.8, 0.2]], [[9.8, 0.2], [9.8, 5.8]], [[9.8, 5.8], [0.2, 5.8]], [[0.2, 5.8], [0.2, 0.2]],   // the loop, 9.6 x 5.6
                    [[9.8, 1.04], [8.96, 1.04]]];                                                                          // the bridge, one pitch
    let x = 8.96, up = true, nLines = 0;
    while (x >= 1.04 - 1e-9) {                                                     // lines a pitch apart, a pitch off the loop
      centre.push(up ? [[x, 1.04], [x, 4.96]] : [[x, 4.96], [x, 1.04]]); nLines++;
      if (x - PITCH >= 1.04 - 1e-9) centre.push([[x, up ? 4.96 : 1.04], [x - PITCH, up ? 4.96 : 1.04]]);
      x -= PITCH; up = !up;
    }
    /* each centreline segment a strip 0.40 wide, square ends half a line past its points (as the sheet is built) */
    const rects = centre.map(([a, b]) => [Math.min(a[0], b[0]) - 0.2, Math.max(a[0], b[0]) + 0.2, Math.min(a[1], b[1]) - 0.2, Math.max(a[1], b[1]) + 0.2]);
    const sheet = extrudeCS(unionRects(rects), 0, 0.6);
    const sr = live(slice(sheet, { detectThinWall: true }));
    const planLen = centre.reduce((a, [p, q]) => a + Math.hypot(q[0] - p[0], q[1] - p[1]), 0);
    check('a loop and a serpentine joined to it at one point (' + nLines + ' lines): ONE path a layer - the loop, then the serpentine, no travel between - its length the plan\'s to 1 %',
          sr.length === 3 && sr.every(L => L.paths.length === 1 && !L.paths[0].closed && Math.abs(plen(L.paths[0]) / planLen - 1) < 0.01),
          sr.map(L => L.paths.length + ' path(s), ' + L.paths.map(q => plen(q).toFixed(2) + ' mm in ' + (q.pts.length - 1) + ' moves').join(', ')).join(' | ') + ' against ' + planLen.toFixed(2));
    const first = sr[0].paths[0].pts, onLoop = q => Math.min(Math.abs(q[0] - 0.2), Math.abs(q[0] - 9.8), Math.abs(q[1] - 0.2), Math.abs(q[1] - 5.8)) < 0.03;
    let k = 0; while (k < first.length && onLoop(first[k])) k++;
    check('...it starts on the loop, goes all the way round it, then leaves it once for the serpentine',
          onLoop(first[0]) && k >= 5 && first.slice(k).every(q => !onLoop(q)), k + ' loop points, then ' + (first.length - k));
    // a thin fin on a block: the block keeps its walls, the fin is one pass into the block's outer wall
    const fin = extrudeCS(unionRects([[0, 10, 0, 10], [10, 15, 4.8, 5.2]]), 0, 0.6);
    const block = extrudeCS(unionRects([[0, 10, 0, 10]]), 0, 0.6);
    const fr = live(slice(fin, { detectThinWall: true })), br = live(slice(block));
    const finPaths = fr.map(L => L.paths.filter(q => q.thinWall));
    const outerSame = fr.every((L, i) => JSON.stringify(L.paths.filter(q => !q.thinWall && /wall/.test(q.feature)).map(q => q.pts)) ===
                                         JSON.stringify(br[i].paths.filter(q => /wall/.test(q.feature)).map(q => q.pts)));
    check('a 0.40 fin on a block: the block\'s walls are the block\'s own; the fin ONE pass that runs on into the block to its outer wall (x 9.79)',
          outerSame && finPaths.every(l => l.length === 1 && Math.abs(Math.min(...l[0].pts.map(q => q[0])) - (10 - W / 2)) < 0.03 &&
            Math.abs(Math.max(...l[0].pts.map(q => q[0])) - 14.8) < 0.03),
          'block walls the same: ' + outerSame + '; fin x ' + finPaths.map(l => l[0] ? Math.min(...l[0].pts.map(q => q[0])).toFixed(3) + ' - ' + Math.max(...l[0].pts.map(q => q[0])).toFixed(3) : '-').join(' | '));
    // who has it on
    const asSupport = live(slice(strip(0.40, 20), {}, { role: 'support' })), asPart = live(slice(strip(0.40, 20), {}, { role: 'part' }));
    const forced = live(slice(strip(0.40, 20), { detectThinWall: true }, { detectThinWall: false }));
    check('on for a support (every NSO support carries detect_thin_wall = 1), off for a part, and an object can say either way',
          SL.CONSTANTS.thinWall.supportsOn === true && SL.defaultsFor(0.4).detectThinWall === false &&
          asSupport.every(L => L.paths.length === 1 && L.paths[0].thinWall) && asPart.every(L => L.paths.every(q => !q.thinWall)) && forced.every(L => L.paths.every(q => !q.thinWall)));
    check('the thin-wall constants cite their source: 1.05 x the bead, 0.13 mm the thinnest wall printed',
          SL.CONSTANTS.thinWall.ratio === 1.05 && SL.CONSTANTS.thinWall.minMm === 0.13 && SL.CONSTANTS.thinWall.source.length > 40);
    // the repo meshes, pinned: G-code sha256 (first 16 hex) at both nozzles, flag off and on - the slicer's own defaults.
    // hinge_knuckle_box and the two top_clip_x2 meshes were re-pinned when an overhang wall began to be judged along each edge (overhangSubMm 0.2), not at its midpoint alone: their overhang runs are cut where the layer below ends, not at the next vertex;
    // fixture_sphere_curved, hinge_knuckle_box and shape-torus again when a wall became Overhang wall only where its whole width hangs (overhangEdgeFrac 1, Bambu's: the dome heads' overhang length 170 -> 44 mm against its 44)
    // hinge_knuckle_box (0.4) and top_clip_x2_coupon (both nozzles) again when a bridge over open air began to be laid across its gap (freeBridgeAngle, docs/SLICER.md
    // "A free bridge's direction", 2026-11-14): their bridges that the layer's 45 / 135 left with ends in the air now run from support to support.
    // ...and those three with top_clip_x2 the same day, when a hanging wall a line width or more from the layer below became a path of its own (spanPieces, path.span:
    // docs/SLICER.md "A wall over a gap"): the same wall, cut where it leaves the layer below, its straight run one move.
    // ...and those three again on 2026-11-15, when an open-air bridge began to reach 1 mm onto the fill beside its gap (bridgeAnchorMm: docs/SLICER.md
    // "A bridge reaches onto what holds it"); the sphere, torus and tube, whose overhangs are slivers along a sloping wall, are untouched. Again
    // the same day when an open-air bridge's lines were evened out to fill its gap wall to wall (bridgeFitSpacing), the slivers still on the grid;
    // and hinge_knuckle_box @0.4 once more when a free bridge's direction among the angles that hold went to the gap's short way across (freeBridgeAngle);
    // and the two clips when a wall loop that began on a run hanging over a gap was begun a 3 mm lead-in before it (seamOffOverhang).
    // hinge_knuckle_box @0.4 and shape-torus @0.6 on 2026-11-20, when a narrow sparse strip went solid only where it borders solid infill: Studio keeps
    // a strip between walls sparse down to 0.52 mm (the walls tester's L legs) - the hinge's solid 1183 -> 878 mm2 (its sparse 0 -> 51, and the solid
    // over that sparse an internal Bridge, 27 -> 106), the torus's 201 -> 96.
    // ...and on 2026-11-20 again, when Classic began to lay Studio's Gap infill (gapFill: an inner loop whose sides would lie on each other dropped
    // for a gap line, a core too narrow for infill a gap line, any strip no loop or infill covers a gap line): the sphere @0.6, the hinge, torus and
    // tube at both nozzles, the coupon @0.6. The tube's 1.38 mm wall @0.6 gains a 0.25 line in the 0.19 strip its two outer loops left empty (+19 %);
    // @0.4 its inner loop, laid over itself, is a gap line (-13 %). The box, the cylinder and the top clip are byte for byte as they were.
    // top_clip_x2 @0.4 on 2026-11-23, when an infill connector began to be refused where it cuts across the fill's outline, not only where its midpoint
    // is outside (crossesOutline: the Gulf logo's 18 mm sparse connector over the G's open counter): its 10 mm connector through the notch's inner corner is a travel.
    // ...and all of them on 2026-11-23, when a wall loop began at its most hidden corner, in line with the seams below (seamAligned, Studio's
    // seam_position aligned: the cylinder's seam in one line all the way up; the box's was on a corner already and is as it was), and a top surface run was laid to end on
    // its long line (since undone: it moved the wipe into the middle of the letters). Again the same day when a top face began to be filled piece by
    // piece from an end, a concave piece gliding run to run inside itself (topRuns, path.glide: the logo's top layer 40 stops -> 14).
    // ...and on 2026-12-03, ensure vertical shell thickness (Studio's ensure_vertical_shell_thickness): the band a wall of a layer above will
    // stand on is solid for the top shell's layers under it, where that wall starts well inside the layer (the owner's PETG cooling steps tore
    // along each step's back edge, the next step's wall laid on sparse infill): the sphere's near-flat cap at both nozzles, the torus's top and
    // the coupon's ledge @0.4. The box, cylinder, tube, hinge and the clips are as they were.
    // ...and on 2026-12-05 (c86ac7a2), when a gap line's 0.1 mm steps began to be one move where they lie in line at one width (variableRuns;
    // the owner's max flow bar laid 2,207 gap moves a layer): the hinge, torus and tube at both nozzles, the coupon @0.6. Same lines, fewer
    // moves - the hinge @0.4 8704 extruding moves -> 4923, the same E; the tube @0.6 13996 -> 3484, E -0.4 %. The rest are as they were.
    const PINS = {
      'fixtures/box-20mm.stl': ['bf4fa6385480d9a1', '1ce8c7eb4eca30e8'],
      'fixtures/cylinder_r10h30_s64.stl': ['a7733b6013bb2178', '68c8495358f7f205'],
      'fixtures/fixture_sphere_curved.stl': ['4a081a52daad797a', '83fb58a3fce30db3'],
      'fixtures/hinge_knuckle_box.stl': ['ffc9921ba7458535', '5984eb300113c0cc'],
      'fixtures/quick/shape-torus.stl': ['c04b710bcb452d68', 'df847de7995f53fb'],
      'fixtures/quick/shape-tube.stl': ['1aa87a17de4d2f2c', '7591cdeed8169305'],
      'fixtures/supports/top_clip_x2.stl': ['f2e0f2a3fa01b21f', '970e78e801afadf4'],
      'fixtures/supports/top_clip_x2_coupon.stl': ['39f569a306052787', 'c85191dfc4426930']
    };
    const bad = [];
    let n = 0;
    for (const f of Object.keys(PINS)) {
      const soup = readSTL(path.join(ROOT, f));
      [0.4, 0.6].forEach((nz, i) => [false, true].forEach(on => {
        const r = SL.sliceObjects([{ name: path.basename(f), soup }], SL.defaultsFor(nz, { detectThinWall: on }), wasm);
        const hsh = crypto.createHash('sha256').update(r.gcode).digest('hex').slice(0, 16);
        n++;
        if (hsh !== PINS[f][i]) bad.push(f + ' @' + nz + (on ? ' on' : ' off') + ': ' + hsh);
      }));
    }
    check('the repo meshes slice byte for byte as before the thin-wall pass, with it off and on (' + n + ' slices pinned)', !bad.length, bad.join('; ') || 'all ' + n);
  }

  // =========================================================================
  section('Arachne - variable-width walls fitted to the thickness (docs/SLICER.md "Arachne")');
  // =========================================================================
  {
    const plen = p => { const q = p.closed ? p.pts.concat([p.pts[0]]) : p.pts; let l = 0; for (let i = 0; i + 1 < q.length; i++) l += Math.hypot(q[i + 1][0] - q[i][0], q[i + 1][1] - q[i][1]); return l; };
    const sl = (soup, over) => SL.sliceObjects([{ name: 't', soup }], SL.defaultsFor(0.4, Object.assign({ layerMm: 0.2, firstLayerMm: 0.2 }, over)), wasm);
    const walls = (r, i) => r.objects[0].layers[i == null ? 2 : i].paths.filter(p => /wall/.test(p.feature));
    const strip = wd => prism(rect(0, 20, 0, wd), 0, 1);
    const ar = { wallGenerator: 'arachne' };
    check('Classic unless asked, with Studio\'s six levers at its defaults (the four fractions of the nozzle)',
          (() => { const d = SL.defaultsFor(0.4); return d.wallGenerator === 'classic' && d.wallTransitionAngleDeg === 10 && d.wallTransitionFilterMargin === 0.25 &&
            d.wallTransitionLength === 1 && d.wallDistributionCount === 1 && d.minBeadWidth === 0.85 && d.minFeatureSize === 0.25; })());
    /* thin strips: Classic prints nothing under the bead, Arachne one bead the strip's own width (never under 85 % of the INNER WALL's line -
       Studio's, measured: its 0.2 mm tube at 0.38 = 85 % of 0.45 - nothing under 25 % of the nozzle) */
    const MINB = 0.85 * 0.42;
    const one = [[0.05, 0], [0.2, MINB], [0.3, MINB], [0.42, 0.42], [0.6, 0.6]].map(([wd, want]) => {
      const c = walls(sl(strip(wd))), a = walls(sl(strip(wd), ar));
      return { wd, c: c.length, a: a.map(p => p.width.toFixed(3) + (p.closed ? 'C' : 'O') + p.feature[0]).join(' '),
               ok: want === 0 ? a.length === 0 : (a.length === 1 && !a[0].closed && a[0].feature === 'Outer wall' && Math.abs(a[0].width - want) < 1e-3 &&
                 a[0].pts.every(q => Math.abs(q[1] - wd / 2) < 0.02) && plen(a[0]) > 19 - wd) };
    });
    check('a strip under the split threshold is ONE open Outer wall down its middle, as wide as the strip: 0.05 nothing (under the minimum feature size), 0.2 / 0.3 at the minimum wall width (0.357: 85 % of the 0.42 inner wall), 0.42 / 0.6 their own',
          one.every(o => o.ok), one.map(o => o.wd + ': ' + (o.a || 'none') + ' (classic ' + o.c + ' path)').join(' | '));
    check('...where Classic draws nothing under the bead (0.05 - 0.42) and a sliver loop at 0.6', one.slice(0, 4).every(o => o.c === 0) && one[4].c === 1);
    /* 1.0 mm, two walls: Classic's one loop leaves a 0.58 mm gap down the middle; Arachne two walls sharing it (a middle wall would be 0.25 mm,
       under Studio's add threshold: its 1.0 mm tube is two walls of 0.50 - 0.52) */
    const c10 = walls(sl(strip(1.0))), a10 = walls(sl(strip(1.0), ar));
    const sp = SL.spacingOf(0.42, 0.2), fat = 0.42 - sp, w3 = (1.0 - fat) / 2 + fat;
    check('a 1.0 mm strip, 2 walls: Classic one loop and a gap; Arachne one loop of two walls, each ' + w3.toFixed(3) + ' wide (the strip shared out, as Studio\'s 1.0 mm tube)',
          c10.length === 1 && a10.length === 1 && a10[0].closed && Math.abs(a10[0].width - w3) < 2e-3,
          a10.map(p => p.feature + ' ' + p.width.toFixed(3) + (p.closed ? ' loop' : ' line')).join(', '));
    /* the beads across fill the strip: their spacings plus the overlap are its width */
    const cover = a10.reduce((t, p) => t + (p.closed ? 2 : 1) * (p.width - fat), 0) + fat;
    check('...the two walls fill it wall to wall: their spacings plus one overlap = 1.000 mm', Math.abs(cover - 1.0) < 3e-3, cover.toFixed(4));
    /* three walls: 1.4 mm - the outer walls keep their 0.42, the middle takes the rest (Studio's 1.4 mm tube: 0.42, 0.64, 0.42) */
    const a14 = walls(sl(strip(1.4), ar)), mid14 = a14.filter(p => !p.closed), lp14 = a14.filter(p => p.closed);
    check('a 1.4 mm strip: a loop of 0.42 and one middle wall of 1.4 - 2 x 0.377 = ' + (1.4 - 2 * sp).toFixed(3) + ' (Studio\'s 1.4 mm tube: 0.42 / 0.64 / 0.42)',
          lp14.length === 1 && Math.abs(lp14[0].width - 0.42) < 1e-6 && mid14.length >= 1 && mid14.every(p => Math.abs(p.width - (1.4 - 2 * sp)) < 0.02),
          a14.map(p => p.feature + ' ' + p.width.toFixed(3) + (p.closed ? ' loop' : ' line')).join(', '));
    /* thick parts: the classic walls and infill, byte for byte */
    const same = ['fixtures/box-20mm.stl', 'fixtures/cylinder_r10h30_s64.stl'].map(f => { const soup = readSTL(path.join(ROOT, f));
      const a = sl(soup).gcode, b = sl(soup, ar).gcode; return a === b.replace('; wall_generator = arachne\n', ''); });
    check('a part with nothing thin (the box, the cylinder) slices byte for byte as Classic (but the generator\'s line in the config block)', same.every(Boolean), same.join(' '));
    /* distribution count: a 2.5 mm strip with 4 walls - the outer walls keep their width, only the innermost share the rest */
    const dc = [1, 2, 4].map(n => walls(sl(prism(rect(0, 20, 0, 2.5), 0, 0.6), Object.assign({ wallLoops: 4, wallDistributionCount: n }, ar)), 1).map(p => +p.width.toFixed(3)).sort((x, y) => x - y));
    check('Wall distribution count: 1 keeps the outer two walls at 0.42 and widens the inner; 2 keeps only the outer; 4 shares the strip over all',
          dc[0].filter(x => x === 0.42).length === 2 && dc[1].filter(x => x === 0.42).length === 1 && dc[2].every(x => Math.abs(x - dc[2][0]) < 2e-3 && x !== 0.42),
          dc.map(l => l.join(' ')).join(' | '));
    /* the levers: minimum feature and wall width */
    const mf = walls(sl(strip(0.15), Object.assign({ minFeatureSize: 0.5 }, ar))), mw = walls(sl(strip(0.2), Object.assign({ minBeadWidth: 0.6 }, ar)));
    check('Minimum feature size 50 %: a 0.15 strip is not printed; minimum wall width 60 %: a 0.2 strip prints at 0.252 (60 % of the 0.42 inner wall)', mf.length === 0 && mw.length === 1 && Math.abs(mw[0].width - 0.252) < 1e-3,
          mf.length + ' / ' + (mw[0] && mw[0].width));
    /* a wedge narrowing to a point: two walls, then one bead that follows the room down, then nothing under the minimum feature */
    const wedge = walls(sl(prism([[0, 0], [20, -1], [20, 1]], 0, 0.6), ar), 1), tip = wedge.filter(p => !p.closed && p.feature === 'Outer wall');
    const tipX = tip.length ? Math.min(...tip.map(p => Math.min(...p.pts.map(q => q[0])))) : null;
    check('a 2 mm wedge to a point: the loops stop where the wedge narrows, one Outer wall bead runs on to the tip - from where it is 0.1 mm (min feature 25 %) wide, its width growing with the room',
          tip.length >= 2 && Math.abs(tipX - 1) < 0.15 && tip.slice().sort((p, q) => p.pts[0][0] - q.pts[0][0]).every((p, i, a) => i === 0 || p.width >= a[i - 1].width) && wedge.some(p => p.closed),
          tip.map(p => p.width.toFixed(3) + ' from x ' + Math.min(...p.pts.map(q => q[0])).toFixed(2)).join(', '));
    /* the threshold angle: a 28 deg wedge's middle between its loops is laid less at 10 deg than at 40 (where it opens faster than the angle, none) */
    const steepLen = a => walls(sl(prism([[0, 0], [6, -1.5], [6, 1.5]], 0, 0.6), Object.assign({ wallTransitionAngleDeg: a }, ar)), 1).filter(p => !p.closed && p.feature === 'Inner wall').reduce((t, p) => t + plen(p), 0);
    check('Wall transitioning threshold angle: a wedge opening at 28 deg gets less middle wall at 10 deg than at 40', steepLen(10) < steepLen(40), steepLen(10).toFixed(2) + ' / ' + steepLen(40).toFixed(2) + ' mm');
    /* supports stay classic (their export says wall_generator = classic) */
    const sup = SL.sliceObjects([{ name: 's', soup: strip(0.4), role: 'support' }], SL.defaultsFor(0.4, Object.assign({ layerMm: 0.2 }, ar)), wasm);
    check('a support slices Classic (with its Detect thin wall pass) whatever the part\'s generator', sup.objects[0].layers[2].paths.every(p => p.thinWall && !p.variable));
    /* the G-code reads back each width */
    const pg = G.parseGcode(sl(strip(1.0), ar).gcode);
    const ws = [...new Set(pg.moves.filter(m => /wall/.test(m.feature)).map(m => m.width.toFixed(3)))];
    check('...and the G-code reads back the variable width (parseGcode, nothing assumed)', ws.length === 1 && Math.abs(+ws[0] - w3) < 2e-3, ws.join(' '));
  }

  // =========================================================================
  section('Arachne, measured - every test piece of two real Studio slices (fixtures/slicer-arachne-reference.json, docs/SLICER.md "Arachne")');
  // =========================================================================
  {
    const REF = JSON.parse(require('fs').readFileSync(path.join(ROOT, 'fixtures', 'slicer-arachne-reference.json'), 'utf8'));
    const plen = p => { const q = p.closed ? p.pts.concat([p.pts[0]]) : p.pts; let l = 0; for (let i = 0; i + 1 < q.length; i++) l += Math.hypot(q[i + 1][0] - q[i][0], q[i + 1][1] - q[i][1]); return l; };
    for (const set of REF.sets) {
      const gen = set.generator || 'arachne';
      const o = SL.defaultsFor(0.4, Object.assign({}, set.settings, { wallGenerator: gen, firstLayerMm: set.settings.layerMm, topShellLayers: 0, bottomShellLayers: 0,
        topShellThicknessMm: 0, bottomShellThicknessMm: 0, onlyOneWallTop: false }));
      const rows = set.samples.map((smp) => {
        const cs = new wasm.CrossSection(smp.polys, 'Positive'), m3 = cs.extrude(3 * set.settings.layerMm), mesh = m3.getMesh(), np = mesh.numProp, V = mesh.vertProperties, T = mesh.triVerts, soup = [];
        for (let i = 0; i < T.length; i++) soup.push(V[T[i] * np], V[T[i] * np + 1], V[T[i] * np + 2]);
        cs.delete(); m3.delete();
        const r = SL.sliceObjects([{ name: 'piece', soup }], o, wasm), L = r.objects[0].layers[1];
        let plastic = 0, len = 0, wl = 0, gap = 0;
        L.paths.filter((p) => /wall|Gap infill/.test(p.feature)).forEach((p) => { const l = plen(p), w = p.width * set.flow; plastic += l * w; len += l; wl += l * w; if (p.feature === 'Gap infill') gap += l * w; });
        const sLen = Object.values(smp.walls).reduce((a, b) => a + b, 0), sW = Object.entries(smp.walls).reduce((a, [w, l]) => a + +w * l, 0) / sLen;
        return { d: plastic / smp.plastic - 1, dw: wl / len - sW, w: wl / len, sW, gap, sGap: smp.gap || 0, size: smp.polys[0].length };
      });
      if (gen === 'classic') {
        /* Classic: every piece Studio fills with Gap infill, within 3 % with it; the rest, its thin-wall pieces, as many within 5 % as before */
        const g = rows.filter((r) => r.sGap > 0.5), gw = g.reduce((a, r) => Math.max(a, Math.abs(r.d)), 0);
        check(set.name + ' (' + set.file + '): every one of its ' + g.length + ' pieces with Studio\'s Gap infill has NSO\'s too, walls and gap within 3 % of Studio\'s plastic',
              g.length > 0 && g.every((r) => r.gap > 0) && gw < 0.03, 'worst ' + (gw * 100).toFixed(1) + ' %; ' + g.map((r) => (r.d * 100).toFixed(1)).join(' '));
        const within = rows.filter((r) => Math.abs(r.d) < 0.05).length, floor = /tester/.test(set.name) ? 12 : 44;
        check('...and ' + within + ' of its ' + rows.length + ' pieces within 5 % (at least ' + floor + '; the rest are Detect thin wall\'s: docs/SLICER.md "Gap infill")', within >= floor,
              rows.filter((r) => Math.abs(r.d) >= 0.05).map((r) => (r.d * 100).toFixed(1) + ' %').join(' '));
        continue;
      }
      const worst = rows.reduce((a, r) => Math.max(a, Math.abs(r.d)), 0), worstW = rows.reduce((a, r) => Math.max(a, Math.abs(r.dw)), 0);
      check(set.name + ' (' + set.file + ', Studio ' + set.studio + ', flow ' + set.flow + '): every one of its ' + rows.length + ' test pieces\' walls within 2 % of Studio\'s plastic, their mean width within 0.015 mm',
            worst < 0.02 && worstW < 0.015, 'worst ' + (worst * 100).toFixed(1) + ' % / ' + worstW.toFixed(3) + ' mm; ' + rows.map((r) => (r.d * 100).toFixed(1)).join(' '));
    }
  }

  // =========================================================================
  section('The anti-vibration feet - two real Bambu slices of one 60 mm block: Arachne with two walls, and no walls at all (fixtures/slicer-feet-reference.json)');
  // =========================================================================
  {
    const fsx = require('fs');
    const PLN = require('../nso-print-planner.js');
    const REF = JSON.parse(fsx.readFileSync(path.join(ROOT, 'fixtures', 'slicer-feet-reference.json'), 'utf8'));
    /* the block as the foot's box (plate coordinates: the honeycomb's lattice is about the object's middle), 24 mm tall */
    const foot = bx => { const [x0, y0, x1, y1] = bx, out = [];
      out.push(x0, y0, 24, x1, y0, 24, x1, y1, 24, x0, y0, 24, x1, y1, 24, x0, y1, 24, x0, y0, 0, x1, y1, 0, x1, y0, 0, x0, y0, 0, x0, y1, 0, x1, y1, 0);
      const fp = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
      for (let i = 0; i < 4; i++) { const p = fp[i], q = fp[(i + 1) % 4]; quad(out, [p[0], p[1], 0], [q[0], q[1], 0], [q[0], q[1], 24], [p[0], p[1], 24]); }
      return out; };
    /* the engine's options as the planner reads them off each file's own settings */
    const run = R => { const eng = PLN.engineOptions(R.settings);
      const res = SL.sliceObjects([{ name: 'foot', soup: foot(R.box) }], SL.defaultsFor(eng.nozzleMm, eng.over), wasm);
      return { res, eng: eng.over, moves: G.parseGcode(res.gcode).moves.filter(m => m.width > 0) }; };
    const inset = (bx, x, y) => Math.min(x - bx[0], bx[2] - x, y - bx[1], bx[3] - y);

    /* --- Arachne, two walls: on a part with nothing thin, Classic's walls to the micron --- */
    const A = REF.arachne, a = run(A);
    check('the planner reads the file\'s Arachne and its six levers (' + A.file + ', Studio ' + A.studio + ')',
          a.eng.wallGenerator === 'arachne' && a.eng.wallLoops === 2 && Math.abs(a.eng.minBeadWidth - 0.85) < 1e-9 && Math.abs(a.eng.minFeatureSize - 0.25) < 1e-9 && a.eng.wallTransitionAngleDeg === 10);
    const lenBy = {};
    a.moves.forEach(m => { const t = lenBy[m.feature] = lenBy[m.feature] || new Array(A.layers).fill(0); t[m.layer] += m.length; });
    const rows = Object.keys(A.lengthMm).map(f => { const want = A.lengthMm[f], got = lenBy[f] || [];
      const tw = want.reduce((x, y) => x + y, 0), tg = got.reduce((x, y) => x + y, 0);
      const worst = Math.max(...want.map((v, L) => v || got[L] ? Math.abs((got[L] || 0) / (v || 1e-9) - 1) : 0));
      return { f, tw, tg, worst }; });
    check('every feature on every layer within 1 % of Bambu\'s length, each total within 0.1 % (walls, bottom, solid, grid, bridge, top)',
          rows.every(r => r.worst < 0.01 && Math.abs(r.tg / r.tw - 1) < 0.001) && Object.keys(lenBy).every(f => A.lengthMm[f]),
          rows.map(r => r.f + ' ' + r.tw.toFixed(0) + '/' + r.tg.toFixed(0) + ' (worst layer ' + (r.worst * 100).toFixed(2) + ' %)').join('; '));
    const ins = L => { const o = {}; a.moves.filter(m => m.layer === L).forEach(m => { const d = Math.min(inset(A.box, m.x0, m.y0), inset(A.box, m.x1, m.y1)); o[m.feature] = Math.min(o[m.feature] == null ? Infinity : o[m.feature], d); }); return o; };
    const mid = ins(Math.floor(A.layers / 2)), top = ins(A.layers - 1);
    check('...and each where Bambu put it: outer wall 0.210, inner 0.602, sparse from 0.948 at mid height; on top one wall, the surface from 0.530 (to 2 um)',
          Object.keys(A.insetMm.mid).every(k => Math.abs(mid[k] - A.insetMm.mid[k]) < 0.002) && Object.keys(A.insetMm.top).every(k => Math.abs(top[k] - A.insetMm.top[k]) < 0.002),
          JSON.stringify(mid) + ' / ' + JSON.stringify(top));
    check('...the walls at their own widths, as Bambu\'s (0.42 outer, 0.45 inner: nothing for Arachne to vary on a 60 mm block)',
          a.moves.filter(m => m.feature === 'Outer wall').every(m => Math.abs(m.width - A.widthMm['Outer wall'][0]) < 2e-3) &&
          a.moves.filter(m => m.feature === 'Inner wall').every(m => Math.abs(m.width - A.widthMm['Inner wall'][0]) < 2e-3));

    /* --- no walls, no shells: the 3D honeycomb alone --- */
    const N = REF.noWalls, n = run(N);
    check('no walls and no shells, as Bambu: every line of every layer Sparse infill (wall_loops 0; top_shell_layers 0 with top_shell_thickness ' + N.settings.top_shell_thickness + ' is no top)',
          n.eng.wallLoops === 0 && n.moves.every(m => m.feature === 'Sparse infill') && new Set(n.moves.map(m => m.layer)).size === N.layers,
          [...new Set(n.moves.map(m => m.feature))].join(', '));
    let edge = Infinity; n.moves.forEach(m => { edge = Math.min(edge, inset(N.box, m.x0, m.y0), inset(N.box, m.x1, m.y1)); });
    check('...the lines run out to half their own width from the edge, as Bambu\'s (' + N.edgeMm + ' mm)', Math.abs(edge - N.edgeMm) < 0.002, edge.toFixed(4));
    const per = new Array(N.layers).fill(0), cnt = new Array(N.layers).fill(0);
    n.moves.forEach(m => { per[m.layer] += m.length; cnt[m.layer]++; });
    const straight = cnt.map((c, L) => [c, L]).filter(x => x[0] < 60).map(x => x[1]);
    check('...the honeycomb straight on Bambu\'s layers - every 3.0 mm at 10 % (' + N.straightLayers.join(' ') + '), not every 14 layers',
          JSON.stringify(straight) === JSON.stringify(N.straightLayers), straight.join(' '));
    const off = N.sparseMm.map((v, L) => Math.abs(per[L] / v - 1)), tot = per.reduce((x, y) => x + y, 0) / N.sparseMm.reduce((x, y) => x + y, 0) - 1;
    check('...every layer\'s length within 3 % of Bambu\'s, the whole within 1.5 % (the lines are Bambu\'s; the joins along the outline differ)',
          Math.max(...off) < 0.03 && Math.abs(tot) < 0.015, 'worst layer ' + (Math.max(...off) * 100).toFixed(2) + ' %, total ' + (tot * 100).toFixed(2) + ' %');
    const segD = (q, m) => { const dx = m.x1 - m.x0, dy = m.y1 - m.y0, L2 = dx * dx + dy * dy, t = L2 ? Math.max(0, Math.min(1, ((q[0] - m.x0) * dx + (q[1] - m.y0) * dy) / L2)) : 0;
      return Math.hypot(q[0] - m.x0 - t * dx, q[1] - m.y0 - t * dy); };
    let worst = 0, cntP = 0;
    Object.keys(N.points).forEach(L => { const segs = n.moves.filter(m => m.layer === +L);
      N.points[L].forEach(q => { let b = Infinity; for (const s of segs) { const d = segD(q, s); if (d < b) b = d; if (b < 0.01) break; } if (b > worst) worst = b; cntP++; }); });
    check('...and every point pinned on Bambu\'s lattice (' + cntP + ', 1.5 mm and more in from the edge, every 10th layer) lies on these lines within 0.04 mm', worst < 0.04, 'worst ' + worst.toFixed(4));
  }

  section('The raft: its own system under the plate, as Bambu lays it (fixtures/supports/raft_circle.gcode.3mf, docs/SLICER.md "The raft")');
  {
    const disc = [];
    for (let i = 0, n = 128; i < n; i++) {
      const a = 2 * Math.PI * i / n, b = 2 * Math.PI * (i + 1) / n, A = [25 * Math.cos(a), 25 * Math.sin(a)], B = [25 * Math.cos(b), 25 * Math.sin(b)];
      disc.push(0, 0, 0, B[0], B[1], 0, A[0], A[1], 0, 0, 0, 2.08, A[0], A[1], 2.08, B[0], B[1], 2.08, A[0], A[1], 0, B[0], B[1], 0, B[0], B[1], 2.08, A[0], A[1], 0, B[0], B[1], 2.08, A[0], A[1], 2.08);
    }
    const sl = (N) => SL.sliceObjects([{ name: 'disc', soup: disc, key: 1, role: 'part' }], SL.defaultsFor(0.4, { layerMm: 0.16, firstLayerMm: 0.2, supportWidthMm: 0.42, raftLayers: N, raftContactMm: 0.1 }), wasm);
    const r8 = sl(8), raft = r8.objects.find(ob => ob.role === 'raft'), part = r8.objects.find(ob => ob.role === 'part');
    const zs = raft.layers.map(L => L.printZ.toFixed(2)).join(' '), kinds = raft.layers.map(L => L.paths[0].feature === 'Support' ? 'B' : 'I').join('');
    check('8 layers: 4 base (Support) then 4 interface (Support interface) at z 0.2, 0.5 ... 2.3 - Bambu\'s', zs === '0.20 0.50 0.80 1.10 1.40 1.70 2.00 2.30' && kinds === 'BBBBIIII', zs + ' ' + kinds);
    check('the part\'s first layer is an ordinary 0.16 on the raft\'s top + 0.1: z 2.56 (Bambu\'s)', Math.abs(part.layers[0].printZ - 2.56) < 1e-6 && Math.abs(part.layers[0].h - 0.16) < 1e-6, part.layers[0].printZ + ' / ' + part.layers[0].h);
    const ys = [];
    raft.layers[1].paths.forEach(p => { for (let i = 0; i + 1 < p.pts.length; i++) { const a = p.pts[i], b = p.pts[i + 1]; if (Math.abs(b[1] - a[1]) < 1e-6 && Math.abs(b[0] - a[0]) > 1) ys.push(+a[1].toFixed(3)); } });
    const u = [...new Set(ys)].sort((a, b) => a - b), gap = u.length > 1 ? u[1] - u[0] : 0;
    check('the base lines run along X 2.856 apart (support_base_pattern_spacing 2.5; Bambu\'s 2.856)', Math.abs(gap - 2.856) < 0.01, gap.toFixed(3));
    const reach = (L) => { let m = 0; L.paths.forEach(p => p.pts.forEach(q => { m = Math.max(m, Math.hypot(q[0], q[1])); })); return m + 0.21 - 25; };
    check('it reaches 1.5 past the disc on its top layer, 2.0 under it (the circle\'s 1.5 / 2.0)', Math.abs(reach(raft.layers[7]) - 1.5) < 0.1 && Math.abs(reach(raft.layers[3]) - 2.0) < 0.1, reach(raft.layers[7]).toFixed(2) + ' / ' + reach(raft.layers[3]).toFixed(2));
    const k = (N) => { const r = sl(N), ra = r.objects.find(ob => ob.role === 'raft'); return ra.layers.map(L => L.paths[0].feature === 'Support' ? 'B' : 'I').join(''); };
    const splits = [1, 2, 3, 4].map(k).join(' ');
    check('the split: 1 -> I, 2 -> BI, 3 -> BII, 4 -> BBII (the owner\'s 1 - 4 layer slices)', splits === 'I BI BII BBII', splits);
    check('no raft (0): no raft object, the part on the plate as before', !sl(0).objects.some(ob => ob.role === 'raft') && Math.abs(sl(0).objects[0].layers[0].printZ - 0.2) < 1e-6);
    check('the G-code carries it as Bambu writes it: Support and Support interface before the part\'s walls', /FEATURE: Support\n[\s\S]*FEATURE: Support interface[\s\S]*FEATURE: Outer wall/.test(SL.toGcode(r8)));
  }

  section('Concentric - rings along the outline, against a real Bambu slice (fixtures/slicer-concentric-reference.json, docs/SLICER.md "Concentric")');
  {
    const REF = JSON.parse(require('fs').readFileSync(path.join(ROOT, 'fixtures', 'slicer-concentric-reference.json'), 'utf8'));
    const plen = p => { let l = 0; const q = p.closed ? p.pts.concat([p.pts[0]]) : p.pts; for (let i = 1; i < q.length; i++) l += Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]); return l; };
    const box = pts => [Math.min(...pts.map(q => q[0])), Math.min(...pts.map(q => q[1])), Math.max(...pts.map(q => q[0])), Math.max(...pts.map(q => q[1]))];
    const opt = (over) => SL.defaultsFor(0.4, Object.assign({ layerMm: 0.2, outerWallWidthMm: 0.42, innerWallWidthMm: 0.45, infillWidthMm: 0.42, topShellLayers: 5, bottomShellLayers: 3 }, over));
    const res = SL.sliceObjects(REF.shapes.map(sh => ({ name: sh.name, soup: prism(sh.outline, 0, sh.layers * 0.2) })), opt({ solidPattern: 'concentric' }), wasm);
    const fills = (ob, li) => ob.layers[li].paths.filter(p => !/wall/i.test(p.feature));
    /* the reference's pentagon ends its solid layers in a dot 0.645 wide where this lays a last ring 0.344 wide: the same room, shared by two */
    const KNOWN = { 'pentagon solid': true };
    let worstBox = 0, worstW = 0, counts = [], kinds = 0, n = 0;
    REF.shapes.forEach((sh, k) => {
      [['solid', 1], ['top', sh.layers - 1]].forEach(([what, li]) => {
        const want = sh[what], mine = fills(res.objects[k], li);
        const rings = mine.filter(p => p.closed).sort((a, b) => plen(b) - plen(a)), inner = mine.slice().sort((a, b) => plen(a) - plen(b))[0];
        const b = box(rings[0].pts);
        b.forEach((v, i) => { worstBox = Math.max(worstBox, Math.abs(v - want.outerRing[i])); });
        if (mine.every(p => p.feature === want.feature)) kinds++;
        n++;
        if (KNOWN[sh.name + ' ' + what]) return;
        counts.push(mine.length - want.paths);
        worstW = Math.max(worstW, Math.abs(inner.width - want.innerWidth));
      });
    });
    check('seven shapes, a solid layer and the top each: the outermost ring where Bambu\'s is (within 0.003 mm)', worstBox < 0.003, worstBox.toFixed(4));
    check('...as many paths as Bambu lays (every ring, and the middle)', counts.every(c => c === 0), counts.join(' '));
    check('...the innermost one as wide as Bambu\'s (within 0.002 mm): the middle shares out what the spacing does not divide', worstW < 0.002, worstW.toFixed(4));
    check('...typed as Bambu types them (Internal solid infill; Top surface on top)', kinds === n, kinds + '/' + n);
    const rect = res.objects[REF.shapes.findIndex(sh => sh.name === 'rectangle')], rr = fills(rect, 1);
    const xs = rr.map(p => box(p.pts)[2]), steps = xs.slice(2).map((x, i) => x - xs[i + 1]);
    check('the rings print from the middle outward, one bead spacing apart (0.3771)', steps.every(d => Math.abs(d - SL.spacingOf(0.42, 0.2)) < 1e-3), f4(steps[0]));
    check('each ring starts beside the last one\'s start: the seams in a row', rr.slice(1).every((p, i) => Math.hypot(p.pts[0][0] - rr[i].pts[0][0], p.pts[0][1] - rr[i].pts[0][1]) < 0.45));
    const first = fills(rect, 0);
    check('the first layer is the Bottom surface, in rings', first.length > 10 && first.every(p => p.feature === 'Bottom surface' && p.closed));
    /* what is laid is what the region holds: bead area x length against the layer's solid area x height */
    /* the room: the outline in by the outer wall's half width, the two walls' mean spacing and the ring's 0.333, back out by half a bead */
    const gq = SL.geometry(wasm), sB = SL.spacingOf(0.42, 0.2);
    const roomOf = (outline) => gq.area(gq.offset(gq.of([outline]), -(0.21 + (sB + SL.spacingOf(0.45, 0.2)) / 2 + 0.85 * (sB + SL.spacingOf(0.45, 0.2)) / 2 - sB / 2))) * 0.2;
    const vol = rr.reduce((a, p) => a + plen(p) * SL.beadArea(p.width, 0.2), 0), room = roomOf(REF.shapes.find(sh => sh.name === 'rectangle').outline);
    check('the rings fill the layer: their volume within 1.5 % of the room inside the walls', Math.abs(vol / room - 1) < 0.015, (vol / room).toFixed(3));
    const moves = G.parseGcode(SL.toGcode(res)).moves.filter(m => m.feature === 'Internal solid infill');
    check('through the importer: the solid infill\'s widths read back, the middle rings\' own among them', moves.some(m => Math.abs(m.width - 0.42) < 2e-3) && moves.some(m => Math.abs(m.width - 0.483) < 3e-3));
    /* a part with a notch (an L): the rings split round the corner and each arm ends in its own middle */
    const L = [[0, 0], [30, 0], [30, 10], [10, 10], [10, 25], [0, 25]];
    const tri = []; [[0, 1, 2], [0, 2, 3], [0, 3, 5], [3, 4, 5]].forEach(t => { tri.push(t); });
    const lsoup = []; tri.forEach(t => { const [a, b, c] = t.map(i => L[i]); lsoup.push(a[0], a[1], 1, b[0], b[1], 1, c[0], c[1], 1, a[0], a[1], 0, c[0], c[1], 0, b[0], b[1], 0); });
    L.forEach((p0, i) => { const q = L[(i + 1) % L.length]; quad(lsoup, [p0[0], p0[1], 0], [q[0], q[1], 0], [q[0], q[1], 1], [p0[0], p0[1], 1]); });
    const rl = SL.sliceObjects([{ name: 'L', soup: lsoup }], opt({ solidPattern: 'concentric' }), wasm), lf = fills(rl.objects[0], 1);
    const lvol = lf.reduce((a, p) => a + plen(p) * SL.beadArea(p.width, 0.2), 0), lroom = roomOf(L);
    check('an L: filled the same (volume within 2.5 %), every line inside the walls', Math.abs(lvol / lroom - 1) < 0.025 && lf.every(p => p.pts.every(q => SL.inside([L], q[0], q[1]))), (lvol / lroom).toFixed(3));
    /* sparse: the first ring along the walls, the rest a spacing over the density apart */
    const box20 = prism(rect0(0, 40, 0, 40), 0, 6);
    const rs = SL.sliceObjects([{ name: 'b', soup: box20 }], opt({ sparsePattern: 'concentric', topShellLayers: 3, sparseDensity: 0.25 }), wasm);
    const sp = rs.objects[0].layers[15].paths.filter(p => p.feature === 'Sparse infill'), sx = sp.map(p => box(p.pts)[2]).sort((a, b) => b - a);
    const gaps = sx.slice(1).map((x, i) => sx[i] - x);
    check('sparse concentric: closed rings, spacing / density apart (0.3771 / 0.25 = 1.508)', sp.length > 5 && sp.every(p => p.closed && p.width === 0.42) && gaps.every(d => Math.abs(d - SL.spacingOf(0.42, 0.2) / 0.25) < 1e-3), sp.length + ' rings, ' + f4(gaps[0]));
    gq.free();
    check('...and the shells above it stay lines (solidPattern untouched)', rs.objects[0].layers[29].paths.filter(p => p.feature === 'Top surface').every(p => !p.closed));
    const tb = SL.sliceObjects([{ name: 'b', soup: box20 }], opt({ topPattern: 'concentric', topShellLayers: 3 }), wasm).objects[0];
    check('topPattern alone: the top in rings, the solid infill under it and the first layer in lines',
          tb.layers[29].paths.filter(p => p.feature === 'Top surface').every(p => p.closed) && tb.layers[28].paths.filter(p => p.feature === 'Internal solid infill').every(p => !p.closed) &&
          tb.layers[0].paths.filter(p => p.feature === 'Bottom surface').every(p => !p.closed));
  }

  section('Bridges - an open-air bridge reaches onto what holds it (docs/SLICER.md "A bridge reaches onto what holds it")');
  {
    const opt = (over) => SL.defaultsFor(0.4, Object.assign({ layerMm: 0.2, outerWallWidthMm: 0.42, innerWallWidthMm: 0.45, infillWidthMm: 0.42, topShellLayers: 3, bottomShellLayers: 3 }, over));
    /* two 8 mm posts 12 mm apart under a 1 mm roof: the roof's first layer is a 12 mm bridge */
    const roof = Array.from(prism(rect0(0, 8, 0, 8), 0, 4)).concat(Array.from(prism(rect0(20, 28, 0, 8), 0, 4)), Array.from(prism(rect0(0, 28, 0, 8), 4, 5)));
    const at = (o, z) => o.layers.find(L => Math.abs(L.printZ - z) < 1e-6);
    const onPost = x => x <= 8 || x >= 20;
    const ends = o => { const L = at(o, 4.2); return L.paths.filter(p => p.feature === 'Bridge' && p.free).map(p => p.pts); };   /* a zigzag: every vertex is a line's end */
    const reach = pr => Math.min(...pr.map(q => q[0] <= 14 ? 8 - q[0] : q[0] - 20));
    const on = SL.sliceObjects([{ name: 'roof', soup: roof }], opt({}), wasm).objects[0], off = SL.sliceObjects([{ name: 'roof', soup: roof }], opt({ bridgeAnchorMm: 0 }), wasm).objects[0];
    const eOn = ends(on), eOff = ends(off);
    check('the roof is one open-air bridge, laid post to post', eOn.length >= 1 && eOn.every(pr => pr.every(q => onPost(q[0]))) , JSON.stringify(eOn.slice(0, 2)));
    check('...every line of it (each turn of the zigzag) ends at least 0.6 mm over a post (Studio\'s roof lines: 0.65 to 2.2 mm)', eOn.every(pr => reach(pr) >= 0.6), eOn.map(reach).map(v => v.toFixed(2)).join(' '));
    check('...where without the reach it stopped at the gap\'s edge', eOff.length >= 1 && eOff.every(pr => reach(pr) < 0.3), eOff.map(reach).map(v => v.toFixed(2)).join(' '));
    {
      /* wall to wall: the 8 mm roof's lines run from one wall to the other, none left off along either (Bambu's adjust_solid_spacing) */
      const span = (o) => { const L = at(o, 4.2), ys = [].concat(...L.paths.filter(p => p.feature === 'Bridge' && p.free).map(p => p.pts.map(q => q[1])));
        const wy = [].concat(...L.paths.filter(p => /wall/i.test(p.feature)).map(p => p.pts.map(q => q[1])));
        const lo = Math.max(...wy.filter(v => v < 4)), hi = Math.min(...wy.filter(v => v > 4));
        return { front: Math.min(...ys) - lo, back: hi - Math.max(...ys) }; };
      const fit = span(on), grid = span(SL.sliceObjects([{ name: 'roof', soup: roof }], opt({ bridgeFitSpacing: false }), wasm).objects[0]);
      check('...and fills the gap wall to wall: its outer lines 0.4 mm or less from the walls on both sides, evenly (the global grid left over 0.5 on one)',
        fit.front <= 0.4 && fit.back <= 0.4 && Math.abs(fit.front - fit.back) < 0.02 && Math.max(grid.front, grid.back) > 0.5, JSON.stringify({ fit, grid }));
    }
    {
      /* a slot 2.4 mm wide and 9.6 long, open at both ends (the owner's arch over the cone): its lines go straight across, the short way */
      const slot = Array.from(prism(rect0(0, 4, 0, 9.6), 0, 4)).concat(Array.from(prism(rect0(6.4, 10.4, 0, 9.6), 0, 4)), Array.from(prism(rect0(0, 10.4, 0, 9.6), 4, 5)));
      const so = SL.sliceObjects([{ name: 'slot', soup: slot }], opt({ infillDirectionDeg: 45 }), wasm).objects[0], Ls = at(so, 4.2);   /* Bambu's 45 / 135: across the slot, its end lines leave by the open ends */
      const segs = [].concat(...Ls.paths.filter(p => p.feature === 'Bridge' && p.free).map(p => p.pts.slice(1).map((q, k) => [p.pts[k], q]))).filter(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1]) > 1);
      check('...a 2.4 mm slot open at both ends is crossed the short way: every line square across it (it went at 10 degrees, the first and last lines ending in mid-air)',
        segs.length >= 15 && segs.every(([a, b]) => Math.abs(b[1] - a[1]) < 0.05 * Math.hypot(b[0] - a[0], b[1] - a[1])),
        JSON.stringify({ n: segs.length, off: segs.filter(([a, b]) => !(Math.abs(b[1] - a[1]) < 0.05 * Math.hypot(b[0] - a[0], b[1] - a[1]))) }));
    }
    {
      /* bridgeFirst (a soft filament's choice): the roof's bridge before the walls, the same paths otherwise */
      const bf = SL.sliceObjects([{ name: 'roof', soup: roof }], opt({ bridgeFirst: true }), wasm).objects[0], Lb = at(bf, 4.2), La = at(on, 4.2);
      const k = Lb.paths.findIndex(p => !(p.feature === 'Bridge' && p.free)), keyOf = L => L.paths.map(p => p.feature + ':' + p.pts.length).sort().join('|');
      check('...bridgeFirst lays the open-air bridge before the walls, and changes nothing else (walls first by default, as Studio)',
        k > 0 && Lb.paths.slice(k).every(p => !(p.feature === 'Bridge' && p.free)) && keyOf(Lb) === keyOf(La) && /wall/i.test(La.paths[0].feature) &&
          bf.layers.every((L, i) => i === 0 || L.paths.some(p => p.feature === 'Bridge' && p.free) || keyOf(L) === keyOf(on.layers[i])), JSON.stringify(Lb.paths.map(p => p.feature).slice(0, 4)));
    }
    {
      /* a loop cut by the roof's gap begins on a post, never on its hanging run (it began at the gap's corner on the owner's tower) */
      const loopsOk = o => { const L = at(o, 4.2); let ok = true, prevWall = null;
        L.paths.forEach((p, k) => { if (!/wall/i.test(p.feature)) return; const prev = L.paths[k - 1];
          const startsLoop = !prev || !/wall/i.test(prev.feature) || Math.hypot(prev.pts[prev.pts.length - 1][0] - p.pts[0][0], prev.pts[prev.pts.length - 1][1] - p.pts[0][1]) > 0.05;
          if (startsLoop && p.feature === 'Overhang wall') ok = false; });
        return ok; };
      const roofOff = SL.sliceObjects([{ name: 'roof', soup: roof }], opt({ seamOffOverhang: false }), wasm).objects[0];
      check('...each wall loop cut by the gap begins on a post, not on the run that hangs over it (seamOffOverhang)', loopsOk(on) && !loopsOk(roofOff),
        JSON.stringify(at(on, 4.2).paths.filter(p => /wall/i.test(p.feature)).map(p => p.feature + '@' + p.pts[0].map(v => v.toFixed(1)))));
    }
    check('...and the ground it took is not filled twice: no solid infill under the bridge\'s ends', at(on, 4.2).paths.filter(p => p.feature === 'Internal solid infill').every(p => p.pts.every(q => q[0] < 8 - 1.0 - 0.3 || q[0] > 20 + 1.0 + 0.3)));
  }

  section('Islands - a layer\'s separate islands print one after the other, each whole (docs/SLICER.md "One island, then the next")');
  {
    const opt = (over) => SL.defaultsFor(0.4, Object.assign({ layerMm: 0.2, outerWallWidthMm: 0.42, innerWallWidthMm: 0.45, infillWidthMm: 0.42, topShellLayers: 5, bottomShellLayers: 3 }, over));
    /* two 6 mm posts 10 mm apart in one object: walls and fill on both, every layer */
    const two = Array.from(prism(rect0(0, 6, 0, 6), 0, 4)).concat(Array.from(prism(rect0(16, 22, 0, 6), 0, 4)));
    const sideOf = p => (p.pts[0][0] < 11 ? 0 : 1);
    const runsOf = L => L.paths.map(sideOf).filter((v, i, a) => i === 0 || v !== a[i - 1]).length;
    const on = SL.sliceObjects([{ name: 'two', soup: two }], opt({}), wasm).objects[0];
    const off = SL.sliceObjects([{ name: 'two', soup: two }], opt({ islandOrder: false }), wasm).objects[0];
    const endOf = L => { const lp = L.paths[L.paths.length - 1]; return sideOf({ pts: [lp.closed ? lp.pts[0] : lp.pts[lp.pts.length - 1]] }); };
    check('each post is printed whole before the other: one move across a layer (by depth it was more)',
          on.layers.every(L => runsOf(L) === 2) && off.layers.some(L => runsOf(L) > 2), on.layers.map(runsOf).join('') + ' / ' + off.layers.map(runsOf).join(''));
    check('...a layer starts on the post the layer below ended on', on.layers.every((L, i) => i === 0 || sideOf(L.paths[0]) === endOf(on.layers[i - 1])));
    const key = L => L.paths.map(p => p.feature + ':' + p.pts.length + ':' + p.pts[0].join(',')).sort().join('|');
    check('...the same paths, only their order', on.layers.every((L, i) => key(L) === key(off.layers[i])));
    check('...and inside a post the order is as it was: walls from the inside out, then the fill',
          on.layers.every((L, i) => [0, 1].every(sd => JSON.stringify(L.paths.filter(p => sideOf(p) === sd).map(p => p.feature)) === JSON.stringify(off.layers[i].paths.filter(p => sideOf(p) === sd).map(p => p.feature)))));
  }

  section('No crumbs - a fill piece shorter than shortFillMm is not laid (docs/SLICER.md "No crumbs")');
  {
    const opt = (over) => SL.defaultsFor(0.4, Object.assign({ layerMm: 0.2, outerWallWidthMm: 0.42, innerWallWidthMm: 0.45, infillWidthMm: 0.42, topShellLayers: 5, bottomShellLayers: 3 }, over));
    /* a notched block: the notch's sides leave fill pieces of a fraction of a millimetre */
    const wedge = Array.from(prism([[0, 0], [12, 0], [12, 12], [6, 4], [0, 12]], 0, 3));
    const FILL = { 'Sparse infill': 1, 'Internal solid infill': 1, 'Top surface': 1, 'Bottom surface': 1, 'Bridge': 1 };
    const lenOf = p => p.pts.reduce((a, q, k) => k ? a + Math.hypot(q[0] - p.pts[k - 1][0], q[1] - p.pts[k - 1][1]) : 0, 0);
    const crumbs = o => o.layers.reduce((n, L) => n + L.paths.filter(p => FILL[p.feature] && !p.closed && lenOf(p) < 1).length, 0);
    const keep = SL.sliceObjects([{ name: 'w', soup: wedge }], opt({}), wasm).objects[0];
    const drop = SL.sliceObjects([{ name: 'w', soup: wedge }], opt({ shortFillMm: 1 }), wasm).objects[0];
    check('by default every piece is laid, as Studio lays them (' + crumbs(keep) + ' under 1 mm here)', SL.defaultsFor(0.4, {}).shortFillMm === 0 && crumbs(keep) > 0);
    check('...at 1 mm none under 1 mm is left', crumbs(drop) === 0);
    const walls = o => o.layers.map(L => L.paths.filter(p => !FILL[p.feature]).map(p => p.feature + p.pts.length).join()).join('|');
    check('...and the walls are as they were', walls(keep) === walls(drop));
  }

  section('Rectilinear - Bambu\'s name for the zigzag lines, against a real Bambu slice (fixtures/slicer-rectilinear-reference.json, docs/SLICER.md "Rectilinear")');
  {
    const fsx = require('fs');
    const OUT = JSON.parse(fsx.readFileSync(path.join(ROOT, 'fixtures', 'slicer-concentric-reference.json'), 'utf8')).shapes;
    const REF = JSON.parse(fsx.readFileSync(path.join(ROOT, 'fixtures', 'slicer-rectilinear-reference.json'), 'utf8')).shapes;
    const opt = (over) => SL.defaultsFor(0.4, Object.assign({ layerMm: 0.2, outerWallWidthMm: 0.42, innerWallWidthMm: 0.45, infillWidthMm: 0.42, topShellLayers: 5, bottomShellLayers: 3 }, over));
    const objs = OUT.map(sh => ({ name: sh.name, soup: prism(sh.outline, 0, sh.layers * 0.2) }));
    const o = opt({ solidPattern: 'rectilinear', sparsePattern: 'rectilinear' });
    check('the name is taken: rectilinear (and the profile\'s zig-zag) is the slicer\'s zigzag', o.solidPattern === 'zigzag' && o.sparsePattern === 'zigzag' && opt({ sparsePattern: 'zig-zag' }).sparsePattern === 'zigzag' &&
      SL.patternLabel('zigzag') === 'rectilinear' && SL.patternLabel('grid') === 'grid');
    const res = SL.sliceObjects(objs, o, wasm);
    const stat = (paths) => {
      let tot = 0; const c = {}; let lines = 0;
      paths.forEach(p => { for (let i = 1; i < p.pts.length; i++) { const a = p.pts[i - 1], b = p.pts[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]); tot += l;
        if (l > 1.5) { lines++; const g2 = ((Math.round(Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI) % 180) + 180) % 180; c[g2] = (c[g2] || 0) + 1; } } });
      return { angle: +Object.keys(c).sort((a, b) => c[b] - c[a])[0], lines: lines, length: tot };
    };
    let angles = 0, n = 0, worstLines = 0, worstLen = 0, kinds = 0;
    REF.forEach((sh, k) => {
      [['solid', 1], ['solid2', 2], ['top', OUT[k].layers - 1]].forEach(([what, li]) => {
        const want = sh[what], mine = res.objects[k].layers[li].paths.filter(p => !/wall/i.test(p.feature)), st = stat(mine);
        n++;
        if (st.angle === want.angle) angles++;
        if (mine.every(p => p.feature === want.feature && !p.closed)) kinds++;
        worstLines = Math.max(worstLines, Math.abs(st.lines - want.lines));
        worstLen = Math.max(worstLen, Math.abs(st.length / want.length - 1));
      });
    });
    check('seven shapes, two solid layers and the top each: the lines at Bambu\'s angle, 45 and 135 turn about', angles === n, angles + '/' + n);
    check('...as many lines as Bambu lays, within 2 (it widens the line 0.420 - 0.428 to fit a whole number across)', worstLines <= 2, 'worst ' + worstLines);
    check('...the length laid within 3.5 % of Bambu\'s', worstLen < 0.035, (worstLen * 100).toFixed(1) + ' %');
    check('...typed as Bambu types them, in open lines', kinds === n, kinds + '/' + n);
  }

  section('Archimedean chords - one spiral, against a real Bambu slice (fixtures/slicer-archimedean-reference.json, docs/SLICER.md "Archimedean chords")');
  {
    const fsx = require('fs');
    const OUT = JSON.parse(fsx.readFileSync(path.join(ROOT, 'fixtures', 'slicer-concentric-reference.json'), 'utf8')).shapes;
    const REF = JSON.parse(fsx.readFileSync(path.join(ROOT, 'fixtures', 'slicer-archimedean-reference.json'), 'utf8')).shapes;
    const plen = p => { let l = 0; for (let i = 1; i < p.pts.length; i++) l += Math.hypot(p.pts[i][0] - p.pts[i - 1][0], p.pts[i][1] - p.pts[i - 1][1]); return l; };
    const opt = (over) => SL.defaultsFor(0.4, Object.assign({ layerMm: 0.2, outerWallWidthMm: 0.42, innerWallWidthMm: 0.45, infillWidthMm: 0.42, topShellLayers: 5, bottomShellLayers: 3, minSparseAreaMm2: 0,
      solidPattern: 'archimedeanchords', sparsePattern: 'archimedeanchords' }, over));
    const objs = OUT.map(sh => ({ name: sh.name, soup: prism(sh.outline, 0, 9.8) }));
    const fills = (ob, li) => ob.layers[li].paths.filter(p => !/wall/i.test(p.feature));
    const dseg = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0; return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
    /* where the spiral starts: the path end furthest from the outline */
    const startOf = (paths, outline) => { let best = null; paths.forEach(p => [p.pts[0], p.pts[p.pts.length - 1]].forEach(e => { let d = Infinity; outline.forEach((a, i) => { d = Math.min(d, dseg(e, a, outline[(i + 1) % outline.length])); }); if (!best || d > best.d) best = { d, e }; })); return best.e; };
    const solid = SL.sliceObjects(objs, opt({}), wasm);
    let wStart = 0, wLen = 0, wPaths = 0, kinds = 0;
    REF.forEach((sh, k) => {
      const mine = fills(solid.objects[k], 1), st = startOf(mine, OUT[k].outline);
      wStart = Math.max(wStart, Math.hypot(st[0] - sh.solid.start[0], st[1] - sh.solid.start[1]));
      wLen = Math.max(wLen, Math.abs(mine.reduce((a, p) => a + plen(p), 0) / sh.solid.length - 1));
      wPaths = Math.max(wPaths, Math.abs(mine.length - sh.solid.paths));
      if (mine.every(p => p.feature === 'Internal solid infill' && !p.closed && p.width === 0.42)) kinds++;
    });
    check('seven shapes, a solid layer: the spiral starts where Bambu\'s does (within 0.01 mm) - the middle of the region\'s box in the 45 degree frame', wStart < 0.01, wStart.toFixed(4));
    check('...the length laid within 0.6 % of Bambu\'s', wLen < 0.006, (wLen * 100).toFixed(2) + ' %');
    check('...cut into as many paths as Bambu\'s, within 1', wPaths <= 1, 'worst ' + wPaths);
    check('...Internal solid infill, open, at the infill\'s width', kinds === REF.length, kinds + '/' + REF.length);
    const sq = fills(solid.objects[OUT.findIndex(sh => sh.name === 'square')], 1), first = sq[0].pts;
    const c0 = first[0], turn = (q) => Math.atan2(q[1] - c0[1], q[0] - c0[0]);
    check('from the centre one straight stroke a spacing long at 135 degrees', Math.abs(Math.hypot(first[1][0] - c0[0], first[1][1] - c0[1]) - SL.spacingOf(0.42, 0.2)) < 1e-6 && Math.abs(turn(first[1]) - 3 * Math.PI / 4) < 1e-6);
    /* every point of it: a spacing out for the stroke, and one more for every turn made since, going counter-clockwise */
    let acc = 0, off = 0, back = 0;
    const sB2 = SL.spacingOf(0.42, 0.2);
    for (let i = 2; i < first.length && acc < 6 * Math.PI; i++) {
      let d = turn(first[i]) - turn(first[i - 1]); if (d < -Math.PI) d += 2 * Math.PI;
      if (d <= 0) back++;
      acc += d;
      off = Math.max(off, Math.abs(Math.hypot(first[i][0] - c0[0], first[i][1] - c0[1]) - sB2 * (1 + acc / (2 * Math.PI))));
    }
    check('...then counter-clockwise, one spacing further out with every turn (three turns, every point within 0.001 mm)', acc >= 6 * Math.PI && back === 0 && off < 1e-3, off.toExponential(1));
    const near = (A, B) => A.length === B.length && A.every((p, k) => p.pts.length === B[k].pts.length && p.pts.every((q, m) => Math.hypot(q[0] - B[k].pts[m][0], q[1] - B[k].pts[m][1]) < 1e-6));
    check('the same on the next layer: the spiral is not turned with the layer', near(fills(solid.objects[0], 1), fills(solid.objects[0], 2)));
    check('the first layer is the Bottom surface and the top the Top surface, in the spiral', fills(solid.objects[0], 0).every(p => p.feature === 'Bottom surface') && fills(solid.objects[0], 48).every(p => p.feature === 'Top surface') &&
      Math.abs(fills(solid.objects[0], 0).reduce((a, p) => a + plen(p), 0) / fills(solid.objects[0], 1).reduce((a, p) => a + plen(p), 0) - 1) < 0.01);
    /* sparse, at the reference's own sparse width (0.45): the spacing over the density, about the object's box */
    const sparse = SL.sliceObjects(objs, opt({ infillWidthMm: 0.45 }), wasm);
    let sStart = 0, sLen = 0;
    REF.forEach((sh, k) => {
      const mine = fills(sparse.objects[k], 3);
      if (sh.name !== 'triangle_right') { const st = startOf(mine, OUT[k].outline); sStart = Math.max(sStart, Math.hypot(st[0] - sh.sparse.start[0], st[1] - sh.sparse.start[1])); }
      sLen = Math.max(sLen, Math.abs(mine.reduce((a, p) => a + plen(p), 0) / sh.sparse.length - 1));
    });
    check('a sparse layer: the spiral starts where Bambu\'s does (within 0.01 mm) - the middle of the object\'s own box', sStart < 0.01, sStart.toFixed(4));
    check('...the length laid within 15 % of Bambu\'s (the spiral is the same; the joins along the walls differ)', sLen < 0.15, (sLen * 100).toFixed(1) + ' %');
    const sp = fills(sparse.objects[OUT.findIndex(sh => sh.name === 'square')], 3)[0].pts, pitch = SL.spacingOf(0.45, 0.2) / 0.15;
    check('...its first stroke the spacing over the density long (0.407 / 0.15 = 2.713)', Math.abs(Math.hypot(sp[1][0] - sp[0][0], sp[1][1] - sp[0][1]) - pitch) < 1e-6, f4(pitch));
    check('...every sparse layer the same lines: each lies on the one below', near(fills(sparse.objects[3], 3), fills(sparse.objects[3], 20)));
    check('...and every line inside the walls', sparse.objects.every((ob, k) => fills(ob, 3).every(p => p.pts.every(q => SL.inside([OUT[k].outline], q[0], q[1])))));
    /* clipLine on its own: a line through a square with a square hole */
    const cl = SL.clipLine([[-5, 5], [15, 5]], [[[0, 0], [10, 0], [10, 10], [0, 10]], [[4, 4], [4, 6], [6, 6], [6, 4]]]);
    check('clipLine: a line across a square with a hole is two pieces, each end on the outline it meets', cl.length === 2 && Math.abs(cl[0].pts[0][0]) < 1e-9 && Math.abs(cl[0].pts[cl[0].pts.length - 1][0] - 4) < 1e-9 &&
      Math.abs(cl[1].pts[0][0] - 6) < 1e-9 && Math.abs(cl[1].pts[cl[1].pts.length - 1][0] - 10) < 1e-9 && cl[0].a.p === 0 && cl[0].b.p === 1 && cl[1].a.p === 1 && cl[1].b.p === 0);
    check('the lists\' name for it', SL.patternLabel('archimedeanchords') === 'archimedean chords');
  }

  section('Hilbert curve and 3D honeycomb - against a real Bambu slice (fixtures/slicer-hilbert-honeycomb-reference.json, docs/SLICER.md "Hilbert curve", "3D honeycomb")');
  {
    const fsx = require('fs');
    const OUT = JSON.parse(fsx.readFileSync(path.join(ROOT, 'fixtures', 'slicer-concentric-reference.json'), 'utf8')).shapes;
    const REF = JSON.parse(fsx.readFileSync(path.join(ROOT, 'fixtures', 'slicer-hilbert-honeycomb-reference.json'), 'utf8')).layers;
    const dseg = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0; return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
    /* how far a point is from the nearest of the paths' lines */
    const off = (q, paths) => { let d = Infinity; paths.forEach(p => { for (let i = 1; i < p.pts.length; i++) { const e = dseg(q, p.pts[i - 1], p.pts[i]); if (e < d) d = e; } }); return d; };
    const plen = p => { let l = 0; for (let i = 1; i < p.pts.length; i++) l += Math.hypot(p.pts[i][0] - p.pts[i - 1][0], p.pts[i][1] - p.pts[i - 1][1]); return l; };
    const opt = (over) => SL.defaultsFor(0.4, Object.assign({ layerMm: 0.2, outerWallWidthMm: 0.42, innerWallWidthMm: 0.45, infillWidthMm: 0.42, topShellLayers: 5, bottomShellLayers: 3, minSparseAreaMm2: 0,
      solidPattern: 'hilbertcurve', sparsePattern: '3dhoneycomb' }, over));
    const objs = OUT.map(sh => ({ name: sh.name, soup: prism(sh.outline, 0, 6) }));
    const fills = (ob, li, kind) => ob.layers[li].paths.filter(p => kind === 'sparse' ? p.feature === 'Sparse infill' : !/wall|Sparse/i.test(p.feature));
    const solid = SL.sliceObjects(objs, opt({}), wasm);
    let hw = 0, hn = 0, hon = 0, hl = 0, kinds = 0, hs = 0;
    REF.filter(r => r.what === 'solid').forEach(r => {
      const k = OUT.findIndex(sh => sh.name === r.shape), mine = fills(solid.objects[k], r.layer - 1, 'solid');
      r.points.forEach(q => { const d = off(q, mine); hn++; if (d < 0.03) { hw = Math.max(hw, d); hon++; } });
      hl = Math.max(hl, Math.abs(mine.reduce((a, p) => a + plen(p), 0) / r.length - 1));
      if (mine.every(p => p.feature === r.feature && !p.closed)) kinds++;
      hs++;
    });
    /* two of the 420 lie on a join Bambu makes between two cut ends, not on the curve */
    check('Hilbert curve, seven shapes, a solid layer: the points pinned on Bambu\'s line lie on this one (within 0.03 mm; all but 2 of 420)', hn - hon <= 2, hon + ' of ' + hn + ', worst of them ' + hw.toFixed(4));
    check('...the length laid within 5 % of Bambu\'s (the curve is the same; more cut ends are joined along the walls here)', hl < 0.05, (hl * 100).toFixed(1) + ' %');
    check('...Internal solid infill, in open lines', kinds === hs, kinds + '/' + hs);
    const sq = fills(solid.objects[OUT.findIndex(sh => sh.name === 'square')], 1, 'solid'), sB = SL.spacingOf(0.42, 0.2);
    let strokes = 0, onGrid = 0;
    sq.forEach(p => { for (let i = 1; i < p.pts.length; i++) { const dx = p.pts[i][0] - p.pts[i - 1][0], dy = p.pts[i][1] - p.pts[i - 1][1], l = Math.hypot(dx, dy); if (l < 0.3) continue; strokes++;
      if (Math.abs(Math.abs(dx) - Math.abs(dy)) < 1e-6 && Math.abs(l / sB - Math.round(l / sB)) < 1e-6) onGrid++; } });
    check('its strokes lie at 45 and 135 degrees, whole bead spacings long (the grid is one spacing, turned 45)', strokes > 500 && onGrid / strokes > 0.93, onGrid + ' of ' + strokes);
    check('hilbertPoint: the plain curve - 16 points of the 4 x 4 one, from (0, 0) to (3, 0), each a step from the last',
      [...Array(16).keys()].map(d => SL.hilbertPoint(4, d).join('')).join(' ') === '00 10 11 01 02 03 13 12 22 23 33 32 31 21 20 30');
    const near = (A, B) => A.length === B.length && A.every((p, k) => p.pts.length === B[k].pts.length && p.pts.every((q, m) => Math.hypot(q[0] - B[k].pts[m][0], q[1] - B[k].pts[m][1]) < 1e-6));
    check('the same on the next layer: the curve is not turned with the layer', near(fills(solid.objects[0], 1, 'solid'), fills(solid.objects[0], 2, 'solid')));

    /* 3D honeycomb, at the reference's own sparse width (0.45): 25 layers of it */
    const sparse = SL.sliceObjects(objs, opt({ infillWidthMm: 0.45 }), wasm);
    let cw = 0, cn = 0, cl = 0;
    REF.filter(r => r.what === 'sparse').forEach(r => {
      const k = OUT.findIndex(sh => sh.name === r.shape), mine = fills(sparse.objects[k], r.layer - 1, 'sparse');
      r.points.forEach(q => { cw = Math.max(cw, off(q, mine)); cn++; });
      cl = Math.max(cl, Math.abs(mine.reduce((a, p) => a + plen(p), 0) / r.length - 1));
    });
    check('3D honeycomb, three shapes on layers 5, 8, 10, 13, 15, 18, 20, 23 (both directions, both sides of straight): every point pinned on Bambu\'s lines lies on these (within 0.04 mm)',
          cw < 0.04, cn + ' points, worst ' + cw.toFixed(4));
    check('...the length laid within 12 % of Bambu\'s (the lines are the same; the joins along the walls differ)', cl < 0.12, (cl * 100).toFixed(1) + ' %');
    const at = (L) => SL.honeycomb3dAt(SL.spacingOf(0.45, 0.2), 0.15, 0.2, L * 0.2);
    check('its numbers at 15 %, 0.45 / 0.2: lines 3.580 apart (measured 3.579), the wave 20 layers long', Math.abs(at(5).D - 3.5802) < 1e-3 && at(5).quarter === 5, f4(at(5).D) + ', quarter ' + at(5).quarter);
    check('...layer 5 the widest wave (D / 4 to each side), 10 straight, 15 the widest the other way and along the other axis, 20 straight, 25 as 5',
          Math.abs(at(5).a - at(5).D / 4) < 1e-9 && at(5).family === 0 && Math.abs(at(10).a) < 1e-9 && at(14).family === 0 && Math.abs(at(15).a + at(5).D / 4) < 1e-9 && at(15).family === 1 &&
          Math.abs(at(20).a) < 1e-9 && at(24).family === 1 && Math.abs(at(25).a - at(5).a) < 1e-9 && at(25).family === 0,
          [5, 10, 15, 20, 25].map(L => f4(at(L).a) + '/' + at(L).family).join(' '));
    check('...a flat moves a twentieth of D a layer (0.179): under a layer height, so every layer lies on the last', Math.abs(Math.abs(at(6).a - at(5).a) - at(5).D / 20) < 1e-9 && at(5).D / 20 < 0.2);
    const sqs = fills(sparse.objects[OUT.findIndex(sh => sh.name === 'square')], 9, 'sparse');
    let straight = 0, all = 0;
    sqs.forEach(p => { for (let i = 1; i < p.pts.length; i++) { const dx = p.pts[i][0] - p.pts[i - 1][0], dy = p.pts[i][1] - p.pts[i - 1][1], l = Math.hypot(dx, dy); all += l; if (Math.abs(dx - dy) < 1e-6) straight += l; } });
    check('layer 10 is straight lines at 45 degrees (but for the joins along the walls)', straight / all > 0.7, (straight / all).toFixed(2));
    check('...and every line inside the walls, on every layer', sparse.objects.every((ob, k) => [4, 9, 14, 19].every(li => fills(ob, li, 'sparse').every(p => p.pts.every(q => SL.inside([OUT[k].outline], q[0], q[1]))))));
    check('the solid layers under it stay as they were asked (Hilbert), the sparse ones the honeycomb', fills(sparse.objects[0], 1, 'solid').length > 0 && fills(sparse.objects[0], 9, 'sparse').length > 0 && fills(sparse.objects[0], 9, 'solid').length === 0);
    check('the lists\' names for them', SL.patternLabel('hilbertcurve') === 'hilbert curve' && SL.patternLabel('3dhoneycomb') === '3D honeycomb');
  }

  section('Octagram spiral and gyroid - against a real Bambu slice (fixtures/slicer-octagram-gyroid-reference.json, docs/SLICER.md "Octagram spiral", "Gyroid")');
  {
    const fsx = require('fs');
    const OUT = JSON.parse(fsx.readFileSync(path.join(ROOT, 'fixtures', 'slicer-concentric-reference.json'), 'utf8')).shapes;
    const REF = JSON.parse(fsx.readFileSync(path.join(ROOT, 'fixtures', 'slicer-octagram-gyroid-reference.json'), 'utf8')).layers;
    const dseg = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0; return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
    const off = (q, paths) => { let d = Infinity; paths.forEach(p => { for (let i = 1; i < p.pts.length; i++) { const e = dseg(q, p.pts[i - 1], p.pts[i]); if (e < d) d = e; } }); return d; };
    const plen = p => { let l = 0; for (let i = 1; i < p.pts.length; i++) l += Math.hypot(p.pts[i][0] - p.pts[i - 1][0], p.pts[i][1] - p.pts[i - 1][1]); return l; };
    const opt = (over) => SL.defaultsFor(0.4, Object.assign({ layerMm: 0.2, outerWallWidthMm: 0.42, innerWallWidthMm: 0.45, infillWidthMm: 0.42, topShellLayers: 5, bottomShellLayers: 3, minSparseAreaMm2: 0,
      solidPattern: 'octagramspiral', sparsePattern: 'gyroid' }, over));
    const objs = OUT.map(sh => ({ name: sh.name, soup: prism(sh.outline, 0, 6) }));
    const fills = (ob, li, kind) => ob.layers[li].paths.filter(p => kind === 'sparse' ? p.feature === 'Sparse infill' : !/wall|Sparse/i.test(p.feature));
    const solid = SL.sliceObjects(objs, opt({}), wasm);
    let ow = 0, on = 0, ol = 0;
    REF.filter(r => r.what === 'solid').forEach(r => {
      const k = OUT.findIndex(sh => sh.name === r.shape), mine = fills(solid.objects[k], r.layer - 1, 'solid');
      r.points.forEach(q => { ow = Math.max(ow, off(q, mine)); on++; });
      ol = Math.max(ol, Math.abs(mine.reduce((a, p) => a + plen(p), 0) / r.length - 1));
    });
    check('octagram spiral, seven shapes, a solid layer: every point pinned on Bambu\'s line lies on this one (within 0.02 mm)', ow < 0.02, on + ' points, worst ' + ow.toFixed(4));
    check('...the length laid within 0.5 % of Bambu\'s', ol < 0.005, (ol * 100).toFixed(2) + ' %');
    const sq = fills(solid.objects[OUT.findIndex(sh => sh.name === 'square')], 1, 'solid')[0].pts, c0 = sq[0], sB = SL.spacingOf(0.42, 0.2);
    const rel = sq.slice(0, 19).map(q => [((q[0] - c0[0]) / sB).toFixed(2), ((q[1] - c0[1]) / sB).toFixed(2)].join(',')).join(' ');
    check('from the centre, in spacings: the stroke to (-1, 1), the first star - sides one spacing off the axes, points 1 + sqrt 2 out, notches sqrt 2 out - then out to the next',
          rel === '0.00,0.00 -1.00,1.00 -2.41,1.00 -1.41,0.00 -2.41,-1.00 -1.00,-1.00 -1.00,-2.41 0.00,-1.41 1.00,-2.41 1.00,-1.00 2.41,-1.00 1.41,0.00 2.41,1.00 1.00,1.00 1.00,2.41 0.00,1.41 -2.00,3.41 -2.00,2.00 -4.83,2.00', rel);
    const near = (A, B) => A.length === B.length && A.every((p, k) => p.pts.length === B[k].pts.length && p.pts.every((q, m) => Math.hypot(q[0] - B[k].pts[m][0], q[1] - B[k].pts[m][1]) < 1e-6));
    check('the same on the next layer', near(fills(solid.objects[0], 1, 'solid'), fills(solid.objects[0], 2, 'solid')));

    /* gyroid, at the reference's own sparse width (0.45) */
    const sparse = SL.sliceObjects(objs, opt({ infillWidthMm: 0.45 }), wasm);
    let gw = 0, gn = 0, gl = 0;
    REF.filter(r => r.what === 'sparse').forEach(r => {
      const k = OUT.findIndex(sh => sh.name === r.shape), mine = fills(sparse.objects[k], r.layer - 1, 'sparse');
      r.points.forEach(q => { gw = Math.max(gw, off(q, mine)); gn++; });
      gl = Math.max(gl, Math.abs(mine.reduce((a, p) => a + plen(p), 0) / r.length - 1));
    });
    check('gyroid, three shapes on layers 4, 7 ... 25 (lines along X, along Y and between): every point pinned on Bambu\'s lines lies on these (within 0.08 mm: Bambu writes them in arcs, this in short lines)', gw < 0.08, gn + ' points, worst ' + gw.toFixed(4));
    check('...the length laid within 18 % of Bambu\'s (the lines are the same; the joins along the walls differ)', gl < 0.18, (gl * 100).toFixed(1) + ' %');
    const lam = SL.GYROID_SCALE * SL.spacingOf(0.45, 0.2) / 0.15;
    check('its wavelength at 15 %, 0.45 / 0.2: 6.988 (measured 6.988), the same along X, Y and Z', Math.abs(lam - 6.988) < 2e-3, f4(lam));
    /* the lines lie on the surface itself: cos X sin Y + cos Y sin Z + cos Z sin X = 0 about the object's middle */
    const ob = sparse.objects[OUT.findIndex(sh => sh.name === 'square')], sqo = OUT.find(sh => sh.name === 'square').outline;
    const cx = (Math.min(...sqo.map(q => q[0])) + Math.max(...sqo.map(q => q[0]))) / 2, cy = (Math.min(...sqo.map(q => q[1])) + Math.max(...sqo.map(q => q[1]))) / 2, kk = 2 * Math.PI / lam;
    let worstG = 0, np = 0;
    [5, 9, 13, 17, 21].forEach(li => fills(ob, li, 'sparse').forEach(p => p.pts.forEach(q => {
      if (Math.abs(q[0] - cx) > 9.5 || Math.abs(q[1] - cy) > 9.5) return;                     /* clear of the joins along the walls */
      const X = kk * (q[0] - cx), Y = kk * (q[1] - cy), Z = kk * (li + 1) * 0.2;
      worstG = Math.max(worstG, Math.abs(Math.cos(X) * Math.sin(Y) + Math.cos(Y) * Math.sin(Z) + Math.cos(Z) * Math.sin(X))); np++;
    })));
    check('every point of its lines lies on the gyroid about the object\'s middle (five layers)', np > 500 && worstG < 1e-6, np + ' points, worst ' + worstG.toExponential(1));
    const dirOf = (li) => { let ax = 0, ay = 0; fills(ob, li, 'sparse').forEach(p => { for (let i = 1; i < p.pts.length; i++) { ax += Math.abs(p.pts[i][0] - p.pts[i - 1][0]); ay += Math.abs(p.pts[i][1] - p.pts[i - 1][1]); } }); return ax > ay ? 'X' : 'Y'; };
    /* Z = pi/2 (layer 8.7) the lines run along X, Z = pi (17.5) along Y, towards 3 pi/2 (26.2) along X again */
    check('the lines turn with height: along X at layer 9, along Y at 17, along X again at 25', dirOf(8) === 'X' && dirOf(16) === 'Y' && dirOf(24) === 'X', [8, 16, 24].map(dirOf).join(' '));
    check('...and every line inside the walls', sparse.objects.every((o2, k) => [4, 9, 14, 19].every(li => fills(o2, li, 'sparse').every(p => p.pts.every(q => SL.inside([OUT[k].outline], q[0], q[1]))))));
    check('the lists\' name for the star', SL.patternLabel('octagramspiral') === 'octagram spiral' && SL.patternLabel('gyroid') === 'gyroid');
    /* THE MOTIF FILLS (motifFill: wave scales, herringbone, chevron - NSO's own; the owner, 2026-12-22): each a solid layer. A 40 x 30 region
       with a hole, the beads drawn 0.42 wide on a 0.1 mm raster: what they cover, the length laid against area / spacing, nothing outside */
    ['wavescales', 'herringbone', 'chevron', 'fishbone'].forEach(kind => {
      const reg = [[[0, 0], [40, 0], [40, 30], [0, 30]], [[12, 10], [12, 20], [20, 20], [20, 10]]], s = 0.42, C = 0.1, NX = 400, NY = 300;
      const run = (size) => SL.motifFill(reg, kind, s, size, kind === 'herringbone' ? Math.PI / 4 : 0, [0, 0], 3 * s, [0, 0]);
      const mp = run(4), hit = new Uint8Array(NX * NY);
      let len = 0, outside = 0;
      const inReg = (x, y) => x > -1e-6 && x < 40 + 1e-6 && y > -1e-6 && y < 30 + 1e-6 && !(x > 12 + 1e-6 && x < 20 - 1e-6 && y > 10 + 1e-6 && y < 20 - 1e-6);
      mp.forEach(pa => { for (let i = 1; i < pa.pts.length; i++) {
        const A = pa.pts[i - 1], B = pa.pts[i], l = Math.hypot(B[0] - A[0], B[1] - A[1]), n = Math.max(1, Math.ceil(l / (C / 2)));
        len += l;
        for (let q = 0; q <= n; q++) { const x = A[0] + (B[0] - A[0]) * q / n, y = A[1] + (B[1] - A[1]) * q / n;
          if (!inReg(x, y)) outside++;
          for (let ix = Math.floor((x - s / 2) / C); ix <= Math.floor((x + s / 2) / C); ix++) for (let iy = Math.floor((y - s / 2) / C); iy <= Math.floor((y + s / 2) / C); iy++) {
            if (ix < 0 || iy < 0 || ix >= NX || iy >= NY) continue;
            const cx = (ix + 0.5) * C, cy = (iy + 0.5) * C; if ((cx - x) * (cx - x) + (cy - y) * (cy - y) <= s * s / 4) hit[iy * NX + ix] = 1; } } } });
      let cells = 0, got = 0;
      for (let iy = 0; iy < NY; iy++) for (let ix = 0; ix < NX; ix++) { const cx = (ix + 0.5) * C, cy = (iy + 0.5) * C; if (!inReg(cx, cy)) continue; cells++; if (hit[iy * NX + ix]) got++; }
      const cover = got / cells, ratio = len / (1120 / s), big = run(8);
      check(kind + ': a solid layer - the beads cover the region, the length laid is the area over the spacing within 6 %, nothing laid outside, and Pattern size 8 draws it bigger (fewer points along the strokes)',
        mp.length > 0 && cover > 0.95 && Math.abs(ratio - 1) < 0.06 && outside === 0 && big.length > 0 && (kind === 'fishbone' ? big.length === mp.length : big.reduce((n, pa) => n + pa.pts.length, 0) < mp.reduce((n, pa) => n + pa.pts.length, 0)),
        (cover * 100).toFixed(1) + ' % covered, length x' + ratio.toFixed(3) + ', ' + mp.length + ' strokes (' + big.length + ' at 8 mm)');
    });
    /* ROUND WAVES (the owner, 2026-12-24): the cascade's infill as rings that follow the wave, whole; Spokes in the layers after it, forking and
       curving out to the rim; both as dense as straight lines. A 12 mm post, a disc 20 mm out, 25 % infill */
    { const disc = (r, z0, z1, out) => { const n = 64, p = k => [r * Math.cos(2 * Math.PI * k / n), r * Math.sin(2 * Math.PI * k / n)]; for (let k = 0; k < n; k++) { const A = p(k), B = p(k + 1); out.push(0, 0, z1, A[0], A[1], z1, B[0], B[1], z1, 0, 0, z0, B[0], B[1], z0, A[0], A[1], z0, A[0], A[1], z0, B[0], B[1], z0, B[0], B[1], z1, A[0], A[1], z0, B[0], B[1], z1, A[0], A[1], z1); } };
      const so = []; disc(6, 0, 5, so); disc(26, 5, 7.2, so);
      const cut = (soup, teeth, all) => SL.sliceObjects([{ name: 'disc', soup: new Float32Array(soup) }], SL.defaultsFor(0.4, { layerMm: 0.2, waveOverhangs: true, waveCap: true, waveTie: false, waveOutline: false, waveFloorLayers: 1, waveBuildUp: true, waveCascadeLayers: 3, waveBuildStepMm: 2, waveBuildBackMm: 1, topShellLayers: 1, topShellThicknessMm: 0, sparseDensity: 0.25, waveInfillSpokes: !all, waveInfillAll: !!all, waveInfillTeeth: teeth }), wasm).objects[0].layers;
      const res = cut(so, false);
      const len = pa => { let l = 0; for (let i = 1; i < pa.pts.length; i++) l += Math.hypot(pa.pts[i][0] - pa.pts[i - 1][0], pa.pts[i][1] - pa.pts[i - 1][1]); return l; }, rad = q => Math.hypot(q[0], q[1]);
      const rings = cut(so, false, true).flatMap(L => L.paths.filter(pa => pa.feature === 'Sparse infill' && pa.waveLift > 0)), spk = res.filter(L => L.printZ > 6.05).map(L => L.paths.filter(pa => pa.feature === 'Sparse infill')).filter(m => m.length)[0] || [];
      const out = rings.filter(pa => rad(pa.pts[0]) > 8), whole = out.filter(pa => { const rs = pa.pts.map(rad), r = rs.reduce((a, b) => a + b, 0) / rs.length; return Math.max(...rs) - Math.min(...rs) < 0.12 && len(pa) > 0.97 * 2 * Math.PI * r; });
      const area = Math.PI * 25.4 * 25.4, spL = spk.reduce((a, pa) => a + len(pa), 0) * (0.45 - 0.2 * (1 - Math.PI / 4)) / 0.25 / area, reach = spk.filter(pa => Math.max(rad(pa.pts[0]), rad(pa.pts[pa.pts.length - 1])) > 24).length, inner = spk.filter(pa => Math.min(...pa.pts.map(rad)) < 7).length;
      check('Lines along the wave in a round cascade: rings round the post, every one whole (' + whole.length + ' of ' + out.length + '); spokes in a layer after the cascade: ' + reach + ' reach the rim from ' + inner + ' at the post, ' + spL.toFixed(2) + ' of the density asked for',
        out.length > 20 && whole.length === out.length && reach >= 2 * inner && inner > 4 && Math.abs(spL - 1) < 0.15, JSON.stringify([out.length, whole.length, reach, inner, spL]));
      /* LILY PAD (the owner's sketches, 2026-12-24): the cascade grown in the veins' shape. Laid in order, no line of it goes down beside or under
         a higher one already there; the veins lean out from the stem to the lip's side; as dense as asked */
      const lipOf = () => { const o = [], bx3 = (x0, y0, z0, x1, y1, z1) => { const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]; [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].forEach(f => quad(o, p[f[0]], p[f[1]], p[f[2]], p[f[3]])); }; bx3(-18, -15, 0, -12, 15, 7.2); bx3(-12, -15, 5, 24, 15, 7.2); return o; };
      const leafRun = (soup) => { const Ls = SL.sliceObjects([{ name: 'leaf', soup: new Float32Array(soup) }], SL.defaultsFor(0.4, { layerMm: 0.2, waveOverhangs: true, waveCap: true, waveTie: false, waveOutline: false, waveFloorLayers: 1, waveBuildUp: true, waveCascadeLayers: 8, waveBuildStepMm: 2, waveBuildBackMm: 1, topShellLayers: 1, topShellThicknessMm: 0, sparseDensity: 0.2, waveInfillLeaf: true }), wasm).objects[0].layers;
        const wl = Ls.filter(L => L.paths.some(pa => pa.waveLift > 0))[0], top = new Map(), C = 0.5; let under = 0, n = 0; const veins = [];
        wl.paths.forEach(pa => { const z = pa.waveLift || 0; if (z > 0 && pa.feature === 'Sparse infill') veins.push(pa);
          const cells = []; for (let i = 1; i < pa.pts.length; i++) { const A = pa.pts[i - 1], B = pa.pts[i], m = Math.max(1, Math.ceil(Math.hypot(B[0] - A[0], B[1] - A[1]) / 0.25)); for (let q = 0; q <= m; q++) cells.push(Math.round((A[0] + (B[0] - A[0]) * q / m) / C) + ',' + Math.round((A[1] + (B[1] - A[1]) * q / m) / C)); }
          new Set(cells).forEach(c => { n++; if ((top.get(c) || 0) > z + 0.21) under++; }); new Set(cells).forEach(c => { if (!((top.get(c) || 0) >= z)) top.set(c, z); }); });
        return { veins, under: under / n }; };
      const ls = leafRun(lipOf()), lr = leafRun(so), one = ls.veins.filter(pa => Math.abs(pa.waveLift - ls.veins[Math.floor(ls.veins.length / 2)].waveLift) < 1e-6);
      const long = one.filter(pa => len(pa) > 8), lean = long.filter(pa => { const e0 = pa.pts[0], e1 = pa.pts[pa.pts.length - 1], m = pa.pts.filter(q => Math.abs(q[1]) < 0.6), s2 = Math.min(...m.map(q => q[0])); return e0[1] * e1[1] < 0 && (!m.length || s2 < -6 || Math.min(e0[0], e1[0]) > s2 + 1); });   /* (one stroke, side to side through the stem: both its ends further out than where it meets it) */
      const ld = one.reduce((a, pa) => a + len(pa), 0) * (0.45 - 0.2 * (1 - Math.PI / 4)) / 0.2 / (41 * 29);
      check('lily pad: ' + long.length + ' veins a layer on a straight lip, ' + ld.toFixed(2) + ' of the density asked for, each leaning out from the stem; nothing laid under a layer that stands, straight or round (' + ls.under.toFixed(4) + ', ' + lr.under.toFixed(4) + ' of it)',
        long.length > 12 && lean.length === long.length && Math.abs(ld - 1) < 0.25 && ls.under < 0.003 && lr.under < 0.003 && lr.veins.length > 50, JSON.stringify([ls.veins.length, long.length, lean.length, ld, ls.under, lr.under]));
      /* ...A RIB AND ITS PIECE OF THE STEM ONE STROKE (the owner, 2026-12-25: "every jump leaves a string pulled up along every rib and the main vein"):
         on a straight lip, out past the ledge, no stroke of a cascade layer begins or ends at the stem but one, at the tip; the stem is there all
         the way, no gap in it over a bead and a half; round, the strokes that keep clear of the rim go right round */
      { const by = new Map(); ls.veins.forEach(pa => { const k = Math.round(pa.waveLift / 0.2); if (!by.has(k)) by.set(k, []); by.get(k).push(pa); });
        let ends = 0, gap = 0, layersN = 0; by.forEach(m => { layersN++; const ys = []; m.forEach(pa => { [pa.pts[0], pa.pts[pa.pts.length - 1]].forEach(q => { if (q[0] > -9 && q[0] < 20 && Math.abs(q[1]) < 3) ends++; }); for (let i = 1; i < pa.pts.length; i++) { const A = pa.pts[i - 1], B = pa.pts[i]; for (let q = 0; q <= 20; q++) { const X = A[0] + (B[0] - A[0]) * q / 20, Y = A[1] + (B[1] - A[1]) * q / 20; if (Math.abs(Y) < 0.3) ys.push(X); } } }); ys.sort((a, b) => a - b); for (let i = 1; i < ys.length; i++) if (ys[i] > -9 && ys[i] < 20) gap = Math.max(gap, ys[i] - ys[i - 1]); });
        const inR = lr.veins.filter(pa => pa.pts.every(q => rad(q) < 24.5) && rad(pa.pts[0]) > 8), roundIt = inR.filter(pa => Math.hypot(pa.pts[0][0] - pa.pts[pa.pts.length - 1][0], pa.pts[0][1] - pa.pts[pa.pts.length - 1][1]) < 0.5);
        check('lily pad: each rib and its piece of the stem one stroke - ' + ends + ' stroke ends at the stem in ' + layersN + ' layers, the stem\'s widest gap ' + gap.toFixed(2) + ' mm; round, ' + roundIt.length + ' of ' + inR.length + ' go right round',
          layersN >= 8 && ends === 0 && gap < 0.7 && inR.length > 20 && roundIt.length === inR.length, JSON.stringify([ends, gap, inR.length, roundIt.length])); }
      /* THE WALL ORDER (the owner's print, 2026-12-24: "brush at rim and pillar confirmed"): floors tied to the wave, each one's own outer wall
         down before the ring of the floor over it beside it - round the rim and round the post, two floors and three, cascade or none */
      { const D = 0.85, seg = (pa) => { const o = [], P = pa.closed ? pa.pts.concat([pa.pts[0]]) : pa.pts; for (let i = 1; i < P.length; i++) { const n = Math.max(1, Math.ceil(Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]) / 0.4)); for (let q = 0; q < n; q++) o.push([P[i - 1][0] + (P[i][0] - P[i - 1][0]) * q / n, P[i - 1][1] + (P[i][1] - P[i - 1][1]) * q / n]); } return o; };
        const late = (floors, build) => { const Ls = SL.sliceObjects([{ name: 'tied', soup: new Float32Array(so) }], SL.defaultsFor(0.4, { layerMm: 0.2, waveOverhangs: true, waveCap: true, waveTie: true, waveOutline: true, waveFloorPatterns: Array(floors).fill('wave').join(', '), waveBuildUp: build, waveCascadeLayers: 4, waveBuildStepMm: 2, waveBuildBackMm: 1, topShellLayers: 1, topShellThicknessMm: 0, sparseDensity: 0.2 }), wasm).objects[0].layers;
          const wi = Ls.findIndex(L => L.paths.some(pa => pa.wave)), zw = Ls[wi].printZ, rings = [], order = []; for (let i = wi; i <= wi + floors; i++) Ls[i].paths.forEach(pa => { if (pa.pts) order.push({ z: Ls[i].printZ + (pa.waveLift || 0) - zw, pa }); });
          let bad = 0, loops = 0; order.forEach(({ z, pa }) => { if (pa.wave && z > 0.1) rings.push({ z, p: seg(pa) }); else if (/^(Outer|Overhang) wall$/.test(pa.feature) && !pa.wave && z > 0.1 && z < floors * 0.2 - 0.1) { loops += len(pa) + (pa.closed ? Math.hypot(pa.pts[0][0] - pa.pts[pa.pts.length - 1][0], pa.pts[0][1] - pa.pts[pa.pts.length - 1][1]) : 0); const me = seg(pa); if (rings.some(r => r.z > z + 0.1 && r.p.some(a => me.some(b => Math.hypot(a[0] - b[0], a[1] - b[1]) < D)))) bad++; } });
          return [Math.round(loops / (2 * Math.PI * (25.79 + 5.79))), bad]; };
        const got = [late(2, true), late(3, true), late(2, false)];
        check('tied floors, round: each floor\'s outer wall, rim and post, whole, once, and before the higher ring beside it (two floors, three, no cascade)', JSON.stringify(got) === '[[1,0],[2,0],[1,0]]', JSON.stringify(got)); }
      /* ...SAWTOOTH (the owner, the same day: "for both round and straight waves"): the lines at 45 degrees to the way out, turning every 3 mm;
         no two nearer than a bead, on the disc (at a fork) and on a straight lip (a tooth trimmed at its edge); as dense as asked */
      const lip = []; { const bx2 = (x0, y0, z0, x1, y1, z1) => { const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]; [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].forEach(f => quad(lip, p[f[0]], p[f[1]], p[f[2]], p[f[3]])); }; bx2(-18, -15, 0, -12, 15, 7.2); bx2(-12, -15, 5, 18, 15, 7.2); }
      const sawOf = (soup) => cut(soup, true).filter(L => L.printZ > 6.05).map(L => L.paths.filter(pa => pa.feature === 'Sparse infill')).filter(m => m.length)[0] || [];
      const near = (m) => { let d = Infinity; const P = m.map(pa => { const o = []; for (let i = 1; i < pa.pts.length; i++) { const A = pa.pts[i - 1], B = pa.pts[i], n = Math.max(1, Math.ceil(Math.hypot(B[0] - A[0], B[1] - A[1]) / 0.25)); for (let q = 0; q < n; q++) o.push([A[0] + (B[0] - A[0]) * q / n, A[1] + (B[1] - A[1]) * q / n]); } return o; }); P.forEach((a, i) => P.forEach((b, j) => { if (j > i) a.forEach(p => b.forEach(q => { const e = Math.hypot(p[0] - q[0], p[1] - q[1]); if (e < d) d = e; })); })); return d; };
      const sr = sawOf(so), sl = sawOf(lip), dens = (m, ar) => m.reduce((a, pa) => a + len(pa), 0) * (0.45 - 0.2 * (1 - Math.PI / 4)) / 0.25 / ar, dr = dens(sr, area), dl = dens(sl, 35 * 29);
      let at45 = 0, all = 0; sl.forEach(pa => { for (let i = 1; i < pa.pts.length; i++) { const dx = Math.abs(pa.pts[i][0] - pa.pts[i - 1][0]), dy = Math.abs(pa.pts[i][1] - pa.pts[i - 1][1]), l = Math.hypot(dx, dy); all += l; if (Math.abs(dx - dy) < 1e-3 * Math.max(l, 1)) at45 += l; } });
      const nr = near(sr), nl = near(sl);
      check('sawtooth spokes: round and straight, no two lines nearer than ' + nr.toFixed(2) + ' / ' + nl.toFixed(2) + ' mm, ' + dr.toFixed(2) + ' / ' + dl.toFixed(2) + ' of the density asked for, the straight ones all at 45 degrees',
        sr.length > 20 && sl.length > 8 && nr > 0.4 && nl > 0.45 && Math.abs(dr - 1) < 0.15 && Math.abs(dl - 1) < 0.15 && at45 > 0.999 * all, JSON.stringify([sr.length, sl.length, nr, nl, dr, dl, at45 / all]));
      /* ...IN THE CASCADE, in place of the bars (the owner, 2026-12-25: "lay down in place of those bars like the lily pad does"): the teeth across
         the lip, each zigzag one stroke from side to side though the strips are 2 mm - round, right round the post - none nearer than a bead, the
         density asked for, and nothing laid beside what already stands higher */
      const casc = (soup) => { const Ls = SL.sliceObjects([{ name: 'saw', soup: new Float32Array(soup) }], SL.defaultsFor(0.4, { layerMm: 0.2, waveOverhangs: true, waveCap: true, waveTie: true, waveOutline: true, waveFloorPatterns: 'wave, wave', waveBuildUp: true, waveBuildLayers: 5, waveBuildStepMm: 2, waveBuildBackMm: 1, waveInfillSpokes: true, waveInfillTeeth: true, topShellLayers: 0, topShellThicknessMm: 0, sparseDensity: 0.25 }), wasm).objects[0].layers;
          const wl = Ls.find(L => L.paths.some(pa => pa.wave)), by = {}, H = new Map(); let low = 0;
          wl.paths.forEach(pa => { if (!pa.pts) return; const up = Math.round((pa.waveLift || 0) / 0.2); if (pa.feature === 'Sparse infill' && up > 0) (by[up] = by[up] || []).push(pa);
            const P = pa.closed ? pa.pts.concat([pa.pts[0]]) : pa.pts; for (let i = 1; i < P.length; i++) { const n = Math.max(1, Math.ceil(Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]) / 0.25)); for (let q = 0; q <= n; q++) { const X = Math.round((P[i - 1][0] + (P[i][0] - P[i - 1][0]) * q / n) * 4), Y = Math.round((P[i - 1][1] + (P[i][1] - P[i - 1][1]) * q / n) * 4), k = X + ',' + Y; if ((H.get(k) || 0) > up) low++; H.set(k, Math.max(H.get(k) || 0, up)); } } });
          return { by, low }; };
      const cl = casc(lip), cr = casc(so), kl = Object.keys(cl.by), kr = Object.keys(cr.by);
      const unbroken = kl.every(k => cl.by[k].filter(pa => { const y = pa.pts.map(q => q[1]); return Math.max(...y) - Math.min(...y) > 27; }).length >= 5) && kr.every(k => cr.by[k].filter(pa => Math.hypot(pa.pts[0][0] - pa.pts[pa.pts.length - 1][0], pa.pts[0][1] - pa.pts[pa.pts.length - 1][1]) < 0.6 && len(pa) > 40).length >= 2);
      const gl = Math.min(...kl.map(k => near(cl.by[k]))), gr = Math.min(...kr.map(k => near(cr.by[k]))), dcl = dens(cl.by[kl[0]], 35 * 29);
      check('sawtooth in the cascade: ' + kl.length + ' / ' + kr.length + ' layers of teeth across the wave, each zigzag whole, no two nearer than ' + gl.toFixed(2) + ' / ' + gr.toFixed(2) + ' mm, ' + dcl.toFixed(2) + ' of the density asked for, none laid under what stands (' + cl.low + ', ' + cr.low + ')',
        kl.length >= 3 && kr.length >= 3 && unbroken && gl > 0.45 && gr > 0.45 && Math.abs(dcl - 1) < 0.2 && cl.low === 0 && cr.low === 0, JSON.stringify([kl.map(k => cl.by[k].map(pa => Math.round(len(pa)))), kr.map(k => cr.by[k].map(pa => Math.round(len(pa))))]).slice(0, 700)); }
    /* A HEAD START FOR EACH FLOOR (o.waveFloorLeads; the owner, 2026-12-25): while the wave grows, each layer's nearest line stays its own distance
       back - Head start and Step back for the first floor, then 8 more for the second where 8 was asked for; 0.3, under Step back, is Step back */
    { const st = [], bxs = (x0, y0, z0, x1, y1, z1) => { const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]; [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].forEach(f => quad(st, p[f[0]], p[f[1]], p[f[2]], p[f[3]])); };
      bxs(-23, -10, 0, -17, 10, 7); bxs(-17, -10, 5, 23, 10, 7);
      const lag = (over) => { const wl = SL.sliceObjects([{ name: 'lead', soup: new Float32Array(st) }], SL.defaultsFor(0.4, Object.assign({ layerMm: 0.2, waveOverhangs: true, waveCap: true, waveTie: false, waveOutline: false, waveFloorPatterns: 'wave, wave, wave', waveBuildUp: true, waveCascadeLayers: 2, waveBuildStepMm: 2, waveBuildBackMm: 1, waveBuildLeadMm: 5, topShellLayers: 0, topShellThicknessMm: 0, sparseDensity: 0.2 }, over)), wasm).objects[0].layers.find(L => L.paths.some(pa => pa.wave));
          const X = (pa) => Math.max(...pa.pts.map(q => q[0])), out = [], fronts = wl.paths.filter(pa => pa.wave && !(pa.waveLift > 0)), tip = Math.max(...fronts.map(X)); let f = -1e9;
          wl.paths.forEach(pa => { if (!pa.pts) return; const k = Math.round((pa.waveLift || 0) / 0.2); if (!k) { if (pa.wave) f = Math.max(f, X(pa)); } else if (f < tip - 0.01) out[k] = Math.min(out[k] == null ? 1e9 : out[k], f - X(pa)); });
          return out.slice(1); };
      const no = lag({}), far = lag({ waveFloorLeads: '8, 0.3' }), tied = lag({ waveTie: true, waveFloorPatterns: 'wave, wave, zigzag', waveFloorLeads: '8' }), tied0 = lag({ waveTie: true, waveFloorPatterns: 'wave, wave, zigzag' });
      const d = far.map((v, i) => v - no[i]);
      check('a head start for each floor: the layers nearest the wave ' + no.map(v => v.toFixed(1)).join(', ') + ' mm; Floor 2 at 8 (and Floor 3 at 0.3): ' + far.map(v => v.toFixed(1)).join(', ') + ' - Floor 1 as it was, all above 7 further back; a tied Floor 2 takes none',
        far.length >= 4 && no[0] >= 5.5 && Math.abs(d[0]) < 0.01 && d.slice(1).every(v => Math.abs(v - 7) < 1.1) && JSON.stringify(tied) === JSON.stringify(tied0), JSON.stringify([no, far, tied, tied0])); }
    /* PHASES THAT OVERLAP (o.waveBuildPhase; the owner, 2026-12-25: "deeper/stronger build at the band, while keeping the growing tip thinner"): a
       100 mm lip, phases of 6 layers, a climb of 6, a toolhead 30 mm round - the second and third phases are begun while the wave grows, and at
       every stroke what stands more than 6 layers over the nozzle is 30 mm off; near the nozzle nothing stands over it steeper than 45 degrees */
    { const st = [], bxs = (x0, y0, z0, x1, y1, z1) => { const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]; [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].forEach(f => quad(st, p[f[0]], p[f[1]], p[f[2]], p[f[3]])); };
      bxs(-60, -8, 0, -50, 8, 10); bxs(-50, -8, 5, 50, 8, 10);
      const run = (over) => { const wl = SL.sliceObjects([{ name: 'phase', soup: new Float32Array(st) }], SL.defaultsFor(0.4, Object.assign({ layerMm: 0.2, waveOverhangs: true, waveCap: true, waveTie: false, waveOutline: false, waveFloorPatterns: 'zigzag', waveBuildUp: true, waveCascadeLayers: 17, waveMaxClimb: 6, waveClearMm: 30, waveBuildStepMm: 2, waveBuildBackMm: 1, topShellLayers: 0, topShellThicknessMm: 0, sparseDensity: 0.2 }, over)), wasm).objects[0].layers.find(L => L.paths.some(pa => pa.wave));
          const H = new Map(), begun = {}; let body = 0, cone = 0, top = 0, wall = 0, f = -1e9;
          wl.paths.forEach(pa => { if (!pa.pts) return; const k = Math.round((pa.waveLift || 0) / 0.2), P = pa.closed ? pa.pts.concat([pa.pts[0]]) : pa.pts, S = [];
            for (let i = 1; i < P.length; i++) { const n = Math.max(1, Math.ceil(Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]))); for (let q = 0; q <= n; q++) S.push([Math.round(P[i - 1][0] + (P[i][0] - P[i - 1][0]) * q / n), Math.round(P[i - 1][1] + (P[i][1] - P[i - 1][1]) * q / n)]); }
            if (!k && pa.wave) f = Math.max(f, ...S.map(q => q[0]));
            if (k && begun[k] == null) begun[k] = f; top = Math.max(top, k); if (k > 6 && pa.feature === 'Outer wall') wall = Math.max(wall, P.slice(1).reduce((a, q, i) => a + Math.hypot(q[0] - P[i][0], q[1] - P[i][1]), 0));
            const e = [S[0], S[S.length >> 1], S[S.length - 1]];
            H.forEach((h, key) => { if (h <= k + 1) return; const c = key.split(','); e.forEach(q => { const r = Math.hypot(c[0] - q[0], c[1] - q[1]); if (h > k + 6 && r < 29) body++; if (r < 5 && (h - k) * 0.2 > r + 0.6) cone++; }); });
            S.forEach(q => { const key = q[0] + ',' + q[1]; if (!(H.get(key) >= k)) H.set(key, k); }); });
          return { b7: begun[7], b13: begun[13], body, cone, top, wall: Math.round(wall) }; };
      const r = run({ waveBuildPhase: 6 }), low = run({ waveBuildPhase: 6, waveClearRodMm: 5 });
      const near = run({ waveBuildPhase: 6, waveClearLeftMm: 18 }), unset = SL.defaultsFor(0.4, {}).waveClearLeftMm;
      check('phases overlap: on a 100 mm lip the second begins with the wave ' + (r.b7 + 50) + ' mm out, the third ' + (r.b13 + 50) + '; nothing over the climb nearer than the toolhead (' + r.body + '), nor beside the nozzle (' + r.cone + '); a later wall piece ' + r.wall + ' mm; under a rod 5 mm up they stop at layer ' + low.top + '; the left side measured at 18 mm, the second begins at ' + (near.b7 + 50),
        r.b7 > -30 && r.b7 < 0 && r.b13 > r.b7 && r.b13 < 40 && r.body === 0 && r.cone === 0 && r.top === 18 && r.wall >= 15 && r.wall < 60 && low.top === 10 && near.b7 <= r.b7 - 8 && near.cone === 0 && unset === 0, JSON.stringify([r, low, near, unset])); }
    /* A LILY PAD CASCADE'S RIBS GO INTO THE WALL (the owner, 2026-12-26: "the wall tie in's ... somewhat happy and loose"): on a 30 mm lip each rib
       ends 0.2 mm past the fill's border, where the infill's usual overlap ends it */
    { const st = [], bxs = (x0, y0, z0, x1, y1, z1) => { const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]; [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].forEach(f => quad(st, p[f[0]], p[f[1]], p[f[2]], p[f[3]])); };
      bxs(-10, -12, 0, 0, 12, 7); bxs(0, -12, 5, 30, 12, 7);
      const wl = SL.sliceObjects([{ name: 'ribs', soup: new Float32Array(st) }], SL.defaultsFor(0.4, { layerMm: 0.2, waveOverhangs: true, waveTie: false, waveOutline: false, waveBuildUp: true, waveInfillLeaf: true, waveBuildStepMm: 2, waveBuildBackMm: 1, topShellLayers: 0, topShellThicknessMm: 0 }), wasm).objects[0].layers;
      const wallY = [], ends = [], top = Math.max(...wl.flatMap(l => l.paths.map(pa => pa.waveLift || 0)));
      wl.forEach(l => l.paths.forEach(pa => { if (!pa.pts || !(pa.waveLift > 0) || pa.waveLift > top - 0.1) return;   /* (the top layer has one wall: its ribs go out to that) */
        if (pa.feature === 'Inner wall') pa.pts.forEach((q, i) => { const p = pa.pts[i - 1]; if (p && Math.abs(p[1] - q[1]) < 1e-3 && Math.abs(p[0] - q[0]) > 1) wallY.push(Math.abs(q[1])); });
        if (pa.feature === 'Sparse infill') [pa.pts[0], pa.pts[pa.pts.length - 1]].forEach(q => { if (q[0] > 5 && q[0] < 25 && Math.abs(q[1]) > 9) ends.push(Math.abs(q[1])); }); }));
      const w = Math.max(...wallY), gap = ends.map(y => w - y).sort((a, b) => a - b);
      check('lily pad: the cascade\'s ribs end ' + (gap.length ? gap[gap.length >> 1].toFixed(2) : '-') + ' mm short of the inner wall\'s middle (0.35 at the usual overlap), none past the wall', gap.length > 20 && gap[gap.length - 1] < 0.18 && gap[0] > 0.05, JSON.stringify([w, gap.length, gap[0], gap[gap.length - 1]])); }
    /* A WALL ROUND THE WAVE, LAID LAST (o.waveWallSpeedMm; the owner, 2026-12-27: "printing a wave, with a super slow wall at the end"): a one
       layer lip 24 x 20 off a 10 mm post - the last stroke goes from the post round the three free edges and back at its own speed, the fronts'
       ends under it (they missed it, stopped beside it: the owner's prints), evenly spaced to it; none asked for: none */
    { const lip = (T, over) => { const st = [], bx = (x0, y0, z0, x1, y1, z1) => { const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]; [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].forEach(f => quad(st, p[f[0]], p[f[1]], p[f[2]], p[f[3]])); };
        bx(-10, -12, 0, 0, 12, 5 + T); bx(0, -12, 5, 20, 12, 5 + T);
        const wl = SL.sliceObjects([{ name: 'lip', soup: new Float32Array(st) }], SL.defaultsFor(0.4, Object.assign({ layerMm: 0.2, waveOverhangs: true, waveCap: true, waveTie: false, waveOutline: false, waveSpeedMm: 4, waveSpacingMm: 0.35 }, over)), wasm).objects[0].layers;
        return wl.find(l => l.paths.some(pa => pa.wave)).paths.filter(pa => pa.wave && !(pa.waveLift > 0)); };
      const on = lip(0.2, { waveWallLoops: 1, waveWallSpeedMm: 1 }), off = lip(0.2, {}), tied = lip(0.6, { waveWallLoops: 1, waveWallSpeedMm: 1, waveTie: true }), slow = (a) => a.filter(pa => pa.waveSpeed === 1).length;
      const sl = on.slice(-3), last = { waveSpeed: sl.every(pa => pa.waveSpeed === 1) ? 1 : 0, pts: sl.flatMap(pa => pa.pts) }, len = last.pts.slice(1)   /* (its two ends on the post, and the air between, end to end) */
       .reduce((s, q, i) => s + Math.hypot(q[0] - last.pts[i][0], q[1] - last.pts[i][1]), 0), a = last.pts[0], z = last.pts[last.pts.length - 1];
      const fr = on.slice(0, -3).filter(pa => pa.pts[0][0] > 0.5), xs = fr.map(pa => pa.pts[0][0]).sort((p, q) => p - q), tip = Math.max(...last.pts.map(q => q[0])), side = Math.max(...fr.flatMap(pa => pa.pts.map(q => Math.abs(q[1])))), wy = Math.max(...last.pts.map(q => Math.abs(q[1]))), dx = xs.slice(1).map((x, i) => x - xs[i]);
      check('a wall round the wave: last, ' + len.toFixed(1) + ' mm in one stroke at 1 mm/s, from the post back to the post; the fronts\' ends ' + (side - wy).toFixed(2) + ' off its middle, the last ' + (tip - xs[xs.length - 1]).toFixed(2) + ' off it, ' + Math.max(...dx).toFixed(3) + ' apart; none if not asked; with floors tied on too',
        slow(on) === 3 && last.waveSpeed === 1 && len > 60 && len < 107 && a[0] < 0 && z[0] < 0 && Math.abs(side - wy) < 0.03 && tip - xs[xs.length - 1] < 0.34 && tip - xs[xs.length - 1] > 0.25 && Math.max(...dx) <= 0.351 && Math.min(...dx) > 0.33 && slow(off) === 0 && slow(tied) === 2   /* (two tied floors: open along both sides) */, JSON.stringify([slow(on), len, a, z, side, wy, tip, xs.slice(-2), slow(off), slow(tied)])); }
    /* ONE END LINE FOR THE WHOLE WAVE (the owner, 2026-12-28: "the wave itself jumps out beyond where the pillar edge is"): the strands on the post
       and over the air stop on the same line, with one wall at its middle, with two 0.2 past the inner one's - inside the outer one's */
    { const st = [], bx = (x0, y0, z0, x1, y1, z1) => { const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]; [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].forEach(f => quad(st, p[f[0]], p[f[1]], p[f[2]], p[f[3]])); };
      bx(-10, -12, 0, 0, 12, 5.2); bx(0, -12, 5, 20, 12, 5.2);
      const ends = (n) => { const wl = SL.sliceObjects([{ name: 'lip', soup: new Float32Array(st) }], SL.defaultsFor(0.4, { layerMm: 0.2, waveOverhangs: true, waveCap: true, waveTie: false, waveOutline: false, waveSpeedMm: 4, waveSpacingMm: 0.35, waveWallLoops: n, waveWallSpeedMm: 1 }), wasm).objects[0].layers;
        const wv = wl.find(l => l.paths.some(pa => pa.wave)).paths.filter(pa => pa.wave), wall = Math.max(...wv.filter(pa => pa.waveSpeed === 1).flatMap(pa => pa.pts.map(q => Math.abs(q[1]))));
        const fr = wv.filter(pa => pa.waveSpeed !== 1 && Math.abs(pa.pts[0][1] - pa.pts[pa.pts.length - 1][1]) > 20), y = (f) => fr.filter(f).flatMap(pa => [pa.pts[0], pa.pts[pa.pts.length - 1]]).map(q => Math.abs(q[1]));
        return { wall, post: y(pa => pa.pts[0][0] < -0.5), air: y(pa => pa.pts[0][0] > 0.5) }; };
      const one = ends(1), two = ends(2), sp = (r) => { const a = r.post.concat(r.air); return Math.max(...a) - Math.min(...a); }, top = (r) => r.wall - Math.max(...r.post, ...r.air);
      check('one end line for the whole wave: on the post (' + one.post.length + ' ends) and over the air (' + one.air.length + ') within ' + sp(one).toFixed(2) + ' mm, ' + top(one).toFixed(2) + ' off the wall\'s middle; with two walls within ' + sp(two).toFixed(2) + ', ' + top(two).toFixed(2) + ' inside the outer one\'s',
        one.post.length > 20 && one.air.length > 80 && sp(one) < 0.03 && Math.abs(top(one)) < 0.03 && two.post.length > 20 && sp(two) < 0.03 && Math.abs(top(two) - 0.15) < 0.03, JSON.stringify([sp(one), top(one), sp(two), top(two), one.post.length, one.air.length])); }
    /* WALLS LAST WITH FLOORS TIED ON (the owner, 2026-12-28: "a tie as it grows option to work with wave/floor walls last"): the wave and its
       tied floors in one sweep, then the wave's wall, then each floor's from the inside out. The floors' lines stop clear of the nozzle as it
       goes round a layer down: 0.85 mm, a second floor as far again from the first one's innermost wall */
    { const st = [], bx = (x0, y0, z0, x1, y1, z1) => { const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]; [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].forEach(f => quad(st, p[f[0]], p[f[1]], p[f[2]], p[f[3]])); };
      bx(-10, -12, 0, 0, 12, 5.6); bx(0, -12, 5, 20, 12, 5.6);
      const wl = SL.sliceObjects([{ name: 'lip', soup: new Float32Array(st) }], SL.defaultsFor(0.4, { layerMm: 0.2, waveOverhangs: true, waveCap: true, waveTie: true, waveOutline: true, waveSpeedMm: 4, waveSpacingMm: 0.35, waveFloorLayers: 2, waveWallLoops: 1, waveWallSpeedMm: 1, waveTieFront: false }), wasm)   /* (the pulled-back ties and whole walls; the open sides are below) */.objects[0].layers;
      const i = wl.findIndex(l => l.paths.some(pa => pa.wave)), wv = wl[i].paths.filter(pa => pa.wave), first = wv.findIndex(pa => pa.waveWall), far = (ps) => Math.max(...ps.flatMap(pa => pa.pts.map(q => q[1])));   /* (the back edge: the front is tied out, below) */
      const lifts = [...new Set(wv.filter(pa => pa.waveLift > 0).map(pa => +pa.waveLift.toFixed(2)))].sort(), wall = far(wv.filter(pa => pa.waveWall)), ends = lifts.map(z => far(wv.filter(pa => pa.waveLift > 0 && Math.abs(pa.waveLift - z) < 0.01)));
      const rims = [1, 2].map(k => wl[i + k].paths.filter(pa => pa.pts.length > 3).map(pa => +far([pa]).toFixed(2))), only = [1, 2].every(k => wl[i + k].paths.every(pa => /wall/i.test(pa.feature)));
      check('a wall round the wave with 2 floors tied: last in the sweep, the floors\' lines ' + (wall - ends[0]).toFixed(2) + ' clear of it and the second\'s ' + (Math.min(...rims[0]) - ends[1]).toFixed(2) + ' of the first\'s walls; each floor then its walls, ' + rims.map(r => r.join(' > ')).join(' and '),
        first > 0 && wv.slice(first).every(pa => pa.waveWall) && lifts.length === 2 && wall - ends[0] >= 0.85 && Math.min(...rims[0]) - ends[1] >= 0.85 && only && rims[0].length === 3 && rims[1].length >= 5 && rims.every(r => r.every((v, j) => !j || v > r[j - 1])), JSON.stringify([first, wv.length, lifts, wall, ends, rims, only])); }
    /* THE STRANDS' STARTS TIED AS IT GROWS (the owner, 2026-12-28: "Pinch followed to the back" of a print turned 180 degrees): the ties run out to the side the fronts start on, the wave wall and the floors' inner
       walls do not run along it, and only the floor's outer wall does; o.waveTieFront false puts them back */
    { const st = [], bx = (x0, y0, z0, x1, y1, z1) => { const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]; [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].forEach(f => quad(st, p[f[0]], p[f[1]], p[f[2]], p[f[3]])); };
      bx(-10, -12, 0, 0, 12, 5.6); bx(0, -12, 5, 20, 12, 5.6);
      const run = (over) => { const wl = SL.sliceObjects([{ name: 'lip', soup: new Float32Array(st) }], SL.defaultsFor(0.4, Object.assign({ layerMm: 0.2, waveOverhangs: true, waveCap: true, waveTie: true, waveOutline: true, waveSpeedMm: 4, waveSpacingMm: 0.35, waveFloorLayers: 2, waveFloorPatterns: 'wave, zigzag', waveWallLoops: 1, waveWallSpeedMm: 1 }, over)), wasm).objects[0].layers;
        const i = wl.findIndex(l => l.paths.some(pa => pa.wave)), wv = wl[i].paths.filter(pa => pa.wave);
        /* (runs along an edge of the band, over the air: segments level in Y, 2 mm or more) */
        const along = (ps, sgn) => ps.filter(pa => { const q = pa.closed ? pa.pts.concat([pa.pts[0]]) : pa.pts; return q.slice(1).some((b, k) => sgn * b[1] > 10 && Math.abs(b[1] - q[k][1]) < 0.03 && Math.abs(b[0] - q[k][0]) > 2); }).length;
        const ties = wv.filter(pa => Math.abs(pa.waveLift - 0.2) < 0.01).flatMap(pa => pa.pts.map(q => q[1]));
        /* (the side the fronts start on, from the first tie on: -1 or 1 along Y) */
        const k0 = wv.findIndex(pa => pa.waveLift > 0), fr = wv.slice(k0).filter(pa => !(pa.waveLift > 0) && !pa.waveWall && Math.abs(pa.pts[pa.pts.length - 1][1] - pa.pts[0][1]) > 20);
        const sg = fr.filter(pa => pa.pts[0][1] < 0).length > fr.length / 2 ? -1 : 1, share = fr.filter(pa => Math.sign(pa.pts[0][1]) === sg).length / fr.length;
        const walls = wv.filter(pa => pa.waveWall), floorOf = (k) => wl[i + k].paths.filter(pa => /wall/i.test(pa.feature)), floor = floorOf(1), second = floorOf(2);
        const both = (ps) => [along(ps, sg), along(ps, -sg)];
        return { sg, share: +share.toFixed(2), at: Math.max(...ties.map(y => y * sg)), far: Math.max(...ties.map(y => -y * sg)), wave: both(walls), floor: both(floor), second: both(second) }; };
      const on = run({}), off = run({ waveTieFront: false });
      check('the strands\' starts tied as it grows: ' + Math.round(100 * on.share) + ' % of the fronts start on one side, the ties out to ' + on.at.toFixed(2) + ' there (' + on.far.toFixed(2) + ' the other), no wave wall along it and one floor wall, three on the other; off, as before',
        on.share > 0.8 && on.at - on.far > 0.6 && on.wave[0] === 0 && on.wave[1] > 0 && on.floor[0] === 1 && on.floor[1] === 3 && Math.abs(off.at - off.far) < 0.05 && off.wave[0] > 0 && off.floor[0] === 3, JSON.stringify([on, off])); }
    /* TWO TIED FLOORS LAY THE FRONTS TO AND FRO (the owner, 2026-12-29: "make sure this will work with more floors tied"): both sides tied out,
       no wave wall along either */
    { const st = [], bx = (x0, y0, z0, x1, y1, z1) => { const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]; [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].forEach(f => quad(st, p[f[0]], p[f[1]], p[f[2]], p[f[3]])); };
      bx(-10, -12, 0, 0, 12, 6.4); bx(0, -12, 5, 20, 12, 6.4);
      const run = (n) => { const wl = SL.sliceObjects([{ name: 'lip', soup: new Float32Array(st) }], SL.defaultsFor(0.4, { layerMm: 0.2, waveOverhangs: true, waveCap: true, waveTie: true, waveOutline: true, waveSpeedMm: 4, waveSpacingMm: 0.35, waveFloorLayers: n, waveWallLoops: 1, waveWallSpeedMm: 1 }), wasm).objects[0].layers;
        const i = wl.findIndex(l => l.paths.some(pa => pa.wave)), wv = wl[i].paths.filter(pa => pa.wave);
        const ys = wv.filter(pa => Math.abs(pa.waveLift - 0.2) < 0.01).flatMap(pa => pa.pts.map(q => q[1]));
        const along = (ps, sg) => ps.filter(pa => { const q = pa.closed ? pa.pts.concat([pa.pts[0]]) : pa.pts; return q.slice(1).some((b, k) => sg * b[1] > 10 && Math.abs(b[1] - q[k][1]) < 0.03 && Math.abs(b[0] - q[k][0]) > 2); }).length;
        const walls = wv.filter(pa => pa.waveWall), floor = wl[i + 1].paths.filter(pa => /wall/i.test(pa.feature));
        return { ties: [-Math.min(...ys), Math.max(...ys)], wave: [along(walls, -1), along(walls, 1)], floor: [along(floor, -1), along(floor, 1)] }; };
      const two = run(2), three = run(3);
      check('2 tied floors: the ties out to ' + two.ties.map(v => v.toFixed(2)).join(' and ') + ', no wave wall along either side, one floor wall on each; 3 tied floors start on one side again',
        two.ties.every(v => v > 11.4) && two.wave.join() === '0,0' && two.floor.join() === '1,1' && Math.abs(three.ties[0] - three.ties[1]) > 0.6, JSON.stringify([two, three])); }
    /* THE CASCADE NEVER BREAKS OFF PART WAY ALONG A LINE (the owner's print, 2026-12-29: blobs 2 mm in, where a front slowed at its turns was
       left for a strip and taken up again) */
    { const st = [], bx = (x0, y0, z0, x1, y1, z1) => { const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]; [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].forEach(f => quad(st, p[f[0]], p[f[1]], p[f[2]], p[f[3]])); };
      bx(-6, -20, 0, 0, 20, 10); bx(0, -20, 5, 30, 20, 10);
      const wl = SL.sliceObjects([{ name: 'lip', soup: new Float32Array(st) }], SL.defaultsFor(0.4, { layerMm: 0.2, waveOverhangs: true, waveCap: true, waveTie: true, waveSpeedMm: 4, waveSpacingMm: 0.35, waveFloorLayers: 2, waveTurnMm: 2, waveTurnSpeedMm: 2, waveBuildUp: true }), wasm).objects[0].layers;
      const ps = wl.find(l => l.paths.some(pa => pa.wave)).paths; let prev = -1, broke = 0, joins = 0, climbs = 0;
      ps.forEach((pa, i) => { if (pa.waveBuild) { climbs++; return; } if (!pa.wave || pa.waveLift > 0 || pa.waveWall) return;
        const q = prev >= 0 && ps[prev].pts[ps[prev].pts.length - 1];
        if (q && Math.hypot(pa.pts[0][0] - q[0], pa.pts[0][1] - q[1]) < 0.01) { joins++; if (i !== prev + 1) broke++; }
        prev = i; });
      check('the cascade over fronts slowed at their turns: ' + climbs + ' built pieces, ' + joins + ' joins along the lines, none broken off', climbs > 0 && joins > 50 && broke === 0, JSON.stringify([climbs, joins, broke])); }
    /* BOTTOM LAYERS PAST THE FLOORS, IN THE PATTERN ABOVE THE FLOORS (the owner, 2026-12-28): the wave, one tied floor, then a third solid layer
       over the air in that pattern, begun at the post; the floors' count reaching Bottom layers, none */
    { const st = [], bx = (x0, y0, z0, x1, y1, z1) => { const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]; [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].forEach(f => quad(st, p[f[0]], p[f[1]], p[f[2]], p[f[3]])); };
      bx(-10, -12, 0, 0, 12, 7); bx(0, -12, 5, 20, 12, 7);
      const third = (pat, bot) => { const wl = SL.sliceObjects([{ name: 'lip', soup: new Float32Array(st) }], SL.defaultsFor(0.4, { layerMm: 0.2, waveOverhangs: true, waveCap: true, waveTie: true, waveOutline: true, waveSpeedMm: 4, waveSpacingMm: 0.35, waveFloorLayers: 1, waveFloorPatterns: 'wave', waveFloorPattern: pat, bottomShellLayers: bot, bottomShellThicknessMm: 0, topShellLayers: 1, topShellThicknessMm: 0, sparseDensity: 0.1 }), wasm).objects[0].layers;
        return wl[wl.findIndex(l => l.paths.some(pa => pa.wave)) + 2].paths.filter(pa => pa.feature === 'Internal solid infill'); };
      const long = (ps) => ps.reduce((m, pa) => Math.max(m, ...pa.pts.slice(1).map((q, i) => Math.hypot(q[0] - pa.pts[i][0], q[1] - pa.pts[i][1]))), 0);
      const df = third(null, 3), hb = third('hilbertcurve', 3), fb = third('fishbone', 3), no = third('hilbertcurve', 2);
      check('Bottom layers 3 over the wave and 1 floor: the third solid in the pattern above the floors - lines up to ' + long(df).toFixed(1) + ' mm by default, a Hilbert curve\'s ' + long(hb).toFixed(1) + ', a fishbone - from the post out; Bottom layers 2: none',
        long(df) > 15 && hb.length > 0 && long(hb) < 5 && hb[0].pts[0][0] < 3 && fb.some(pa => pa.motif) && fb[0].pts[0][0] < 3 && no.length === 0, JSON.stringify([df.length, long(df), hb.length, long(hb), hb[0] && hb[0].pts[0], fb.length, fb[0] && fb[0].pts[0], no.length])); }
    /* ONE TOP LAYER ON SPARSE INFILL IS LAID ONCE (the owner, 2026-12-28): over a wave the bridge layer in its pattern, on a plain box the top surface */
    { const st = [], bx = (x0, y0, z0, x1, y1, z1) => { const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]; [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].forEach(f => quad(st, p[f[0]], p[f[1]], p[f[2]], p[f[3]])); };
      bx(-10, -12, 0, 0, 12, 7); bx(0, -12, 5, 20, 12, 7);
      const last = (o) => { const wl = SL.sliceObjects([{ name: 'lip', soup: new Float32Array(st) }], SL.defaultsFor(0.4, Object.assign({ layerMm: 0.2, topShellLayers: 1, topShellThicknessMm: 0, bottomShellLayers: 1, bottomShellThicknessMm: 0, sparseDensity: 0.15 }, o)), wasm).objects[0].layers; return wl[wl.length - 1].paths; };
      const mm = (ps, f) => ps.filter(pa => pa.feature === f).reduce((s, pa) => s + pa.pts.slice(1).reduce((t, q, i) => t + Math.hypot(q[0] - pa.pts[i][0], q[1] - pa.pts[i][1]), 0), 0);
      const wv = last({ waveOverhangs: true, waveCap: true, waveTie: true, waveOutline: true, waveSpeedMm: 4, waveSpacingMm: 0.35, waveFloorLayers: 1, waveFloorPatterns: 'wave', waveBridgePattern: 'fishbone' }), pl = last({});
      check('Top layers 1 on sparse infill, one layer laid once: over a wave the bridge in its pattern (' + mm(wv, 'Bridge').toFixed(0) + ' mm, top surface ' + mm(wv, 'Top surface').toFixed(0) + '), on a plain part the top surface (' + mm(pl, 'Top surface').toFixed(0) + ' mm, bridge ' + mm(pl, 'Bridge').toFixed(0) + ')',
        mm(wv, 'Bridge') > 1200 && mm(wv, 'Top surface') < 1 && wv.some(pa => pa.motif) && mm(pl, 'Top surface') > 1200 && mm(pl, 'Bridge') < 1); }
    /* THE CASCADE FOLLOWS THE PATTERN PICKED (the owner, 2026-12-29: "I don't want bars as my only cascade option") */
    { const st = [], bx = (x0, y0, z0, x1, y1, z1) => { const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]; [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].forEach(f => quad(st, p[f[0]], p[f[1]], p[f[2]], p[f[3]])); };
      bx(-6, -15, 0, 0, 15, 8); bx(0, -15, 5, 24, 15, 8);
      const casc = (o) => { const wl = SL.sliceObjects([{ name: 'lip', soup: new Float32Array(st) }], SL.defaultsFor(0.4, Object.assign({ layerMm: 0.2, waveOverhangs: true, waveCap: true, waveTie: true, waveOutline: true, waveSpeedMm: 4, waveSpacingMm: 0.35, waveFloorLayers: 1, waveFloorPatterns: 'wave', waveBuildUp: true, waveBuildStepMm: 2, waveBuildBackMm: 1, waveBuildLayers: 4, topShellLayers: 1, topShellThicknessMm: 0, bottomShellLayers: 1, bottomShellThicknessMm: 0, sparseDensity: 0.15 }, o)), wasm).objects[0].layers;
        const ps = wl[wl.findIndex(l => l.paths.some(pa => pa.wave))].paths.filter(pa => pa.waveBuild && pa.feature === 'Sparse infill'); let out = 0, across = 0;
        ps.forEach(pa => pa.pts.slice(1).forEach((q, i) => { out += Math.abs(q[0] - pa.pts[i][0]); across += Math.abs(q[1] - pa.pts[i][1]); }));
        return { n: ps.length, out: Math.round(out), across: Math.round(across), step: ps.filter(pa => pa.glide).length }; };
      const sp = casc({ waveInfillSpokes: true }), gr = casc({ sparsePattern: 'grid' }), ln = casc({ waveInfillAll: true });
      check('the cascade\'s own layers in the pattern picked: curved spokes ' + sp.out + ' mm out and ' + sp.across + ' across, ' + sp.step + ' of ' + sp.n + ' pieces a bare step from the last; grid ' + gr.out + ' and ' + gr.across + '; Lines along the wave ' + ln.out + ' and ' + ln.across,
        sp.n > 100 && sp.out > 2 * sp.across && sp.step > 0.8 * sp.n && gr.out > 100 && gr.across > 100 && Math.abs(gr.out / gr.across - 1) < 0.35 && ln.across > 300 && ln.out < 0.1 * ln.across, JSON.stringify([sp, gr, ln])); }
    /* THREE WALLS ROUND THE WAVE, AND THE FLOOR AFTER THEM (o.waveWallLoops; the owner, 2026-12-27: "a number of walls option"; "it jumps out into
       danger zone (tip of lip) to start the floor layer"): the innermost first, a spacing apart, a layer's gap on the post and a strand over
       the air; the floor's walls start on the post, where the wave ended - with no wave walls, on the post too */
    { const st = [], bx = (x0, y0, z0, x1, y1, z1) => { const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]; [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].forEach(f => quad(st, p[f[0]], p[f[1]], p[f[2]], p[f[3]])); };
      bx(-10, -12, 0, 0, 12, 6); bx(0, -12, 5, 20, 12, 6);
      const run = (n) => { const wl = SL.sliceObjects([{ name: 'lip', soup: new Float32Array(st) }], SL.defaultsFor(0.4, { layerMm: 0.2, waveOverhangs: true, waveCap: true, waveTie: false, waveOutline: false, waveSpeedMm: 4, waveSpacingMm: 0.35, waveFlowMm3: 0.15, waveFloorLayers: 2, waveWallLoops: n, waveWallSpeedMm: 1 }), wasm).objects[0].layers;
        const i = wl.findIndex(l => l.paths.some(pa => pa.wave)), wv = wl[i].paths.filter(pa => pa.wave), last = wv[wv.length - 1].pts;
        return { walls: wv.filter(pa => pa.waveSpeed === 1), end: last[last.length - 1], floors: [1, 2].map(k => wl[i + k].paths.filter(pa => /wall/i.test(pa.feature)).map(pa => pa.pts[0])) }; };
      const r = run(3), z = run(0), air = r.walls.filter(pa => pa.waveArea === 0.15), post = r.walls.filter(pa => Math.abs(pa.waveArea - 0.07) < 1e-6), out = air.map(pa => Math.max(...pa.pts.map(q => q[0])));
      const joined = r.walls.slice(1).every((pa, i) => { const e = r.walls[i].pts[r.walls[i].pts.length - 1]; return Math.hypot(e[0] - pa.pts[0][0], e[1] - pa.pts[0][1]) < 0.55; });
      const d1 = Math.hypot(r.floors[0][0][0] - r.end[0], r.floors[0][0][1] - r.end[1]), f = r.floors.concat(z.floors).flat();
      check('3 walls round the wave: the innermost first, out to ' + out.map(v => v.toFixed(2)).join(', ') + ', no travel between them; the floor starts ' + d1.toFixed(2) + ' mm from where they end, every floor wall on the post, with no wave walls too',
        air.length === 3 && post.length >= 3 && Math.abs(out[1] - out[0] - 0.35) < 0.01 && Math.abs(out[2] - out[1] - 0.35) < 0.01 && out[2] < 19.8 && joined && d1 < 1 && f.length >= 6 && f.every(q => q[0] < 0.1) && z.walls.length === 0, JSON.stringify([out, post.length, joined, r.end, r.floors, z.floors, z.walls.length])); }
    /* THE WAVE, ITS WALLS, THEN THE CASCADE (the owner, 2026-12-27: "the order allows the wave walls to go down after the wave, and before any
       cascade begins stacking"): with a head start of the whole reach, that order and no other; with half of it the cascade is begun while the
       wave grows, and there are no walls */
    { const st = [], bx = (x0, y0, z0, x1, y1, z1) => { const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]; [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].forEach(f => quad(st, p[f[0]], p[f[1]], p[f[2]], p[f[3]])); };
      bx(-10, -12, 0, 0, 12, 6.4); bx(0, -12, 5, 20, 12, 6.4);
      const order = (lead, over) => { const wl = SL.sliceObjects([{ name: 'lip', soup: new Float32Array(st) }], SL.defaultsFor(0.4, Object.assign({ layerMm: 0.2, waveOverhangs: true, waveCap: true, waveTie: false, waveOutline: false, waveSpeedMm: 4, waveSpacingMm: 0.35, waveFloorLayers: 2, waveBuildUp: true, waveBuildLayers: 6, waveBuildLeadMm: lead, waveWallLoops: 2, waveWallSpeedMm: 1 }, over)), wasm).objects[0].layers;
        return wl.find(l => l.paths.some(pa => pa.wave)).paths.filter(pa => pa.wave || pa.waveLift > 0).map(pa => pa.waveLift > 0 ? 'cascade' : pa.waveWall ? 'walls' : 'wave').filter((k, i, a) => k !== a[i - 1]).join(' > '); };
      const full = order(20), leaf = order(20, { waveInfillLeaf: true }), half = order(10), none = order(20, { waveWallLoops: 0 });
      check('a cascade with a head start of the whole reach: ' + full + '; a lily pad too; with half of it no walls', full === 'wave > walls > cascade' && leaf === full && !/walls/.test(half) && /cascade > wave/.test(half) && none === 'wave > cascade', JSON.stringify([full, leaf, half, none])); }
    /* A HOLLOW WAVE, ITS FLOOR'S WALLS LAST (o.wavePostSolid, o.waveFloorFillFirst; the owner, 2026-12-27): no infill - the post solid up to the wave,
       the floor its fill and then its walls, over it walls alone */
    { const st = [], bx = (x0, y0, z0, x1, y1, z1) => { const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]; [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].forEach(f => quad(st, p[f[0]], p[f[1]], p[f[2]], p[f[3]])); };
      bx(-10, -12, 0, 0, 12, 7); bx(0, -12, 5, 20, 12, 7);
      const wl = SL.sliceObjects([{ name: 'hollow', soup: new Float32Array(st) }], SL.defaultsFor(0.4, { layerMm: 0.2, waveOverhangs: true, waveCap: true, waveTie: false, waveOutline: false, waveFloorLayers: 1, waveFloorPatterns: 'fishbone', waveFloorFillFirst: true, wavePostSolid: true, sparseDensity: 0, bottomShellLayers: 1, bottomShellThicknessMm: 0, topShellLayers: 0, topShellThicknessMm: 0 }), wasm).objects[0].layers;
      const w = wl.findIndex(l => l.paths.some(pa => pa.wave)), kinds = (l) => l.paths.map(pa => /wall/i.test(pa.feature) ? 'wall' : 'fill').filter((k, i, q) => k !== q[i - 1]).join(' > '), post = wl.slice(0, w).map(kinds), over = wl.slice(w + 2).map(kinds);
      check('a hollow wave: the post solid under it, the floor ' + kinds(wl[w + 1]) + ', over it ' + over.length + ' layers of walls alone', post.length > 20 && post.every(k => /fill/.test(k)) && kinds(wl[w + 1]) === 'fill > wall' && over.length >= 7 && over.every(k => k === 'wall'), JSON.stringify([post, kinds(wl[w + 1]), over])); }
    /* FISHBONE (the owner's sketch, 2026-12-24, against corners curling): a 24 x 30 lip growing along +Y - a spine up its middle, the ribs at 45
       degrees swept back, so at the two corners of the tip every line runs across the corner, none into it; layer on layer half a line along */
    { const s = 0.42, fb = (half) => SL.motifFill([[[0, 0], [24, 0], [24, 30], [0, 30]]], 'fishbone', s, 4, 0, [0, 0], 3 * s, [0, 0], half, 0, 12), A = fb(false), B = fb(true);
      const sg = []; A.forEach(pa => { for (let i = 1; i < pa.pts.length; i++) { const p = pa.pts[i - 1], q = pa.pts[i]; if (Math.hypot(q[0] - p[0], q[1] - p[1]) > 1) sg.push([p, q]); } });
      const spine = sg.filter(([p, q]) => Math.abs(p[0] - q[0]) < 1e-6), ribs = sg.filter(([p, q]) => Math.abs(p[0] - q[0]) > 1e-6), mx = ([p, q]) => (p[0] + q[0]) / 2, up = ([p, q]) => (q[1] - p[1]) / (q[0] - p[0]);
      const corner = ribs.filter(r => (r[0][1] + r[1][1]) / 2 > 24 && (mx(r) < 6 || mx(r) > 18)), over = ribs.some(([p, q]) => (p[0] - 12) * (q[0] - 12) < 0), first = (F) => Math.min(...F.flatMap(pa => pa.pts.filter(q => Math.abs(q[0]) < 1e-6).map(q => q[1])));
      check('fishbone: a spine of 3 lines up the middle, every rib back at 45 degrees from it - across the tip\'s corners - none laid over the spine, the next layer half a line along',
        spine.length === 3 && spine.every(l => Math.abs(mx(l) - 12) < 0.5) && ribs.every(l => Math.abs(up(l) - (mx(l) < 12 ? 1 : -1)) < 1e-6) && corner.length > 10 && !over && Math.abs(Math.abs(first(A) - first(B)) - s * Math.SQRT2 / 2) < 0.01,
        JSON.stringify([spine.length, ribs.length, corner.length, over, first(A), first(B)])); }
    /* ...OVER A WAVE they point the way it grows (the owner, 2026-12-22: "turned 90 degrees so they point where they're going on these waves"):
       a band out along +X from a post, two floors of chevron - every corner of every line on a row along the growth (y a whole leg apart), its point
       forward or back along it; and of wave scales - each ring's ends behind its middle */
    { const bx = (x0, y0, z0, x1, y1, z1, out) => { const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
        [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].forEach(f => quad(out, p[f[0]], p[f[1]], p[f[2]], p[f[3]])); };
      const soup = []; bx(-18, -20, 0, -12, 20, 6, soup); bx(-12, -20, 5, 18, 20, 6, soup);
      const floors = (pat) => SL.sliceObjects([{ name: 'band', soup: new Float32Array(soup) }], SL.defaultsFor(0.4, { layerMm: 0.2, waveOverhangs: true, waveCap: true, waveTie: false, waveOutline: false, waveFloorLayers: 2, waveFloorPattern: pat, patternSizeMm: 4 }), wasm)
        .objects[0].layers.map(L => L.paths.filter(pa => pa.motif)).filter(m => m.length);
      const cv = floors('chevron'), cols = cv.map(m => { const s = new Set(); m.forEach(pa => { for (let i = 1; i + 1 < pa.pts.length; i++) { const A = pa.pts[i - 1], B = pa.pts[i], C2 = pa.pts[i + 1];
        if (Math.abs((B[0] - A[0]) * (C2[1] - B[1]) - (B[1] - A[1]) * (C2[0] - B[0])) > 0.5 && B[0] > -8 && B[0] < 14 && Math.abs(B[1]) < 16) s.add(((((B[1] % 4) + 4.005) % 4)).toFixed(1)); } }); return [...s]; });
      /* (a listed floor that is the part's top points that way too: fishbone's spine lay across the lip on it, 2026-12-24) */
      { const st = []; bx(-18, -20, 0, -12, 20, 5.6, st); bx(-12, -20, 5, 18, 20, 5.6, st);
        const Ls = SL.sliceObjects([{ name: 'band', soup: new Float32Array(st) }], SL.defaultsFor(0.4, { layerMm: 0.2, waveOverhangs: true, waveCap: true, waveTie: false, waveOutline: false, waveFloorPatterns: 'fishbone, fishbone' }), wasm).objects[0].layers;
        const sp = Ls.map(L => { let ax = 0, ay = 0, hops = 0; L.paths.filter(pa => pa.motif).forEach(pa => { if (pa.glide) hops++; for (let i = 1; i < pa.pts.length; i++) { const dx = Math.abs(pa.pts[i][0] - pa.pts[i - 1][0]), dy = Math.abs(pa.pts[i][1] - pa.pts[i - 1][1]); if (dy < 1e-6 && dx > 15) ax++; if (dx < 1e-6 && dy > 15) ay++; } }); return [ax, ay, hops, L.paths.filter(pa => pa.motif).length]; }).filter(q => q[3]);
        check('over a wave: two fishbone floors, the second the top - each with its spine out along the growth, its ribs joined end to end or stepped over the spine without retracting',
          sp.length === 2 && sp.every(q => q[0] === 3 && q[1] === 0 && q[2] > 0.8 * q[3]), JSON.stringify(sp)); }
      const ws = floors('wavescales'); let fwd = 0, arcs = 0;
      (ws[0] || []).forEach(pa => { const P = pa.pts; if (P.length < 8) return; arcs++; const xs = P.map(q => q[0]), e0 = Math.min(P[0][0], P[P.length - 1][0]), e1 = Math.max(P[0][0], P[P.length - 1][0]); if (Math.max(...xs) - e1 > e0 - Math.min(...xs)) fwd++; });
      /* ...and laid wave by wave (the owner, 2026-12-22: not "jumping out to them and coming back to fill the gaps between"): the strokes' middles
         go out along the growth - none starts more than a scale and a half behind the furthest yet laid */
      let far = -Infinity, back = 0;
      (ws[0] || []).forEach(pa => { const x = pa.pts.reduce((m, q) => Math.min(m, q[0]), Infinity); back = Math.max(back, far - x); far = Math.max(far, pa.pts.reduce((m, q) => Math.max(m, q[0]), -Infinity)); });
      check('...the wave scales laid row by row out along the growth: no stroke reaches back more than a scale and a half behind the furthest laid', ws.length > 0 && back < 6.5, back.toFixed(2) + ' mm');
      /* ...and so are the other two (the owner, 2026-12-22: "make the other two follow the same outward order ... the bottom band is highly
         fragile to just the wrong touch"): over the band, chevron line by line, herringbone plank by plank - against nearest first */
      const reach = (m) => { let f = -Infinity, b = 0; m.filter(pa => pa.pts.every(q => q[0] > -11)).forEach(pa => { const xs = pa.pts.map(q => q[0]); b = Math.max(b, f - Math.min(...xs)); f = Math.max(f, Math.max(...xs)); }); return b; };
      const hb = floors('herringbone'), rc = cv.map(reach), rh = hb.map(reach);
      check('...chevron and herringbone laid out along the growth too: over the band no chevron stroke reaches back more than a leg and a line, no plank more than its own length and a band',
        cv.length === 2 && hb.length === 2 && Math.max(...rc) < 4.7 && Math.max(...rh) < 8.5, 'chevron ' + rc.map(v => v.toFixed(2)).join(', ') + ' mm; herringbone ' + rh.map(v => v.toFixed(2)).join(', ') + ' mm');
      /* WATCH BAND LINES (waveLinks; the owner's sketch, 2026-12-29): the band's fronts in pairs - a plain line a spacing short of the edge at
         both ends, then one stroke round it: a short wall out along the edge, the line across, a short wall back down the far edge */
      { const wsoup = []; bx(-6, -5, 0, -3, 5, 5.2, wsoup); bx(-3, -5, 5, 5, 5, 5.2, wsoup);
        const wopt = (on) => SL.defaultsFor(0.4, { layerMm: 0.2, waveOverhangs: true, waveCap: true, waveTie: false, waveOutline: false, waveFloorLayers: 0, waveSpacingMm: 0.35, waveLinks: on });
        const strands = (on) => SL.sliceObjects([{ name: 'band', soup: new Float32Array(wsoup) }], wopt(on), wasm).objects[0].layers.find(L => L.paths.some(pa => pa.wave)).paths.filter(pa => pa.wave && pa.pts.every(q => q[0] > -2.9));
        const off = strands(false), on = strands(true), staples = on.filter(pa => pa.pts.length === 4), plains = on.filter(pa => pa.pts.length === 2);
        const yEdge = Math.max(...off.map(pa => Math.abs(pa.pts[0][1])));
        const boxed = staples.every(st => { const x = st.pts[1][0], inner = plains.find(pl => Math.abs(pl.pts[0][0] - (x - 0.35)) < 0.01);      /* the plain line just inside it */
          return Math.abs(st.pts[2][0] - x) < 1e-6 && Math.abs(Math.abs(st.pts[1][1]) - yEdge) < 1e-6 && Math.abs(Math.abs(st.pts[2][1]) - yEdge) < 1e-6 && st.pts[0][0] < x - 0.3 && st.pts[3][0] < x - 0.3 &&
            Math.abs(st.pts[0][1] - st.pts[1][1]) < 1e-6 && Math.abs(st.pts[3][1] - st.pts[2][1]) < 1e-6 && inner && Math.abs(Math.abs(inner.pts[0][1]) - (yEdge - 0.35)) < 0.01 && Math.abs(Math.abs(inner.pts[1][1]) - (yEdge - 0.35)) < 0.01; });
        let alt = 0; for (let i = 1; i < on.length - 1; i++) if ((on[i].pts.length === 4) !== (on[i - 1].pts.length === 4)) alt++;
        check('watch band lines: a band\'s fronts in pairs - a plain line a spacing short of the edge at both ends, then one stroke round it (a wall out along the edge, the line, a wall back) - one after the other all the way out; off, every front a plain line to the edge',
          off.every(pa => pa.pts.length === 2) && staples.length >= 8 && Math.abs(staples.length - plains.length) <= 2 && boxed && alt >= on.length - 3 && on.length === off.length,
          on.length + ' strokes: ' + plains.length + ' plain, ' + staples.length + ' round them'); }
      check('over a wave that grows along +X: two chevron floors, each line\'s corners on rows along the growth a leg apart, and wave scales\' rings bowed the way the waves go',
        cv.length === 2 && cols.every(c => c.length === 1) && arcs > 50 && fwd / arcs > 0.75, JSON.stringify(cols) + ', ' + fwd + ' of ' + arcs + ' rings'); }
    check('the lists\' name for the scales', SL.patternLabel('wavescales') === 'wave scales' && SL.patternLabel('herringbone') === 'herringbone');
  }

  section('Cubic, adaptive cubic and honeycomb - against real Bambu slices (fixtures/slicer-cubic-, -adaptivecubic-, -honeycomb-reference.json, docs/SLICER.md)');
  {
    const fsx = require('fs');
    const OUT = JSON.parse(fsx.readFileSync(path.join(ROOT, 'fixtures', 'slicer-concentric-reference.json'), 'utf8')).shapes;
    const dseg = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0; return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
    const off = (q, paths) => { let d = Infinity; paths.forEach(p => { for (let i = 1; i < p.pts.length; i++) { const e = dseg(q, p.pts[i - 1], p.pts[i]); if (e < d) d = e; } }); return d; };
    const plen = p => { let l = 0; for (let i = 1; i < p.pts.length; i++) l += Math.hypot(p.pts[i][0] - p.pts[i - 1][0], p.pts[i][1] - p.pts[i - 1][1]); return l; };
    const opt = (pat) => SL.defaultsFor(0.4, { layerMm: 0.2, outerWallWidthMm: 0.42, innerWallWidthMm: 0.45, infillWidthMm: 0.45, topShellLayers: 5, bottomShellLayers: 3, minSparseAreaMm2: 0, sparsePattern: pat });
    const sparseOf = (ob, li) => ob.layers[li].paths.filter(p => p.feature === 'Sparse infill');
    const slices = {};
    /* a pattern against its reference: each shape sliced at the reference's own height */
    const against = (pat, file) => {
      const REF = JSON.parse(fsx.readFileSync(path.join(ROOT, 'fixtures', file), 'utf8')).layers, shapes = [...new Set(REF.map(r => r.shape))];
      const res = SL.sliceObjects(shapes.map(n => ({ name: n, soup: prism(OUT.find(sh => sh.name === n).outline, 0, REF.find(r => r.shape === n).tall * 0.2) })), opt(pat), wasm);
      slices[pat] = { res, shapes };
      let worst = 0, n = 0, len = 0;
      REF.forEach(r => { const mine = sparseOf(res.objects[shapes.indexOf(r.shape)], r.layer - 1);
        r.points.forEach(q => { worst = Math.max(worst, off(q, mine)); n++; });
        len = Math.max(len, Math.abs(mine.reduce((a, p) => a + plen(p), 0) / r.length - 1)); });
      return { worst, n, len, layers: [...new Set(REF.map(r => r.layer))].join(', ') };
    };
    const cu = against('cubic', 'slicer-cubic-reference.json');
    check('cubic, three shapes of three heights, layers ' + cu.layers + ': every point pinned on Bambu\'s lines lies on these (within 0.03 mm)', cu.worst < 0.03, cu.n + ' points, worst ' + cu.worst.toFixed(4));
    check('...the length laid within 25 % of Bambu\'s (the lines are the same; the joins along the walls differ)', cu.len < 0.25, (cu.len * 100).toFixed(1) + ' %');
    const sB = SL.spacingOf(0.45, 0.2);
    const fam = (paths) => { const m = {}; paths.forEach(p => { for (let i = 1; i < p.pts.length; i++) { const dx = p.pts[i][0] - p.pts[i - 1][0], dy = p.pts[i][1] - p.pts[i - 1][1], l = Math.hypot(dx, dy); if (l < 3) continue;
      const a = ((Math.round(Math.atan2(dy, dx) * 180 / Math.PI) % 180) + 180) % 180; m[a] = (m[a] || 0) + l; } }); return m; };
    const sqC = slices.cubic.res.objects[slices.cubic.shapes.indexOf('square')], fc = fam(sparseOf(sqC, 19));
    check('its three families lie at 45, 105 and 165 degrees', fc[45] > 20 && fc[105] > 20 && fc[165] > 20, JSON.stringify(Object.keys(fc)));
    const at4 = SL.cubicAt([0, 0], Math.PI / 4, 0.8), at5 = SL.cubicAt([0, 0], Math.PI / 4, 1.0);
    check('...each slides the layer height over sqrt 2 a layer (0.1414), the middle family against the other two; all three through the centre at the plate',
          at4.every((d, k) => Math.abs((at5[k] - d) - [-1, 1, -1][k] * 0.2 / Math.SQRT2) < 1e-9) && SL.cubicAt([0, 0], Math.PI / 4, 0).every(d => Math.abs(d) < 1e-12), at4.map(f4).join(' '));
    const ac = against('adaptivecubic', 'slicer-adaptivecubic-reference.json');
    check('adaptive cubic, three shapes of three heights, layers ' + ac.layers + ': every point pinned on Bambu\'s lines lies on these (within 0.06 mm)', ac.worst < 0.06, ac.n + ' points, worst ' + ac.worst.toFixed(4));
    check('...the length laid within 35 % of Bambu\'s (few lines a layer, so the joins along the walls are a large share)', ac.len < 0.35, (ac.len * 100).toFixed(1) + ' %');
    const fa = fam(sparseOf(slices.adaptivecubic.res.objects[slices.adaptivecubic.shapes.indexOf('pentagon')], 49));
    check('its three families lie at 0, 60 and 120 degrees', fa[60] > 10 && fa[120] > 10, JSON.stringify(Object.keys(fa)));
    const box = [0, 0, 0, 20, 0, 0, 20, 30, 0, 0, 30, 0, 0, 0, 40, 20, 0, 40, 20, 30, 40, 0, 30, 40], lat = SL.adaptiveCubicLattice(box, 9);
    const mid = lat.at(20).map((d, k) => d - (-10 * Math.sin(k * Math.PI / 3) + 15 * Math.cos(k * Math.PI / 3)));
    check('its lattice: lines 11.023 apart (cubes 9 on edge: 3 x 0.45 / 15 %), all three through the middle of the object\'s box at half its height',
          Math.abs(lat.pitch - 11.0227) < 1e-3 && mid.every(d => Math.abs(d) < 1e-9), f4(lat.pitch) + ' ' + mid.map(d => d.toExponential(0)).join(' '));
    const hc = against('honeycomb', 'slicer-honeycomb-reference.json');
    check('honeycomb, three shapes, layers ' + hc.layers + ' (the three directions, twice round): every point pinned on Bambu\'s lines lies on these (within 0.02 mm)', hc.worst < 0.02, hc.n + ' points, worst ' + hc.worst.toFixed(4));
    check('...the length laid within 15 % of Bambu\'s', hc.len < 0.15, (hc.len * 100).toFixed(1) + ' %');
    const sqH = slices.honeycomb.res.objects[slices.honeycomb.shapes.indexOf('square')];
    const main = (li) => { const m = fam2(sparseOf(sqH, li)); return +Object.keys(m).sort((a, b) => m[b] - m[a])[0]; };
    function fam2(paths) { const m = {}; paths.forEach(p => { for (let i = 1; i < p.pts.length; i++) { const dx = p.pts[i][0] - p.pts[i - 1][0], dy = p.pts[i][1] - p.pts[i - 1][1], l = Math.hypot(dx, dy); if (l < 1.5) continue;
      const a = ((Math.round(Math.atan2(dy, dx) * 180 / Math.PI) % 180) + 180) % 180; m[a] = (m[a] || 0) + l; } }); return m; }
    check('its zigzags run along 135 degrees on layer 4, 75 on layer 5, 15 on layer 6, and round again', [3, 4, 5, 6, 7, 8].map(main).join(' ') === '135 75 15 135 75 15', [3, 4, 5, 6, 7, 8].map(main).join(' '));
    const W = sB / 0.15, aH = 2 * W / Math.sqrt(3), longest = Math.max(...sparseOf(sqH, 3).flatMap(p => p.pts.slice(1).map((q, i) => { const dx = q[0] - p.pts[i][0], dy = q[1] - p.pts[i][1]; return Math.abs(dx + dy) < 1e-6 ? Math.hypot(dx, dy) : 0; })));
    check('the hexagons: 5.427 across the flats (two spacings over the density), a side 3.133; a doubled wall\'s stroke the side and a bit (3.368: half a spacing off the true edge at each end)',
          Math.abs(2 * W - 5.4277) < 1e-3 && Math.abs(longest - (aH + sB / Math.sqrt(3))) < 1e-3, f4(2 * W) + ' ' + f4(aH) + ' ' + f4(longest));
    check('every line of all three inside the walls', ['cubic', 'adaptivecubic', 'honeycomb'].every(pt => slices[pt].res.objects.every((ob, k) => [5, 20, 60].every(li =>
          sparseOf(ob, li).every(p => p.pts.every(q => SL.inside([OUT.find(sh => sh.name === slices[pt].shapes[k]).outline], q[0], q[1])))))));
    check('the lists\' name for adaptive cubic', SL.patternLabel('adaptivecubic') === 'adaptive cubic' && SL.patternLabel('cubic') === 'cubic' && SL.patternLabel('honeycomb') === 'honeycomb');
  }

  section('Lightning - trees that hold the roofs up, against the measures of a real Bambu slice (fixtures/slicer-lightning-reference.json, docs/SLICER.md "Lightning")');
  {
    const fsx = require('fs');
    const OUT = JSON.parse(fsx.readFileSync(path.join(ROOT, 'fixtures', 'slicer-concentric-reference.json'), 'utf8')).shapes;
    const REF = JSON.parse(fsx.readFileSync(path.join(ROOT, 'fixtures', 'slicer-lightning-reference.json'), 'utf8')).shapes;
    const plen = p => { let l = 0; for (let i = 1; i < p.pts.length; i++) l += Math.hypot(p.pts[i][0] - p.pts[i - 1][0], p.pts[i][1] - p.pts[i - 1][1]); return l; };
    const o = SL.defaultsFor(0.4, { layerMm: 0.2, outerWallWidthMm: 0.42, innerWallWidthMm: 0.45, infillWidthMm: 0.45, topShellLayers: 5, bottomShellLayers: 3, minSparseAreaMm2: 0, sparsePattern: 'lightning' });
    const res = SL.sliceObjects(REF.map(r => ({ name: r.name, soup: prism(OUT.find(sh => sh.name === r.name).outline, 0, r.tall * 0.2) })), o, wasm);
    const sp = (ob, li) => ob.layers[li].paths.filter(p => p.feature === 'Sparse infill'), lay = (ob, li) => sp(ob, li).reduce((a, p) => a + plen(p), 0);
    const dens = REF.map((r, k) => lay(res.objects[k], r.lastSparseLayer - 1) / r.areaInsideWalls), densRef = REF.map(r => r.lengthUnderTop[0][1] / r.areaInsideWalls);
    check('under the top shell the web of branches and ties: 0.25 - 0.40 mm of line a mm2 inside the walls on all seven shapes (Bambu\'s trees: 0.26 - 0.27)',
          dens.every(d => d > 0.25 && d < 0.40) && densRef.every(d => d > 0.25 && d < 0.275), dens.map(d => d.toFixed(3)).join(' ') + ' | ' + densRef.map(d => d.toFixed(3)).join(' '));
    const tot = REF.map((r, k) => { let t = 0; for (let li = 3; li < r.lastSparseLayer; li++) t += lay(res.objects[k], li); return t / r.totalLength; });
    check('the whole object\'s sparse infill, the ribs on the floor with it, is about Bambu\'s: 0.6 - 1.1 x on each shape',
          tot.every(t => t > 0.6 && t < 1.1), tot.map(t => t.toFixed(2)).join(' '));
    const at20 = REF.map((r, k) => lay(res.objects[k], r.lastSparseLayer - 21) / Math.max(1, r.lengthUnderTop[3][1]));
    check('...and 20 layers under the top, 0.3 - 0.9 x Bambu\'s on each', at20.every(t => t > 0.3 && t < 0.9), at20.map(t => t.toFixed(2)).join(' '));
    const firsts = REF.map((r, k) => { for (let li = 20; li < r.lastSparseLayer; li++) if (lay(res.objects[k], li) > 0.5) return li + 1; return 0; });
    check('nothing is laid between the ribs and the trees: the trees\' first branch is where Bambu\'s is, within 40 layers on every shape (Bambu\'s: layer ' + REF.map(r => r.firstLayerWithInfill).join(', ') + ')',
          firsts.every((f, k) => Math.abs(f - REF[k].firstLayerWithInfill) <= 40), firsts.join(', '));
    /* BOTH SURFACES (the owner, 2026-12-28: "a Lightning that would serve both surfaces"): ribs on the floor - the first sparse layer, over the
       bottom shell - a web as dense as the one under the top, thinner every layer and gone 2 mm up */
    const ribs = REF.map((r, k) => [lay(res.objects[k], 3) / r.areaInsideWalls, lay(res.objects[k], 8) / Math.max(1, lay(res.objects[k], 3)), lay(res.objects[k], 3 + 11)]);
    check('ribs on the floor: the first sparse layer a web (0.25 - 0.40 mm a mm2), under 60 % of it 1 mm up, nothing 2.2 mm up, on every shape',
          ribs.every(v => v[0] > 0.25 && v[0] < 0.40 && v[1] < 0.6 && v[2] < 0.5), ribs.map(v => v[0].toFixed(3) + ' ' + v[1].toFixed(2) + ' ' + v[2].toFixed(0)).join(' | '));
    /* THE TREES (the owner, 2026-12-28: "a better functioning Lightning infill"; until then combs - fins side by side along the infill direction) */
    const dseg = (q, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy, u = l2 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l2)) : 0; return Math.hypot(q[0] - a[0] - dx * u, q[1] - a[1] - dy * u); };
    const toPaths = (q, ps) => { let d = Infinity; ps.forEach(p => { for (let i = 1; i < p.pts.length; i++) d = Math.min(d, dseg(q, p.pts[i - 1], p.pts[i])); }); return d; };
    const toLoop = (q, pl) => { let d = Infinity; for (let i = 0; i < pl.length; i++) d = Math.min(d, dseg(q, pl[i], pl[(i + 1) % pl.length])); return d; };
    const walls = (ob, li) => ob.layers[li].paths.filter(p => /wall/i.test(p.feature));
    const sqK = REF.findIndex(r => r.name === 'square'), sq = res.objects[sqK], rs = REF[sqK], topLi = rs.lastSparseLayer - 1;
    {
      /* every stroke starts on the wall or on a stroke laid before it; the strokes go every way, not one */
      const ps = sp(sq, topLi), wl = walls(sq, topLi); let rooted = 0, onWall = 0; const dirs = new Set();
      ps.forEach((p, k) => { const dw = Math.min(...wl.map(w => toLoop(p.pts[0], w.pts))), dp = toPaths(p.pts[0], ps.slice(0, k)); if (dw < 0.6) onWall++; if (dw < 0.6 || dp < 1e-6) rooted++;
        for (let i = 1; i < p.pts.length; i++) if (Math.hypot(p.pts[i][0] - p.pts[i - 1][0], p.pts[i][1] - p.pts[i - 1][1]) > 1) dirs.add(Math.round((((Math.atan2(p.pts[i][1] - p.pts[i - 1][1], p.pts[i][0] - p.pts[i - 1][0]) * 180 / Math.PI) % 180) + 180) % 180 / 30)); });
      check('trees: under the square\'s top every stroke starts on the wall or on a stroke already laid - branches off trunks, fewer feet than strokes - and they run every way',
            ps.length > 10 && rooted === ps.length && onWall > 2 && onWall < ps.length && dirs.size >= 4, ps.length + ' strokes, ' + onWall + ' from the wall, ' + dirs.size + ' of 6 directions');
      /* nowhere under the top is further from a branch or the wall than a comb's lines left it, but for a few places a little further */
      const w0 = walls(sq, topLi).reduce((a, w) => (Math.abs(w.pts.reduce((s, q, i2) => { const n2 = w.pts[(i2 + 1) % w.pts.length]; return s + q[0] * n2[1] - n2[0] * q[1]; }, 0)) < Math.abs(a.pts.reduce((s, q, i2) => { const n2 = a.pts[(i2 + 1) % a.pts.length]; return s + q[0] * n2[1] - n2[0] * q[1]; }, 0)) ? w : a));
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; w0.pts.forEach(q => { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); });
      const ds = []; for (let x = x0; x <= x1; x += 0.3) for (let y = y0; y <= y1; y += 0.3) ds.push(Math.min(toLoop([x, y], w0.pts), toPaths([x, y], ps)));
      ds.sort((a, b) => a - b);
      check('...and the top is held: the widest place between branches and walls under it is under 5 mm across, 95 % of it under 3.6 (a comb\'s lines: 3.8 apart)',
            2 * ds[ds.length - 1] < 5 && 2 * ds[Math.floor(ds.length * 0.95)] < 3.6, (2 * ds[ds.length - 1]).toFixed(2) + ' / ' + (2 * ds[Math.floor(ds.length * 0.95)]).toFixed(2) + ' mm');
      /* every branch lies on the one below: a tip a layer height out at most, a joint moved half of one, a twig too short to print left out */
      /* (the last of a twig, under 0.7 mm, has the wall or its joint under its foot and nothing under its tip: as the combs' stubs had) */
      let worst = 0, n = 0;
      for (let li = topLi - 40; li <= topLi; li++) { const below = sp(sq, li - 1), wl2 = walls(sq, li - 1); sp(sq, li).filter(p => plen(p) > 0.7).forEach(p => p.pts.forEach(q => { n++; worst = Math.max(worst, Math.min(toPaths(q, below), ...wl2.map(w => toLoop(q, w.pts)))); })); }
      check('every branch lies on the one below it: no point of a stroke further than a layer height and a line\'s width from the layer under it, 40 layers down', n > 500 && worst < 0.2 + 0.45 + 0.15, worst.toFixed(3) + ' mm over ' + n + ' points');
      const lens = [topLi, topLi - 10, topLi - 20, topLi - 40].map(li => lay(sq, li));
      check('...and thins out going down: less on every tenth layer (the top one with its ties)', lens[0] > lens[1] && lens[1] > lens[2] && lens[2] > lens[3], lens.map(l => l.toFixed(0)).join(' > '));
    }
    /* walls that lean: a 30 mm cone frustum (wider at the foot) and one upside down - the trees keep inside the walls and on them */
    {
      const ring = (r, z, n) => Array.from({ length: n }, (_, k) => [r * Math.cos(2 * Math.PI * k / n), r * Math.sin(2 * Math.PI * k / n), z]);
      const frustum = (r0, r1, H) => { const a = ring(r0, 0, 48), b = ring(r1, H, 48), out = [];
        for (let k = 0; k < 48; k++) { const k2 = (k + 1) % 48; quad(out, a[k], a[k2], b[k2], b[k]); out.push(0, 0, 0, ...a[k2], ...a[k]); out.push(0, 0, H, ...b[k], ...b[k2]); } return out; };
      [['wider at the foot', 18, 10], ['wider at the top', 10, 18]].forEach(([nm, r0, r1]) => {
        const ob = SL.sliceObjects([{ name: 'cone', soup: frustum(r0, r1, 30) }], o, wasm).objects[0]; let outside = 0, n = 0, laid = 0, worst = 0;
        ob.layers.forEach((L, li) => { const z = (li + 0.5) * 0.2, rIn = r0 + (r1 - r0) * z / 30 - 0.5, s = sp(ob, li), below = li ? sp(ob, li - 1) : [];
          s.forEach(p => { laid += plen(p); p.pts.forEach(q => { n++; if (Math.hypot(q[0], q[1]) > rIn + 0.15) outside++; if (below.length) worst = Math.max(worst, Math.min(toPaths(q, below), Math.abs(Math.hypot(q[0], q[1]) - rIn))); }); }); });
        check('a cone ' + nm + ': branches under its top, every point of them inside the walls', laid > 100 && n > 200 && outside === 0, laid.toFixed(0) + ' mm, ' + n + ' points, ' + outside + ' outside');
      });
    }
    /* a roof in the middle of a part: a 40 x 40 block with a 20 x 20 x 10 pocket in its top - the pocket's floor is a roof too */
    const pocket = prism(rect0(0, 40, 0, 40), 0, 20).concat(prism(rect0(0, 40, 0, 10), 20, 30), prism(rect0(0, 40, 30, 40), 20, 30), prism(rect0(0, 10, 10, 30), 20, 30), prism(rect0(30, 40, 10, 30), 20, 30));
    const rp = SL.sliceObjects([{ name: 'pocket', soup: pocket }], o, wasm).objects[0], mid = (li) => sp(rp, li).filter(p => { for (let s = 1; s < p.pts.length; s++) { const a = p.pts[s - 1], b = p.pts[s];      /* does the stroke pass through the middle 12 x 12? */
      for (let t = 0; t <= 1; t += 0.01) { const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t; if (x > 14 && x < 26 && y > 14 && y < 26) return true; } } return false; }).length;
    check('a pocket\'s floor inside a part is a roof too: branches under it (layer 95), none there higher up beside the pocket (layer 120)', mid(94) > 2 && mid(119) === 0 && sp(rp, 119).length > 0, mid(94) + ' / ' + mid(119));
    check('the lists\' name', SL.patternLabel('lightning') === 'lightning');
  }

  /* THE GRID RUNS WALL TO WALL (the owner, 2026-12-13, the elephant foot blocks on the 0.2 nozzle: "the layer, following the infill pattern,
     stopping just at the side of the inner-outer wall"): the .00 block where it stood (54 - 74 x 67 - 87 on the A1 mini's plate), 0.1 mm layers,
     four walls - the plate's lattice met its right wall in V points, half diamonds 1.47 mm deep open against it. With sparseWallRuns (every NSO
     print's) the line ends run on along the infill's own outline: the pockets closed, by sparse infill itself, nothing past the infill's old edge */
  {
    section('The grid runs wall to wall (sparseWallRuns)');
    const blk = prism(rect(54, 74, 67, 87), 0, 5);
    const run = on => SL.sliceObjects([{ name: 'ef', soup: blk }], SL.defaultsFor(0.2, { layerMm: 0.1, firstLayerMm: 0.1, wallLoops: 4, sparseDensity: 0.15, sparsePattern: 'grid', emitGcode: false, sparseWallRuns: on }), wasm).objects[0];
    const segsOf = L => { const out = []; L.paths.filter(p => p.feature === 'Sparse infill').forEach(p => { for (let k = 0; k + 1 < p.pts.length; k++) out.push([p.pts[k], p.pts[k + 1]]); }); return out; };
    const dseg = (q, s2) => { const [a, b] = s2, vx = b[0] - a[0], vy = b[1] - a[1], l2 = vx * vx + vy * vy; let t = l2 ? ((q[0] - a[0]) * vx + (q[1] - a[1]) * vy) / l2 : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(a[0] + t * vx - q[0], a[1] + t * vy - q[1]); };
    const sides = L => { const sg = segsOf(L), pts = sg.flat(); let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      pts.forEach(q => { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); });
      const worst = (f) => { let w = 0; for (let i = 0; i < 200; i++) { const q = f((i + 0.5) / 200); w = Math.max(w, Math.min(...sg.map(s2 => dseg(q, s2)))); } return w; };
      return { box: [x0, x1, y0, y1], L: worst(t => [x0, y0 + (y1 - y0) * t]), R: worst(t => [x1, y0 + (y1 - y0) * t]), F: worst(t => [x0 + (x1 - x0) * t, y0]), B: worst(t => [x0 + (x1 - x0) * t, y1]) }; };
    const off = run(false), on = run(true), li = 30;
    const a0 = sides(off.layers[li]), a1 = sides(on.layers[li]), f2 = v => v.toFixed(2);
    check('off (Studio\'s joins), the right side\'s pockets reach ' + f2(a0.R) + ' mm from the wall; on, ' + f2(a1.R) + ' - and no side deeper than ' + f2(Math.max(a1.L, a1.R, a1.F, a1.B)) + ' (off: ' + f2(Math.max(a0.L, a0.R, a0.F, a0.B)) + ')',
      a0.R > 1.3 && a1.R < 0.3 && Math.max(a1.L, a1.R, a1.F, a1.B) < 1.3, JSON.stringify([a0, a1]));
    const feats = L => [...new Set(L.paths.map(p => p.feature))].sort().join(',');
    check('...the runs are the sparse infill\'s own (no gap infill added), inside its old edge to the micron (' + a1.box.map(f2) + ' / ' + a0.box.map(f2) + ')',
      feats(on.layers[li]) === feats(off.layers[li]) && !/Gap/.test(feats(on.layers[li])) && a1.box.every((v, k) => Math.abs(v - a0.box[k]) < 1e-3));
    const lenOf = L => segsOf(L).reduce((t, s2) => t + Math.hypot(s2[1][0] - s2[0][0], s2[1][1] - s2[0][1]), 0), pathsOf = L => L.paths.filter(p => p.feature === 'Sparse infill').length;
    check('...and the layer one line wall to wall (' + pathsOf(on.layers[li]) + ' path, ' + pathsOf(off.layers[li]) + ' off), ' + Math.round(lenOf(on.layers[li])) + ' mm of it (' + Math.round(lenOf(off.layers[li])) + ' off)',
      pathsOf(on.layers[li]) <= pathsOf(off.layers[li]) && lenOf(on.layers[li]) < lenOf(off.layers[li]) * 1.25);
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });

function zMinOf(s) { let m = Infinity; for (let i = 2; i < s.length; i += 3) if (s[i] < m) m = s[i]; return m; }
function zMaxOf(s) { let m = -Infinity; for (let i = 2; i < s.length; i += 3) if (s[i] > m) m = s[i]; return m; }
