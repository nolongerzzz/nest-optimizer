#!/usr/bin/env node
/* Wall plate, headless: nso_wallplate.js's layout and solids on the vendored Manifold kernel.
     node tools/nso_wallplate_test.js        exit 0 = every gate held

   1. the Skadense plate (250 x 220, 10 x 20 grid, 5.1 x 15.1 slots) lays out its 25 x 11 slots with no screws, and the
      solid's volume is the plate less the slots, to the arc tolerance
   2. every body (solid, shell, open) and every shape (rect, circle, hex, L, an imported outline) is CLOSED: each directed
      edge met by its reverse exactly once, at exact float bits; the size is what was asked
   3. shell: the face is solid at z < face and only walls above it - a section at mid height has much less area than the face
   4. screws: 4 corners / 6 sides / none; a slot a screw boss would touch is left out; countersink + standoff posts make the
      piece thick + standoff tall; a screw turned off drops out
   5. rows / cols keep that many from the middle; off keys turn single slots off
   6. modular: a 500 x 400 Skådis wall on a P1S comes out as tiles no bigger than the bed, the seams on slot centre lines,
      and the tiles' volumes add up to the whole plate's (both with no screws)
   7. imports: a DXF LWPOLYLINE (with a bulge) and SVG-style loops become the outline, scaled to the width
   8. refusals say what is wrong in words */
'use strict';

const path = require('path');
const { pathToFileURL } = require('url');
const WP = require('../nso_wallplate.js');

let fails = 0;
const check = (name, cond, detail) => {
  console.log('  ' + (cond ? 'ok   ' : 'FAIL ') + name + (detail ? ' - ' + detail : ''));
  if (!cond) fails++;
};
const near = (a, b, tol) => Math.abs(a - b) <= tol;

function closed(s) {
  const key = i => s[i] + ',' + s[i + 1] + ',' + s[i + 2];
  const E = new Map();
  for (let t = 0; t < s.length; t += 9) {
    const v = [key(t), key(t + 3), key(t + 6)];
    for (let k = 0; k < 3; k++) { const e = v[k] + '|' + v[(k + 1) % 3]; E.set(e, (E.get(e) || 0) + 1); }
  }
  let bad = 0;
  for (const [e, n] of E) { const [a, b] = e.split('|'); if (n !== 1 || (E.get(b + '|' + a) || 0) !== 1) bad++; }
  return bad;
}
function vol(s) {
  let v = 0;
  for (let t = 0; t < s.length; t += 9) {
    v += (s[t] * (s[t + 4] * s[t + 8] - s[t + 5] * s[t + 7]) - s[t + 1] * (s[t + 3] * s[t + 8] - s[t + 5] * s[t + 6]) + s[t + 2] * (s[t + 3] * s[t + 7] - s[t + 4] * s[t + 6])) / 6;
  }
  return v;
}
function bounds(s) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < s.length; i += 3) for (let k = 0; k < 3; k++) { if (s[i + k] < lo[k]) lo[k] = s[i + k]; if (s[i + k] > hi[k]) hi[k] = s[i + k]; }
  return { x: hi[0] - lo[0], y: hi[1] - lo[1], z: hi[2] - lo[2], lo, hi };
}
/* area of a horizontal section at z: sum over triangles crossing z of the segment's contribution (shoelace on segments) */
function sectionArea(s, z) {
  let a = 0;
  for (let t = 0; t < s.length; t += 9) {
    const p = [[s[t], s[t + 1], s[t + 2]], [s[t + 3], s[t + 4], s[t + 5]], [s[t + 6], s[t + 7], s[t + 8]]];
    const pts = [];
    for (let k = 0; k < 3; k++) {
      const A = p[k], B = p[(k + 1) % 3];
      if ((A[2] - z) * (B[2] - z) < 0) { const u = (z - A[2]) / (B[2] - A[2]); pts.push([A[0] + u * (B[0] - A[0]), A[1] + u * (B[1] - A[1])]); }
    }
    if (pts.length === 2) {
      /* orientation: the triangle's normal tells which way the segment runs round the section */
      const nx = (p[1][1] - p[0][1]) * (p[2][2] - p[0][2]) - (p[1][2] - p[0][2]) * (p[2][1] - p[0][1]);
      const ny = (p[1][2] - p[0][2]) * (p[2][0] - p[0][0]) - (p[1][0] - p[0][0]) * (p[2][2] - p[0][2]);
      let [P, Q] = pts;
      const dx = Q[0] - P[0], dy = Q[1] - P[1];
      if (dx * ny - dy * nx < 0) [P, Q] = [Q, P];          // run so the solid is on the left
      a += (P[0] * Q[1] - Q[0] * P[1]) / 2;
    }
  }
  return Math.abs(a);
}
function slotArea(w, l) { const r = w / 2; return w * (l - w) + Math.PI * r * r; }

