#!/usr/bin/env node
/*
 * print:calibrate - the Print card's Calibrate section (app-calibrate.js, docs/CALIBRATION.md) and what the planner does for it.
 *
 *   node tools/nso_calibrate_test.js
 *
 *   1  the test models are closed shells, facing out
 *   2  each test's plan: its bands, its rows, one test at a time; hardened steel starts the tower hotter; a band outside the filament's range
 *      is refused
 *   3  each result: what it writes into the record (the flow ratio from the ratio the squares were printed at)
 *   4  the store: one record per printer x nozzle x material x filament x spool; spools listed; forget
 *   5  the advice: the fan's swing in words (ELEGOO PETG's 40 - 90 %), hardened steel, a filled spool
 *   6  the planner, through app-print.js build(): a fan test, a PA test, a dialed-in K, the fan cap, the flow squares - and an untouched card
 *      still slices without any of it
 *   2b the quick start: the first layer print and its outcomes, the three-band temperature, flow ratio and cooling prints
 *   7  the markup: Print / Calibrate at the top of the card, the panel's groups and tests, the four rows, the script after app-print.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const L = require('./print-planner/lib.js');
const { ROOT } = L;
const PRINT = require(path.join(ROOT, 'app-print.js'));
const CAL = require(path.join(ROOT, 'app-calibrate.js'));

let pass = 0, fail = 0;
function check(label, ok, detail) {
  if (ok) pass++; else fail++;
  console.log('  ' + (ok ? 'ok    ' : 'FAIL  ') + label + (detail !== undefined && (!ok || process.env.VERBOSE) ? '\n          ' + detail : ''));
}
function section(t) { console.log('\n== ' + t); }

/** Closed and facing out: every edge used once each way, and a positive volume. */
function shellCheck(soup) {
  const key = (i) => soup[i].toFixed(4) + ',' + soup[i + 1].toFixed(4) + ',' + soup[i + 2].toFixed(4);
  const edges = new Map();
  let vol = 0;
  for (let t = 0; t < soup.length; t += 9) {
    const v = [key(t), key(t + 3), key(t + 6)];
    for (let k = 0; k < 3; k++) {
      const e = v[k] + '>' + v[(k + 1) % 3];
      edges.set(e, (edges.get(e) || 0) + 1);
    }
    const a = [soup[t], soup[t + 1], soup[t + 2]], b = [soup[t + 3], soup[t + 4], soup[t + 5]], c = [soup[t + 6], soup[t + 7], soup[t + 8]];
    vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  let open = 0;
  for (const [e, n] of edges) { const [p, q] = e.split('>'); if (n !== 1 || edges.get(q + '>' + p) !== 1) open++; }
  return { open, vol };
}

/** A memory storage, as localStorage. */
function memStorage() { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); } }; }

