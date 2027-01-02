#!/usr/bin/env node
/* gscope:clearance - nso_clearance.js: what the toolhead meets, in the order the file prints. Node only. */
'use strict';
const fs = require('fs'), path = require('path');
const C = require('../nso_clearance.js'), G = require('../nso-gcode-lines.js'), plates = require('./nso_gscope_play_plates.js');
let bad = 0;
const check = (n, c, d) => { console.log((c ? 'ok    ' : 'FAILED ') + n + (d == null ? '' : ' - ' + JSON.stringify(d))); if (!c) bad++; };
const env = C.envelopeFor('Bambu Lab A1 mini'), near = (a, b, e) => Math.abs(a - b) <= (e || 0.011);

// --- the envelope: the owner's numbers less 0.5 ------------------------------------
check('A1 mini: every height is the measured one less 0.5 mm', [[0, 0, 0], [3, 0, 1.5], [7.5, 0, 3.5], [0, -10, 5.5], [20, 0, 4], [-20, -16, 4], [0, 40, 5.5], [20, 70, 5.5], [60, 40, 29.5], [-150, 52, 29.5]].every(([x, y, c]) => near(C.underAt(env, x, y), c)));
check('...and nothing outside the head but the rail', [[28, 0], [0, -17.5], [0, 73], [60, 26], [60, 54]].every(([x, y]) => C.underAt(env, x, y) === Infinity));
const p1 = C.envelopeFor('Bambu Lab P1S');
check('the P1S has no check until its heights are measured; a printer never measured has none at all', p1 && !p1.ready && !!p1.missing && C.envelopeFor('Bambu Lab X1 Carbon') === null);

// --- made-up plates ----------------------------------------------------------------
function plate() { const mv = [], mo = []; let last = null;
  return { mv, mo, go(x, y, z, hop) { const a = last || [x, y, z]; const q = (k, b) => { mo.push({ kind: k, x0: last[0], y0: last[1], z0: last[2], x1: b[0], y1: b[1], z1: b[2], after: mv.length, layer: 0, line: 0, f: 6000 }); last = b; }; if (!last) last = a;
      if (hop) q('zmove', [a[0], a[1], Math.max(a[2], z) + hop]); q('travel', [x, y, last[2]]); if (last[2] !== z) q('zmove', [x, y, z]); },
    line(x, y) { mv.push({ x0: last[0], y0: last[1], x1: x, y1: y, z: last[2], width: 0.42, height: 0.2, feature: 'Outer wall', line: mv.length, index: mv.length, e: 1, f: 3000 }); last = [x, y, last[2]]; },
    parsed() { return { moves: mv, motions: mo, config: { layer_height: '0.2' } }; } }; }
/* a 6 mm square post of h mm at (x, y), a wall a layer */
const post = (p, x, y, h, from) => { for (let k = Math.round((from || 0) / 0.2) + 1; k <= Math.round(h / 0.2); k++) { p.go(x - 3, y - 3, k * 0.2, k === 1 ? 32 : 0); p.line(x + 3, y - 3); p.line(x + 3, y + 3); p.line(x - 3, y + 3); p.line(x - 3, y - 3); } };
const two = (dx, dy, h) => { const p = plate(); post(p, 100 + dx, 100 + dy, h); p.go(100 + dx, 100 + dy, h + 35, 0); p.go(97, 97, h + 35, 0); post(p, 100, 100, 1); return C.check(p.parsed(), env); };
const parts = (r) => [...new Set(r.hits.map((h) => h.part))].join(), worst = (r) => r.hits.reduce((m, h) => Math.max(m, h.over), 0);
let r = two(0, 40, 31);
check('a finished part 31 mm tall, 40 mm behind: the X rail (and the duct over it)', r.hits.some((h) => h.part === 'the rear fan duct' || h.part === 'the X rail') && near(worst(r), 31 - 0.2 - 5.5), [parts(r), worst(r)]);
r = two(60, 40, 31); check('...beside the head, 40 mm behind: the X rail alone, 1.3 mm', parts(r) === 'the X rail' && near(worst(r), 31 - 0.2 - 29.5), [parts(r), worst(r)]);
r = two(60, 40, 29.6); check('...29.6 mm tall, 29.4 over the first layer: clear', !r.hits.length, [parts(r), worst(r)]);
r = two(60, 0, 50); check('...50 mm tall, beside the head and not behind it: clear', !r.hits.length);
r = two(-20, 0, 4); check('a 4 mm part under the left duct: clear', !r.hits.length, worst(r)); r = two(-20, 0, 5); check('...5 mm: the left duct, 0.8 mm', parts(r) === 'the left duct' && near(worst(r), 0.8), [parts(r), worst(r)]);
r = two(20, 0, 5); check('...on the other side, the right duct', parts(r) === 'the right duct');
r = two(0, -14, 6.4); check('a part ahead of the nozzle, over 5.5 mm: the front of the head', r.hits.some((h) => h.part === 'the front of the head'), parts(r));
{ const p = plate(); post(p, 100, 100, 3); p.go(80, 100, 3, 1); p.go(80, 100, 1); p.go(120, 100, 1); const q = C.check(p.parsed(), env), h = q.hits[0];
  check('a travel through a part is the nozzle\'s: 2 mm, a travel', q.hits.length === 1 && h.part === 'the nozzle' && h.kind === 'travel' && near(h.over, 2, 0.02), q.hits.map((v) => [v.part, v.kind, v.over]));
  const sec = h.view, k = Math.round((h.view.hit - sec.from) / sec.step);
  check('...and its section shows it: what stands is over the envelope there by that much', near(sec.tops[k] - (sec.z + sec.under[k]), h.over, 0.3) && sec.tops.length === sec.under.length, [sec.tops[k], sec.z, sec.under[k]]); }
{ const p = plate(); post(p, 100, 100, 20); const q = C.check(p.parsed(), env); check('one part, layer on layer: nothing is over the tip, and nothing is tested but the way back down', !q.hits.length, q.tested); }

