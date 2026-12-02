/* tools/print-planner/seam-check.js - the print:seam gate: the Print card's Seam rows as the planner prints them
   (docs/PRINT-PLANNER.md "Scarf joints", "Smoothed speed changes"; nso_slicer.js placeSeam / loopIsHole).
   A cylinder and a box sliced on the A1 mini template; the scarf joint, the smart scarf, the wipe speed, the seam positions and the eased
   speed change read back out of the G-code. Node only. */
'use strict';
const path = require('path');
const L = require('./lib.js');
const ROOT = path.join(__dirname, '..', '..');
const SL = require(path.join(ROOT, 'nso_slicer.js'));
const PL = require(path.join(ROOT, 'nso-print-planner.js'));
const fs = require('fs');
global.NSO_Paint = require(path.join(ROOT, 'nso_paint.js'));
global.NSO_PaintSegment = require(path.join(ROOT, 'nso_paint_segment.js'));

let pass = 0, fail = 0;
function check(label, ok, detail) {
  if (ok) { pass++; console.log('  ok    ' + label); } else { fail++; console.log('  FAIL  ' + label + (detail ? '\n        ' + detail : '')); }
}
function section(t) { console.log('\n== ' + t); }

/** A prism of n sides round (cx, cy), radius r, height h: a cylinder at 96 sides, a box at 4. hole: a concentric hole of that radius. */
function prism(r, h, n, cx, cy, hole) {
  const s = [], ring = (rr, i) => [cx + rr * Math.cos(2 * Math.PI * i / n + Math.PI / n), cy + rr * Math.sin(2 * Math.PI * i / n + Math.PI / n)];
  const quad = (a, b, c, d) => { s.push(...a, ...b, ...c, ...a, ...c, ...d); };
  for (let i = 0; i < n; i++) {
    const p = ring(r, i), q = ring(r, i + 1);
    quad([p[0], p[1], 0], [q[0], q[1], 0], [q[0], q[1], h], [p[0], p[1], h]);
    if (hole) {
      const a = ring(hole, i), b = ring(hole, i + 1);
      quad([b[0], b[1], 0], [a[0], a[1], 0], [a[0], a[1], h], [b[0], b[1], h]);
      quad([a[0], a[1], 0], [b[0], b[1], 0], [q[0], q[1], 0], [p[0], p[1], 0]);
      quad([p[0], p[1], h], [q[0], q[1], h], [b[0], b[1], h], [a[0], a[1], h]);
    } else {
      s.push(cx, cy, 0, q[0], q[1], 0, p[0], p[1], 0, cx, cy, h, p[0], p[1], h, q[0], q[1], h);
    }
  }
  return new Float32Array(s);
}

let kernel = null;
async function planOf(tpl, over, soup) {
  const cfg = Object.assign({}, tpl, over);
  const e = PL.engineOptions(cfg);
  const res = SL.sliceObjects([{ name: 'p', soup, key: 1, role: 'part' }], SL.defaultsFor(e.nozzleMm, Object.assign({ emitGcode: false }, e.over)), kernel || (kernel = await SL.loadKernel()));
  const P = PL.plan(res, { config: cfg, printer: L.printer('a1mini-0.4') });
  return { P, res };
}
/** The wall paths of one layer (Z_HEIGHT z) of a G-code: [{ feature, lines }] in order. */
function layerWalls(gcode, z) {
  const ls = gcode.split('\n'), out = [];
  let i = ls.findIndex(l => l === '; Z_HEIGHT: ' + z);
  let cur = null;
  for (i++; i < ls.length && !/^; CHANGE_LAYER/.test(ls[i]); i++) {
    const m = /^; FEATURE: (.*)$/.exec(ls[i]);
    if (m) { cur = { feature: m[1], lines: [] }; out.push(cur); continue; }
    if (cur) cur.lines.push(ls[i]);
  }
  return out;
}
const zMoves = lines => lines.filter(l => /^G1 .*Z[\d.]/.test(l) && / E[\d.]/.test(l));

