/* nso_stack.js, headless (npm run stack:test): tiers and separators, then the real slicer on them.
   What must hold for a stack to print AND come apart: every tier on a whole layer, one empty layer
   under and over each separator, the separator typed support + interface, its sheet over the whole
   underside; a piece that cannot carry itself is refused.                                        */
const path = require('path');
const K = require('../nso_stack.js'), SL = require('../nso_slicer.js');
let fails = 0;
const check = (n, ok, x) => { console.log((ok ? 'ok   ' : 'FAIL ') + n + (x != null ? '  ' + x : '')); if (!ok) fails++; };

/* a prism on `out` (counter-clockwise), its top outline `top` */
function prism(out, h, dx, dy, top) {
  top = top || out; const s = [], n = out.length, P = (q, z) => [q[0] + dx, q[1] + dy, z], c = [0, 0];
  for (let i = 0; i < n; i++) {
    const a = out[i], b = out[(i + 1) % n], A = top[i], B = top[(i + 1) % n];
    [[P(c, 0), P(b, 0), P(a, 0)], [P(c, h), P(A, h), P(B, h)], [P(a, 0), P(b, 0), P(B, h)], [P(a, 0), P(B, h), P(A, h)]].forEach(t => t.forEach(v => s.push(...v)));
  }
  return Float32Array.from(s);
}
const sq = r => [[-r, -r], [r, -r], [r, r], [-r, r]];
const star = Array.from({ length: 10 }, (_, i) => { const a = i * Math.PI / 5, r = i % 2 ? 7.5 : 16.5; return [-r * Math.sin(a), r * Math.cos(a)]; });
const near = (a, b) => Math.abs(a - b) < 1e-6;