// --- against a slow one: every cell, every tenth of a millimetre --------------------
{
  let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647; let off = 0, n = 0, hitN = 0;
  for (let k = 0; k < 6; k++) {
    const p = plate(); for (let j = 0; j < 4; j++) post(p, 60 + rnd() * 90, 60 + rnd() * 90, 1 + Math.round(rnd() * 40) * 0.2);
    const P = p.parsed(), run = C.start(P, env); run.run(0); const M = run._map(), steps = C.stepsOf(P);
    for (let j = 0; j < 12; j++) {                       // one more move over the finished plate
      const z = Math.round(rnd() * 20) * 0.2 + 0.2, a = [50 + rnd() * 110, 50 + rnd() * 110], b = [a[0] + (rnd() - 0.5) * 50, a[1] + (rnd() - 0.5) * 50], z2 = z + (rnd() < 0.4 ? (rnd() - 0.5) * 2 : 0);
      const Q = { moves: P.moves, config: P.config, motions: P.motions.concat([{ kind: 'travel', x0: a[0], y0: a[1], z0: z, x1: b[0], y1: b[1], z1: z2, after: P.moves.length, layer: 0, line: 1, f: 1 }]) };
      const got = C.check(Q, env), h = got.hits.filter((q) => q.last === steps.length)[0];
      const mine = h && h.step === steps.length ? h.over : h ? null : 0;   // (merged into a hit before it, whose worst is another's: not comparable)
      if (mine === null) continue;
      let slow = 0; const len = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1));
      for (let gy = 0; gy < M.V; gy++) for (let gx = 0; gx < M.W; gx++) { const H = M.H[gy * M.W + gx]; if (H <= Math.min(z, z2)) continue; const X = M.x0 + (gx + 0.5) * M.CELL, Y = M.y0 + (gy + 0.5) * M.CELL;
        for (let t = 0; t <= len; t += 1) { const f = t / len, dx = X - a[0] - (b[0] - a[0]) * f, dy = Y - a[1] - (b[1] - a[1]) * f, o = H - z - (z2 - z) * f - C.underAt(env, dx, dy); if (o > slow && o > (Math.hypot(dx, dy) <= env.nozzleR ? 0.25 : C.EPS)) slow = o; } }
      n++; if (slow > 0) hitN++; if (Math.abs(slow - mine) > 0.08) { off++; console.log('   ', k, j, slow.toFixed(3), mine.toFixed(3)); }
    }
  }
  check('60 random moves over random plates: the same overlap as trying every cell at every tenth of a mm', n > 40 && hitN > 10 && !off, [n, hitN, off]);
}

// --- the owner's prints ------------------------------------------------------------
(async () => {
  const read = async (f) => (await G.readSlicedGcode3MF(new Uint8Array(fs.readFileSync(f)))).parsed;
  const over = async (name) => C.check(await read(await plates.plate(name)), env);
  r = await over('stairs20-a1mini');
  check('THE STEP-BACK STAIRS, 2 to 20 levels: clear, as the owner\'s A1 mini printed them', !r.hits.length && r.tested > 50, [r.hits.length, r.tested]);
  const P = await read(await plates.plate('stairs24-a1mini')); r = C.check(P, env);
  const lv = [...new Set(r.hits.map((h) => Math.round((h.on.z - 0.6) / 0.2)))].sort((a, b) => a - b), S = C.stepsOf(P);
  check('...carried on to 24: flagged from the 21st level, never before', r.hits.length > 0 && lv[0] === 21 && lv[lv.length - 1] === 24, lv);
  let low = true; r.hits.forEach((h) => { let t = 0; for (let i = 0; i < h.first; i++) if (S[i].mv) t = Math.max(t, S[i].z1); if (t < 0.6 + 21 * 0.2 - 1e-6) low = false; });
  check('...each only once that level stands', low);
  r = await over('tiles-a1mini'); check('the cooling tiles, 18 layers a visit (3.6 mm): clear, and tested against the tiles that stand', !r.hits.length && r.tested > 1000, [r.hits.length, r.tested]);
  r = await over('phased-a1mini'); check('a cascade in phases of 18: walked climb by climb; nothing past the 0.5 mm allowance', r.tested > 1000 && worst(r) <= C.ALLOWANCE, [r.hits.length, parts(r), +worst(r).toFixed(2)]);
  for (const f of ['multicolor/pyramid-4colors-a1mini-tower.slim', '3mf/tabletop', 'supports/simple_overhang_p1s']) {
    const t = Date.now(); r = C.check(await read(path.join(__dirname, '..', 'fixtures', f + '.gcode.3mf')), env); check('an ordinary slice, ' + f + ': clear', !r.hits.length, [r.steps, Date.now() - t + ' ms']); }
  console.log(bad ? bad + ' FAILED' : 'all held'); process.exit(bad ? 1 : 0);
})();
