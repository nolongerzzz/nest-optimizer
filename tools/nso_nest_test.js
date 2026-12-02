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

// items only (fill off): every one placed, none added
r = N.nest({ plate, margin: 0.5, gap: 1, shapes: [{ key: 's', tris: S }], items: Array.from({ length: 30 }, (_, i) => ({ id: i, shape: 's' })), budgetMs: 800 });
check('nest only: 30 asked, 30 placed, none added', r.placements.length === 30 && r.unplaced.length === 0);
r = N.nest({ plate, margin: 0.5, gap: 1, shapes: [{ key: 's', tris: S }], items: Array.from({ length: 60 }, (_, i) => ({ id: i, shape: 's' })), budgetMs: 800 });
check('nest only: too many -> the rest reported unplaced', r.unplaced.length > 0 && r.placements.length + r.unplaced.length === 60, r.placements.length + ' placed');

console.log(fails ? fails + ' FAILED' : 'all passed');
process.exit(fails ? 1 : 0);