async function main() {
  const tpl = PRINT.nsoBaseline(await L.a1Template());
  const a1 = L.printer('a1mini-0.4');
  const ctxFor = (filament, more) => Object.assign({ printer: 'a1mini', nozzle: 0.4, nozzleMaterial: 'stainless', filament, spool: '',
    base: PRINT.filamentBase(tpl, filament), rows: PRINT.cleanSettings(Object.assign(PRINT.settingsFromConfig(tpl), { filament })) }, more || {});

  section('1. The test models are closed shells, facing out');
  {
    const b = shellCheck(CAL.box(0, 0, 0, 10, 20, 3));
    check('a box: closed, volume 600 mm3', b.open === 0 && Math.abs(b.vol - 600) < 1e-6, JSON.stringify(b));
    const r = shellCheck(CAL.ring(40, 40, 1.2, 0.6, 10));
    check('a ring: closed, the wall\'s volume', r.open === 0 && Math.abs(r.vol - (40 * 40 - 37.6 * 37.6) * 9.4) < 1e-3, JSON.stringify(r));
    const c = shellCheck(CAL.cup(100, 14, 30, 1.2, 0.6));
    check('the max flow bar (a floor and a ring on it): closed', c.open === 0 && c.vol > 0, JSON.stringify(c));
    const cv = shellCheck(CAL.cup(40, 40, 10, 1.2, 0.6));
    check('...its volume: the floor and the walls over it', Math.abs(cv.vol - (40 * 40 * 0.6 + (40 * 40 - 37.6 * 37.6) * 9.4)) < 1e-3, JSON.stringify(cv));
    /* the tower is boxes stacked face to face (as app-print.js's brace is prisms): each box closed on its own, 12 triangles */
    const tw = CAL.tempTower(6, 8), boxes = [];
    for (let i = 0; i < tw.length; i += 108) boxes.push(shellCheck(tw.slice(i, i + 108)));
    check('the temperature tower: 20 boxes (two posts and a slab a band, and a seam rib behind each post), each closed, facing out', boxes.length === 20 && boxes.every(b => b.open === 0 && b.vol > 0),
      JSON.stringify(boxes.filter(b => b.open || b.vol <= 0)));
    let top = 0; for (let i = 2; i < tw.length; i += 3) top = Math.max(top, tw[i]);
    check('...48 mm tall: 6 bands of 8', Math.abs(top - 48) < 1e-9);
  }

  section('2. Each test\'s plan');
  {
    const pla = ctxFor('profile'), petg = ctxFor('elegoo-petg');
    const T = id => CAL.test(id);
    check('the tests after the short ones: max flow, pressure advance, the outer and inner wall speeds, small perimeters, the fuzzy skin wall, the walls and infill grid, cooling, retraction, the three support distances, then first layers fan, elephant foot, bed, waves, the wave stair, the step-back limit, the nonplanar domes, the two ironing cards, clarity and the torture tests',
      CAL.TESTS.map(t => t.id).join(',') === 'maxflow,pa,wallout,wallin,smallperim,fuzzy,wallfill,fan,retract,suptop,supbot,supxy,firstfan,efoot,zoff,shrink,bridgeflow,bed,waves,stair,wavestep,npdome,ironflat,ironcurve,clarity,torture', CAL.TESTS.map(t => t.id).join(','));
    /* WALL SPEEDS (the owner, 2026-12-16): from half the row's speed up to the most the wall reaches - the printer, the max flow over the bead,
       on the square the wall's acceleration along a side */
    {
      const wc = Object.assign({}, pla, { layerMm: 0.2, wallMm: 0.42, innerWallMm: 0.45, maxXY: 500, outerAccel: 5000, innerAccel: 5000,
        rows: Object.assign({}, pla.rows, { outerSpeed: 200, innerSpeed: 300, maxFlow: 21 }) });
      const wo = T('wallout'), wi = T('wallin'), po = wo.params(wc), pi = wi.params(wc);
      const top = 21 / ((0.42 - 0.2) * 0.2 + Math.PI * 0.04 / 4), topI = 21 / ((0.45 - 0.2) * 0.2 + Math.PI * 0.04 / 4);
      check('the outer wall tower: from half the row\'s 200 mm/s, 5 mm bands, its last band at or under the max flow\'s ' + Math.round(top) + ' mm/s over the outer bead',
        po.start === 100 && po.band === 5 && po.shape === 'square' && po.start + (po.bands - 1) * po.step <= top && po.start + po.bands * po.step > top - po.step && po.bands >= 5, JSON.stringify(po));
      check('...the inner: from half of the most it reaches when the row (300) is past it, up to the inner bead\'s ' + Math.round(topI),
        pi.start === Math.round(topI * 0.05) * 10 && pi.start + (pi.bands - 1) * pi.step <= topI, JSON.stringify(pi));
      const slow = wo.params(Object.assign({}, wc, { outerAccel: 500 }));
      check('...a slow wall acceleration caps the square at what it reaches up a 40 mm side (sqrt(500 x 38) = 138 mm/s); the round has no corners to stop at',
        slow.start + (slow.bands - 1) * slow.step <= Math.sqrt(500 * 38) + 1e-6 && wo.plan(Object.assign({}, wc, { outerAccel: 500 }), slow).words.indexOf('500 mm/s\u00b2') > 0 &&
        wo.plan(Object.assign({}, wc, { outerAccel: 500 }), Object.assign({}, slow, { shape: 'round' })).words.indexOf('max flow') > 0, JSON.stringify(slow));
      const so = wo.plan(wc, po), si = wi.plan(wc, Object.assign({}, pi, { shape: 'round' }));
      check('...its rows: the outer wall speed test (start, step, band), every other test off; the inner\'s its own row',
        so.rows.outerSpeedTest === [po.start, po.step, 5].join(', ') && so.rows.innerSpeedTest === '' && so.rows.paTest === '' &&
        si.rows.innerSpeedTest === [pi.start, pi.step, 5].join(', ') && si.rows.outerSpeedTest === '', JSON.stringify([so.rows, si.rows]));
      check('...a band a speed, named for it; a band past the reach says it is held', so.bands.length === po.bands && so.bands[1].value === po.start + po.step && so.bands[1].fromZ === 5 &&
        / mm\/s$/.test(so.bands[0].label) && wo.plan(wc, { start: 250, step: 50, bands: 3, band: 5 }).bands[2].label.indexOf('held at ' + Math.round(top)) > 0, JSON.stringify(so.bands.slice(0, 2)));
      check('...a square tower and a round cylinder: four-line walls (an outer and an inner each side)',
        /^Outer wall speed tower /.test(so.pieces[0].name) && /^Inner wall speed cylinder /.test(si.pieces[0].name) && /four lines \(1\.61 mm/.test(so.words), so.words);
      /* THE TOWER'S SIZE (the owner, 2026-12-18: "make the tests layers take 8 seconds" - "One bigger tower"): as big as the fastest band needs
         for a layer of the filament's own layer time - its walls' length over their speeds - never under the stock 40 mm / 50 mm, no more than the plate takes */
      {
        const across = pl => { const so2 = pl.pieces[0].soup; let x0 = Infinity, x1 = -Infinity; for (let i = 0; i < so2.length; i += 3) { x0 = Math.min(x0, so2[i]); x1 = Math.max(x1, so2[i]); } return x1 - x0; };
        const cool = t => Object.assign({}, wc, { cooling: { slow_down_for_layer_cooling: '1', slow_down_layer_time: String(t) }, bedMm: 180, outerSpeed: 200, innerSpeed: 300 });
        const p3 = { start: 100, step: 25, bands: 9, band: 10, shape: 'square' }, Tw = 1.61, vTop = Math.min(300, top), vIn = Math.min(300, topI);
        const want = 8 / (1 / vTop + 1 / vIn) / 8 + Tw, s8 = across(wo.plan(cool(8), p3)), s4 = across(wo.plan(cool(4), p3));
        const layerS = side => 8 * (side - Tw) * (1 / vTop + 1 / vIn);
        check('...the square sized for the filament\'s 8 s a layer at its fastest band (' + Math.round(s8) + ' mm: ' + layerS(s8).toFixed(1) + ' s), half that for 4 s, said so',
          s8 >= want - 0.01 && s8 < want + 2 && layerS(s8) >= 8 && s4 < s8 && /takes the filament's 8 s or more/.test(wo.plan(cool(8), p3).words), JSON.stringify({ s8, s4, want }));
        const off = Object.assign(cool(8), { cooling: { slow_down_for_layer_cooling: '0', slow_down_layer_time: '8' } }), slowBands = { start: 10, step: 5, bands: 3, band: 5, shape: 'square' };
        check('...the stock 40 mm with no layer time to make, and for bands slow enough already; the round 50 mm',
          Math.round(across(wo.plan(off, p3))) === 40 && Math.round(across(wo.plan(cool(8), slowBands))) === 40 &&
          Math.round(across(wo.plan(cool(8), Object.assign({}, slowBands, { shape: 'round' })))) === 50, JSON.stringify([across(wo.plan(off, p3)), across(wo.plan(cool(8), slowBands))]));
        const tiny = Object.assign(cool(30), { bedMm: 120 }), tp = wo.plan(tiny, p3);
        check('...no bigger than the plate takes (a 120 mm plate: 80 mm), and then it says the layer falls short and the Cool wait makes it up',
          Math.round(across(tp)) === 80 && /Even this big .* under the filament's 30 s - a Cool wait of 30 s/.test(tp.words), tp.words);
        const rp = wi.plan(cool(8), Object.assign({}, pi, { shape: 'round' })), segsAcross = across(rp);
        check('...the round grows the same way, its facets no wider than the stock cylinder\'s (' + Math.round(segsAcross) + ' mm)', segsAcross > 50 && /mm cylinder/.test(rp.words), rp.words);
      }
      /* THE FUZZY SKIN WALL (the owner, 2026-12-18): a standing wall, a column each noise type, rows thickness and feature size together */
      {
        const fz = T('fuzzy'), fp = fz.params(pla), fpl = fz.plan(pla, fp), sw = fpl.pieces.slice(1);
        const names = ['Billow', 'Perlin', 'Ridged', 'Voronoi', 'Classic'];
        check('the fuzzy wall: 30 tiles, 5 noise types by 6 rows - thickness 0.1 - 0.6 with feature size 0.1, 0.4, 0.9, 1.6, 2.5, 3.6 (the photo\'s), the wall first and smooth, each tile Contour at its own',
          fpl.pieces.length === 31 && fpl.pieces[0].name === 'Fuzzy skin wall' && !fpl.pieces[0].printOver && sw.length === 30 &&
          JSON.stringify(sw.slice(0, 5).map(p => p.printOver.fuzzyNoise)) === '["billow","perlin","ridgedmulti","voronoi","classic"]' &&
          JSON.stringify(sw.filter((p, k) => k % 5 === 0).map(p => [p.printOver.fuzzyThick, p.printOver.fuzzyScale])) === '[[0.1,0.1],[0.2,0.4],[0.3,0.9],[0.4,1.6],[0.5,2.5],[0.6,3.6]]' &&
          sw.every(p => p.printOver.fuzzy === 'external' && p.printOver.fuzzyDist === 0.8 && p.printOver.fuzzyFirst === false) && sw[0].name === 'Fuzzy skin Billow F0.1 T0.1',
          JSON.stringify(sw.slice(0, 6).map(p => [p.name, p.at, p.printOver])));
        /* facing -x: the wall thin in x, long in y; Billow at +y (the reader's left, looking at it from -x), the rows up z */
        const bb = so => { const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (let i = 0; i < so.length; i += 3) for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], so[i + k]); b[k + 3] = Math.max(b[k + 3], so[i + k]); } return b; };
        const wb = bb(fpl.pieces[0].soup), tb = bb(sw[0].soup), tb5 = bb(sw[5].soup);
        check('...standing, facing -x (the A1 mini\'s bed swings it edge on): the wall 84 mm along y, the tiles out of its -x face, Billow at +y, the rows going up',
          Math.round(wb[4] - wb[1]) === 84 && wb[5] > 100 && sw[0].at[1] > sw[4].at[1] && Math.abs(sw[0].at[0] + tb[0] + 2) < 0.01 && Math.abs(sw[0].at[0] + tb[3] - 3.2) < 0.01 && tb5[2] > tb[2] + 10,
          JSON.stringify([wb, sw[0].at, tb]));
        check('...a reference since 2026-12-30 ("Fuzzy skin doesn\'t need any of the locks it has"): a tile a label, nothing to pick or lock; a record locked before still reads into the rows',
          fpl.bands.length === 30 && fpl.bands[7].label === 'Ridged \u00b7 F0.4 T0.2' && fz.noPick === true && !fz.result && !fz.resultWords &&
          CAL.RECORD_ROWS.fuzzyNoise === 'slice-set-fuzzy-noise' && CAL.RECORD_ROWS.fuzzyScale === 'slice-set-fuzzy-scale' && CAL.RECORD_ROWS.fuzzyThick === 'slice-set-fuzzy-thick',
          JSON.stringify(fpl.bands.slice(5, 8)));
        /* THE WALLS AND INFILL GRID (the owner's sketch, 2026-12-30: wall loops 1 - 5 down the side, infill 10 - 50 across, "for testing different TPU Shores") */
        { const wf = T('wallfill'), wp = wf.params(pla), wpl = wf.plan(pla, wp), ov = wpl.pieces.map(p => p.printOver);
          const ext = (pl) => { let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z = 0; pl.pieces.forEach(pc => { for (let i = 0; i < pc.soup.length; i += 3) { x0 = Math.min(x0, pc.soup[i] + pc.at[0]); x1 = Math.max(x1, pc.soup[i] + pc.at[0]); y0 = Math.min(y0, pc.soup[i + 1] + pc.at[1]); y1 = Math.max(y1, pc.soup[i + 1] + pc.at[1]); z = Math.max(z, pc.soup[i + 2]); } }); return [x1 - x0, y1 - y0, z].map(v => +v.toFixed(1)); };
          check('the walls and infill grid: 25 blocks 20 x 20 x 20, walls 1 - 5 from the back row forward, infill 10 - 50 % by 10 left to right, each its own - gyroid, no top; ' + ext(wpl).join(' x ') + ' mm on the plate; nothing to pick or lock',
            wpl.pieces.length === 25 && JSON.stringify(wp) === '{"from":10,"step":10,"to":50,"size":20,"height":20,"tops":0}' && wf.noPick === true && !wf.result && wpl.bands.length === 0 &&
            JSON.stringify(ov.slice(0, 5).map(o => [o.walls, o.density])) === '[[1,10],[1,20],[1,30],[1,40],[1,50]]' && JSON.stringify(ov.filter((o, k) => k % 5 === 0).map(o => o.walls)) === '[1,2,3,4,5]' &&
            ov.every(o => o.pattern === 'gyroid' && o.topLayers === 0 && o.topThick === 0) && wpl.pieces[0].at[1] > wpl.pieces[20].at[1] && wpl.pieces[0].at[0] < wpl.pieces[4].at[0] &&
            wpl.pieces[12].name === 'Walls and infill block 3 walls 30 %' && CAL.isTestPiece(wpl.pieces[12].name) && ext(wpl)[0] === 124 && ext(wpl)[1] <= 170 && ext(wpl)[2] === 20, JSON.stringify([wp, ov[0], ext(wpl)]));
          const w2 = wf.plan(pla, { from: 20, step: 20, to: 150, size: 60, height: 8, tops: 3 });
          check('...Block size and height, Top layers: 20 - 99 % by 20, 3 tops, 8 mm tall, no bigger than the bed has room for (' + ext(w2).join(' x ') + ')',
            JSON.stringify(w2.pieces.slice(0, 4).map(p => p.printOver.density)) === '[20,40,60,80]' && w2.pieces.length === 20 && w2.pieces.every(p => p.printOver.topLayers === 3) && ext(w2)[2] === 8 && ext(w2)[1] <= 170 && ext(w2)[0] <= 170, JSON.stringify(ext(w2)));
          /* FROM, STEP, TO (the owner, 2026-12-30: 5 - 50 spread over five gave uneven densities) */
          const dn = (pl) => pl.pieces.filter(p => p.printOver.walls === 1).map(p => p.printOver.density);
          const w3 = wf.plan(pla, { from: 5, step: 10, to: 50, size: 20, height: 20, tops: 0 }), w4 = wf.plan(pla, { from: 5, step: 5, to: 50, size: 20, height: 20, tops: 0 });
          check('...Infill step: 5 to 50 by 10 is 5, 15, 25, 35, 45 - the values typed, none past To', JSON.stringify(dn(w3)) === '[5,15,25,35,45]' && !/Not on the plate/.test(w3.words), JSON.stringify(dn(w3)));
          check('...more columns than the bed has room for: the blocks shrink (to 18 mm, a tab as wide as its numbers), the rest are named (' + ext(w4).join(' x ') + ')',
            dn(w4).length === 7 && dn(w4)[6] === 35 && /Not on the plate: 40, 45, 50 %/.test(w4.words) && ext(w4)[0] <= 170 && ext(w4)[1] <= 170 && /18 mm square/.test(w4.words), JSON.stringify([dn(w4), ext(w4)])); }
        const big = fz.plan(pla, { start: 0.05, step: 0.05, bands: 12, dstart: 2, dstep: 0.5 });
        check('...eight rows at most; the point distance the field\'s', big.pieces.length === 41 && big.pieces[1].printOver.fuzzyDist === 0.5, big.pieces.length);
      }
      check('...locking writes the row\'s speed', JSON.stringify(wo.result(wc, 180)) === '{"outerSpeed":180}' && JSON.stringify(wi.result(wc, 240)) === '{"innerSpeed":240}' &&
        CAL.RECORD_ROWS.outerSpeed === 'slice-set-outer-speed' && CAL.RECORD_ROWS.innerSpeed === 'slice-set-inner-speed');
    }
    const p0 = T('temp').params(pla), pH = T('temp').params(Object.assign({}, pla, { nozzleMaterial: 'hardened' }));
    check('the tower starts 10 C over the filament\'s own (PLA 220 -> 230), 5 C a band, down towards its lowest',
      p0.start === 230 && p0.step === -5 && p0.bands >= 2, JSON.stringify(p0));
    check('...and 10 C hotter again on hardened steel', pH.start === 240, JSON.stringify(pH));
    const tp = T('temp').plan(pla, p0);
    check('its rows: the temperature steps from the start, 8 mm bands; every other test off',
      tp.rows.nozzleTemp === 230 && tp.rows.tempStep === -5 && tp.rows.tempBand === 8 && tp.rows.flowTest === '' && tp.rows.paTest === '' && tp.rows.fanTest === '', JSON.stringify(tp.rows));
    check('its bands: one per 8 mm, each named for its temperature', tp.bands.length === p0.bands && tp.bands[1].fromZ === 8 && tp.bands[1].value === 225, JSON.stringify(tp.bands.slice(0, 2)));
    const bad = T('temp').plan(pla, { start: 310, step: -5, bands: 3 }), low = T('temp').plan(pla, { start: 150, step: -5, bands: 2 });
    check('a band past the hotend (310 °C) or under the filament\'s bottom is refused in words', !!bad.refused && /hotend goes to 300/.test(bad.refused) && !!low.refused, bad.refused + ' / ' + low.refused);
    /* 2026-12-10, the owner: "it's the top range I'm interested in finding" - past the filament's stated top, up to the hotend's 300, allowed and said */
    const top = T('temp').plan(pla, { start: 300, step: -10, bands: 3 }), hiP = (pla.base || {}).rangeHigh;
    check('the filament\'s stated range for the card, over Start and Stop (2026-12-10: "so I\'m not shooting in the dark")',
      CAL.rangeWords(Object.assign({}, pla, { filamentLabel: 'PLA', base: { rangeLow: 190, rangeHigh: 240, nozzleTemp: 220 } })) === 'PLA: 190 to 240 °C stated, 220 °C its own. A test can go past the top to the hotend\'s 300 °C, not under the bottom.' &&
      CAL.rangeWords({ base: {} }) === '');
    check('...past the filament\'s stated top (' + hiP + ' °C) up to the hotend\'s 300: printed, the card saying so', !top.refused && new RegExp('past the filament\'s stated top of ' + hiP).test(top.words), top.words);
    /* THE RETRACTION PINS (the owner, 2026-12-06, from a MakerWorld stringing test): two 6 mm round pins 34 mm apart on a base, the bands' tally
       on the fin off the left pin, facing front - every mark on the fin's face, none in the air beside it (2026-12-05: band 8's end marks
       floated on the old towers' P1S preview) */
    [8, 15].forEach(nb => {
      const rp = T('retract').plan(pla, Object.assign({}, T('retract').params(pla), { bands: nb })), sp = rp.pieces[0].soup;
      let lo = Infinity, hi = -Infinity, out = 0, marks = 0, pinL = [Infinity, -Infinity], pinR = [Infinity, -Infinity];
      for (let k = 0; k < sp.length; k += 3) {
        if (Math.abs(sp[k + 1] + 1.2) < 1e-6 && sp[k + 2] > 1) { lo = Math.min(lo, sp[k]); hi = Math.max(hi, sp[k]); }      /* the fin's front face */
        if (sp[k + 2] > 2 && Math.abs(sp[k + 1]) < 3.01 && sp[k] > -23.01 && sp[k] < -16.99) { pinL[0] = Math.min(pinL[0], sp[k]); pinL[1] = Math.max(pinL[1], sp[k]); }
        if (sp[k + 2] > 2 && Math.abs(sp[k + 1]) < 3.01 && sp[k] > 16.99) { pinR[0] = Math.min(pinR[0], sp[k]); pinR[1] = Math.max(pinR[1], sp[k]); }
      }
      /* a mark's points: in front of the fin (y -1.2 to -1.8, its relief), over the base, not on either pin's round wall or its rib */
      for (let k = 0; k < sp.length; k += 3) {
        const x = sp[k], y = sp[k + 1], z = sp[k + 2];
        if (!(y < -1.2 - 1e-6 && y > -1.81 && z > 1)) continue;
        if (Math.abs(Math.hypot(x + 20, y) - 3) < 1e-3 || Math.abs(Math.hypot(x - 20, y) - 3) < 1e-3) continue;
        marks++; if (x < lo - 1e-6 || x > hi + 1e-6) out++;
      }
      check('the retraction pins, ' + nb + ' bands: two 6 mm pins, 34 mm of air between them; every tally mark on the fin\'s face (' + (hi - lo).toFixed(1) + ' mm), none past its edges (' + out + ')',
        marks > 0 && out === 0 && Math.abs(pinR[0] - pinL[1] - 34) < 0.05, JSON.stringify([pinL, pinR, lo, hi, marks, out]));
    });
    /* THE MAX FLOW BAR (the owner's, 2026-12-06): its wall two lines, so no gap infill - a third of the old bar was, and at 32 mm3/s it asked
       891 mm/s of a 500 mm/s printer */
    /* ...ONE line now (the owner, 2026-12-07: the two-line track held 7 - 38 on the P1S four times; MakerWorld's one-wall track tore at 26) */
    check('the max flow wall is one line (the outer wall width, 0.42 mm, + 0.005: over the checker\'s 0.42, clear of the slicer\'s 0.441 one-line limit)',
      T('maxflow').plan(pla, T('maxflow').params(pla)).pieces[0].soup.length > 0 && CAL.MAXFLOW_WALL === 0.42);
    /* NO FIN (the owner, 2026-12-08: "there's not really an accurate way to read the fin in correlation to the track ... Do we even need the
       fin there" - read by layer): each shape is its one wall alone, and the card lists the bands by the layers they print on */
    {
      const sc = Math.min(1, ((pla.bedMm || 180) - 32) / 170), W = CAL.MAXFLOW_WALL + 0.005;
      const hp = T('maxflow').plan(pla, Object.assign(T('maxflow').params(pla), { shape: 'horseshoe' })), tp = T('maxflow').plan(pla, Object.assign(T('maxflow').params(pla), { shape: 'track' }));
      const H = hp.bands.length * 1;
      check('max flow, horseshoe and racetrack: the wall alone, no fin (the horseshoe\'s soup is its ring\'s, triangle for triangle)',
        hp.pieces[0].soup.length === CAL.pathRing(CAL.horseshoeLine(sc), W, H).length && tp.pieces[0].soup.length === CAL.stadiumRing(1, 1, W, H).length, hp.pieces[0].soup.length + ' / ' + tp.pieces[0].soup.length);
      const lay = CAL.layersOf({ firstLayerMm: 0.2, layerMm: 0.2 }), lay28 = CAL.layersOf({ firstLayerMm: 0.2, layerMm: 0.28 });
      check('...its bands listed by layer: at 0.2 mm, 0-1 mm is layers 1-5, 9-10 mm 46-50; at 0.28 mm (0.2 first) 0-1 mm is 1-3, 1-2 mm 4-7',
        hp.byLayer === true && lay(0, 1) === '1-5' && lay(9, 10) === '46-50' && lay28(0, 1) === '1-3' && lay28(1, 2) === '4-7', [lay(0, 1), lay(9, 10), lay28(0, 1), lay28(1, 2)].join(' '));
    }
    /* THE HORSESHOE (the owner's MakerWorld track, 2026-12-07: "I can hear every single ramp up"): a closed loop, no bend under 25 mm */
    {
      const hs = Object.assign({}, pla, { bedMm: 180 }), hp = Object.assign(T('maxflow').params(hs), { shape: 'horseshoe' }), hq = T('maxflow').plan(hs, hp);
      const line = CAL.horseshoeLine(1); let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, tight = Infinity;
      line.forEach(q => { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); });
      for (let k = 0; k < line.length; k++) {                          /* the tightest bend: three points' circle */
        const a = line[(k + line.length - 1) % line.length], b = line[k], c = line[(k + 1) % line.length];
        const ab = Math.hypot(b[0] - a[0], b[1] - a[1]), bc = Math.hypot(c[0] - b[0], c[1] - b[1]), ca = Math.hypot(a[0] - c[0], a[1] - c[1]);
        const cr = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
        if (cr > 1e-9) tight = Math.min(tight, ab * bc * ca / (4 * cr));
      }
      const sh = shellCheck(CAL.pathRing(line, 0.44, 3));
      let bx0 = Infinity, bx1 = -Infinity; const so = hq.pieces[0].soup; for (let i = 0; i < so.length; i += 3) { bx0 = Math.min(bx0, so[i]); bx1 = Math.max(bx1, so[i]); }
      check('the horseshoe: 170 x 154 mm at full size, no bend tighter than 24.5 mm, its wall a closed shell; on the A1 mini scaled into the bed, not turned (' +
        [x1 - x0, y1 - y0, tight].map(v => v.toFixed(1)) + ', ' + [bx0, bx1].map(v => v.toFixed(1)) + ')',
        Math.abs(x1 - x0 - 169.6) < 0.5 && Math.abs(y1 - y0 - 153.6) < 0.5 && tight > 24.5 && sh.open === 0 && sh.vol > 0 &&
          /Max flow horseshoe/.test(hq.pieces[0].name) && !hq.pieces[0].turn && bx0 > -82 && bx1 < 82 && /on a horseshoe, one wall/.test(hq.words), JSON.stringify(sh));
    }
    const mf = T('maxflow').plan(petg, T('maxflow').params(petg));
    check('max flow: the card\'s Flow test row, bands of whole layers near 1 mm (' + mf.rows.flowTest + '), a flow step apart, at the test\'s own layer and line (' + mf.rows.layer + ' / ' + mf.rows.lwOuter + ')',
      /^\d+(\.\d+)?, \d+(\.\d+)?, 1\.12$/.test(mf.rows.flowTest) && mf.pieces.length === 1 && mf.bands.length >= 5 && mf.bands.length <= 25 && mf.rows.layer === 0.28 && mf.rows.lwOuter === 0.6 && mf.layerMm === 0.28, mf.rows.flowTest);
    /* NO BAND PAST THE PRINTER'S TOP SPEED (the owner's P1S track, 2026-12-07: 18-42 mm3/s at 0.2 mm asked 580 mm/s of 500) */
    {
      /* ...AT THE TEST'S OWN LAYER AND LINE (the owner, 2026-12-13, a 0.2 nozzle on the A1 mini: "start at a usable number, and work up to a
         number that will potentially break the track" - at the card's 0.1 mm / 0.22 line its top was 13.3, the bands 13-17 past it) */
      const p1 = Object.assign({}, pla, { printer: 'p1s', bedMm: 256, nozzle: 0.4, maxLayerMm: 0.28, base: Object.assign({}, pla.base, { maxFlow: 30.6 }), layerMm: 0.2, wallMm: 0.42, maxXY: 500, perAxis: false });
      const pp = T('maxflow').params(p1), mp = T('maxflow').plan(p1, pp), topF = mp.bands[mp.bands.length - 1].value;
      check('max flow on the P1S, 0.4 nozzle (PLA Basic, 30.6): at 0.28 mm and a 0.6 line, from 18 by 2.5 to ' + topF + ' - under the 71.8 the line carries at 500 mm/s, and the words say so',
        pp.start === 18 && pp.step === 2.5 && topF === 70.5 && pp.top === 71.8 && /0\.28 mm layers and a 0\.6 mm line/.test(mp.words) && /top speed carries about 71\.8 mm³\/s, so each band runs faster/.test(mp.words), JSON.stringify([pp, mp.words]));
      const mini2 = Object.assign({}, pla, { bedMm: 180, nozzle: 0.2, maxLayerMm: 0.14, base: Object.assign({}, pla.base, { maxFlow: 21 }), layerMm: 0.1, wallMm: 0.22, maxXY: 500, perAxis: true });
      const q2 = T('maxflow').params(mini2), m2 = T('maxflow').plan(mini2, q2), f2 = m2.bands.map(b => b.value);
      check('...the 0.2 nozzle on the A1 mini: 0.14 mm layers, a 0.3 line, bands of 7 layers (0.98 mm), from ' + f2[0] + ' to ' + f2[f2.length - 1] + ' by 1, none past the diagonal\'s ' + q2.top,
        m2.rows.layer === 0.14 && m2.rows.lwOuter === 0.3 && /, 0\.98$/.test(m2.rows.flowTest) && f2[0] === 13 && f2[f2.length - 1] <= q2.top && f2[f2.length - 1] >= q2.top - 1 && q2.top === 25.4, JSON.stringify([q2, m2.rows]));
      check('...its layer and line are test rows the card puts back (Layer height, Outer wall line width)', CAL.maxflowGeom({ nozzle: 0.6 }).layer === 0.42 && CAL.maxflowGeom({ nozzle: 0.4, maxLayerMm: 0.24 }).layer === 0.24);
    }
    /* THE MAX FLOW RING (the owner, 2026-12-07: "just having corners threw the whole test off"): a stadium ring, no corner - every point of its
       outline either on a straight or on a round end; it fits the A1 mini's bed */
    {
      const so = CAL.turnSoup(mf.pieces[0].soup, mf.pieces[0].turn); let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (let k = 0; k < so.length; k += 3) { x0 = Math.min(x0, so[k]); x1 = Math.max(x1, so[k]); y0 = Math.min(y0, so[k + 1]); y1 = Math.max(y1, so[k + 1]); }
      const R = CAL.stadiumRing(150, 100, CAL.MAXFLOW_WALL, 5); let off = 0;
      for (let k = 0; k < R.length; k += 3) { const x = R[k], y = R[k + 1], dx = Math.max(0, Math.abs(x) - 25), r = Math.hypot(dx, y); if (!(Math.abs(r - 50) < 1e-3 || Math.abs(r - (50 - CAL.MAXFLOW_WALL)) < 1e-3)) off++; }
      /* ...and long (the owner, 2026-12-07: the 150 x 100 ring's 53 mm straights held all the way through): a racetrack on the diagonal,
         straights of 177 mm on the A1 mini, turned 45 degrees once merged, inside its 180 mm bed */
      check('...a corner-less racetrack (straights and round ends, nothing else) on the bed\'s diagonal: 177 mm straights, inside the A1 mini\'s bed', /^Max flow track/.test(mf.pieces[0].name) && off === 0 && mf.pieces[0].turn === -45 &&
        /straights of 177 mm/.test(mf.words) && x1 - x0 < 172 && y1 - y0 < 172, JSON.stringify([off, x1 - x0, y1 - y0]));
    }
    const pa = T('pa').plan(pla, T('pa').params(pla));
    check('pressure advance: the PA test row, 5 mm bands (2026-12-09: "more space between steps"); the dialed-in K left for the first layer', pa.rows.paTest === '0, 0.006, 5' && !('pa' in pa.rows), JSON.stringify(pa.rows));
    const fp = T('flow').plan(pla, { start: -10, step: 5, bands: 5 });
    check('flow ratio: five squares at a two-decimal ratio each (PLA 0.98: 0.88 ... 1.08), the list picks those ratios',
      JSON.stringify(fp.bands.map(b => b.value)) === '[0.88,0.93,0.98,1.03,1.08]' && fp.pieces[0].name === 'Flow ratio test -10.2 % (0.88)', fp.pieces.map(p => p.name).join('|'));
    const ofl = PRINT.objectFlowOf(fp.pieces.map(p => ({ name: p.name })));
    check('...each name\'s share of the ratio prints the square at its tag\'s ratio, as app-print.js reads it', ofl && ofl.every((m, i) => Math.abs(0.98 * m - fp.bands[i].value) < 1e-4), JSON.stringify(ofl));
    const xs = fp.pieces.map(p => p.at[0]);
    check('...side by side, 6 mm apart, about the plate\'s centre', Math.abs(xs[0] + xs[4]) < 1e-9 && Math.abs(xs[1] - xs[0] - 26) < 1e-9, xs.join(','));
    const fp9 = T('flow').plan(pla, { start: -4, step: 1, bands: 9 });
    const ext = fp9.pieces.reduce((m, p) => Math.max(m, Math.abs(p.at[0]) + 10, Math.abs(p.at[1]) + 10), 0);
    check('...nine squares go in two rows and stay on an A1 mini\'s 180 mm plate', ext < 90, 'reach ' + ext);
    check('...and the flow ratio they are printed at is kept for the result', fp.pending.flowRatio === pla.base.flowRatio, JSON.stringify(fp.pending));
    const fan = T('fan').plan(petg, T('fan').params(petg));
    /* COOLING: FULL PART (the owner, 2026-12-30: tiles apart, a few layers of sparse then a few of solid, on repeat) */
    check('cooling, full part: PETG from 0 % by 20 - four tiles 30 mm apart, each its own fan, 3 solid / 5 sparse / 3 times, no fan test row, the fan cap emptied while it prints',
      fan.rows.fanTest === '' && fan.rows.fanMax === '' && fan.rows.fanOff === 2 && fan.pieces.map(p => p.printOver.partFan).join() === '0,20,40,60' &&
        fan.pieces.every(p => p.printOver.solidEvery === 5 && p.printOver.solidRun === 3 && p.printOver.botLayers === 3 && p.printOver.topLayers === 3) &&
        fan.pieces[1].at[0] - fan.pieces[0].at[0] === 55 && /27 layers/.test(fan.words), JSON.stringify([fan.rows, fan.pieces.map(p => [p.printOver, p.at])]));
    { const F = T('fan'), big = F.plan(Object.assign({}, pla, { bedMm: 180 }), Object.assign(F.params(pla), { start: 20, step: 10, bands: 9 })), one = F.plan(pla, Object.assign(F.params(pla), { values: [70] }));
      const tight = F.plan(Object.assign({}, pla, { bedMm: 180 }), Object.assign(F.params(pla), { start: 20, step: 10, bands: 9, gap: 10, sparse: 2, solid: 1, repeats: 2 }));
      check('...PLA 40 to 100 by 20; more tiles than the bed takes at the Gap are named, not dropped unsaid; a narrower Gap fits them; one value alone prints (the locked value)',
        F.plan(pla, F.params(pla)).bands.map(b => b.value).join() === '40,60,80,100' && big.pieces.length === 6 && /Not on the plate: 80, 90, 100 %/.test(big.words) &&
          tight.pieces.length === 9 && !/Not on the plate/.test(tight.words) && tight.pieces[0].printOver.solidEvery === 2 && /7 layers/.test(tight.words) && one.pieces.length === 1 && one.bands[0].value === 70,
        JSON.stringify([big.pieces.length, tight.pieces.length, tight.words])); }
  }

  section('2b. Quick start');
  {
    const pla = ctxFor('profile'), petg = ctxFor('elegoo-petg');
    check('the dial-in\'s prints (the owner, 2026-12-04): temperature, flow ratio, first layer flow, top surface', CAL.QUICK.map(t => t.id).join(',') === 'qtemp,qflow,first,qtop' && CAL.QUICK.every(t => t.group === 'quick' && t.minutes <= 20));
    const F = CAL.test('first'), fctx = Object.assign({ firstLayerMm: 0.2 }, pla), f = F.plan(fctx, F.params(fctx));
    check('first layer flow: ten squares, 90 ... 135 % by 5, the list picks those values', f.pieces.length === 10 &&
      JSON.stringify(f.bands.map(b => b.value)) === '[90,95,100,105,110,115,120,125,130,135]', f.pieces.map(p => p.name).join('|'));
    check('...two rows of five: 90 - 110 in front (the printer\'s front, -y), 115 - 135 behind', f.pieces.slice(0, 5).every(p => p.at[1] < 0) && f.pieces.slice(5).every(p => p.at[1] > 0) &&
      f.pieces.slice(0, 5).every((p, i) => Math.abs(p.at[0] - f.pieces[i + 5].at[0]) < 1e-9), JSON.stringify(f.pieces.map(p => p.at)));
    /* each piece is the 25 mm square and its 9 mm tab in front: 34 mm deep, its centre at its `at` once on the plate */
    const reachX = f.pieces.reduce((m, p) => Math.max(m, Math.abs(p.at[0]) + 12.5), 0), reachY = f.pieces.reduce((m, p) => Math.max(m, Math.abs(p.at[1]) + 17), 0);
    const gapY = (f.pieces[5].at[1] - 17) - (f.pieces[0].at[1] + 17);
    check('...on an A1 mini\'s 180 mm plate, the rows 6 mm apart', reachX < 90 && reachY < 90 && Math.abs(gapY - 6) < 1e-9, reachX + ' / ' + reachY + ' / ' + gapY);
    const f3c = Object.assign({}, fctx, { rows: Object.assign({}, fctx.rows, { firstFlow: 125 }) }), f3 = F.plan(f3c, F.params(f3c));
    check('...near the 150 % cap no value twice (125: 115 ... 150, eight squares)', JSON.stringify(f3.bands.map(b => b.value)) === '[115,120,125,130,135,140,145,150]', JSON.stringify(f3.bands.map(b => b.value)));
    const zs = new Set(); f.pieces[1].soup.forEach((v, i) => { if (i % 3 === 2) zs.add(+v.toFixed(3)); });
    check('...the square and its tab one first layer (0.2), the number cut through the tab (no layer past the test\'s own)', JSON.stringify([...zs].sort()) === '[0,0.2]', JSON.stringify([...zs]));
    const sq = new Set(); const s1 = f.pieces[1].soup; for (let i = 0; i < 108; i += 3) sq.add(+s1[i + 2].toFixed(3));
    check('...the square itself is the first layer alone', JSON.stringify([...sq].sort()) === '[0,0.2]');
    const ofl = PRINT.objectFlowOf(f.pieces);
    check('...each prints at its tag\'s value (app-print.js reads the share in its name)', ofl && ofl.every((m, i) => Math.abs(100 * m - f.bands[i].value) < 1e-3), JSON.stringify(ofl));
    const f2c = Object.assign({}, fctx, { rows: Object.assign({}, fctx.rows, { firstFlow: 105 }) }), f2 = F.plan(f2c, F.params(f2c));
    check('...around a first layer flow already set (105): 95 ... 140, the share against it', JSON.stringify(f2.bands.map(b => b.value)) === '[95,100,105,110,115,120,125,130,135,140]' &&
      PRINT.objectFlowOf(f2.pieces).every((m, i) => Math.abs(105 * m - f2.bands[i].value) < 1e-2), JSON.stringify(f2.bands.map(b => b.value)));
    check('...sliced with 110 % now in the row, each square still prints its tag', PRINT.objectFlowOf(f.pieces, { first: 1.1, ratio: 0.98, top: 1 }).every((m, i) => Math.abs(110 * m - f.bands[i].value) < 1e-6));
    const sq5 = [{ name: 'Flow ratio test +0 % (0.98)' }];
    check('...a flow ratio square prints its tag at any row ratio, its top free of a locked top surface flow', Math.abs(0.9 * PRINT.objectFlowOf(sq5, { first: 1, ratio: 0.9, top: 0.95 })[0] - 0.98) < 1e-9 &&
      Math.abs(0.95 * PRINT.objectTopFlowOf(sq5, { first: 1, ratio: 0.9, top: 0.95 })[0] - 1) < 1e-9);
    check('...a top surface square prints its tag with a top surface flow already in the row', Math.abs(0.95 * PRINT.objectTopFlowOf([{ name: 'Top surface flow test +5 % (1.05)' }], { top: 0.95 })[0] - 1.05) < 1e-9);
    check('...the value picked is the one saved', JSON.stringify(F.result(fctx, 95)) === '{"firstFlow":95}');
    const fq = CAL.test('flow'), foam = { rows: { flowRatio: 0.52 }, base: {} };
    check('a flow ratio as low as a foaming filament\'s: squared about 0.52 and locked, never under 0.4', fq.plan(foam, fq.params(foam)).bands.some(b => b.value === 0.52) && fq.result(foam, 0.52).flowRatio === 0.52 && fq.result(foam, 0.2).flowRatio === 0.4,
      JSON.stringify(fq.plan(foam, fq.params(foam)).bands.map(b => b.value)));
    const tb = { nozzleTemp: 215, firstTemp: 235, rangeHigh: 270 }, firstAt = (fil, t) => CAL.test('qtemp').result({ filament: fil, base: tb }, t).firstTemp;
    check('a locked temperature: the preset\'s hotter first layer stops at the stated top, a filament of the owner\'s takes none', firstAt('cr-tpu', 240) === 260 && firstAt('cr-tpu', 260) === 270 &&
      firstAt('custom-tpu-x', 270) === 270 && firstAt('custom-tpu-x', 240) === 240 && firstAt('cr-tpu', 280) === 280);
    check('...no test rows on', JSON.stringify(f.rows) === JSON.stringify({ tempStep: 0, flowTest: '', paTest: '', fanTest: '', retractTest: '', outerSpeedTest: '', innerSpeedTest: '' }));
    const tag = CAL.glyphs('+10', 0, 0, 0, 1, 1.2);
    check('a tag: stroke digits in the 3 x 5 unit box, 1.2 mm a unit - "+10" is 13.2 mm wide, its lines 0.86 mm, one tag group of closed shells', Math.abs(tag.width - 13.2) < 1e-9 &&
      tag.soup.texts.length === 1 && tag.soup.shells.length > 6 && CAL.shellSoups(tag.soup).every(sh => shellCheck(sh).open === 0 && shellCheck(sh).vol > 0) && Math.abs(CAL.strokeOutline('+10', 1.2, 0, 0.45).sw - 0.864) < 1e-9, tag.width);
    check('...and fits the 20 mm flow squares\' tab ("1.08": 18 mm)', CAL.glyphs('1.08', 0, 0, 0, 1, 1.2).width <= 20 - 1e-9);
    const qt = CAL.test('qtemp'), qp = qt.params(pla), qplan = qt.plan(pla, qp);
    /* the owner, 2026-12-10: "from base nozzle temp up above max an extra 10 degrees" - PLA's 220 up to 250 (its stated top 240, and 10) */
    check('quick temperature: 5 mm bands 5 C apart from PLA\'s own 220 up to 250 (10 past its 240 top), coolest at the bottom', JSON.stringify(qplan.bands.map(b => b.value)) === '[220,225,230,235,240,245,250]' && qplan.rows.tempBand === 5 && pla.base.rangeHigh === 240, JSON.stringify(qplan.bands.map(b => b.value)));
    let qtop = 0; qplan.pieces[0].soup.forEach((v, i) => { if (i % 3 === 2) qtop = Math.max(qtop, v); });
    check('...35 mm tall', Math.abs(qtop - 35) < 1e-9, qtop);
    check('...hardened steel: from 5 C hotter, to the same top', JSON.stringify(qt.plan(Object.assign({}, pla, { nozzleMaterial: 'hardened' }), qt.params(Object.assign({}, pla, { nozzleMaterial: 'hardened' }))).bands.map(b => b.value)) === '[225,230,235,240,245,250]');
    check('...its result is the full test\'s (the nozzle, the first layer with it)', JSON.stringify(qt.result(pla, 215)) === '{"nozzleTemp":215,"firstTemp":215}');
    const qf = CAL.test('qflow').plan(pla, CAL.test('qflow').params(pla));
    let ftop = 0; qf.pieces[0].soup.forEach((v, i) => { if (i % 3 === 2) ftop = Math.max(ftop, v); });
    check('quick flow ratio (the owner, 2026-12-04): five 2 mm squares at 0.90, 0.95, 1.00, 1.05, 1.10 on any filament', qf.bands.map(b => b.value).join(',') === '0.9,0.95,1,1.05,1.1' && Math.abs(ftop - 2) < 1e-9, qf.pieces.map(p => p.name).join('|'));
    check('...picked from its squares\' ratios', CAL.choicesOf(CAL.test('qflow'), pla).map(c => c.label).join(',') === '0.90,0.95,1.00,1.05,1.10');
    check('the symptoms name tests that exist; "first layers fail" starts with the first layer print', CAL.SYMPTOMS.every(x => x.tests.every(id => CAL.test(id))) &&
      CAL.SYMPTOMS.find(x => x.id === 'firstlayer').tests[0] === 'first');
  }

  section('2d. The towers\' band tags (temperature, cooling)');
  {
    const glow = ctxFor('bambu-pla-glow'), QT = CAL.test('qtemp'), tp = QT.plan(glow, QT.params(glow)), soup = tp.pieces[0].soup;
    /* the raised pixels: the triangles in front of the tower's front face (y < -5) */
    const front = [];
    for (let t = 0; t < soup.length; t += 9) if (soup[t + 1] < -5 - 1e-6 && soup[t + 4] < -5 - 1e-6 && soup[t + 7] < -5 - 1e-6) front.push((soup[t + 2] + soup[t + 5] + soup[t + 8]) / 3);
    const perBand = tp.bands.map(b => front.filter(z => z > b.fromZ && z < b.toZ).length);
    check('temperature tower: every band carries raised digits on its front, inside its own band (none across a band\'s edge)', perBand.every(n => n > 0) && perBand.reduce((a, b) => a + b, 0) === front.length, JSON.stringify(perBand));
    let x0 = Infinity, x1 = -Infinity; for (let i = 0; i < soup.length; i += 3) { x0 = Math.min(x0, soup[i]); x1 = Math.max(x1, soup[i]); }
    check('...the posts widened for three digits at the quick tower\'s 5 mm bands (0.88 mm pixels): 38 mm wide, the bridge\'s gap still 14', Math.abs(x1 - x0 - 38) < 1e-6 && Math.abs(CAL.tagPx(5) - 0.88) < 1e-9, x1 - x0);
    check('...a tower without labels is the one it was (18 boxes for 6 bands, and the two ribs)', CAL.tempTower(6, 8).length === 20 * 108);
    check('one test a setting (the owner, 2026-12-30): no quick cooling, no full tower or full flow ratio on the card - the long ones kept as what the short ones are built on',
      !CAL.test('qfan') && !CAL.ALL.some(t => t.id === 'temp' || t.id === 'flow') && !!CAL.test('temp') && !!CAL.test('flow') && CAL.test('qtemp').title === 'Nozzle temperature' &&
        CAL.test('fan').title === 'Cooling: full part' && CAL.test('firstfan').title === 'Cooling: first layers' && CAL.test('bed').title === 'Bed temperature (optional)');
  }

  section('2d2. Stamped tags (clear filament)');
  {
    /* the owner's JAYO PETG - Clear (2026-12-04): raised digits in clear plastic vanish. Stamped: sunk 0.6 mm into a 1.2 mm tab, 0.6 under them */
    const st = Object.assign(ctxFor('bambu-pla-basic'), { tagStyle: 'stamped', firstLayerMm: 0.2 });
    const CSG = require('./nso_csg_node.js').csgContext().NSO_CSG;
    for (const id of ['qflow', 'qtop']) {
      const t = CAL.test(id), pc = t.plan(st, t.params(st)).pieces[0], r = await CAL.solidify(pc.soup, CSG), so = r.soup;
      const ups = new Set(); let tabTop = 0;
      for (let k = 0; k < so.length; k += 9) {
        if (!(so[k + 1] < -0.01 && so[k + 4] < -0.01 && so[k + 7] < -0.01)) continue;               /* the tab, in front of the square */
        tabTop = Math.max(tabTop, so[k + 2], so[k + 5], so[k + 8]);
        const a = [so[k + 3] - so[k], so[k + 4] - so[k + 1]], b = [so[k + 6] - so[k], so[k + 7] - so[k + 1]];
        if (so[k + 2] === so[k + 5] && so[k + 5] === so[k + 8] && a[0] * b[1] - a[1] * b[0] > 0) ups.add(+so[k + 2].toFixed(3));
      }
      check(id + ' stamped: one solid, its tab 1.2 mm with the digits\' floors at 0.6 (three layers under them)', r.merged && Math.abs(tabTop - 1.2) < 1e-6 && ups.has(0.6) && ups.has(1.2), JSON.stringify([r.merged, tabTop, [...ups]]));
    }
    /* THE DOT TAB (the owner, 2026-12-04: "lots of extra filament/time going into just the tab, while layers are long finished"): the first
       layer test is its one layer, tab and all - the number cut through it, a hole a pixel, joined by bars, whatever the Tags setting */
    for (const style of ['raised', 'stamped']) {
      const F = CAL.test('first'), cx = Object.assign(ctxFor('bambu-pla-basic'), { tagStyle: style, firstLayerMm: 0.2 }), pc = F.plan(cx, F.params(cx)).pieces[3];
      const r = await CAL.solidify(pc.soup, CSG), so = r.soup;
      let zt = 0; for (let k = 2; k < so.length; k += 3) zt = Math.max(zt, so[k]);
      const want = CAL.glyphs(pc.name.replace(/.*\((\d+)\)$/, '$1'), 0, 0, 0, 1, 1).soup.length;   /* (the glyph soup's size, only to read the digits) */
      const holes = CAL.dotTab(-12.5, 12.5, -9, 0, 0.2, '105', []).length / 108;
      check('first layer flow (' + style + ' tags): one 0.2 mm layer, tab and all, one solid - the number cut through it as a dot matrix', r.merged && Math.abs(zt - 0.2) < 1e-6 && want > 0 && holes > 20, JSON.stringify([r.merged, zt, holes]));
    }
    const rs = CAL.test('qflow'), raised = rs.plan(Object.assign(ctxFor('bambu-pla-basic'), { tagStyle: 'raised' }), rs.params(ctxFor('bambu-pla-basic'))).pieces[0].soup;
    let rt = 0; for (let k = 2; k < raised.length; k += 3) if (raised[k - 1] < -0.01) rt = Math.max(rt, raised[k]);
    check('...raised (the default for solid colours) is as it was: digits 0.4 on a 0.6 tab', Math.abs(rt - 1.0) < 1e-6, rt);
  }

  section('2e. Tally marks: the pressure advance tower and the max flow bar');
  {
    const glow = ctxFor('bambu-pla-glow');
    /* the marks are the boxes after the cup (28 triangles): each its own 12 */
    /* the marks are the shells after the cup (CAL.shellSoups: each mark its own closed prism until solidify merges them) */
    /* (the pa tower ends in two ribs, the seam's outside and inside, 2026-12-10) */
    const marksOf = (soup) => CAL.shellSoups(soup).slice(1, -2).map(m => { let z = 0, y = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, n = 0;
      for (let j = 0; j < m.length; j += 3) { z += m[j + 2]; x0 = Math.min(x0, m[j]); x1 = Math.max(x1, m[j]); y0 = Math.min(y0, m[j + 1]); y1 = Math.max(y1, m[j + 1]); n++; }
      return { z: z / n, y: Math.abs(y0) > Math.abs(y1) ? y0 : y1, w: +(x1 - x0).toFixed(2), x0, x1 }; });
    for (const [id, face, side] of [['pa', -20, 'front']]) {
      const t = CAL.test(id), plan = t.plan(glow, t.params(glow)), m = marksOf(plan.pieces[0].soup);
      const per = plan.bands.map(b => m.filter(k => k.z > b.fromZ && k.z < b.toZ));
      const want = plan.bands.map((b, i) => Math.floor((i + 1) / 5) + (i + 1) % 5);
      check(id + ': band n carries n in marks - a dash (3.6 mm) a five, a dot (1.2 mm) a one - inside its band (' + plan.bands.length + ' bands)',
        JSON.stringify(per.map(x => x.length)) === JSON.stringify(want) && per.every((x, i) => x.filter(k => k.w === 3.6).length === Math.floor((i + 1) / 5)) && per.flat().length === m.length,
        JSON.stringify(per.map(x => x.length)));
      check('...on the ' + side + ' face, centred (its ends and corners clean)', m.every(k => (face < 0 ? k.y < face : k.y > face)) && Math.abs(Math.min(...m.map(k => k.x0)) + Math.max(...m.map(k => k.x1))) < 1e-6 &&
        Math.max(...m.map(k => k.x1)) < (id === 'pa' ? 20 : 50) - 5);
      check('...and the panel names each band by its number', plan.bands.every((b, i) => b.label.startsWith((i + 1) + ' \u00b7 ')), plan.bands[0].label);
      /* the owner, 2026-12-09: "Up to the tally is one reading. above the tally is the next" - each mark's top on the band's top, where its K ends */
      const tops = CAL.shellSoups(plan.pieces[0].soup).slice(1, -2).map(sh => { let z1 = -Infinity; for (let j = 2; j < sh.length; j += 3) z1 = Math.max(z1, sh[j]); return z1; });
      check('...each band\'s marks at its top: their upper edge where the next band\'s value begins', tops.every(z1 => plan.bands.some(b => Math.abs(b.toZ - z1) < 1e-6)), tops.slice(0, 4).join(','));
      const rib = CAL.shellSoups(plan.pieces[0].soup).slice(-2)[0];
      let rx0 = Infinity, rx1 = -Infinity, ry1 = -Infinity; for (let j = 0; j < rib.length; j += 3) { rx0 = Math.min(rx0, rib[j]); rx1 = Math.max(rx1, rib[j]); ry1 = Math.max(ry1, rib[j + 1]); }
      check('...and the seam\'s rib up its back, clear of the marks', ry1 > Math.abs(face) && Math.abs(rx1 - rx0 - 1.6) < 1e-4 && (id === 'pa' || rx0 > 10), [rx0, rx1, ry1].join(' '));
      /* EVERY CORNER THE SAME (the owner, 2026-12-10: "maybe 1-2 of the 4 corners on levels looking good"): a second rib inside the back, for
         the inside loop's seam (it sat on a corner), the wall two lines, the band on the card */
      const rin = CAL.shellSoups(plan.pieces[0].soup).slice(-1)[0], T = CAL.paWall(0.42, 0.2);
      let iy0 = Infinity, iy1 = -Infinity; for (let j = 1; j < rin.length; j += 3) { iy0 = Math.min(iy0, rin[j]); iy1 = Math.max(iy1, rin[j]); }
      check('...and a rib inside the back wall, for the inside loop\'s seam; the wall two 0.42 lines at 0.2 (' + T + ' mm)', T === 0.8 && Math.abs(iy1 - (20 - T + 0.2)) < 1e-4 && iy0 < 20 - T - 1, [iy0, iy1].join(' '));
      check('...no wait between layers, the band 5 mm by default and on the card', !('coolWait' in plan.rows) && plan.bands[0].toZ === 5 && JSON.stringify(t.extra) === '["band"]' &&
        t.plan(glow, Object.assign(t.params(glow), { band: 8 })).bands[1].toZ === 16);
    }
  }

  section('2f. One solid: every test model merged by the shipped boolean kernel, through the app\'s own mesh checker');
  {
    /* the owner's white patches on the cooling box (2026-12-02): the labels were blocks pressed against the wall with flat 0.6 mm ledges -
       the supports card outlined the ledges, and the app's checker failed the touching shells. Built of closed shells, merged by Manifold
       (solidify, the vendored kernel as the page's), with 45 deg undersides */
    const vmx = require('vm'), sbx = { window: {} }; vmx.createContext(sbx);
    for (const f of ['NSO_Repair.js', 'nso-defects.js']) vmx.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sbx, { filename: f });
    const DEF = sbx.window.NSO_Defects, CSG = require('./nso_csg_node.js').csgContext().NSO_CSG;
    const hanging = so => { let n = 0, z0 = Infinity; for (let i = 2; i < so.length; i += 3) z0 = Math.min(z0, so[i]);
      for (let t = 0; t < so.length; t += 9) { const a = [so[t + 3] - so[t], so[t + 4] - so[t + 1], so[t + 5] - so[t + 2]], b = [so[t + 6] - so[t], so[t + 7] - so[t + 1], so[t + 8] - so[t + 2]];
        const nz = a[0] * b[1] - a[1] * b[0], L = Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], nz);
        if (L > 0 && nz / L < -Math.cos(Math.PI / 6) && Math.min(so[t + 2], so[t + 5], so[t + 8]) > z0 + 0.05) n++; } return n; };
    const glowS = ctxFor('bambu-pla-glow');
    const before = DEF.locate(new Float32Array(CAL.test('qtemp').plan(glowS, Object.assign(CAL.test('qtemp').params(glowS), { shape: 'tower' })).pieces[0].soup), {});
    check('a test piece as its parts (before merging; the tower): the checker fails it, as the owner\'s plate showed with the cooling box', before.verdict === 'FAIL' && before.components > 1, before.verdict + ' ' + before.components);
    for (const [id, hangs, why] of [['fan', 0], ['qtemp', 14, 'its bridge undersides, two a band - the test'], ['pa', 0], ['maxflow', 0], ['maxflow:horseshoe', 0], ['qflow', 0], ['qtop', 0], ['first', 0], ['wallout', 0], ['wallin:round', 0], ['fuzzy', 0]]) {
      const [tid, shape] = id.split(':'), t = CAL.test(tid), pc = t.plan(Object.assign({ firstLayerMm: 0.2 }, glowS), Object.assign(t.params(glowS), shape ? { shape } : {})).pieces[0];
      const r = await CAL.solidify(pc.soup, CSG), d = DEF.locate(r.soup, {});
      const clean = d.nonManifoldEdges === 0 && d.openEdges === 0 && d.pierce === 0 && d.components === 1;
      /* the first layer squares are one 0.2 mm layer by design: the checker's 0.42 mm wall rule calls them thin, nothing else */
      const verdictOk = id === 'first' ? d.wall.thinFaces > 0 && clean : d.verdict === 'PASS';
      check(id + ': ' + (pc.soup.shells || []).length + ' shells -> one solid, closed, no touching or piercing pairs' + (id === 'first' ? ' (thin by design: one layer)' : ', the checker passes it') +
        ', ' + (hangs ? hangs + ' downward faces (' + why + ')' : 'nothing hangs'), (r.merged ? r.parts === 1 : (pc.soup.shells || [0]).length <= 1) && clean && verdictOk && hanging(r.soup) === hangs,
        JSON.stringify({ merged: r.merged, parts: r.parts, verdict: d.verdict, nm: d.nonManifoldEdges, pierce: d.pierce, comp: d.components, hang: hanging(r.soup) }));
    }
  }

  section('2f2. The stroke font: every glyph, flat and on a wall, at the tags\' sizes - one solid the checker passes, nothing hanging');
  {
    /* the owner, 2026-12-18: "let's switch everything to stroke font". A wall tag is engraved ("Yes, engrave the labels"): its lines cut
       0.6 into the face, their tops leaning 45 deg down into the wall (leanMesh flipped); a flat one stands straight up, a stamped one is cut
       in (a shell wound inward) */
    const vmx = require('vm'), sbx = { window: {} }; vmx.createContext(sbx);
    for (const f of ['NSO_Repair.js', 'nso-defects.js']) vmx.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sbx, { filename: f });
    const DEF = sbx.window.NSO_Defects, CSG = require('./nso_csg_node.js').csgContext().NSO_CSG;
    const down = so => { let n = 0; for (let t = 0; t < so.length; t += 9) { const a = [so[t + 3] - so[t], so[t + 4] - so[t + 1], so[t + 5] - so[t + 2]], b = [so[t + 6] - so[t], so[t + 7] - so[t + 1], so[t + 8] - so[t + 2]];
      const nz = a[0] * b[1] - a[1] * b[0], L = Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], nz); if (L > 0 && nz / L < -Math.cos(Math.PI / 6) && Math.min(so[t + 2], so[t + 5], so[t + 8]) > 0.05) n++; } return n; };
    const sets = ['0123456789', '+-.ABCDEF', 'GHIJKLMNO', 'PQRSTUVWXYZ'], bad = [];
    for (const u of [0.6, 0.75, 0.88, 1.1, 1.2]) for (const t of sets) {
      const w = []; CAL.box(-60, -2, 0, 60, 0, 8, w); CAL.faceTag(t, 0, 4, -2, u, w);
      const rw = await CAL.solidify(w, CSG), dw = DEF.locate(rw.soup, {});
      if (!(rw.merged && rw.parts === 1 && dw.verdict === 'PASS' && down(rw.soup) === 0)) bad.push('wall ' + t + ' @' + u + ' ' + dw.verdict + ' down ' + down(rw.soup));
      const f = []; CAL.box(-60, -6, 0, 60, 6, 2, f); CAL.faceTagFlat(t, 0, 0, 1.8, 2.4, u, 110, f);
      const rf = await CAL.solidify(f, CSG), df = DEF.locate(rf.soup, {});
      if (!(rf.merged && rf.parts === 1 && df.verdict === 'PASS')) bad.push('flat ' + t + ' @' + u + ' ' + df.verdict);
    }
    check('every glyph (0-9 + - . A-Z), 0.6 / 0.75 / 0.88 / 1.1 / 1.2 mm units: engraved in a wall one solid (0.6 drawn at 0.75, the smallest engraved), the checker passes it, no groove\'s top hangs; flat the same', bad.length === 0, JSON.stringify(bad));
    for (const v of ['0.95', '1.05', '+10', '-5']) {
      const st = []; CAL.stampedTab(-15, 15, -5, 5, v, 1.2, st);
      const r = await CAL.solidify(st, CSG), d = DEF.locate(r.soup, {});
      let floor = false; for (let k = 0; k < r.soup.length; k += 9) if (Math.abs(r.soup[k + 2] - 0.6) < 1e-6 && Math.abs(r.soup[k + 5] - 0.6) < 1e-6 && Math.abs(r.soup[k + 8] - 0.6) < 1e-6) floor = true;
      check('a stamped "' + v + '": the lines cut 0.6 into the 1.2 mm tab, one solid the checker passes', r.merged && r.parts === 1 && d.verdict === 'PASS' && floor, JSON.stringify([r.merged, r.parts, d.verdict]));
    }
    const fl = CAL.faceTag('8', 0, 4, -2, 1.2, []), lean = fl.texts && fl.texts[0];
    check('...a wall tag\'s soup unmerged: straight cuts (an unmerged slicer reads them), from 0.3 out of the face, marked to lean flipped', lean && lean.lean === 0.3 && lean.inside && lean.flip);
    {
      const w = []; CAL.box(-20, -2, 0, 20, 0, 8, w); CAL.faceTag('8', 0, 4, -2, 1.2, w); const rw = await CAL.solidify(w, CSG);
      let back = Infinity; for (let k = 1; k < rw.soup.length; k += 3) if (rw.soup[k] > -2 + 1e-6) back = Math.min(back, rw.soup[k]);
      check('...cut 0.6 mm into the face', Math.abs(back - (-1.4)) < 1e-4, back);
    }
  }

  section('2g. The wave stair\'s shapes and the Waves band with its floor: one closed solid each (the owner, 2026-12-08: "rounds and spirals")');
  {
    const CSG = require('./nso_csg_node.js').csgContext().NSO_CSG, vmx = require('vm'), sbx = { window: {} }; vmx.createContext(sbx);
    for (const f of ['NSO_Repair.js', 'nso-defects.js']) vmx.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sbx, { filename: f });
    const DEF = sbx.window.NSO_Defects, ctx = Object.assign({ layerMm: 0.2, firstLayerMm: 0.2 }, ctxFor('bambu-pla-basic'));
    const bbox = so => { const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (let i = 0; i < so.length; i += 3) for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], so[i + k]); b[k + 3] = Math.max(b[k + 3], so[i + k]); } return b.map(v => +v.toFixed(2)); };
    for (const [shape, p, size] of [['straight', { steps: 3, reach: 20, rise: 5 }, [66, 20, 17]], ['round', { steps: 3, reach: 10, rise: 5 }, [72, 72, 17]], ['spiral', { steps: 8, reach: 20, rise: 3 }, [50, 50, 28]], ['open', { steps: 8, reach: 10, rise: 6 }, [80, 30, 48]]]) {
      const pc = CAL.test('stair').plan(ctx, Object.assign({ shape }, p)).pieces[0], r = await CAL.solidify(pc.soup, CSG), d = DEF.locate(r.soup, {}), b = bbox(r.soup);
      const dims = [b[3] - b[0], b[4] - b[1], b[5] - b[2]].map(v => Math.round(v));
      check('the ' + shape + ' stair (' + pc.name + '): one closed solid, ' + dims.join(' x ') + ' mm', r.parts === 1 && d.openEdges === 0 && d.nonManifoldEdges === 0 && d.components === 1 && JSON.stringify(dims) === JSON.stringify(size),
        JSON.stringify({ parts: r.parts, open: d.openEdges, nm: d.nonManifoldEdges, comp: d.components, dims }));
    }
    const wp = Object.assign(CAL.test('waves').params(ctx), { floors: 3, reach: 40 }), wplan = CAL.test('waves').plan(ctx, wp), wb = bbox(wplan.pieces[0].soup);
    check('the Waves band 40 mm out with 3 floor layers: 46 mm long, 0.8 mm thick over the 5 mm post, the floor rows set with it', Math.round(wb[3] - wb[0]) === 46 && Math.abs(wb[5] - 5.8) < 1e-6 &&
      wplan.rows.waveFloorLayers === 3 && wplan.rows.waveFloorFillFirst === false && /\+ 3 floors/.test(wplan.pieces[0].name), JSON.stringify([wb, wplan.pieces[0].name]));
    { const ap = CAL.test('waves').plan(ctx, Object.assign(CAL.test('waves').params(ctx), { floors: 1, above: 3 })), ab = bbox(ap.pieces[0].soup);
      check('the Waves Built above lever: 3 mm more over one floor, post and band alike (8.4 mm tall), named so; 0 by default', Math.abs(ab[5] - 8.4) < 1e-6 && /3 mm built above/.test(ap.pieces[0].name) &&
            CAL.test('waves').params(ctx).above === 0 && !/built above/.test(wplan.pieces[0].name), JSON.stringify([ab, ap.pieces[0].name])); }
    /* the floor's own pattern and the step-back limit (the owner, 2026-12-20: "I need to test Hilbert-curve floors and other patterns"; "Build a
       step-back limit test to find out how many layers we can step") */
    { const fpw = CAL.test('waves').plan(ctx, Object.assign(CAL.test('waves').params(ctx), { tie: 0, floorPattern: 'hilbertcurve' })), fpd = CAL.test('waves').plan(ctx, CAL.test('waves').params(ctx));
      check('the Waves Floor pattern: the profile\'s by default, Hilbert curve to the floor rows and the name', fpd.rows.waveFloorPattern === 'profile' && fpw.rows.waveFloorPattern === 'hilbertcurve' &&
            /hilbert curve/.test(fpw.pieces[0].name) && CAL.test('waves').plan(ctx, Object.assign(CAL.test('waves').params(ctx), { floorPattern: 'bogus' })).rows.waveFloorPattern === 'profile', JSON.stringify([fpw.rows.waveFloorPattern, fpw.pieces[0].name])); }
    /* watch band lines (the owner's sketch, 2026-12-29): a tick box, off by default, to the row and the name */
    { const W = CAL.test('waves'), wl = W.plan(ctx, Object.assign(W.params(ctx), { links: 1 })), w0 = W.plan(ctx, W.params(ctx));
      check('the Waves Watch band lines box: off by default, on to the row (wave_overhang_links) and the name', w0.rows.waveLinks === false && wl.rows.waveLinks === true && /watch band lines/.test(wl.pieces[0].name) && !/watch band/.test(w0.pieces[0].name) && W.params(ctx).links === 0, wl.pieces[0].name.slice(0, 90)); }
    /* ...and NSO's own motifs (the owner, 2026-12-22: wave scales, herringbone, chevron), drawn Pattern size big */
    { const W = CAL.test('waves'), mk = (o) => W.plan(ctx, Object.assign(W.params(ctx), { tie: 0 }, o)), ms = mk({ floorPattern: 'wavescales', patternSize: 6 }), mh = mk({ floorPattern: 'herringbone' }), mc = mk({ floorPattern: 'chevron', patternSize: 99 });
      check('the Waves Floor pattern\'s motifs: wave scales, herringbone and chevron to the floor rows, Pattern size with them (4 mm unless typed, 30 at most) and in the name',
            ms.rows.waveFloorPattern === 'wavescales' && ms.rows.waveFloorPatternSize === 6 && /wave scales 6 mm/.test(ms.pieces[0].name) && mh.rows.waveFloorPattern === 'herringbone' && mh.rows.waveFloorPatternSize === 4 &&
            mc.rows.waveFloorPattern === 'chevron' && mc.rows.waveFloorPatternSize === 30 && W.params(ctx).patternSize === 4, JSON.stringify([ms.pieces[0].name, mh.rows.waveFloorPatternSize, mc.rows.waveFloorPatternSize])); }
    /* ...EVERY ROW THE WAVES TEST PLANS HAS A PRINT CARD FIELD TO GO TO (the owner's slice, 2026-12-22: the Floor by floor list was in the
       name and not in the file - its row had no entry in ROW_OF, and a row without one is dropped unsaid) */
    { const W = CAL.test('waves'), pl = W.plan(ctx, Object.assign(W.params(ctx), { floorList: 'wave, hilbert, chevron' })), src = fs.readFileSync(path.join(ROOT, 'app-calibrate.js'), 'utf8');
      const m = /var ROW_OF = \{([\s\S]*?)\};/.exec(src), miss = Object.keys(pl.rows).filter(k => !m || !new RegExp('\\b' + k + ': \'').test(m[1]));
      check('every row the Waves test plans has its Print card field (ROW_OF); Floor by floor "wave, hilbert, chevron": 3 floors, tied, the list in its row',
        miss.length === 0 && pl.rows.waveFloorPatterns === 'wave, hilbertcurve, chevron' && pl.rows.waveFloorLayers === 3 && pl.rows.waveTie === true, JSON.stringify([miss, pl.rows.waveFloorPatterns, pl.rows.waveFloorLayers, pl.rows.waveTie])); }
    /* A HEAD START FOR EACH FLOOR (the owner, 2026-12-25): Floor 2 and up behind the floor below - the cascade's alone, and never a tied floor's */
    { const W = CAL.test('waves'), mk = (o) => W.plan(ctx, Object.assign(W.params(ctx), { above: 4, topLayers: 0, botLayers: 3 }, o)).direct, h = mk({ density: 0 }), f = mk({ density: 15 });
      check('Waves: Infill 0 is hollow - the post under the wave solid, no solid layers counted up from the wave; with infill as it was', h.wavePostSolid === true && h.botLayers === 1 && h.density === 0 && f.wavePostSolid === false && f.botLayers === 3, JSON.stringify([h.wavePostSolid, h.botLayers, f.wavePostSolid, f.botLayers])); }
    { const W = CAL.test('waves'), nm = (o) => W.plan(ctx, Object.assign(W.params(ctx), { tie: 1, floors: 1, floorList: 'wave', above: 6, density: 5, floorPattern: 'hilbertcurve' }, o)).pieces[0].name;
      check('Waves: the pattern above the floors is in the name when Bottom layers asks for more than the wave and its floors', /hilbert curve/.test(nm({ botLayers: 3 })) && !/untied only/.test(nm({ botLayers: 3 })) && !/hilbert curve/.test(nm({ botLayers: 2 })), JSON.stringify([nm({ botLayers: 3 }), nm({ botLayers: 2 })])); }
    { const W = CAL.test('waves'), mk = (o) => W.plan(ctx, Object.assign(W.params(ctx), { waveWalls: 2, waveWall: 1 }, o)), one = mk({ floors: 0, floorList: '', tie: 0 }), ti = mk({ floors: 2, floorList: 'wave, wave', tie: 1 }), no = mk({ waveWalls: 0 });
      { const cas = (lead) => /wave wall/.test(mk({ floors: 1, floorList: 'fishbone', tie: 0, build: 1, reach: 20, buildLead: lead }).pieces[0].name);
        check('Waves: with a cascade the Wave walls are named when its Head start is the whole Reach, not when it is less', cas(20) && !cas(19), JSON.stringify([cas(20), cas(19)])); }
      check('Waves: 2 Wave walls at 1 mm/s go to the slicer and are in the name, with floors tied on too; 0 by default', one.direct.waveWalls === 2 && one.direct.waveWallSpeed === 1 && /2 wave walls 1 mm\/s/.test(one.pieces[0].name) && /2 wave walls 1 mm\/s, tied above/.test(ti.pieces[0].name) && no.direct.waveWalls === 0 && !/wave wall/.test(no.pieces[0].name) && W.params(ctx).waveWalls === 0, JSON.stringify([one.pieces[0].name, ti.pieces[0].name])); }
    { const W = CAL.test('waves'), mk = (o) => W.plan(ctx, Object.assign(W.params(ctx), { floorList: 'wave, wave, hilbert', floorLeads: '20, 5, 9', build: 1 }, o)), un = mk({ tie: 0 }), ti = mk({ tie: 1 }), off = mk({ tie: 0, build: 0 }), no = mk({ tie: 0, floorLeads: '' });
      check('a head start for each floor: untied "20, 5" to the slicer and in the name (the ninth past the floors dropped); Floor 2 tied: Floor 3\'s alone; no cascade, or none given: none',
        un.direct.waveFloorLeads === '20, 5' && /floor 2 20 mm behind floor 1, floor 3 5 mm behind floor 2/.test(un.pieces[0].name) && ti.direct.waveFloorLeads === '0, 5' && off.direct.waveFloorLeads === '' && no.direct.waveFloorLeads === '' && !/behind floor/.test(no.pieces[0].name),
        JSON.stringify([un.direct.waveFloorLeads, ti.direct.waveFloorLeads, off.direct.waveFloorLeads, un.pieces[0].name])); }
    /* THE STEP-BACK LIMIT'S STAIRS (the owner, 2026-12-20: "This one takes an hour and a half ... a quicker method of test ... a hard number
       verified through a print"): one piece of four stairs, one toward each side of the nozzle, strips 2 to 20 levels tall; the slabs stay as
       a method */
    { const st = CAL.test('wavestep'), sp = st.plan(ctx, st.params(ctx)), pc = sp.pieces[0], bb = bbox(pc.soup), r = await CAL.solidify(pc.soup, CSG), d = DEF.locate(r.soup, {});
      /* a stair's strips, read off the soup: the tallest thing over each x across the front stair's body (y under the plate's middle) */
      const topAt = (x, y) => { let z = 0; for (let k = 0; k < pc.soup.length; k += 9) { const xs = [pc.soup[k], pc.soup[k + 3], pc.soup[k + 6]], ys = [pc.soup[k + 1], pc.soup[k + 4], pc.soup[k + 7]], zs = [pc.soup[k + 2], pc.soup[k + 5], pc.soup[k + 8]];
        if (Math.abs(zs[0] - zs[1]) < 1e-9 && Math.abs(zs[0] - zs[2]) < 1e-9 && x > Math.min(...xs) && x < Math.max(...xs) && y > Math.min(...ys) && y < Math.max(...ys)) z = Math.max(z, zs[0]); } return +z.toFixed(2); };
      const h = 0.2, sp0 = 0.42 - h * (1 - Math.PI / 4), yBody = -50 + 16.1 - 2 - 41 * sp0 - 2 * sp0, strips = [];
      for (let k = 0; k < 10; k++) strips.push(topAt(-11.1 + 0.6 + k * 2 + Math.floor(k / 5) + 1, yBody));
      check('the Step-back limit: stairs by default - one piece, four stairs 50 mm out on the front, right, back and left (a closed solid each: ' + JSON.stringify([r.merged, r.parts, d.verdict]) + '), 22.2 x 32.2 mm, 4.6 mm tall, the dip at 20 mm/s',
            sp.pieces.length === 1 && pc.name === 'Step-back stairs' && JSON.stringify(pc.printOver) === '{"stepLevels":20,"stepAt":0.4,"stepSpeed":20,"stepProbe":1}' &&
            r.merged && r.parts === 4 && d.verdict === 'PASS' && Math.abs(bb[3] - bb[0] - 132.2) < 0.1 && Math.abs(bb[4] - bb[1] - 132.2) < 0.1 && Math.abs(bb[5] - 4.6) < 1e-6 &&
            !sp.rows.waveOverhangs && !sp.rows.waveTie && sp.rows.timelapse === false, JSON.stringify([pc.name, pc.printOver, bb, r.merged, r.parts, d.verdict]));
      check('...each stair ten strips, 2 to 20 levels tall by 2 (' + strips.join(', ') + ' mm over the bed), a slot after the fifth; the bands the same, and a result is the number alone, no row set',
            JSON.stringify(strips) === JSON.stringify([2, 4, 6, 8, 10, 12, 14, 16, 18, 20].map(v => +(0.6 + v * h).toFixed(2))) && topAt(-11.1 + 0.6 + 10.5, yBody) === 0.6 &&
            sp.bands.map(b => b.value).join() === '2,4,6,8,10,12,14,16,18,20' && JSON.stringify(st.result(ctx, 12)) === '{"stepLevels":12}', JSON.stringify([strips, sp.bands.map(b => b.value)]));
      const nr = st.plan(ctx, Object.assign(st.params(ctx), { values: [11, 12, 13, 14] }));
      check('...a narrowed round: its own values, a strip each (11, 12, 13, 14), the stairs 14 levels tall', nr.pieces[0].printOver.stepLevels === 14 && nr.bands.map(b => b.value).join() === '11,12,13,14' && Math.abs(bbox(nr.pieces[0].soup)[5] - 3.4) < 1e-6,
            JSON.stringify([nr.pieces[0].printOver, nr.bands]));
      const sl = st.plan(ctx, Object.assign(st.params(ctx), { shape: 'slabs' })), tops = sl.pieces.map(q => +bbox(q.soup)[5].toFixed(2));
      check('...Slabs, the sweep itself (2026-12-20: "not a wave test"): as many as fit - 2, 4, 6, 8, 10 levels, a 1 mm slab each, one layer plus its levels over it, swept at 20 mm/s, no waves',
            JSON.stringify(sl.pieces.map(q => [q.printOver.stepLevels, q.printOver.stepAt, q.printOver.stepSpeed, q.printOver.stepProbe])) === '[[2,1,20,null],[4,1,20,null],[6,1,20,null],[8,1,20,null],[10,1,20,null]]' && JSON.stringify(tops) === '[1.6,2,2.4,2.8,3.2]' &&
            !sl.rows.waveOverhangs && !sl.rows.waveTie, JSON.stringify([sl.pieces.map(q => [q.name, q.printOver]), tops, sl.rows]));
      /* (the owner's P1S, 2026-12-24: all the slabs on the one spot, laid through each other - a piece goes where `at` says) */
      check('...each slab at its own place in the row: 32 mm apart, a 24 mm slab about its own centre', JSON.stringify(sl.pieces.map(q => q.at)) === '[[-64,0],[-32,0],[0,0],[32,0],[64,0]]' && sl.pieces.every(q => { const b = bbox(q.soup); return b[0] === -12 && b[3] === 12; }), JSON.stringify(sl.pieces.map(q => [q.at, bbox(q.soup)]))); }
      /* NONPLANAR DOMES (the owner, 2026-12-24: his 40 mm dome "into a nonplanar test with adjustable slope ... row of domes") */
      { const nd = CAL.test('npdome'), pl = nd.plan(Object.assign({}, ctx, { bedMm: 256 }), nd.params(ctx));
        const rim = pl.pieces.map(q => { const so = q.soup; let top = 0, edge = 0; for (let i = 0; i < so.length; i += 3) { const r = Math.hypot(so[i], so[i + 1]); if (so[i + 2] > top) top = so[i + 2]; if (r > 19.99 && so[i + 2] > edge) edge = so[i + 2]; } return [+top.toFixed(2), +edge.toFixed(2)]; });
        check('Nonplanar domes: 8, 12, 16 and 20 degrees in a row 46 mm apart, each 40 mm across on a 3 mm disc, its curve rising 1.4, 2.1, 2.81 and 3.53 mm; nonplanar layers on, up to 21 degrees and 3.93 mm',
          JSON.stringify(pl.bands.map(b => b.value)) === '[8,12,16,20]' && JSON.stringify(pl.pieces.map(q => q.at)) === '[[-69,0],[-23,0],[23,0],[69,0]]' && JSON.stringify(rim) === '[[4.4,3],[5.1,3],[5.81,3],[6.53,3]]' &&
          JSON.stringify(pl.direct) === '{"npOn":true,"npAngle":21,"npHeight":3.93,"npCount":0,"npSpeed":60,"topSurf":"monotonicline","solidSurf":"zigzag","timelapse":false}', JSON.stringify([pl.bands, pl.pieces.map(q => q.at), rim, pl.direct]));
        const o1 = nd.plan(ctx, Object.assign(nd.params(ctx), { start: 14, shape: 'one' }));
        check('...One dome: Start\'s alone, at the middle of the plate, nonplanar up to a degree over it', JSON.stringify([o1.pieces.map(q => [q.name, q.at]), o1.direct.npAngle]) === '[[["Nonplanar dome 14\u00b0 (2.46 mm rise)",[0,0]]],15]', JSON.stringify([o1.pieces.map(q => [q.name, q.at]), o1.direct]));
        /* (the owner's domes, 2026-12-24: Print locked left the row on the plate beside the locked dome - the domes were not in the list of
           names a test piece goes by, so nothing took them off. Every test's pieces are in it.) */
        { const cxp = Object.assign({}, ctx, { printer: 'p1s', bedMm: 256, innerWallMm: 0.45, maxXY: 500, outerAccel: 5000, innerAccel: 5000 }), miss = [];
          CAL.ALL.forEach(tt => { let pl; try { pl = tt.plan(cxp, tt.params(cxp)); } catch (e) { return; } (pl.pieces || []).forEach(q => { if (!CAL.isTestPiece(q.name)) miss.push(tt.id + ': ' + q.name); }); });
          check('every test\'s pieces go by a name the next test takes off the plate', miss.length === 0, JSON.stringify(miss)); }
        /* IRONING (the owner, 2026-12-24: "one card - lots of different variables. One for flat, and one for curved / domes") */
        { const cm = Object.assign({}, ctx, { printer: 'a1mini', bedMm: 180, layerMm: 0.2, firstLayerMm: 0.2 }), fl = CAL.test('ironflat'), cu = CAL.test('ironcurve'), pf = fl.plan(cm, fl.params(cm)), pc2 = cu.plan(cm, cu.params(cm));
          const b0 = pf.pieces[1], bb2 = bbox(pf.pieces[0].soup), t0 = pf.bands[5];
          check('Ironing, flat: 24 tiles on one card - flow 5 to 20 % across, spacing 0.1 to 0.2 mm down, at 20 and 40 mm/s - each tile its own settings, standing over the card and its names',
            pf.pieces.length === 25 && pf.bands.length === 24 && JSON.stringify(b0.printOver) === '{"ironType":"topmost","ironPattern":"zig-zag","ironFlow":5,"ironSpacing":0.1,"ironSpeed":20,"ironInset":0.21,"ironAngle":-1,"ironAngleFixed":false}' &&
            pf.pieces[24].printOver.ironSpeed === 40 && pf.direct.ironType === 'no ironing' && bbox(b0.soup)[5] > bb2[5] + 0.1, JSON.stringify([pf.pieces.length, b0.printOver, bb2, bbox(b0.soup)]));
          check('...curved: 16 domes at 12 degrees in round windows, nonplanar layers on for them', pc2.pieces.length === 17 && pc2.direct.npOn && pc2.direct.npAngle === 13 && pc2.direct.npCount === 5 && /12° at the rim/.test(pc2.words), JSON.stringify([pc2.pieces.length, pc2.direct]));
          check('...the winner is the five Ironing rows; Print locked is that tile alone', JSON.stringify(fl.result(cm, t0.value)) === '{"ironFlow":10,"ironSpacing":0.15,"ironSpeed":20,"ironPattern":"zig-zag","ironInset":0.21}' && CAL.lockedParams(fl, cm, t0.value, fl.params(cm)).n === 1, JSON.stringify([t0, fl.result(cm, t0.value)]));
          const wide = fl.plan(cm, Object.assign(fl.params(cm), { size: 40 }));
          check('...what the bed has no room for is left off and said', wide.bands.length < 24 && /No room for/.test(wide.words), wide.words);
          const wv = CAL.test('waves'), at = pr => wv.plan(Object.assign({}, cm, { printer: pr }), Object.assign(wv.params(cm), { build: 1, buildPhase: 30 })).direct.waveBuildPhase;
          check('the cascade\'s climb on the Waves card: 18 on the A1 mini, 10 on the P1S', at('a1mini') === 18 && at('p1s') === 10, JSON.stringify([at('a1mini'), at('p1s')]));
          const wd = over => wv.plan(cm, Object.assign(wv.params(cm), over)).direct;
          check('...Spokes: sawtooth, both switches', JSON.stringify([wd({ infill: 'sawspokes' }).waveInfillSpokes, wd({ infill: 'sawspokes' }).waveInfillTeeth, wd({ infill: 'spokes' }).waveInfillTeeth, wd({ infill: 'sawspokes' }).pattern]) === '[true,true,false,"grid"]');
          check('...Lily pad, its own switch', JSON.stringify([wd({ infill: 'lilypad' }).waveInfillLeaf, wd({ infill: 'lilypad' }).pattern, wd({ infill: 'lilypad' }).waveInfillSpokes]) === '[true,"grid",false]');
          check('Waves: Infill pattern Spokes goes to the slicer as its own switch, the profile\'s pattern left at grid', JSON.stringify([wd({ infill: 'spokes' }).waveInfillSpokes, wd({ infill: 'spokes' }).pattern, wd({}).waveInfillSpokes]) === '[true,"grid",false]');
          check('Waves: the bridge layer straight unless picked; Infill 100 is solid all through - every layer above a top layer, no bridge', wd({}).waveBridgePattern === 'straight' && wd({ bridgePat: 'chevron' }).waveBridgePattern === 'chevron' && wd({ density: 100 }).topLayers === 100 && wd({ density: 40 }).topLayers === 5);
          check('the step-back limit\'s lock sets no wave floors', JSON.stringify(CAL.test('wavestep').result(cm, 18)) === '{"stepLevels":18}'); }
        /* PRINT LOCKED (the owner, 2026-12-24: "a final check on just the locked value"): the smallest print a test makes with its locked value on it */
        { const lp = (id, v) => { const t = CAL.test(id), g = CAL.lockedParams(t, ctx, v, t.params(ctx)); return g ? [g.n, t.plan(ctx, g.params).bands.map(b => b.value)] : null; };
          check('Print locked: the one value alone where the test can - a 16 degree dome, 12 step-back levels, flow ratio 1 - and the smallest plate with it on where it cannot (a temperature tower: 215 and the next)',
            JSON.stringify([lp('npdome', 16), lp('wavestep', 12), lp('flow', 1), lp('temp', 215)]) === '[[1,[16]],[1,[12]],[1,[1]],[2,[215,220]]]', JSON.stringify([lp('npdome', 16), lp('wavestep', 12), lp('flow', 1), lp('temp', 215)])); }
        const sm = nd.plan(Object.assign({}, ctx, { bedMm: 180 }), Object.assign(nd.params(ctx), { start: 10, step: 5, bands: 5 }));
        check('...a dome whose curve would rise more than 4 mm is left off and said so (25 and 30 degrees at 40 mm across); the winner is the Print card\'s nonplanar angle', JSON.stringify(sm.bands.map(b => b.value)) === '[10,15,20]' && /Not on the plate: 25°, 30°/.test(sm.words) && JSON.stringify(nd.result(ctx, 16)) === '{"npAngle":16}', JSON.stringify([sm.bands, sm.words])); }
    { const wpl = CAL.test('waves').params(ctxFor('profile')), wpg = CAL.test('waves').params(ctxFor('elegoo-petg'));
      check('the Waves test starts at 0.35 / 0.15 on PLA and PETG alike (the owner, 2026-12-19: "they work best on both"), tied, with the floor\'s perimeter',
            [wpl.spacing, wpl.flow, wpg.spacing, wpg.flow, wpl.tie, wpl.perim].join() === '0.35,0.15,0.35,0.15,1,1' && CAL.test('waves').plan(ctxFor('profile'), wpl).rows.waveOutline === true,
            JSON.stringify([wpl.spacing, wpl.flow, wpg.spacing, wpg.flow, wpl.tie, wpl.perim])); }
    { const tp = Object.assign(CAL.test('waves').params(ctx), { tie: 1 }), tplan = CAL.test('waves').plan(ctx, tp), dplan = CAL.test('waves').plan(ctx, CAL.test('waves').params(ctx));
      { const pp = CAL.test('waves').plan(ctx, Object.assign(CAL.test('waves').params(ctx), { tie: 1, perim: 1 })), pn = CAL.test('waves').plan(ctx, Object.assign(CAL.test('waves').params(ctx), { tie: 0, perim: 1 }));
        check('the Waves Floor perimeter lever: with the tie, the floors\' perimeter on (wave_overhang_outline - the tied floors\' walls, laid last), named so; without the tie it does nothing (the wave layer never outlined)',
              pp.rows.waveOutline === true && /floor perimeter/.test(pp.pieces[0].name) && pn.rows.waveOutline === false && !/perimeter/.test(pn.pieces[0].name), JSON.stringify([pp.rows.waveOutline, pp.pieces[0].name, pn.rows.waveOutline])); }
      const up = CAL.test('waves').plan(ctx, Object.assign(CAL.test('waves').params(ctx), { tie: 0 })), fp = CAL.test('waves').plan(ctx, Object.assign(CAL.test('waves').params(ctx), { fillFirst: 1, along: 1 }));
      check('the Waves Tie lever: on by default (the owner, 2026-12-19: "the default mode we need to build from") - the band ties each front in a layer up as it grows (wave_overhang_tie on), named "tied above"; unticked, off',
            tplan.rows.waveTie === true && /, tied above/.test(tplan.pieces[0].name) && dplan.rows.waveTie === true && CAL.test('waves').params(ctx).tie === 1 && up.rows.waveTie === false && !/tied above/.test(up.pieces[0].name), JSON.stringify([tplan.rows.waveTie, dplan.rows.waveTie, up.rows.waveTie]));
      check('the Waves floor: Floor walls last a lever again (2026-12-27), off by default, in the name; along the waves gone - off whatever is asked', fp.direct.waveFloorFillFirst === true && /walls last/.test(fp.pieces[0].name) && up.direct.waveFloorFillFirst === false && !/walls last/.test(up.pieces[0].name) && fp.rows.waveFloorAlong === false && !/along/.test(fp.pieces[0].name), JSON.stringify([fp.rows.waveFloorFillFirst, fp.rows.waveFloorAlong])); }
  }

  section('2h. The torture test: NSO\'s own modules, one closed solid each, and the symptoms that pick them');
  {
    const CSG = require('./nso_csg_node.js').csgContext().NSO_CSG, vmx = require('vm'), sbx = { window: {} }; vmx.createContext(sbx);
    for (const f of ['NSO_Repair.js', 'nso-defects.js']) vmx.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sbx, { filename: f });
    const DEF = sbx.window.NSO_Defects, ctx = ctxFor('bambu-pla-basic');
    for (const f of ['all', 'overhangs', 'bridges', 'strings', 'details', 'gaps', 'corners']) {
      const pc = CAL.test('torture').plan(ctx, { shape: f }).pieces[0], r = await CAL.solidify(pc.soup, CSG), d = DEF.locate(r.soup, {});
      check(f + ': ' + pc.name + ' - ' + (pc.soup.shells || []).length + ' shells -> one closed solid', r.merged && r.parts === 1 && d.openEdges === 0 && d.nonManifoldEdges === 0 && d.components === 1,
        JSON.stringify({ merged: r.merged, parts: r.parts, open: d.openEdges, nm: d.nonManifoldEdges, comp: d.components, reason: r.reason }));
    }
    const sy = CAL.SYMPTOMS.filter(x => x.focus);
    check('the symptoms the torture test shows name it first, each with a module of its own (' + sy.map(x => x.id + ' -> ' + x.focus).join(', ') + ')',
      sy.length === 6 && sy.every(x => x.tests[0] === 'torture' && CAL.TORTURE[x.focus]) && new Set(sy.map(x => x.focus)).size === 6);
  }

  section('2c. Plates: Start, Step, Stop, one winner');
  {
    const glow = ctxFor('bambu-pla-glow'), T = id => CAL.test(id);
    const plate = (id, ctx, p) => CAL.choicesOf(T(id), ctx, p).map(c => c.value);
    const F = T('first'), fctx = Object.assign({ firstLayerMm: 0.2 }, glow);
    /* PICK AND LOCK (the owner, 2026-12-30): Narrow down and Widen are gone - a plate is what Start, Step and Stop say, or a list of values */
    check('no narrow, no widen: the module offers neither, and its page has no such button', CAL.narrow === undefined && CAL.widen === undefined && CAL.ROUND_RULES === undefined &&
      !/cal-\w+-(narrow|widen)|Narrow down|Widen:/.test(require('fs').readFileSync(require('path').join(__dirname, '..', 'index.html'), 'utf8')));
    check('...a plate given as values still prints them, tagged (the locked value\'s own print)', JSON.stringify(plate('first', fctx, Object.assign({}, F.params(fctx), { values: [110, 112, 114] }))) === '[110,112,114]' &&
      F.plan(fctx, Object.assign({}, F.params(fctx), { values: [110, 112, 114] })).pieces.every((p, i) => p.name.endsWith('(' + [110, 112, 114][i] + ')')));
    check('Top surface: one of the dial-in (the owner, 2026-12-10), after first layer flow and before max flow as the Flow section reads (2026-12-30)', CAL.DIAL.map(d => d.test).indexOf('qtop') === CAL.DIAL.map(d => d.test).indexOf('first') + 1 && CAL.DIAL.map(d => d.test).indexOf('maxflow') === CAL.DIAL.map(d => d.test).indexOf('qtop') + 1 && CAL.catOf(CAL.test('qtop')) === 'top');
    /* the owner, 2026-12-10: "bed temp, then the temp cluster ... Then First layer flow ... Then first layer cooling ... Then full flow ratio. Then
       cooling. Then max ratio, top ratio, pressure advance, retraction, and wave" */
    check('the dial-in, as the card reads top to bottom (the owner\'s section orders, 2026-12-30; the bed optional, no step): temperature, first layers fan, cooling, flow ratio, first layer flow, top surface, max flow, PA, retraction, waves',
      CAL.DIAL.map(d => d.cat + ':' + d.test).join(',') === 'temp:qtemp,firstfan:firstfan,fan:fan,flow:qflow,first:first,top:qtop,maxflow:maxflow,pa:pa,retract:retract,waves:waves' &&
      CAL.DIAL.every(d => CAL.catOf(T(d.test)) === d.cat && typeof T(d.test).result === 'function') && CAL.catOf(T('temp')) === 'temp' && CAL.catOf(T('qtemp')) === 'temp');

    /* FLOW FROM START TO STOP (the owner, 2026-12-10: "allow all of the flow tests to have a start and stop point too ... Most tests are
       ranging from 90-120%"): the card's numbers are the values, in per cent */
    const rng = (id, start, step, stop, c) => { const t = T(id), cx = c || glow; return t.plan(cx, Object.assign(t.params(cx), CAL.rangeOf(start, step, stop))).bands.map(b => b.value).join(); };
    check('flow tests ranged: the quick flow ratio, first layer flow and top surface take Start / Step / Stop on their cards, as the full one', ['qflow', 'first', 'qtop'].every(id => T(id).ranged === true) && ['qflow', 'first', 'qtop', 'flow'].every(id => T(id).params(glow).pct === 1));
    check('...quick flow ratio 90 to 120 by 5: 0.90 ... 1.20, seven squares, nothing else', rng('qflow', 90, 5, 120) === '0.9,0.95,1,1.05,1.1,1.15,1.2', rng('qflow', 90, 5, 120));
    check('...full flow ratio 96 to 104 by 2: 0.96 ... 1.04 whatever the ratio now', rng('flow', 96, 2, 104, Object.assign({}, glow, { rows: Object.assign({}, glow.rows, { flowRatio: 0.93 }) })) === '0.96,0.98,1,1.02,1.04');
    check('...its default: 10 under to 10 over the ratio now (0.98: 0.88 ... 1.08)', T('flow').plan(Object.assign({}, glow, { rows: Object.assign({}, glow.rows, { flowRatio: 0.98 }) }), T('flow').params(Object.assign({}, glow, { rows: Object.assign({}, glow.rows, { flowRatio: 0.98 }) }))).bands.map(b => b.value).join() === '0.88,0.93,0.98,1.03,1.08');
    check('...first layer flow 100 to 120 by 5: five squares, one row', rng('first', 100, 5, 120, fctx) === '100,105,110,115,120');
    check('...top surface 95 to 105 by 5, and Stop below Start steps down', rng('qtop', 95, 5, 105) === '0.95,1,1.05' && rng('qtop', 105, 5, 95) === '1.05,1,0.95');
    check('...ten squares at most, held to the setting\'s range (flow ratio 0.40 ... 1.20)', rng('qflow', 30, 1, 130).split(',').length === 10 && rng('qflow', 30, 1, 130).split(',')[0] === '0.4');
    const nrv = [0.95, 0.96, 0.98, 0.99, 1];
    check('...a plate of listed values prints those, not Start to Stop', JSON.stringify(plate('qflow', glow, Object.assign({}, T('qflow').params(glow), { values: nrv }))) === JSON.stringify(nrv));
    /* FIRST LAYERS FAN: TWO LAYERS (the owner, 2026-12-10: "make the first layer cooling test only throw down 2 layers. The third layer is
       where most things start going a different direction, so I want that layer picked up in the cooling test with the tiles") */
    const ffc = Object.assign({ firstLayerMm: 0.2, layerMm: 0.16 }, glow), ff = T('firstfan').plan(ffc, T('firstfan').params(ffc));
    const ffH = Math.max(...ff.pieces[0].soup.filter((v, i) => i % 3 === 2));
    check('first layers fan: tiles two layers tall (0.2 + 0.16), the Fan-off layers row 2 for it', Math.abs(ffH - 0.36) < 1e-6 && ff.rows.fanOff === 2, ffH + ' ' + JSON.stringify(ff.rows));
    check('...its winner locks the fan and the two layers', JSON.stringify(T('firstfan').result(ffc, 40)) === '{"firstFan":40,"fanOff":2}' && /first 2 layers/.test(T('firstfan').resultWords({ firstFan: 40, fanOff: 2 })) && CAL.RECORD_ROWS.fanOff === 'slice-set-fan-off');
    const ctl = T('fan').plan(glow, Object.assign(T('fan').params(glow), { values: [20, 50] }));
    check('...and the cooling tiles\' own fan picks up from the third layer (Fan-off layers 2)', ctl.rows.fanOff === 2, JSON.stringify(ctl.rows));
  }

  section('3. What a result writes');
  {
    const pla = ctxFor('profile'), petg = ctxFor('elegoo-petg');
    const T = id => CAL.test(id);
    check('temperature: the nozzle, and the first layer as far over it as the filament\'s own is', JSON.stringify(T('temp').result(pla, 215)) === JSON.stringify({ nozzleTemp: 215, firstTemp: 215 }),
      JSON.stringify(T('temp').result(pla, 215)));
    const tpu = ctxFor('cr-tpu');
    check('...CR-TPU (215, first layer 235): 225 -> first layer 245', JSON.stringify(T('temp').result(tpu, 225)) === JSON.stringify({ nozzleTemp: 225, firstTemp: 245 }));
    check('max flow: 10 % under the last clean band', T('maxflow').result(petg, 20).maxFlow === 18);
    check('pressure advance: the band\'s K', T('pa').result(petg, 0.045).pa === 0.045);
    check('flow ratio: the square\'s ratio, as its tag says', T('flow').result(pla, 1.03).flowRatio === 1.03);
    check('cooling: the fan cap', T('fan').result(petg, 40).fanMax === 40);
  }

  section('4. The store');
  {
    const st = CAL.makeStore(memStorage());
    const a = { printer: 'a1mini', nozzle: 0.4, nozzleMaterial: 'hardened', filament: 'bambu-pla-glow', spool: ' PLA  Glow ' };
    st.put(a, { nozzleTemp: 230 });
    st.put(Object.assign({}, a, { spool: 'pla glow' }), { maxFlow: 9 });
    const rec = st.get(Object.assign({}, a, { spool: 'Pla Glow' }));
    check('one record per spool, whatever its case or spaces: the two saves together', rec && rec.nozzleTemp === 230 && rec.maxFlow === 9 && !!rec.updated, JSON.stringify(rec));
    check('another nozzle material is another record', st.get(Object.assign({}, a, { nozzleMaterial: 'stainless' })) === null);
    check('another printer is another record', st.get(Object.assign({}, a, { printer: 'p1s' })) === null);
    check('the spools a filament has records for', JSON.stringify(st.spools('bambu-pla-glow')) === '["pla glow"]', JSON.stringify(st.spools('bambu-pla-glow')));
    {
      /* Profile (PLA) is Bambu PLA Basic (the owner, 2026-12-02): an old page's records under 'profile' move over; Basic's own fields win */
      const mem = memStorage(), K = (f, sp) => ['a1mini', '0.4', 'stainless', f, sp].join('|');
      mem.setItem(CAL.STORE_KEY, JSON.stringify({
        [K('profile', '')]: { nozzleTemp: 215, flowRatio: 0.97, locked: { temp: { value: 215 }, flow: { value: 0.97 } }, verified: true },
        [K('profile', 'red')]: { firstFlow: 1.05 },
        [K('bambu-pla-basic', '')]: { flowRatio: 0.98, locked: { flow: { value: 0.98 } } }
      }));
      const s2 = CAL.makeStore(mem), all = s2.all(), basic = all[K('bambu-pla-basic', '')];
      check('a Profile (PLA) record moves to Bambu PLA Basic: its temperature and its temperature lock come over, Basic\'s own flow ratio and lock stay',
        !Object.keys(all).some(k => k.split('|')[3] === 'profile') && basic.nozzleTemp === 215 && basic.flowRatio === 0.98 && basic.locked.temp.value === 215 &&
        basic.locked.flow.value === 0.98 && basic.verified === true && all[K('bambu-pla-basic', 'red')].firstFlow === 1.05, JSON.stringify(all));
      /* ...unless its spool names another filament: the owner's first Glow tests ran as Profile (PLA), spool "PLA Glow" */
      const mem2 = memStorage();
      mem2.setItem(CAL.STORE_KEY, JSON.stringify({
        [K('profile', 'pla glow')]: { firstFlow: 110, locked: { first: { value: 110 } } },
        [K('bambu-pla-basic', 'pla silk')]: { nozzleTemp: 230, movedFrom: 'Profile (PLA)' },
        [K('bambu-pla-basic', 'red')]: { nozzleTemp: 210 }
      }));
      const a2 = CAL.makeStore(mem2).all();
      check('a Profile (PLA) record whose spool is "PLA Glow" goes to Bambu PLA Glow; one an earlier move put on Basic with a Silk spool goes on to Silk; Basic\'s own stay',
        a2[K('bambu-pla-glow', 'pla glow')] && a2[K('bambu-pla-glow', 'pla glow')].locked.first.value === 110 && a2[K('bambu-pla-silk', 'pla silk')].nozzleTemp === 230 &&
        a2[K('bambu-pla-basic', 'red')].nozzleTemp === 210 && Object.keys(a2).length === 3, JSON.stringify(Object.keys(a2)));
      check('...the spool words: Glow, Silk, Matte, PETG Matte, PETG, and anything else Basic',
        JSON.stringify(['PLA Glow', 'silk white', 'PLA Matte', 'PETG matte', 'petg', 'red'].map(CAL.spoolFilament)) ===
        JSON.stringify(['bambu-pla-glow', 'bambu-pla-silk', 'bambu-pla-matte', 'bambu-petg-matte', 'bambu-petg-basic', 'bambu-pla-basic']));
      check('...and the move is written back, once', JSON.stringify(JSON.parse(mem.getItem(CAL.STORE_KEY))) === JSON.stringify(s2.all()));
    }
    st.put(a, { maxFlow: null });
    check('a null field is taken away', st.get(a).maxFlow === undefined && st.get(a).nozzleTemp === 230);
    check('the rows a record fills (not its stamps or the tests it has done)', JSON.stringify(CAL.recordRows({ nozzleTemp: 230, bedTemp: 70, pa: 0.03, fanMax: 50, updated: 'x', done: { first: 'ok' } })) ===
      JSON.stringify({ 'slice-set-nozzle-temp': 230, 'slice-set-bed-temp': 70, 'slice-set-pa': 0.03, 'slice-set-fan-max': 50 }));
    /* THE BED, ONE A PLATE (the owner, 2026-12-11: cool plates on both printers, "would like to simplify plate temp testing going forward") */
    const twoBeds = { nozzleTemp: 220, bedTemp: 35, bedPlate: 'Cool Plate', bedByPlate: { 'Cool Plate': 35, 'Textured PEI Plate': 60 }, locked: { bed: { value: 35, words: 'bed 35 °C on the Cool Plate', plate: 'Cool Plate' }, temp: { value: 220 } } };
    check('the bed a plate: each plate its own locked bed in the rows, none for a plate with none (the filament\'s own for it stays); an older record\'s one bed on any',
      CAL.recordRows(twoBeds, 'Cool Plate')['slice-set-bed-temp'] === 35 && CAL.recordRows(twoBeds, 'Textured PEI Plate')['slice-set-bed-temp'] === 60 &&
      !('slice-set-bed-temp' in CAL.recordRows(twoBeds, 'High Temp Plate')) && CAL.recordRows(twoBeds, 'High Temp Plate')['slice-set-nozzle-temp'] === 220 &&
      CAL.recordRows({ bedTemp: 55 }, 'Cool Plate')['slice-set-bed-temp'] === 55);
    check('...locked for the plates it was locked on (its words name the plate), not for another; an older lock with no plate for any',
      CAL.lockedFor(twoBeds, 'Textured PEI Plate').bed.words === 'bed 60 °C on the Textured PEI Plate' && !CAL.lockedFor(twoBeds, 'High Temp Plate').bed && !!CAL.lockedFor(twoBeds, 'High Temp Plate').temp &&
      !!CAL.lockedFor({ locked: { bed: { value: 60 } } }, 'Cool Plate').bed);
    /* SEVERAL GOOD ONES (the owner, 2026-12-11: "lock multiple temps that work so I don't get stuck on one temp") */
    const goodBeds = Object.assign({}, twoBeds, { bedByPlate: { 'Cool Plate': 40 }, bedOkByPlate: { 'Cool Plate': [35, 40, 45] } });
    check('...several good on a plate: the one picked in the row, all of them in the lock\'s words and the record\'s',
      CAL.recordRows(goodBeds, 'Cool Plate')['slice-set-bed-temp'] === 40 && JSON.stringify(CAL.lockedFor(goodBeds, 'Cool Plate').bed.good) === '[35,40,45]' &&
      CAL.lockedFor(goodBeds, 'Cool Plate').bed.words === 'bed 40 °C on the Cool Plate (good: 35, 40, 45 °C)' && /bed 40 °C on the Cool Plate \(good: 35, 40, 45\)/.test(CAL.recordWords(goodBeds)) && CAL.test('bed').multiLock === true);
    /* FIRST LAYER FLOW A PLATE (the owner, 2026-12-11: "I'm getting gaps on the clear using cold plate, which was very solid before on the
       textured"): the Cool Plate's own, the Textured PEI's own; one locked before plates were kept apart for a plate with none; none at all: the row left */
    {
      const ff = { firstFlow: 112, firstFlowByPlate: { '*': 105, 'Cool Plate': 120 }, locked: { first: { value: 120 } } };
      const ffGot = JSON.stringify([CAL.recordRows(ff, 'Cool Plate')['slice-set-first-flow'], CAL.recordRows(ff, 'Textured PEI Plate')['slice-set-first-flow'], CAL.lockedFor(ff, 'Cool Plate').first.words, CAL.lockedFor(ff, 'Textured PEI Plate').first.words,
         CAL.recordRows({ firstFlow: 108 }, 'Cool Plate')['slice-set-first-flow'], 'slice-set-first-flow' in CAL.recordRows({ firstFlowByPlate: { 'Cool Plate': 120 } }, 'Textured PEI Plate'),
         !!CAL.lockedFor({ firstFlowByPlate: { 'Cool Plate': 120 }, locked: { first: { value: 120 } } }, 'Textured PEI Plate').first, /first layer flow 120 % on the Cool Plate/.test(CAL.recordWords(ff)),
         CAL.test('first').resultWords(CAL.test('first').result({ plateType: 'Cool Plate' }, 118))]);
      check('first layer flow a plate: the Cool Plate its 120, another plate the 105 from before, the words say which', ffGot === JSON.stringify([120, 105, 'first layer flow 120 % on the Cool Plate', 'first layer flow 105 % (locked before plates were kept apart)', 108, false, false, true, 'first layer flow 118 % on the Cool Plate']), ffGot);
    }
    /* THE OWNER'S COOL PLATES (2026-12-11, the makers' charts): BIQU Glacier on the P1S (PLA 45-55, PETG 60-70), TMYPN on the A1 mini (PLA 30-50,
       PETG 50-70) - the bed test starts in the middle and shows both ranges; none for TPU, none on another plate */
    {
      const pr = (printer, filament, plate) => CAL.plateRange({ printer, filament, filamentType: '', plateType: plate });
      const g = pr('p1s', 'bambu-pla-basic', 'Cool Plate'), gp = pr('p1s', 'elegoo-petg', 'Cool Plate'), t = pr('a1mini', 'bambu-pla-basic', 'Cool Plate'), tp = pr('a1mini', 'bambu-petg-basic', 'Cool Plate');
      check('the cool plates\' ranges: Glacier PLA 45-55 (middle 50), PETG 60-70 (65); TMYPN PLA 30-50 (40), PETG 50-70 (60); TPU none; the Textured PEI none',
        g.name === 'BIQU Glacier' && g.mid === 50 && gp.mid === 65 && t.name === 'TMYPN cool plate' && t.mid === 40 && tp.mid === 60 && pr('p1s', 'bambu-tpu-95a', 'Cool Plate').range === null &&
        pr('p1s', 'bambu-pla-basic', 'Textured PEI Plate') === null, JSON.stringify([g, gp, t, tp]));
      const bc = { printer: 'p1s', printerLabel: 'P1S', filament: 'elegoo-petg', filamentType: 'PETG', plateType: 'Cool Plate', rows: { bedTemp: 70 }, base: {} };
      const bGot = JSON.stringify([CAL.test('bed').params(bc).value, CAL.plateRangeWords(bc)]);
      check('...the P1S\'s Glacier with PETG, nothing locked: the bed pad at 65, the words name both ranges', bGot ===
        JSON.stringify([65, 'BIQU Glacier (the P1S\'s Cool Plate), its maker says: PLA 45–55 °C · PETG 60–70 °C. With none locked on it, this PETG starts in the middle, 65 °C.']), bGot);
    }
    /* PETG ON THE COOL PLATE (the owner, 2026-12-11: "These cool plate can be used from 30-70 depending on what filament you use.. I couldn't
       get PETG to stick well at anything under 65 on the P1s"): Bambu's PETG presets give the Cool Plate 0 - the bed test starts from Smooth PEI's */
    {
      const coolCfg = Object.assign({}, tpl, { curr_bed_type: 'Cool Plate' }), pb = PRINT.filamentBase(coolCfg, 'bambu-petg-basic'), lb = PRINT.filamentBase(coolCfg, 'bambu-pla-basic');
      const pc = { base: pb, rows: { bedTemp: pb.bedTemp }, plateType: 'Cool Plate', printerLabel: 'A1 mini' }, bp = CAL.test('bed').params(pc), bw = CAL.test('bed').plan(pc, bp).words;
      check('PETG on the Cool Plate (0 in Bambu\'s preset): the bed pad starts at its Smooth PEI temperature, and says why; PLA keeps its own 35',
        pb.bedTemp === 0 && pb.bedAlt && pb.bedAlt.plate === 'High Temp Plate' && bp.value === Math.round(pb.bedAlt.temp / 5) * 5 && bp.value >= 60 && /no temperature for the Cool Plate/.test(bw) &&
        lb.bedTemp === 35 && lb.bedAlt === null, JSON.stringify([pb.bedTemp, pb.bedAlt, bp, lb.bedTemp]));
    }
    check('...the bed test\'s winner names its plate', JSON.stringify(CAL.test('bed').result({ plateType: 'Cool Plate' }, 35)) === '{"bedTemp":35,"bedPlate":"Cool Plate"}' &&
      CAL.test('bed').resultWords({ bedTemp: 35, bedPlate: 'Cool Plate' }) === 'bed 35 °C on the Cool Plate' && /bed 35 °C on the Cool Plate, bed 60 °C on the Textured PEI Plate/.test(CAL.recordWords(twoBeds)));
    check('...in words', CAL.recordWords({ nozzleTemp: 230, firstTemp: 235, maxFlow: 9, flowRatio: 0.97, pa: 0.03, fanMax: 50 }) ===
      '230 °C (first layer 235), max flow 9 mm³/s, K 0.03, flow ratio 0.97, fan at most 50 %');
    st.forget(a);
    check('forget', st.get(a) === null);
  }

  section('5. The advice');
  {
    const petgSet = Object.assign(PRINT.settingsFromConfig(tpl), { filament: 'elegoo-petg' });
    const cool = PRINT.plannerExtras(tpl, PRINT.cleanSettings(petgSet)).cooling;
    const adv = CAL.advice(Object.assign(ctxFor('elegoo-petg'), { cooling: cool, closeFirst: 3 }));
    const c = adv.find(a => a.kind === 'cooling');
    check('PETG: the fan\'s swing in words - 40 % on slow layers, 90 % on quick ones and on any overhang past 10 %, off for 3 layers',
      c && /40 %/.test(c.text) && /90 %/.test(c.text) && /past 10%/.test(c.text) && /first 3 layers/.test(c.text) && /Cooling/.test(c.text), c && c.text);
    const h = CAL.advice(Object.assign(ctxFor('profile'), { nozzleMaterial: 'hardened', spool: 'PLA Glow' }));
    check('hardened steel and a glow spool each get their line', h.some(a => a.kind === 'nozzle') && h.some(a => a.kind === 'spool'));
    check('and every combination is told the order', adv.some(a => a.kind === 'order') && h.some(a => a.kind === 'order'));
  }

  section('6. The planner');
  {
    const cupObj = (name, x, h) => {
      const s = CAL.cup(20, 20, h || 4, 1.2, 0.6), soup = new Float32Array(s.length);
      for (let i = 0; i < s.length; i += 3) { soup[i] = s[i] + x; soup[i + 1] = s[i + 1]; soup[i + 2] = s[i + 2]; }
      return { name, soup, sourceId: name };
    };
    const sq = (name, x) => {
      const s = CAL.box(-10, -10, 0, 10, 10, 1.4), soup = new Float32Array(s);
      for (let i = 0; i < soup.length; i += 3) soup[i] += x;
      return { name, soup, sourceId: name };
    };
    const gcodeOf = async r => L.text(await L.R.openZip(r.bytes).read('Metadata/plate_1.gcode'));
    const body = g => g.slice(g.indexOf('; CHANGE_LAYER'));
    const slice = async (pieces, extra) => {
      const r = await PRINT.build(PRINT.pieceObjects(pieces, a1.bed), { config: tpl, printer: a1 },
        { settings: Object.assign(PRINT.settingsFromConfig(tpl), { brim: 'none' }, extra || {}) });
      if (!r.ok) throw new Error(r.reason);
      return { r, g: await gcodeOf(r) };
    };
    /* WALL SPEED TESTS (nso-print-planner.js wallTests; the owner, 2026-12-16): each band's tested wall at its speed, held at the max flow
       past it and said; the other walls at their own speed in every band - no slowing for the layer's time (the square's inner walls had
       crawled at 41 mm/s, a little slower each band as the outer sped up) */
    for (const [id, shape, feat, other] of [['wallout', 'square', 'Outer wall', 'Inner wall'], ['wallin', 'round', 'Inner wall', 'Outer wall']]) {
      const t = CAL.test(id), pg = ctxFor('profile'), pl = t.plan(pg, { start: 60, step: 50, bands: 3, band: 3, shape });
      const sl = await slice([{ name: pl.pieces[0].name, soup: new Float32Array(pl.pieces[0].soup), sourceId: id }], pl.rows);
      const sp = {}; let z = 0, f = '', F = 0;
      for (const l of body(sl.g).split('\n')) {
        let m;
        if ((m = /^; Z_HEIGHT: ([\d.]+)/.exec(l))) z = +m[1];
        if ((m = /^; FEATURE: (.*)/.exec(l))) f = m[1];
        if ((m = /^G1 .*F(\d+)/.exec(l))) F = +m[1] / 60;
        if (z > 0.3 && /^G1 X[\d.]+ Y[\d.]+ E[\d.]+/.test(l) && (f === feat || f === other)) { const k = Math.floor((z - 0.2 + 1e-6) / 3) + ' ' + f; (sp[k] = sp[k] || new Set()).add(Math.round(F)); }
      }
      const key = id === 'wallout' ? 'outerSpeedTest' : 'innerSpeedTest', bands = sl.r.stats[key] || [], cap = Math.round(bands[2] && bands[2].held);
      const one = k => sp[k] && sp[k].size === 1 ? [...sp[k]][0] : null;
      const marks = (sl.g.match(new RegExp('; NSO ' + (id === 'wallout' ? 'outer' : 'inner') + ' wall speed test: ', 'g')) || []).length;
      check(id + ' (' + shape + '): 60, 110, 160 mm/s bands of 3 mm - the ' + feat.toLowerCase() + ' at 60 and 110, the third held at the max flow (' + cap + ' mm/s) and said; the ' + other.toLowerCase() + ' at one speed throughout',
        bands.map(b => b.value).join() === '60,110,160' && bands[0].held == null && cap > 110 && cap < 160 && marks === 3 && /held at \d+ mm\/s/.test(sl.g) &&
        one('0 ' + feat) === 60 && one('1 ' + feat) === 110 && one('2 ' + feat) === cap && one('0 ' + other) != null && one('0 ' + other) === one('1 ' + other) && one('1 ' + other) === one('2 ' + other),
        JSON.stringify([bands, Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, [...v]]))]));
      /* G-scope's slider flags (nso-gcode-lines.js eventOf): a flag at each band, its speed, the held one said */
      const GL = require(path.join(ROOT, 'nso-gcode-lines.js')), ev = GL.parseGcode(sl.g).events.filter(e => e.kind === 'speed');
      check(id + ': G-scope flags each band on the slider - ' + ev.map(e => e.text).join(' | '),
        ev.length === 3 && /^(Outer wall|Inner walls) at 60 mm\/s/.test(ev[0].text) && / 110 mm\/s/.test(ev[1].text) && /held at \d+ mm\/s/.test(ev[2].text) &&
        ev[1].z > ev[0].z && ev[2].z > ev[1].z, JSON.stringify(ev));
    }
    /* FUZZY SKIN (nso_slicer.js fuzzySkinPass; the fuzzy card's blocks): a block's own fuzzy skin roughens its outer wall - points about the
       point distance apart, pushed off the face by up to the thickness - from the second layer; the plain one beside it keeps four corners */
    {
      const blk = (name, x) => { const s = CAL.box(-7.5, -7.5, 0, 7.5, 7.5, 3), soup = new Float32Array(s); for (let i = 0; i < soup.length; i += 3) soup[i] += x; return { name, soup, sourceId: name }; };
      const pcs = [blk('plain', -12), Object.assign(blk('fuzzy', 12), { printOver: { fuzzy: 'external', fuzzyThick: 0.3, fuzzyDist: 0.5 } })];
      const sl = await slice(pcs);
      const by = {}; let z = 0, f = '', ob = null;
      for (const l of body(sl.g).split('\n')) {
        let m;
        if ((m = /^; Z_HEIGHT: ([\d.]+)/.exec(l))) z = +m[1];
        if ((m = /^; FEATURE: (.*)/.exec(l))) f = m[1];
        if ((m = /^M624 (\S+)/.exec(l))) ob = m[1];
        if (f === 'Outer wall' && (m = /^G1 X([\d.]+) Y([\d.]+) E/.exec(l))) { const k = ob + '@' + z; (by[k] = by[k] || []).push([+m[1], +m[2]]); }
      }
      /* each object's outer wall at z 1 and at the first layer: its points, and the farthest a point stands off the block's straight face */
      const cx = a1.bed.x / 2, off = (pts, x0) => Math.max(...pts.map(([x, y]) => { const dx = Math.abs(x - cx - x0), dy = Math.abs(y - a1.bed.y / 2); return Math.abs(Math.max(dx, dy) - (7.5 - 0.21)); }));
      const keys = Object.keys(by), at = (zz, fuzzy) => keys.filter(k => +k.split('@')[1] === zz).map(k => by[k]).find(p => (Math.min(...p.map(q => q[0])) > cx) === fuzzy);
      const f1 = at(1, true), p1 = at(1, false), f0 = at(0.2, true);
      check('fuzzy skin: the fuzzy block\'s outer wall at z 1 is ~120 points (60 mm at 0.5 apart), off its face by up to 0.3 mm; the plain block 5 or fewer, on its face; the first layer plain',
        f1 && p1 && f0 && f1.length > 90 && f1.length < 160 && off(f1, 12) > 0.15 && off(f1, 12) <= 0.35 && p1.length <= 6 && off(p1, -12) < 0.05 && f0.length <= 6,
        JSON.stringify([f1 && f1.length, f1 && off(f1, 12), p1 && p1.length, p1 && off(p1, -12), f0 && f0.length]));
      /* THE NOISE TYPES (fuzzyNoise; the owner, 2026-12-18): Classic pushes each point at random - its neighbours' pushes unrelated; Perlin
         reads a field through the part - neighbouring points along the wall, and the same spot a layer up, pushed alike */
      const signed = (pts, x0) => pts.map(([x, y]) => Math.max(Math.abs(x - cx - x0), Math.abs(y - a1.bed.y / 2)) - (7.5 - 0.21));
      const corr = v => { const m = v.reduce((a, b) => a + b, 0) / v.length; let n = 0, d = 0; for (let i = 0; i + 1 < v.length; i++) n += (v[i] - m) * (v[i + 1] - m); for (const x of v) d += (x - m) * (x - m); return n / d; };
      const lag = {};
      for (const [type, scale] of [['classic', 1], ['perlin', 3], ['billow', 3], ['ridgedmulti', 3], ['voronoi', 3]]) {
        const s2 = await slice([Object.assign(blk('n', 12), { printOver: { fuzzy: 'external', fuzzyThick: 0.3, fuzzyDist: 0.5, fuzzyNoise: type, fuzzyScale: scale } })]);
        const L2 = {}; let z2 = 0, f2 = '';
        for (const l of body(s2.g).split('\n')) { let m; if ((m = /^; Z_HEIGHT: ([\d.]+)/.exec(l))) z2 = +m[1]; if ((m = /^; FEATURE: (.*)/.exec(l))) f2 = m[1]; if (f2 === 'Outer wall' && (m = /^G1 X([\d.]+) Y([\d.]+) E/.exec(l))) (L2[z2] = L2[z2] || []).push([+m[1], +m[2]]); }
        const v = signed(L2[1] || [], 12);
        lag[type] = { along: +corr(v).toFixed(2), max: +Math.max(...v.map(Math.abs)).toFixed(2), n: v.length };
      }
      check('fuzzy noise types: Classic\'s neighbouring pushes unrelated (along the wall), Perlin\'s, Billow\'s, Ridged\'s and Voronoi\'s at a 3 mm feature size alike; each within the thickness - ' + JSON.stringify(lag),
        Math.abs(lag.classic.along) < 0.3 && ['perlin', 'billow', 'ridgedmulti', 'voronoi'].every(t => lag[t].along > 0.6 && lag[t].max <= 0.32 && lag[t].n > 90) && lag.classic.max <= 0.32, JSON.stringify(lag));
    }
    /* A WALL RISING OUT OF A FLAT TOP STANDS ON SOLID (ensure vertical shell thickness; the owner's PETG cooling steps, 2026-12-03: torn along
       every step's back edge, the next step's outer wall laid on sparse infill). On the first step's top layer (5 mm), the band under the
       second step's walls - 0 to 0.85 mm past their boundary - is solid infill, not sparse */
    {
      /* (the staircase that test was: three steps 24 wide, 30 deep, 5 mm apart) */
      const pg = ctxFor('bambu-petg-basic'), st0 = []; [0, 1, 2].forEach(k => CAL.box(-36 + k * 24, -15, 0, -36 + (k + 1) * 24, 15, (k + 1) * 5, st0));
      const pq = { pieces: [{ name: 'Cooling steps 20-80 %', soup: st0 }], rows: Object.assign({}, CAL.test('fan').plan(pg, CAL.test('fan').params(pg)).rows, { fanOff: '' }) };
      const so = new Float32Array((await CAL.solidify(pq.pieces[0].soup, require('./nso_csg_node.js').csgContext().NSO_CSG)).soup);
      const sl = await slice([{ name: pq.pieces[0].name, soup: so, sourceId: 'steps' }], pq.rows);
      let x0 = Infinity; for (let i = 0; i < so.length; i += 3) x0 = Math.min(x0, so[i]);
      const edge = x0 + 24 + a1.bed.x / 2, at = { solid: 0, sparse: 0 };
      let z = 0, feat = null, pos = [0, 0];
      for (const l of body(sl.g).split('\n')) {
        let m;
        if ((m = /^; Z_HEIGHT: ([\d.]+)/.exec(l))) z = +m[1];
        if ((m = /^; FEATURE: (.*)/.exec(l))) feat = m[1];
        m = /^G1 (?:X([\d.]+) ?)?(?:Y([\d.]+) ?)?(?:Z[\d.]+ ?)?(?:E(-?[\d.]+))?/.exec(l);
        if (m && (m[1] || m[2])) {
          const p = [m[1] ? +m[1] : pos[0], m[2] ? +m[2] : pos[1]];
          if (Math.abs(z - 5) < 1e-6 && m[3] && +m[3] > 0) {
            const mx = (p[0] + pos[0]) / 2;
            if (mx > edge + 0.05 && mx < edge + 0.8) { if (feat === 'Internal solid infill') at.solid++; else if (feat === 'Sparse infill') at.sparse++; }
          }
          pos = p;
        }
      }
      check('the cooling steps: on a step\'s top layer, the band the next step\'s walls stand on is solid infill (ensure vertical shell thickness)', at.solid > 10 && at.solid > 5 * at.sparse, JSON.stringify(at));
    }
    /* THE SEAM (the owner's PA tower, 2026-12-02: "this spotty seam is visible in the print"): every outer wall loop of the PA tower starts on its
       rib at the back - not on a front corner (the ones read) or a tally mark */
    {
      const pa = CAL.test('pa'), pg = ctxFor('bambu-pla-glow'), pp = pa.plan(pg, pa.params(pg));
      const so = new Float32Array((await CAL.solidify(pp.pieces[0].soup, require('./nso_csg_node.js').csgContext().NSO_CSG)).soup);
      const sl = await slice([{ name: pp.pieces[0].name, soup: so, sourceId: 'pa' }], pp.rows);
      let feat = null, pos = [0, 0], started = false; const starts = [], gaps = []; let zNow = 0;
      for (const l of body(sl.g).split('\n')) {
        if (l.startsWith('; CHANGE_LAYER')) started = false;
        const zh = /^; Z_HEIGHT: ([\d.]+)/.exec(l); if (zh) zNow = +zh[1];
        const f = /^; FEATURE: (.*)/.exec(l); if (f) { feat = f[1]; started = false; }
        const m = /^G1 (?:X([\d.]+) ?)?(?:Y([\d.]+) ?)?(?:Z[\d.]+ ?)?(?:E(-?[\d.]+))?/.exec(l);
        if (m && (m[1] || m[2])) {
          const q = [m[1] ? +m[1] : pos[0], m[2] ? +m[2] : pos[1]], ext = m[3] && +m[3] > 0;
          if (feat === 'Outer wall' && ext && !started) { starts.push([pos[0] - a1.bed.x / 2, pos[1] - a1.bed.y / 2]); started = true; }
          /* (a travel ends a loop: the inside one starts after it, under the same feature) */
          if (!ext) started = false;
          /* gap infill: where it lays plastic (the 1.2 mm wall's: a dab at every corner, starting and stopping there) */
          if (feat === 'Gap infill' && ext) gaps.push([q[0] - a1.bed.x / 2, q[1] - a1.bed.y / 2, zNow]);
          pos = q;
        }
      }
      const onRib = starts.filter(q => Math.abs(q[0]) < 1.5 && q[1] > 18).length, nL = (body(sl.g).match(/^; CHANGE_LAYER/gm) || []).length, perLayer = starts.length / nL;
      check('the PA tower\'s seams: every outer wall loop - outside and inside - starts at a rib on its back (' + starts.length + ' loops, ' + perLayer.toFixed(2) + ' a layer)', starts.length >= 400 && onRib === starts.length && perLayer > 1.9, onRib + ' of ' + starts.length);
      /* EVERY CORNER THE SAME (the owner, 2026-12-10: "maybe 1-2 of the 4 corners on levels looking good") */
      const atCorner = gaps.filter(q => q[2] > 0.3 && Math.abs(q[0]) > 15 && Math.abs(q[1]) > 15);
      check('...no gap infill at its corners above the first layer: the wall is two lines, nothing between (' + gaps.length + ' gap infill points, all at the rib and the tally marks)', atCorner.length === 0, JSON.stringify(atCorner));
      check('...and it runs straight through: no wait off the tower', !/^; NSO cool wait: /m.test(body(sl.g)));
    }
    /* THE CONES' SEAMS (the owner, 2026-12-11, the retraction cluster in Studio's preview: "Can we clean up the seams ... This looks like it
       would cloud the reading towards the top"): round cones let the aligned seam drift a little each layer and step round the cone; each cone
       is a teardrop now, its one edge facing out of the cluster, and every outer wall loop starts on it */
    for (const shape of ['cluster', 'cones', 'needles']) {
      const rc = CAL.test('retcone'), pg = ctxFor('bambu-pla-basic'), rp = rc.plan(pg, Object.assign(rc.params(pg), { shape }));
      const sl = await slice([{ name: rp.pieces[0].name, soup: new Float32Array(rp.pieces[0].soup), sourceId: 'rc' }], rp.rows);
      const S = CAL.RETCONE[shape], at = shape === 'cluster' ? [...Array(S.count)].map((_, c) => [S.apart * Math.cos(Math.PI / 2 + 2 * Math.PI * c / S.count), S.apart * Math.sin(Math.PI / 2 + 2 * Math.PI * c / S.count)]) : [[-S.apart / 2, 0], [S.apart / 2, 0]];
      let feat = null, pos = [0, 0], started = false, z = 0, n = 0, off = 0;
      for (const l of body(sl.g).split('\n')) {
        let m; if ((m = /^; Z_HEIGHT: ([\d.]+)/.exec(l))) z = +m[1];
        if ((m = /^; FEATURE: (.*)/.exec(l))) { feat = m[1]; started = false; }
        m = /^G1 (?:X([\d.]+) ?)?(?:Y([\d.]+) ?)?(?:Z[\d.]+ ?)?(?:E(-?[\d.]+))?/.exec(l);
        if (m && (m[1] || m[2])) {
          const ext = m[3] && +m[3] > 0;
          if (feat === 'Outer wall' && ext && !started && z > 1.2) {
            started = true;
            const x = pos[0] - a1.bed.x / 2, y = pos[1] - a1.bed.y / 2, c = at.reduce((b, q) => Math.hypot(x - q[0], y - q[1]) < Math.hypot(x - b[0], y - b[1]) ? q : b);
            if (Math.hypot(x - c[0], y - c[1]) > 1.5 * S.r0) { pos = [m[1] ? +m[1] : pos[0], m[2] ? +m[2] : pos[1]]; continue; }   /* (the tally fin's loops) */
            let d = Math.atan2(y - c[1], x - c[0]) - Math.atan2(c[1], c[0]); d = Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) * 180 / Math.PI;
            n++; if (d > 2) off++;
          }
          if (!ext) started = false;
          pos = [m[1] ? +m[1] : pos[0], m[2] ? +m[2] : pos[1]];
        }
      }
      check('retraction ' + shape + ': every outer wall loop (' + n + ') starts on its cone\'s edge, facing out of the group - one straight seam a cone', n > 150 && off === 0, off + ' of ' + n + ' off it');
    }
    {
      const tw = CAL.tempTower(2, 8), tsoup = new Float32Array(tw);
      const tower = await slice([{ name: 'Temperature tower', soup: tsoup, sourceId: 't' }], { nozzleTemp: 230, tempStep: -5, tempBand: 8 });
      const lt = CAL.test('qtemp'), lplan = lt.plan(ctxFor('profile'), Object.assign(lt.params(ctxFor('profile')), { start: 225, step: -5, bands: 3 }));
      const labelled = await slice([{ name: 'Temperature tower', soup: new Float32Array(lplan.pieces[0].soup), sourceId: 'tl' }], { nozzleTemp: 225, tempStep: -5, tempBand: 5 });
      check('the labelled quick tower slices: 15 mm, its bridges, one object', labelled.r.ok && Math.abs(labelled.r.stats.maxZ - 15) < 1e-6 && labelled.r.features.indexOf('Bridge') >= 0 && labelled.r.objects === 1,
        labelled.r.stats.maxZ + ' ' + labelled.r.features.join(','));
      check('the temperature tower slices: 16 mm, a bridge over the gap, 230 then 225', tower.r.ok && Math.abs(tower.r.stats.maxZ - 16) < 1e-6 &&
        tower.r.features.indexOf('Bridge') >= 0 && /M104 S225 ; NSO temperature step/.test(body(tower.g)), tower.r.stats.maxZ + ' ' + tower.r.features.join(','));
    }
    const one = [cupObj('cup', 0, 6)];
    const plain = await slice(one);
    const bp = body(plain.g);
    check('an untouched card: no M900 of NSO\'s, no test marks', !/M900/.test(bp) && !/NSO (fan|PA) test/.test(bp) && plain.r.stats.pressureAdvance === null && plain.r.stats.fanTest === null);

    const fan = await slice(one, { fanTest: '0, 50, 2' });
    const bf = body(fan.g);
    check('a fan test: each band marked, and its fan set at the band', /; NSO fan test: 0 % from z/.test(bf) && /; NSO fan test: 50 % from z 2/.test(bf) && /; NSO fan test: 100 % from z 4/.test(bf),
      (bf.match(/; NSO fan test.*/g) || []).join(' | '));
    const at = bf.indexOf('; NSO fan test: 50 %'), next = bf.slice(at, at + 400);
    check('...M106 S127.5 right after the 50 % mark', /\nM106 S127\.5\n/.test(next), next.slice(0, 200));
    const fanS = (bf.match(/^M106 S[\d.]+/gm) || []).map(l => +l.slice(6));
    check('...and nothing else sets the part fan: no overhang or layer-time fan between bands', fanS.every(v => [0, 127.5, 255].includes(v)), fanS.join(','));
    check('...the readout\'s bands', fan.r.stats.fanTest && fan.r.stats.fanTest.map(b => b.value).join(',') === '0,50,100', JSON.stringify(fan.r.stats.fanTest));

    {
      const pt = CAL.test('pa'), pp = pt.plan(ctxFor('profile'), pt.params(ctxFor('profile')));
      const pat = await slice([{ name: 'PA tower', soup: new Float32Array(pp.pieces[0].soup), sourceId: 'pt' }], pp.rows);
      check('the tallied PA tower slices: one object, 50 mm, an M900 at each of its 10 bands of 5 mm', pat.r.ok && pat.r.objects === 1 && Math.abs(pat.r.stats.maxZ - 50) < 1e-6 && (pat.r.stats.paTest || []).length === 10,
        pat.r.stats.maxZ + ' ' + (pat.r.stats.paTest || []).length);
    }
    /* THE QUICK TEMPERATURE TEST'S CLUSTER (the owner, 2026-12-10: "Make the temp-banded cluster as a dropdown option under the initial temp
       quick test ... Tower or cluster covers both bases. Start and stop point for temps so I can test both ends") */
    {
      const qt = CAL.QUICK.find(t => t.id === 'qtemp'), qc = ctxFor('bambu-petg-basic'), qp = qt.params(qc);
      const tw = qt.plan(qc, Object.assign({}, qp, { shape: 'tower' })), cl = qt.plan(qc, Object.assign({}, qp, { start: 270, step: -10, bands: 5, shape: 'cluster' }));
      check('quick temperature: Start, Step and Stop on its card (ranged); the tower from PETG Basic\'s own up to 10 past its top (' + qc.base.nozzleTemp + ' ... ' + (qc.base.rangeHigh + 10) + ')', qt.ranged === true && /^Temperature tower /.test(tw.pieces[0].name) &&
        tw.bands[0].value === Math.round(qc.base.nozzleTemp / 5) * 5 && tw.bands[tw.bands.length - 1].value === qc.base.rangeHigh + 10, tw.pieces[0].name);
      check('...the cluster: five cones banded 270 down to 230 °C (PETG Basic\'s whole range), 5 mm a band, the temperature rows set', cl.pieces[0].name === 'Temperature cluster 270-230' && cl.bands.map(b => b.value).join() === '270,260,250,240,230' &&
        cl.bands[4].toZ === 25 && cl.rows.nozzleTemp === 270 && cl.rows.tempStep === -10 && cl.rows.tempBand === 5 && cl.rows.retractTest === '' && !cl.refused, JSON.stringify([cl.pieces[0].name, cl.rows, cl.refused]));
      const so = cl.pieces[0].soup, H = Math.max(...so.filter((v, i) => i % 3 === 2));
      check('...its soup the retraction cluster\'s, as tall as its bands', so.length === CAL.coneLayout('cluster', 5, 5).length && Math.abs(H - 25) < 1e-6, H);
      check('...past the hotend refused, past the filament\'s top allowed, as the tower', !!qt.plan(qc, Object.assign({}, qp, { start: 310, step: -10, bands: 2, shape: 'cluster' })).refused &&
        !qt.plan(qc, Object.assign({}, qp, { start: 290, step: -10, bands: 3, shape: 'cluster' })).refused);
    }
    /* CLARITY (the owner, 2026-12-10: "ready for Clarity test ... dial in "glass" print quality"): solid blocks, a flow each over the locked */
    {
      const ct = CAL.test('clarity'), cc = Object.assign(ctxFor('bambu-petg-basic'), { plateType: 'Cool Plate' }), cp = ct.params(cc), pl = ct.plan(cc, cp);
      check('clarity: five blocks at +0 to +12 % over the locked flow ratio, each named for it (its flow to the planner), sharing the flow ratio\'s lock',
        pl.pieces.map(pc => pc.name).join('|') === 'Clarity block 0 %|Clarity block +3 %|Clarity block +6 %|Clarity block +9 %|Clarity block +12 %' && ct.base === 'flow' &&
        JSON.stringify(PRINT.objectFlowOf(pl.pieces.map(pc => ({ name: pc.name })))) === '[1,1.03,1.06,1.09,1.12]', JSON.stringify(pl.pieces.map(pc => pc.name)));
      check('...100 % aligned rectilinear infill, one wall, half speed set in the rows; on the Cool Plate said', pl.rows.density === 100 && pl.rows.sparsePattern === 'alignedrectilinear' && pl.rows.walls === 1 && pl.rows.speedPct === 50 &&
        /On the Cool Plate\./.test(pl.words), JSON.stringify(pl.rows));
      const tex = ct.plan(Object.assign({}, cc, { plateType: 'Textured PEI Plate' }), Object.assign({}, cp, { walls: 2, speed: 40 }));
      check('...its Walls and Speed from the card; a textured plate warned of', tex.rows.walls === 2 && tex.rows.speedPct === 40 && /Not on a smooth plate/.test(tex.words), tex.words);
      const fr = (cc.rows && cc.rows.flowRatio) || (cc.base && cc.base.flowRatio) || 1;
      check('...the winner locks as the flow ratio (+6 % of ' + fr + ')', ct.result(cc, 6).flowRatio === Math.round(fr * 1.06 * 1000) / 1000, JSON.stringify(ct.result(cc, 6)));
      const H = Math.max(...pl.pieces[0].soup.filter((v, i) => i % 3 === 2));
      check('...6 mm thick to look through', Math.abs(H - 6) < 1e-6, H);
      const cg = await slice(pl.pieces.map(pc => { const so = new Float32Array(pc.soup); for (let i = 0; i < so.length; i += 3) { so[i] += pc.at[0]; so[i + 1] += pc.at[1]; } return { name: pc.name, soup: so, sourceId: pc.name }; }),
        Object.assign({ filament: 'bambu-petg-basic' }, { density: 100, pattern: 'alignedrectilinear', walls: 1, speedPct: 50 }));
      check('...sliced solid: 100 % aligned rectilinear, one wall', /^; sparse_infill_density = 100%/m.test(cg.g) && /^; sparse_infill_pattern = alignedrectilinear$/m.test(cg.g) && /^; wall_loops = 1$/m.test(cg.g),
        ['sparse_infill_density', 'sparse_infill_pattern', 'wall_loops'].map(k => (new RegExp('^; ' + k + ' = .*', 'm').exec(cg.g) || [''])[0]).join(' '));
      /* 2026-12-10, the owner: "we need the aligned infill for it to work" - every fill line of every layer, the first to the top, one way */
      const angOf = g => { const per = []; let feat = '', x = null, y = null, lay = 0; body(g).split('\n').forEach(l => { let m; if (l === '; CHANGE_LAYER') { lay++; per[lay] = per[lay] || {}; }
        if ((m = /^; FEATURE: (.*)/.exec(l))) feat = m[1]; if ((m = /^G1 (.*)/.exec(l))) { const d = {}; m[1].replace(/([XYE])([-\d.]+)/g, (_, k, v) => { d[k] = +v; }); const nx = d.X != null ? d.X : x, ny = d.Y != null ? d.Y : y;
          if (d.E > 0 && x != null && /infill|surface/i.test(feat) && Math.hypot(nx - x, ny - y) > 4) { const a = ((Math.round(Math.atan2(ny - y, nx - x) * 180 / Math.PI) % 180) + 180) % 180; per[lay][a] = (per[lay][a] || 0) + 1; } x = nx; y = ny; } }); return per.filter(Boolean).map(o => Object.keys(o).sort((a, b) => o[b] - o[a])[0]).filter(Boolean); };
      const angs = angOf(cg.g), uniq = [...new Set(angs)];
      check('...every layer\'s fill lines one way, the solid layers too (' + angs.length + ' layers at ' + uniq.join(', ') + ' deg)', angs.length >= 25 && uniq.length === 1, JSON.stringify(angs));
      const alt = angOf((await slice([{ name: 'cube', soup: new Float32Array(CAL.box(-10, -10, 0, 10, 10, 6)), sourceId: 'c' }], { filament: 'bambu-petg-basic', density: 100, pattern: 'zigzag' })).g);
      check('...rectilinear at 100 % still turns a layer (' + [...new Set(alt)].join(', ') + ' deg)', new Set(alt).size === 2, JSON.stringify(alt.slice(0, 6)));
    }
    /* RETRACTION CONES (the owner, 2026-12-10: "PETG only strings on very slim columns/cones. Make a few cone options ... really hone each
       filament in"): the pillars' follow-up, three layouts, banded up the height, a fine round about the locked length */
    {
      const rt = CAL.test('retcone'), rc = ctxFor('bambu-petg-basic');
      const near = rt.params(Object.assign({}, rc, { rows: Object.assign({}, rc.rows, { retractLen: 0.45 }) }));
      check('retraction cones: shares the pillars\' lock; after them 0.2 mm either side of the locked length, a band every 0.1', rt.base === 'retract' && near.start === 0.25 && near.step === 0.1 && near.bands === 5 && near.shape === 'cones', JSON.stringify(near));
      const want = { cones: [2, 10, 2, 34], needles: [2, 4, 1, 15], cluster: [5, 8, 1.5, 14.1] };
      Object.keys(want).forEach(shape => {
        const pl = rt.plan(rc, Object.assign({}, near, { shape })), so = pl.pieces[0].soup, w = want[shape];
        /* each cone's foot (z 0.8) and tip (the top) points, grouped by the nearest centre */
        const H = Math.max(...so.filter((v, i) => i % 3 === 2)), feet = [], tips = [];
        for (let i = 0; i < so.length; i += 3) { if (Math.abs(so[i + 2] - 0.8) < 1e-6) feet.push([so[i], so[i + 1]]); if (Math.abs(so[i + 2] - H) < 1e-6) tips.push([so[i], so[i + 1]]); }
        /* the tips: the top's points (the fin's top too, beside them), grouped about their centres - the cones' centres the narrow groups */
        const groups = []; tips.forEach(q => { const g = groups.find(g => Math.hypot(g[0][0] - q[0], g[0][1] - q[1]) < 3); if (g) g.push(q); else groups.push([q]); });
        /* a tip's centre: the circle through its arc (the cones are teardrops since 2026-12-11 - one seam edge - so not the points' mean) */
        const circ = g => { const m = [g.reduce((a, q) => a + q[0], 0) / g.length, g.reduce((a, q) => a + q[1], 0) / g.length];
          const arc = g.filter(q => Math.hypot(q[0] - m[0], q[1] - m[1]) < Math.max(...g.map(p => Math.hypot(p[0] - m[0], p[1] - m[1]))) - 1e-6);
          if (arc.length < 3) return m;
          const [A, B, C] = [arc[0], arc[Math.floor(arc.length / 2)], arc[arc.length - 1]], d = 2 * (A[0] * (B[1] - C[1]) + B[0] * (C[1] - A[1]) + C[0] * (A[1] - B[1]));
          if (Math.abs(d) < 1e-9) return m;
          const a2 = A[0] * A[0] + A[1] * A[1], b2 = B[0] * B[0] + B[1] * B[1], c2 = C[0] * C[0] + C[1] * C[1];
          return [(a2 * (B[1] - C[1]) + b2 * (C[1] - A[1]) + c2 * (A[1] - B[1])) / d, (a2 * (C[0] - B[0]) + b2 * (A[0] - C[0]) + c2 * (B[0] - A[0])) / d]; };
        const centres = groups.map(g => [...circ(g), Math.max(...g.map(q => Math.hypot(q[0] - g[0][0], q[1] - g[0][1]))), g.some(q => q[1] <= -1.2 + 1e-6 && q[1] >= -1.81 || Math.abs(q[1] - 1.2) < 1e-6)])
          .filter(c => c[2] <= w[2] + 0.01 && !c[3]);      /* (not the fin's top or its last tally, at y -1.2 to -1.8 and +1.2) */
        let minGap = Infinity; centres.forEach((a, i) => centres.slice(i + 1).forEach(b => { minGap = Math.min(minGap, Math.hypot(a[0] - b[0], a[1] - b[1])); }));
        const sep = pl.pieces[0].name;
        check('...' + shape + ': ' + w[0] + ' tips, ' + w[3] + ' mm apart', centres.length === w[0] && Math.abs(minGap - w[3]) < 0.15 && feet.length > 0, JSON.stringify([centres.length, minGap]));
        check('...' + shape + ': ' + sep + ', ' + H + ' mm tall, banded every 4 mm, the retraction rows set',
          new RegExp('^Retraction ' + shape + ' 0.25-0.65 mm$').test(sep) && Math.abs(H - 20) < 1e-6 && pl.bands.length === 5 && pl.bands[4].toZ === 20 && pl.rows.retractTest === '0.25, 0.1, 4' && pl.rows.retractLen === '' &&
          /^Retraction (cones|needles|cluster)/.test(sep), JSON.stringify([sep, H, pl.rows]));
        check('...' + shape + ': ' + pl.words, pl.words.indexOf(w[1] + ' mm at the foot, ' + w[2] + ' mm at the tip') > 0, pl.words);
      });
      /* sliced: every band's retractions that long, the tips printed */
      const cp = rt.plan(rc, Object.assign({}, near, { shape: 'needles' }));
      const cg = await slice([{ name: cp.pieces[0].name, soup: new Float32Array(cp.pieces[0].soup), sourceId: 'rc' }], Object.assign({ filament: 'bambu-petg-basic' }, cp.rows));
      const marks = (cg.g.match(/; NSO retraction test: [\d.]+ mm/g) || []).map(m => +/([\d.]+) mm/.exec(m)[1]);
      check('...the needles sliced: five bands marked, 0.25 to 0.65 mm, the tips printed to the top', marks.join() === '0.25,0.35,0.45,0.55,0.65' && /; Z_HEIGHT: 19\.[89]/.test(cg.g), marks.join());
    }
    /* PA LINES (the owner, 2026-12-09: "I'd like to add one of these line tests as a follow-up to our tower"): Bambu Studio's line test - a line
       a K, 3.5 mm apart, 20 mm slow, 40 fast, 20 slow, an M900 before each - sliced on the A1 mini in PETG Basic */
    {
      const lt = CAL.test('paline'), lc = ctxFor('bambu-petg-basic'), lp = lt.params(lc), pl = lt.plan(lc, lp);
      const lines = pl.pieces.filter(pc => /^PA line K/.test(pc.name));
      check('PA lines: a line a K, one piece each, named for it (' + lines.length + ', K ' + pl.bands[0].value + ' to ' + pl.bands[pl.bands.length - 1].value + '), the pad of numbers beside; shares the tower\'s lock',
        lines.length === pl.bands.length && lines.length >= 20 && pl.pieces.length === lines.length + 1 && lt.base === 'pa' && lt.brim === 'none' && lt.result(lc, 0.04).pa === 0.04);
      const near = lt.params(Object.assign({}, lc, { rows: Object.assign({}, lc.rows, { pa: 0.04 }) }));
      check('...as the tower\'s follow-up: K 0.02 either side of the K it has, a line every 0.002', near.start === 0.02 && near.step === 0.002 && near.bands === 21, JSON.stringify(near));
      check('...the K of each line object to the planner, by its name; nothing for any other', JSON.stringify(PRINT.objectPAOf([{ name: 'PA line K0.032' }, { name: 'PA line numbers' }])) === '[0.032,null]' && PRINT.objectPAOf([{ name: 'a' }]) === null);
      /* placed as the plate places them: each centred on its own outline, then moved to its `at` */
      const onPlate = pc => { const so = new Float32Array(pc.soup); let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (let i = 0; i < so.length; i += 3) { x0 = Math.min(x0, so[i]); x1 = Math.max(x1, so[i]); y0 = Math.min(y0, so[i + 1]); y1 = Math.max(y1, so[i + 1]); }
        for (let i = 0; i < so.length; i += 3) { so[i] += pc.at[0] - (x0 + x1) / 2; so[i + 1] += pc.at[1] - (y0 + y1) / 2; } return so; };
      const lg = body((await slice(pl.pieces.map(pc => ({ name: pc.name, soup: onPlate(pc), sourceId: pc.name })), Object.assign({ filament: 'bambu-petg-basic', brim: 'none' }, pl.rows))).g);
      const LS = lg.split('; CHANGE_LAYER'), withLines = LS.map((t, i) => /NSO PA line: /.test(t) ? i : -1).filter(i => i >= 0), L1 = LS[withLines[0]] || '', runs = [], bad = [];
      { let x = null, y = null, F = null, A = null, cur = null;
        for (const l of L1.split('\n')) {
          const mk = /NSO PA line: K ([\d.]+), (\d+) mm\/s/.exec(l); if (mk) { cur = { K: +mk[1], v: +mk[2], segs: [] }; runs.push(cur); continue; }
          if (/^; WIPE_START|NSO PA lines done/.test(l)) cur = null;
          const ma = /^M204 S(\d+)/.exec(l); if (ma) A = +ma[1];
          const m = /^G1 (.*)/.exec(l); if (!m) continue; const d = {}; m[1].replace(/([XYEF])([-\d.]+)/g, (_, k, v) => { d[k] = +v; });
          if (d.F) F = d.F / 60; const nx = d.X != null ? d.X : x, ny = d.Y != null ? d.Y : y;
          if (cur && d.E > 0 && x != null && (nx !== x || ny !== y)) { cur.segs.push([Math.hypot(nx - x, ny - y), F, A]); cur.y = ny; } x = nx; y = ny;
        } }
      runs.forEach((r, i) => {
        const segs = r.segs, K = r.K, tot = segs.reduce((a, q) => a + q[0], 0), fast = Math.max(...segs.map(q => q[1])), slow = Math.min(...segs.map(q => q[1]));
        const fastLen = segs.filter(q => q[1] === fast).reduce((a, q) => a + q[0], 0);
        if (K !== pl.bands[i].value || Math.abs(tot - 80) > 1.5 || Math.abs(fastLen / tot - 0.5) > 0.02 || Math.abs(slow / fast - 0.25) > 0.01 || segs.some(q => q[2] !== segs[0][2]))
          bad.push(i + ':' + K + ' ' + tot.toFixed(1) + ' ' + (fastLen / tot).toFixed(2) + ' ' + slow.toFixed(0) + '/' + fast.toFixed(0) + ' a' + segs.map(q => q[2]).join('/'));
      });
      const f0 = runs[0] ? runs[0].v : 0;
      const gaps = runs.slice(1).map((r, i) => +(r.y - runs[i].y).toFixed(2));
      check('...each line on its own, 3.5 mm behind the one before, the lowest K in front (the owner, 2026-12-09: all 21 printed as one)', gaps.length > 10 && gaps.every(g => Math.abs(g - 3.5) < 0.05), gaps.slice(0, 6).join(','));
      check('...sliced: an M400 and M900 before each line, in order; each one line of ~80 mm, its middle half fast (' + f0 + ' mm/s: 90 % of the max flow, no faster than the outer wall), the quarters a quarter of that, one acceleration (the outer wall\'s)',
        runs.length === pl.bands.length && bad.length === 0 && /M400\nM900 K0 L1000 M10 ; NSO PA line/.test(lg.replace(/K0\.0 /, 'K0 ')), bad.slice(0, 4).join(' | '));
      check('...the K handed back once the lines are down, and the lines on one layer alone: the fourth, on top of a three-layer pad (2026-12-09: on the textured sheet "hard to read")',
        /NSO PA lines done/.test(L1) && withLines.join() === '4' && LS.length === 5, withLines.join() + ' of ' + (LS.length - 1));
      const padL = LS.slice(1, 4).join('');
      check('...the pad\'s three layers printed as any part: no line\'s K or speeds in them', padL.length > 1000 && !/NSO PA line/.test(padL), padL.length);
    }
    /* COOLING TILES (the owner, 2026-12-08, PETG Matte: "taller versions of these tiles ... adherence with different fan speeds"): one tile a fan,
       each at its own part fan (printOver.partFan) from the layer the filament first runs it; the plate's Fan row the same for every part */
    {
      const pg = ctxFor('bambu-petg-basic'), qf = CAL.test('fan'), tp = qf.plan(pg, Object.assign(qf.params(pg), { start: 20, step: 30, bands: 3, gap: 20 }));
      const fans = tp.pieces.map(pc => pc.printOver && pc.printOver.partFan);
      check('Cooling, full part: three 25 mm tiles at 20, 50, 80 % fan, each its own Fan (printOver), named and tagged, the fan test off',
        tp.pieces.length === 3 && fans.join() === '20,50,80' && tp.pieces.every((pc, k) => pc.name === 'Cooling tile ' + fans[k] + ' % fan') && tp.rows.fanTest === '' && tp.bands.map(b => b.value).join() === '20,50,80',
        JSON.stringify(tp.pieces.map(pc => [pc.name, pc.printOver, pc.at])));
      const placed = tp.pieces.map(pc => { const so = new Float32Array(pc.soup); for (let i = 0; i < so.length; i += 3) { so[i] += pc.at[0]; so[i + 1] += pc.at[1]; } return { name: pc.name, soup: so, sourceId: pc.name, printOver: pc.printOver }; });
      const tl = await slice(placed, Object.assign({ filament: 'bambu-petg-basic' }, tp.rows));
      const fanSeq = g => { const out = []; let obj = '', lay = 0; body(g).split('\n').forEach(l => { let m; if (l === '; CHANGE_LAYER') { lay++; out[lay] = []; } if ((m = /^; OBJECT_ID: (\d+)/.exec(l))) obj = m[1];
        if ((m = /^M106 S([\d.]+)/.exec(l)) && out[lay]) out[lay].push(obj + ':' + Math.round(+m[1] / 2.55)); }); return out; };
      const seq = fanSeq(tl.g), closeFirst = +(/^; close_fan_the_first_x_layers = (\d+)/m.exec(tl.g) || [])[1];
      /* A TILE AT A TIME from there (the owner, 2027-01-01: "each piece should get it's full sparse print layers before switching to the next
         one ... the order is front of plate rows to back"): 18 layers a visit, then the rest - the fan changes only on the way to the next tile */
      const fanRuns = []; seq.slice(closeFirst + 1).filter(Boolean).forEach((a, i, all) => a.forEach((x, k) => { if (i === all.length - 1 && /:0$/.test(x)) return; /* (the end G-code's fan off) */
        const v = x.split(':')[1]; if (fanRuns[fanRuns.length - 1] !== v) fanRuns.push(v); }));
      const nLay = seq.length - 1, perTile = (nLay - closeFirst) / 3;
      check('...sliced: the first ' + closeFirst + ' layers a layer at a time at the filament\'s own (off); then a tile at a time, each at its own fan for its whole visit and no other fan between (' + fanRuns.join(' ') + '), ' + nLay + ' layers in the file',
        seq.slice(1, closeFirst + 1).every(a => a.every(x => /:0$/.test(x))) && fanRuns.join() === (perTile > 18 ? '20,50,80,20,50,80' : '20,50,80') && perTile === Math.round(perTile) && perTile > 20, JSON.stringify([fanRuns, nLay, closeFirst]));
      /* 2026-12-10, the owner: "move the cooling tiles away from each other, so the fan can adjust during the move, instead of right over the
         pieces" - 20 mm apart; each tile's fan set as the nozzle leaves the last, a stop over the plate between for it to get there */
      const xs = tp.pieces.map(pc => pc.at[0]);
      check('...the tiles 20 mm apart (' + xs.join(', ') + ')', xs[1] - xs[0] === 45 && xs[2] - xs[1] === 45, xs.join());
      const tiles = placed.map(pc => { let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (let i = 0; i < pc.soup.length; i += 3) { x0 = Math.min(x0, pc.soup[i]); x1 = Math.max(x1, pc.soup[i]); y0 = Math.min(y0, pc.soup[i + 1]); y1 = Math.max(y1, pc.soup[i + 1]); } return [x0, y0, x1, y1]; });
      const lays = body(tl.g).split('; CHANGE_LAYER'), mid = lays.slice(closeFirst + 1).join('; CHANGE_LAYER').split('\n');   /* (everything past the first layers: the tiles' visits) */
      const off = +((/^; plate_center_x? = ([\d.]+)/m.exec(tl.g) || [])[1] || 0);
      let hx = null, hy = null; const waits = [], fanBeforeTravel = [];
      mid.forEach((l, i) => { const m = /^G1 (.*)/.exec(l); if (m) { const d = {}; m[1].replace(/([XY])([-\d.]+)/g, (_, k, v) => { d[k] = +v; }); if (d.X != null) hx = d.X; if (d.Y != null) hy = d.Y; }
        if (/^G4 P\d+ ; NSO the fan settling/.test(l)) waits.push([hx, hy, +/P(\d+)/.exec(l)[1]]);
        if (/^; NSO the next part's own fan, on the way$/.test(l) && /^M106 S[\d.]+$/.test(mid[i + 1])) { const nx = mid.slice(i + 2).find(q => /^G1 X/.test(q)); fanBeforeTravel.push(!!nx && !/ E/.test(nx)); } });
      /* the stops in the plate's frame: the tiles' boxes moved as the file is (its first tile's extrusions say where) */
      check('...sliced: each change of tile (six: to the first, and five between, two rounds of three) its fan sent before the travel there, and a stop of 0.3 - 1 s over the plate between (' + waits.map(w => w[2] + ' ms').join(', ') + ')',
        fanBeforeTravel.length === 6 && fanBeforeTravel.every(Boolean) && waits.length === 6 && waits.every(w => w[2] >= 300 && w[2] <= 1000), JSON.stringify([fanBeforeTravel, waits]));
      const xsMid = waits.map(w => w[0]).sort((a, b) => a - b), tileXs = [];
      { lays[1].split('\n').forEach(l => { const m = /^G1 X([-\d.]+) Y[-\d.]+ E/.exec(l); if (m) tileXs.push(+m[1]); }); }
      const lo = Math.min(...tileXs), hi = Math.max(...tileXs), span = hi - lo;   /* the three tiles: 25 + 20 + 25 + 20 + 25 = 115 mm */
      check('...the stops off the tiles: each in a 20 mm gap between two (' + xsMid.map(x => (x - lo).toFixed(1)).join(', ') + ' mm from the left tile\'s edge, of ' + span.toFixed(1) + ')',
        Math.abs(span - 115) < 1.5 && waits.every(w => { const u = w[0] - lo; return (u > 25 && u < 45) || (u > 70 && u < 90); }), JSON.stringify(xsMid));
      /* ...and on the P1S, whose layer change lifts, runs the hook, then travels (Studio's CoreXY) */
      {
        const p1t = PRINT.nsoBaseline(await L.p1sTemplate()), P1 = L.printer('p1s-0.4'), p1c = Object.assign({}, pg, { bedMm: 256 });
        const tp1 = qf.plan(p1c, Object.assign(qf.params(p1c), { start: 20, step: 30, bands: 3, gap: 20 }));
        const pl1 = tp1.pieces.map(pc => { const so = new Float32Array(pc.soup); for (let i = 0; i < so.length; i += 3) { so[i] += pc.at[0]; so[i + 1] += pc.at[1]; } return { name: pc.name, soup: so, sourceId: pc.name, printOver: pc.printOver }; });
        const r1 = await PRINT.build(PRINT.pieceObjects(pl1, P1.bed), { config: p1t, printer: P1 }, { settings: Object.assign(PRINT.settingsFromConfig(p1t), { brim: 'none', filament: 'bambu-petg-basic' }, tp1.rows) });
        const g1 = r1.ok ? await gcodeOf(r1) : '', m1 = body(g1);
        const w1 = (m1.match(/^G4 P(\d+) ; NSO the fan settling/gm) || []).map(l => +/P(\d+)/.exec(l)[1]);
        check('...the P1S the same: six stops in the print, the one back to the first tile (80 to 20 %) the longest (' + w1.join(', ') + ' ms)', r1.ok && w1.length === 6 && Math.max(...w1) === 900 && w1[3] === 900, r1.ok ? w1.join() : r1.reason);
      }
      const ofo = PRINT.objectFanOf([{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 's', role: 'support' }], { partFan: 40 },
        [{ name: 'a' }, { name: 'b', printOver: { partFan: 70 } }, { name: 'c', printOver: { partFan: -1 } }, { name: 's' }]);
      check('a part\'s own Fan wins over the plate\'s, its -1 hands it back to the layer fan; support takes the plate\'s', JSON.stringify(ofo) === '[40,70,null,40]', JSON.stringify(ofo));
      check('no Fan anywhere: no part fan', PRINT.objectFanOf([{ name: 'a' }], { partFan: -1 }, [{ name: 'a' }]) === null);
      const pf = await slice(one, { filament: 'bambu-petg-basic', partFan: 35 });
      const pfs = fanSeq(pf.g).slice(closeFirst + 1, -1).filter(Boolean), pfAll = [].concat(...pfs).map(x => +x.split(':')[1]);
      check('the plate\'s Fan row (35 %): 35 from the fan\'s first layer to the end, nothing else', pfAll.length > 0 && pfAll.every(v => v === 35), JSON.stringify(fanSeq(pf.g).map((a, i) => a && a.length ? i + ' ' + a.join(' ') : '').filter(Boolean)));
    }
    /* SMALL PERIMETERS (the owner, 2026-12-18: a speed sweep, the swatches pins and holes): each swatch its own small_perimeter_speed
       (objectSmallPerimOf -> the planner's objectSmallPerim) - the 25 % swatch's pins and holes at a quarter of the walls' speeds */
    {
      const CSGs = require('./nso_csg_node.js').csgContext().NSO_CSG, sp = CAL.test('smallperim'), spc = Object.assign({}, ctxFor('profile'), { bedMm: 180 });
      const spp = sp.plan(spc, Object.assign(sp.params(spc), { values: [25, 100] })), spl = [];
      for (const pc of spp.pieces) { const so = new Float32Array((await CAL.solidify(pc.soup, CSGs)).soup); for (let i = 0; i < so.length; i += 3) { so[i] += pc.at[0]; so[i + 1] += pc.at[1]; } spl.push({ name: pc.name, soup: so, sourceId: pc.name, printOver: pc.printOver }); }
      const osp = PRINT.objectSmallPerimOf(spl.map(q => ({ name: q.name })), spl);
      check('small perimeters: each swatch its own speed and the 5 mm threshold', JSON.stringify(osp) === '[{"speed":"25%","r":5},{"speed":"100%","r":5}]', JSON.stringify(osp));
      const rs = await PRINT.build(PRINT.pieceObjects(spl, a1.bed), { config: tpl, printer: a1 }, { settings: Object.assign(PRINT.settingsFromConfig(tpl), { brim: 'none' }, spp.rows) });
      const gs = rs.ok ? await gcodeOf(rs) : '', lay = body(gs).split('; CHANGE_LAYER'), mid = lay[Math.floor(lay.length * 0.6)] || '';
      let ft = '', F = 0; const by = {};
      mid.split('\n').forEach(l => { const m = /^; FEATURE: (.*)/.exec(l); if (m) ft = m[1]; const f = /^G1 .*F([\d.]+)/.exec(l); if (f) F = +f[1]; if (/^G1 X[\d.]+ Y[\d.]+ E/.test(l)) (by[ft] = by[ft] || new Set()).add(Math.round(F / 60)); });
      const ow = +tpl.outer_wall_speed[0], iw = +tpl.inner_wall_speed[0];
      check('...sliced: the 25 % swatch\'s pins and holes at a quarter of the walls\' speeds (outer ' + ow / 4 + ', inner ' + iw / 4 + ' mm/s), the rest faster',
        rs.ok && by['Outer wall'] && by['Outer wall'].has(ow / 4) && by['Inner wall'] && by['Inner wall'].has(iw / 4) && Math.max(...by['Outer wall']) > ow / 2,
        rs.ok ? JSON.stringify(Object.fromEntries(Object.entries(by).map(([k, v]) => [k, [...v]]))) : rs.reason);
      const free = Object.assign({}, spc, { rows: { maxFlow: 30, outerSpeed: 200 } }), held = Object.assign({}, spc, { rows: { maxFlow: 3.2, outerSpeed: 200 } });
      check('...the swatches: 6 of them, 25 - 100 %, pins and holes 2 - 8 mm, locking writes the speed and the threshold',
        sp.plan(free, sp.params(free)).pieces.length === 6 && JSON.stringify(sp.plan(free, sp.params(free)).bands.map(b => b.value)) === '[25,40,55,70,85,100]' &&
        JSON.stringify(sp.result(free, 55)) === '{"smallPerimSpeed":55,"smallPerimR":5}' && CAL.RECORD_ROWS.smallPerimSpeed === 'slice-set-small-perim-speed' && CAL.RECORD_ROWS.smallPerimR === 'slice-set-small-perim-r');
      /* at 3.2 mm³/s 200 mm/s walls reach 42: shares that print, and one past them refused (every swatch of 25 - 100 % printed alike) */
      const hp = sp.plan(held, sp.params(held)), hv = hp.bands.map(b => b.value);
      check('...held by the max flow: shares that all print differently, on fives (' + hv.join() + ' %), one past the reach refused',
        !hp.refused && JSON.stringify(hv) === '[5,10,15,20]' && /Max flow/.test(sp.plan(held, { start: 25, step: 15, bands: 6 }).refused || ''), JSON.stringify(hv));
      const qf = CAL.test('qflow'), at = r => qf.params({ rows: { flowRatio: r }, base: {} }).start, tp = CAL.test('temp').params({ base: { rangeLow: 235, rangeHigh: 270, nozzleTemp: 215 } });
      check('...quick flow ratio starts around a foaming filament\'s own (0.52: 40 %), else 90; a temperature tower never goes under the filament\'s lowest',
        at(0.52) === 40 && at(0.98) === 90 && tp.start + (tp.bands - 1) * tp.step >= 235, JSON.stringify([at(0.52), tp]));
    }
    /* THE 0.2 MM NOZZLE'S TRACK, SMOOTH ROUND (the owner, 2026-12-13, the A1 mini on a 0.2 nozzle: "The max flow racetrack has a few bumps in
       the track in the back, that act like a second seam"): its wall 0.225 mm, three raster pixels across - the centreline's points that
       traced along a face stayed on it, 0.11 mm in, every layer. Every point of the round ends now on the wall's middle */
    {
      const lw = '0.22', cfg = Object.assign({}, tpl, { outer_wall_line_width: lw, inner_wall_line_width: lw, line_width: lw, nozzle_diameter: ['0.2'], layer_height: '0.1', initial_layer_print_height: '0.1' });
      const Lx = Math.min(320, Math.floor((180 - 12) * Math.SQRT2 - 30)), S = Lx / 2 - 15;
      const soup = new Float32Array(CAL.turnSoup(CAL.stadiumRing(Lx, 30, 0.22 + 0.005, 0.6), -45));
      const r = await PRINT.build(PRINT.pieceObjects([{ name: 'Max flow track', soup, sourceId: 1 }], a1.bed), { config: cfg, printer: a1 },
        { settings: Object.assign(PRINT.settingsFromConfig(cfg), { brim: 'none' }) });
      const g = r.ok ? await gcodeOf(r) : '', C = [S, -S].map(sx => [90 + sx * Math.SQRT1_2, 90 - sx * Math.SQRT1_2]);
      let worst = 0, n = 0;
      body(g).split('\n').forEach(l => { const m = /^G1 X([\d.]+) Y([\d.]+) E\.?\d/.exec(l); if (!m) return;
        C.forEach(([cx, cy]) => { const d = Math.hypot(+m[1] - cx, +m[2] - cy); if (d < 16) { n++; worst = Math.max(worst, Math.abs(d - (15 - 0.1125))); } }); });
      check('the 0.2 mm nozzle\'s max flow track (a 0.225 mm one-line wall): every point of its round ends on the wall\'s middle, no dents (' + n + ' points, worst ' + worst.toFixed(3) + ' mm off)',
        r.ok && n > 300 && worst < 0.02, r.reason || worst);
    }
    /* THE HORSESHOE'S BENDS FLOW (the owner, 2026-12-08, PETG Matte on the P1S: "lots of little bends making it slower than the other track around
       bends ... it doesn't flow smoothly around"): its one-line wall is a thin wall, traced on a raster that a 170 mm island makes coarse - the
       bends came out in 3 - 8 mm chords turning 8 deg each. Now put back on the wall's true centre: turns of 2 - 3 deg, as the MakerWorld track's */
    {
      const mf = CAL.test('maxflow'), hc = ctxFor('bambu-pla-basic'), hp = mf.plan(hc, Object.assign(mf.params(hc), { shape: 'horseshoe' }));
      const csg = require('./nso_csg_node.js').csgContext().NSO_CSG;
      const hs = await Promise.all(hp.pieces.map(async pc => { const so = new Float32Array((await CAL.solidify(pc.soup, csg)).soup); for (let i = 0; i < so.length; i += 3) { so[i] += pc.at[0]; so[i + 1] += pc.at[1]; } return { name: pc.name, soup: so, sourceId: pc.name }; }));
      const hg = (await slice(hs, Object.assign({}, hp.rows, { brim: 'none' }))).g, lays = body(hg).split('; CHANGE_LAYER');
      const turns = [];
      lays.slice(20, 23).forEach(ly => { let x = null, y = null, prev = null;
        ly.split('\n').forEach(l => { const m = /^G1 (.*)/.exec(l); if (!m) return; const d = {}; m[1].replace(/([XYE])([-\d.]+)/g, (_, k, v) => { d[k] = +v; });
          const nx = d.X != null ? d.X : x, ny = d.Y != null ? d.Y : y;
          if (d.E > 0 && x != null && Math.hypot(nx - x, ny - y) > 0.05) { const a = Math.atan2(ny - y, nx - x); if (prev != null) { const t = Math.abs(((a - prev + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) * 180 / Math.PI; if (t > 0.05 && t < 20) turns.push(t); } prev = a; } else prev = null;
          x = nx; y = ny; }); });
      turns.sort((a, b) => a - b);
      const med = turns[turns.length >> 1], p90 = turns[Math.floor(turns.length * 0.9)];
      check('the horseshoe on the A1 mini, sliced: its bends in small even turns (median ' + (med || 0).toFixed(1) + ' deg, 90 % under ' + (p90 || 0).toFixed(1) + '), not 8 deg chords',
        turns.length > 200 && med < 3.5 && p90 < 4.5, turns.length + ' turns');
      /* ...and in ONE piece every layer (2026-12-08: "jumping back and forth to different places on the track"): at + 0.02 (0.440 mm, 0.001
         under the one-line limit) stretches read as two-line wall on a third of the layers - the line cut in three, 140 mm travels between */
      const split = [];
      lays.slice(5, -2).forEach((ly, k) => { let x = null, y = null, runs = 0, longest = 0, cur = 0;
        ly.split('\n').forEach(l => { const m = /^G1 (.*)/.exec(l); if (!m) return; const d = {}; m[1].replace(/([XYE])([-\d.]+)/g, (_, kk, v) => { d[kk] = +v; });
          const nx = d.X != null ? d.X : x, ny = d.Y != null ? d.Y : y;
          if (x != null && (nx !== x || ny !== y)) { if (d.E > 0) cur += Math.hypot(nx - x, ny - y); else { if (cur > 0) { runs++; longest = Math.max(longest, cur); } cur = 0; } }
          x = nx; y = ny; });
        if (cur > 0) { runs++; longest = Math.max(longest, cur); }
        if (longest < 600) split.push(k + 5); });
      /* ...and the card's layers are the slice's: each band's flow starts on the first layer the card lists for it (the printer's count, 1 the first) */
      const layOf = CAL.layersOf(Object.assign({}, hc, { layerMm: hp.layerMm })), starts = [];
      body(hg).split('; CHANGE_LAYER').slice(1).forEach((ly, i) => { const m = /; NSO flow test: ([\d.]+) mm3\/s from z ([\d.]+)/.exec(ly); if (m) starts.push([i + 1, +m[2]]); });
      const wrong = starts.filter(([n, z]) => +layOf(z, z + 1).split('-')[0] !== n);
      check('...each band\'s flow begins on the layer the card lists for it (' + starts.length + ' bands; band 2 on layer ' + (starts[1] || [])[0] + ', the card says ' + layOf(1, 2) + ')',
        starts.length > 5 && wrong.length === 0, JSON.stringify(wrong.slice(0, 4)));
      /* ...held on both sides (the owner's A1 mini, 2026-12-08: "Your brim broke ... it's one-sided"): the test's brim is inside and out */
      const brimLen = g => { let x = null, y = null, f = '', t = 0; body(g).split('; CHANGE_LAYER')[1].split('\n').forEach(l => { if (l.startsWith('; FEATURE:')) f = l.slice(10).trim();
        const m = /^G1 (.*)/.exec(l); if (!m) return; const d = {}; m[1].replace(/([XYE])([-\d.]+)/g, (_, kk, v) => { d[kk] = +v; }); const nx = d.X != null ? d.X : x, ny = d.Y != null ? d.Y : y;
        if (f === 'Brim' && d.E > 0 && x != null) t += Math.hypot(nx - x, ny - y); x = nx; y = ny; }); return t; };
      const bOut = brimLen((await slice(hs, Object.assign({}, hp.rows, { brim: 'outer' }))).g), bBoth = brimLen((await slice(hs, Object.assign({}, hp.rows, { brim: mf.brim }))).g);
      check('the max flow test\'s brim is inside and out (' + mf.brim + '): about twice the outside one\'s length (' + Math.round(bOut) + ' -> ' + Math.round(bBoth) + ' mm)',
        mf.brim === 'both' && bOut > 1000 && bBoth > 1.7 * bOut);
      check('...and every layer\'s loop in one piece (over 600 mm unbroken on the A1 mini), none cut and joined by travels', split.length === 0, 'layers ' + split.slice(0, 10).join(','));
      /* ...its seam on the slot's round end, where the fin was (the owner, 2026-12-08: "The seam, is yet again in one of the longer walls.
         Slowing down the whole print ... That's the only place it can be for this test to work properly"): every layer's lap starts within
         4 mm of the slot's apex - the one inward bend, the middle of it */
      const sc = Math.min(1, (hc.bedMm - 32) / 170), c0 = hc.bedMm / 2, ax = c0 + (76.315 - 113.52) * sc, ay = c0;
      const seamOff = [];
      lays.slice(2, -2).forEach((ly, k) => { let x = null, y = null, at = null;
        ly.split('\n').some(l => { const m = /^G1 (.*)/.exec(l); if (!m) return false; const d = {}; m[1].replace(/([XYE])([-\d.]+)/g, (_, kk, v) => { d[kk] = +v; });
          if (d.E > 0 && (d.X != null || d.Y != null)) { at = [x, y]; return true; } if (d.X != null) x = d.X; if (d.Y != null) y = d.Y; return false; });
        const off = at && at[0] != null ? Math.hypot(at[0] - ax, at[1] - ay) : 1e9; if (off > 4) seamOff.push((k + 2) + ':' + Math.round(off)); });
      /* THE TOP ON THE DIAGONAL (the owner's A1 mini, 2026-12-08: the horseshoe "topped out" past 35.8, the racetrack ran on to break near 40):
         the printer's top speed is each axis's - the card's top and the slice's "past the printer's" flags count the straights' direction */
      {
        const c0 = { layerMm: 0.2, wallMm: 0.42, maxXY: 500, perAxis: true }, cx = Object.assign({}, c0, { perAxis: false }), hi = Object.assign({}, hc, { perAxis: true });
        check('the card\'s top on a Cartesian printer (the A1 mini, i3): 35.8 mm3/s along an axis (the horseshoe\'s straights), 50.7 on the diagonal (the racetrack\'s); a CoreXY (the P1S) 35.8 either way - at the test\'s 0.28 / 0.6, 101.6 on the diagonal',
          CAL.maxflowTop(c0, false) === 35.8 && CAL.maxflowTop(c0, true) === 50.7 && CAL.maxflowTop(cx, true) === 35.8 &&
          /about 101.6 mm³\/s on the diagonal/.test(mf.plan(hi, Object.assign(mf.params(hi), { shape: 'track' })).words) && mf.params(hi).top === 101.6, mf.params(hi).top);
        const tp = mf.plan(hc, Object.assign({}, mf.params(hc), { start: 60, step: 4, bands: 6, shape: 'track' }));      /* 60 64 68 ... 80 */
        const ts = await Promise.all(tp.pieces.map(async pc => { let so = new Float32Array((await CAL.solidify(pc.soup, csg)).soup); if (pc.turn) so = new Float32Array(CAL.turnSoup(so, pc.turn)); for (let i = 0; i < so.length; i += 3) { so[i] += pc.at[0]; so[i + 1] += pc.at[1]; } return { name: pc.name, soup: so, sourceId: pc.name }; }));
        const over = z => body(z).split('\n').filter(l => /^; NSO flow test/.test(l)).map(l => (/needs/.test(l) ? 'x' : 'o'));
        const tOver = over((await slice(ts, Object.assign({}, tp.rows, { brim: 'none' }))).g).join('');
        const sp = mf.plan(hc, Object.assign({}, mf.params(hc), { start: 60, step: 4, bands: 6, shape: 'horseshoe' }));
        const ss = await Promise.all(sp.pieces.map(async pc => { const so = new Float32Array((await CAL.solidify(pc.soup, csg)).soup); for (let i = 0; i < so.length; i += 3) { so[i] += pc.at[0]; so[i + 1] += pc.at[1]; } return { name: pc.name, soup: so, sourceId: pc.name }; }));
        const sOver = over((await slice(ss, Object.assign({}, sp.rows, { brim: 'none' }))).g).join('');
        check('...the slice agrees: 60 to 80 mm3/s by 4 - the racetrack\'s diagonal straights never past the top (' + tOver + '), the horseshoe\'s past the printer from 76 (' + sOver + '; the card\'s 71.8 keeps 5 % back)',
          tOver === 'oooooo' && sOver === 'ooooxx');
      }
      check('...its seam at the slot\'s round end every layer (within 4 mm of its apex), never on a straight', seamOff.length === 0, seamOff.slice(0, 8).join(' '));
    }
    /* THE PA TOWER AT SPEED (the owner's PETG on the A1 mini, 2026-12-07: Bambu's 12 s minimum layer time held its walls near 40 mm/s and every
       band printed alike): every band's outer walls at one speed, 90 % of the filament's max flow, the layer's time not slowing them */
    {
      const pg = ctxFor('bambu-petg-basic'), pt = CAL.test('pa'), pp = pt.plan(pg, pt.params(pg));
      const pat = await slice([{ name: 'PA tower', soup: new Float32Array(pp.pieces[0].soup), sourceId: 'pt' }], Object.assign({ filament: 'bambu-petg-basic' }, pp.rows));
      const Af = Math.PI * 1.75 * 1.75 / 4, sp = new Set(), fl = []; let feat = '', F = 0, x = 0, y = 0, lay = 0;
      body(pat.g).split('\n').forEach(l => { let m; if (l === '; CHANGE_LAYER') lay++; if ((m = /^; FEATURE: (.*)/.exec(l))) feat = m[1];
        if ((m = /^G1 (.*)/.exec(l))) { const d = {}; m[1].replace(/([XYEF])(-?[\d.]+)/g, (q, k2, v) => { d[k2] = +v; return q; }); if (d.F) F = d.F;
          const nx = d.X != null ? d.X : x, ny = d.Y != null ? d.Y : y, len = Math.hypot(nx - x, ny - y);
          if (lay > 1 && feat === 'Outer wall' && d.E > 0 && len > 5) { sp.add(Math.round(F / 60)); fl.push(d.E * Af / len * F / 60); } x = nx; y = ny; } });
      const maxV = +(/^; filament_max_volumetric_speed = ([\d.]+)/m.exec(pat.g) || [])[1], slow = +(/^; slow_down_layer_time = ([\d.]+)/m.exec(pat.g) || [])[1];
      const marks = pat.g.match(/; NSO PA test: [^\n]*/g) || [];
      check('the PA tower in PETG Basic on the A1 mini (minimum layer time ' + slow + ' s): every band\'s outer walls at one speed (' + [...sp].join(',') + ' mm/s), ' +
        '90 % of its ' + maxV + ' mm3/s, no slowing for the layer\'s time; each band says so',
        slow >= 10 && sp.size === 1 && [...sp][0] > 100 && fl.every(f => Math.abs(f - 0.9 * maxV) < 0.15) && marks.length === 10 && marks.every(m => m.endsWith('lines at ' + [...sp][0] + ' mm/s')),
        JSON.stringify([[...sp], fl.slice(0, 3), marks.slice(0, 2)]));
    }
    const pa = await slice(one, { paTest: '0.01, 0.01, 2' });
    const bpa = body(pa.g), paL = bpa.match(/^M900 .*/gm) || [];
    const paK1 = await slice(one, { paTest: '0.01, 0.01, 2', pa: 0.035 }), paK1L = body(paK1.g).match(/^M900 .*/gm) || [];
    check('a PA test\'s first layer at the locked K (2026-12-09: the tower\'s bottom starved at the last print\'s K), or the filament\'s without one',
      paK1L[0] === 'M900 K0.035 L1000 M10 ; NSO pressure advance, the first layer of a PA test' && /^M900 K0\.01 L1000 M10 ; NSO PA test/.test(paK1L[1]) &&
      /^M900 K[\d.]+ L1000 M10 ; NSO pressure advance, the first layer of a PA test$/.test(paL[0]), paK1L.slice(0, 2).join(' | ') + ' / ' + paL[0]);
    paL.shift();
    check('a PA test: an M900 at each band, Bambu\'s form', paL.length === 3 && /^M900 K0\.01 L1000 M10 ; NSO PA test: K 0\.01 from z 0\.2, lines at \d+ mm\/s$/.test(paL[0]) && /^M900 K0\.02 L1000 M10/.test(paL[1]) && /^M900 K0\.03 L1000 M10/.test(paL[2]), paL.join(' | '));

    const k = await slice(one, { pa: 0.035 });
    const bk = body(k.g).match(/^M900 .*/gm) || [];
    check('a dialed-in K: one M900 at the first layer', bk.length === 1 && bk[0] === 'M900 K0.035 L1000 M10 ; NSO pressure advance' && k.r.stats.pressureAdvance === 0.035, bk.join(' | '));
    const kFirst = body(k.g).indexOf('M900'), firstMove = body(k.g).search(/\nG1 X[\d.]+ Y[\d.]+ E/);
    check('...before the first line is laid', kFirst > 0 && kFirst < firstMove, kFirst + ' / ' + firstMove);

    const petg = { filament: 'elegoo-petg' };
    const free = await slice([cupObj('cup', 0, 8)], petg);
    const capped = await slice([cupObj('cup', 0, 8)], Object.assign({ fanMax: 30 }, petg));
    const maxS = g => Math.max(0, ...(body(g).match(/^M106 S[\d.]+/gm) || []).map(l => +l.slice(6)));
    check('PETG on a small cup runs its fan past 30 % (the quick layers)', maxS(free.g) > 76.5, 'max S' + maxS(free.g));
    check('...the fan cap holds every layer, overhangs too, to 30 % (S76.5)', maxS(capped.g) <= 76.5 + 1e-9 && maxS(capped.g) > 0, 'max S' + maxS(capped.g));
    check('PRINT.fanCap leaves a cooling with no cap alone, and caps only what is over it',
      PRINT.fanCap({ fan_max_speed: '90' }, null).fan_max_speed === '90' && JSON.stringify(PRINT.fanCap({ fan_min_speed: '40', fan_max_speed: '90', overhang_fan_speed: '90' }, 50)) ===
      JSON.stringify({ fan_min_speed: '40', fan_max_speed: '50', overhang_fan_speed: '50' }));

    /* the flow squares: two the same, one at -10 % and one at +10 % - the extrusion of each, from its own object block (M624) */
    const eOf = g => {
      const per = {}; let cur = null;
      body(g).split('\n').forEach(l => {
        const m = /^M624 (\S+)/.exec(l);
        if (m) cur = m[1];
        if (/^M625/.test(l)) cur = null;
        const e = /^G1 X\S+ Y\S+ E([\d.]+)/.exec(l);
        if (e && cur) per[cur] = (per[cur] || 0) + +e[1];
      });
      return Object.values(per);
    };
    const sqs = await slice([sq('Flow ratio test -10 %', -15), sq('Flow ratio test +10 %', 15)]);
    const ref = await slice([sq('plain a', -15), sq('plain b', 15)]);
    const e1 = eOf(sqs.g), e0 = eOf(ref.g);
    check('flow squares: each square\'s own extrusion is 0.9 and 1.1 of the plain one\'s', e1.length === 2 && e0.length === 2 &&
      Math.abs(e1[0] / e0[0] - 0.9) < 0.01 && Math.abs(e1[1] / e0[1] - 1.1) < 0.01, e1.map((v, i) => (v / e0[i]).toFixed(4)).join(' / '));
    check('...and the readout counts them', JSON.stringify(sqs.r.stats.objectFlow) === '[0.9,1.1]', JSON.stringify(sqs.r.stats.objectFlow));
    check('...plain pieces get no multiplier', ref.r.stats.objectFlow === null);

    /* TOP SURFACE FLOW (the owner, 2026-12-02: Studio's dev-mode Top surface flow ratio) */
    const featE = (g, feat) => { let cur = null, sum = 0; body(g).split('\n').forEach(l => { const f = /^; FEATURE: (.*)$/.exec(l); if (f) cur = f[1]; const e = /^G1 X\S+ Y\S+ E([\d.]+)/.exec(l); if (e && cur === feat) sum += +e[1]; }); return sum; };
    const tp0 = await slice([sq('plain', 0)]), tp1 = await slice([sq('plain', 0)], { topFlow: 1.1 });
    check('top surface flow 1.1: the top surface\'s extrusion 1.1 x, the walls the same', Math.abs(featE(tp1.g, 'Top surface') / featE(tp0.g, 'Top surface') - 1.1) < 0.005 &&
      Math.abs(featE(tp1.g, 'Outer wall') - featE(tp0.g, 'Outer wall')) < 1e-6 && tp1.r.stats.topSurfaceFlow === 1.1, (featE(tp1.g, 'Top surface') / featE(tp0.g, 'Top surface')).toFixed(4));
    const pc1 = JSON.parse(L.text(await L.R.openZip(tp1.r.bytes).read('Metadata/project_settings.config')));
    const ff1 = await slice([sq('plain', 0)], { firstFlow: 110 }), pcf = JSON.parse(L.text(await L.R.openZip(ff1.r.bytes).read('Metadata/project_settings.config')));
    check('...the file says so as Studio names them: top_solid_infill_flow_ratio 1.1, and First layer flow 110 % is initial_layer_flow_ratio 1.1',
      String([].concat(pc1.top_solid_infill_flow_ratio)[0]) === '1.1' && String(pcf.initial_layer_flow_ratio) === '1.1', [pc1.top_solid_infill_flow_ratio, pcf.initial_layer_flow_ratio].join(' / '));
    {
      /* a Studio project that sets them, sliced with no rows of its own: the planner reads the keys */
      const PLN = require(path.join(ROOT, 'nso-print-planner.js'));
      const cfg2 = PRINT.withOverlay(tpl, { top_solid_infill_flow_ratio: '1.1', initial_layer_flow_ratio: '1.05' });
      const r2 = await PRINT.build(PRINT.pieceObjects([sq('plain', 0)], a1.bed), { config: cfg2, printer: a1 }, {});
      check('...and a project that sets Studio\'s keys is sliced with them (no rows of its own)', r2.ok && r2.stats.topSurfaceFlow === 1.1 && r2.stats.firstLayerFlow === 1.05, JSON.stringify([r2.stats.topSurfaceFlow, r2.stats.firstLayerFlow]));
      void PLN;
    }
    const qt5 = CAL.test('qtop'), tplan = qt5.plan({ rows: { topFlow: 1 }, base: {} }, qt5.params({}));
    const tsq = tplan.pieces.map((p, i) => { const s3 = new Float32Array(p.soup); for (let k = 0; k < s3.length; k += 3) { s3[k] += p.at[0]; s3[k + 1] += p.at[1] - 8.5; } return { name: p.name, soup: s3, sourceId: 'q' + i }; });
    const tq = await slice(tsq), tq0 = await slice(tsq.map((p, i) => Object.assign({}, p, { name: 'plain ' + i })));
    const topPer = g => { const per = {}; let cur = null, ft = null; body(g).split('\n').forEach(l => { const m = /^M624 (\S+)/.exec(l); if (m) cur = m[1]; if (/^M625/.test(l)) cur = null; const f = /^; FEATURE: (.*)$/.exec(l); if (f) ft = f[1]; const e = /^G1 X\S+ Y\S+ E([\d.]+)/.exec(l); if (e && cur && ft === 'Top surface') per[cur] = (per[cur] || 0) + +e[1]; }); return Object.values(per); };
    const t1 = topPer(tq.g), t0 = topPer(tq0.g);
    check('the Top surface squares (0.95 ... 1.10): each square\'s top surface alone at its tag, its walls as a plain square\'s',
      t1.length === 4 && t1.every((v, i) => Math.abs(v / t0[i] - [0.95, 1, 1.05, 1.1][i]) < 0.01) && Math.abs(featE(tq.g, 'Outer wall') - featE(tq0.g, 'Outer wall')) < 1e-6 && JSON.stringify(tq.r.stats.objectTopFlow) === '[0.95,1,1.05,1.1]',
      t1.map((v, i) => (v / t0[i]).toFixed(3)).join(' / '));

    /* first layer flow: the first layer's extrusion only */
    const layerE = g => {
      const out = []; let n = -1;
      body(g).split('\n').forEach(l => { if (l === '; CHANGE_LAYER') { n++; out[n] = 0; } const e = /^G1 X\S+ Y\S+ E([\d.]+)/.exec(l); if (e && n >= 0) out[n] += +e[1]; });
      return out;
    };
    const fl0 = await slice([sq('plain', 0)]), fl1 = await slice([sq('plain', 0)], { firstFlow: 110 });
    const le0 = layerE(fl0.g), le1 = layerE(fl1.g);
    check('first layer flow 110 %: the first layer\'s extrusion 1.1 x, every other layer the same', Math.abs(le1[0] / le0[0] - 1.1) < 0.005 && le1.slice(1).every((v, i) => Math.abs(v - le0[i + 1]) < 1e-6) &&
      fl1.r.stats.firstLayerFlow === 1.1 && fl0.r.stats.firstLayerFlow === null, (le1[0] / le0[0]).toFixed(4));
    const fsq = CAL.test('first'), fplan = fsq.plan({ rows: {}, base: {}, firstLayerMm: 0.2 }, fsq.params({}));
    /* each piece put down as the app puts it: its box's centre at its `at` */
    const fpieces = fplan.pieces.map((p, i) => {
      const s2 = new Float32Array(p.soup); let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (let k = 0; k < s2.length; k += 3) { x0 = Math.min(x0, s2[k]); x1 = Math.max(x1, s2[k]); y0 = Math.min(y0, s2[k + 1]); y1 = Math.max(y1, s2[k + 1]); }
      for (let k = 0; k < s2.length; k += 3) { s2[k] += p.at[0] - (x0 + x1) / 2; s2[k + 1] += p.at[1] - (y0 + y1) / 2; }
      return { name: p.name, soup: s2, sourceId: 'f' + i };
    });
    const fs1 = await slice(fpieces);
    check('the first layer flow squares slice: one layer, tabs and all (the dot tags), ten objects at 0.9 ... 1.35',
      fs1.r.stats.layers === 1 && fs1.r.objects === 10 && JSON.stringify(fs1.r.stats.objectFlow) === '[0.9,0.95,1,1.05,1.1,1.15,1.2,1.25,1.3,1.35]', fs1.r.stats.layers + ' ' + JSON.stringify(fs1.r.stats.objectFlow));
    const g1 = fs1.g, l2 = g1.indexOf('; CHANGE_LAYER', g1.indexOf('; CHANGE_LAYER') + 1);
    const fe = eOf(g1.slice(0, l2));   /* the first layer alone: the raised digits differ from tag to tag */
    check('...each square\'s first layer in step with its value', fe.length === 10 && fe.every((v, i) => Math.abs(v / fe[2] - (0.9 + 0.05 * i)) < 0.01), fe.map(v => (v / fe[2]).toFixed(3)).join(' / '));
  }

  section('7. The markup');
  {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const cardAt = html.indexOf('id="supports-card"'), modeAt = html.indexOf('id="print-mode-cal"'), panelAt = html.indexOf('id="cal-panel"'), printerAt = html.indexOf('for="print-printer"');
    check('Print / Calibrate is the first thing in the Print card, the panel under it, before the Printer row', cardAt > 0 && modeAt > cardAt && panelAt > modeAt && printerAt > panelAt);
    check('no Calibrate section left among the print rows', html.indexOf('id="print-sec-calibrate"') < 0);
    const ids = ['print-mode-print', 'print-mode-cal', 'cal-panel', 'cal-filament', 'cal-for', 'cal-nozzle-material', 'cal-spool', 'cal-spools', 'cal-record', 'cal-use', 'cal-forget',
      'cal-group-quick', 'cal-group-wrong', 'cal-group-notes', 'cal-symptom', 'cal-symptom-why', 'cal-advice', 'cal-status', 'cal-done', 'cal-verified'];
    /* (a test of one value a print has no rounds - no Narrow or Widen; one with nothing to pick, no picks; one with its own boxes, those) */
    CAL.ALL.forEach(t => ['put', 'slice', 'bands-list', 'done'].concat(t.noPick ? [] : t.measure ? ['mlen', 'mwid', 'calc', 'lock', 'unlock'] : ['round', 'pick', 'next', 'lock', 'unlock'])
      .forEach(k => ids.push('cal-' + t.id + '-' + k)));
    CAL.TESTS.forEach(t => (t.fields ? t.fields.map(f => f.k) : ['start', 'step', 'stop'].concat(t.sel || [])).forEach(k => ids.push('cal-' + t.id + '-' + k)));
    ['slice-set-pa', 'slice-set-fan-max', 'slice-set-fan-test', 'slice-set-pa-test'].forEach(id => ids.push(id));
    const missing = ids.filter(id => (html.match(new RegExp('id="' + id + '"', 'g')) || []).length !== 1);
    check('every id the section reads is on the page, once', !missing.length, missing.join(', '));
    Object.values(CAL.RECORD_ROWS).forEach(id => check('the record\'s row ' + id + ' is on the page', html.includes('id="' + id + '"')));
    const sA = html.indexOf('<script src="app-print.js'), sC = html.indexOf('<script src="app-calibrate.js');
    check('app-calibrate.js loads after app-print.js', sA > 0 && sC > sA);
    const quickAt = html.indexOf('id="cal-group-quick"'), wrongAt = html.indexOf('id="cal-group-wrong"');
    const refAt = html.indexOf('id="cal-sec-reference"');
    /* the sections, top to bottom (the owner, 2026-12-30: an Overhangs section for Waves and the Wave stair; "Stick the Special section below the new Reference Tests") */
    const SECS = ['temp', 'flow', 'pa', 'speed', 'retract', 'overhangs', 'reference', 'special'];
    const secAll = SECS.map(k => html.indexOf('id="cal-sec-' + k + '"')), secAt = secAll;
    const within = (id, k) => { const a = html.indexOf('id="cal-test-' + id + '"'), i = SECS.indexOf(k); return a > secAll[i] && (i === SECS.length - 1 ? a < wrongAt : a < secAll[i + 1]); };
    check('Dial in first and open, its sections Temp, Flow, Pressure advance, Wall speed, Retraction, Overhangs, Reference, Special in that order, every test in its own, then What\'s wrong?',
      quickAt > 0 && /id="cal-group-quick" open/.test(html) && secAll.every((a, i) => a > quickAt && (i === 0 || a > secAll[i - 1])) && wrongAt > secAll[7] && html.indexOf('id="cal-group-fine"') < 0 &&
        within('qtemp', 'temp') && html.indexOf('id="cal-test-temp"') < 0 && html.indexOf('id="cal-test-qfan"') < 0 && within('fan', 'temp') && within('qflow', 'flow') && html.indexOf('id="cal-test-flow"') < 0 &&
        within('maxflow', 'flow') && within('first', 'flow') && within('qtop', 'flow') && within('pa', 'pa') && html.indexOf('id="cal-test-paline"') < 0 && html.indexOf('id="cal-pa-shape"') > 0 && within('retract', 'retract') && html.indexOf('id="cal-test-retcone"') < 0 && html.indexOf('id="cal-retract-shape"') > 0 &&
        within('wallout', 'speed') && within('wallin', 'speed') && within('smallperim', 'speed') &&
        within('firstfan', 'temp') && within('bed', 'temp') && within('efoot', 'flow') && within('waves', 'overhangs') && within('stair', 'overhangs') && within('suptop', 'overhangs') && within('supbot', 'overhangs') && within('supxy', 'overhangs') && /* (the Waves test at the bottom of Overhangs: the owner, 2026-12-31) */ ['stair', 'suptop', 'supbot', 'supxy', 'waves'].map(i => html.indexOf('id="cal-test-' + i + '"')).every((v, i, arr) => i === 0 || v > arr[i - 1]) &&
        within('wavestep', 'special') && within('npdome', 'special') && within('ironflat', 'special') && within('ironcurve', 'special') && within('torture', 'special') && within('clarity', 'special'));
    { /* ONE RETRACTION TEST (the owner, 2026-12-30: "Put the pillars into the dropdown of the cones test so any version can be put on the plate from the one test") */
      const R = CAL.test('retract'), rc = ctxFor('bambu-petg-basic'), d = R.params(Object.assign({}, rc, { rows: Object.assign({}, rc.rows, { retractLen: 0.45 }) }));
      const plans = ['pillars', 'cones', 'needles', 'cluster'].map(shape => R.plan(rc, Object.assign({}, d, { shape }))), names = plans.map(q => q.pieces[0].name + ' x' + q.pieces.length);
      check('one retraction test, Pillars, Cones, Needles or Cluster by its Shape: the filament\'s whole range whatever the row holds (not 0.2 mm either side of it), one lock, the cones test off the card',
        R.title === 'Retraction' && d.start === 0.4 && d.step === 0.2 && d.bands === 8 && d.shape === 'pillars' && !CAL.ALL.some(t => t.id === 'retcone') && CAL.catOf(CAL.test('retcone')) === 'retract' &&
          names.join('|') === 'Retraction pins 0.4-1.8 mm x1|Retraction cones 0.4 mm x8|Retraction needles 0.4 mm x8|Retraction cluster 0.4 mm x8', JSON.stringify([d, names]));
      /* A SET A LENGTH (the owner, 2026-12-31: "Proceed with the cone sets per length") */
      const cs = plans[1], zTop = so => Math.max(...so.filter((v, i) => i % 3 === 2));
      const boxOf = q => { let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (let i = 0; i < q.soup.length; i += 3) { x0 = Math.min(x0, q.soup[i]); x1 = Math.max(x1, q.soup[i]); y0 = Math.min(y0, q.soup[i + 1]); y1 = Math.max(y1, q.soup[i + 1]); } const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2; return [q.at[0] + x0 - cx, q.at[0] + x1 - cx, q.at[1] + y0 - cy, q.at[1] + y1 - cy]; };
      const bx = cs.pieces.map(boxOf), clear = bx.every((a, i) => bx.every((b, j) => i >= j || a[1] <= b[0] - 3.9 || b[1] <= a[0] - 3.9 || a[3] <= b[2] - 3.9 || b[3] <= a[2] - 3.9));
      check('the cone shapes: a whole set for each length - its own piece with its own retraction length, every set the same 20 mm tall, 4 mm clear of the next, on the A1 mini\'s bed; no band row, no length row; the pillars banded as they were',
        cs.pieces.map(q => q.printOver.retractLen).join() === '0.4,0.6,0.8,1,1.2,1.4,1.6,1.8' && cs.pieces.every(q => Math.abs(zTop(q.soup) - 20) < 1e-6) && clear && bx.every(b => b[0] > -76 && b[1] < 76 && b[2] > -76 && b[3] < 76) &&
          cs.rows.retractTest === '' && cs.rows.retractLen === '' && cs.bands.map(b => b.label).join() === '0.4 mm,0.6 mm,0.8 mm,1 mm,1.2 mm,1.4 mm,1.6 mm,1.8 mm' && cs.bands.every(b => b.fromZ == null) &&
          plans[0].rows.retractTest === '0.4, 0.2, 4' && plans[0].bands[0].toZ === 4 && plans.slice(1).every(q => !/Not on the plate/.test(q.words)), JSON.stringify(bx.map(b => b.map(v => Math.round(v)))));
      const many = R.plan(rc, { start: 0, step: 0.05, bands: 15, shape: 'cluster' });
      check('...and the sets that do not fit are named, not squeezed in', many.pieces.length < 15 && /Not on the plate: [\d., ]+ mm - no room/.test(many.words), many.pieces.length + ' ' + many.words.slice(-90));
      const orr = PRINT.objectRetractOf(cs.pieces.map(q => ({ name: q.name })), cs.pieces);
      check('...each set\'s length reaches the planner as its object\'s own (objectRetract)', JSON.stringify(orr) === '[0.4,0.6,0.8,1,1.2,1.4,1.6,1.8]' && PRINT.objectRetractOf([{ name: 'a' }], [{ name: 'a' }]) === null, JSON.stringify(orr));
    }
    { /* THE SUPPORT DISTANCES (the owner, 2026-12-31: "Need a test or tests to dial in Top Z distance, Bottom Z distance, and Support/object xy distance") */
      const sc = ctxFor('bambu-pla-basic'), T3 = [['suptop', 'supTopZ', '0.1,0.15,0.2,0.25,0.3,0.35,0.4'], ['supbot', 'supBottomZ', '0.1,0.15,0.2,0.25,0.3,0.35,0.4'], ['supxy', 'supXy', '0.2,0.3,0.4,0.5,0.6,0.7,0.8']];
      const pls = T3.map(([id]) => CAL.test(id).plan(sc, CAL.test(id).params(sc)));
      check('three support tests, a piece a value, each its own distance as the part\'s own and nothing else; supports on for them - Tree, standing on the part, on their own layers, exact',
        T3.every(([id, key, vals], i) => pls[i].supports === true && pls[i].pieces.map(q => q.printOver[key]).join() === vals && pls[i].pieces.every(q => Object.keys(q.printOver).length === 1 && /^Support test /.test(q.name)) &&
          JSON.stringify([pls[i].rows.supStyle, pls[i].rows.supRest, pls[i].rows.supIndep, pls[i].rows.supExactGap, pls[i].rows.supZOverXy]) === '["tree",' + (id === 'supbot') + ',true,true,false]' &&
          JSON.stringify(CAL.test(id).result(sc, 0.27)) === '{"' + key + '":0.27}' && !/Not on the plate/.test(pls[i].words)), JSON.stringify(pls.map(q => q.pieces.map(p => p.printOver))));
      /* the XY distance's piece (the owner's box, 2026-12-31: "something like this would really find the sweet spot"): a pocket */
      const so = pls[2].pieces[0].soup, zs = [...new Set(so.filter((v, i) => i % 3 === 2).map(v => +v.toFixed(3)))].sort((a, b) => a - b), px = so.filter((v, i) => i % 3 === 0), py = so.filter((v, i) => i % 3 === 1);
      /* open underneath and at the front: no triangle lies flat on the plate inside the pocket, none stands across its mouth */
      let floorIn = 0, mouth = 0; for (let t = 0; t < so.length; t += 9) { const X = [so[t], so[t + 3], so[t + 6]], Y = [so[t + 1], so[t + 4], so[t + 7]], Z = [so[t + 2], so[t + 5], so[t + 8]];
        if (Z.every(z => z === 0) && X.every(x => Math.abs(x) < 9.99)) floorIn++; if (Y.every(y => y === 0) && X.every(x => Math.abs(x) < 9.99) && Math.max(...Z) <= 10) mouth++; }
      check('...the XY test\'s piece: a pocket - a 2 mm roof on three 3 mm walls 10 mm tall, 26 x 18 mm outside (20 x 15 inside), open underneath and at the front, the value on top; its support on the plate',
        zs[0] === 0 && zs.includes(10) && zs.includes(12) && zs[zs.length - 1] === 12.4 && Math.min(...px) === -13 && Math.max(...px) === 13 && Math.min(...py) === 0 && Math.max(...py) === 18 &&
          floorIn === 0 && mouth === 0 && pls[2].rows.supRest === false && /a wall on three sides/.test(pls[2].words), JSON.stringify([zs, floorIn, mouth]));
      /* the top distance's piece (the owner, 2026-12-31: "This is all we need for the top Z test. A little too much plastic") */
      const st = pls[0].pieces[0].soup, tz = [...new Set(st.filter((v, i) => i % 3 === 2).map(v => +v.toFixed(3)))].sort((a, b) => a - b), tx = st.filter((v, i) => i % 3 === 0);
      check('...the top Z test\'s piece: no slab - the wall and the shelf on the plate, the underside 10 mm up, 10 mm wide (the owner, 2027-01-01: "10mm could probably work instead of 20"), the value on top; its support on the plate',
        tz[0] === 0 && !tz.includes(2) && tz.includes(10) && tz.includes(12) && tz[tz.length - 1] === 12.4 && Math.min(...tx) === -5 && Math.max(...tx) === 5 && /10 x 15 mm/.test(pls[0].words) && pls[0].rows.supRest === false && /standing on the plate/.test(pls[0].words), JSON.stringify(tz));
      /* THE Z OFFSET DISCS AND THE SHRINKAGE PIECE (the owner, 2026-12-31) */
      {
        const zt = CAL.test('zoff'), c = ctxFor('profile'), zp = zt.plan(c, zt.params(c)), big = zt.plan(Object.assign({}, c, { bedMm: 256 }), { start: -0.1, step: 0.01, bands: 21 });
        const ext = so => [0, 1, 2].map(k => { const v = so.filter((q, i) => i % 3 === k); return [Math.min(...v), Math.max(...v)]; });
        const e0 = ext(zp.pieces[0].soup);
        check('the Z offset test: nine 40 mm discs one first layer thick (their tabs in front, the value raised on them), -0.08 to +0.08 by 0.02, each its own Z offset and nothing else; no room for more on an A1 mini, said; Lock gives the Z offset row',
          zp.pieces.length === 9 && zp.pieces.map(q => q.printOver.zOffset).join() === '-0.08,-0.06,-0.04,-0.02,0,0.02,0.04,0.06,0.08' && zp.pieces.every(q => Object.keys(q.printOver).join() === 'zOffset') &&
            Math.abs(e0[0][1] - e0[0][0] - 40) < 1e-6 && Math.abs(e0[1][1] - 20) < 1e-6 && e0[1][0] === -27 && e0[2][0] === 0 && Math.abs(e0[2][1] - 0.6) < 1e-6 &&
            zp.pieces[0].name === 'Z offset disc -0.08 mm' && zp.pieces[8].name === 'Z offset disc +0.08 mm' && zp.bands[5].label === '+0.02 mm' &&
            /Not on the plate: /.test(zt.plan(c, { start: -0.1, step: 0.02, bands: 11 }).words) && zt.plan(c, { start: -0.1, step: 0.02, bands: 11 }).pieces.length === 9 &&
            big.pieces.length === 20 && JSON.stringify(zt.result(c, -0.04)) === '{"zOffset":-0.04}' && zt.resultWords({ zOffset: 0.02 }) === 'Z offset +0.02 mm' &&
            zt.plan(c, { start: -0.3, step: 0.1, bands: 2 }).pieces[0].printOver.zOffset === -0.14,
          JSON.stringify([zp.pieces.map(q => q.printOver), e0, big.pieces.length, zt.plan(c, { start: -0.3, step: 0.1, bands: 2 }).pieces[0].printOver]));
        const sh = CAL.test('shrink'), sp = sh.plan(c, sh.params(c)), es = ext(sp.pieces[0].soup), so = sp.pieces[0].soup;
        /* open through between the pillars: no triangle of the piece lies wholly inside the 20 x 20 x 7 window */
        let inWin = 0; for (let t = 0; t < so.length; t += 9) { const X = [so[t], so[t + 3], so[t + 6]], Z = [so[t + 2], so[t + 5], so[t + 8]]; if (X.every(x => Math.abs(x) < 9.99) && Z.every(z => z > 1.01 && z < 7.99)) inWin++; }
        check('the shrinkage test: one piece 40 x 20 x 10 mm - two 10 mm pillars 20 mm apart, a 1 mm strip along the bottom, a 2 mm band across the top, open between; printed at Shrinkage 100 with waves on; nothing to tick, Lock from its readings gives the Shrinkage row',
          sp.pieces.length === 1 && JSON.stringify(es) === '[[-20,20],[-10,10],[0,10]]' && inWin === 0 && sp.rows.shrink === 100 && sp.rows.waveOverhangs === true && sp.rows.waveBridges === true && sp.bands.length === 0 &&
            typeof sh.measure === 'function' && JSON.stringify(sh.result(c, 99.5)) === '{"shrink":99.5}' && sh.resultWords({ shrink: 99.5 }) === 'shrinkage 99.5 %', JSON.stringify([es, inWin, sp.rows]));
      }
      /* THE BRIDGE FLOW FRAMES (the owner, 2027-01-01: "We can do 30x30's ... keep .5 as the floor, and bump the cap up to 1.75 ... 5mm height is good ... Speed 10mm/s") */
      {
        const bt = CAL.test('bridgeflow'), c = ctxFor('profile'), bp = bt.plan(c, bt.params(c)), so = bp.pieces[0].soup, wide = bt.plan(c, { start: 0.3, step: 0.5, bands: 4 }), top = bt.plan(c, { start: 1.9, step: 0.1, bands: 3 });
        const ext = [0, 1, 2].map(k => { const v = so.filter((q, i) => i % 3 === k); return [Math.min(...v), Math.max(...v)]; });
        let inOpen = 0; for (let t = 0; t < so.length; t += 9) { const X = [so[t], so[t + 3], so[t + 6]], Y = [so[t + 1], so[t + 4], so[t + 7]], Z = [so[t + 2], so[t + 5], so[t + 8]]; if (X.every(x => Math.abs(x) < 14.99) && Y.every(y => Math.abs(y) < 14.99) && Z.every(z => z < 4.99)) inOpen++; }
        check('the bridge flow test: nine frames 36 mm square, 3 mm walls 5 mm tall round a 30 mm opening (nothing in it), a 1 mm roof with the value on top; 0.8 to 1.6 by 0.1, each its own bridge flow; held to 0.5 ... 2; the Bridge speed row at 10; Lock gives the Bridge flow row',
          bp.pieces.length === 9 && bp.pieces.map(q => q.printOver.bridgeFlow).join() === '0.8,0.9,1,1.1,1.2,1.3,1.4,1.5,1.6' && JSON.stringify(ext) === '[[-18,18],[-18,18],[0,6.4]]' && inOpen === 0 &&
            wide.pieces.map(q => q.printOver.bridgeFlow).join() === '0.5,0.8,1.3,1.8' && top.pieces.map(q => q.printOver.bridgeFlow).join() === '1.9,2' && bp.rows.bridgeSpeed === 10 && !bp.supports && JSON.stringify(bt.result(c, 1.3)) === '{"bridgeFlow":1.3}' && bt.resultWords({ bridgeFlow: 1.3 }) === 'bridge flow 1.3',
          JSON.stringify([bp.pieces.map(q => q.printOver), ext, inOpen, wide.pieces.map(q => q.printOver.bridgeFlow), bp.rows]));
      }
      /* the bottom distance's piece (the owner, 2026-12-31: "Bottom Z just needs a little trimming of the excess fat") */
      const sb = pls[1].pieces[0].soup, bx = sb.filter((v, i) => i % 3 === 0), by = sb.filter((v, i) => i % 3 === 1);
      check('...the bottom Z test\'s piece: the slab the shelf\'s own 20 mm wide, 3 mm past it in front and no more (21 mm deep), its support still on the part',
        Math.min(...bx) === -10 && Math.max(...bx) === 10 && Math.min(...by) === 0 && Math.max(...by) === 21 && pls[1].rows.supRest === true && /standing on the slab/.test(pls[1].words), JSON.stringify([Math.min(...bx), Math.max(...bx), Math.max(...by)]));
      const objs = [{ role: 'part', key: 'a', printOver: { supTopZ: 0.15 } }, { role: 'support', hostKey: 'a' }, { role: 'part', key: 'b', printOver: { supBottomZ: 0.3, supXy: 0.6 } }, { role: 'support', hostKey: 'b' }, { role: 'part', key: 'c' }, { role: 'support', hostKey: 'c' }];
      PRINT.supportDistancesFromHosts(objs);
      check('each support takes its own part\'s distances over the plate\'s (supportDistancesFromHosts); a part with none leaves its support the plate\'s',
        objs[1].supportGapMm === 0.15 && objs[1].supportXyMm === undefined && objs[3].supportBottomGapMm === 0.3 && objs[3].supportXyMm === 0.6 && objs[3].supportGapMm === undefined && Object.keys(objs[5]).length === 2, JSON.stringify(objs));
    }
    { /* ONE PRESSURE ADVANCE TEST (the owner, 2026-12-30: "Toggle option of tower or lines") */
      const P = CAL.test('pa'), pc = ctxFor('bambu-petg-basic'), tw = P.plan(pc, Object.assign(P.params(pc), { shape: 'tower' })), ln = P.plan(pc, Object.assign({}, CAL.test('paline').params(pc), { shape: 'lines' }));
      check('one pressure advance test, Tower or Lines by its Shape: the tower by default, the lines the same plan the lines test had, one lock (K) for both, the lines test off the card',
        P.title === 'Pressure advance' && P.shapeResets === true && /^PA tower K/.test(tw.pieces[0].name) && tw.rows.paTest !== '' && /^PA line K/.test(ln.pieces[0].name) && ln.pieces[ln.pieces.length - 1].name === 'PA line numbers' &&
          JSON.stringify(ln.bands) === JSON.stringify(CAL.test('paline').plan(pc, CAL.test('paline').params(pc)).bands) && !CAL.ALL.some(t => t.id === 'paline') && CAL.catOf(CAL.test('paline')) === 'pa' &&
          JSON.stringify(P.result(pc, 0.04)) === '{"pa":0.04}' && P.brim({ shape: 'lines' }) === 'none' && P.brim({ shape: 'tower' }) === null);
    }
    check('the Temp section in the owner\'s order (2026-12-30): Nozzle temperature, Cooling: first layers, Cooling: full part, Bed temperature (optional)',
      ['qtemp', 'firstfan', 'fan', 'bed'].map(i => html.indexOf('id="cal-test-' + i + '"')).every((a, i, arr) => a > secAt[0] && a < secAt[1] && (i === 0 || a > arr[i - 1])) &&
        ['sparse', 'solid', 'repeats', 'gap', 'start', 'step', 'stop'].every(k => html.indexOf('id="cal-fan-' + k + '"') > 0) && html.indexOf('id="cal-fan-shape"') < 0);
    check('the Flow section in the owner\'s order (2026-12-30): Flow ratio, First layer, Top surface, Max flow, Elephant foot - one flow ratio test, the long one off the card but still what it is built on',
      ['qflow', 'first', 'qtop', 'maxflow', 'efoot'].map(i => html.indexOf('id="cal-test-' + i + '"')).every((a, i, arr) => a > secAt[1] && a < secAt[2] && (i === 0 || a > arr[i - 1])) &&
        CAL.test('qflow').title === 'Flow ratio' && !CAL.ALL.some(t => t.id === 'flow') && !!CAL.test('flow') && CAL.catOf(CAL.test('qflow')) === 'flow');
    check('Reference tests, above Special: the fuzzy skin wall and the walls and infill grid, neither with a pick or a lock on the page (the owner, 2026-12-30)',
      within('fuzzy', 'reference') && within('wallfill', 'reference') && refAt < wrongAt &&
        html.indexOf('cal-sec-surface') < 0 && !/id="cal-(fuzzy|wallfill)-(pick|lock|narrow|unlock|relock)"/.test(html));
    check('the page has every test\'s words (node tools/nso_calibrate_markup.js)', require('./nso_calibrate_markup.js').sync(html).changed.length === 0);
    check('each quick print\'s time on the page is its own (the slicer\'s estimate with the warm-up)', CAL.QUICK.every(t => html.includes(t.title + ' <span class="cal-min">about ' + t.minutes + ' min</span>')));
    const keep = (html.match(/class="cal-keep /g) || []).length;
    check('what stays in Calibrate: the printer, its nozzle, the profile line and the slice rows (9; the first two at the top)', keep === 9 && (html.match(/cal-keep cal-keep-top /g) || []).length === 2, keep);
    check('app-calibrate.js is not one of the slice worker\'s files (no DOM half in a worker)', PRINT.ENGINE.indexOf('app-calibrate.js') < 0);
  }

  section('8. Bambu\'s own filaments (PLA Basic, PLA Glow, PETG Basic, PETG Matte), as Bambu Studio\'s presets have them');
  {
    const BBL = JSON.parse(fs.readFileSync(path.join(ROOT, 'fixtures', 'bambu-filaments', 'bambu-filaments.json'), 'utf8'));
    const p1s = PRINT.nsoBaseline(await L.p1sTemplate());
    const v0 = v => String(Array.isArray(v) ? v[0] : v);
    const cases = [['bambu-pla-glow', tpl, 'Bambu PLA Glow @BBL A1M', 'GFA12'], ['bambu-pla-basic', tpl, 'Bambu PLA Basic @BBL A1M', 'GFA00'],
                   ['bambu-pla-glow', p1s, 'Bambu PLA Glow @BBL X1C', 'GFA12'], ['bambu-pla-basic', p1s, 'Bambu PLA Basic @BBL P1S 0.4 nozzle', 'GFA00'],
                   ['bambu-petg-basic', tpl, 'Bambu PETG Basic @BBL A1M 0.4 nozzle', 'GFG00'], ['bambu-petg-basic', p1s, 'Bambu PETG Basic @BBL X1C', 'GFG00'],
                   ['bambu-petg-matte', tpl, 'Bambu PETG Matte @BBL A1M 0.4 nozzle', 'GFG03'], ['bambu-petg-matte', p1s, 'Bambu PETG Matte @BBL P1P 0.4 nozzle', 'GFG03']];
    const SKIPK = ['name', 'type', 'compatible_printers', 'compatible_printers_condition', 'description', 'filament_settings_id', 'filament_end_gcode', 'filament_vendor_flag'];
    for (const [id, cfg, preset, fid] of cases) {
      const P = BBL[preset], over = PRINT.withOverlay(cfg, PRINT.filamentKeys(cfg, id)), printer = cfg === tpl ? 'A1 mini' : 'P1S';
      /* every key the template holds is the preset's; filament_id is the file's filament_ids */
      const off = Object.keys(P).filter(k => !SKIPK.includes(k)).map(k => [k === 'filament_id' ? 'filament_ids' : k, k]).filter(([ck]) => cfg[ck] !== undefined)
        .filter(([ck, pk]) => v0(over[ck]) !== v0(P[pk]).replace(/^(-?\d+)\.0+$/, '$1'))   /* a number as Studio writes it: 12.0 -> 12 */
        /* the owner's own measure stands over Bambu's: PLA Basic on the P1S at 30 mm^3/s (the flow bars, 2026-11-26; nsoBaseline) */
        .filter(([ck]) => !(id === 'bambu-pla-basic' && printer === 'P1S' && ck === 'filament_max_volumetric_speed' && v0(over[ck]) === '30'));
      check(id + ' on the ' + printer + ': every key the template holds is ' + preset + '\'s', !off.length, off.map(([ck, pk]) => ck + ' ' + v0(over[ck]) + ' / ' + v0(P[pk])).join('; '));
      check('...the file names it (' + preset + ', ' + fid + ')', v0(PRINT.filamentKeys(cfg, id).filament_settings_id) === preset && v0(over.filament_ids) === fid);
    }
    const glow = PRINT.filamentBase(tpl, 'bambu-pla-glow');
    check('Glow on the A1 mini: 220 C, 18 mm^3/s, flow ratio 0.98 (the rows start there)', glow.nozzleTemp === 220 && glow.maxFlow === 18 && glow.flowRatio === 0.98, JSON.stringify([glow.nozzleTemp, glow.maxFlow, glow.flowRatio]));
    const sqP = () => { const s3 = new Float32Array(CAL.box(-10, -10, 0, 10, 10, 1)); return [{ name: 'cube', soup: s3, sourceId: 1 }]; };
    const sliceF = async (extra) => {
      const r = await PRINT.build(PRINT.pieceObjects(sqP(), a1.bed), { config: tpl, printer: a1 }, { settings: Object.assign(PRINT.settingsFromConfig(tpl), { brim: 'none' }, extra) });
      const z = L.R.openZip(r.bytes);
      return { r, g: L.text(await z.read('Metadata/plate_1.gcode')), si: L.text(await z.read('Metadata/slice_info.config')), pc: JSON.parse(L.text(await z.read('Metadata/project_settings.config'))) };
    };
    const g1 = await sliceF({ filament: 'bambu-pla-glow', nozzleMat: 'hardened' });
    check('a Glow slice on hardened steel: the file says Bambu PLA Glow @BBL A1M, GFA12, nozzle_type hardened_steel, required_nozzle_HRC 40',
      v0(g1.pc.filament_settings_id) === 'Bambu PLA Glow @BBL A1M' && v0(g1.pc.filament_ids) === 'GFA12' && v0(g1.pc.nozzle_type) === 'hardened_steel' && v0(g1.pc.required_nozzle_HRC) === '40' &&
      /tray_info_idx="GFA12" type="PLA"/.test(g1.si), [g1.pc.filament_settings_id, g1.pc.nozzle_type].join(' '));
    check('...nozzle_type listed as the printer\'s change (the last slot of different_settings_to_system)', g1.pc.different_settings_to_system.slice(-1)[0] === 'nozzle_type', JSON.stringify(g1.pc.different_settings_to_system.slice(-1)));
    const gl = g1.g.split('\n'), at = gl.indexOf('; filament start gcode');
    check('...its filament start G-code is Bambu\'s A1 mini PLA one, expanded for a 65 C bed by Studio\'s template reader (the aux fan at 200)', JSON.stringify(gl.slice(at, at + 4)) === JSON.stringify(['; filament start gcode', 'M106 P3 S200', '', '']), JSON.stringify(gl.slice(at, at + 4)));
    const fanS = (g1.g.slice(g1.g.indexOf('; CHANGE_LAYER')).match(/^M106 S[\d.]+/gm) || []).map(l => +l.slice(6));
    check('...its part fan is the preset\'s 50 - 100 %: a small layer past the template\'s 80 % (S204)', Math.max(...fanS) > 204, fanS.join(','));
    const g0 = await sliceF({ nozzleMat: 'stainless' });
    check('the profile on stainless: no nozzle_type written, the template\'s Generic PLA', v0(g0.pc.nozzle_type) === 'stainless_steel' && !g0.r.changed.includes('nozzle_type') && v0(g0.pc.filament_settings_id) === 'Generic PLA @BBL A1M');
    const g2 = await sliceF({ nozzleMat: 'hardened' });
    check('the profile on hardened steel: nozzle_type the only change past the brim this check turns off', JSON.stringify(g2.r.changed.filter(k => k !== 'brim_type')) === '["nozzle_type"]', JSON.stringify(g2.r.changed));
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    check('Profile (PLA) is off the Filament list, Bambu PLA Basic picked in its place (the owner, 2026-12-02)', !html.includes('Profile (PLA)</option>') && html.includes('<option value="bambu-pla-basic" selected>') &&
      PRINT.listedFilament('profile') === 'bambu-pla-basic' && PRINT.listedFilament('bambu-pla-glow') === 'bambu-pla-glow' && PRINT.listedFilament('nonsense') === 'bambu-pla-basic');
    check('all four are on the Filament list', ['bambu-pla-basic" selected>Bambu PLA Basic', 'bambu-pla-glow">Bambu PLA Glow', 'bambu-petg-basic">Bambu PETG Basic', 'bambu-petg-matte">Bambu PETG Matte']
      .every(o => html.includes('<option value="' + o + '</option>')));
    const pg = await sliceF({ filament: 'bambu-petg-matte' }), pl = pg.g.split('\n'), pat = pl.indexOf('; filament start gcode');
    check('PETG Matte on the A1 mini: the file says the preset and PETG, its start G-code Bambu\'s for a 70 C bed (the aux fan at 180)',
      v0(pg.pc.filament_settings_id) === 'Bambu PETG Matte @BBL A1M 0.4 nozzle' && v0(pg.pc.filament_type) === 'PETG' && /tray_info_idx="GFG03" type="PETG"/.test(pg.si) &&
      JSON.stringify(pl.slice(pat, pat + 4)) === JSON.stringify(['; filament start gcode', 'M106 P3 S180', '', '']), JSON.stringify(pl.slice(pat, pat + 4)) + ' ' + v0(pg.pc.filament_settings_id));
    const pb = PRINT.filamentBase(tpl, 'bambu-petg-basic');
    check('PETG Basic on the A1 mini: the rows start at its own (its temperatures and max flow), the support gap 0.33', pb.supTopZ === 0.33 && pb.nozzleTemp >= 230, JSON.stringify([pb.nozzleTemp, pb.firstTemp, pb.maxFlow, pb.bedTemp]));
  }

  section('9. Against the owner\'s own Studio slices (02.09.02.62, A1 mini): every filament key and the start G-code');
  {
    const OWN = JSON.parse(fs.readFileSync(path.join(ROOT, 'fixtures', 'bambu-filaments', 'studio-a1mini-slices.json'), 'utf8'));
    for (const id of Object.keys(OWN).filter(k => k[0] !== '_')) {
      const s4 = new Float32Array(CAL.box(-10, -10, 0, 10, 10, 2));
      const r = await PRINT.build(PRINT.pieceObjects([{ name: 'c', soup: s4, sourceId: 1 }], a1.bed), { config: tpl, printer: a1 }, { settings: Object.assign(PRINT.settingsFromConfig(tpl), { filament: id }) });
      const z = L.R.openZip(r.bytes), N = JSON.parse(L.text(await z.read('Metadata/project_settings.config'))), g = L.text(await z.read('Metadata/plate_1.gcode')).split('\n');
      const want = OWN[id].keys, off = Object.keys(want).filter(k => N[k] !== undefined && String(Array.isArray(N[k]) ? N[k][0] : N[k]) !== String(want[k]));
      const held = Object.keys(want).filter(k => N[k] !== undefined).length;
      check(id + ': every one of its ' + held + ' keys our template holds is what the owner\'s Studio wrote (' + OWN[id].file + ')', !off.length && held > 100,
        off.map(k => k + ' ' + JSON.stringify(N[k]) + ' / ' + JSON.stringify(want[k])).join('; '));
      const a = g.indexOf('; filament start gcode');
      check('...and its filament start G-code, line for line', JSON.stringify(g.slice(a, a + OWN[id].start.length)) === JSON.stringify(OWN[id].start), JSON.stringify(g.slice(a, a + 4)));
    }
  }

  /* FOR BAMBU STUDIO AND ORCA (studioPresets): a filament preset per combination, built on Bambu's own, only the calibrated keys over it */
  {
    const recs = {
      'p1s|0.4|stainless|bambu-pla-basic|': { updated: '2026-12-07', nozzleTemp: 220, firstTemp: 220, flowRatio: 0.96, maxFlow: 30.6, retractLen: 1, fanMax: 100, pa: 0.02, topFlow: 1, firstFlow: 104 },
      'a1mini|0.4|hardened|custom-petg-jayo-petg-clear|': { updated: '2026-12-07', nozzleTemp: 240, firstTemp: 240, flowRatio: 0.95, maxFlow: 18, fanMax: 50 },
      'a1mini|0.4|hardened|bambu-pla-glow|': { updated: '2026-12-02', nozzleTemp: 225, flowRatio: 0.96 },
      'a1mini|0.4|hardened|bambu-pla-glow|pla glow': { updated: '2026-12-03', nozzleTemp: 225, flowRatio: 0.96 },
      'a1mini|0.4|hardened|bambu-pla-basic|': { updated: '2026-12-05', firstFlow: 120 }
    };
    const sp = CAL.studioPresets(recs, { 'custom-petg-jayo-petg-clear': 'JAYO PETG- Clear' }), by = {};
    sp.presets.forEach(p => { by[p.name] = p.json; });
    const p1 = by['Bambu PLA Basic (NSO) @BBL P1S'], jy = by['JAYO PETG- Clear (NSO) @BBL A1M'];
    check('Export for Bambu Studio / Orca: a user filament preset per combination (' + sp.presets.length + ': the glow once, the plain PLA with nothing a preset holds left out), built on Bambu\'s own - ' +
      (p1 && p1.inherits) + ', ' + (jy && jy.inherits) + ' for the JAYO PETG',
      sp.presets.length === 3 && p1 && p1.from === 'User' && p1.type === 'filament' && p1.inherits === 'Bambu PLA Basic @BBL P1S 0.4 nozzle' && jy && jy.inherits === 'Generic PETG @BBL A1M' &&
      JSON.stringify(p1.filament_settings_id) === JSON.stringify([p1.name]), JSON.stringify(Object.keys(by)));
    check('...every calibrated value as Studio\'s own key, a list of one string - pressure advance switched on with it; first layer and top flow (process settings) listed, not written',
      p1 && p1.nozzle_temperature[0] === '220' && p1.filament_flow_ratio[0] === '0.96' && p1.filament_max_volumetric_speed[0] === '30.6' && p1.filament_retraction_length[0] === '1' &&
      p1.fan_max_speed[0] === '100' && p1.enable_pressure_advance[0] === '1' && p1.pressure_advance[0] === '0.02' && p1.initial_layer_flow_ratio === undefined &&
      sp.notes.some(n => /Bambu PLA Basic \(NSO\) @BBL P1S:[\s\S]*first layer flow 104/.test(n)), JSON.stringify(p1));
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
