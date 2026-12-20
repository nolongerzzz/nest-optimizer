#!/usr/bin/env node
/*
 * gcode:edit - the G-code line editor's engine (nso-gcode-edit.js, docs/GSCOPE-EDIT.md), on a real NSO slice.
 *
 *   node tools/nso_gcode_edit_test.js
 *
 *   1  the file read: its lines (runs), layer by layer; no edits is the file itself, byte for byte
 *   2  speed, flow, fan, delete - the line alone, what follows it as it was
 *   3  move, a dragged end, reverse - the travel in aimed at the new start, the wipe after in place
 *   4  order - first, last, before another: the same lines, laid in another order, each primed and at its height
 *   5  all of them at once; what cannot be done is said, the rest still made
 *
 * Every edited file is run through a small printer (sim): at every extruding move the filament is primed (not retracted) and the
 * nozzle at the layer's height - a wrong join shows there.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const L = require('./print-planner/lib.js');
const { ROOT } = L;
const PRINT = require(path.join(ROOT, 'app-print.js'));
const ED = require(path.join(ROOT, 'nso-gcode-edit.js'));

let pass = 0, fail = 0;
function check(label, ok, detail) {
  if (ok) pass++; else fail++;
  console.log('  ' + (ok ? 'ok    ' : 'FAIL  ') + label + (detail !== undefined && (!ok || process.env.VERBOSE) ? '\n          ' + detail : ''));
}
function section(t) { console.log('\n== ' + t); }

/** The file run: extruding moves made while retracted, or off the layer's height; the plastic laid. */
function sim(text) {
  let z = 0, zLayer = null, level = 0, started = false, wipe = false, bad = [], laid = 0, x = 0, y = 0, n = 0;
  text.split('\n').forEach((l, i) => {
    let m;
    if ((m = /^; Z_HEIGHT: ([\d.]+)/.exec(l))) { zLayer = +m[1]; return; }
    if (/^; WIPE_START/.test(l)) wipe = true;
    if (/^; WIPE_END/.test(l)) wipe = false;
    if (zLayer == null || !/^G[0-3] /.test(l)) return;
    const w = {}; l.split(';')[0].replace(/([XYZEF])(-?[\d.]+)/g, (_, k, v) => { w[k] = +v; });
    const xy = w.X != null || w.Y != null;
    if (w.Z != null) z = w.Z;
    if (xy && w.E > 0 && !wipe) {
      if (!started) { started = true; level = 0; }
      if (level < -1e-3) bad.push('line ' + (i + 1) + ': extruding while retracted ' + level.toFixed(3));
      if (level > 1e-3) bad.push('line ' + (i + 1) + ': primed twice ' + level.toFixed(3));
      if (w.Z == null && Math.abs(z - zLayer) > 1e-6) bad.push('line ' + (i + 1) + ': extruding at Z ' + z + ', the layer is ' + zLayer);
      laid += w.E; n++;
    } else if (w.E != null && started) level += w.E;
    if (w.X != null) x = w.X; if (w.Y != null) y = w.Y;
  });
  return { bad, laid: +laid.toFixed(4), n };
}
const near = (a, b, t) => Math.abs(a - b) <= (t || 1e-3);
const samePts = (a, b, dx, dy) => a.length === b.length && a.every((p, k) => near(p[0] + (dx || 0), b[k][0], 2e-3) && near(p[1] + (dy || 0), b[k][1], 2e-3));

