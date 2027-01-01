/* nso_nest.js, headless: the nester packs real footprints at any heading.
   A rounded 5-point star (31 x 32 mm, the glow-star size) on an A1 Mini bed:
     - fill beats the box grid (5 x 5 = 25) by a wide margin
     - no two pieces closer than the gap asked for, none past the edge margin
     - copies of one outline turned (and baked) differently are nested as one shape
     - a locked piece's ground is kept clear
     - mixed sizes: big first, small ones in what is left                        */
const N = require('../nso_nest.js');
let fails = 0;
function check(name, ok, extra) { console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); if (!ok) fails++; }

function star(R, r, turn) {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5 + (turn || 0), rad = i % 2 ? r : R;
    pts.push([rad * Math.sin(a), -rad * Math.cos(a)]);
  }
  const t = [];
  for (let i = 0; i < 10; i++) { const p = pts[i], q = pts[(i + 1) % 10]; t.push(0, 0, p[0], p[1], q[0], q[1]); }
  return Float32Array.from(t);
}
const plate = { w: 180, d: 180 };
const S = star(16.5, 7.5);

let t = Date.now();
let r = N.nest({ plate, margin: 0.5, gap: 1, shapes: [{ key: 's', tris: S }], items: [{ id: 0, shape: 's' }], fill: ['s'], budgetMs: 3000 });
const g = N.measureGaps(r.placements, { s: S }, plate, 0.05);
check('fill: well past the 25 a box grid holds', r.placements.length >= 34, r.placements.length + ' pieces, ' + r.starts + ' tries, ' + (Date.now() - t) + ' ms');
check('star found 5-fold', r.symmetry.s === 5);
check('gap kept (>= 0.95 mm)', g.minGap >= 0.95, 'min ' + g.minGap.toFixed(3));
check('nothing past the bed', g.outsideCells === 0);

// the same star, turned 20 degrees in its own frame: one shape, and the answer still exact
const S2 = star(16.5, 7.5, 20 * Math.PI / 180);
r = N.nest({ plate, margin: 0.5, gap: 1, shapes: [{ key: 'a', tris: S }, { key: 'b', tris: S2 }],
  items: [{ id: 0, shape: 'a' }, { id: 1, shape: 'b' }], fill: ['a', 'b'], budgetMs: 1500 });
check('turned copy grouped with its original', r.groups.b === 'a');
const g2 = N.measureGaps(r.placements, { a: S, b: S2 }, plate, 0.05);
check('turned copy placed without overlap', g2.minGap >= 0.95 && g2.outsideCells === 0, 'min ' + g2.minGap.toFixed(3));

// a locked piece in the middle: its ground stays clear
const block = star(16.5, 7.5);
r = N.nest({ plate, margin: 0.5, gap: 1, shapes: [{ key: 's', tris: S }], items: [], fill: ['s'], blockers: [block], budgetMs: 1000 });
const all = r.placements.concat([{ shape: 's', x: 0, z: 0, rotY: 0 }]);
const g3 = N.measureGaps(all, { s: S }, plate, 0.05);
check('locked piece kept clear', g3.minGap >= 0.95, r.placements.length + ' around it, min ' + g3.minGap.toFixed(3));

// mixed: big stars first, small ones in the gaps
const L = star(27, 12.3);
r = N.nest({ plate, margin: 0.5, gap: 1, shapes: [{ key: 'L', tris: L }, { key: 's', tris: S }], items: [], fill: ['L', 's'], budgetMs: 1500 });
check('mixed: large stars and small in the gaps', (r.counts.L || 0) >= 9 && (r.counts.s || 0) >= 1, JSON.stringify(r.counts));
const g4 = N.measureGaps(r.placements, { L, s: S }, plate, 0.05);
check('mixed: gap kept', g4.minGap >= 0.95 && g4.outsideCells === 0, 'min ' + g4.minGap.toFixed(3));

// round pieces: no heading to choose, so the circle packer - held to the best counts known (circles in a square)
const ring = (R, q, n = 96) => { const t = []; for (let i = 0; i < n; i++) { const a = i / n * 2 * Math.PI, b = (i + 1) / n * 2 * Math.PI, p = (d, c) => [d * Math.cos(c), d * Math.sin(c)];
  t.push(...p(q, a), ...p(R, a), ...p(R, b), ...p(q, a), ...p(R, b), ...p(q, b)); } return Float32Array.from(t); };
