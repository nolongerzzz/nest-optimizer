// ===================== Stack: the same plate again, on top of itself ==========
// The headless half of Optimize's Stack (app-nest.js is the card). No DOM, no Three.js, no
// app state: runs under node for tools/nso_stack_test.js and as a classic script in the page.
//
// WHAT IT DOES
// A flat part uses a few millimetres of a 180 mm tall build. Stack prints the nested plate
// again over itself, as many times as asked (or as fit), with a break-away SEPARATOR between:
//
//      piece, tier 2        its first layer prints as a bridge over the separator
//      air                  the top gap       (the card's Z gap, or the Print card's Top Z distance)
//      separator            LAYERS layers: support, then interface - a support piece of its own
//      air                  the bottom gap    (the same, or its Bottom Z distance)
//      piece, tier 1        its solid top surface
//
// The separator is the support interface the Supports card's trees carry, laid straight on the
// piece below: the slicer types a support piece's layers itself (nso_slicer.js columnRule).
//
// THE GAP IS WHAT WAS ASKED FOR. The break point differs by filament, in steps finer than a layer. So
// only the tiers stand on whole layers; the separator between them prints on layers of its own (the
// slicer's ob.slabLayers), its bottom and top exactly the gap from the pieces.
//
// WHAT CAN BE STACKED. A tier stands on the one below it, so the piece's flat underside has to lie
// over its flat top (within HOLD_MM, which a line bridges). A box, a star, a tile can. A dome or an
// open cup cannot: the next one would start in the air. Those are refused by name, never guessed at.
//
// SEPARATORS ARE SHARED. Pieces of one height standing closer than 2 x JOIN_MM get one sheet between
// them, so the sheet lifts off as one and the small pieces of a tier hold each other.
//
// Frame: Z up, millimetres, a soup of triangles (x, y, z per corner) where the piece stands.