(async () => {
  const mod = await import(pathToFileURL(path.join(__dirname, '..', 'vendor', 'manifold', 'manifold.js')).href);
  const wasm = await (mod.default || mod)();
  wasm.setup();

  console.log('1. Skadense plate');
  {
    const spec = { screws: { mode: 'none' }, cornerR: 2 };
    const L = WP.layout(spec);
    check('25 x 11 = 275 slots laid out', L.ok && L.live === 275, L.ok ? L.live + ' live' : L.reason);
    const r = WP.make(wasm, spec);
    check('made', r.ok, r.ok ? r.text : r.reason);
    const s = r.parts[0].soup, b = bounds(s);
    check('closed', closed(s) === 0, closed(s) + ' unpaired edges');
    check('250 x 220 x 5', near(b.x, 250, 0.01) && near(b.y, 220, 0.01) && near(b.z, 5, 1e-4), b.x + ' x ' + b.y + ' x ' + b.z);
    const want = (250 * 220 - (4 - Math.PI) * 4 - 275 * slotArea(5.1, 15.1)) * 5;
    check('volume = plate less slots', near(vol(s), want, want * 0.002), (vol(s) / 1000).toFixed(2) + ' vs ' + (want / 1000).toFixed(2) + ' cm³');
  }

  console.log('2. every body and shape closed, the size asked');
  for (const body of ['solid', 'shell', 'open']) {
    for (const shape of ['rect', 'circle', 'hex', 'L']) {
      const spec = { body, shape, w: 180, h: 160, notchW: 60, notchH: 50, corners: shape === 'hex' ? 'square' : 'round', holes: { px: 20, py: 20, layout: 'stagger' } };
      const r = WP.make(wasm, spec);
      if (!r.ok) { check(body + ' ' + shape, false, r.reason); continue; }
      const s = r.parts[0].soup, b = bounds(s), bad = closed(s);
      const wantH = shape === 'hex' ? 180 * Math.sqrt(3) / 2 : 160;
      check(body + ' ' + shape + ' closed, ' + b.x.toFixed(1) + ' x ' + b.y.toFixed(1), bad === 0 && near(b.x, 180, 0.2) && near(b.y, wantH, 0.2), bad ? bad + ' unpaired' : '');
    }
  }

  console.log('3. shell: a face, then walls');
  {
    const r = WP.make(wasm, { body: 'shell', face: 1, rim: 1.7, screws: { mode: 'none' } });
    const s = r.parts[0].soup, faceA = sectionArea(s, 0.5), midA = sectionArea(s, 3);
    check('face section is the solid plate less slots', near(faceA, 250 * 220 - (4 - Math.PI) * 4 - 275 * slotArea(5.1, 15.1), 100), faceA.toFixed(0) + ' mm²');
    check('wall section well under the face', midA < faceA * 0.8 && midA > faceA * 0.3, midA.toFixed(0) + ' mm² (' + (100 * midA / faceA).toFixed(0) + '%)');
    const solid = WP.make(wasm, { body: 'solid', screws: { mode: 'none' } });
    check('lighter than solid', r.info.volume < solid.info.volume * 0.75, (r.info.volume / 1000).toFixed(1) + ' vs ' + (solid.info.volume / 1000).toFixed(1) + ' cm³');
    const o = WP.make(wasm, { body: 'open', screws: { mode: 'none' } });
    check('open: no face - the section at z 0.5 is the walls', o.ok && sectionArea(o.parts[0].soup, 0.5) < faceA * 0.8, o.ok ? o.text : o.reason);
  }

  console.log('4. screws');
  {
    const c = WP.layout({ screws: { mode: 'corners' } }), sd = WP.layout({ screws: { mode: 'sides' } }), n = WP.layout({ screws: { mode: 'none' } });
    check('corners 4, sides 6, none 0', c.screws.length === 4 && sd.screws.length === 6 && n.screws.length === 0, [c.screws.length, sd.screws.length, n.screws.length].join(' / '));
    check('slots by a screw are left out', c.live < 275 && c.holes.some(h => h.status === 'screw'), c.screwGone + ' left out');
    const off = WP.layout({ screws: { mode: 'corners', off: [0] } });
    check('a screw turned off drops out', off.screws.filter(x => x.on).length === 3);
    const r = WP.make(wasm, { screws: { mode: 'corners', standoff: 7, csink: true } });
    const s = r.parts[0].soup, b = bounds(s);
    check('posts make it 5 + 7 tall, closed', near(b.z, 12, 1e-3) && closed(s) === 0, b.z.toFixed(2) + ' mm');
    const plain = WP.make(wasm, { screws: { mode: 'none' } });
    const holeVol = (5 * Math.PI * 2.1 * 2.1);
    check('each screw takes a hole and a countersink out (posts add)', r.info.volume > plain.info.volume - 4 * 3 * holeVol);
  }

  console.log('5. rows / cols / off');
  {
    const L = WP.layout({ screws: { mode: 'none' }, holes: { rows: 5, cols: 9 } });
    check('5 rows x 9 cols = 45', L.live === 45, L.live + '');
    const ys = [...new Set(L.holes.filter(h => h.status === 'on').map(h => h.y))].sort((a, b) => a - b);
    check('kept from the middle', ys.length === 5 && near(ys[0], -40, 1e-9) && near(ys[4], 40, 1e-9), ys.join(','));
    const off = WP.layout({ screws: { mode: 'none' }, holes: { off: ['0,0', '1,1'] } });
    check('off keys drop two', off.live === 273, off.live + '');
  }

  console.log('6. modular');
  {
    const spec = { w: 500, h: 400, body: 'solid', modular: { on: true, bed: 'p1s' }, holes: { px: 40, py: 20, layout: 'stagger' }, screws: { mode: 'none' } };
    const L = WP.layout(spec);
    check('tiles no bigger than 246', L.tiles.every(t => t.x1 - t.x0 <= 246 + 1e-6 && t.y1 - t.y0 <= 246 + 1e-6), L.tiles.map(t => (t.x1 - t.x0) + 'x' + (t.y1 - t.y0)).join(' '));
    const centres = new Set(L.holes.map(h => h.x)), rowsY = new Set(L.holes.map(h => h.y));
    check('seams on slot centre lines', L.seamX.every(x => centres.has(x)) && L.seamY.every(y => rowsY.has(y)), 'x ' + L.seamX.join(',') + ' y ' + L.seamY.join(','));
    const r = WP.make(wasm, spec);
    const whole = WP.make(wasm, Object.assign({}, spec, { modular: { on: false } }));
    const sum = r.parts.reduce((a, p) => a + vol(p.soup), 0);
    check(r.parts.length + ' tiles, all closed', r.ok && r.parts.every(p => closed(p.soup) === 0));
    check('tiles add up to the whole plate', near(sum, vol(whole.parts[0].soup), 1), (sum / 1000).toFixed(2) + ' vs ' + (vol(whole.parts[0].soup) / 1000).toFixed(2) + ' cm³');
    const big = WP.layout({ w: 300, h: 300 });
    check('too big for the bed warns', big.warnings.some(w => /bigger than the P1S bed/.test(w)), big.warnings.join('; '));
  }

  console.log('7. imports');
  {
    /* a 100 x 50 rectangle whose right side bulges out into a half circle (bulge 1 on the segment from (100,0) to (100,50)) */
    const dxf = ['0', 'SECTION', '2', 'ENTITIES', '0', 'LWPOLYLINE', '90', '4', '70', '1',
      '10', '0', '20', '0', '10', '100', '20', '0', '42', '1', '10', '100', '20', '50', '10', '0', '20', '50', '0', 'ENDSEC', '0', 'EOF'].join('\n');
    const d = WP.fromDXF(dxf);
    check('DXF read', d.ok, d.ok ? d.size.w.toFixed(1) + ' x ' + d.size.h.toFixed(1) : d.reason);
    check('bulge followed (125 wide)', d.ok && near(d.size.w, 125, 0.05) && near(d.size.h, 50, 0.05));
    const r = WP.make(wasm, { shape: 'outline', outline: d.outline, w: 250, holes: { px: 20, py: 20 }, screws: { mode: 'none' } });
    check('made from it, scaled to 250 wide', r.ok && near(bounds(r.parts[0].soup).x, 250, 0.1) && near(bounds(r.parts[0].soup).y, 100, 0.2) && closed(r.parts[0].soup) === 0, r.ok ? r.text : r.reason);
    const sq = WP.fromLoops([[[0, 0], [10, 0], [10, 10], [0, 10]], [[0, 0], [40, 0], [40, 20], [0, 20]]]);
    check('SVG loops: the biggest wins', sq.ok && near(sq.size.w, 40, 1e-9) && near(sq.size.h, 20, 1e-9));
  }

  console.log('8. refusals');
  {
    const a = WP.layout({ thick: 1 });
    check('too thin', !a.ok && /at least 1.5 mm/.test(a.reason), a.reason);
    const b = WP.layout({ holes: { px: 4 } });
    check('pitch under the slot', !b.ok && /pitch/.test(b.reason), b.reason);
    const c = WP.layout({ shape: 'outline' });
    check('no outline yet', !c.ok && /import/.test(c.reason), c.reason);
    const d = WP.layout({ body: 'shell', rim: 0.5 });
    check('rim too thin', !d.ok && /rim/.test(d.reason), d.reason);
    const e = WP.make(null, {});
    check('no kernel', !e.ok && /kernel/.test(e.reason), e.reason);
  }

  console.log(fails ? '\nFAIL: ' + fails + ' gate(s)' : '\nall gates held');
  process.exit(fails ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
