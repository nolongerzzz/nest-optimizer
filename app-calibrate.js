/*
 * Calibrate - the Print card's tests for dialing a filament in on a printer (docs/CALIBRATION.md).
 *
 * The owner (2026-12-01): print quality does not stay the same from one filament or printer to the next. PETG bonds on some layers and not
 * others, a PLA Glow on a hardened steel nozzle failed six plates in the first few layers, and moving the flow ratio did not change things
 * the same way twice. Each is a different setting, and a setting found while another one is wrong does not hold. So: one section of the
 * Print card, five tests in the order they have to be run, each one a model put on the plate with the card's rows set to print it, and a
 * box for what the print says. What is saved is kept for that printer, nozzle (size and material), filament and spool, and fills the rows
 * whenever that combination is picked again.
 *
 *   1  Temperature      a tower of posts and bridges, the nozzle stepped down band by band (the card's Temp step rows)
 *   2  Max flow         a long hollow bar, every line of a band at one flow of filament (the card's Flow test row)
 *   3  Pressure advance a hollow square tower, the K stepped up band by band (the card's PA test row; an M900 at each band)
 *   4  Flow ratio       squares side by side, each its own share more or less filament (a piece named "Flow ratio test +4 %")
 *   5  Cooling          a long hollow box, the part fan fixed band by band (the card's Fan test row): snap it to find where layers split
 *
 * TWO HALVES, ONE FILE (as app-print.js). The pure half - the test models, the bands, what a result writes, the advice - has no DOM and
 * loads in Node (tools/nso_calibrate_test.js). The card half is guarded by `document`.
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NSO_Calibrate = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  // ===========================================================================
  // The pure half
  // ===========================================================================

  /** A closed box, as a triangle soup (Z up, outward normals). */
  function box(x0, y0, z0, x1, y1, z1, out) {
    out = out || [];
    var q = function (a, b, c, d) { out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]); };
    var p = function (x, y, z) { return [x, y, z]; };
    q(p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), p(x1, y0, z0));      /* bottom, facing down */
    q(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1));      /* top */
    q(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1));      /* front (-y) */
    q(p(x1, y1, z0), p(x0, y1, z0), p(x0, y1, z1), p(x1, y1, z1));      /* back (+y) */
    q(p(x0, y1, z0), p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1));      /* left (-x) */
    q(p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), p(x1, y0, z1));      /* right (+x) */
    return out;
  }

  /** A rectangular ring w x d (outside), `wall` thick, from z0 to z1, centred on the origin: one closed shell with a hole. */
  function ring(w, d, wall, z0, z1, out) {
    out = out || [];
    var X = w / 2, Y = d / 2, x = X - wall, y = Y - wall;
    var O = [[-X, -Y], [X, -Y], [X, Y], [-X, Y]], I = [[-x, -y], [x, -y], [x, y], [-x, y]];
    var tri = function (a, b, c) { out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); };
    for (var k = 0; k < 4; k++) {
      var a = O[k], b = O[(k + 1) % 4], ia = I[k], ib = I[(k + 1) % 4];
      /* the outside wall, facing out (the outline runs counter-clockwise) */
      tri([a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1]); tri([a[0], a[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]);
      /* the inside wall, facing the hole */
      tri([ib[0], ib[1], z0], [ia[0], ia[1], z0], [ia[0], ia[1], z1]); tri([ib[0], ib[1], z0], [ia[0], ia[1], z1], [ib[0], ib[1], z1]);
      /* the top rim and the bottom rim, between the two outlines */
      tri([a[0], a[1], z1], [b[0], b[1], z1], [ib[0], ib[1], z1]); tri([a[0], a[1], z1], [ib[0], ib[1], z1], [ia[0], ia[1], z1]);
      tri([a[0], a[1], z0], [ib[0], ib[1], z0], [b[0], b[1], z0]); tri([a[0], a[1], z0], [ia[0], ia[1], z0], [ib[0], ib[1], z0]);
    }
    return out;
  }

  /** An open-topped box: a floor `floor` thick and walls up to h - the hollow test pieces (bar, PA tower, cooling box). One closed shell. */
  function cup(w, d, h, wall, floor) {
    var out = [];
    var X = w / 2, Y = d / 2, x = X - wall, y = Y - wall;
    var O = [[-X, -Y], [X, -Y], [X, Y], [-X, Y]], I = [[-x, -y], [x, -y], [x, y], [-x, y]];
    var tri = function (a, b, c) { out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); };
    var at = function (p, z) { return [p[0], p[1], z]; };
    for (var k = 0; k < 4; k++) {
      var a = O[k], b = O[(k + 1) % 4], ia = I[k], ib = I[(k + 1) % 4];
      tri(at(a, 0), at(b, 0), at(b, h)); tri(at(a, 0), at(b, h), at(a, h));                       /* the outside, plate to rim */
      tri(at(ib, floor), at(ia, floor), at(ia, h)); tri(at(ib, floor), at(ia, h), at(ib, h));     /* the inside, floor to rim */
      tri(at(a, h), at(b, h), at(ib, h)); tri(at(a, h), at(ib, h), at(ia, h));                    /* the rim */
    }
    tri(at(O[0], 0), at(O[2], 0), at(O[1], 0)); tri(at(O[0], 0), at(O[3], 0), at(O[2], 0));       /* the underside, facing down */
    tri(at(I[0], floor), at(I[1], floor), at(I[2], floor)); tri(at(I[0], floor), at(I[2], floor), at(I[3], floor));   /* the floor's top */
    return out;
  }

  /**
   * The temperature tower: `bands` bands of `bandMm`, each two posts 8 x 10 mm with a 14 mm gap between them and a 1.6 mm slab over the
   * gap - a bridge, two outside corners and an overhang edge at every temperature. Prisms stacked on each other's faces, no two overlapping.
   */
  var TOWER = { post: 8, gap: 14, depth: 10, slab: 1.6 };
  function tempTower(bands, bandMm) {
    var out = [], W = TOWER.post * 2 + TOWER.gap, x0 = -W / 2, y0 = -TOWER.depth / 2, y1 = TOWER.depth / 2;
    for (var k = 0; k < bands; k++) {
      var z = k * bandMm, zs = z + bandMm - TOWER.slab;
      box(x0, y0, z, x0 + TOWER.post, y1, zs, out);
      box(-x0 - TOWER.post, y0, z, -x0, y1, zs, out);
      box(x0, y0, zs, -x0, y1, z + bandMm, out);
    }
    return out;
  }

  var round = function (v, dp) { var k = Math.pow(10, dp || 0); return Math.round(v * k) / k; };
  var clamp = function (v, lo, hi) { return Math.max(lo, Math.min(hi, v)); };
  var num = function (v, d) { var n = parseFloat(v); return isFinite(n) ? n : d; };

  /**
   * THE TESTS. Each: id, title, fixes (what it settles, in a line), params(ctx) -> its starting numbers, plan(ctx, p) -> { pieces, rows,
   * bands, words }, result(ctx, value, pending) -> { the record's fields } and resultWords. ctx is the card's: { printer, nozzle,
   * nozzleMaterial, filament, spool, base (app-print.js filamentBase: the filament's own values on this printer), rows (what the card's
   * rows hold now) }. A piece is { name, soup (Z-up mm about its own centre), at: [x, y] (mm about the plate's centre) }. `rows` is what
   * the card's rows are set to: every test row of another test is turned off, so one test prints at a time.
   */
  var TEST_ROWS = { tempStep: 0, flowTest: '', paTest: '', fanTest: '' };
  var hardened = function (ctx) { return ctx && ctx.nozzleMaterial === 'hardened'; };

  var TESTS = [
    {
      id: 'temp', title: 'Temperature',
      fixes: 'Layer bonding, stringing, bridges and first-layer grip all start here. Each band is a few degrees cooler than the one under it.',
      params: function (ctx) {
        var b = ctx.base || {}, lo = num(b.rangeLow, 190), hi = num(b.rangeHigh, 260), mid = num(b.nozzleTemp, 220);
        /* hardened steel moves heat into the filament more slowly: start the tower 10 C hotter */
        var start = clamp(Math.round((mid + 10 + (hardened(ctx) ? 10 : 0)) / 5) * 5, lo, hi);
        var bands = clamp(Math.floor((start - lo) / 5) + 1, 2, 7);
        return { start: start, step: -5, bands: bands };
      },
      plan: function (ctx, p) {
        var B = 8, n = clamp(Math.round(p.bands), 2, 10), b = ctx.base || {};
        var temps = [];
        for (var k = 0; k < n; k++) temps.push(p.start + k * p.step);
        var lo = num(b.rangeLow, -Infinity), hi = num(b.rangeHigh, Infinity), off = temps.filter(function (t) { return t < lo || t > hi; });
        return {
          pieces: [{ name: 'Temperature tower ' + temps[0] + '-' + temps[n - 1], soup: tempTower(n, B), at: [0, 0] }],
          rows: Object.assign({}, TEST_ROWS, { nozzleTemp: p.start, tempStep: p.step, tempBand: B }),
          bands: temps.map(function (t, k) { return { label: t + ' °C', value: t, fromZ: k * B, toZ: (k + 1) * B }; }),
          refused: off.length ? 'This filament prints between ' + lo + ' and ' + hi + ' °C: ' + off.join(', ') + ' °C is outside it.' : null,
          words: n + ' bands of ' + B + ' mm, ' + temps[0] + ' °C at the bottom to ' + temps[n - 1] + ' °C at the top.'
        };
      },
      read: 'Pick the coolest band whose bridge is flat, whose posts have no strings between them, and whose layers do not split when you bend the posts. Hotter bonds better; cooler bridges and strings less.',
      unit: '°C', step: 5,
      result: function (ctx, v) {
        var b = ctx.base || {}, t = Math.round(v), lift = num(b.firstTemp, t) - num(b.nozzleTemp, t);
        return { nozzleTemp: t, firstTemp: t + Math.max(0, lift) };
      },
      resultWords: function (r) { return 'nozzle ' + r.nozzleTemp + ' °C' + (r.firstTemp != null ? ', first layer ' + r.firstTemp + ' °C' : ''); }
    },
    {
      id: 'maxflow', title: 'Max flow',
      fixes: 'How much the hotend can melt. Past it, lines come out thin whatever the flow ratio says, so fast parts look under-extruded and slow parts look fine.',
      params: function (ctx) {
        var b = ctx.base || {}, m = num(b.maxFlow, 12);
        return { start: Math.max(1, round(m * 0.6, 0)), step: m < 6 ? 0.5 : m < 15 ? 1 : 2, bands: 10 };
      },
      plan: function (ctx, p) {
        var B = 3, n = clamp(Math.round(p.bands), 2, 15), flows = [];
        for (var k = 0; k < n; k++) flows.push(round(p.start + k * p.step, 2));
        return {
          pieces: [{ name: 'Max flow bar ' + flows[0] + '-' + flows[n - 1], soup: cup(100, 14, n * B, 1.2, 0.6), at: [0, 0] }],
          rows: Object.assign({}, TEST_ROWS, { flowTest: [p.start, p.step, B].join(', ') }),
          bands: flows.map(function (f, k) { return { label: f + ' mm³/s', value: f, fromZ: k * B, toZ: (k + 1) * B }; }),
          words: n + ' bands of ' + B + ' mm, ' + flows[0] + ' to ' + flows[n - 1] + ' mm³/s. Every line of a band is printed at exactly that flow, whatever the speeds and the filament\'s max flow say.'
        };
      },
      read: 'Look along the long sides and at the corners: the first band that goes matte, thin, gappy or rough is past the hotend. Enter the last clean band; 10 % under it is saved.',
      unit: 'mm³/s', step: 0.5,
      result: function (ctx, v) { return { maxFlow: round(v * 0.9, 1) }; },
      resultWords: function (r) { return 'max flow ' + r.maxFlow + ' mm³/s'; }
    },
    {
      id: 'pa', title: 'Pressure advance',
      fixes: 'Bulging corners, gaps just after a corner, and seams that look different at different speeds. Each band has its own K.',
      params: function (ctx) {
        var f = ctx.filament || '', tpu = /tpu/i.test(f), petg = /petg/i.test(f);
        return tpu ? { start: 0, step: 0.02, bands: 10 } : petg ? { start: 0, step: 0.01, bands: 10 } : { start: 0, step: 0.005, bands: 12 };
      },
      plan: function (ctx, p) {
        var B = 2, n = clamp(Math.round(p.bands), 2, 20), ks = [];
        for (var k = 0; k < n; k++) ks.push(round(p.start + k * p.step, 4));
        return {
          pieces: [{ name: 'PA tower K' + ks[0] + '-' + ks[n - 1], soup: cup(40, 40, n * B, 1.2, 0.6), at: [0, 0] }],
          rows: Object.assign({}, TEST_ROWS, { paTest: [p.start, p.step, B].join(', '), pa: '' }),
          bands: ks.map(function (v, k) { return { label: 'K ' + v, value: v, fromZ: k * B, toZ: (k + 1) * B }; }),
          words: n + ' bands of ' + B + ' mm, K ' + ks[0] + ' to ' + ks[n - 1] + '. When sending, turn off the printer\'s own flow dynamics calibration.'
        };
      },
      read: 'Look at the four corners: too little K bulges them and leaves a thin patch after; too much rounds them off and leaves a gap before. Enter the band with the sharpest, fullest corners.',
      unit: 'K', step: 0.005,
      result: function (ctx, v) { return { pa: round(clamp(v, 0, 2), 4) }; },
      resultWords: function (r) { return 'pressure advance K ' + r.pa; }
    },
    {
      id: 'flow', title: 'Flow ratio',
      fixes: 'Rough, ridged tops (too much) or gaps between top lines (too little). Run it after max flow, or the fast lines will be short whatever the ratio.',
      params: function () { return { start: -10, step: 5, bands: 5 }; },
      plan: function (ctx, p) {
        var n = clamp(Math.round(p.bands), 2, 9), mods = [], pieces = [], perRow = n > 5 ? Math.ceil(n / 2) : n, S = 20, G = 6;
        for (var k = 0; k < n; k++) mods.push(round(p.start + k * p.step, 1));
        var ratio = num(ctx.rows && ctx.rows.flowRatio, num(ctx.base && ctx.base.flowRatio, 1));
        mods.forEach(function (m, k) {
          var r = Math.floor(k / perRow), c = k % perRow, cols = Math.min(perRow, n - r * perRow);
          var x = (c - (cols - 1) / 2) * (S + G), y = n > perRow ? (r === 0 ? (S + G) / 2 : -(S + G) / 2) : 0;
          pieces.push({ name: 'Flow ratio test ' + (m > 0 ? '+' : '') + m + ' %', soup: box(-S / 2, -S / 2, 0, S / 2, S / 2, 3), at: [x, y] });
        });
        return {
          pieces: pieces,
          rows: Object.assign({}, TEST_ROWS),
          bands: mods.map(function (m) { return { label: (m > 0 ? '+' : '') + m + ' % (' + round(ratio * (1 + m / 100), 3) + ')', value: m }; }),
          pending: { flowRatio: ratio },
          words: n + ' squares, ' + mods.map(function (m) { return (m > 0 ? '+' : '') + m; }).join(', ') + ' % on the flow ratio ' + ratio + '. Each square\'s name says its share.'
        };
      },
      read: 'Run a finger over the tops in good light. Pick the square whose top is smooth and closed, with no ridges and no gaps between lines. Enter its % (0 keeps the ratio). Narrow it down with a second plate at a smaller step around it.',
      unit: '%', step: 1,
      result: function (ctx, v, pending) {
        var base = num(pending && pending.flowRatio, num(ctx.rows && ctx.rows.flowRatio, num(ctx.base && ctx.base.flowRatio, 1)));
        return { flowRatio: round(clamp(base * (1 + v / 100), 0.8, 1.2), 3) };
      },
      resultWords: function (r) { return 'flow ratio ' + r.flowRatio; }
    },
    {
      id: 'fan', title: 'Cooling',
      fixes: 'Layers that split, on some heights and not others. Each band has a fixed part fan; the most fan that still bonds becomes this filament\'s cap.',
      params: function (ctx) {
        var f = ctx.filament || '', soft = /petg|tpu/i.test(f);
        return soft ? { start: 0, step: 10, bands: 8 } : { start: 20, step: 10, bands: 9 };
      },
      plan: function (ctx, p) {
        var B = 5, n = clamp(Math.round(p.bands), 2, 12), fans = [];
        for (var k = 0; k < n; k++) fans.push(clamp(Math.round(p.start + k * p.step), 0, 100));
        return {
          pieces: [{ name: 'Cooling box ' + fans[0] + '-' + fans[n - 1] + ' %', soup: cup(60, 12, n * B, 1.2, 0.6), at: [0, 0] }],
          rows: Object.assign({}, TEST_ROWS, { fanTest: [p.start, p.step, B].join(', '), fanMax: '' }),
          bands: fans.map(function (v, k) { return { label: v + ' % fan', value: v, fromZ: k * B, toZ: (k + 1) * B }; }),
          words: n + ' bands of ' + B + ' mm, the part fan at ' + fans.join(', ') + ' %. Overhang and bridge fan follow the band too.'
        };
      },
      read: 'Squeeze the long walls band by band, then try to snap them along a layer. Enter the most fan whose layers did not split; overhangs and bridges look better with more, so take the highest that still holds.',
      unit: '%', step: 10,
      result: function (ctx, v) { return { fanMax: Math.round(clamp(v, 0, 100)) }; },
      resultWords: function (r) { return 'fan at most ' + r.fanMax + ' %'; }
    }
  ];
  var TEST_BY_ID = {};
  TESTS.forEach(function (t) { TEST_BY_ID[t.id] = t; });

  /** The values a record holds, and the card row each one fills (app-print.js FILAMENT_ROWS). */
  var RECORD_ROWS = { nozzleTemp: 'slice-set-nozzle-temp', firstTemp: 'slice-set-first-temp', maxFlow: 'slice-set-max-flow', flowRatio: 'slice-set-flow-ratio',
                      pa: 'slice-set-pa', fanMax: 'slice-set-fan-max' };

  /** The key a record is kept under: printer, nozzle size and material, filament, spool (any case, any spaces). */
  function recordKey(ctx) {
    return [ctx.printer || '-', String(ctx.nozzle || 0.4), ctx.nozzleMaterial === 'hardened' ? 'hardened' : 'stainless', ctx.filament || 'profile',
            String(ctx.spool || '').trim().toLowerCase().replace(/\s+/g, ' ')].join('|');
  }

  /** A record's values in words: "230 °C, max flow 9 mm³/s, flow ratio 0.96, K 0.03, fan at most 60 %". */
  function recordWords(rec) {
    if (!rec) return '';
    var p = [];
    if (rec.nozzleTemp != null) p.push(rec.nozzleTemp + ' °C' + (rec.firstTemp != null && rec.firstTemp !== rec.nozzleTemp ? ' (first layer ' + rec.firstTemp + ')' : ''));
    if (rec.maxFlow != null) p.push('max flow ' + rec.maxFlow + ' mm³/s');
    if (rec.pa != null) p.push('K ' + rec.pa);
    if (rec.flowRatio != null) p.push('flow ratio ' + rec.flowRatio);
    if (rec.fanMax != null) p.push('fan at most ' + rec.fanMax + ' %');
    return p.join(', ');
  }

  /** The cooling in words, from the planner's cooling keys (percent fans, seconds): how much the part fan swings from layer to layer. */
  function coolingWords(c, closeFirst) {
    if (!c) return null;
    var lo = num(c.fan_min_speed, NaN), hi = num(c.fan_max_speed, NaN), tLo = num(c.fan_cooling_layer_time, NaN), tHi = num(c.slow_down_layer_time, NaN);
    var oh = num(c.overhang_fan_speed, NaN), ohAt = String(c.overhang_fan_threshold == null ? '' : c.overhang_fan_threshold);
    if (!isFinite(lo) || !isFinite(hi)) return null;
    var w = lo === hi ? 'The part fan runs at ' + lo + ' %' : 'The part fan runs at ' + lo + ' % on layers that take more than ' + tLo + ' s, rising to ' + hi + ' % on layers under ' + tHi + ' s';
    if (isFinite(oh) && oh > Math.max(lo, hi) - 1e-9 && String(c.enable_overhang_bridge_fan) !== '0') w += ', and ' + oh + ' % on bridges and any overhang past ' + (ohAt || '?');
    if (closeFirst > 0) w += ' (off for the first ' + (closeFirst === 1 ? 'layer' : closeFirst + ' layers') + ')';
    return { text: w + '.', swings: lo !== hi || (isFinite(oh) && oh > lo + 1e-9), lo: lo, hi: Math.max(hi, isFinite(oh) ? oh : hi) };
  }

  /**
   * What the card says before any test: ctx plus { cooling (keys), closeFirst, spool }. A list of { kind, text } - the order to run the
   * tests in, the fan's swing when it swings, the nozzle's material, a filled filament.
   */
  function advice(ctx) {
    var out = [];
    var cw = coolingWords(ctx.cooling, ctx.closeFirst || 0);
    if (cw && cw.swings) {
      out.push({ kind: 'cooling', text: cw.text + ' A part whose layers change size gets more or less fan from one layer to the next, and bonds more or less with it. ' +
        'If layers split at some heights and not others, run Cooling and save the most fan that still bonds: every layer, overhang and bridge is then held under it.' });
    } else if (cw) out.push({ kind: 'cooling', text: cw.text });
    if (hardened(ctx)) {
      out.push({ kind: 'nozzle', text: 'Hardened steel moves heat into the filament more slowly than the stock stainless nozzle. Most filaments want 5 - 15 °C more ' +
        'and melt less per second, so the Temperature tower starts 10 °C hotter, and Max flow is worth printing again. If the first layers fail, start with Temperature.' });
    }
    if (/glow|cf\b|carbon|wood|metal|marble|silk|matte/i.test(ctx.spool || '')) {
      out.push({ kind: 'spool', text: 'Filled filaments (glow, carbon fibre, wood, metal, silk, matte) are thicker in the melt than plain ones and often want a hotter, slower ' +
        'nozzle; glow and carbon fibre also wear out brass and stainless nozzles, which is why they get hardened steel. Treat it as its own filament: dial it in from Temperature.' });
    }
    out.push({ kind: 'order', text: 'Run the tests in order, saving each before the next. Each one is read with the earlier ones already in the rows: a flow ratio found ' +
      'at the wrong temperature, or past the hotend\'s max flow, will not hold.' });
    return out;
  }

  /**
   * WHAT IS GOING WRONG -> which test. The card's "What's going wrong?" choice: the tests to run (ids) and why, in a line.
   */
  var SYMPTOMS = [
    { id: 'bonding', label: 'Layers split or bond unevenly', tests: ['temp', 'fan'],
      text: 'Layer bonding is heat: the nozzle\'s temperature and how hard the fan cools each layer. Find the temperature first, then the most fan that still bonds.' },
    { id: 'firstlayer', label: 'The first layers fail', tests: ['temp', 'flow'],
      text: 'Wash the plate (dish soap and water) and check its bed temperature first. Then the nozzle\'s temperature, then the flow: the bottoms of the flow ratio squares are first layers too, so pick the one that is smooth and fully joined underneath as well as on top.' },
    { id: 'flowjumps', label: 'Flow changes do not act the same twice', tests: ['maxflow', 'flow'],
      text: 'Once a line asks for more filament than the hotend can melt, the flow ratio stops mattering: lines come out thin anyway, more so on fast, long moves. Find the max flow, then the flow ratio under it.' },
    { id: 'speed', label: 'Quality changes with speed', tests: ['maxflow', 'pa'],
      text: 'Every speed is held under the max flow, so the right max flow is what lets a print go fast cleanly. Pressure advance keeps corners and seams the same at every speed.' },
    { id: 'corners', label: 'Bulging corners or gaps after them', tests: ['pa'], text: 'That is pressure advance.' },
    { id: 'tops', label: 'Rough tops, or gaps between top lines', tests: ['flow'], text: 'That is the flow ratio, once the temperature and max flow are right.' },
    { id: 'strings', label: 'Strings and blobs', tests: ['temp'],
      text: 'Cooler strings less; find the coolest band that still bonds. Then retraction length and Z hop, under Printer and filament.' }
  ];

  /** One record store over a storage object (localStorage on the page; a plain object in a test). */
  var STORE_KEY = 'nso.calibration.v1';
  function makeStore(storage) {
    var read = function () {
      try { var t = storage && storage.getItem(STORE_KEY); var o = t ? JSON.parse(t) : {}; return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; }
    };
    var write = function (o) { try { if (storage) storage.setItem(STORE_KEY, JSON.stringify(o)); return true; } catch (e) { return false; } };
    return {
      all: read,
      get: function (ctx) { var o = read(); return o[recordKey(ctx)] || null; },
      /** Lays `patch` over the record (a null field is taken away), stamps it, and gives it back. */
      put: function (ctx, patch) {
        var o = read(), k = recordKey(ctx), rec = Object.assign({}, o[k] || {});
        Object.keys(patch || {}).forEach(function (f) { if (patch[f] == null) delete rec[f]; else rec[f] = patch[f]; });
        rec.updated = new Date().toISOString();
        o[k] = rec;
        write(o);
        return rec;
      },
      forget: function (ctx) { var o = read(); delete o[recordKey(ctx)]; write(o); },
      /** The spools a filament has records for on any printer (for the spool box's list). */
      spools: function (filament) {
        var seen = {};
        Object.keys(read()).forEach(function (k) { var p = k.split('|'); if (p[3] === filament && p[4]) seen[p[4]] = 1; });
        return Object.keys(seen).sort();
      }
    };
  }

  /** The row values a record puts on the card: { row id: value }, only for what it holds. */
  function recordRows(rec) {
    var out = {};
    if (!rec) return out;
    Object.keys(RECORD_ROWS).forEach(function (f) { if (rec[f] != null && isFinite(+rec[f])) out[RECORD_ROWS[f]] = +rec[f]; });
    return out;
  }

  var api = {
    TESTS: TESTS, SYMPTOMS: SYMPTOMS, RECORD_ROWS: RECORD_ROWS, STORE_KEY: STORE_KEY,
    test: function (id) { return TEST_BY_ID[id] || null; },
    box: box, ring: ring, cup: cup, tempTower: tempTower,
    recordKey: recordKey, recordWords: recordWords, recordRows: recordRows, coolingWords: coolingWords, advice: advice, makeStore: makeStore
  };

  // ===========================================================================
  // The card: the Calibrate section of the Print card (#print-sec-calibrate)
  // ===========================================================================

  if (typeof document === 'undefined' || !document.getElementById) return api;

  var $ = function (id) { return document.getElementById(id); };
  var storage = null;
  try { storage = root.localStorage; } catch (e) { storage = null; }
  var store = makeStore(storage);
  var MAT_KEY = 'nso.calibration.nozzle', SPOOL_KEY = 'nso.calibration.spool';
  var C = { pending: {}, symptom: '' };

  function prefs(key) { try { var t = storage && storage.getItem(key); var o = t ? JSON.parse(t) : {}; return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; } }
  function savePref(key, field, value) { var o = prefs(key); o[field] = value; try { if (storage) storage.setItem(key, JSON.stringify(o)); } catch (e) { /* private window */ } }

  function P() { return root.NSO_Print || null; }
  function printerId() { return typeof root.state !== 'undefined' && root.state ? root.state.plate : (typeof state !== 'undefined' && state ? state.plate : null); }   // eslint-disable-line no-undef
  function rowVal(id) { var el = $(id); return el ? el.value : ''; }

  /** The card's config (the printer template as the card has it), through app-print.js. */
  function config() { var pr = P(); return pr && pr.card && typeof pr.card.config === 'function' ? pr.card.config() : null; }

  /** The calibration context: what the card is set to now. */
  function context() {
    var pr = P(), cfg = config(), fil = rowVal('slice-set-filament') || 'profile', printer = printerId();
    var mat = prefs(MAT_KEY)[printer || '-'] || 'stainless';
    var spoolEl = $('cal-spool'), spool = spoolEl ? spoolEl.value : '';
    var base = pr && cfg ? pr.filamentBase(cfg, fil) : null;
    var settings = pr && pr.card && typeof pr.card.settings === 'function' ? pr.card.settings() : null;
    var ex = pr && cfg && settings && pr.plannerExtras ? safe(function () { return pr.plannerExtras(cfg, Object.assign({}, settings, { fanMax: null })); }) : null;
    var closeFirst = cfg ? num(Array.isArray(cfg.close_fan_the_first_x_layers) ? cfg.close_fan_the_first_x_layers[0] : cfg.close_fan_the_first_x_layers, 1) : 1;
    if (pr && cfg && fil !== 'profile') { var fk = pr.filamentKeys(cfg, fil); if (fk.close_fan_the_first_x_layers != null) closeFirst = num(fk.close_fan_the_first_x_layers, closeFirst); }
    var label = (pr && pr.FILAMENTS[fil] ? pr.FILAMENTS[fil].label : fil);
    return {
      printer: printer, printerLabel: pr && pr.profileFor(printer) ? pr.profileFor(printer).short : printer || 'no printer',
      nozzle: num(rowVal('slice-set-nozzle'), 0.4), nozzleMaterial: mat, filament: fil, filamentLabel: label, spool: spool,
      base: base, rows: settings, cooling: ex ? ex.cooling : null, closeFirst: closeFirst
    };
  }
  function safe(fn) { try { return fn(); } catch (e) { return null; } }

  function say(text, bad) {
    var el = $('cal-status');
    if (!el) return;
    el.textContent = text || '';
    el.hidden = !text;
    el.classList.toggle('is-bad', !!bad);
  }

  /** A row to a value, as a hand would set it (its change event runs: the card goes stale, its notes follow). */
  function setRow(id, value) {
    var el = $(id);
    if (!el) return;
    var v = value == null ? '' : String(value);
    if (el.type === 'checkbox') { if (el.checked === !!value) return; el.checked = !!value; }
    else { if (el.value === v) return; el.value = v; }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  var ROW_OF = { nozzleTemp: 'slice-set-nozzle-temp', tempStep: 'slice-set-temp-step', tempBand: 'slice-set-temp-band', flowTest: 'slice-set-flow-test',
                 paTest: 'slice-set-pa-test', fanTest: 'slice-set-fan-test', pa: 'slice-set-pa', fanMax: 'slice-set-fan-max' };

  /** The test's model onto the plate, as one Undo, and its rows set. */
  function putOnPlate(test) {
    var ctx = context();
    if (!ctx.printer || !P() || !P().profileFor(ctx.printer)) { say('Pick an A1 mini or P1S plate first: the tests are sliced for its printer.', true); return { ok: false }; }
    if (typeof THREE === 'undefined' || typeof addModelFromZUpGeometry !== 'function') { say('The tests need the viewport.', true); return { ok: false }; }   // eslint-disable-line no-undef
    var p = readParams(test, ctx), plan = test.plan(ctx, p);
    if (plan.refused) { say(plan.refused, true); return { ok: false, reason: plan.refused }; }
    var others = (state.placed || []).length;   // eslint-disable-line no-undef
    var ids = [], editBefore = state.editId, cutBefore = state.cutT;   // eslint-disable-line no-undef
    plan.pieces.forEach(function (pc) {
      var g = new THREE.BufferGeometry();   // eslint-disable-line no-undef
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pc.soup), 3));   // eslint-disable-line no-undef
      var id = addModelFromZUpGeometry(pc.name, g, { keepSelection: true, silent: true });   // eslint-disable-line no-undef
      if (id == null) return;
      var made = state.models.find(function (x) { return x && x.id === id; });   // eslint-disable-line no-undef
      /* the plate's display frame is Y up: a piece's plate Y is the display's -Z */
      if (made && typeof placeModelMovable === 'function') placeModelMovable(made, pc.at[0], -pc.at[1]);   // eslint-disable-line no-undef
      ids.push(id);
    });
    if (!ids.length) { say('The test piece came out empty - nothing added.', true); return { ok: false }; }
    if (typeof pushUndo === 'function') pushUndo({ type: 'addModels', ids: ids, editId: editBefore, cutT: cutBefore });   // eslint-disable-line no-undef
    ['renderModelList', 'updateOptimizeButton', 'updateEditSize', 'updateAdjustUI'].forEach(function (f) { if (typeof root[f] === 'function') safe(root[f]); });
    /* one test at a time: the other tests' rows off, this one's on; no supports (the bridges are the test) */
    Object.keys(plan.rows).forEach(function (k) { if (ROW_OF[k]) setRow(ROW_OF[k], plan.rows[k]); });
    setRow('sup-on', false);
    C.pending[test.id] = Object.assign({ at: Date.now() }, plan.pending || {});
    showBands(test, plan);
    say('Put on the plate: ' + plan.words + (others ? ' The plate already had ' + others + ' piece' + (others === 1 ? '' : 's') + ': they print with these settings too - take them off for a clean test.' : '') +
        ' Supports are off. Slice, print it, then enter what it shows under ' + test.title + '.', false);
    return { ok: true, ids: ids, plan: plan };
  }

  /** The test's own numbers, from its boxes (else its defaults for this filament). */
  function readParams(test, ctx) {
    var d = test.params(ctx);
    var g = function (k) { var el = $('cal-' + test.id + '-' + k); var v = el ? parseFloat(el.value) : NaN; return isFinite(v) ? v : d[k]; };
    return { start: g('start'), step: g('step'), bands: g('bands') };
  }

  function showBands(test, plan) {
    var el = $('cal-' + test.id + '-bands-list');
    if (!el) return;
    el.textContent = plan.bands.map(function (b) { return b.fromZ != null ? b.fromZ + '-' + b.toZ + ' mm: ' + b.label : b.label; }).join(' · ');
    el.hidden = false;
  }

  /** What the print said, saved for this printer, nozzle, filament and spool, and put in the rows. */
  function saveResult(test) {
    var ctx = context(), el = $('cal-' + test.id + '-result'), v = el ? parseFloat(el.value) : NaN;
    if (!isFinite(v)) { say('Enter what the ' + test.title.toLowerCase() + ' print showed first.', true); return { ok: false }; }
    var patch = test.result(ctx, v, C.pending[test.id]);
    var rec = store.put(ctx, patch);
    /* the test's own rows off again, the found values in */
    var off = {};
    if (test.id === 'temp') off.tempStep = 0;
    if (test.id === 'maxflow') off.flowTest = '';
    if (test.id === 'pa') off.paTest = '';
    if (test.id === 'fan') off.fanTest = '';
    Object.keys(off).forEach(function (k) { setRow(ROW_OF[k], off[k]); });
    applyRows(recordRows(patch));
    delete C.pending[test.id];
    render();
    say('Saved for ' + who(ctx) + ': ' + test.resultWords(patch) + '. ' + (rec ? 'This combination now prints with ' + recordWords(rec) + '.' : ''), false);
    return { ok: true, record: rec };
  }
  function applyRows(rows) { Object.keys(rows).forEach(function (id) { setRow(id, rows[id]); }); }

  function who(ctx) {
    return ctx.printerLabel + ', ' + ctx.nozzle + ' mm ' + (ctx.nozzleMaterial === 'hardened' ? 'hardened steel' : 'stainless') + ', ' + ctx.filamentLabel + (ctx.spool ? ' (' + ctx.spool + ')' : '');
  }

  /** app-print.js asks this when it fills the filament rows: the record's values for what the card is set to now (they win over the filament's own). */
  root.nsoCalibrationRows = function () { return recordRows(store.get(context())); };

  function render() {
    var ctx = context();
    var head = $('cal-for');
    if (head) head.textContent = 'For ' + who(ctx) + '.';
    var mat = $('cal-nozzle-material');
    if (mat && mat.value !== ctx.nozzleMaterial) mat.value = ctx.nozzleMaterial;
    var dl = $('cal-spools');
    if (dl) dl.innerHTML = store.spools(ctx.filament).map(function (s) { return '<option value="' + s.replace(/"/g, '&quot;') + '"></option>'; }).join('');
    var rec = store.get(ctx), line = $('cal-record');
    if (line) line.textContent = rec ? 'Dialed in: ' + recordWords(rec) + '.' : 'Nothing dialed in yet for this combination: the rows are the filament\'s own.';
    ['cal-use', 'cal-forget'].forEach(function (id) { var b = $(id); if (b) b.disabled = !rec; });
    var adv = $('cal-advice');
    if (adv) {
      adv.innerHTML = '';
      advice(ctx).forEach(function (a) { var p = document.createElement('p'); p.className = 'slice-settings-note cal-advice-' + a.kind; p.textContent = a.text; adv.appendChild(p); });
    }
    var sy = SYMPTOMS.filter(function (s) { return s.id === C.symptom; })[0], why = $('cal-symptom-why');
    if (why) { why.textContent = sy ? sy.text + ' Run: ' + sy.tests.map(function (id) { return TEST_BY_ID[id].title; }).join(', then ') + '.' : ''; why.hidden = !sy; }
    TESTS.forEach(function (t, i) {
      var sec = $('cal-test-' + t.id);
      if (!sec) return;
      sec.classList.toggle('is-suggested', !!(sy && sy.tests.indexOf(t.id) >= 0));
      var d = t.params(ctx);
      ['start', 'step', 'bands'].forEach(function (k) { var el = $('cal-' + t.id + '-' + k); if (el && el.dataset.touched !== '1') el.value = String(d[k]); });
      var done = $('cal-' + t.id + '-done');
      if (done) {
        var r = rec ? t.result && Object.keys(t.result(ctx, 0, null)).filter(function (f) { return rec[f] != null; }) : [];
        done.textContent = r && r.length ? 'Saved: ' + t.resultWords(rec) : '';
        done.hidden = !(r && r.length);
      }
      var n = $('cal-' + t.id + '-n');
      if (n) n.textContent = String(i + 1);
    });
  }

  function mount() {
    var sec = $('print-sec-calibrate');
    if (!sec) return;
    /* the spool box: remembered per filament */
    var spool = $('cal-spool');
    var spoolFor = function () { var f = rowVal('slice-set-filament') || 'profile'; return prefs(SPOOL_KEY)[f] || ''; };
    if (spool) {
      spool.value = spoolFor();
      spool.addEventListener('change', function () { savePref(SPOOL_KEY, rowVal('slice-set-filament') || 'profile', spool.value.trim()); render(); offerRecord(); });
    }
    var mat = $('cal-nozzle-material');
    if (mat) mat.addEventListener('change', function () { savePref(MAT_KEY, printerId() || '-', mat.value); render(); offerRecord(); });
    var sym = $('cal-symptom');
    if (sym) {
      sym.innerHTML = '<option value="">Pick one…</option>' + SYMPTOMS.map(function (s) { return '<option value="' + s.id + '">' + s.label + '</option>'; }).join('');
      sym.addEventListener('change', function () { C.symptom = sym.value; render(); });
    }
    TESTS.forEach(function (t) {
      var put = $('cal-' + t.id + '-put'), save = $('cal-' + t.id + '-save');
      if (put) put.addEventListener('click', function () { putOnPlate(t); });
      if (save) save.addEventListener('click', function () { saveResult(t); });
      ['start', 'step', 'bands'].forEach(function (k) { var el = $('cal-' + t.id + '-' + k); if (el) el.addEventListener('change', function () { el.dataset.touched = '1'; }); });
    });
    var use = $('cal-use');
    if (use) use.addEventListener('click', function () { var rec = store.get(context()); if (rec) { applyRows(recordRows(rec)); say('The rows now hold ' + recordWords(rec) + '.', false); } });
    var forget = $('cal-forget');
    if (forget) forget.addEventListener('click', function () {
      var ctx = context();
      if (typeof confirm === 'function' && !confirm('Forget what was dialed in for ' + who(ctx) + '?')) return;
      store.forget(ctx); render(); say('Forgotten. The rows keep what they hold; Profile values puts the filament\'s own back.', false);
    });
    var done = $('cal-done');
    if (done) done.addEventListener('click', function () { Object.keys(TEST_ROWS).forEach(function (k) { setRow(ROW_OF[k], TEST_ROWS[k]); }); say('Test rows off: the next Slice prints normally.', false); });
    /* what the card is set to: the printer, its nozzle, the filament - the section follows */
    ['slice-set-filament', 'slice-set-nozzle', 'plate-select', 'print-printer'].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener('change', function () { if (id === 'slice-set-filament' && spool) spool.value = spoolFor(); setTimeout(render, 0); });
    });
    sec.addEventListener('toggle', function () { if (sec.open) render(); });
    render();
  }

  /** The spool or the nozzle changed: the record for the new combination goes into the rows (app-print.js does it when the filament changes). */
  function offerRecord() {
    var rec = store.get(context());
    if (rec) { applyRows(recordRows(rec)); say('Dialed in for ' + who(context()) + ': ' + recordWords(rec) + '. The rows hold it.', false); }
  }

  api.card = { context: context, putOnPlate: function (id) { return putOnPlate(TEST_BY_ID[id]); }, saveResult: function (id) { return saveResult(TEST_BY_ID[id]); }, render: render, store: store };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();

  return api;
});
