// ===================== Nest: as many pieces on the plate as will print ==========
// The headless half of Optimize (app-nest.js is the card). No DOM, no Three.js, no app
// state: the same file runs under node for tools/nso_nest_test.js and as a classic script
// in the browser.
//
// WHAT IT DOES
// Optimize used to pack bounding boxes on a guillotine: a star took the room of the square
// around it and could only turn by 0, 90 or 45 degrees. This nests the pieces by what they
// really stand on - each piece's footprint on the bed, the shadow of every triangle - at
// any heading, so a star's points go between its neighbours' points, a small piece drops
// into the hole a big one left, and the plate's edge is used to the margin asked for.
//
// HOW (a raster nester)
//   - Every piece's footprint is drawn once, fine (half the working cell), in its own frame.
//   - For each heading it is turned and sampled onto the working grid (default 0.1 mm), and
//     grown by the gap (a disk, so the gap is a true distance, not a box). The un-grown copy
//     is what lands on the plate; the grown one is what is tested against it. Two pieces are
//     then at least the gap apart (to within a cell) wherever they face each other.
//   - The plate is a bitset, one bit a cell. A test runs along the piece's rows; where one
//     hits something it says how far to the right the next try can start (past the cell it
//     hit), so a scan along a row jumps from gap to gap instead of cell to cell.
//   - A piece goes where it is LOWEST (the bottom-left rule, by its centre or its top edge -
//     a choice the starts vary), over every heading tried. The plate only ever fills, so a
//     row a heading could not use stays unusable: each (shape, heading) remembers where it
//     last found room and starts there next time.
//   - Many starts (different headings, rules, which way the plate fills, an order shuffle);
//     the best plate wins: everything asked for placed, then most of the bed covered, then
//     most pieces, then the most compact.
//   - A piece with turn symmetry (a star turns into itself every 72 degrees) is only tried
//     over its own period, so the headings go further for the same work.
//
// THE CALL
//   var job = NSO_Nest.create({
//     plate:  { w: 180, d: 180 },        mm; the bed is centred on 0 (x across, z deep)
//     margin: 0.5,                       mm kept clear of the bed's edge
//     gap:    1.0,                       mm between pieces
//     res:    0.1,                       mm a cell (0.1 .. 0.5)
//     shapes: [{ key, tris }],           tris: Float32Array/Array of 2-D triangles in the
//                                        piece's own frame about its origin: x0,z0,x1,z1,x2,z2,...
//     items:  [{ id, shape }],           pieces that MUST go on (the plate as it is)
//     fill:   [shapeKey, ...] | null,    shapes to add copies of while any fits (biggest first)
//     blockers: [tris, ...],             world 2-D triangles nothing may cover (locked pieces)
//     budgetMs: 2500                     time for the starts (at least one always runs)
//   });
//   while (!job.done) job.step();        one start per step (a caller can yield between)
//   var r = job.result();
//   r.placements  [{ id (null for a fill copy), shape, x, z, rotY }]  rotY: Three.js yaw (rad)
//                 to ADD to the piece; x, z: where its origin goes
//   r.unplaced    [id, ...]              items that found no room
//   r.counts      { shapeKey: n }        on the plate, by shape
//   r.fill        fraction of the bed's area the pieces cover
//   r.minGap      the smallest gap between two pieces as the grid measured it (mm)
//
// Rotation convention: Three.js Y-up, a yaw of a about +Y takes (x, z) to
// (x cos a + z sin a, -x sin a + z cos a). The Optimize card adds rotY to the piece's yaw.