(async () => {
  const stl = (f) => { const bb = fs.readFileSync(f), n = bb.readUInt32LE(80), a3 = new Float32Array(n * 9); for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) a3[i * 9 + k] = bb.readFloatLE(84 + i * 50 + 12 + k * 4); return a3; };
  const tpl = await L.a1Template(), a1 = L.printer('a1mini-0.4'), base = PRINT.settingsFromConfig(tpl);
  const pcs = PRINT.pieceObjects([{ name: 'box', file: 'box.stl', soup: stl(path.join(ROOT, 'library/box_closed.stl')), sourceId: 1 }], a1.bed);
  const built = await PRINT.build(pcs, { config: tpl, printer: a1 }, { settings: Object.assign({}, base, { timelapse: false }) });
  if (!built.ok) throw new Error(built.reason);
  const text = L.text(await L.R.openZip(built.bytes).read('Metadata/plate_1.gcode'));
  const lines = text.split('\n');

  section('1. The file read');
  const R0 = ED.runs(text), s0 = sim(text);
  const byLayer = (R, ly) => R.filter((r) => r.layer === ly);
  check('a sliced box: ' + R0.length + ' lines in ' + (R0[R0.length - 1].layer + 1) + ' layers, every one with its line type, start and points', R0.length > 300 && R0.every((r) => r.feature && r.pts.length > 1 && r.len > 0 && r.e > 0 && !r.locked));
  check('...every extruding move of the file is in one of them (' + s0.n + ')', R0.reduce((a, r) => a + r.pts.length - 1, 0) === s0.n, R0.reduce((a, r) => a + r.pts.length - 1, 0) + ' / ' + s0.n);
  check('...the file as sliced runs clean on the small printer (primed and at height on every extruding move)', s0.bad.length === 0, s0.bad.slice(0, 3).join(' | '));
  check('no edits: the file itself, byte for byte', ED.apply(text, []).text === text);
  const LY = 5, lay = byLayer(R0, LY), infill = lay.filter((r) => r.feature === 'Sparse infill'), wall = lay.filter((r) => r.feature === 'Outer wall')[0];
  check('layer 6 has walls and several sparse infill lines to work on', !!wall && infill.length >= 2, lay.map((r) => r.feature).join(', '));
  const A = infill[0], B = infill[infill.length - 1];
  /** After an edit: the runs, the printer's verdict, and how many G-code lines differ outside layer 6. */
  const after = (edits) => {
    const res = ED.apply(text, edits), R = ED.runs(res.text), s = sim(res.text), out = res.text.split('\n');
    const lo = lay[0].first - 40, hiTail = lines.length - (R0.filter((r) => r.layer === LY + 1)[0].first + 40);
    let same = true;
    for (let i = 0; i < lo; i++) if (out[i] !== lines[i]) { same = false; break; }
    for (let i = 1; i <= hiTail; i++) if (out[out.length - i] !== lines[lines.length - i]) { same = false; break; }
    return { res, R, s, same, lay: byLayer(R, LY) };
  };
  const find = (R, r, dx, dy) => R.filter((q) => q.layer === r.layer && q.feature === r.feature && samePts(r.pts, q.pts, dx, dy))[0];

  section('2. Speed, flow, fan, delete');
  {
    const a = after([{ run: A.id, op: 'speed', pct: 50 }]), q = find(a.R, A), nx = find(a.R, lay[lay.indexOf(A) + 1]);
    check('speed 50 %: the line at half its speed (' + A.f + ' -> ' + (q && q.f) + '), the next line at its own, nothing else in the file touched',
      a.res.errors.length === 0 && q && near(q.f, A.f / 2, 0.01) && nx && near(nx.f, lay[lay.indexOf(A) + 1].f, 0.01) && a.same && a.s.bad.length === 0 && a.s.laid === s0.laid, JSON.stringify([a.res.errors, q && q.f, nx && nx.f, a.same, a.s.bad.slice(0, 2)]));
  }
  {
    const a = after([{ run: A.id, op: 'flow', pct: 80 }]), q = find(a.R, A);
    check('flow 80 %: the line lays 0.8 of what it did (' + A.e + ' -> ' + (q && q.e) + '), the file ' + (s0.laid - a.s.laid).toFixed(4) + ' mm of filament less',
      q && near(q.e, A.e * 0.8, 1e-3) && near(s0.laid - a.s.laid, A.e * 0.2, 2e-3) && a.same && a.s.bad.length === 0, JSON.stringify([q && q.e, a.s.laid, a.s.bad.slice(0, 2)]));
  }
  {
    const a = after([{ run: wall.id, op: 'fan', pct: 30 }]), q = find(a.R, wall), nx = find(a.R, lay[lay.indexOf(wall) + 1]);
    check('fan 30 %: the wall at 30 % (' + wall.fan + ' before), the line after it back at ' + lay[lay.indexOf(wall) + 1].fan,
      q && q.fan === 30 && nx && nx.fan === lay[lay.indexOf(wall) + 1].fan && a.s.bad.length === 0 && a.same, JSON.stringify([q && q.fan, nx && nx.fan]));
  }
  {
    const a = after([{ run: A.id, op: 'delete' }]);
    check('delete: the line is gone (' + lay.length + ' -> ' + a.lay.length + ' lines on the layer), its G-code commented out, the rest laid as before',
      a.lay.length === lay.length - 1 && !find(a.R, A) && near(s0.laid - a.s.laid, A.e, 2e-3) && a.s.bad.length === 0 && a.same && /; NSO_EDIT deleted: G1 X/.test(a.res.text),
      JSON.stringify([a.lay.length, a.s.bad.slice(0, 2)]));
  }

  section('3. Move, a dragged end, reverse');
  {
    const a = after([{ run: A.id, op: 'move', dx: 2, dy: -1 }]), q = find(a.R, A, 2, -1), others = lay.filter((r) => r !== A).every((r) => !!find(a.R, r));
    check('move 2, -1: the line over by that, start to end; every other line of the layer where it was; primed and at height all through',
      a.res.errors.length === 0 && !!q && others && a.s.bad.length === 0 && a.s.laid === s0.laid && a.same, JSON.stringify([a.res.errors, !!q, others, a.s.bad.slice(0, 3)]));
    check('...the wipe after it is a retract in place now, not a trip back along where it was', /NSO_EDIT: the wipe, in place/.test(a.res.text));
  }
  {
    const pe = B.pts[B.pts.length - 1], pp = B.pts[B.pts.length - 2], d = Math.hypot(pe[0] - pp[0], pe[1] - pp[1]), to = [pe[0] + 3 * (pe[0] - pp[0]) / d, pe[1] + 3 * (pe[1] - pp[1]) / d];
    const a = after([{ run: B.id, op: 'end', to }]), q = a.lay.filter((r) => r.feature === B.feature && near(r.start[0], B.start[0]) && near(r.start[1], B.start[1]))[0];
    check('the end dragged 3 mm on: the line 3 mm longer (' + B.len + ' -> ' + (q && q.len) + '), laying as much per mm as before',
      q && near(q.len, B.len + 3, 5e-3) && near(q.e / q.len, B.e / B.len, 1e-4) && a.s.bad.length === 0 && a.same, JSON.stringify([q && q.len, q && q.e / q.len, B.e / B.len, a.s.bad.slice(0, 2)]));
    const p0 = B.pts[0], p1 = B.pts[1], d0 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), pull = Math.min(1, d0 * 0.4), to0 = [p0[0] + pull * (p1[0] - p0[0]) / d0, p0[1] + pull * (p1[1] - p0[1]) / d0];
    const b = after([{ run: B.id, op: 'start', to: to0 }]), q2 = b.lay.filter((r) => r.feature === B.feature && near(r.start[0], to0[0], 2e-3) && near(r.start[1], to0[1], 2e-3))[0];
    check('the start pulled ' + pull.toFixed(2) + ' mm in: the line starts there, that much shorter, the travel in aimed at it', q2 && near(q2.len, B.len - pull, 5e-3) && near(q2.e / q2.len, B.e / B.len, 1e-4) && b.s.bad.length === 0 && b.same,
      JSON.stringify([q2 && q2.len, b.s.bad.slice(0, 2)]));
  }
  {
    const a = after([{ run: A.id, op: 'reverse' }]), rev = A.pts.slice().reverse(), q = a.lay.filter((r) => r.feature === A.feature && samePts(rev, r.pts))[0];
    check('reverse: the same line laid from its other end, as much plastic, at its own speed', q && near(q.e, A.e, 1e-3) && near(q.f, A.f, 0.01) && a.s.bad.length === 0 && a.s.laid === s0.laid && a.same,
      JSON.stringify([!!q, q && q.e, q && q.f, a.s.bad.slice(0, 2)]));
  }

  section('4. Order');
  const sameSet = (a) => lay.every((r) => !!find(a.R, r)) && a.lay.length === lay.length;
  {
    const a = after([{ run: B.id, op: 'order', first: true }]);
    check('the last infill line first: it is the layer\'s first line now, every line of the layer still laid, each primed and at its height',
      a.res.errors.length === 0 && samePts(a.lay[0].pts, B.pts) && a.lay[0].feature === B.feature && sameSet(a) && a.s.bad.length === 0 && near(a.s.laid, s0.laid, 1e-3) && a.same,
      JSON.stringify([a.res.errors, a.lay[0].feature, sameSet(a), a.s.bad.slice(0, 3), a.s.laid, s0.laid]));
    check('...each line of the layer is still its own line type, speed and fan', lay.every((r) => { const q = find(a.R, r); return q && near(q.f, r.f, 0.01) && q.fan === r.fan && q.width === r.width; }));
  }
  {
    const a = after([{ run: lay[0].id, op: 'order', last: true }]);
    check('the layer\'s first line last: it is laid last, the layer change\'s travel arrives at the new first line',
      a.res.errors.length === 0 && samePts(a.lay[a.lay.length - 1].pts, lay[0].pts) && samePts(a.lay[0].pts, lay[1].pts) && sameSet(a) && a.s.bad.length === 0 && near(a.s.laid, s0.laid, 1e-3) && a.same,
      JSON.stringify([a.res.errors, sameSet(a), a.s.bad.slice(0, 3)]));
  }
  {
    const a = after([{ run: B.id, op: 'order', before: wall.id }]), k = a.lay.findIndex((r) => samePts(r.pts, B.pts) && r.feature === B.feature);
    check('an infill line before the outer wall: laid right before it', k >= 0 && samePts(a.lay[k + 1].pts, wall.pts) && sameSet(a) && a.s.bad.length === 0 && a.same, JSON.stringify([k, a.s.bad.slice(0, 3)]));
  }

  section('5. All at once, and what cannot be done');
  {
    const a = after([{ run: A.id, op: 'move', dx: 1, dy: 1 }, { run: A.id, op: 'speed', pct: 40 }, { run: A.id, op: 'order', first: true }, { run: wall.id, op: 'flow', pct: 110 }, { run: B.id, op: 'reverse' },
                     { run: B.id, op: 'fan', pct: 100 }]);
    const q = find(a.R, A, 1, 1);
    check('a line moved, slowed and made first, a wall at 110 % flow, another line reversed with its fan up: all in, the file prints clean',
      a.res.errors.length === 0 && q && samePts(a.lay[0].pts, q.pts) && near(q.f, A.f * 0.4, 0.01) && a.s.bad.length === 0 && a.same && a.lay.length === lay.length,
      JSON.stringify([a.res.errors, a.s.bad.slice(0, 3), q && q.f]));
    const twice = ED.apply(a.res.text, []);
    check('...and the edited file reads back as itself (a second pass with no edits changes nothing)', twice.text === a.res.text);
  }
  {
    const other = R0.filter((r) => r.layer === LY + 1)[0];
    const a = after([{ run: 3, op: 'speed', pct: 50 }, { run: A.id, op: 'order', before: other.id }, { run: A.id, op: 'flow', pct: 0 }, { run: A.id, op: 'flow', pct: 90 }]);
    check('no such line, a line of another layer to go before, a flow of 0: each said, and the one good edit still made',
      a.res.errors.length === 3 && near(find(a.R, A).e, A.e * 0.9, 1e-3) && a.s.bad.length === 0, JSON.stringify(a.res.errors));
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