async function main() {
  const tpl = await L.a1Template();
  const CYL = prism(10, 3, 96, 90, 90), BOX = prism(10, 3, 4, 90, 90), TUBE = prism(10, 3, 96, 90, 90, 5);
  const SCARF = { override_filament_scarf_seam_setting: '1', seam_slope_type: 'external' };

  section('1. Untouched: the template has no scarf joint - the walls stay on their layer');
  const base = await planOf(tpl, {}, CYL);
  check('the plan is made', base.P.ok, base.P.reason);
  const w0 = layerWalls(base.P.gcode, 1).filter(p => /wall/.test(p.feature));
  check('no wall move leaves the layer\'s height', w0.every(p => zMoves(p.lines).length === 0), w0.map(p => zMoves(p.lines).length).join(','));
  check('settingsFrom: the template\'s scarf is the filament\'s none, smart at 155, 10 steps', (() => {
    const S = PL.settingsFrom(tpl); return S.scarf.type === 'none' && S.scarf.conditional && S.scarf.angle === 155 && S.scarf.steps === 10;
  })());

  section('2. The scarf joint on a cylinder (override, Contour)');
  const sc = await planOf(tpl, SCARF, CYL);
  const ow = layerWalls(sc.P.gcode, 1).filter(p => p.feature === 'Outer wall')[0];
  const zl = ow.lines.slice(0, ow.lines.findIndex(l => l === '; WIPE_START')).filter(l => /^G1 Z[\d.]+$/.test(l) || (/ Z[\d.]/.test(l) && / E[\d.]/.test(l)));
  const zs = zl.map(l => +/Z([\d.]+)/.exec(l)[1]);
  check('the outer wall starts low: 10 % of the 0.2 layer over the layer below (Z 0.82 on the 1.0 layer)', Math.abs(zs[0] - 0.82) < 1e-6, zl.slice(0, 2).join(' | '));
  check('...and climbs to the layer\'s height, never going down', zs.every((z, i) => !i || z >= zs[i - 1] - 1e-9) && Math.abs(zs[zs.length - 1] - 1) < 1e-6, zs.join(','));
  const ext = ow.lines.filter(l => /^G1 X.* E[\d.]/.test(l)), e = ext.map(l => +/E([\d.]+)/.exec(l)[1]);
  const xy = ext.map(l => [+/X([-\d.]+)/.exec(l)[1], +/Y([-\d.]+)/.exec(l)[1]]);
  let len = 0, prev = null;
  const lenAt = xy.map(p => { if (prev) len += Math.hypot(p[0] - prev[0], p[1] - prev[1]); prev = p; return len; });
  /* every point of the loop gets one layer in all: the plastic laid / the length round equals a plain loop's per mm */
  const loopLen = 2 * Math.PI * (10 - 0.21) * Math.cos(Math.PI / 96);
  const plain = layerWalls(base.P.gcode, 1).filter(p => p.feature === 'Outer wall')[0].lines.filter(l => /^G1 X.* E[\d.]/.test(l)).reduce((a, l) => a + +/E([\d.]+)/.exec(l)[1], 0);
  const scarfE = e.reduce((a, b) => a + b, 0);
  check('the loop runs on over its slope (~10 mm past one turn) and lays one loop of plastic in all (within 3 % of the plain loop with its seam gap)',
    len > loopLen + 8 && len < loopLen + 12 && Math.abs(scarfE - plain) / plain < 0.03, 'length ' + len.toFixed(2) + ' (loop ' + loopLen.toFixed(2) + '), E ' + scarfE.toFixed(4) + ' vs ' + plain.toFixed(4));
  check('...its closing pass lays less and less, down to nearly nothing', e[e.length - 1] < 0.2 * e[Math.floor(e.length / 2)], e.slice(-3).join(','));
  check('the inner wall gets one too (Scarf joint for inner walls on)', zMoves(layerWalls(sc.P.gcode, 1).filter(p => p.feature === 'Inner wall')[0].lines).length > 0);
  const noInner = await planOf(tpl, Object.assign({ seam_slope_inner_walls: '0' }, SCARF), CYL);
  check('...and none with it off', zMoves(layerWalls(noInner.P.gcode, 1).filter(p => p.feature === 'Inner wall')[0].lines).length === 0);
  const first = layerWalls(sc.P.gcode, 0.2).filter(p => /wall/.test(p.feature));
  check('none on the first layer (nothing under it to start low over)', first.every(p => zMoves(p.lines).length === 0));
  const steps = await planOf(tpl, Object.assign({ seam_slope_steps: '4' }, SCARF), CYL);
  const owS = layerWalls(steps.P.gcode, 1).filter(p => p.feature === 'Outer wall')[0].lines;
  check('Scarf steps 4: the slope is laid in 4 steps or more moves (each step its own flow)', zMoves(owS).length >= 4, zMoves(owS).length + ' moves');
  const ent = await planOf(tpl, Object.assign({ seam_slope_entire_loop: '1' }, SCARF), CYL);
  const owE = layerWalls(ent.P.gcode, 1).filter(p => p.feature === 'Outer wall')[0].lines;
  check('Scarf around entire wall: the slope climbs the whole way round (~all of a turn\'s moves carry Z)', zMoves(owE).length > 80, zMoves(owE).length + ' moves with Z');
  check('a scarfed loop wipes on round itself (WIPE_START after it)', /; WIPE_START/.test(sc.P.gcode));

  section('3. Smart scarf: corners hide a seam');
  const box = await planOf(tpl, SCARF, BOX);
  check('a box with smart scarf on: no scarf (its corners are 90°, under the 155° threshold)',
    layerWalls(box.P.gcode, 1).filter(p => /wall/.test(p.feature)).every(p => zMoves(p.lines).length === 0));
  const boxAll = await planOf(tpl, Object.assign({ seam_slope_conditional: '0' }, SCARF), BOX);
  check('...smart scarf off: the box gets it too', zMoves(layerWalls(boxAll.P.gcode, 1).filter(p => p.feature === 'Outer wall')[0].lines).length > 0);
  const boxLow = await planOf(tpl, Object.assign({ scarf_angle_threshold: '80' }, SCARF), BOX);
  check('...or with the threshold under its corners (80°)', zMoves(layerWalls(boxLow.P.gcode, 1).filter(p => p.feature === 'Outer wall')[0].lines).length > 0);

  section('4. Contour or Contour and hole');
  const tube = await planOf(tpl, SCARF, TUBE);
  const holeLoops = sc => {
    const lay = sc.res.objects[0].layers[4];
    return lay.paths.filter(p => p.closed && /wall/.test(p.feature)).map(p => !!p.hole);
  };
  const hs = holeLoops(tube);
  check('the slicer marks the loops round the hole (path.hole), not the outside ones', hs.some(h => h) && hs.some(h => !h), JSON.stringify(hs));
  /* a scarfed loop begins with its own drop to the slope's start (Z 0.82 on the 1.0 layer): count those on the layer */
  const scarfStarts = g => [].concat(...layerWalls(g, 1).filter(p => /wall/.test(p.feature)).map(p => p.lines)).filter(l => l === 'G1 Z.82').length;
  const tubeAll = await planOf(tpl, Object.assign({}, SCARF, { seam_slope_type: 'all' }), TUBE);
  check('Contour: only the two loops round the outside; Contour and hole: all four', scarfStarts(tube.P.gcode) === 2 && scarfStarts(tubeAll.P.gcode) === 4,
    scarfStarts(tube.P.gcode) + ' / ' + scarfStarts(tubeAll.P.gcode));
  const fil = await planOf(tpl, { filament_scarf_seam_type: ['all'] }, TUBE);
  check('Override off: the filament\'s own scarf (filament_scarf_seam_type all) is used', scarfStarts(fil.P.gcode) === 4, String(scarfStarts(fil.P.gcode)));

  section('5. Wipe speed');
  const wipeF = g => { const ls = g.split('\n'); const i = ls.indexOf('; WIPE_START'); return +/F([\d.]+)/.exec(ls[i + 1])[1]; };
  const role = wipeF(base.P.gcode), byPct = await planOf(tpl, { role_base_wipe_speed: '0', wipe_speed: '50%' }, CYL);
  const S = PL.settingsFrom(tpl);
  check('role-based off: the wipe at Wipe speed, 50 % of the travel speed', Math.abs(wipeF(byPct.P.gcode) - 0.5 * S.speed.travel * 60) < 0.01, wipeF(byPct.P.gcode) + ' vs role-based ' + role);

  section('6. Seam position');
  const startOf = g => { const w = layerWalls(g, 2).filter(p => p.feature === 'Outer wall')[0]; const l = w.lines.find(x => /^G1 X/.test(x)); return [+/X([-\d.]+)/.exec(l)[1], +/Y([-\d.]+)/.exec(l)[1]]; };
  const back = await planOf(tpl, { seam_position: 'back' }, CYL);
  const bp = startOf(back.P.gcode);
  check('Back: the cylinder\'s outer wall starts at its rear (Y near the top of the circle)', bp[1] > 90 + 9.5, bp.join(','));
  const rnd = await planOf(tpl, { seam_position: 'random' }, CYL);
  const starts = [1.4, 1.6, 1.8, 2].map(z => { const w = layerWalls(rnd.P.gcode, z).filter(p => p.feature === 'Outer wall')[0]; return w.lines.find(x => /^G1 X/.test(x)); });
  check('Random: the outer wall starts somewhere else on the next layers', new Set(starts).size >= 3, starts.join(' | '));

  section('7. Smoothed speed changes (the coupon plate: walls cut by overhangs)');
  const pa = await L.plateA(tpl);
  const fChanges = cfg => {
    const P = PL.plan(pa.res, { config: Object.assign({}, tpl, cfg), printer: L.printer('a1mini-0.4') });
    const ls = P.gcode.split('\n'); let feat = '', n = 0;
    ls.forEach((l, i) => { if (l.startsWith('; FEATURE:')) feat = l; if (/^G1 F/.test(l) && /wall/.test(feat) && /^G1 X.*E/.test(ls[i - 1] || '') && /^G1 X.*E/.test(ls[i + 1] || '')) n++; });
    return n;
  };
  const on = fChanges({}), off = fChanges({ smooth_speed_discontinuity_area: '0' }), zero = fChanges({ smooth_coefficient: '0' });
  check('on (the template\'s): the speed is stepped along walls beside slower ones; off, or a coefficient of 0: never', on > 20 && off === 0 && zero === 0, on + ' / ' + off + ' / ' + zero);

  section('9. Against Studio 02.09.02: the owner\'s Scarf Seam Test (cylinder with a hole, Contour and hole, start 0, 20 mm, gap 10 %)');
  {
    const fx = fs.readFileSync(path.join(ROOT, 'fixtures/print-planner/a1mini-0.4/studio-scarf-cylinder-hole.walls.gcode'), 'utf8');
    const keys = {};
    fx.split('\n').forEach(l => { const m = /^; ([a-z_0-9]+) = (.*)$/.exec(l); if (m) keys[m[1]] = m[2].split(',')[0]; });
    /* every scarfed outer wall of a G-code: its moves { x0, y0, x1, y1, z1, e, d } from its start to its wipe */
    const scarfRuns = (text, zs) => {
      /* (two loops of one feature back to back share its FEATURE line: a run ends at its wipe, the next begins at the next extrusion) */
      const runs = []; let cur = null, x = 0, y = 0, z = 0, zl = null, outer = false;
      text.split('\n').forEach(l => {
        let m = /^; Z_HEIGHT: (.*)$/.exec(l); if (m) zl = +m[1];
        if (/^; FEATURE: /.test(l)) { outer = /Outer wall/.test(l); cur = null; return; }
        if (/^; WIPE_START/.test(l)) { cur = null; return; }
        if (!cur && outer && zs.includes(zl) && /^G1 .* E[\d.]/.test(l)) { cur = { zl, mv: [] }; runs.push(cur); }
        if (!/^G[0-3] /.test(l)) return;
        const g = k => { const r = new RegExp(' ' + k + '(-?[\\d.]+)').exec(l); return r ? +r[1] : null; };
        const nx = g('X') != null ? g('X') : x, ny = g('Y') != null ? g('Y') : y, nz = g('Z') != null ? g('Z') : z, e = g('E');
        if (cur && e > 0) cur.mv.push({ x0: x, y0: y, x1: nx, y1: ny, z0: z, z1: nz, e, d: Math.hypot(nx - x, ny - y), arc: /^G[23]/.test(l) });
        x = nx; y = ny; z = nz;
      });
      return runs.filter(r => r.mv.some(q => q.z1 < r.zl - 1e-6));
    };
    /* what one run shows: where the slope starts (Z under the layer), its length, each slope move's share of the bead against how far along it
       ends (the share read as slope / (slope + closing pass) at the same point), and how far short of the slope's end the closing pass stops */
    const profile = r => {
      const slope = r.mv.filter(q => q.z1 < r.zl - 1e-6 || q.z0 < r.zl - 1e-6);
      const L = slope.reduce((a, q) => a + q.d, 0);
      const lastArcOrFull = r.mv.indexOf(slope[slope.length - 1]);
      const close = r.mv.slice(lastArcOrFull + 1).filter(q => !q.arc && q.d > 1e-3);
      const key = (px, py) => px.toFixed(2) + ',' + py.toFixed(2);
      const closeAt = {}; close.forEach(q => { closeAt[key(q.x1, q.y1)] = q.e / q.d; });
      let d = 0, worst = 0, n = 0;
      slope.forEach(q => {
        d += q.d;
        const c = closeAt[key(q.x1, q.y1)];
        if (c == null || q.d < 0.2) return;
        const share = (q.e / q.d) / (q.e / q.d + c);
        worst = Math.max(worst, Math.abs(share - d / L)); n++;
      });
      const se = slope[slope.length - 1], ce = close[close.length - 1];
      return { startDz: +(slope[0].z0 - r.zl).toFixed(3), L: +L.toFixed(2), shareErr: +worst.toFixed(3), shared: n, gap: +Math.hypot(ce.x1 - se.x1, ce.y1 - se.y1).toFixed(3) };
    };
    const st = scarfRuns(fx, [0.8, 2, 4.6]).map(profile);
    check('Studio\'s own (read as the gate reads ours): the slope starts a layer down (start height 0), runs ~20 mm, each move lays the share where it ends, the closing pass stops 0.1 mm short',
      st.length >= 4 && st.every(p => Math.abs(p.startDz + 0.2) < 1e-6 && Math.abs(p.L - 20) < 0.2 && p.shareErr < 0.03 && Math.abs(p.gap - 0.1) < 0.02), JSON.stringify(st));
    const over = {};
    ['seam_slope_type', 'seam_slope_start_height', 'seam_slope_gap', 'seam_slope_min_length', 'seam_slope_steps', 'seam_slope_inner_walls', 'seam_slope_conditional',
      'seam_slope_entire_loop', 'override_filament_scarf_seam_setting', 'seam_gap', 'seam_position'].forEach(k => { over[k] = keys[k]; });
    const ours = await planOf(tpl, over, prism(10, 5, 96, 90, 90, 5));
    const op = scarfRuns(ours.P.gcode, [0.8, 2, 4.6]).map(profile);
    check('NSO with the same settings: the same (both loops each layer, start a layer down, 20 mm, the share where each move ends, 0.1 mm short)',
      op.length === 6 && op.every(p => Math.abs(p.startDz + 0.2) < 1e-6 && Math.abs(p.L - 20) < 0.05 && p.shareErr < 0.03 && p.shared > 10 && Math.abs(p.gap - 0.1) < 0.02), JSON.stringify(op));
  }

  section('8. Embedded seam headroom: the owner\'s Gulf logo (painted, three filaments), its colours\' outer walls');
  {
    const R3 = require(path.join(ROOT, 'nso-3mf-read.js'));
    const rd = await R3.parse3MF(new Uint8Array(fs.readFileSync(path.join(ROOT, 'fixtures/multicolor/gulf-logo.3mf'))), { name: 'g.3mf' });
    const o = rd.objects[0], soup = Float32Array.from(o.positions), paint = global.NSO_Paint.make(o.paint.codes, o.paint.flip, o.paint.ext, o.paint.colours);
    const p1s = await L.p1sTemplate();
    const segDist = (q, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy; let t = l ? ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy); };
    const hidden = (q, polys) => { let d = Infinity; polys.forEach(P => { for (let i = 0; i < P.length; i++) d = Math.min(d, segDist(q, P[i], P[(i + 1) % P.length])); }); return d > 0.63; };
    /* the loop from its start for `mm`, sampled every 0.25 mm: all of it hidden (more than 1.5 outer line widths inside the logo's outline) */
    const hiddenRun = (pts, from, mm, polys) => {
      const q = pts.slice(from).concat(pts.slice(0, from + 1)); let d = 0;
      for (let i = 0; i < q.length - 1 && d < mm; i++) {
        const sl = Math.hypot(q[i + 1][0] - q[i][0], q[i + 1][1] - q[i][1]);
        for (let t = 0; t < sl; t += 0.25) if (!hidden([q[i][0] + (q[i + 1][0] - q[i][0]) * t / sl, q[i][1] + (q[i + 1][1] - q[i][1]) * t / sl], polys)) return false;
        d += sl;
      }
      return d >= mm;
    };
    const count = async hr => {
      const e = PL.engineOptions(Object.assign({}, p1s, { seam_embedded_headroom: hr }));
      const res = SL.sliceObjects([{ name: 'g', soup, paint, key: 1, role: 'part' }], SL.defaultsFor(e.nozzleMm, Object.assign({ emitGcode: false }, e.over)), kernel || (kernel = await SL.loadKernel()));
      let starts = 0, could = 0, loops = 0;
      res.objects[0].layers.forEach((Ly, li) => {
        if (li < 2 || !Ly.sectionPolys) return;
        Ly.paths.forEach(pa => {
          if (pa.feature !== 'Outer wall' || !pa.closed) return;
          loops++;
          if (hiddenRun(pa.pts, 0, 10, Ly.sectionPolys)) starts++;
          for (let k = 0; k < pa.pts.length; k += 2) if (hiddenRun(pa.pts, k, 10, Ly.sectionPolys)) { could++; break; }
        });
      });
      return { starts, could, loops };
    };
    const off = await count('0'), on = await count('10');
    check('headroom 10: every colour outer wall that has 10 mm of hidden joint begins there (0: only those that fell there)',
      on.could > 0 && on.starts === on.could && off.starts < off.could, JSON.stringify({ off, on }));
    check('the planner reads seam_embedded_headroom, Studio\'s 10 when the template has none',
      PL.engineOptions(p1s).over.seamEmbeddedHeadroomMm === 10 && PL.engineOptions(Object.assign({}, p1s, { seam_embedded_headroom: '4' })).over.seamEmbeddedHeadroomMm === 4);
  }

  console.log('\n' + (fail ? 'FAILED  ' + fail + ' of ' + (pass + fail) : 'PASSED  all ' + pass));
  process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