(function (root) {
  'use strict';

  var TAU = Math.PI * 2;
  var headingSeq = 0;

  // ------------------------------------------------------------------ footprint
  /* The footprint drawn fine: every triangle's cells (by centre) on a grid of `res0`. */
  function silhouette(tris, res0) {
    var n = tris.length, i;
    var minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
    for (i = 0; i < n; i += 2) {
      var x = tris[i], z = tris[i + 1];
      if (x < minx) minx = x; if (x > maxx) maxx = x;
      if (z < minz) minz = z; if (z > maxz) maxz = z;
    }
    if (!(maxx > minx) || !(maxz > minz)) return null;
    var x0 = minx - res0, z0 = minz - res0;
    var w = Math.ceil((maxx - minx) / res0) + 3, h = Math.ceil((maxz - minz) / res0) + 3;
    var bits = new Uint8Array(w * h);
    for (i = 0; i + 5 < n; i += 6) {
      fillTri(bits, w, h, x0, z0, res0,
        tris[i], tris[i + 1], tris[i + 2], tris[i + 3], tris[i + 4], tris[i + 5]);
    }
    var area = 0, sx = 0, sz = 0, rmax = 0;
    for (var r = 0; r < h; r++) {
      for (var c = 0; c < w; c++) {
        if (!bits[r * w + c]) continue;
        area++;
        var cx = x0 + (c + 0.5) * res0, cz = z0 + (r + 0.5) * res0;
        sx += cx; sz += cz;
      }
    }
    if (!area) return null;
    var gx = sx / area, gz = sz / area;
    for (r = 0; r < h; r++) {
      for (c = 0; c < w; c++) {
        if (!bits[r * w + c]) continue;
        var dx = x0 + (c + 0.5) * res0 - gx, dz = z0 + (r + 0.5) * res0 - gz;
        var d2 = dx * dx + dz * dz;
        if (d2 > rmax) rmax = d2;
      }
    }
    return {
      bits: bits, w: w, h: h, x0: x0, z0: z0, res0: res0,
      area: area * res0 * res0, gx: gx, gz: gz, rmax: Math.sqrt(rmax) + res0,
      minx: minx, maxx: maxx, minz: minz, maxz: maxz
    };
  }

  /* Cells whose centre is inside the triangle (either winding). */
  function fillTri(bits, w, h, x0, z0, res, ax, az, bx, bz, cx, cz) {
    var area2 = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    if (Math.abs(area2) < 1e-12) return;
    var zlo = Math.min(az, bz, cz), zhi = Math.max(az, bz, cz);
    var r0 = Math.max(0, Math.ceil((zlo - z0) / res - 0.5));
    var r1 = Math.min(h - 1, Math.floor((zhi - z0) / res - 0.5));
    var ex = [ax, bx, cx], ez = [az, bz, cz];
    for (var r = r0; r <= r1; r++) {
      var zc = z0 + (r + 0.5) * res;
      var lo = Infinity, hi = -Infinity;
      for (var e = 0; e < 3; e++) {
        var px = ex[e], pz = ez[e], qx = ex[(e + 1) % 3], qz = ez[(e + 1) % 3];
        if ((pz <= zc && qz > zc) || (qz <= zc && pz > zc)) {
          var t = (zc - pz) / (qz - pz);
          var xi = px + t * (qx - px);
          if (xi < lo) lo = xi;
          if (xi > hi) hi = xi;
        }
      }
      if (!(hi >= lo)) continue;
      var c0 = Math.max(0, Math.ceil((lo - x0) / res - 0.5));
      var c1 = Math.min(w - 1, Math.floor((hi - x0) / res - 0.5));
      var base = r * w;
      for (var c = c0; c <= c1; c++) bits[base + c] = 1;
    }
  }

  function silAt(sil, x, z) {
    var c = Math.floor((x - sil.x0) / sil.res0), r = Math.floor((z - sil.z0) / sil.res0);
    if (c < 0 || r < 0 || c >= sil.w || r >= sil.h) return 0;
    return sil.bits[r * sil.w + c];
  }

  /* Turn symmetry: the largest k (2..8) for which the footprint turned by 360/k about its
     centroid covers itself (IoU). 1 when none. */
  function turnSymmetry(sil) {
    var best = 1;
    for (var k = 8; k >= 2; k--) {
      var a = TAU / k, ca = Math.cos(a), sa = Math.sin(a);
      var inter = 0, uni = 0;
      for (var r = 0; r < sil.h; r += 2) {
        for (var c = 0; c < sil.w; c += 2) {
          var x = sil.x0 + (c + 0.5) * sil.res0 - sil.gx, z = sil.z0 + (r + 0.5) * sil.res0 - sil.gz;
          var p = sil.bits[r * sil.w + c];
          var q = silAt(sil, sil.gx + x * ca - z * sa, sil.gz + x * sa + z * ca);
          if (p || q) uni++;
          if (p && q) inter++;
        }
      }
      if (uni && inter / uni > 0.97) { best = k; break; }
    }
    return best;
  }

  /* Three.js yaw: (x, z) -> (x cos a + z sin a, -x sin a + z cos a). */
  function rot(x, z, a) {
    var c = Math.cos(a), s = Math.sin(a);
    return [x * c + z * s, -x * s + z * c];
  }

  function polar(sil) {
    var s = 0;
    for (var r = 0; r < sil.h; r++) for (var c = 0; c < sil.w; c++) {
      if (!sil.bits[r * sil.w + c]) continue;
      var dx = sil.x0 + (c + 0.5) * sil.res0 - sil.gx, dz = sil.z0 + (r + 0.5) * sil.res0 - sil.gz;
      s += dx * dx + dz * dz;
    }
    return s * sil.res0 * sil.res0;
  }

  /* The turn `delta` that takes footprint A onto footprint B (about their centroids):
     B = yaw(A, delta). Searched over A's period at 1 degree, then to 0.1. */
  function matchTurn(A, B, sym) {
    var period = TAU / sym;
    var ptsB = [], ptsA = [];
    var stride = Math.max(1, Math.round(Math.sqrt(A.w * A.h / 6000)));
    for (var r = 0; r < B.h; r += stride) for (var c = 0; c < B.w; c += stride) {
      if (B.bits[r * B.w + c]) ptsB.push(B.x0 + (c + 0.5) * B.res0 - B.gx, B.z0 + (r + 0.5) * B.res0 - B.gz);
    }
    for (r = 0; r < A.h; r += stride) for (c = 0; c < A.w; c += stride) {
      if (A.bits[r * A.w + c]) ptsA.push(A.x0 + (c + 0.5) * A.res0 - A.gx, A.z0 + (r + 0.5) * A.res0 - A.gz);
    }
    function score(d) {
      var hit = 0, i, p;
      for (i = 0; i < ptsB.length; i += 2) { p = rot(ptsB[i], ptsB[i + 1], -d); if (silAt(A, p[0] + A.gx, p[1] + A.gz)) hit++; }
      var hb = hit / (ptsB.length / 2);
      hit = 0;
      for (i = 0; i < ptsA.length; i += 2) { p = rot(ptsA[i], ptsA[i + 1], d); if (silAt(B, p[0] + B.gx, p[1] + B.gz)) hit++; }
      return Math.min(hb, hit / (ptsA.length / 2));
    }
    var best = -1, bd = 0, step = Math.PI / 180;
    for (var d = 0; d < period; d += step) { var s = score(d); if (s > best) { best = s; bd = d; } }
    var lo = bd - step, hi = bd + step;
    for (d = lo; d <= hi; d += step / 10) { s = score(d); if (s > best) { best = s; bd = d; } }
    return { delta: bd, score: best };
  }

  // ------------------------------------------------------------------ one heading
  /* The footprint at yaw `a`, on the working grid (cell `res`), as row runs: `land` is the
     footprint itself (what is stamped on the plate), `test` the footprint grown by `grow`
     cells (what must find the plate empty). Both share one frame: cell (0,0) is the
     bitmap's corner, and the piece's origin sits at (ox, oz) cells from it. */
  function heading(sil, a, res, grow) {
    var ca = Math.cos(a), sa = Math.sin(a);
    // the fine bitmap's corners, turned, bound the turned footprint
    var xs = [sil.minx, sil.maxx], zs = [sil.minz, sil.maxz];
    var umin = Infinity, umax = -Infinity, vmin = Infinity, vmax = -Infinity;
    for (var i = 0; i < 2; i++) {
      for (var j = 0; j < 2; j++) {
        var u = xs[i] * ca + zs[j] * sa, v = -xs[i] * sa + zs[j] * ca;
        if (u < umin) umin = u; if (u > umax) umax = u;
        if (v < vmin) vmin = v; if (v > vmax) vmax = v;
      }
    }
    var D = Math.ceil(grow) + 1;
    var u0 = Math.floor(umin / res) - D, v0 = Math.floor(vmin / res) - D;
    var w = Math.ceil(umax / res) - u0 + D + 1, h = Math.ceil(vmax / res) - v0 + D + 1;
    var bits = new Uint8Array(w * h);
    var cells = 0, sr = 0, sc = 0, rlo = h, rhi = -1, clo = w, chi = -1;
    for (var r = D; r < h - D; r++) {
      var vv = (v0 + r + 0.5) * res;
      for (var c = D; c < w - D; c++) {
        var uu = (u0 + c + 0.5) * res;
        // back to the piece's own frame: (x, z) = R(-a) (u, v)
        var x = uu * ca - vv * sa, z = uu * sa + vv * ca;
        if (silAt(sil, x, z)) {
          bits[r * w + c] = 1;
          cells++; sr += r; sc += c;
          if (r < rlo) rlo = r; if (r > rhi) rhi = r;
          if (c < clo) clo = c; if (c > chi) chi = c;
        }
      }
    }
    if (!cells) return null;
    var land = runsOf(bits, w, h);
    var test = grownRuns(land, w, h, grow);
    // trim the test frame to its own rows (land rows lie inside them)
    var t0 = 0, t1 = h - 1;
    while (t0 < h && !test[t0].length) t0++;
    while (t1 > t0 && !test[t1].length) t1--;
    var c0 = Infinity, c1 = -Infinity;
    for (r = t0; r <= t1; r++) {
      var rr = test[r];
      if (rr.length) { if (rr[0] < c0) c0 = rr[0]; if (rr[rr.length - 1] > c1) c1 = rr[rr.length - 1]; }
    }
    var out = { land: [], test: [], w: c1 - c0 + 1, h: t1 - t0 + 1 };
    for (r = t0; r <= t1; r++) {
      out.test.push(shift(test[r], -c0));
      out.land.push(shift(land[r], -c0));
    }
    out.ox = -u0 - c0;           // the origin, in cells from the trimmed corner
    out.oz = -v0 - t0;
    out.cy = sr / cells - t0 + 0.5;  // centroid row of the footprint, in the trimmed frame
    out.cx = sc / cells - c0 + 0.5;
    out.top = rhi - t0 + 1;          // the footprint's own far edge / near edge, in rows
    out.bottom = rlo - t0;
    out.cells = cells;
    out.a = a;
    // test rows ordered for the collision check: widest first finds a hit soonest
    var order = [];
    for (r = 0; r < out.h; r++) if (out.test[r].length) order.push(r);
    order.sort(function (p, q) { return span(out.test[q]) - span(out.test[p]); });
    out.order = Int32Array.from(order);
    out.lastHit = -1;
    out.uid = ++headingSeq;
    return out;
  }

  function span(runs) { var s = 0; for (var i = 0; i < runs.length; i += 2) s += runs[i + 1] - runs[i] + 1; return s; }
  function shift(runs, d) { var o = new Int32Array(runs.length); for (var i = 0; i < runs.length; i++) o[i] = runs[i] + d; return o; }

  function runsOf(bits, w, h) {
    var rows = [];
    for (var r = 0; r < h; r++) {
      var row = [], c = 0, base = r * w;
      while (c < w) {
        if (bits[base + c]) {
          var s = c;
          while (c < w && bits[base + c]) c++;
          row.push(s, c - 1);
        } else c++;
      }
      rows.push(row);
    }
    return rows;
  }

  /* Rows of runs grown by a disk of `rad` cells (centre to centre). */
  function grownRuns(rows, w, h, rad) {
    var R = Math.floor(rad);
    var acc = [];
    for (var r = 0; r < h; r++) acc.push([]);
    for (r = 0; r < h; r++) {
      var row = rows[r];
      if (!row.length) continue;
      for (var dy = -R; dy <= R; dy++) {
        var rr = r + dy;
        if (rr < 0 || rr >= h) continue;
        var hw = Math.floor(Math.sqrt(Math.max(0, rad * rad - dy * dy)));
        for (var i = 0; i < row.length; i += 2) acc[rr].push(Math.max(0, row[i] - hw), Math.min(w - 1, row[i + 1] + hw));
      }
    }
    for (r = 0; r < h; r++) acc[r] = mergeRuns(acc[r]);
    return acc;
  }

  function mergeRuns(flat) {
    if (flat.length <= 2) return flat;
    var pairs = [];
    for (var i = 0; i < flat.length; i += 2) pairs.push([flat[i], flat[i + 1]]);
    pairs.sort(function (a, b) { return a[0] - b[0]; });
    var out = [pairs[0][0], pairs[0][1]];
    for (i = 1; i < pairs.length; i++) {
      var last = out.length - 1;
      if (pairs[i][0] <= out[last] + 1) { if (pairs[i][1] > out[last]) out[last] = pairs[i][1]; }
      else out.push(pairs[i][0], pairs[i][1]);
    }
    return out;
  }

  // ------------------------------------------------------------------ the plate
  function Grid(cols, rows) {
    this.cols = cols; this.rows = rows;
    this.wpr = (cols + 31) >>> 5;
    this.bits = new Uint32Array(this.wpr * rows);
  }
  /* Highest set column in [c0, c1] of row r, or -1. */
  Grid.prototype.highest = function (r, c0, c1) {
    var base = r * this.wpr, bits = this.bits;
    var w0 = c0 >>> 5, w1 = c1 >>> 5;
    for (var wi = w1; wi >= w0; wi--) {
      var word = bits[base + wi];
      if (!word) continue;
      if (wi === w1) { var hb = c1 & 31; if (hb < 31) word &= (((1 << (hb + 1)) >>> 0) - 1); }
      if (wi === w0) word &= ~(((1 << (c0 & 31)) >>> 0) - 1);
      word >>>= 0;
      if (word) return (wi << 5) + 31 - Math.clz32(word);
    }
    return -1;
  };
  Grid.prototype.setRun = function (r, c0, c1) {
    if (r < 0 || r >= this.rows) return;
    if (c0 < 0) c0 = 0; if (c1 >= this.cols) c1 = this.cols - 1;
    if (c1 < c0) return;
    var base = r * this.wpr;
    for (var c = c0; c <= c1;) {
      var wi = c >>> 5, b = c & 31;
      var n = Math.min(32 - b, c1 - c + 1);
      var mask = n === 32 ? 0xffffffff : ((((1 << n) >>> 0) - 1) << b) >>> 0;
      this.bits[base + wi] |= mask;
      c += n;
    }
  };
  Grid.prototype.copy = function () {
    var g = new Grid(this.cols, this.rows);
    g.bits.set(this.bits);
    return g;
  };
  Grid.prototype.get = function (r, c) {
    return (this.bits[r * this.wpr + (c >>> 5)] >>> (c & 31)) & 1;
  };

  /* -1 when heading `hd` fits with its corner at (X, Y); else the next X worth trying. */
  function collide(grid, hd, X, Y) {
    var order = hd.order, test = hd.test;
    // the row that stopped the last try first: neighbouring tries tend to stop on it again
    var j0 = hd.lastHit, runs, r, i, hb;
    if (j0 >= 0) {
      runs = test[j0]; r = Y + j0;
      for (i = 0; i < runs.length; i += 2) {
        hb = grid.highest(r, X + runs[i], X + runs[i + 1]);
        if (hb >= 0) return hb - runs[i] + 1;
      }
    }
    for (var k = 0; k < order.length; k++) {
      var j = order[k];
      if (j === j0) continue;
      runs = test[j]; r = Y + j;
      for (i = 0; i < runs.length; i += 2) {
        hb = grid.highest(r, X + runs[i], X + runs[i + 1]);
        if (hb >= 0) { hd.lastHit = j; return hb - runs[i] + 1; }
      }
    }
    return -1;
  }

  function stamp(grid, hd, X, Y) {
    for (var j = 0; j < hd.land.length; j++) {
      var runs = hd.land[j];
      for (var i = 0; i < runs.length; i += 2) grid.setRun(Y + j, X + runs[i], X + runs[i + 1]);
    }
  }

  // ------------------------------------------------------------------ one start
  /* params: { headings: per shape [hd...], rule: 'centre'|'top'|'bottom', k: left weight,
     order: items in placement order, fill: [shapeKey...] biggest first } */
  function runStart(ctx, params) {
    var grid = ctx.base.copy();
    var startY = new Map();       // shapeKey|headingIdx -> first row that can still hold it
    var placed = [];
    var unplaced = [];
    var covered = 0;
    var maxRow = 0;

    function best(shape, hds) {
      var bestS = Infinity, bestP = null;
      for (var hi = 0; hi < hds.length; hi++) {
        var hd = hds[hi];
        var key = hd.uid;
        var y0 = startY.has(key) ? startY.get(key) : 0;
        var maxY = grid.rows - hd.h, maxX = grid.cols - hd.w;
        if (maxY < 0 || maxX < 0 || y0 > maxY) { startY.set(key, Infinity); continue; }
        var off = params.rule === 'top' ? hd.top : params.rule === 'bottom' ? hd.bottom : hd.cy;
        var first = -1;
        for (var Y = y0; Y <= maxY; Y++) {
          if (Y + off >= bestS) break;
          var X = 0;
          while (X <= maxX) {
            var nx = collide(grid, hd, X, Y);
            if (nx < 0) break;
            X = nx;
          }
          if (X > maxX) continue;
          if (first < 0) first = Y;
          var s = Y + off + params.k * (X + hd.cx);
          if (s < bestS) { bestS = s; bestP = { hd: hd, X: X, Y: Y }; }
          if (params.k === 0) break;
        }
        if (first >= 0) startY.set(key, first);
        else if (Y > maxY) startY.set(key, Infinity);
      }
      return bestP;
    }

    function put(shape, id, p) {
      stamp(grid, p.hd, p.X, p.Y);
      var hd = p.hd;
      placed.push({
        id: id, shape: shape.key,
        // the piece's origin in plate millimetres
        x: ctx.gx0 + (p.X + hd.ox) * ctx.res,
        z: ctx.gz0 + (p.Y + hd.oz) * ctx.res,
        rotY: hd.a,
        row: p.Y + hd.top
      });
      covered += shape.area;
      if (p.Y + hd.top > maxRow) maxRow = p.Y + hd.top;
    }

    var lat = params.lattice || {};
    function headsFor(key, phase) {
      return (phase === 1 && lat[key]) ? lat[key] : params.headings[key];
    }
    for (var i = 0; i < params.order.length; i++) {
      var it = params.order[i];
      var shape = ctx.shapes[it.shape];
      var p = null;
      if (shape) {
        if (lat[shape.key]) p = best(shape, lat[shape.key]);
        if (!p) p = best(shape, params.headings[shape.key]);
      }
      if (p) put(shape, it.id, p);
      else unplaced.push(it.id);
    }
    /* Fill: the lattice headings first (one or two set headings fill the plate in rows, the way
       a pattern tiles), then every heading, to plug what the rows left at the edges. Biggest
       shape first: a small piece only goes where no bigger one would. */
    if (params.fill && params.fill.length) {
      for (var phase = 1; phase <= 2; phase++) {
        var live = params.fill.slice();
        if (phase === 1) live = live.filter(function (k) { return !!lat[k]; });
        var guard = 0;
        while (live.length && guard++ < 5000) {
          var putOne = false;
          for (var f = 0; f < live.length; f++) {
            var sh = ctx.shapes[live[f]];
            var q = best(sh, headsFor(sh.key, phase));
            if (q) { put(sh, null, q); putOne = true; break; }
            live.splice(f, 1); f--;     // nothing of this shape fits any more in this phase
          }
          if (!putOne) break;
        }
      }
    }
    return { placed: placed, unplaced: unplaced, covered: covered, extent: maxRow };
  }

  function better(a, b) {
    if (!b) return true;
    if (a.unplaced.length !== b.unplaced.length) return a.unplaced.length < b.unplaced.length;
    if (Math.abs(a.covered - b.covered) > 1e-6) return a.covered > b.covered;
    if (a.placed.length !== b.placed.length) return a.placed.length > b.placed.length;
    return a.extent < b.extent;
  }

  // ------------------------------------------------------------------ round pieces
  /* A round piece (a tube, a disc, a cylinder; its opening does not matter) looks the same at every heading, so
     the starts above - which differ by heading - all find one plate. What is left to choose is only where the
     centres go: circles of one size in a rectangle. Rows at every stagger first, then one circle more than the
     best plate holds, pushed apart from many beginnings until nothing overlaps. Exact, not on the grid. */

  /* { x, z, r } when the footprint's outside is a circle (within 1.5% of its radius), else null. */
  function roundOf(tris) {
    var x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, i;
    for (i = 0; i < tris.length; i += 2) {
      if (tris[i] < x0) x0 = tris[i]; if (tris[i] > x1) x1 = tris[i];
      if (tris[i + 1] < z0) z0 = tris[i + 1]; if (tris[i + 1] > z1) z1 = tris[i + 1];
    }
    var cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, r = 0, B = 180, far = new Float64Array(B);
    if (!(x1 > x0) || Math.abs((x1 - x0) - (z1 - z0)) > 0.015 * (x1 - x0)) return null;
    // the outside by bearing: edges sampled finely, so a coarse-faceted rim is read along its flats too
    for (i = 0; i + 5 < tris.length; i += 6) {
      for (var e = 0; e < 3; e++) {
        var ax = tris[i + e * 2] - cx, az = tris[i + e * 2 + 1] - cz, f = (e + 1) % 3;
        var bx = tris[i + f * 2] - cx, bz = tris[i + f * 2 + 1] - cz;
        var n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / ((x1 - x0) * 0.012)));
        for (var k = 0; k <= n; k++) {
          var px = ax + (bx - ax) * k / n, pz = az + (bz - az) * k / n, d = Math.hypot(px, pz);
          if (d > r) r = d;
          var b = Math.min(B - 1, Math.floor((Math.atan2(pz, px) / TAU + 0.5) * B));
          if (d > far[b]) far[b] = d;
        }
      }
    }
    for (i = 0; i < B; i++) if (far[i] < 0.985 * r) return null;
    return { x: cx, z: cz, r: r };
  }

  /* An axis-aligned box (a printer's no-print corner), or null. */
  function boxOf(tris) {
    var x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, a = 0, i;
    for (i = 0; i < tris.length; i += 2) {
      x0 = Math.min(x0, tris[i]); x1 = Math.max(x1, tris[i]); z0 = Math.min(z0, tris[i + 1]); z1 = Math.max(z1, tris[i + 1]);
    }
    if (tris.length !== 12) return null;
    for (i = 0; i < 12; i += 6) a += Math.abs((tris[i + 2] - tris[i]) * (tris[i + 5] - tris[i + 1]) - (tris[i + 3] - tris[i + 1]) * (tris[i + 4] - tris[i])) / 2;
    return Math.abs(a - (x1 - x0) * (z1 - z0)) < 1e-3 ? { x0: x0, x1: x1, z0: z0, z1: z1 } : null;
  }

  /* Centres `D` apart inside W x H (0..W, 0..H), clear of `walls` ({ x, z, d } or { x0, x1, z0, z1, d }: a centre stays d away). */
  function circlePacker(W, H, D, walls, rnd) {
    var TOL = 0.01;                       // what the caller's spare in D covers
    function wallPush(w, x, z) {          // [overlap, direction out]
      var qx = w.x0 != null ? Math.max(w.x0, Math.min(w.x1, x)) : w.x, qz = w.x0 != null ? Math.max(w.z0, Math.min(w.z1, z)) : w.z;
      var dx = x - qx, dz = z - qz, d = Math.hypot(dx, dz);
      if (d < 1e-9) {                     // inside the box: out by its nearest side
        var l = x - w.x0, r = w.x1 - x, b = z - w.z0, t = w.z1 - z, m = Math.min(l, r, b, t);
        return w.x0 == null ? [w.d, 1, 0] : [w.d + m, m === l ? -1 : m === r ? 1 : 0, m === l || m === r ? 0 : m === b ? -1 : 1];
      }
      return [w.d - d, dx / d, dz / d];
    }
    function free(x, z) { return walls.every(function (w) { return wallPush(w, x, z)[0] <= TOL; }); }
    /* rows `dy` apart, every other one shifted half a pitch: for a count of rows, as far apart as the height lets them be */
    function rows(w, h) {
      var out = [], most = Math.floor(h / (D * Math.sqrt(3) / 2) + 1e-9) + 1;
      for (var n = 1; n <= most; n++) {
        var dy = n > 1 ? Math.min(D, h / (n - 1)) : 0, p = n > 1 ? Math.max(D, 2 * Math.sqrt(Math.max(0, D * D - dy * dy))) : D;
        var c = [];
        for (var r = 0; r < n; r++) for (var x = r % 2 ? p / 2 : 0; x <= w + 1e-9; x += p) c.push([x, r * dy]);
        out.push(c);
      }
      for (var sq = [], a = 0; a <= w + 1e-9; a += D) for (var b = 0; b <= h + 1e-9; b += D) sq.push([a, b]);
      out.push(sq);
      return out;
    }
    function lattices() {
      var all = rows(W, H).concat(rows(H, W).map(function (c) { return c.map(function (q) { return [q[1], q[0]]; }); })), best = [];
      all.forEach(function (c) {
        // the free corner is not always the same one: each row set as it is, and mirrored
        (walls.length ? [[0, 0], [1, 0], [0, 1], [1, 1]] : [[0, 0]]).forEach(function (m) {
          var k = c.map(function (q) { return [m[0] ? W - q[0] : q[0], m[1] ? H - q[1] : q[1]]; }).filter(function (q) { return free(q[0], q[1]); });
          if (k.length > best.length) best = k;
        });
      });
      return best;
    }
    /* Push `c` apart (gradient of the squared overlaps, momentum); the centres when nothing is closer than TOL allows, else null. */
    function relax(c, until) {
      var n = c.length, x = new Float64Array(2 * n), v = new Float64Array(2 * n), g = new Float64Array(2 * n), i, j;
      for (i = 0; i < n; i++) { x[2 * i] = c[i][0]; x[2 * i + 1] = c[i][1]; }
      var last = Infinity;
      for (var it = 0; it < 3000; it++) {
        g.fill(0);
        var worst = 0;
        for (i = 0; i < n; i++) {
          var xi = x[2 * i], zi = x[2 * i + 1];
          for (j = i + 1; j < n; j++) {
            var dx = xi - x[2 * j], dz = zi - x[2 * j + 1];
            if (dx >= D || dx <= -D || dz >= D || dz <= -D) continue;
            var d2 = dx * dx + dz * dz;
            if (d2 >= D * D) continue;
            var d = Math.sqrt(d2) || 1e-6, o = D - d;
            if (o > worst) worst = o;
            dx *= o / d; dz *= o / d;
            g[2 * i] += dx; g[2 * i + 1] += dz; g[2 * j] -= dx; g[2 * j + 1] -= dz;
          }
          for (j = 0; j < walls.length; j++) {
            var w = wallPush(walls[j], xi, zi);
            if (w[0] <= 0) continue;
            if (w[0] > worst) worst = w[0];
            g[2 * i] += 2 * w[0] * w[1]; g[2 * i + 1] += 2 * w[0] * w[2];
          }
        }
        if (worst <= TOL) return centres();
        if (it % 250 === 249) {           // settled with an overlap: this beginning does not lead there
          if (worst > last * 0.98 || now() > until) return null;
          last = worst;
        }
        for (i = 0; i < 2 * n; i++) {
          v[i] = 0.85 * v[i] + 0.25 * g[i];
          x[i] += v[i];
          var hi = i % 2 ? H : W;         // the bed's edge is a wall, not a push
          if (x[i] < 0) { x[i] = 0; v[i] = 0; } else if (x[i] > hi) { x[i] = hi; v[i] = 0; }
        }
      }
      return null;
      function centres() { var out = []; for (var q = 0; q < n; q++) out.push([x[2 * q], x[2 * q + 1]]); return out; }
    }
    var now = typeof performance !== 'undefined' ? function () { return performance.now(); } : Date.now;
    /* One more than `from` holds: from it with one squeezed in, or from a scatter. Most scatters are SYMMETRIC (the same under
       a half turn of the bed, or a quarter turn of a square one), since so many of the tightest layouts are: measured with 8 in a
       square a little over their best, none of 17,000 plain scatters got there and 28% of the quarter-turn ones did. */
    function oneMore(from, until) {
      var n = from.length + 1, kind = rnd(), c = [], mx = W / 2, mz = H / 2;
      if (kind < 0.15 && from.length) {
        var s = D * (rnd() < 0.5 ? 0.15 : 0.5);
        c = from.map(function (q) { return [q[0] + (rnd() - 0.5) * s, q[1] + (rnd() - 0.5) * s]; });
        c.push([rnd() * W, rnd() * H]);
      } else if (kind < 0.8) {
        var turn = kind < 0.45 && Math.abs(W - H) < 1e-6 ? 4 : 2;
        while (c.length + turn <= n) {
          var x = rnd() * W - mx, z = rnd() * H - mz;
          c.push([mx + x, mz + z], [mx - x, mz - z]);
          if (turn === 4) c.push([mx - z, mz + x], [mx + z, mz - x]);
        }
        if (c.length === n - 1) c.push([mx, mz]);
      }
      while (c.length < n) c.push([rnd() * W, rnd() * H]);
      c.forEach(function (q) { q[0] = Math.max(0, Math.min(W, q[0])); q[1] = Math.max(0, Math.min(H, q[1])); });
      return relax(c, until);
    }
    return { lattices: lattices, oneMore: oneMore };
  }

  // ------------------------------------------------------------------ the job
  function create(opts) {
    var plate = opts.plate, res = Math.max(0.05, Math.min(0.5, opts.res || 0.1));
    var gap = Math.max(0, opts.gap == null ? 1 : opts.gap);
    var margin = Math.max(0, opts.margin == null ? 0.5 : opts.margin);
    var budget = opts.budgetMs == null ? 2500 : opts.budgetMs;
    var now = opts.now || (typeof performance !== 'undefined' ? function () { return performance.now(); } : Date.now);
    // a piece's grown copy may reach `gap` past the margin line
    var gx0 = -plate.w / 2 + margin - gap, gz0 = -plate.d / 2 + margin - gap;
    var cols = Math.floor((plate.w - 2 * margin + 2 * gap) / res);
    var rows = Math.floor((plate.d - 2 * margin + 2 * gap) / res);
    var base = new Grid(cols, rows);
    // grown by the gap plus a cell either side: what centre sampling can lose
    var grow = gap / res + 2;

    // locked pieces: their footprints on the plate as they stand
    (opts.blockers || []).forEach(function (tris) {
      var sil = silhouette(tris, res);
      if (!sil) return;
      for (var r = 0; r < sil.h; r++) {
        for (var c = 0; c < sil.w; c++) {
          if (!sil.bits[r * sil.w + c]) continue;
          var x = sil.x0 + (c + 0.5) * res, z = sil.z0 + (r + 0.5) * res;
          var gc = Math.floor((x - gx0) / res), gr = Math.floor((z - gz0) / res);
          base.setRun(gr, gc, gc);
        }
      }
    });

    /* One shape per OUTLINE, not per piece: twenty-five clones of a star are one star, even
       where some were turned (and the turn baked) before. A piece whose footprint is another's
       turned by `delta` is nested as that one and handed back turned by -delta - so all the
       copies share one lattice. */
    var shapes = {}, canon = {};
    var reps = [];
    (opts.shapes || []).forEach(function (s) {
      var sil = silhouette(s.tris, res / 2);
      if (!sil) return;
      var sym = turnSymmetry(sil), pol = polar(sil);
      for (var i = 0; i < reps.length; i++) {
        var R = shapes[reps[i]];
        if (R.sym !== sym || Math.abs(R.area - sil.area) > 0.015 * R.area || Math.abs(R.polar - pol) > 0.03 * R.polar) continue;
        var m = matchTurn(R.sil, sil, sym);
        if (m.score > 0.96) {
          canon[s.key] = { rep: R.key, delta: m.delta, gx: sil.gx, gz: sil.gz };
          return;
        }
      }
      shapes[s.key] = { key: s.key, sil: sil, area: sil.area, sym: sym, polar: pol, cache: {} };
      canon[s.key] = { rep: s.key, delta: 0, gx: sil.gx, gz: sil.gz };
      reps.push(s.key);
    });

    function headingsFor(shape, step, phase) {
      var period = TAU / shape.sym;
      var n = Math.max(1, Math.round(period / step));
      var list = [];
      for (var i = 0; i < n; i++) {
        var a = phase + i * period / n;
        var key = a.toFixed(6);
        var hd = shape.cache[key];
        if (hd === undefined) { hd = heading(shape.sil, a, res, grow); shape.cache[key] = hd; }
        if (hd) list.push(hd);
      }
      return list;
    }

    function headingsAt(shape, angles) {
      var list = [];
      angles.forEach(function (a) {
        var key = a.toFixed(6);
        var hd = shape.cache[key];
        if (hd === undefined) { hd = heading(shape.sil, a, res, grow); shape.cache[key] = hd; }
        if (hd) list.push(hd);
      });
      return list;
    }

    var memberOf = {};
    var items = (opts.items || []).filter(function (it) { return canon[it.shape]; }).map(function (it) {
      memberOf[it.id] = it.shape;
      return { id: it.id, shape: canon[it.shape].rep };
    });
    var lost = (opts.items || []).filter(function (it) { return !canon[it.shape]; }).map(function (it) { return it.id; });
    var fill = [];
    (opts.fill || []).forEach(function (k) { var c = canon[k]; if (c && fill.indexOf(c.rep) < 0) fill.push(c.rep); });
    fill.sort(function (a, b) { return shapes[b].area - shapes[a].area; });
    var bigFirst = items.slice().sort(function (a, b) { return shapes[b.shape].area - shapes[a.shape].area; });

    /* The starts, most likely first. Measured on the glow stars (tools/nso_nest_test.js):
       a PAIRED lattice - every piece at heading f or f + half a period, a star point-up and
       point-down in alternate rows - beat every free-heading start, and which f wins changes
       with the plate and the piece, so the first starts walk f across the period. Then the
       other rules, then single-heading rows, then free headings, then random mixes. */
    var D2R = Math.PI / 180;
    var plans = [];
    var F = [0, 12, 6, 18, 3, 15, 9, 21, 1.5, 13.5, 7.5, 19.5, 4.5, 16.5, 10.5, 22.5];
    F.forEach(function (f) { plans.push({ step: 6, phase: 0, rule: 'centre', k: 0, lat: { f: f / 48, pair: true } }); });
    [2, 14, 8, 20].forEach(function (f) { plans.push({ step: 4, phase: 1, rule: 'top', k: 0.05, lat: { f: f / 48, pair: true } }); });
    [0, 6, 12, 18].forEach(function (f) { plans.push({ step: 6, phase: 0, rule: 'centre', k: 0.05, lat: { f: f / 24, pair: false } }); });
    plans.push({ step: 6, phase: 0, rule: 'centre', k: 0 });
    plans.push({ step: 4, phase: 2, rule: 'top', k: 0.05 });
    if (opts.plans) plans = opts.plans;
    var seed = 12345;
    /* mulberry32: the same run every time, and no short cycle (a plain multiply overflows a double and fell into one) */
    function rnd() {
      seed = (seed + 0x6D2B79F5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    var ctx = { base: base, shapes: shapes, res: res, gx0: gx0, gz0: gz0 };
    var job = { done: false, starts: 0, best: null, log: [] };
    var t0 = now();
    var planIdx = 0;

    /* One round shape on the plate, and nothing in the way but round pieces and boxes: the circle packer. */
    var circles = null;
    (function () {
      var keys = Object.keys(shapes);
      if (keys.length !== 1) return;
      var src = (opts.shapes || []).filter(function (q) { return q.key === keys[0]; })[0], R = roundOf(src.tris), walls = [];
      if (!R) return;
      var SPARE = 0.03, x0 = -plate.w / 2 + margin + R.r, z0 = -plate.d / 2 + margin + R.r;
      var W = plate.w - 2 * (margin + R.r), H = plate.d - 2 * (margin + R.r);
      if (W < 0 || H < 0) return;
      var ok = (opts.blockers || []).every(function (t) {
        var c = roundOf(t), b = c ? null : boxOf(t), d = R.r + gap + SPARE;
        if (c) walls.push({ x: c.x - x0, z: c.z - z0, d: c.r + d });
        else if (b) walls.push({ x0: b.x0 - x0, x1: b.x1 - x0, z0: b.z0 - z0, z1: b.z1 - z0, d: d });
        return !!(c || b);
      });
      if (ok) circles = { key: keys[0], R: R, x0: x0, z0: z0, best: null, pack: circlePacker(W, H, 2 * R.r + gap + SPARE, walls, rnd) };
    })();

    function circleStep() {
      var C = circles, until = now() + 120, most = fill.length ? Infinity : items.length, tries = 0;
      if (!C.best) { C.best = C.pack.lattices(); tries++; }
      var had = job.best ? job.best.placed.length : 0;
      if (C.best.length < had) C.best = job.best.placed.map(function (p) { return [p.x + C.R.x - C.x0, p.z + C.R.z - C.z0]; });
      while (C.best.length < most && now() < until) {
        var more = C.pack.oneMore(C.best, until);
        tries++;
        if (more) C.best = more;
      }
      job.starts += tries;
      // front to back, so what is asked for (and less than the bed holds) stands together
      var at = C.best.slice().sort(function (a, b) { return a[1] - b[1] || a[0] - b[0]; }).slice(0, most), area = shapes[C.key].area;
      var r = { placed: at.map(function (q, i) {
        return { id: i < items.length ? items[i].id : null, shape: C.key, x: q[0] + C.x0 - C.R.x, z: q[1] + C.z0 - C.R.z, rotY: 0 };
      }), unplaced: items.slice(at.length).map(function (it) { return it.id; }), covered: at.length * area, extent: Infinity, plan: { circles: true } };
      if (better(r, job.best)) job.best = r;
    }

    job.step = function () {
      if (job.done) return;
      if (circles && job.best) {
        circleStep();
        if (now() - t0 >= budget || (!fill.length && !job.best.unplaced.length)) job.done = true;
        return;
      }
      var pl = planIdx < plans.length ? plans[planIdx] : {
        step: [3, 4, 5, 6][Math.floor(rnd() * 4)], phase: rnd() * 3, rule: ['centre', 'top', 'bottom'][Math.floor(rnd() * 3)],
        k: [0, 0, 0.02, 0.05][Math.floor(rnd() * 4)], shuffle: true,
        lat: rnd() < 0.85 ? { f: rnd() * 0.5, pair: rnd() < 0.8 } : null
      };
      planIdx++;
      var headings = {};
      Object.keys(shapes).forEach(function (k) { headings[k] = headingsFor(shapes[k], pl.step * D2R, pl.phase * D2R); });
      var order = bigFirst.slice();
      if (pl.shuffle && order.length > 1) {
        // swap a few neighbours: same rough size order, a different packing
        for (var s = 0; s < Math.max(1, order.length / 4); s++) {
          var i = Math.floor(rnd() * (order.length - 1));
          var tmp = order[i]; order[i] = order[i + 1]; order[i + 1] = tmp;
        }
      }
      var lattice = null;
      if (pl.lat) {
        lattice = {};
        Object.keys(shapes).forEach(function (k) {
          var period = TAU / shapes[k].sym;
          var hs = headingsAt(shapes[k], [pl.lat.f * period].concat(pl.lat.pair ? [(pl.lat.f + 0.5) * period] : []));
          if (hs.length) lattice[k] = hs;
        });
      }
      var r = runStart(ctx, { headings: headings, lattice: lattice, rule: pl.rule, k: pl.k, order: order, fill: fill });
      r.plan = pl;
      job.starts++;
      job.log.push({ plan: pl, placed: r.placed.length, unplaced: r.unplaced.length, covered: r.covered });
      if (better(r, job.best)) job.best = r;
      var spent = now() - t0;
      if (spent >= budget || planIdx >= (opts.maxStarts || 400)) job.done = true;
      // nothing to add: once every piece is on, a few more tries only reshuffle the same plate
      if (!fill.length && (!items.length || (job.best && !job.best.unplaced.length && job.starts >= 4))) job.done = true;
    };

    job.progress = function () {
      return { starts: job.starts, spent: now() - t0, budget: budget,
               best: job.best ? job.best.placed.length : 0 };
    };

    /* The finished group to the middle of the bed: the packing rule works out from one corner, and a plate with room to spare
       was left bunched there. All of it moves as one, so every gap stands. It keeps off a no-print corner (one way only, when
       the other would reach it), and stays put round locked pieces, which it was packed against. */
    function centred(list) {
      var boxes = [], i;
      if (!list.length) return list;
      for (i = 0; i < (opts.blockers || []).length; i++) { var bx = boxOf(opts.blockers[i]); if (!bx) return list; boxes.push(bx); }
      var tris = {};
      (opts.shapes || []).forEach(function (q) { tris[q.key] = q.tris; });
      var at = list.map(function (p) {
        var t = tris[p.shape], c = Math.cos(p.rotY), s = Math.sin(p.rotY), b = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
        for (var k = 0; k < t.length; k += 2) {
          var x = t[k] * c + t[k + 1] * s + p.x, z = -t[k] * s + t[k + 1] * c + p.z;
          if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x; if (z < b.z0) b.z0 = z; if (z > b.z1) b.z1 = z;
        }
        return b;
      });
      var ends = at.reduce(function (a, b) { return { x0: Math.min(a.x0, b.x0), x1: Math.max(a.x1, b.x1), z0: Math.min(a.z0, b.z0), z1: Math.max(a.z1, b.z1) }; });
      var dx = -(ends.x0 + ends.x1) / 2, dz = -(ends.z0 + ends.z1) / 2;
      var go = [[dx, dz], [dx, 0], [0, dz]].filter(function (d) {
        return at.every(function (b) {
          return boxes.every(function (w) {
            return b.x1 + d[0] + gap <= w.x0 || b.x0 + d[0] - gap >= w.x1 || b.z1 + d[1] + gap <= w.z0 || b.z0 + d[1] - gap >= w.z1;
          });
        });
      })[0];
      if (go) list.forEach(function (p) { p.x += go[0]; p.z += go[1]; });
      return list;
    }

    job.result = function () {
      var b = job.best || { placed: [], unplaced: items.map(function (it) { return it.id; }), covered: 0 };
      var counts = {};
      b.placed.forEach(function (p) { counts[p.shape] = (counts[p.shape] || 0) + 1; });
      return {
        placements: centred(b.placed.map(function (p) {
          var key = p.id != null && memberOf[p.id] != null ? memberOf[p.id] : p.shape;
          var c = canon[key];
          if (!c || c.rep === key) return { id: p.id, shape: key, x: p.x, z: p.z, rotY: p.rotY };
          // the rep's centroid lands at C; the member, turned by a - delta, puts its own there
          var rep = canon[c.rep];
          var C = rot(rep.gx, rep.gz, p.rotY);
          var b2 = p.rotY - c.delta;
          var M = rot(c.gx, c.gz, b2);
          return { id: p.id, shape: key, x: p.x + C[0] - M[0], z: p.z + C[1] - M[1], rotY: b2 };
        })),
        unplaced: b.unplaced.concat(lost),
        counts: counts,
        fill: b.covered / (plate.w * plate.d),
        covered: b.covered,
        starts: job.starts,
        plan: b.plan || null,
        groups: Object.keys(canon).reduce(function (o, k) { o[k] = canon[k].rep; return o; }, {}),
        symmetry: Object.keys(shapes).reduce(function (o, k) { o[k] = shapes[k].sym; return o; }, {}),
        areas: Object.keys(shapes).reduce(function (o, k) { o[k] = shapes[k].area; return o; }, {})
      };
    };
    return job;
  }

  /* Run a job to the end in one go (node, tests). */
  function nest(opts) {
    var job = create(opts);
    while (!job.done) job.step();
    return job.result();
  }

  /* The smallest gap between any two placed footprints, measured on a fine grid: every
     footprint drawn in world space, then the distance from each piece's cells to the
     nearest other piece's cells (for the report and the tests - not used to place). */
  function measureGaps(placements, shapeTris, plate, res) {
    res = res || 0.05;
    var polys = placements.map(function (p) {
      var t = shapeTris[p.shape], ca = Math.cos(p.rotY), sa = Math.sin(p.rotY);
      var out = new Float32Array(t.length);
      for (var i = 0; i < t.length; i += 2) {
        out[i] = t[i] * ca + t[i + 1] * sa + p.x;
        out[i + 1] = -t[i] * sa + t[i + 1] * ca + p.z;
      }
      return out;
    });
    var sils = polys.map(function (t) { return silhouette(t, res); });
    var minGap = Infinity, worst = null, outside = 0;
    // boundary cells of each piece, against every other piece's bounding-near cells
    var bnd = sils.map(function (s) {
      var pts = [];
      for (var r = 0; r < s.h; r++) for (var c = 0; c < s.w; c++) {
        if (!s.bits[r * s.w + c]) continue;
        var edge = r === 0 || c === 0 || r === s.h - 1 || c === s.w - 1 ||
          !s.bits[(r - 1) * s.w + c] || !s.bits[(r + 1) * s.w + c] || !s.bits[r * s.w + c - 1] || !s.bits[r * s.w + c + 1];
        if (edge) pts.push(s.x0 + (c + 0.5) * res, s.z0 + (r + 0.5) * res);
      }
      return pts;
    });
    for (var a = 0; a < sils.length; a++) {
      var A = bnd[a];
      for (var i2 = 0; i2 < A.length; i2 += 2) {
        if (Math.abs(A[i2]) > plate.w / 2 + res || Math.abs(A[i2 + 1]) > plate.d / 2 + res) outside++;
      }
      for (var b = a + 1; b < sils.length; b++) {
        var sa2 = sils[a], sb = sils[b];
        if (sa2.minx > sb.maxx + 10 || sb.minx > sa2.maxx + 10 || sa2.minz > sb.maxz + 10 || sb.minz > sa2.maxz + 10) continue;
        var B = bnd[b];
        for (var p = 0; p < A.length; p += 2) {
          for (var q = 0; q < B.length; q += 2) {
            var dx = A[p] - B[q], dz = A[p + 1] - B[q + 1];
            var d = dx * dx + dz * dz;
            if (d < minGap) { minGap = d; worst = [a, b]; }
          }
        }
      }
    }
    // centre to centre of boundary cells: the true gap is about one cell less
    return { minGap: minGap === Infinity ? null : Math.max(0, Math.sqrt(minGap) - res), pair: worst, outsideCells: outside };
  }

  var api = { create: create, nest: nest, silhouette: silhouette, turnSymmetry: turnSymmetry, measureGaps: measureGaps, roundOf: roundOf,
              _heading: heading, _Grid: Grid, _collide: collide };
  root.NSO_Nest = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : this);
