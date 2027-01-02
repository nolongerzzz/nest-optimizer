#!/usr/bin/env node
/* gscope:show-geom - nso_gscope_show.js: the show look's beads and the nozzle's shape. Node only. */
const S = require('../nso_gscope_show.js');
let bad = 0;
const check = (n, c, d) => { console.log((c ? 'ok    ' : 'FAILED ') + n + (d == null ? '' : ' - ' + JSON.stringify(d))); if (!c) bad++; };
const mv = (i, run, w, h) => ({ index: i, run, width: w || 0.42, height: h || 0.2 });
const L = (i, run, x0, y0, x1, y1, z) => ({ id: i, x0, y0, x1, y1, z: z || 0.4, mv: mv(i, run) });
// an L of two, a stop, one alone, a line of no length, a hairpin
const segs = [L(0, 0, 10, 10, 20, 10), L(1, 0, 20, 10, 20, 15), L(2, 1, 0, 0, 5, 0), L(3, 1, 5, 0, 5, 0), L(4, 2, 0, 3, 9, 3), L(5, 2, 9, 3, 0, 3.4)];
const b = S.buildBeads(segs, 10, 10);
const box = (a, z) => { const o = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9]; for (let i = a; i < z; i++) for (let c = 0; c < 3; c++) { const v = b.pos[b.idx[i] * 3 + c]; o[c] = Math.min(o[c], v); o[c + 3] = Math.max(o[c + 3], v); } return o.map((v) => +v.toFixed(3)); };
check('every line owns its own stretch, end to start, and the stretches are all of the mesh', b.start[0] === 0 && b.start.every((s, i) => !i || s === b.end[i - 1]) && b.end[5] === b.idx.length, [[...b.start], [...b.end]]);
check('a line of no length owns nothing', b.start[3] === b.end[3]);
check('a line alone is its length and half a width at each end, its own width and height, its top at the nozzle', JSON.stringify(box(b.start[2], b.end[2])) === JSON.stringify([-10.21, 0.2, 9.79, -4.79, 0.4, 10.21]), box(b.start[2], b.end[2]));
let out = 0, n = 0;
for (let i = 0; i < b.idx.length; i += 3) {
  const p = [0, 1, 2].map((k) => [0, 1, 2].map((c) => b.pos[b.idx[i + k] * 3 + c])), q = [0, 1, 2].map((c) => [0, 1, 2].reduce((t, k) => t + b.nor[b.idx[i + k] * 4 + c], 0));
  const u = p[1].map((v, c) => v - p[0][c]), w = p[2].map((v, c) => v - p[0][c]), f = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  if (Math.hypot(...f) < 1e-9) continue; n++; if (f[0] * q[0] + f[1] * q[1] + f[2] * q[2] <= 0) out++;
}
check('every triangle faces the way its normals do', n > 100 && !out, [n, out]);
check('the strand is the lines laid without a stop', [0, 1, 2, 4, 5].map((k) => S.strandStart(segs, k)).join() === '0,0,2,4,4');
const a1 = S.nozzleShape('Bambu Lab A1 mini', 0.4), p1 = S.nozzleShape('Bambu Lab P1S', 0.6);
check('the A1 mini\'s nozzle is the measured one, another printer\'s is not said to be', a1.measured && !p1.measured && p1.cone[1][0] > a1.cone[1][0]);
// the height graph: two phases that overlap, 0.2 mm layers - up 3, down to 1, up 3; then the second from 4, down to 4; a hop is no climb
{
  const it = [], at = (kind, z0, z1) => it.push({ kind, z0, z1, t0: it.length, dur: 1 }), T = [];
  [1, 2, 3, 1, 2, 3, 4, 5, 6, 4, 5].forEach((q, i, a) => { const z = q * 0.2; if (i) { const p = a[i - 1] * 0.2; at('zmove', p, p + 0.4); at('travel', p + 0.4, z); } at('print', z, z); });
  const h = S.heightTrace(it.length, 62); h.add(it, 0); const r = h.done();
  check('climbs end where the nozzle prints lower, and know what it comes down to', r.climbs.map((c) => [c.base, c.top, c.down].map((v) => Math.round(v / 0.2)).join('-')).join(' ') === '1-3-1 1-6-4 4-5-4', r.climbs);
  check('the furthest it comes down is two layers, hops not counted; they are in the trace', Math.round(r.drop / 0.2) === 2 && Math.abs(r.zMax - 1.6) < 1e-6 && Math.abs(r.zMin - 0.2) < 1e-6);
  check('the climb at a time', S.climbAt(r, 0).top < 0.61 && Math.abs(S.climbAt(r, 20).top - 1.2) < 1e-9 && S.climbAt(r, 1e9) === r.climbs[2]);
}
process.exit(bad ? 1 : 0);