(function (root) {
  'use strict';

  var LAYERS = 3;        // layers of separator: 1 support + 2 interface
  var INTERFACE = 2;
  var SHEET_MIN = 0.15;  // the thinnest layer of it, mm
  var GAP_MIN = 0.05, GAP_MAX = 1;
  var FLAT_MM = 0.05;    // a face this close to the piece's top (or bottom) is its top (or bottom)
  var HOLD_MM = 1.5;     // how far past the top below it an underside may reach
  var JOIN_MM = 1.0;     // half the widest gap one sheet spans
  var AIR_MAX = 0.02;    // the share of an underside that may hang over nothing
  var MIN_MM2 = 20;      // a smaller underside is a point to stand on, not a face

  function bounds(soup) {
    var b = { x0: Infinity, y0: Infinity, z0: Infinity, x1: -Infinity, y1: -Infinity, z1: -Infinity };
    for (var i = 0; i < soup.length; i += 3) {
      if (soup[i] < b.x0) b.x0 = soup[i]; if (soup[i] > b.x1) b.x1 = soup[i];
      if (soup[i + 1] < b.y0) b.y0 = soup[i + 1]; if (soup[i + 1] > b.y1) b.y1 = soup[i + 1];
      if (soup[i + 2] < b.z0) b.z0 = soup[i + 2]; if (soup[i + 2] > b.z1) b.z1 = soup[i + 2];
    }
    return b;
  }

  /* One seam, from the printed top below to the next tier's underside: `seam` whole layers of the print, so every tier starts
     on a layer, and in it the two gaps exactly as asked with the separator filling the rest in LAYERS layers of its own. As few
     layers as leave the separator's at least SHEET_MIN mm thick. */
  function recipe(o) {
    var h = o.layerMm > 0 ? o.layerMm : 0.2, first = o.firstLayerMm > 0 ? o.firstLayerMm : h;
    function gap(g) { return g == null || !isFinite(g) ? 0.2 : Math.max(GAP_MIN, Math.min(GAP_MAX, +g)); }
    var t = gap(o.topGapMm), b = gap(o.bottomGapMm), seam = Math.ceil((t + b + LAYERS * SHEET_MIN) / h - 1e-6);
    return { h: h, first: first, top: t, bottom: b, seam: seam, sheetLayer: (seam * h - t - b) / LAYERS };
  }
  function r6(v) { return Math.round(v * 1e6) / 1e6; }

  /**
   * Where the tiers of a piece `height` tall stand: { count, step, separators: [{ z0, z1 }], tiers: [z, ...] }
   * (tiers[0] is 0, the bed). `want` copies high, or 0 for as many as fit under `maxZ`.
   */
  function levels(height, want, maxZ, o) {
    var R = recipe(o), z = 0, out = { tiers: [0], separators: [], count: 1, step: 0 };
    for (var guard = 0; guard < 2000 && (!want || out.count < want); guard++) {
      // the top as it PRINTS: the last layer whose middle is in the piece (a tie, or a hair over it, counts as printed: never less than the gap)
      var n = Math.max(0, Math.floor((z + height - R.first) / R.h + 0.5 + 0.02)), top = R.first + n * R.h, next = r6(top + R.seam * R.h);
      if (next + height > maxZ + 1e-6) break;
      out.separators.push({ z0: r6(top + R.bottom), z1: r6(next - R.top) });
      out.tiers.push(next);
      out.count++;
      if (!out.step) out.step = next;
      z = next;
    }
    return out;
  }

  /* The outline of the triangles lying within FLAT_MM of height z. */
  function faceAt(CS, soup, z) {
    var polys = [];
    for (var i = 0; i + 8 < soup.length; i += 9) {
      if (Math.abs(soup[i + 2] - z) > FLAT_MM || Math.abs(soup[i + 5] - z) > FLAT_MM || Math.abs(soup[i + 8] - z) > FLAT_MM) continue;
      var a = [soup[i], soup[i + 1]], b = [soup[i + 3], soup[i + 4]], c = [soup[i + 6], soup[i + 7]];
      var s = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(s) < 1e-9) continue;
      polys.push(s > 0 ? [a, b, c] : [a, c, b]);
    }
    if (!polys.length) return null;
    // a curved outline comes in facets far finer than a line: thinned to 0.02 mm, or the offsets below take seconds a plate
    var raw = new CS(polys, 'Positive'), cs = raw.simplify(0.02);
    raw.delete();
    return cs;
  }
  /* The piece's shadow on the bed. */
  function shadow(CS, soup) {
    var polys = [];
    for (var i = 0; i + 8 < soup.length; i += 9) {
      var a = [soup[i], soup[i + 1]], b = [soup[i + 3], soup[i + 4]], c = [soup[i + 6], soup[i + 7]];
      var s = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (s > 1e-9) polys.push([a, b, c]);
    }
    return new CS(polys, 'Positive');
  }

  /**
   * plan(wasm, pieces, opts)
   *   pieces [{ key, name, soup }]   the nested plate, each piece where it stands (Z up, on the bed)
   *   opts   { tiers (0: as many as fit), maxZ, layerMm, firstLayerMm, topGapMm, bottomGapMm }
   * -> { tiers: [{ key, z }]              a copy of piece `key`, its underside at z
   *      separators: [{ soup, z0, z1, keys, level }]   one support piece each; keys: the pieces standing on it
   *      refused: [{ key, name, why }]    stays one high
   *      counts: { key: n }, topZ }
   */
  function plan(wasm, pieces, opts) {
    var CS = wasm.CrossSection, arena = [], out = { tiers: [], separators: [], refused: [], counts: {}, topZ: 0 };
    function keep(x) { if (x) arena.push(x); return x; }
    try {
      var good = [], all = [];
      pieces.forEach(function (p) {
        var b = bounds(p.soup), H = b.z1 - b.z0, why = null;
        out.counts[p.key] = 1;
        out.topZ = Math.max(out.topZ, H);
        var it = { p: p, H: H, foot: null };
        all.push(it);
        var lv = levels(H, opts.tiers || 0, opts.maxZ, opts);
        if (lv.count < 2) why = 'two of them are taller than the ' + Math.round(opts.maxZ) + ' mm build';
        else {
          var T = keep(faceAt(CS, p.soup, b.z1)), B = keep(faceAt(CS, p.soup, b.z0));
          var aB = B ? B.area() : 0;
          if (aB < MIN_MM2) why = 'its underside is not flat';
          else if (!T) why = 'its top is not flat';
          else {
            var reach = keep(T.offset(HOLD_MM, 'Round', 2, 24));
            var air = keep(B.subtract(reach)).area();
            if (air > AIR_MAX * aB) why = Math.round(100 * air / aB) + '% of its underside would hang over nothing (its top is not a flat face that size)';
            else it.pad = keep(B.intersect(reach));
          }
        }
        if (why) { out.refused.push({ key: p.key, name: p.name, why: why }); return; }
        it.lv = lv;
        good.push(it);
        out.counts[p.key] = lv.count;
        lv.tiers.slice(1).forEach(function (z) { out.tiers.push({ key: p.key, z: z }); out.topZ = Math.max(out.topZ, z + H); });
      });
      // pieces whose tiers stand at the same heights share their sheets
      var groups = {};
      good.forEach(function (it) { var k = it.lv.tiers.join(','); (groups[k] = groups[k] || []).push(it); });
      Object.keys(groups).forEach(function (k) {
        var g = groups[k];
        var U = keep(CS.union(g.map(function (it) { return it.pad; })));
        var sheet = keep(keep(U.offset(JOIN_MM, 'Round', 2, 24)).offset(-JOIN_MM, 'Round', 2, 24));
        sheet = keep(sheet.add(U));
        // never through a piece of another height standing between them
        var others = all.filter(function (it) { return g.indexOf(it) < 0; });
        if (others.length) {
          var O = keep(CS.union(others.map(function (it) { return keep(shadow(CS, it.p.soup)); })));
          sheet = keep(keep(sheet.subtract(keep(O.offset(0.6, 'Round', 2, 24)))).add(U));
        }
        sheet = keep(sheet.simplify(0.01));
        g[0].lv.separators.forEach(function (s, i) {
          var M = sheet.extrude(s.z1 - s.z0), mesh = M.getMesh(), np = mesh.numProp, soup = new Float32Array(mesh.triVerts.length * 3);
          for (var t = 0; t < mesh.triVerts.length; t++) {
            var v = mesh.triVerts[t] * np;
            soup[t * 3] = mesh.vertProperties[v]; soup[t * 3 + 1] = mesh.vertProperties[v + 1]; soup[t * 3 + 2] = mesh.vertProperties[v + 2] + s.z0;
          }
          M.delete();
          out.separators.push({ soup: soup, z0: s.z0, z1: s.z1, level: i + 1, keys: g.map(function (it) { return it.p.key; }), areaMm2: sheet.area() });
        });
      });
      return out;
    } finally {
      arena.forEach(function (x) { try { x.delete(); } catch (e) { /* freed */ } });
    }
  }

  var api = { plan: plan, levels: levels, recipe: recipe, bounds: bounds, LAYERS: LAYERS, INTERFACE: INTERFACE, GAP_MIN: GAP_MIN, GAP_MAX: GAP_MAX };
  root.NSO_Stack = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : this);