const T40 = ring(20, 15);
const round = (label, want, o, extra) => {
  const q = N.nest(Object.assign({ plate, margin: 0.5, gap: 1, shapes: [{ key: 't', tris: T40 }], items: [{ id: 0, shape: 't' }], fill: ['t'], budgetMs: 1200 }, o));
  const m = N.measureGaps(q.placements.concat(extra || []), Object.assign({ t: T40 }, o.more), plate, 0.1);
  const e = o.margin != null ? o.margin : 0.5, far = Math.max(...q.placements.map(p => Math.max(Math.abs(p.x), Math.abs(p.z)) + 20));
  // (the gauge reads a diagonal gap up to a cell short: 0.1 mm)
  check('round: ' + label, q.placements.length >= want && m.minGap >= 0.89 && far <= 90 - e + 1e-6 && q.placements.some(p => p.id === 0), q.placements.length + ' (at least ' + want + '), min gap ' + m.minGap.toFixed(2));
  return q;
};
round('40 mm tubes, 30 mm edge: 8 (the rows alone hold 6)', 8, { margin: 30 });
round('40 mm tubes, whole A1 Mini bed', 18, {});
const corner = Float32Array.from([-90, 62, -72, 62, -72, 90, -90, 62, -72, 90, -90, 90]);
round('round a no-print corner', 16, { blockers: [corner], more: { c: corner } }, [{ shape: 'c', x: 0, z: 0, rotY: 0 }]);
round('round a locked tube', 15, { blockers: [T40] }, [{ shape: 't', x: 0, z: 0, rotY: 0 }]);
check('a star and a square are not round', !N.roundOf(S) && !N.roundOf(Float32Array.from([0, 0, 9, 0, 9, 9, 0, 0, 9, 9, 0, 9])) && !!N.roundOf(T40));

// items only (fill off): every one placed, none added
r = N.nest({ plate, margin: 0.5, gap: 1, shapes: [{ key: 's', tris: S }], items: Array.from({ length: 30 }, (_, i) => ({ id: i, shape: 's' })), budgetMs: 800 });
check('nest only: 30 asked, 30 placed, none added', r.placements.length === 30 && r.unplaced.length === 0);
r = N.nest({ plate, margin: 0.5, gap: 1, shapes: [{ key: 's', tris: S }], items: Array.from({ length: 60 }, (_, i) => ({ id: i, shape: 's' })), budgetMs: 800 });
check('nest only: too many -> the rest reported unplaced', r.unplaced.length > 0 && r.placements.length + r.unplaced.length === 60, r.placements.length + ' placed');

// room to spare: the group in the middle of the bed, not in the corner it was packed from
const sq = Float32Array.from([-10, -10, 10, -10, 10, 10, -10, -10, 10, 10, -10, 10]);
const few = (n, blockers) => N.nest({ plate, margin: 30, gap: 1, shapes: [{ key: 'q', tris: sq }], items: Array.from({ length: n }, (_, i) => ({ id: i, shape: 'q' })), blockers, budgetMs: 300 });
const span = (r, k) => { const v = r.placements.map(p => p[k]); return [Math.min(...v), Math.max(...v)]; };
r = few(1);
check('one piece: the middle of the bed', Math.abs(r.placements[0].x) < 1e-6 && Math.abs(r.placements[0].z) < 1e-6);
r = few(3);
check('three pieces: centred as one, gaps kept', ['x', 'z'].every(k => { const [a, b] = span(r, k); return Math.abs(a + b) < 1e-3; }) && N.measureGaps(r.placements, { q: sq }, plate, 0.05).minGap >= 0.95);
r = few(1, [sq]);
check('with a locked piece in the middle it stays clear of it', Math.max(Math.abs(r.placements[0].x), Math.abs(r.placements[0].z)) >= 21);

console.log(fails ? fails + ' FAILED' : 'all passed');
process.exit(fails ? 1 : 0);
