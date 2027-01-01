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
  [[1.6, 0.2, 0.2], [4, 0.2, 0.33], [20, 0.2, 0.25], [3.1, 0.2, 0.2], [1.6, 0.28, 0.2], [5, 0.12, 0.27]].forEach(([H, h, g]) => {
    const o = { layerMm: h, firstLayerMm: 0.2, topGapMm: g, bottomGapMm: g }, lv = K.levels(H, 4, 180, o), R = K.recipe(o);
    const whole = z => { const n = (z - 0.2) / h; return Math.abs(n - Math.round(n)) < 1e-4; };
    check('levels: ' + H + ' mm at ' + h + ', gap ' + g + ': every tier on a layer, the gap over each separator, its layers printable',
      lv.count === 4 && lv.tiers.slice(1).every(whole) && lv.separators.every((s, i) => near(lv.tiers[i + 1] - s.z1, g)) && R.sheetLayer >= 0.15 - 1e-9 && R.sheetLayer <= 0.28, JSON.stringify(lv.tiers) + ' sheet layer ' + R.sheetLayer.toFixed(3));
  });

  // ---- the Z gap, as sliced: to a hundredth of a millimetre, over and under every separator
  const gaps = (H, h, top, bot, more) => {
    const P = [{ key: 0, name: 'a', soup: prism(sq(8), H, 60, 60) }, { key: 1, name: 'b', soup: prism(sq(8), H, 77, 60) }], o = { layerMm: h, firstLayerMm: 0.2, tiers: 3, maxZ: 180, topGapMm: top, bottomGapMm: bot };
    const pl = K.plan(W, P, o), ob = P.map(p => ({ name: p.name, soup: p.soup, key: p.key, role: 'part' }));
    pl.tiers.forEach((t, i) => ob.push({ name: 't', soup: P[t.key].soup.map((v, j) => j % 3 === 2 ? v + t.z : v), key: 10 + i, role: 'part' }));
    pl.separators.forEach((s, i) => ob.push({ name: 's', soup: s.soup, key: 50 + i, role: 'support', slabLayers: K.LAYERS, supportGapMm: top, supportBottomGapMm: bot }));
    const r = SL.sliceObjects(ob, SL.defaultsFor(0.4, Object.assign({ layerMm: h, firstLayerMm: 0.2, supportInterfaceRule: 'column', supportInterfaceLayers: 2, supportGapMm: 0.2, supportInterfaceAngle: 'studio36', supportFirstLayerGapMm: 0.3 }, more)), W);
    const L = []; r.objects.forEach(q => q.layers.forEach(l => { if ((l.paths || []).length) L.push({ lo: l.printZ - l.h, hi: l.printZ, sup: q.role === 'support', f: [...new Set(l.paths.map(p => p.feature))].join() }); }));
    const s = L.filter(l => l.sup).sort((a, b) => a.hi - b.hi), p = L.filter(l => !l.sup), out = [];
    for (let i = 0; i + 2 < s.length; i += 3) out.push([s[i].lo - Math.max(...p.filter(l => l.hi < s[i].hi).map(l => l.hi)), Math.min(...p.filter(l => l.lo > s[i + 2].lo).map(l => l.lo)) - s[i + 2].hi]);
    return { out, n: s.length, typed: s.every((l, i) => l.f === (i % 3 ? 'Support interface' : 'Support')), clean: r.ok && !r.conflicts.length };
  };
  [[4, 0.2, 0.2], [4, 0.2, 0.22], [4, 0.2, 0.25], [4, 0.2, 0.27], [4, 0.2, 0.3], [4, 0.2, 0.33], [4, 0.2, 0.1], [1.5, 0.2, 0.25], [4.1, 0.2, 0.25], [4.07, 0.2, 0.33], [4.13, 0.2, 0.33], [4, 0.12, 0.25], [4.2, 0.28, 0.33]].forEach(([H, h, g]) => {
    [0, 0.28].forEach(mx => {
      const q = gaps(H, h, g, g, { supportLayerMaxMm: mx });
      check('Z gap ' + g + ' (piece ' + H + ', layers ' + h + (mx ? ', supports on their own layers' : '') + ')', q.clean && q.n === 6 && q.typed && q.out.every(e => e.every(v => Math.abs(v - g) < 0.005)), q.out.map(e => e.map(v => v.toFixed(3)).join('/')).join(' '));
    });
  });
  const two = gaps(4, 0.2, 0.33, 0.2, {});
  check('a gap over that differs from the one under', two.out.every(e => Math.abs(e[0] - 0.2) < 0.005 && Math.abs(e[1] - 0.33) < 0.005), JSON.stringify(two.out));
  // ---- what touches the piece below (the first printed stack welded: its lowest layer was a solid sheet)
  {
    const P = [{ key: 0, name: 'd', soup: prism(Array.from({ length: 64 }, (_, i) => [23 * Math.cos(i * Math.PI / 32), 23 * Math.sin(i * Math.PI / 32)]), 4, 60, 60) }, { key: 1, name: 'small', soup: prism(sq(2.6), 4, 100, 60) }];
    const pl = K.plan(W, P, { layerMm: 0.2, firstLayerMm: 0.2, tiers: 2, maxZ: 180, topGapMm: 0.33, bottomGapMm: 0.33 }), ob = P.map(p => ({ name: p.name, soup: p.soup, key: p.key, role: 'part' }));
    pl.tiers.forEach((t, i) => ob.push({ name: 't', soup: P[t.key].soup.map((v, j) => j % 3 === 2 ? v + t.z : v), key: 10 + i, role: 'part' }));
    pl.separators.forEach((s, i) => ob.push({ name: 's', soup: s.soup, key: 50 + i, role: 'support', slabLayers: K.LAYERS, supportGapMm: 0.33, supportBottomGapMm: 0.33 }));
    const r = SL.sliceObjects(ob, SL.defaultsFor(0.4, { supportInterfaceRule: 'column', supportInterfaceLayers: 2, supportInterfaceAngle: 'studio36' }), W);
    const L = r.objects.find(q => q.slab).layers.filter(l => (l.paths || []).length), len = (p, f) => { let d = 0; for (let i = 1; i < p.pts.length; i++) { const a = p.pts[i - 1], b = p.pts[i]; if (!f || f(a, b)) d += Math.hypot(b[0] - a[0], b[1] - a[1]); } return d; };
    const big = p => p.pts[0][0] < 90, cover = L[0].paths.filter(big).reduce((n, p) => n + len(p), 0) * 0.42 / (Math.PI * 23 * 23);
    check('the separator stands on feet: under a quarter of the piece below is touched', L.length === 3 && cover > 0.1 && cover < 0.25, (100 * cover).toFixed(0) + ' %');
    const dir = l => { let b = 0, a = 0; l.paths.filter(big).forEach(p => { for (let i = 1; i < p.pts.length; i++) { const dx = p.pts[i][0] - p.pts[i - 1][0], dy = p.pts[i][1] - p.pts[i - 1][1], d = Math.hypot(dx, dy); if (d > b) { b = d; a = Math.atan2(dy, dx); } } }); return a; };
    check('...which cross the lines of the sheet over them', Math.abs(Math.cos(dir(L[0]) - dir(L[1]))) < 0.05);
    const ys = []; L[0].paths.filter(big).forEach(p => { for (let i = 1; i < p.pts.length; i++) if (Math.abs(Math.cos(Math.atan2(p.pts[i][1] - p.pts[i - 1][1], p.pts[i][0] - p.pts[i - 1][0]) - dir(L[0]))) > 0.999) ys.push(-p.pts[i][0] * Math.sin(dir(L[0])) + p.pts[i][1] * Math.cos(dir(L[0]))); });
    ys.sort((a, b) => a - b);
    check('...no span over 2.5 mm, and the outermost at the edge', Math.max(...ys.slice(1).map((y, i) => y - ys[i])) <= 2.51 && ys[ys.length - 1] - ys[0] > 44.5, ys.length + ' feet');
    check('a small piece gets feet too', L[0].paths.some(p => !big(p)));
  }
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
  pl.separators.forEach((s, i) => objs.push({ name: 'sep' + i, soup: s.soup, key: 200 + i, role: 'support', slabLayers: K.LAYERS, supportGapMm: 0.2, supportBottomGapMm: 0.2 }));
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