(async () => {
  const W = await SL.loadKernel({});
  const o = { layerMm: 0.2, firstLayerMm: 0.2, maxZ: 180 };

  // ---- the levels
  [[1.6, 0.2], [4, 0.2], [20, 0.2], [3.1, 0.2], [1.6, 0.28], [5, 0.12]].forEach(([H, h]) => {
    const lv = K.levels(H, 4, 180, { layerMm: h, firstLayerMm: 0.2 });
    const g = Math.ceil(0.2 / h - 0.01) * h;      // the 0.2 mm gap in whole layers
    const whole = z => { const n = (z - 0.2) / h; return Math.abs(n - Math.round(n)) < 1e-4; };
    const air = lv.separators.every((s, i) => s.z0 - (lv.tiers[i] + H) >= g - 0.05 * h && s.z0 - (lv.tiers[i] + H) < g + h && near(lv.tiers[i + 1] - s.z1, g));
    check('levels: ' + H + ' mm at ' + h + ': every tier on a layer, the gap of air both sides', lv.count === 4 && lv.tiers.slice(1).every(whole) && air, JSON.stringify(lv.tiers));
  });
  const wide = K.levels(4, 2, 180, { layerMm: 0.2, firstLayerMm: 0.2, topGapMm: 0.33 });
  check('a 0.33 mm support gap (PETG) is two whole layers', near(wide.tiers[1] - wide.separators[0].z1, 0.4));
  const full = K.levels(1.6, 0, 180, o);
  check('Max fills the height and never passes it', full.tiers[full.count - 1] + 1.6 <= 180 && full.tiers[full.count - 1] + full.step + 1.6 > 180, full.count + ' high');

  // ---- two boxes 1 mm apart and two stars, three high, sliced
  const pcs = [{ key: 0, name: 'a', soup: prism(sq(10), 4, 40, 40) }, { key: 1, name: 'b', soup: prism(sq(10), 4, 61, 40) }, { key: 2, name: 's', soup: prism(star, 4, 50, 80) }];
  const pl = K.plan(W, pcs, Object.assign({ tiers: 3 }, o));
  check('three high: two copies each, nothing refused', pl.tiers.length === 6 && !pl.refused.length);
  check('pieces of one height share a sheet a level', pl.separators.length === 2 && pl.separators[0].keys.length === 3);
  check('the sheet spans the 1 mm gap between the boxes', pl.separators[0].areaMm2 > 20 * 41 + 200, pl.separators[0].areaMm2.toFixed(0) + ' mm2');
  const objs = pcs.map(p => ({ name: p.name, soup: p.soup, key: p.key, role: 'part' }));
  pl.tiers.forEach((t, i) => objs.push({ name: 't' + i, soup: pcs[t.key].soup.map((v, j) => j % 3 === 2 ? v + t.z : v), key: 100 + i, role: 'part' }));
  pl.separators.forEach((s, i) => objs.push({ name: 'sep' + i, soup: s.soup, key: 200 + i, role: 'support' }));
  const r = SL.sliceObjects(objs, SL.defaultsFor(0.4, { supportInterfaceRule: 'column', supportInterfaceLayers: K.INTERFACE, supportGapMm: 0.2, supportInterfaceAngle: 'studio36', supportLayerMaxMm: 0 }), W);
  const at = {}, len = {};
  r.objects.forEach(ob => ob.layers.forEach(L => (L.paths || []).forEach(p => { const k = L.printZ.toFixed(2); (at[k] = at[k] || new Set()).add((ob.role === 'support' ? '' : 'part ') + p.feature);
    if (ob.role === 'support') { let d = 0; for (let i = 1; i < p.pts.length; i++) d += Math.hypot(p.pts[i][0] - p.pts[i - 1][0], p.pts[i][1] - p.pts[i - 1][1]); (len[k] = len[k] || {})[p.feature] = (len[k][p.feature] || 0) + d; } })));
  const has = (z, f) => at[z] && at[z].has(f), none = z => !at[z];
  check('sliced, no conflicts', r.ok && !r.conflicts.length);
  [[4.0, 4.2, [4.4, 4.6, 4.8], 5.0, 5.2], [9.0, 9.2, [9.4, 9.6, 9.8], 10.0, 10.2]].forEach((z, i) => {
    const f = v => v.toFixed(2);
    check('seam ' + (i + 1) + ': solid top, air, support, interface x2, air, the next tier bridged on',
      has(f(z[0]), 'part Top surface') && none(f(z[1])) && has(f(z[2][0]), 'Support') && has(f(z[2][1]), 'Support interface') && has(f(z[2][2]), 'Support interface') &&
      none(f(z[3])) && has(f(z[4]), 'part Bridge'), [z[0], z[1], ...z[2], z[3], z[4]].map(v => f(v) + ':' + (at[f(v)] ? [...at[f(v)]].join('/') : '-')).join(' | '));
  });

  check('the top interface is under the whole tier, every sheet', ['4.80', '9.80'].every(k => len[k]['Support interface'] > 5 * (len[k].Support || 0)), ['4.80', '9.80'].map(k => JSON.stringify(len[k])).join(' '));

  // ---- different heights: each its own steps, no sheet through a neighbour
  const mix = K.plan(W, [{ key: 0, name: 'low', soup: prism(sq(10), 2, 0, 0) }, { key: 1, name: 'high', soup: prism(sq(10), 9, 21, 0) }, { key: 2, name: 'low2', soup: prism(sq(10), 2, 42, 0) }], Object.assign({ tiers: 0 }, o, { maxZ: 30 }));
  check('mixed heights: the low ones go higher', mix.counts[0] > mix.counts[1] && mix.counts[1] >= 2, JSON.stringify(mix.counts));
  const inHigh = mix.separators.filter(s => s.keys.includes(0)).some(s => { for (let i = 0; i < s.soup.length; i += 3) if (s.soup[i] > 11 && s.soup[i] < 31) return true; return false; });
  check('...and no low sheet cuts into the high piece', !inHigh);

  // ---- refused, with a reason
  const no = K.plan(W, [
    { key: 0, name: 'cone', soup: prism(sq(10), 8, 0, 0, sq(3)) }, { key: 1, name: 'ball foot', soup: prism(sq(1), 8, 30, 0, sq(10)) }, { key: 2, name: 'tall', soup: prism(sq(10), 100, 60, 0) },
  ], Object.assign({ tiers: 2 }, o));
  check('a cone, a point and a piece over half the build stay one high, each with its why', no.refused.length === 3 && !no.tiers.length && !no.separators.length, no.refused.map(q => q.why).join(' | '));
  const bev = K.plan(W, [{ key: 0, name: 'bevel', soup: prism(sq(10), 4, 0, 0, sq(9.2)) }], Object.assign({ tiers: 2 }, o));
  check('a 0.8 mm bevelled top still carries', bev.tiers.length === 1 && !bev.refused.length);

  console.log(fails ? fails + ' FAILED' : 'all passed');
  process.exit(fails ? 1 : 0);
})();
