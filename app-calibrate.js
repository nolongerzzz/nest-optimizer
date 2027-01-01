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
 *   6  Retraction       two towers 32 mm apart, the retraction length stepped up band by band (the card's Retraction test row)
 *
 * QUICK START first (the owner, 2026-12-01): First layer, then three-band Temperature, Flow ratio and Cooling - a few minutes each, read by
 * picking what they show. The five above are the full tests after it.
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
  /*
   * SHELLS (the owner, 2026-12-02: white patches on the cooling box's labels). Every test model is built of closed shells - boxes, the cup,
   * the label rows - laid against or into each other; `out.shells` keeps where each starts, so solidify() can merge them into one solid
   * (Manifold's union) before the model goes on the plate. Stacked or touching shells sliced right but are not one solid: the app's mesh
   * checker flags them (non-manifold edges, coplanar pairs) and paints the touching faces.
   */
  function markShell(out, start) { (out.shells = out.shells || []).push(start); }
  function shellSoups(soup) {
    var st = (soup && soup.shells && soup.shells.length) ? soup.shells.slice() : [0], out = [];
    for (var i = 0; i < st.length; i++) out.push(Float32Array.from(soup.slice(st[i], i + 1 < st.length ? st[i + 1] : soup.length)));
    return out.filter(function (a) { return a.length >= 36; });
  }
  /**
   * The model as ONE solid: its shells merged by the app's boolean kernel (nso_csg.js NSO_CSG: Manifold), and any shell wound inward (a
   * cut: a stamped tag's lines) taken out of it. A Promise of { ok, soup, merged }; with no kernel (or one shell) the soup as it is, merged
   * false (the slicer's Positive fill rule reads a cut as empty all the same).
   */
  function shellVolume(sh) {
    var v = 0;
    for (var t = 0; t + 8 < sh.length; t += 9) {
      v += sh[t] * (sh[t + 4] * sh[t + 8] - sh[t + 5] * sh[t + 7]) - sh[t + 1] * (sh[t + 3] * sh[t + 8] - sh[t + 5] * sh[t + 6]) + sh[t + 2] * (sh[t + 3] * sh[t + 7] - sh[t + 4] * sh[t + 6]);
    }
    return v / 6;
  }
  /* a shell wound inward (a stamped tag's lines): turned outward, to be taken away */
  function turned(sh) { var o = Float32Array.from(sh); for (var t = 0; t + 8 < o.length; t += 9) for (var k = 0; k < 3; k++) { var a = o[t + 3 + k]; o[t + 3 + k] = o[t + 6 + k]; o[t + 6 + k] = a; } return o; }
  /* a text group's shells as one manifold: its outlines (each shell's lo ring, read off its side triangles) unioned in the plane of the first
     one's, stood up along the first one's lo -> hi */
  function textManifold(wasm, soup, g, starts) {
    var sub = function (a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }, cross = function (a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; };
    var dot = function (a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }, unit = function (a) { var l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };
    var V = function (t, k) { var i = t * 9 + k * 3; return [soup[i], soup[i + 1], soup[i + 2]]; };
    var rings = [], e = null, o = null, ex = null, ey = null;
    starts.forEach(function (st, si) {
      var en = si + 1 < starts.length ? starts[si + 1] : g.end;
      if (st < g.start || st >= g.end) return;
      var t0 = st / 9, T = (en - st) / 9, n = (T + 4) / 4, lo = [];
      for (var i = 0; i < n; i++) lo.push(V(t0 + 2 * (n - 2) + 2 * i, 0));
      if (!e) {
        e = sub(V(t0, 0), V(t0 + 1, 0)); o = lo[0];
        var nrm = unit(cross(sub(lo[1], lo[0]), sub(lo[2], lo[0])));
        ex = unit(sub(lo[1], lo[0])); ey = cross(nrm, ex);
        if (dot(cross(ex, ey), e) < 0) ey = [-ey[0], -ey[1], -ey[2]];
      }
      var q = lo.map(function (p) { var d = sub(p, o); return [dot(d, ex), dot(d, ey)]; }), a2 = 0;
      for (var k = 0; k < q.length; k++) { var p1 = q[k], p2 = q[(k + 1) % q.length]; a2 += p1[0] * p2[1] - p2[0] * p1[1]; }
      rings.push(a2 < 0 ? q.reverse() : q);
    });
    /* the union keeps the pieces' corners that now lie along a straight side; extruded, each is an edge the mesh pinches at - gone */
    var cs0 = new wasm.CrossSection(rings, 'Positive'), cs1 = cs0.simplify(1e-4);
    /* an engraved tag's grooves closed over (grown, then shrunk back): the wall left between two that is narrower than 2 x ENGRAVE_CLOSE -
       an acute corner's tip, a small counter - goes with them (the checker's 0.42 mm wall; printed, a sliver the nozzle cannot draw) */
    if (g.flip) { var g1 = cs1.offset(ENGRAVE_CLOSE, 'Round', 2, 24), g2 = g1.offset(-ENGRAVE_CLOSE, 'Round', 2, 24); g1.delete(); cs1.delete(); cs1 = g2.simplify(0.01); g2.delete(); }
    var clean = cleanRings(cs1.toPolygons());
    cs0.delete(); cs1.delete();
    var cs = new wasm.CrossSection(clean, 'Positive');
    var lm = g.lean != null ? leanMesh(wasm, clean, o, ex, ey, e, g.lean, g.flip) : null;
    if (lm) { cs.delete(); return lm; }
    /* flat (or a wall tag whose lean would turn a line over: straight out, as a last resort) */
    var ext = cs.extrude(1), m = ext.transform([ex[0], ex[1], ex[2], 0, ey[0], ey[1], ey[2], 0, e[0], e[1], e[2], 0, o[0], o[1], o[2], 1]);
    cs.delete(); ext.delete();
    return m;
  }
  /*
   * A WALL TAG'S SOLID, built whole (no boolean in it): the outline at the back (inside the wall) and at the front, joined by a flat face
   * along each edge. The front is the outline with every edge facing down moved up as far as the tag stands out (and sunk), each corner where
   * two moved lines, or a moved and a kept one, now meet - so each underside leans 45 deg up and out, the tops stay level, and an inside
   * corner under a bar comes out cut clean along the line below it, not a ledge over a slot. Every side face is flat (an edge moved, or
   * shortened along its own line). Null if an edge would turn over (a line shorter than the lean - STROKE_W.keep keeps them longer).
   */
  /* rings without repeated points, spikes (a point the ring turns straight back at) or points on a straight run - each extruded is an edge
     the mesh pinches at */
  function cleanRings(polys) {
    return polys.map(function (ring) {
      var q = ring.map(function (p) { return [p[0], p[1]]; }), changed = true;
      while (changed && q.length > 2) {
        changed = false;
        for (var i = 0; i < q.length && q.length > 2; i++) {
          var a = q[(i + q.length - 1) % q.length], b = q[i], c = q[(i + 1) % q.length];
          var ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1], lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
          if (lu < 1e-6 || lv < 1e-6 || Math.abs(ux * vy - uy * vx) < 1e-6 * lu * lv) { q.splice(i, 1); changed = true; i--; }
        }
      }
      return q;
    }).filter(function (q) {
      var a = 0; for (var i = 0; i < q.length; i++) { var p = q[i], r = q[(i + 1) % q.length]; a += p[0] * r[1] - r[0] * p[1]; }
      return q.length > 2 && Math.abs(a) > 1e-6;
    });
  }
  function leanMesh(wasm, polys, o, ex, ey, e, sunk, flip) {
    var L = Math.hypot(e[0], e[1], e[2]), wm = Math.max(0, sunk - 0.05) / L;     /* straight to 0.05 short of the face, leaned from there */
    var up = [ex[2], ey[2]], ul = Math.hypot(up[0], up[1]);
    /* flip (an engraved tag, the cut going into the wall): its lines' TOPS lean 45 deg down to the back of the groove, its floors level -
       the same build upside down: no ceiling hangs over a groove */
    up = flip ? [-up[0] / ul, -up[1] / ul] : [up[0] / ul, up[1] / ul];
    var lift = [up[0] * L * (1 - wm), up[1] * L * (1 - wm)];
    var his = [], ok = true;
    polys.forEach(function (ring) {
      var n = ring.length, lines = [], gone = [];
      for (var i = 0; i < n; i++) {
        var a = ring[i], b = ring[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
        var down = (dy * up[0] - dx * up[1]) / len < -0.01;          /* its outward normal (right of the way: the material is left) */
        lines.push({ p: down ? [a[0] + lift[0], a[1] + lift[1]] : a, d: [dx / len, dy / len], down: down });
        gone.push(false);
      }
      var meet = function (k) {
        var pi = (k + n - 1) % n, qi = k, c = 0;
        while (gone[pi] && c++ < n) pi = (pi + n - 1) % n;
        c = 0; while (gone[qi] && c++ < n) qi = (qi + 1) % n;
        var l1 = lines[pi], l2 = lines[qi];
        if (pi === (k + n - 1) % n && qi === k && !l1.down && !l2.down) return ring[k];
        var den = l1.d[0] * l2.d[1] - l1.d[1] * l2.d[0];
        if (Math.abs(den) < 1e-9) return l1.down || l2.down ? [ring[k][0] + lift[0], ring[k][1] + lift[1]] : ring[k];
        var wx = l2.p[0] - l1.p[0], wy = l2.p[1] - l1.p[1], tt = (wx * l2.d[1] - wy * l2.d[0]) / den;
        return [l1.p[0] + l1.d[0] * tt, l1.p[1] + l1.d[1] * tt];
      };
      /* an edge the lean would turn over (shorter than the lean: a short side between two undersides) shrinks to a point - its neighbours'
         lines meet across it, as a straight skeleton's would - one at a time, the worst first */
      var hi;
      for (var round = 0; round <= n; round++) {
        hi = []; for (var k = 0; k < n; k++) hi.push(meet(k));
        var worst = -1, wv = 0.005;
        for (var q = 0; q < n; q++) {
          if (gone[q]) continue;
          var h1 = hi[q], h2 = hi[(q + 1) % n], dd = lines[q].d, v = (h2[0] - h1[0]) * dd[0] + (h2[1] - h1[1]) * dd[1];
          if (v < wv) { wv = v; worst = q; }
        }
        if (worst < 0) break;
        gone[worst] = true;
        if (round === n) ok = false;
      }
      his.push(hi);
    });
    /* the back's outlines must not cross themselves or each other (a hole's leaned side can run into its ring's): else null - straight */
    if (ok) {
      var segs = []; his.forEach(function (ring) { for (var i = 0; i < ring.length; i++) segs.push([ring[i], ring[(i + 1) % ring.length]]); });
      var side = function (a, b, c) { return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); };
      for (var i = 0; i < segs.length && ok; i++) for (var j = i + 1; j < segs.length; j++) {
        var A = segs[i], B = segs[j], d1 = side(A[0], A[1], B[0]), d2 = side(A[0], A[1], B[1]), d3 = side(B[0], B[1], A[0]), d4 = side(B[0], B[1], A[1]);
        if (((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9))) { ok = false; break; }
      }
    }
    if (!ok) return null;
    var P = function (q, w) { return [o[0] + q[0] * ex[0] + q[1] * ey[0] + w * e[0], o[1] + q[0] * ex[1] + q[1] * ey[1] + w * e[1], o[2] + q[0] * ex[2] + q[1] * ey[2] + w * e[2]]; };
    var verts = [], tris = [], base = [];
    polys.forEach(function (ring, r) { base.push(verts.length / 3); ring.forEach(function (q) { verts.push.apply(verts, P(q, 0)); }); });
    var midBase = verts.length / 3;
    polys.forEach(function (ring) { ring.forEach(function (q) { verts.push.apply(verts, P(q, wm)); }); });
    var hiBase = verts.length / 3;
    his.forEach(function (ring) { ring.forEach(function (q) { verts.push.apply(verts, P(q, 1)); }); });
    var loT = wasm.triangulate(polys), hiT = wasm.triangulate(his);
    loT.forEach(function (t) { tris.push(t[0], t[2], t[1]); });
    hiT.forEach(function (t) { tris.push(hiBase + t[0], hiBase + t[1], hiBase + t[2]); });
    polys.forEach(function (ring, r) {
      var n = ring.length, b0 = base[r], m0 = midBase + base[r], h0 = hiBase + base[r];
      for (var i = 0; i < n; i++) {
        var j = (i + 1) % n;
        tris.push(b0 + i, b0 + j, m0 + j, b0 + i, m0 + j, m0 + i, m0 + i, m0 + j, h0 + j);
        var hr = his[r], hp = hr[i], hq = hr[j];
        if (Math.hypot(hp[0] - hq[0], hp[1] - hq[1]) > 1e-7) tris.push(m0 + i, h0 + j, h0 + i);
      }
    });
    var mesh = new wasm.Mesh({ numProp: 3, vertProperties: new Float32Array(verts), triVerts: new Uint32Array(tris) });
    mesh.merge();
    return new wasm.Manifold(mesh);
  }
  function solidify(soup, CSG) {
    var starts = (soup && soup.shells && soup.shells.length) ? soup.shells.slice() : [0], groups = (soup && soup.texts) || [];
    var inGroup = function (st) { return groups.some(function (g) { return st >= g.start && st < g.end; }); };
    var shells = [], cuts = [];
    starts.forEach(function (st, i) {
      if (inGroup(st)) return;
      var sh = Float32Array.from(soup.slice(st, i + 1 < starts.length ? starts[i + 1] : soup.length));
      if (sh.length < 36) return;
      if (shellVolume(sh) < 0) cuts.push(turned(sh)); else shells.push(sh);
    });
    if (!CSG || typeof CSG.load !== 'function' || shells.length + cuts.length + groups.length < 2) return Promise.resolve({ ok: true, soup: Float32Array.from(soup), merged: false });
    return CSG.load().then(function (wasm) {
      var made = [], keep = function (m) { made.push(m); if (m.status && m.status() !== 'NoError') throw new Error(m.status()); return m; };
      try {
        var pos = shells.map(function (sh) { return keep(CSG.soupToManifold(wasm, sh)); });
        var neg = cuts.map(function (sh) { return keep(CSG.soupToManifold(wasm, sh)); });
        groups.forEach(function (g) { (g.inside ? neg : pos).push(keep(textManifold(wasm, soup, g, starts))); });
        var r = keep(wasm.Manifold.union(pos));
        if (neg.length) r = keep(r.subtract(keep(wasm.Manifold.union(neg))));
        var parts = typeof r.decompose === 'function' ? (function () { var b = r.decompose(), n = b.length; b.forEach(function (x) { x.delete(); }); return n; })() : 1;
        return { ok: true, soup: CSG.manifoldToSoup(r), merged: true, parts: parts };
      } finally {
        made.forEach(function (m) { try { m.delete(); } catch (e) { /* gone */ } });
      }
    }).catch(function (err) { return { ok: false, soup: Float32Array.from(soup), merged: false, reason: String(err && err.message || err) }; });
  }



  /**
   * A prism along x (x0 to x1) over a convex outline in the (y, z) plane, counter-clockwise seen from +x: one closed shell.
   */
  function prismX(poly, x0, x1, out) {
    out = out || [];
    markShell(out, out.length);
    var n = poly.length, P = function (x, q) { return [x, q[0], q[1]]; };
    var tri = function (a, b, c) { out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); };
    for (var k = 1; k + 1 < n; k++) { tri(P(x1, poly[0]), P(x1, poly[k]), P(x1, poly[k + 1])); tri(P(x0, poly[0]), P(x0, poly[k + 1]), P(x0, poly[k])); }
    for (var i = 0; i < n; i++) {
      var a = poly[i], b = poly[(i + 1) % n];
      tri(P(x0, a), P(x0, b), P(x1, b)); tri(P(x0, a), P(x1, b), P(x1, a));
    }
    return out;
  }
  /**
   * A RAISED BLOCK ON A WALL with no ledge under it: x0..x1 along the wall, z0..z1 up it, standing d out of the wall's face at y = yFace
   * (s -1: the face looks to -y, +1: to +y), sunk EMBED into the wall so it is one solid with it once merged, its underside sloped at 45 deg
   * - a flat underside 0.6 mm proud is an overhang the support detector outlines (the owner's white patches).
   */
  var EMBED = 0.2;
  function wallBlock(x0, x1, z0, z1, yFace, s, d, out) {
    d = Math.min(d, 0.8 * (z1 - z0));
    var yIn = yFace - s * EMBED, yOut = yFace + s * d;
    var poly = [[yIn, z0], [yFace, z0], [yOut, z0 + d], [yOut, z1], [yIn, z1]];
    if (s > 0) poly = poly.reverse();   /* counter-clockwise from +x either way */
    /* the outline in (y, z): its signed area decides the winding the prism wants */
    var a2 = 0; for (var i = 0; i < poly.length; i++) { var p = poly[i], q = poly[(i + 1) % poly.length]; a2 += p[0] * q[1] - q[0] * p[1]; }
    if (a2 < 0) poly = poly.slice().reverse();
    return prismX(poly, x0, x1, out);
  }

  function box(x0, y0, z0, x1, y1, z1, out) {
    out = out || [];
    markShell(out, out.length);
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

  /**
   * THE SEAM'S RIB (the owner, 2026-12-02: "this spotty seam is visible in the print - was that intended?"). The slicer starts every wall
   * loop at its most hidden corner, Studio's way, and a test piece's most hidden corners were the ones being read: a front corner of the PA
   * tower, and where its tally marks and the bands' labels meet the wall - a seam's blip on every mark. A rib up the back face, from the plate
   * to the top, gives each loop two inside corners nothing else on the piece can beat, layer after layer (the seam stays in a corner - one
   * started mid-wall leaves a string). w wide, d proud of the face at y = yFace (looking to +y), sunk EMBED into the wall.
   */
  var RIB = { w: 1.6, d: 1.2 };
  function seamRib(out, x, yFace, h) {
    return box(x - RIB.w / 2, yFace - EMBED, 0, x + RIB.w / 2, yFace + RIB.d, h, out);
  }

  /** A round pin: radius r, centred on (cx, cy), from z0 to z1, `segs` sides - one closed shell, facing out. */
  function pin(cx, cy, r, z0, z1, segs, out) {
    out = out || [];
    markShell(out, out.length);
    segs = segs || 48;
    var tri = function (a, b, c) { out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); };
    for (var k = 0; k < segs; k++) {
      var a0 = 2 * Math.PI * k / segs, a1 = 2 * Math.PI * (k + 1) / segs;
      var p0 = [cx + r * Math.cos(a0), cy + r * Math.sin(a0)], p1 = [cx + r * Math.cos(a1), cy + r * Math.sin(a1)];
      tri([p0[0], p0[1], z0], [p1[0], p1[1], z0], [p1[0], p1[1], z1]); tri([p0[0], p0[1], z0], [p1[0], p1[1], z1], [p0[0], p0[1], z1]);
      tri([cx, cy, z1], [p0[0], p0[1], z1], [p1[0], p1[1], z1]); tri([cx, cy, z0], [p1[0], p1[1], z0], [p0[0], p0[1], z0]);
    }
    return out;
  }

  /** A stadium ring: Lx x Wy outside (round ends of radius Wy / 2), `wall` thick, from 0 to h, centred - one closed shell, no corner. */
  function stadiumRing(Lx, Wy, wall, h, out) {
    out = out || [];
    markShell(out, out.length);
    var R = Wy / 2, S = Lx / 2 - R, segs = 64, O = [], I = [];
    [[S, -Math.PI / 2], [-S, Math.PI / 2]].forEach(function (end) {
      for (var k = 0; k <= segs; k++) {
        var a = end[1] + Math.PI * k / segs;
        O.push([end[0] + R * Math.cos(a), R * Math.sin(a)]); I.push([end[0] + (R - wall) * Math.cos(a), (R - wall) * Math.sin(a)]);
      }
    });
    var tri = function (a, b, c) { out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); };
    var at = function (p, z) { return [p[0], p[1], z]; };
    for (var k = 0; k < O.length; k++) {
      var a = O[k], b = O[(k + 1) % O.length], ia = I[k], ib = I[(k + 1) % I.length];
      tri(at(a, 0), at(b, 0), at(b, h)); tri(at(a, 0), at(b, h), at(a, h));
      tri(at(ib, 0), at(ia, 0), at(ia, h)); tri(at(ib, 0), at(ia, h), at(ib, h));
      tri(at(a, h), at(b, h), at(ib, h)); tri(at(a, h), at(ib, h), at(ia, h));
      tri(at(a, 0), at(ib, 0), at(b, 0)); tri(at(a, 0), at(ia, 0), at(ib, 0));
    }
    return out;
  }

  /**
   * A wall `wall` thick and `h` tall along a closed centre line `pts` ([[x, y], ...], smooth - no sharp corner): one closed shell with a
   * hole, the wall's two faces the line offset half the wall each side.
   */
  function pathRing(pts, wall, h, out) {
    out = out || [];
    markShell(out, out.length);
    var P = pts.filter(function (p, k) { var q = pts[(k + pts.length - 1) % pts.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6; });
    var area = 0;
    for (var k = 0; k < P.length; k++) { var a = P[k], b = P[(k + 1) % P.length]; area += a[0] * b[1] - b[0] * a[1]; }
    if (area < 0) P.reverse();                                       /* counter-clockwise: the left of the way round is inside */
    var O = [], I = [], hw = wall / 2;
    for (var j = 0; j < P.length; j++) {
      var pv = P[(j + P.length - 1) % P.length], nx = P[(j + 1) % P.length], tx = nx[0] - pv[0], ty = nx[1] - pv[1], tl = Math.hypot(tx, ty);
      var ox = ty / tl, oy = -tx / tl;                                /* outward (right of the way round) */
      O.push([P[j][0] + ox * hw, P[j][1] + oy * hw]); I.push([P[j][0] - ox * hw, P[j][1] - oy * hw]);
    }
    var tri = function (a, b, c) { out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); };
    var at = function (p, z) { return [p[0], p[1], z]; };
    for (var i = 0; i < O.length; i++) {
      var a2 = O[i], b2 = O[(i + 1) % O.length], ia = I[i], ib = I[(i + 1) % I.length];
      tri(at(a2, 0), at(b2, 0), at(b2, h)); tri(at(a2, 0), at(b2, h), at(a2, h));
      tri(at(ib, 0), at(ia, 0), at(ia, h)); tri(at(ib, 0), at(ia, h), at(ib, h));
      tri(at(a2, h), at(b2, h), at(ib, h)); tri(at(a2, h), at(ib, h), at(ia, h));
      tri(at(a2, 0), at(ib, 0), at(b2, 0)); tri(at(a2, 0), at(ia, 0), at(ib, 0));
    }
    return out;
  }

  /**
   * THE HORSESHOE (the owner's MakerWorld max flow track on the P1S, 2026-12-07: "I can hear every single ramp up"): one closed loop,
   * 170 x 154 mm at scale 1, a slot cut in from the right - straights of 70, 95, 54, 95 and 70 mm and nothing tighter than a 25 mm
   * radius, so the nozzle holds its speed all the way round. Its centre line, centred on the origin, `s` its scale.
   */
  function horseshoeLine(s) {
    var pts = [], line = function (x, y) { pts.push([x, y]); };
    var arc = function (cx, cy, r, a0, a1) { var n = Math.max(8, Math.ceil(Math.abs(a1 - a0) * r / 1.5)); for (var k = 1; k <= n; k++) { var a = a0 + (a1 - a0) * k / n; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } };
    var H = Math.PI / 2;
    line(103.52, 153.21); line(173.52, 153.21);
    arc(173.52, 178, 24.79, -H, H);                 /* the upper arm's end */
    line(78.52, 202.79);
    arc(78.52, 152.99, 49.8, H, 2 * H);             /* the back left */
    line(28.72, 99);
    arc(78.52, 99, 49.8, 2 * H, 3 * H);             /* the front left */
    line(173.52, 49.2);
    arc(173.52, 74, 24.8, -H, H);                   /* the lower arm's end */
    line(103.52, 98.8);
    arc(103.52, 126.005, 27.205, -H, -3 * H);        /* the slot's round end */
    pts.pop();                                      /* that ends where it began */
    var cx = (28.72 + 198.32) / 2, cy = (49.2 + 202.79) / 2;
    return pts.map(function (p) { return [(p[0] - cx) * s, (p[1] - cy) * s]; });
  }

  /** A soup turned `deg` degrees about z (a piece's `turn`, applied once it is one solid). */
  function turnSoup(soup, deg) {
    if (!deg) return soup;
    var a = deg * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a), out = Array.prototype.slice.call(soup);
    for (var i = 0; i < out.length; i += 3) { var x = out[i], y = out[i + 1]; out[i] = c * x - sn * y; out[i + 1] = sn * x + c * y; }
    return out;
  }

  /** A rectangular ring w x d (outside), `wall` thick, from z0 to z1, centred on the origin: one closed shell with a hole. */
  function ring(w, d, wall, z0, z1, out) {
    out = out || [];
    markShell(out, out.length);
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
    markShell(out, 0);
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
  function tempTower(bands, bandMm, labels) {
    /* LABELS (the owner, 2026-12-02: "no temp tagging on the model levels"): each band's temperature raised on the front of its left post,
       the posts made wide enough for three digits (the bridge's gap is the same) */
    var px = labels ? tagPx(bandMm) : 0, P = labels ? Math.max(TOWER.post, Math.ceil((11 * px + 2) * 2) / 2) : TOWER.post;
    var out = [], W = P * 2 + TOWER.gap, x0 = -W / 2, y0 = -TOWER.depth / 2, y1 = TOWER.depth / 2;
    for (var k = 0; k < bands; k++) {
      var z = k * bandMm, zs = z + bandMm - TOWER.slab;
      box(x0, y0, z, x0 + P, y1, zs, out);
      box(-x0 - P, y0, z, -x0, y1, zs, out);
      box(x0, y0, zs, -x0, y1, z + bandMm, out);
      if (labels && labels[k] != null) faceTag(String(labels[k]), x0 + P / 2, z + bandMm / 2, y0, px, out);
    }
    /* one behind each post: below the bridge each post is a loop of its own (the labels are on the left one, in front) */
    seamRib(out, x0 + P / 2, y1, bands * bandMm);
    return seamRib(out, -x0 - P / 2, y1, bands * bandMm);
  }

  /**
   * TALLY MARKS (the owner, 2026-12-02: "for the pressure advance and the max flow, can we use a dot marking system? Anything to remove
   * confusion once off the plate"). Their bands (2 mm, 3 mm) are too short for a digit: each band n carries n in marks instead, counted from
   * the plate up - a dash for every five, then a dot for each one more (7: a dash and two dots) - raised TAG_RELIEF on a face, centred on x.
   * dir -1: the face at y = yFace looks to the front (-y); +1: to the back. The panel names each band by its number.
   */
  var TALLY = { u: 1.2 };
  /** The widest tally of `bands` bands, mm: its marks and the gaps between them (tallied). */
  function tallyWidth(bands) {
    var u = TALLY.u, best = 0;
    for (var n = 1; n <= bands; n++) { var dashes = Math.floor(n / 5), dots = n % 5, k = dashes + dots; best = Math.max(best, (3 * dashes + dots + Math.max(0, k - 1)) * u); }
    return best;
  }
  /* each band's tally at its TOP, its upper edge where the next band's value begins (the owner, 2026-12-09: "it would be clearer on the
     tower, if the tally sat in line with g-code modifier. Up to the tally is one reading. above the tally is the next") */
  function tallied(out, bands, bandMm, yFace, dir, cx) {
    cx = cx || 0;
    var h = Math.min(1.2, bandMm - 0.8), u = TALLY.u;
    for (var k = 0; k < bands; k++) {
      var n = k + 1, dashes = Math.floor(n / 5), dots = n % 5, marks = [];
      for (var d = 0; d < dashes; d++) marks.push(3 * u);
      for (var e = 0; e < dots; e++) marks.push(u);
      var w = marks.reduce(function (a, m) { return a + m; }, 0) + (marks.length - 1) * u, x = cx - w / 2, z0 = (k + 1) * bandMm - h;
      /* read from the face's own side: the marks run left to right as seen from it */
      marks.forEach(function (m) {
        var xa = dir < 0 ? x : 2 * cx - x - m;
        wallBlock(xa, xa + m, z0, z0 + h, yFace, dir, TAG_RELIEF, out);
        x += m + u;
      });
    }
    return out;
  }

  /**
   * A BAND'S TAG on a front face (the face at y = yFace, facing -y: the printer's front): `text` in the stroke font (STROKE), centred on
   * (cx, zc), its unit `px` (the 3 x 5 box of the pixel font it replaced; ENGRAVE_MIN_U at least), engraved TAG_ENGRAVE into the face - read
   * left to right from the front, as the flat tags are. The unit is the band's height over 5 and a little margin, at most 1.2 mm. (The
   * tallies stand TAG_RELIEF out: raised, as they always were.)
   */
  var TAG_RELIEF = 0.6;
  function tagPx(bandMm) { return Math.min(1.2, Math.max(0.6, (bandMm - 0.6) / 5)); }
  /* maxW: the face's width - a tag wider is drawn smaller to fit, about its centre (the owner, 2026-12-08: max flow at a 1.1 step, "32.5"
     on the 9 mm fin, its last digit past the edge in the air). The point is one unit wide, not three */
  function faceTag(text, cx, zc, yFace, px, out, maxW) {
    /* the piece stands on z 0: a groove's floor (its outline's lowest point) no nearer the bed than ENGRAVE_EDGE.above */
    var lowest = 0; strokeOutline(text, Math.max(px, ENGRAVE_MIN_U), maxW, STROKE_W.eng, STROKE_W.engK, STROKE_W.engMax).pieces.forEach(function (pc) { pc.forEach(function (q) { lowest = Math.min(lowest, q[1]); }); });
    zc = Math.max(zc, ENGRAVE_EDGE.above - lowest);
    strokeWall(text, cx, zc, yFace, -1, TAG_ENGRAVE, px, maxW, out, true);
    return out;
  }
  /* ENGRAVED (the owner, 2026-12-18, the fuzzy wall printed: "Markings are a little hard to read" - raised, a wall line stands out no
     further than it is wide less 0.42, 0.2 mm at the row labels; "Yes, engrave the labels"): every wall tag is cut TAG_ENGRAVE into its
     face, its lines bolder (STROKE_W.eng), their tops leaning 45 deg down into the wall. A tag's edge wants ENGRAVE_EDGE.below over a
     sloped ceiling under it (the groove's back is that far in) and ENGRAVE_EDGE.above under a window or a top over it. */
  var TAG_ENGRAVE = 0.6, ENGRAVE_CLOSE = 0.25, ENGRAVE_MIN_U = 0.75, ENGRAVE_EDGE = { below: 1.05, above: 0.45 };
  /* a wall tag's height at unit u: its lines' 4 units and a line's width */
  function tagHeight(u) { u = Math.max(u, ENGRAVE_MIN_U); return 4 * u + Math.min(STROKE_W.engMax, Math.max(STROKE_W.eng, STROKE_W.engK * u)); }


  /**
   * TAGS (the owner, 2026-12-02: "tagged markings that match the flow input settings so there's no confusion, and can be referenced during
   * printing and off the plate"). The 3 x 5 pixel font the tags were drawn in to 2026-12-18; the dot tab's holes still are (a dot matrix
   * by design), every other tag is in the stroke font below.
   */
  var FONT = {
    '0': ['111', '101', '101', '101', '111'], '1': ['010', '110', '010', '010', '111'], '2': ['111', '001', '111', '100', '111'],
    '3': ['111', '001', '111', '001', '111'], '4': ['101', '101', '111', '001', '001'], '5': ['111', '100', '111', '001', '111'],
    '6': ['111', '100', '111', '101', '111'], '7': ['111', '001', '001', '001', '001'], '8': ['111', '101', '111', '101', '111'],
    '9': ['111', '101', '111', '001', '111'], '+': ['000', '010', '111', '010', '000'], '-': ['000', '000', '111', '000', '000'],
    '.': ['000', '000', '000', '000', '010']
  };
  /**
   * THE STROKE FONT (the owner, 2026-12-18: "Are we stuck with blocky font for all of our tests? ... would it hurt to add some cleaner
   * letters and digits going forward?" - then "let's switch everything to stroke font"). Every tag a test model carries is drawn in lines,
   * not pixels: each glyph a few polylines on a 2 x 4 grid, laid in the same 3 x 5 unit box the pixel font had (a point 1 unit wide, a unit
   * between glyphs), so every tag keeps its size and place. A line is bars `sw` wide, its bends bevelled, its free ends squared off.
   * Flat, the line is 0.72 of a unit (0.86 mm at the tags' 1.2 mm), never under 0.45; on a wall 0.8 of a unit (0.62 - 1 mm), a little
   * bolder, as its underside leans away under it (strokeWall). The whole font goes through the app's mesh checker in
   * tools/nso_calibrate_test.js 2f2, on a wall and flat, at every unit the tags use.
   */
  var STROKE = {
    '0': [[[0, 0], [2, 0], [2, 4], [0, 4], [0, 0]]],
    '1': [[[0.3, 3.3], [1, 4], [1, 0]], [[0.2, 0], [1.8, 0]]],
    '2': [[[0, 3.3], [0.6, 4], [1.4, 4], [2, 3.3], [2, 2.5], [0, 0], [2, 0]]],
    '3': [[[0, 3.5], [0.5, 4], [1.5, 4], [2, 3.5], [2, 2.6], [1.5, 2.1], [1.0, 2.1]], [[1.5, 2.1], [2, 1.6], [2, 0.5], [1.5, 0], [0.5, 0], [0, 0.5]]],
    '4': [[[0, 4], [0, 1.2], [2, 1.2]], [[1.6, 4], [1.6, 0]]],   /* open: a closed 4's sharp counter, engraved, is a sliver of wall */
    '5': [[[2, 4], [0, 4], [0, 2.3], [1.4, 2.3], [2, 1.7], [2, 0.6], [1.4, 0], [0, 0]]],
    '6': [[[1.8, 4], [0.8, 4], [0, 3], [0, 0.5], [0.5, 0], [1.5, 0], [2, 0.5], [2, 1.8], [1.5, 2.3], [0, 2.3]]],
    '7': [[[0, 4], [2, 4], [0.6, 0]]],
    '8': [[[0.5, 2.2], [0, 2.7], [0, 3.5], [0.5, 4], [1.5, 4], [2, 3.5], [2, 2.7], [1.5, 2.2], [0.5, 2.2], [0, 1.7], [0, 0.5], [0.5, 0], [1.5, 0], [2, 0.5], [2, 1.7], [1.5, 2.2]]],
    '9': [[[0.2, 0], [1.2, 0], [2, 1], [2, 3.5], [1.5, 4], [0.5, 4], [0, 3.5], [0, 2.2], [0.5, 1.7], [2, 1.7]]],
    '+': [[[0, 2], [2, 2]], [[1, 1], [1, 3]]],
    '-': [[[0, 2], [2, 2]]],
    '.': [[[1, 0]]],
    '/': [[[0, 0], [2, 4]]],
    ' ': [],
    A: [[[0, 0], [0, 3], [1, 4], [2, 3], [2, 0]], [[0, 1.8], [2, 1.8]]],
    B: [[[0, 0], [0, 4], [1.4, 4], [2, 3.4], [2, 2.6], [1.4, 2], [0, 2]], [[1.4, 2], [2, 1.4], [2, 0.6], [1.4, 0], [0, 0]]],
    C: [[[2, 3.5], [1.5, 4], [0.5, 4], [0, 3.5], [0, 0.5], [0.5, 0], [1.5, 0], [2, 0.5]]],
    D: [[[0, 0], [0, 4], [1.2, 4], [2, 3.2], [2, 0.8], [1.2, 0], [0, 0]]],
    E: [[[2, 4], [0, 4], [0, 0], [2, 0]], [[0, 2], [1.5, 2]]],
    F: [[[2, 4], [0, 4], [0, 0]], [[0, 2], [1.5, 2]]],
    G: [[[2, 3.5], [1.5, 4], [0.5, 4], [0, 3.5], [0, 0.5], [0.5, 0], [1.5, 0], [2, 0.5], [2, 1.8], [1.1, 1.8]]],
    H: [[[0, 0], [0, 4]], [[2, 0], [2, 4]], [[0, 2], [2, 2]]],
    I: [[[0.3, 4], [1.7, 4]], [[1, 4], [1, 0]], [[0.3, 0], [1.7, 0]]],
    J: [[[2, 4], [2, 0.5], [1.5, 0], [0.5, 0], [0, 0.5], [0, 1]]],
    K: [[[0, 0], [0, 4]], [[2, 4], [0.3, 2], [2, 0]]],
    L: [[[0, 4], [0, 0], [2, 0]]],
    M: [[[0, 0], [0, 4], [1, 2], [2, 4], [2, 0]]],
    N: [[[0, 0], [0, 4], [2, 0], [2, 4]]],
    O: [[[0.6, 0], [1.4, 0], [2, 0.6], [2, 3.4], [1.4, 4], [0.6, 4], [0, 3.4], [0, 0.6], [0.6, 0]]],
    P: [[[0, 0], [0, 4], [1.4, 4], [2, 3.4], [2, 2.4], [1.4, 1.8], [0, 1.8]]],
    Q: [[[0.6, 0], [1.4, 0], [2, 0.6], [2, 3.4], [1.4, 4], [0.6, 4], [0, 3.4], [0, 0.6], [0.6, 0]], [[1.2, 0.8], [2, 0]]],
    R: [[[0, 0], [0, 4], [1.4, 4], [2, 3.4], [2, 2.4], [1.4, 1.8], [0, 1.8]], [[1, 1.8], [2, 0]]],
    S: [[[2, 3.5], [1.5, 4], [0.5, 4], [0, 3.5], [0, 2.6], [0.5, 2.1], [1.5, 1.9], [2, 1.4], [2, 0.5], [1.5, 0], [0.5, 0], [0, 0.5]]],
    T: [[[0, 4], [2, 4]], [[1, 4], [1, 0]]],
    U: [[[0, 4], [0, 0.5], [0.5, 0], [1.5, 0], [2, 0.5], [2, 4]]],
    V: [[[0, 4], [1, 0], [2, 4]]],
    W: [[[0, 4], [0.4, 0], [1, 2.2], [1.6, 0], [2, 4]]],
    X: [[[0, 4], [2, 0]], [[0, 0], [2, 4]]],
    Y: [[[0, 4], [1, 2], [2, 4]], [[1, 2], [1, 0]]],
    Z: [[[0, 4], [2, 4], [0, 0], [2, 0]]]
  };
  var STROKE_W = { k: 0.72, flat: 0.45, max: 0.9, wallK: 0.8, wall: 0.62, wallMax: 1, keep: 0.42, engK: 0.9, eng: 0.75, engMax: 1.1, out: 0.3 };
  /**
   * `text`'s outline as convex pieces about (0, 0) - the box's middle - in the plane of the text (a to the right, b up): { pieces: [[a, b]...]
   * each counter-clockwise, width, height, u, sw }. Glyphs the font has not got are dropped. maxW > 0: a tag wider is drawn smaller to fit.
   */
  function strokeOutline(text, u, maxW, minSw, k, maxSw) {
    text = String(text).toUpperCase();
    var chars = text.split('').filter(function (c) { return STROKE[c]; });
    var wOf = function (c) { return c === '.' ? 1 : 3; };
    var units = chars.reduce(function (a, c) { return a + wOf(c); }, 0) + Math.max(0, chars.length - 1);
    if (maxW > 0 && units * u > maxW) u = maxW / units;
    var sw = Math.min(maxSw || STROKE_W.max, Math.max(minSw, (k || STROKE_W.k) * u)), r = sw / 2, W = units * u, H = 5 * u, pieces = [];
    var x = -W / 2;
    chars.forEach(function (c) {
      var cw = wOf(c) * u, sx = c === '.' ? 0 : (cw - sw) / 2, sy = (H - sw) / 4;
      var at = function (g) { return c === '.' ? [x + cw / 2, -H / 2 + r + g[1] * sy] : [x + r + g[0] * sx, -H / 2 + r + g[1] * sy]; };
      var lines = STROKE[c].map(function (line) { return line.map(at); }), seen = {};
      var key = function (p) { return p[0].toFixed(4) + ',' + p[1].toFixed(4); };
      lines.forEach(function (pts) { pts.forEach(function (p) { seen[key(p)] = (seen[key(p)] || 0) + 1; }); });
      lines.forEach(function (pts) {
        if (pts.length === 1) { var p = pts[0]; pieces.push([[p[0] - r, p[1] - r], [p[0] + r, p[1] - r], [p[0] + r, p[1] + r], [p[0] - r, p[1] + r]]); return; }
        var n = pts.length, closed = key(pts[0]) === key(pts[n - 1]);
        var dir = function (a, b) { var dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy); return [dx / L, dy / L]; };
        for (var i = 0; i + 1 < n; i++) {
          var a = pts[i], b = pts[i + 1], d = dir(a, b), nx = -d[1] * r, ny = d[0] * r;
          /* a free end (no other line there) squared off r past its point; an end on another line stops at the point */
          var e0 = i === 0 && !closed && seen[key(a)] === 1 ? r : 0, e1 = i + 2 === n && !closed && seen[key(b)] === 1 ? r : 0;
          var A = [a[0] - d[0] * e0, a[1] - d[1] * e0], B = [b[0] + d[0] * e1, b[1] + d[1] * e1];
          pieces.push([[A[0] - nx, A[1] - ny], [B[0] - nx, B[1] - ny], [B[0] + nx, B[1] + ny], [A[0] + nx, A[1] + ny]]);
        }
        /* each bend bevelled: the triangle between the two bars' outer corners - no corner of anything sticks out past the line */
        for (var k = closed ? 0 : 1; k < (closed ? n - 1 : n - 1); k++) {
          var P = pts[k], d1 = dir(k ? pts[k - 1] : pts[n - 2], P), d2 = dir(P, pts[k + 1]), cr = d1[0] * d2[1] - d1[1] * d2[0];
          if (Math.abs(cr) < 1e-6) continue;
          var sgn = cr > 0 ? -1 : 1;                                   /* the outer side: right of a left turn, left of a right one */
          var o1 = [-sgn * d1[1] * r, sgn * d1[0] * r], o2 = [-sgn * d2[1] * r, sgn * d2[0] * r], om = Math.hypot(o1[0] + o2[0], o1[1] + o2[1]) || 1;
          /* its third corner a little inside the bend, not on it: no side of it along a bar's end (the union leaves a spike there) */
          var ap = [P[0] - (o1[0] + o2[0]) / om * r * 0.5, P[1] - (o1[1] + o2[1]) / om * r * 0.5];
          pieces.push([ap, [P[0] + o1[0], P[1] + o1[1]], [P[0] + o2[0], P[1] + o2[1]]]);
        }
      });
      x += cw + u;
    });
    return { pieces: pieces, width: W, height: H, u: u, sw: sw };
  }
  /*
   * A TAG'S PIECES AS ONE (out.texts: where each tag's shells start and end in the soup). Dozens of bars and octagons overlapping in one
   * plane, merged in 3D, leave the mesh slivers and edges the checker fails; solidify() merges a tag's outlines in 2D (Manifold's
   * CrossSection: Clipper2) and stands the one outline up as one prism instead. It reads the plane, the lean and the outlines off the shells
   * themselves (loftShell's own order), so a soup turned or moved in place (the fuzzy wall) still merges right.
   */
  function textGroup(out, start, inside) { if (out.length > start) (out.texts = out.texts || []).push({ start: start, end: out.length, inside: !!inside }); }
  /** a closed shell between two matching outlines (lo and hi: [x, y, z] each, the same convex polygon moved), wound outward */
  function loftShell(lo, hi, out, inside) {
    markShell(out, out.length);
    var n = lo.length, tris = [];
    for (var k = 1; k + 1 < n; k++) { tris.push([hi[0], hi[k], hi[k + 1]], [lo[0], lo[k + 1], lo[k]]); }
    for (var i = 0; i < n; i++) { var j = (i + 1) % n; tris.push([lo[i], lo[j], hi[j]], [lo[i], hi[j], hi[i]]); }
    /* its signed volume says which way it came out; `inside`: wound inward (a cut, solidify() takes it away) */
    var v = 0;
    tris.forEach(function (t) { var a = t[0], b = t[1], c = t[2]; v += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]); });
    var flip = (v < 0) !== !!inside;
    tris.forEach(function (t) { var q = flip ? [t[0], t[2], t[1]] : t; q.forEach(function (p) { out.push(p[0], p[1], p[2]); }); });
    return out;
  }
  /** `text` on a flat top, from z0 up to z1, centred on (cx, cy), read from the front (-y). inside: as cuts (a stamped tag) */
  function strokeFlat(text, cx, cy, z0, z1, u, maxW, out, inside) {
    out = out || [];
    var o = strokeOutline(text, u, maxW, STROKE_W.flat), start = out.length;
    o.pieces.forEach(function (pc) {
      loftShell(pc.map(function (p) { return [cx + p[0], cy + p[1], z0]; }), pc.map(function (p) { return [cx + p[0], cy + p[1], z1]; }), out, inside);
    });
    textGroup(out, start, inside);
    o.soup = out;
    return o;
  }
  /**
   * `text` standing d out of a wall's face at y = yFace (s -1: the face looks to -y, read from the front; +1: to +y, read from behind),
   * centred on (cx, zc), sunk EMBED into the wall so it is one solid with it once merged. Its lines' tops are level and their undersides
   * lean 45 deg up and out, as wallBlock's (nothing flat hangs): solidify() builds it whole (leanMesh). A level line keeps sw - d of its
   * height at the front, so d is held to sw - STROKE_W.keep (the checker's 0.42 mm wall). The soup's own shells are straight prisms, as an
   * unmerged slicer reads them.
   */
  function strokeWall(text, cx, zc, yFace, s, d, u, maxW, out, engrave) {
    out = out || [];
    if (engrave) return engraveWall(text, cx, zc, yFace, s, d, u, maxW, out);
    var o = strokeOutline(text, u, maxW, STROKE_W.wall, STROKE_W.wallK, STROKE_W.wallMax), start = out.length;
    d = Math.max(0.2, Math.min(d, o.sw - STROKE_W.keep - 0.05));
    o.pieces.forEach(function (pc) {
      var mx = function (p) { return s < 0 ? p[0] : -p[0]; };
      var lo = pc.map(function (p) { return [cx + mx(p), yFace - s * EMBED, zc + p[1]]; });
      var hi = pc.map(function (p) { return [cx + mx(p), yFace + s * d, zc + p[1]]; });
      loftShell(lo, hi, out);
    });
    if (out.length > start) (out.texts = out.texts || []).push({ start: start, end: out.length, inside: false, lean: EMBED });
    o.soup = out; o.relief = d;
    return o;
  }
  /**
   * `text` cut d into a wall's face at y = yFace (s as strokeWall's): shells wound inward from STROKE_W.out outside the face to d in, the
   * group leaned flipped (leanMesh): each line's top slopes 45 deg down into the wall, so a level line's groove is a wedge - sw high at the
   * face, sw - d - 0.05 at its back (the bolder lines keep that above nothing). The soup's own shells are straight cuts.
   */
  function engraveWall(text, cx, zc, yFace, s, d, u, maxW, out) {
    u = Math.max(u, ENGRAVE_MIN_U);       /* smaller, a counter is narrower than the groove's closing (ENGRAVE_CLOSE) and fills in */
    var o = strokeOutline(text, u, maxW, STROKE_W.eng, STROKE_W.engK, STROKE_W.engMax), start = out.length;
    d = Math.max(0.2, Math.min(d, o.sw - 0.15));
    o.pieces.forEach(function (pc) {
      var mx = function (p) { return s < 0 ? p[0] : -p[0]; };
      var lo = pc.map(function (p) { return [cx + mx(p), yFace + s * STROKE_W.out, zc + p[1]]; });
      var hi = pc.map(function (p) { return [cx + mx(p), yFace - s * d, zc + p[1]]; });
      loftShell(lo, hi, out, true);
    });
    if (out.length > start) (out.texts = out.texts || []).push({ start: start, end: out.length, inside: true, lean: STROKE_W.out, flip: true });
    o.soup = out; o.depth = d;
    return o;
  }

  /** `text` raised from z0 to z1 in the stroke font, centred on (cx, cy), its unit px: a soup, and its width. */
  function glyphs(text, cx, cy, z0, z1, px, out) {
    var o = strokeFlat(text, cx, cy, z0, z1, px, 0, out || []);
    return { soup: o.soup, width: o.width };
  }

  /**
   * A test square with its tag: the square w x d, h tall, and in front of it (-y) a tab the square's width, tabH tall, carrying `text`
   * raised digitH over it. The tab is the square's own piece, so the value stays with it off the plate.
   */
  var TAG = { px: 1.2, depth: 9 };
  /* the PA line test's layout (Bambu Studio's): each line len mm, gap mm apart, a pad padW mm wide beside them */
  var PALINE = { len: 80, gap: 3.5, padW: 26, margin: 3 };
  /* the clarity blocks: thick enough to look through; a glass print's walls and speed (% of the profile's) */
  var CLARITY = { thick: 6, walls: 1, speed: 50 };
  /* the retraction cones' layouts (foot and tip radius, centres apart; the cluster's ring radius) */
  var RETCONE = {
    cones: { name: 'cones', r0: 5, r1: 1, apart: 34, words: 'two cones 34 mm apart' },
    needles: { name: 'needles', r0: 2, r1: 0.5, apart: 15, words: 'two needles 15 mm apart' },
    cluster: { name: 'cluster', r0: 4, r1: 0.75, apart: 12, count: 5, words: 'five cones in a ring, 14 mm apart' }
  };
  /* A SET A LENGTH (the owner, 2026-12-31: "Proceed with the cone sets per length"): banded up the height, a cone's every length sat at its
     own slimness - strings near the tip were the tip or the length, no telling which. Each length has its own whole set now, foot to tip */
  var CONESET = { h: 20, gap: 4 };
  /** `text` raised from z0 to z1 on a flat top, centred at (cx, cy), in the stroke font at unit px (shrunk to fit maxW). */
  function faceTagFlat(text, cx, cy, z0, z1, px, maxW, out) {
    strokeFlat(text, cx, cy, z0, z1, px, maxW, out);
    return out;
  }


  /*
   * STAMPED TAGS (the owner, 2026-12-04, on JAYO PETG - Clear: raised digits in clear plastic vanish, "the stringing, if any, blends right
   * into the edge"). The digits sunk into the tab instead of standing on it: the tab STAMP.floor + STAMP.depth thick, the digits' lines cut
   * STAMP.depth into it (the stroke font, 2026-12-18; to then every cell but the digits' pixels over a floor slab) - one solid once merged. A recess's sharp inside edges catch the light, and a marker rubbed
   * over it stays in the digits and wipes off the flat. The tab is STAMP.floor + STAMP.depth thick (1.2 mm: three solid layers under every
   * digit at 0.2), thicker than a raised tab, so it holds.
   */
  var STAMP = { floor: 0.6, depth: 0.6 };
  function stampedTab(x0, x1, y0, y1, text, px, out) {
    var z0 = STAMP.floor, z1 = STAMP.floor + STAMP.depth;
    box(x0, y0, 0, x1, y1, z1, out);
    /* the lines as cuts (shells wound inward), from the floor to past the top: solidify() takes them out of the tab, and the slicer's
       Positive fill rule leaves them empty even unmerged */
    strokeFlat(text, (x0 + x1) / 2, (y0 + y1) / 2, z0, z1 + 0.2, px, x1 - x0 - 2, out, true);
    return out;
  }

  /*
   * A DOT TAB (the owner, 2026-12-04, of the first layer flow test: "would it work without a built-up tab? lots of extra filament/time going
   * into just the tab, while the layers are long finished"). The tab in the square's own one layer, the number cut through it as a dot
   * matrix: each pixel of the 3 x 5 font a DOTS.hole square hole, DOTS.px apart - the bar between two holes (px - hole) keeps every bit of the
   * tab joined, so the middle of a 0, 4, 6, 8 or 9 cannot drop out as a stencil's would. On the plate the holes show the bed; off it, held to
   * the light, they shine; a marker fills them. No layer past the test's own.
   */
  var DOTS = { px: 1.5, hole: 0.9 };
  function dotTab(x0, x1, y0, y1, h, text, out) {
    var chars = String(text).split('').filter(function (c) { return FONT[c]; }), px = DOTS.px, hs = DOTS.hole;
    var cols = chars.length * 4 - 1, gx = -cols * px / 2, cy = (y0 + y1) / 2, gyTop = cy + 2.5 * px;
    var holes = [];
    chars.forEach(function (c, ch) {
      for (var r = 0; r < 5; r++) for (var k = 0; k < 3; k++) {
        if (FONT[c][r][k] !== '1') continue;
        var hx = gx + (ch * 4 + k + 0.5) * px, hy = gyTop - (r + 0.5) * px;
        holes.push([hx - hs / 2, hy - hs / 2, hx + hs / 2, hy + hs / 2]);
      }
    });
    /* the tab cut on every hole's edges into a grid; each run of cells along a row that is no hole is one box */
    var xs = [x0, x1], ys = [y0, y1];
    holes.forEach(function (q) { xs.push(q[0], q[2]); ys.push(q[1], q[3]); });
    var uniq = function (a) { a.sort(function (p, q) { return p - q; }); return a.filter(function (v, i) { return !i || v - a[i - 1] > 1e-6; }); };
    xs = uniq(xs); ys = uniq(ys);
    var inHole = function (x, y) { return holes.some(function (q) { return x > q[0] && x < q[2] && y > q[1] && y < q[3]; }); };
    for (var j = 0; j + 1 < ys.length; j++) {
      var ym = (ys[j] + ys[j + 1]) / 2;
      for (var i = 0; i + 1 < xs.length; i++) {
        if (inHole((xs[i] + xs[i + 1]) / 2, ym)) continue;
        var e = i; while (e + 2 < xs.length && !inHole((xs[e + 1] + xs[e + 2]) / 2, ym)) e++;
        box(xs[i], ys[j], 0, xs[e + 1], ys[j + 1], h, out);
        i = e;
      }
    }
    return out;
  }
  /**
   * COOLING TILES (the owner, 2026-12-08, PETG Matte: "taller versions of these tiles, so I can judge how good the adherence is with different
   * fan speeds"): one 25 mm square a fan speed, 6 mm tall, each tagged with its fan and printed at it - the part's own fan (printOver.partFan,
   * the Print card's Object scope), fixed from the layer the filament first runs the fan, overhangs and bridges too. The first layer(s) go
   * down alike, at the filament's own; then each tile's corners hold to the plate, or lift, at its fan. Lowest fan at the front left.
   */
  /* fan tiles' places: TILE.gap apart, as many to a row as the bed takes, the rows evened out, centred */
  var TILE = { size: 25, gap: 20 };
  function tileAt(ctx, k, n) {
    var S = TILE.size, G = TILE.gap, D = S + TAG.depth, fit = Math.max(1, Math.floor(((ctx.bedMm || 180) - 30 + G) / (S + G)));
    var perRow = Math.ceil(n / Math.ceil(n / fit)), rows = Math.ceil(n / perRow), r = Math.floor(k / perRow), c = k % perRow, cols = Math.min(perRow, n - r * perRow);
    return [(c - (cols - 1) / 2) * (S + G), (r - (rows - 1) / 2) * (D + G)];
  }
  /* the cones (RETCONE[shape]) on a 1 mm base, n bands of B mm up them, the bands' tallies on a fin of its own left of the cones, facing
     front, 4 mm clear of them - the retraction cones' and the quick temperature test's cluster */
  function coneLayout(shape, n, B) {
    var S = RETCONE[shape] || RETCONE.cones, H = n * B, at = [];
    if (shape === 'cluster') for (var c = 0; c < S.count; c++) { var a = Math.PI / 2 + 2 * Math.PI * c / S.count; at.push([S.apart * Math.cos(a), S.apart * Math.sin(a)]); }
    else at = [[-S.apart / 2, 0], [S.apart / 2, 0]];
    var xs = at.map(function (q) { return q[0]; }), ys = at.map(function (q) { return q[1]; });
    var cx0 = Math.min.apply(null, xs) - S.r0, cx1 = Math.max.apply(null, xs) + S.r0, cy0 = Math.min.apply(null, ys) - S.r0, cy1 = Math.max.apply(null, ys) + S.r0;
    var fw = Math.max(8, tallyWidth(n) + 2), fx1 = cx0 - 4, fx0 = fx1 - fw, out = [];
    box(fx0 - 1, Math.min(cy0, -3) - 2, 0, cx1 + 2, Math.max(cy1, 3) + 2, 1, out);          /* the base, 1 mm */
    /* each cone's seam edge facing out, away from the others - the gaps the strings are read in stay clean */
    var mx = xs.reduce(function (a, b) { return a + b; }, 0) / xs.length, my = ys.reduce(function (a, b) { return a + b; }, 0) / ys.length;
    at.forEach(function (q) { coneZ(q[0], q[1], S.r0, S.r1, 0.8, H, 48, out, Math.atan2(q[1] - my, q[0] - mx)); });
    box(fx0, -1.2, 0.8, fx1, 1.2, H, out);
    tallied(out, n, B, -1.2, -1, (fx0 + fx1) / 2);
    return out;
  }
  /* COOLING: FULL PART (the owner, 2026-12-30: "What I've noticed tells the most, is how a bridge layer goes down over sparse infill. I'd like
     to set up the tiles far enough apart so there's no fan mixing, and lay a few layers of sparse, followed by a few layers of solid, on
     repeat. I'm thinking that alone will be the most telling for cooling you can get"). A tile a fan: a solid group at the bottom, then
     `sparse` layers of the card's own infill and `solid` solid layers, `repeats` times - the last group its top. Each solid group's first
     layer lies on the sparse infill and prints as a bridge (nso_slicer.js solidEveryLayers). As many tiles as the bed takes at the Gap. */
  var COOL = { sparse: 5, solid: 3, repeats: 3, gap: 30, visit: 18 };
  /** One retraction set (RETCONE[shape]) about its own middle: a 1 mm base, the cones on it, a tab in front with `text`. { soup, w, d } */
  function coneSet(shape, text, style) {
    var S = RETCONE[shape] || RETCONE.cones, H = CONESET.h, at = [], out = [];
    if (shape === 'cluster') for (var c = 0; c < S.count; c++) { var a = Math.PI / 2 + 2 * Math.PI * c / S.count; at.push([S.apart * Math.cos(a), S.apart * Math.sin(a)]); }
    else at = [[-S.apart / 2, 0], [S.apart / 2, 0]];
    var xs = at.map(function (q) { return q[0]; }), ys = at.map(function (q) { return q[1]; });
    /* (the base past each cone's seam edge, which stands r0 x 1.42 out from its middle) */
    var m = S.r0 * 1.5 + 1, x1 = Math.max(Math.max.apply(null, xs) + m, 11), x0 = -x1, y0 = Math.min.apply(null, ys) - m, y1 = Math.max.apply(null, ys) + m;
    box(x0, y0, 0, x1, y1, 1, out);
    var mx = xs.reduce(function (a, b) { return a + b; }, 0) / xs.length, my = ys.reduce(function (a, b) { return a + b; }, 0) / ys.length;
    /* (each cone's seam edge facing out of the set, as on the banded piece: the gaps the strings are read in stay clean) */
    at.forEach(function (q) { coneZ(q[0], q[1], S.r0, S.r1, 0.8, H, 48, out, Math.atan2(q[1] - my, q[0] - mx)); });
    var tw = 11;
    if (style === 'dots') dotTab(-tw, tw, y0 - TAG.depth, y0, 1, text, out);
    else if (style === 'stamped') stampedTab(-tw, tw, y0 - TAG.depth, y0, text, TAG.px, out);
    else { box(-tw, y0 - TAG.depth, 0, tw, y0, 0.6, out); glyphs(text, 0, y0 - TAG.depth / 2, 0.6, 1.0, TAG.px, out); }
    return { soup: out, w: x1 - x0, d: y1 - y0 + TAG.depth };
  }
  /** The retraction cones, a set for each length side by side, each set its own retraction length (printOver.retractLen). */
  function coneSets(ctx, lens, shape) {
    shape = RETCONE[shape] ? shape : 'cones';
    var S = RETCONE[shape], G = CONESET.gap, one = coneSet(shape, '0', ctx.tagStyle), bed = (ctx.bedMm || 180) - 30;
    var fitX = Math.max(1, Math.floor((bed + G) / (one.w + G))), fitY = Math.max(1, Math.floor((bed + G) / (one.d + G))), cut = lens.slice(fitX * fitY);
    lens = lens.slice(0, fitX * fitY);
    var n = lens.length, cols = Math.ceil(n / fitY), perCol = Math.ceil(n / cols);
    return {
      pieces: lens.map(function (v, k) {
        var c = Math.floor(k / perCol), r = k % perCol, inCol = Math.min(perCol, n - c * perCol);
        return { name: 'Retraction ' + S.name + ' ' + v + ' mm', soup: coneSet(shape, String(v), ctx.tagStyle).soup, printOver: { retractLen: v },
                 at: [(c - (cols - 1) / 2) * (one.w + G), ((inCol - 1) / 2 - r) * (one.d + G)] };
      }),
      rows: Object.assign({}, TEST_ROWS, { retractTest: '', retractLen: '' }),
      bands: lens.map(function (v) { return { label: v + ' mm', value: v }; }),
      words: n + ' set' + (n === 1 ? '' : 's') + ' of ' + S.words + ', ' + CONESET.h + ' mm tall, each ' + (2 * S.r0) + ' mm at the foot and ' + (2 * S.r1) + ' mm at the tip, one set for each retraction length: ' + lens.join(', ') +
        ' mm. Every hop between a set\'s cones is at that set\'s length, from foot to tip. Each tab says its length.' +
        (cut.length ? ' Not on the plate: ' + cut.join(', ') + ' mm - no room. Raise Step, or print them as a second plate.' : '')
    };
  }
  /*
   * THE SUPPORT TESTS' PIECE (the owner, 2026-12-31: "Need a test or tests to dial in Top Z distance, Bottom Z distance, and Support/object
   * xy distance"; "make them 10mm above the shelf, as 5 is tight to pull with fingers if it's snug/fused"): a C on its back - a slab, a wall
   * at the back, a shelf out over the slab, the shelf's underside SUPC.open above the slab's top. The support stands on the slab (the bottom
   * distance), holds the shelf (the top distance) and runs beside the wall (the xy distance); open at the front and both sides for fingers.
   */
  var SUPC = { w: 20, wTop: 10, shelf: 15, wall: 3, slab: 2, open: 10, top: 2, lip: 3, gap: 6 };
  /** One piece about x = 0, its front at y = 0, `text` raised on its top. kind 'top' / 'bottom' / 'xy'. { soup, w, d, h } */
  function supportC(text, style, kind) {
    /* 'top': NO SLAB, AND NO TAB (the owner, 2026-12-31, the plate cut at 2.2 mm: "This is all we need for the top Z test. A little too much
       plastic ... The labels can go right on top of the pieces"): the wall and the shelf, the support on the plate.
       'bottom': the slab the shelf's own footprint and SUPC.lip in front ("Bottom Z just needs a little trimming of the excess fat"); the
       tree is planned the part first, so it stands on the slab (app-supports-card.js ownOpts).
       'xy': A POCKET (the owner's box, 2026-12-31: "for the xy distance, I'm thinking a something like this would really find the sweet
       spot") - a roof on three walls, open at the front and underneath, the support boxed in by a wall on three sides, on the plate */
    var C = SUPC, x = C.w / 2, D = C.shelf + C.wall, out = [];
    if (kind === 'xy') {
      var X = x + C.wall, Hx = C.open + C.top;
      box(-X, 0, 0, -x, D, C.open, out);                 /* the left wall */
      box(x, 0, 0, X, D, C.open, out);                   /* the right wall */
      box(-x, C.shelf, 0, x, D, C.open, out);            /* the back wall */
      box(-X, 0, C.open, X, D, Hx, out);                 /* the roof */
      faceTagFlat(text, 0, D / 2, Hx, Hx + 0.4, TAG.px, C.w - 3, out);
      return { soup: out, w: 2 * X, d: D, h: Hx };
    }
    /* THE TOP Z PIECE HALF AS WIDE (the owner, 2027-01-01, the plate an hour eleven on the A1 mini: "takes kind of long to print. thinking
       the test can be chopped down a bit further.. Enough to hold the labels. 10mm could probably work instead of 20"): SUPC.wTop */
    if (kind === 'top') x = C.wTop / 2;
    var slab = kind === 'bottom', F = slab ? C.lip : 0, z1 = slab ? C.slab : 0, z2 = z1 + C.open, H = z2 + C.top;
    if (slab) box(-x, 0, 0, x, F + D, z1, out);           /* the slab */
    box(-x, F + C.shelf, z1, x, F + D, z2, out);          /* the wall at the back */
    box(-x, F, z2, x, F + D, H, out);                     /* the shelf */
    faceTagFlat(text, 0, F + D / 2, H, H + 0.4, TAG.px, 2 * x - 2, out);
    return { soup: out, w: 2 * x, d: F + D, h: H };
  }
  /* The three support tests: which distance each C carries as its part's own (printOver), and what the others are called in the words */
  var SUPTEST = {
    supTopZ: { name: 'top Z', words: 'top Z distance - the gap between the support\'s top and the shelf\'s underside' },   /* (no slab: supportC) */
    supBottomZ: { name: 'bottom Z', words: 'bottom Z distance - the gap between the slab and the support\'s foot' },
    supXy: { name: 'XY', words: 'support/object XY distance - the gap between the support and the three walls round it' }
  };
  /** A C for each value side by side, each with `key` (supTopZ / supBottomZ / supXy) as its own; tree supports on, standing on the slab. */
  function supportPlan(ctx, key, vals) {
    var T = SUPTEST[key], G = SUPC.gap, kind = key === 'supTopZ' ? 'top' : key === 'supBottomZ' ? 'bottom' : 'xy', noSlab = kind !== 'bottom', one = supportC('0', ctx.tagStyle, kind), bed = (ctx.bedMm || 180) - 30;
    var fitX = Math.max(1, Math.floor((bed + G) / (one.w + G))), fitY = Math.max(1, Math.floor((bed + G) / (one.d + G))), cut = vals.slice(fitX * fitY);
    vals = vals.slice(0, fitX * fitY);
    var n = vals.length, rows = Math.ceil(n / fitX), perRow = Math.ceil(n / rows);
    return {
      pieces: vals.map(function (v, k) {
        var r = Math.floor(k / perRow), c = k % perRow, cols = Math.min(perRow, n - r * perRow), po = {};
        po[key] = v;
        return { name: 'Support test ' + T.name + ' ' + v + ' mm', soup: supportC(kind === 'top' ? String(v).replace(/^0\./, '.') : String(v), ctx.tagStyle, kind).soup, printOver: po,
                 at: [(c - (cols - 1) / 2) * (one.w + G), ((rows - 1) / 2 - r) * (one.d + G)] };
      }),
      supports: true,
      /* tree supports that may stand on the part; on their own layers and to the dot, so a distance that is no whole layer prints as typed */
      /* ...and the shelf's underside laid straight along it, not at Studio's 3.6 degrees (the owner, 2027-01-01: "Straighten the lines") */
      rows: Object.assign({}, TEST_ROWS, { supStyle: 'tree', supRest: !noSlab, supIndep: true, supExactGap: true, supZOverXy: false, ifaceAngle: 'straight' }),
      bands: vals.map(function (v) { return { label: v + ' mm', value: v }; }),
      words: n + ' piece' + (n === 1 ? '' : 's') + ', each ' + (kind === 'xy' ? 'a pocket ' + SUPC.w + ' mm wide, ' + SUPC.shelf + ' deep and ' + SUPC.open + ' high - a roof on three walls, open at the front and underneath - with a tree support inside it standing on the plate, a wall on three sides of it. '
          : noSlab ? 'a wall and a shelf ' + SUPC.wTop + ' x ' + SUPC.shelf + ' mm, ' + SUPC.open + ' mm over the plate, with a tree support under the shelf standing on the plate, its value on top (.15 is 0.15 mm). '
          : 'a slab, a wall at the back and a shelf ' + SUPC.w + ' x ' + SUPC.shelf + ' mm, ' + SUPC.open + ' mm over the slab, with a tree support under the shelf standing on the slab. ') +
        'Each has its own ' + T.words + ': ' + vals.join(', ') + ' mm. The other ' + (noSlab ? 'distances are' : 'two distances are') + ' the Supports rows\' for every piece. Supports are on for this test: Tree, ' + (noSlab ? '' : 'May rest on the part, ') + 'on their own layers, the gaps exact. Slice builds them. The value is on top of each piece.' +
        (cut.length ? ' Not on the plate: ' + cut.join(', ') + ' mm - no room. Raise Step, or print them as a second plate.' : '')
    };
  }
  /** One of the three support tests (key: the distance it dials in). */
  function supportTest(id, key, title, o) {
    return Object.assign({
      id: id, title: title, brim: 'none',
      plan: function (ctx, p) {
        var n = clamp(Math.round(p.bands), 1, 20), vals = [];
        for (var k = 0; k < n; k++) { var v = round(clamp(p.start + k * p.step, o.lo, o.hi), 2); if (vals.indexOf(v) < 0) vals.push(v); }
        if (p.values && p.values.length) vals = p.values.map(function (v) { return round(clamp(v, o.lo, o.hi), 2); });
        return supportPlan(ctx, key, vals);
      },
      unit: 'mm', step: 0.05,
      result: function (ctx, v) { var r = {}; r[key] = round(clamp(v, o.lo, o.hi), 2); return r; },
      resultWords: function (r) { return 'support ' + SUPTEST[key].name + ' distance ' + r[key] + ' mm'; }
    }, o);
  }
  function coolingStacks(ctx, fans, p) {
    var S = TILE.size, G = clamp(Math.round(num(p.gap, COOL.gap)), 10, 80), sp = clamp(Math.round(num(p.sparse, COOL.sparse)), 1, 50);
    var so = clamp(Math.round(num(p.solid, COOL.solid)), 1, 20), rp = clamp(Math.round(num(p.repeats, COOL.repeats)), 1, 20);
    var f1 = num(ctx.firstLayerMm, 0.2), h = num(ctx.layerMm, 0.2), layers = so + rp * (sp + so), H = round(f1 + (layers - 1) * h, 3);
    var bed = (ctx.bedMm || 180) - 30, D = S + TAG.depth;
    var fitX = Math.max(1, Math.floor((bed + G) / (S + G))), fitY = Math.max(1, Math.floor((bed + G) / (D + G))), cut = fans.slice(fitX * fitY);
    fans = fans.slice(0, fitX * fitY);
    var n = fans.length, rows = Math.ceil(n / fitX), perRow = Math.ceil(n / rows);
    return {
      pieces: fans.map(function (f, k) {
        var r = Math.floor(k / perRow), c = k % perRow, cols = Math.min(perRow, n - r * perRow);
        return { name: 'Cooling tile ' + f + ' % fan', soup: tagged(S, S, H, String(f), 0.6, 0.4, ctx.tagStyle),
                 /* ...and A TILE AT A TIME, 18 layers a visit, the front row first (the owner, 2027-01-01: a layer of sparse went down so fast
                    the fan never stayed on a tile; "the order is front of plate rows to back ... we marked 18 for the cascade cap") */
                 printOver: { partFan: f, solidEvery: sp, solidRun: so, botLayers: so, botThick: 0, topLayers: so, topThick: 0, visitLayers: COOL.visit },
                 at: [(c - (cols - 1) / 2) * (S + G), ((rows - 1) / 2 - r) * (D + G)] };
      }),
      /* (from the third layer, the first two at the first layers fan - as the tiles have had it since 2026-12-10) */
      rows: Object.assign({}, TEST_ROWS, { fanMax: '', fanOff: FIRST_FAN_LAYERS }),
      bands: fans.map(function (v) { return { label: v + ' % fan', value: v }; }),
      words: n + ' tile' + (n === 1 ? '' : 's') + ', 25 mm square and ' + H + ' mm tall (' + layers + ' layers), ' + G + ' mm apart, each at its own part fan from the third layer up: ' + fans.join(', ') +
        ' %. Inside each: ' + so + ' solid layer' + (so === 1 ? '' : 's') + ', then ' + sp + ' of the card\'s sparse infill and ' + so + ' solid, ' + rp + ' time' + (rp === 1 ? '' : 's') +
        ' - every solid group starts as a bridge over the infill. After the first layers the tiles print one at a time, the front row first, each ' + Math.min(COOL.visit, layers) + ' layers before the head goes to the next' + (layers - 2 > COOL.visit ? ', then the rest the same way' : '') + ': the fan stays on one tile. The fan changes on the way between tiles, with a short stop off them for it to get there. Each tab says its fan.' +
        (cut.length ? ' Not on the plate: ' + cut.join(', ') + ' % - no room at this Gap. Raise Step, lower Gap, or print them as a second plate.' : '')
    };
  }
  function tagged(w, d, h, text, tabH, digitH, style) {
    if (style === 'dots') return dotTab(-w / 2, w / 2, -TAG.depth, 0, h, text, box(-w / 2, 0, 0, w / 2, d, h));
    var out = box(-w / 2, 0, 0, w / 2, d, h);
    if (style === 'stamped') return stampedTab(-w / 2, w / 2, -TAG.depth, 0, text, TAG.px, out);
    box(-w / 2, -TAG.depth, 0, w / 2, 0, tabH, out);
    glyphs(text, 0, -TAG.depth / 2, tabH, tabH + digitH, TAG.px, out);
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
  /* THE MAX FLOW BAR'S WALL: two lines, one each face, nothing between (the owner's bar, 2026-12-06: at 1.2 mm a third of it was gap infill,
     which at 32 mm3/s asked 891 mm/s of a 500 mm/s printer - those lines ran at half the band's flow and blurred where it fails) */
  /* ...and now ONE line (the owner, 2026-12-07: four P1S runs of the two-line track held from 7 to 38 mm3/s; MakerWorld's one-wall track tore
     at 26 on the first try - two thin lines side by side prop each other up past the hotend, one has nothing to lean on). The wall is the
     card's outer wall line width (MAXFLOW_WALL where it has none). No fin since 2026-12-08: read by layer (the owner: "the layer reading will
     be sufficient, and accurate" - a number every five bands was too coarse to place the break), the loop one clean wall all round */
  /* THE TOP A BAND CAN REACH (mm3/s, 5 % kept back): the flow a wall line carries at the printer's top speed. That speed is each axis's
     on a Cartesian printer (printer_structure i3, ctx.perAxis - the A1 mini): a line along one axis tops out at it, a line on the diagonal -
     the racetrack's straights - at its sqrt 2, the two axes sharing the move. A CoreXY (the P1S) is held to the plain top: its diagonal is
     one motor's (its track topped out near 36 mm3/s, 2026-12-07) (the owner's A1 mini, 2026-12-08: the horseshoe's straights, along X and Y,
     "topped out" past 35.8 mm3/s, and the racetrack in the same PETG ran on to break at layer 103, about 40 mm3/s) */
  function maxflowTop(ctx, diagonal) {
    var h = num(ctx.layerMm, 0.2), w = num(ctx.wallMm, 0.42);
    return round(num(ctx.maxXY, 500) * (diagonal && ctx.perAxis ? Math.SQRT2 : 1) * ((w - h) * h + Math.PI * h * h / 4) * 0.95, 1);
  }
  var MAXFLOW_WALL = 0.42;
  /* THE MAX FLOW TESTS' OWN LAYER AND LINE (the owner, 2026-12-13, a 0.2 nozzle on the A1 mini: "I'd like all of the max flow tests to start at
     a usable number, and work up to a number that will potentially break the track ... It's been challenging to find the tracks that will
     sound faster and faster as they go - as some of them reach top speed early"): at the card's 0.1 mm and 0.22 line the printer's top
     speed carried 13.3 mm3/s, and every band past it printed alike. A hotend's melt is what is tested, not the line's shape: the test prints
     at the nozzle's thickest layer (its max_layer_height, else 0.7 of it) and a line half again its width - 0.14 / 0.30 on a 0.2 nozzle
     (about 25 mm3/s on the A1 mini's diagonal), 0.28 / 0.60 on a 0.4 (72 on the P1S) - the card's rows put back when it is locked */
  function maxflowGeom(ctx) {
    var nz = num(ctx && ctx.nozzle, 0.4), cap = round(nz * 0.7, 2), ml = num(ctx && ctx.maxLayerMm, cap);
    return { layer: round(Math.min(ml > 0 ? ml : cap, cap), 2), wall: round(nz * 1.5, 2) };
  }
  /* THE WAVES TEST'S VALUES: one of each wave lever, held to its row's range (app-print.js EXTRA_ROWS), and in words */
  /* THE WAVES TEST'S VALUES: one of each wave lever and of each floor lever, held to its row's range (app-print.js EXTRA_ROWS), and in words.
     The floor (the owner, 2026-12-08: "the wave test have a floor option that can be dialed in ... find a max clean wave+floor combo"): the
     layers laid over the band as its floor - 0 the band alone - and how they go down; the reach, how far out the band goes */
  /* THE PROFILE'S OWN, SHOWN (the owner, 2026-12-20: "actually display the current profile setting number ... rather than a 0. That way I
     have a reference point to adjust from"): a field whose 0 / -1 means "the profile's" (f.own) is left empty while it holds that, its
     placeholder the number it stands for now - the card's row, else the filament's or the profile's. Empty is f.own (paramsOf), so the
     print and the saved values still follow the profile; a number typed in is the test's own. */
  var OWN = {
    temp: function (ctx) { return num(ctx.rows && ctx.rows.nozzleTemp, num(ctx.base && ctx.base.nozzleTemp, NaN)); },
    fan: function (ctx) {
      var r = ctx.rows || {}, pf = num(r.partFan, -1);
      if (pf >= 0) return pf;
      var c = ctx.cooling || {}, lo = num(c.fan_min_speed, NaN), hi = num(c.fan_max_speed, NaN), cap = num(r.fanMax, num(ctx.base && ctx.base.fanMax, NaN));
      if (!isFinite(lo) || !isFinite(hi)) return NaN;
      if (isFinite(cap)) { lo = Math.min(lo, cap); hi = Math.min(hi, cap); }
      return lo === hi ? lo : Math.min(lo, hi) + '-' + Math.max(lo, hi);
    },
    solidSpeed: function (ctx) { return num(ctx.solidSpeed, NaN); },
    wallSpeed: function (ctx) { return num(ctx.rows && ctx.rows.outerSpeed, num(ctx.outerWallSpeed, NaN)); },
    walls: function (ctx) { return num(ctx.rows && ctx.rows.walls, num(ctx.wallLoops, NaN)); }
  };
  /* the floor's own pattern (the owner, 2026-12-20: "I need to test Hilbert-curve floors and other patterns"); 'profile': the solid infill's */
  /* (the names a floor list takes - the slicer's FLOOR_LIST_NAMES) */
  var FLOOR_LIST = { wave: 'wave', waves: 'wave', tie: 'wave', tied: 'wave', profile: 'profile', zigzag: 'zigzag', rectilinear: 'zigzag', rect: 'zigzag', lines: 'zigzag',
    monotonic: 'monotonic', monotonicline: 'monotonicline', concentric: 'concentric', archimedeanchords: 'archimedeanchords', chords: 'archimedeanchords',
    hilbertcurve: 'hilbertcurve', hilbert: 'hilbertcurve', octagramspiral: 'octagramspiral', octagram: 'octagramspiral',
    wavescales: 'wavescales', scales: 'wavescales', herringbone: 'herringbone', chevron: 'chevron', fishbone: 'fishbone' };
  var FLOOR_PATTERNS = { profile: 'the profile\'s pattern', zigzag: 'rectilinear', monotonic: 'monotonic', monotonicline: 'monotonic line', concentric: 'concentric',
                         archimedeanchords: 'archimedean chords', hilbertcurve: 'hilbert curve', octagramspiral: 'octagram spiral',
                         /* NSO's own motifs (nso_slicer.js motifFill; the owner, 2026-12-22), drawn Pattern size big */
                         wavescales: 'wave scales', herringbone: 'herringbone', chevron: 'chevron', fishbone: 'fishbone' };
  var MOTIF_FLOORS = { wavescales: 1, herringbone: 1, chevron: 1 };
  var WAVE_TIE_LAG_CAL = 2;   /* the slicer's WAVE_TIE_LAG: a level is laid this many fronts behind the one under it (nso_slicer.js) */

  /*
   * THE STEP-BACK STAIRS (the Step-back limit's quick reading; nso_slicer.js stepProbePaths lays them, and reads off the part where the foot
   * is and how far each strip climbs - so the part is drawn here as that lays it, STEP_STAIR its STEP_PROBE). In a stair's own frame the foot
   * - the row the nozzle dips to - is y = 0 and the stair stands toward -y: level m's front line (2m + 1) rows back, odd levels half a row
   * more; the stair's body ends 4 rows behind the top level's front; behind it rails, one line every 4 mm, out to some 29 mm - the ground
   * the sweep has covered. Along x, a strip for each value, lowest first, in groups of five with a slot between, to count by.
   */
  /* NO TALLER THAN 20 LEVELS (the owner's P1S, 2026-12-24: strips to 24 levels, 4.8 mm - "the front face of the toolhead popped off right where
     this print ended, and it auto paused. So we definitely found a physical limit"): past it the toolhead's own body arrives */
  var TEST_PIECE = /^(First layer (flow )?test|Top surface flow test|Temperature tower|Max flow bar|Max flow ring|Max flow track|Max flow horseshoe|PA tower|Flow ratio test|Cooling box|Cooling steps|Cooling tile|Retraction pins|Retraction (cones|needles|cluster)|Temperature cluster|Clarity block|PA line|First layers fan tile|Elephant foot block|Z offset disc|Shrinkage piece|Bridge flow frame|Bed temperature pad|Wave band|Wave stair|Step-back|Nonplanar dome|Torture test|Outer wall speed|Inner wall speed|Small perimeters|Fuzzy skin|Walls and infill block|Ironing (card|tile|dome)|Support test)\b/;
  var STEP_MAX_LEVELS = 20;
  /* ...AND THE CASCADE CLIMBS NO MORE THAN 10 LAYERS AT A TIME (the same print: the back of the toolhead marks from 10 levels, the left from 12;
     the owner: "cap the cascade at 10"): the floors and the Cascade Layers after them - or, in phases, a phase (nso_slicer.js WAVE_BUILD_MAX_CLIMB) */
  /* ...on the P1S; 18 on the A1 mini, its own stairs clean to there on all four sides (the owner, the same day) */
  var CASCADE_CLIMB = { p1s: 10, a1mini: 18 };
  function cascadeMaxClimb(printer) { return CASCADE_CLIMB[printer || (typeof state !== 'undefined' && state ? state.plate : '')] || CASCADE_CLIMB.p1s; }   // eslint-disable-line no-undef
  /* a nonplanar dome's curve rises no more than this, mm (the Nonplanar domes test): under where the toolhead's body arrives */
  var DOME_MAX_RISE = 4;
  /** A dome, Z-up about its own centre: a disc `base` mm thick, D mm across, and on it a cap of a sphere whose slope at the rim is aDeg. */
  function domeSoup(D, base, aDeg, out) {
    out = out || [];
    markShell(out, out.length);
    var a = aDeg * Math.PI / 180, r0 = D / 2, R = r0 / Math.sin(a), zc = base - R * Math.cos(a), segs = 96, rings = 24;
    var tri = function (p, q, r) { out.push(p[0], p[1], p[2], q[0], q[1], q[2], r[0], r[1], r[2]); };
    var at = function (i, k) { var rr = r0 * i / rings, t = 2 * Math.PI * k / segs; return [rr * Math.cos(t), rr * Math.sin(t), zc + Math.sqrt(R * R - rr * rr)]; };
    for (var k = 0; k < segs; k++) {
      var t0 = 2 * Math.PI * k / segs, t1 = 2 * Math.PI * (k + 1) / segs, p0 = [r0 * Math.cos(t0), r0 * Math.sin(t0)], p1 = [r0 * Math.cos(t1), r0 * Math.sin(t1)];
      tri([0, 0, 0], [p1[0], p1[1], 0], [p0[0], p0[1], 0]);                                                               /* the bottom */
      tri([p0[0], p0[1], 0], [p1[0], p1[1], 0], [p1[0], p1[1], base]); tri([p0[0], p0[1], 0], [p1[0], p1[1], base], [p0[0], p0[1], base]);   /* the disc's side */
      tri(at(0, 0), at(1, k), at(1, k + 1));                                                                               /* the cap: its crown, then ring by ring out to the rim */
      for (var i = 1; i < rings; i++) { tri(at(i, k), at(i + 1, k), at(i + 1, k + 1)); tri(at(i, k), at(i + 1, k + 1), at(i, k + 1)); }
    }
    return out;
  }
  var STEP_STAIR = { strip: 2, slot: 1, group: 5, edge: 0.6, foot: 2, bodyRows: 4, railPitch: 4, railEnd: 1, reach: 29, apart: 50, over: 15 };
  function stepStairGeom(ctx, vals) {
    var S = STEP_STAIR, h = ctx.layerMm || 0.2, w = num(ctx.wallMm, 0.42), sp = w - h * (1 - Math.PI / 4), N = vals[vals.length - 1];
    var pos = function (m) { return (WAVE_TIE_LAG_CAL * m + 1 + (m % 2 ? 0.5 : 0)) * sp; };
    var ws = vals.length > 10 ? Math.max(1.5, round(10 * S.strip / vals.length, 1)) : S.strip;
    var xs = vals.map(function (v, k) { var x = S.edge + k * ws + Math.floor(k / S.group) * S.slot; return [x, x + ws]; });
    var back = -pos(N) - S.bodyRows * sp, rails = [];
    for (var y = back - S.railPitch; ; y -= S.railPitch) { rails.push(y); if (y <= -S.reach + 0.5) break; }
    return { h: h, w: w, sp: sp, N: N, pos: pos, ws: ws, xs: xs, back: back, rails: rails, x1: xs[xs.length - 1][1] + S.edge, y0: rails[rails.length - 1] - S.railEnd - 0.2, y1: S.foot };
  }
  function stepStairs(ctx, vals, speed) {
    var S = STEP_STAIR;
    vals = vals.slice().sort(function (a, b) { return a - b; });
    /* (two layers of base - the first and one more - and the layer the nozzle dips to: whatever the layer heights, the stair's levels land on layers) */
    var G = stepStairGeom(ctx, vals), base = round(num(ctx.firstLayerMm, 0.2) + G.h, 4), zb = base + G.h, cx = G.x1 / 2, cy = (G.y0 + G.y1) / 2;
    /* toward the front (the stair's own frame), the right, the back, the left: the frame turned a quarter each, the piece out on its own side */
    var sides = [['front', 0, -1], ['right', 1, 0], ['back', 0, 1], ['left', -1, 0]];
    var out = [];
    sides.forEach(function (sd, q) {
      var put = function (x0, y0, z0, x1, y1, z1) {
        var c = [[x0 - cx, y0 - cy], [x1 - cx, y1 - cy]].map(function (pt) {
          var r = q === 0 ? pt : q === 1 ? [-pt[1], pt[0]] : q === 2 ? [-pt[0], -pt[1]] : [pt[1], -pt[0]];
          return [r[0] + sd[1] * S.apart, r[1] + sd[2] * S.apart];
        });
        box(Math.min(c[0][0], c[1][0]), Math.min(c[0][1], c[1][1]), z0, Math.max(c[0][0], c[1][0]), Math.max(c[0][1], c[1][1]), z1, out);
      };
      put(0, G.y0, 0, G.x1, G.y1, zb);                                             /* the base, and the layer the nozzle dips to */
      for (var m = 1; m <= G.N; m++) {                                             /* the stair's body: level m over every strip that tall, a group at a time */
        var k0 = 0; while (vals[k0] < m) k0++;
        for (var g0 = Math.floor(k0 / S.group) * S.group; g0 < vals.length; g0 += S.group) {
          var ka = Math.max(k0, g0), kb = Math.min(vals.length, g0 + S.group) - 1;
          put(G.xs[ka][0], G.back - G.w / 2, zb + (m - 1) * G.h, G.xs[kb][1], -G.pos(m) + G.w / 2, zb + m * G.h);
        }
      }
      vals.forEach(function (v, k) { G.rails.forEach(function (y) { put(G.xs[k][0], y - G.w / 2, zb, G.xs[k][1], y + G.w / 2, zb + v * G.h); }); });   /* the rails, each strip's as tall as it */
    });
    return {
      /* one piece, four islands: the slicer builds them together, a level at a time (stepProbePaths) */
      pieces: [{ name: 'Step-back stairs', soup: out, at: [0, 0], printOver: { stepLevels: G.N, stepAt: base, stepSpeed: speed, stepProbe: 1 } }],
      rows: Object.assign({}, TEST_ROWS, { timelapse: false }),
      bands: vals.map(function (v) { return { label: v + (v === 1 ? ' level' : ' levels'), value: v }; }),
      words: '4 stairs, ' + round(G.x1, 1) + ' x ' + round(G.y1 - G.y0, 1) + ' mm, one toward each side of the nozzle - the front, the right, the back and the left of the bed, each out on its own side, its stair rising toward the bed\'s edge. ' +
        'Each is ' + vals.length + ' strips side by side, ' + vals.join(', ') + ' levels tall (' + round(vals[0] * G.h, 2) + ' to ' + round(G.N * G.h, 2) + ' mm), the lowest at one end' +
        (vals.length > S.group ? ', in groups of ' + S.group + ' with a slot between' : '') + '; each level stands ' + WAVE_TIE_LAG_CAL + ' rows behind the one under it, and thin rails behind the stair stand for the ground already covered. ' +
        'All four are built together, a level at a time; after each level the nozzle comes down to the foot of each and runs along it at ' + speed + ' mm/s, ' + S.over + ' mm past each end, laying nothing.'
    };
  }
  var WAVE_KEYS = { speed: 'waveSpeed', waveWalls: 'waveWalls', waveWall: 'waveWallSpeed', accel: 'waveAccel', fan: 'waveFan', spacing: 'waveSpacing', flow: 'waveFlow', temp: 'waveTemp', turnLen: 'waveTurnLen', turnSpeed: 'waveTurnSpeed', coast: 'waveCoast',
                    floors: 'waveFloorLayers', floorSpeed: 'waveFloorSpeed', floorWallSpeed: 'waveFloorWallSpeed', floorFan: 'waveFloorFan', fillFirst: 'waveFloorFillFirst',
                    floorWalls: 'waveFloorWalls', along: 'waveFloorAlong', dash: 'waveFloorDash', gap: 'waveFloorGap', reach: 'waveReach',
                    /* tied above as it grows (the owner, 2026-12-18: "building the wave and stepping up to lay the floor in one sequence") */
                    tie: 'waveTie',
                    /* watch band lines (the owner's sketch, 2026-12-29): the wave's lines in pairs, the second walling the first's ends in */
                    links: 'waveLinks',
                    /* the tied floors' perimeter, laid last round each floor (the owner, 2026-12-19: "just the floor above it") - with the tie only */
                    perim: 'waveOutline',
                    /* the cap only so far back from the ledge, and faster on the post (the owner, 2026-12-19: "speed up on the pillar portion ...
                       but still keep it from breaking at that ledge") - 0: the whole post, at the wave's speed */
                    capDepth: 'waveCapDepth', capSpeed: 'waveCapSpeed', ease: 'waveEase', easeSpeed: 'waveEaseSpeed', easeTo: 'waveEaseTo', floorPattern: 'waveFloorPattern', floorList: 'waveFloorPatterns', patternSize: 'waveFloorPatternSize',
                    /* build above as it goes (the owner, 2026-12-20: "print this entire built up wave in a stepped ... as-it-goes way from wave to
                       top surface, infill and all"): the layers over the band laid with it - a strip of each every buildStep mm, each layer
                       buildBack mm behind the one below; buildLayers: how many up (0: all) */
                    build: 'waveBuildUp', buildStep: 'waveBuildStep', buildBack: 'waveBuildBack', buildLead: 'waveBuildLead', floorLeads: 'waveFloorLeads', buildLayers: 'waveBuildLayers', buildPhase: 'waveBuildPhase', topLines: 'waveBuildTopLines' };
  /* (Floor fill first and Floor along the waves: off for good - the owner, 2026-12-19: "We can remove the floor fill before walls/floor along
     the walls tickers under waves. Tie above as it grows is the default mode we need to build from". The floor is tied as the band grows) */
  /* A PATTERN BOX FOR EACH FLOOR (the owner, 2026-12-22: "No text input. If one floor is selected, provide a floor 1: selection box for
     pattern. If 2 floors are selected, open a floor 2 ... everything is in view and no mystery settings"): as many boxes as Floor layers
     says, Floor 1 the one on the wave; what they hold is the list (cal-waves-floorList, unseen) the test is planned from. A new box
     starts as the floor under it - the first as Wave lines with the tie on, Rectilinear without */
  function waveFloorBoxes(changed) {
    var box = $('cal-waves-floorSel'), hid = $('cal-waves-floorList'), fe = $('cal-waves-floors'), tpl = $('cal-waves-floorOpts'), tie = $('cal-waves-tie');
    if (!box || !hid || !fe || !tpl) return;
    var n = Math.max(0, Math.min(30, Math.round(parseFloat(fe.value) || 0)));
    var have = [].map.call(box.querySelectorAll('select'), function (se) { return se.value; });
    var from = changed ? have : String(hid.value || '').split(',').map(function (t) { return t.trim().split(' ')[0]; }).filter(Boolean);
    var vals = [];
    for (var i = 0; i < n; i++) vals.push(from[i] || vals[i - 1] || (tie && tie.checked ? 'wave' : 'zigzag'));
    if (have.length !== n || have.join() !== vals.join()) {
      box.textContent = '';
      vals.forEach(function (v, i) {
        var lab = document.createElement('label'), se = document.createElement('select');
        lab.className = 'vp-bend-field'; lab.htmlFor = 'cal-waves-floor-' + (i + 1); lab.textContent = 'Floor ' + (i + 1) + (i === 0 ? ' (on the wave)' : '');
        se.id = 'cal-waves-floor-' + (i + 1); se.className = 'vp-select'; se.autocomplete = 'off';
        se.title = 'Floor ' + (i + 1) + '\'s pattern.' + (i === 0 ? ' The floor laid straight onto the wave.' : '');
        se.appendChild(tpl.content.cloneNode(true)); se.value = v; if (se.selectedIndex < 0) se.value = 'zigzag';
        se.addEventListener('change', function () { waveFloorBoxes(true); });
        lab.appendChild(se); box.appendChild(lab);
      });
    }
    var list = [].map.call(box.querySelectorAll('select'), function (se) { return se.value; }).join(', ');
    if (hid.value !== list) { hid.value = list; if (changed) { hid.dataset.touched = '1'; hid.dispatchEvent(new Event('change', { bubbles: true })); } }
    waveFloorLeadBoxes(changed);
    waveCardNote();
  }
  /* A HEAD START FOR EACH FLOOR, under Head start (the owner, 2026-12-25: "Right now head start works between wave and floor one only"): Floor 1's
     is Head start; a box for each floor after it, how far it stays behind the floor below. Empty: Step back, shown in grey. On the card only
     where it does something - with Cascade, and not for a floor tied to the wave */
  function waveFloorLeadBoxes(changed) {
    var box = $('cal-waves-floorLeadSel'), hid = $('cal-waves-floorLeads'), sel = $('cal-waves-floorSel'), bld = $('cal-waves-build'), tie = $('cal-waves-tie'), bk = $('cal-waves-buildBack');
    if (!box || !hid || !sel) return;
    var pats = [].map.call(sel.querySelectorAll('select'), function (se) { return se.value; }), n = Math.max(0, pats.length - 1), tied = 0;
    while (tie && tie.checked && tied < pats.length && pats[tied] === 'wave') tied++;
    var ins = function () { return [].slice.call(box.querySelectorAll('input')); };
    var from = changed ? ins().map(function (el) { return el.value; }) : String(hid.value || '').split(',').map(function (t) { return +t > 0 ? String(+t) : ''; });
    while (ins().length > n) box.removeChild(box.lastChild);
    for (var i = ins().length; i < n; i++) {
      var lab = document.createElement('label'), el = document.createElement('input'), u = document.createElement('span');
      lab.className = 'vp-bend-field'; lab.htmlFor = el.id = 'cal-waves-floorLead-' + (i + 2); lab.textContent = 'Floor ' + (i + 2) + ' head start';
      el.type = 'number'; el.min = '0'; el.step = '1'; el.inputMode = 'decimal'; el.autocomplete = 'off'; u.textContent = 'mm';
      el.title = 'With Cascade: how far Floor ' + (i + 2) + ' stays behind Floor ' + (i + 1) + ', mm. Everything above it moves back with it. Empty, or less than Step back: Step back.';
      el.addEventListener('change', function () { waveFloorLeadBoxes(true); });
      lab.appendChild(el); lab.appendChild(u); box.appendChild(lab);
    }
    ins().forEach(function (el, j) {
      if (!changed || el.value === '') el.value = from[j] || '';
      el.placeholder = bk ? bk.value || bk.placeholder : '';
      el.parentNode.hidden = !(bld && bld.checked) || j + 2 <= tied;
    });
    box.hidden = !ins().some(function (el) { return !el.parentNode.hidden; });
    var list = ins().map(function (el) { return Math.max(0, parseFloat(el.value) || 0); });
    while (list.length && !list[list.length - 1]) list.pop();
    list = list.join(', ');
    if (hid.value !== list) { hid.value = list; if (changed) { hid.dataset.touched = '1'; hid.dispatchEvent(new Event('change', { bubbles: true })); } }
  }
  /* WHAT THE PRINT CARD ADDS TO THE PIECE, SAID ON THE WAVES CARD (the owner, 2026-12-22: "the amount of print card settings that are hidden
     in a wave test are insane" - a bridge layer in the middle of the stack, from Top layers and the sparse infill): the layers of Build
     above counted out - sparse, the bridge layer over it, solid, the top - and the card's rows they come from */
  function waveCardNote() {
    var out = $('cal-waves-card-note');
    if (!out) return;
    var num0 = function (id, d) { var el = $(id), v = el ? parseFloat(el.value !== '' ? el.value : el.placeholder) : NaN; return isFinite(v) ? v : d; };
    var txt = function (id) { var el = $(id); return el && el.selectedIndex >= 0 ? el.options[el.selectedIndex].textContent.trim() : el ? String(el.value) : ''; };
    var h = num0('cal-waves-layer', 0.2), above = Math.round(num0('cal-waves-above', 0) / h), walls = num0('cal-waves-walls', 2), dens = num0('cal-waves-density', 15);
    var top = Math.round(num0('cal-waves-topLayers', 5));
    var floors = Math.max(0, Math.round(num0('cal-waves-floors', 0))), build = $('cal-waves-build') && $('cal-waves-build').checked;
    var lines = [];
    if (above > 0) {
      var sparse = dens > 0 && dens < 100 ? Math.max(0, above - top) : 0, shell = above - sparse;
      var parts = [], extra = sparse > 0 ? Math.min(sparse, Math.max(0, Math.round(num0('cal-waves-botLayers', 3)) - 1 - floors)) : 0;
      if (extra > 0) { sparse -= extra; parts.push(extra + ' solid (' + txt('cal-waves-floorPattern') + ', Pattern above the floors: Bottom layers counts the wave and the floors, and asks for ' + extra + ' more)'); }
      if (dens === 0 && above > top) { parts.push((above - top) + ' hollow (' + walls + ' wall' + (walls === 1 ? '' : 's') + ', nothing inside; the pillar under the wave is solid)'); shell = top; }
      if (sparse > 0) { parts.push(sparse + ' of ' + dens + ' % ' + txt('cal-waves-infill').toLowerCase() + ' infill'); parts.push('1 bridge layer over it (' + (txt('cal-waves-bridgePat') || 'Straight lines').toLowerCase() + ', Bridge layer pattern)'); shell--; }
      if (shell > 1) parts.push((shell - 1) + ' solid (' + (build ? txt('cal-waves-floorPattern') + ', Pattern above the floors' : txt('slice-set-solid-pattern') + ', the Print card\'s Internal solid infill') + ')');
      if (shell > 0) parts.push('the top (' + (build ? ($('cal-waves-topLines') && $('cal-waves-topLines').checked ? 'straight lines' : txt('cal-waves-floorPattern')) : txt('slice-set-top-pattern')) + ')');
      lines.push('Build above is ' + above + ' layer' + (above === 1 ? '' : 's') + ' over the ' + (floors ? floors + ' floor' + (floors === 1 ? '' : 's') : 'wave') + ': ' + parts.join(', then ') + '.');
    } else lines.push('Nothing is built above the ' + (floors ? 'floors: the last floor is the top' : 'wave') + '.');
    lines.unshift('Above the wave: ' + (floors ? floors + ' floor' + (floors === 1 ? '' : 's') + ' + ' : '') + above + ' layer' + (above === 1 ? '' : 's') + ' = ' + (floors + above) + ' layers.');
    if (build) {
      var CASCADE_MAX_CLIMB = cascadeMaxClimb(), cl = Math.round(num0('cal-waves-buildLayers', 0)), ph = Math.round(num0('cal-waves-buildPhase', 0));
      if (ph > CASCADE_MAX_CLIMB) lines.push('Phased Layers ' + ph + ' is cut to ' + CASCADE_MAX_CLIMB + ': the cascade climbs no more than ' + CASCADE_MAX_CLIMB + ' layers at a time (the toolhead\'s clearance, from the Step-back limit test).');
      else if (!(ph > 0) && floors + cl > CASCADE_MAX_CLIMB) lines.push('Cascade Layers ' + cl + ' is cut to ' + Math.max(0, CASCADE_MAX_CLIMB - floors) + ': the floors and the layers after them are no more than ' + CASCADE_MAX_CLIMB + ' a climb (the toolhead\'s clearance, from the Step-back limit test). For more, use Phased Layers.');
      ph = Math.min(ph, CASCADE_MAX_CLIMB);
      /* (phases that overlap need layers to overlap: Cascade Layers left at one phase's is one phase) */
      if (ph > 0) { var nPh = Math.ceil(Math.min(floors + cl, floors + above) / ph); lines.push('The cascade is ' + nPh + ' phase' + (nPh === 1 ? '' : 's') + ' of up to ' + ph + ' layers' + (nPh === 1 ? ': for a second, Cascade Layers over ' + Math.max(0, ph - floors) + (above + floors > ph ? '' : ' and a taller Build above') : '') + '.'); }
    }
    var ww = num0('cal-waves-waveWalls', 0), fl1 = $('cal-waves-floorList') ? String($('cal-waves-floorList').value) : '', tieOn = $('cal-waves-tie') && $('cal-waves-tie').checked;
    if (ww > 0 && !waveWallLaid({ waveWalls: ww, tie: tieOn, floors: floors, floorList: fl1, build: build, above: above, buildLead: num0('cal-waves-buildLead', 0), reach: num0('cal-waves-reach', 30) })) lines.push('Wave walls are not laid: with a cascade on the wave, the nozzle cannot get back down to its edge. For them, untick Cascade or give it a Head start of the whole Reach (' + num0('cal-waves-reach', 30) + ' mm).');
    /* (a tied floor and walls round the wave: the floor's own walls are as many as it takes to clear the nozzle, nso_slicer.js rimWalls) */
    var tiedF = 0, flT = fl1.split(','); if (tieOn) while (tiedF < Math.min(floors, flT.length) && /^\s*wave/.test(flT[tiedF])) tiedF++;
    if (ww > 0 && tiedF > 0 && waveWallLaid({ waveWalls: ww, build: build, floors: floors, above: above, buildLead: num0('cal-waves-buildLead', 0), reach: num0('cal-waves-reach', 30) }))
      lines.push('Wave walls with ' + (tiedF === 1 ? 'a floor' : tiedF + ' floors') + ' tied: the wave and ' + (tiedF === 1 ? 'the floor' : 'the floors') + ' first, then the wave\'s walls, then each floor\'s, the outer one last. A tied floor stops short of the edge to let the nozzle back down, and gets at least 3 walls of its own to fill that, more on each floor up; Floor perimeter and Floor walls do not change them.');
    lines.push('Every setting of this test is on this card and goes straight to the slicer. From outside it: the filament and the printer only.');
    out.textContent = lines.join(' ');
  }
  var WAVE_INFILLS = { grid: 1, zigzag: 1, alignedrectilinear: 1, lines: 1, concentric: 1, archimedeanchords: 1, '3dhoneycomb': 1, gyroid: 1, honeycomb: 1, cubic: 1, adaptivecubic: 1, lightning: 1, wavelines: 1, spokes: 1, sawspokes: 1, lilypad: 1 };
  function waveValues(p, printer) {
    var CASCADE_MAX_CLIMB = cascadeMaxClimb(printer);
    var r = function (v, d, lo, hi, dp) { v = num(v, d); return round(clamp(v, lo, hi), dp); };
    var b = function (v) { return v === true || +v === 1 ? 1 : 0; };
    /* A PATTERN FOR EACH FLOOR (floorList; the owner, 2026-12-22: "wave-wave hilbert"): the list is the floors - their count, and the tie */
    /* (a number after "wave" is that tied floor's own speed, mm/s: "wave, wave 8, wave 12") */
    var fl = (String(p.floorList == null ? '' : p.floorList).toLowerCase().match(/[a-z]+(\s*\d+(\.\d+)?)?/g) || []).map(function (t) { var m = /^([a-z]+)\s*([\d.]+)?$/.exec(t), nme = FLOOR_LIST[m[1]]; return nme ? nme + (nme === 'wave' && +m[2] > 0 ? ' ' + Math.min(300, +m[2]) : '') : null; }).filter(Boolean).slice(0, 30);
    if (fl.length) p = Object.assign({}, p, { floors: fl.length });      /* (the tie is the Tie box's: the list says which floors it can take) */
    /* A HEAD START FOR EACH FLOOR (floorLeads, "20, 0, 5": Floor 2, 3, 4 behind the floor below; the owner, 2026-12-25): the cascade's, so only
       with it, and a floor tied to the wave has none - its box is not on the card then (waveFloorLeadBoxes), and what it held does nothing */
    var tiedN = 0; while (b(p.tie) && tiedN < fl.length && fl[tiedN].split(' ')[0] === 'wave') tiedN++;
    var leads = String(p.floorLeads == null ? '' : p.floorLeads).split(',').slice(0, Math.max(0, fl.length - 1)).map(function (t, i) { return b(p.build) && i + 2 > tiedN ? r(parseFloat(t) || 0, 0, 0, 500, 1) : 0; });
    while (leads.length && !leads[leads.length - 1]) leads.pop();
    var wv = { floorList: fl.join(', '), floorLeads: leads.join(', '), speed: r(p.speed, 4, 0.5, 50, 1), waveWalls: r(p.waveWalls == null && +p.waveWall > 0 ? 1 : p.waveWalls, 0, 0, 10, 0), waveWall: r(p.waveWall, 0, 0, 50, 1), accel: r(p.accel, 300, 0, 20000, 0), fan: r(p.fan, 60, 0, 100, 0), spacing: r(p.spacing, 0.35, 0.1, 1, 2),
             flow: r(p.flow, 0.15, 0.02, 0.5, 3), temp: r(p.temp, 0, 0, 300, 0), turnLen: r(p.turnLen, 0, 0, 20, 1), turnSpeed: r(p.turnSpeed, 2, 0.5, 50, 1), coast: r(p.coast, 0, 0, 5, 2),
             floors: r(p.floors, 0, 0, 30, 0), floorSpeed: r(p.floorSpeed, 0, 0, 300, 0), floorWallSpeed: r(p.floorWallSpeed, 0, 0, 300, 0), floorFan: r(p.floorFan, -1, -1, 100, 0),
             fillFirst: b(p.fillFirst), floorWalls: r(p.floorWalls, -1, -1, 10, 0), along: 0, dash: r(p.dash, 0, 0, 50, 1), gap: r(p.gap, 0, 0, 20, 1),
             reach: r(p.reach, 30, 5, 160, 0), width: r(p.width, 40, 10, 160, 0), tie: b(p.tie), links: b(p.links), perim: b(p.perim), above: r(p.above, 0, 0, 100, 1),
             capDepth: r(p.capDepth, 0, 0, 200, 1), capSpeed: r(p.capSpeed, 0, 0, 300, 0), ease: r(p.ease, 3, 0, 500, 0), easeSpeed: r(p.easeSpeed, 30, 0, 300, 0), easeTo: r(p.easeTo, 0, 0, 300, 0),
             floorPattern: FLOOR_PATTERNS[p.floorPattern] ? p.floorPattern : 'profile', patternSize: r(p.patternSize, 4, 1, 30, 1),
             build: b(p.build), buildStep: r(p.buildStep, 2, 0.2, 100, 1), buildBack: r(p.buildBack, 0.6, 0, 20, 2), buildLead: r(p.buildLead, 0, 0, 500, 1), buildLayers: r(p.buildLayers, 0, 0, 1000, 0), buildPhase: r(p.buildPhase, 0, 0, 1000, 0),
             /* THE PRINT ABOVE THE FLOORS, THE TEST'S OWN (the owner, 2026-12-23: "all fields on wave card for manual adjustment"): not the Print card's */
             returnRetract: r(p.returnRetract, 0, -2, 5, 2), bridgePat: p.bridgePat !== 'zigzag' && (SURF_NAMES[p.bridgePat] || p.bridgePat === 'fishbone') ? p.bridgePat : 'straight', layer: r(p.layer, 0.2, 0.05, 0.4, 2), walls: r(p.walls, 2, 0, 10, 0), topLayers: r(p.topLayers, 5, 0, 100, 0), botLayers: r(p.botLayers, 3, 0, 100, 0), density: r(p.density, 15, 0, 100, 0), infill: WAVE_INFILLS[p.infill] ? p.infill : 'grid', topLines: p.topLines == null ? 1 : b(p.topLines) };
    /* (the cascade's cap, said on the card's note: a phase no more than 10 layers; with no phases the floors and the layers after them) */
    wv.buildPhase = Math.min(wv.buildPhase, CASCADE_MAX_CLIMB);
    if (wv.build && !(wv.buildPhase > 0)) wv.buildLayers = Math.min(wv.buildLayers, Math.max(0, CASCADE_MAX_CLIMB - wv.floors));
    return wv;
  }
  /* the Waves test's shapes, and how far out each goes on a 180 mm plate */
  var WAVE_SHAPES = { straight: { name: 'straight', reach: 160 }, round: { name: 'round', reach: 80 }, cornerOut: { name: 'outside corner', reach: 150 }, cornerIn: { name: 'inside corner', reach: 150 } };
  /* (walls round the wave: with floors tied to the wave too, which stop clear of its edge for them, 2026-12-28; no cascade but one whose Head start is the whole reach; nso_slicer.js waveWallSpeedMm) */
  function waveWallLaid(v) { return v.waveWalls > 0 && !(v.build && (v.floors > 0 || v.above > 0) && !(v.buildLead >= v.reach)); }
  function waveLabel(v) {
    var w = v.speed + ' mm/s, accel ' + v.accel + ', fan ' + v.fan + ' %, ' + v.spacing + ' / ' + v.flow + (v.temp > 0 ? ', ' + v.temp + ' °C' : '') +
      (v.turnLen > 0 ? ', turns ' + v.turnLen + ' mm at ' + v.turnSpeed : '') + (v.coast > 0 ? ', coast ' + v.coast + ' mm' : '') + (v.links ? ', watch band lines' : '') + (waveWallLaid(v) ? ', ' + v.waveWalls + ' wave wall' + (v.waveWalls === 1 ? '' : 's') + (v.waveWall > 0 ? ' ' + v.waveWall + ' mm/s' : '') : '') + (v.tie ? ', tied above' : '') + (v.tie && v.perim ? ', floor perimeter' : '') +
      (v.capDepth > 0 ? ', cap ' + v.capDepth + ' mm' : '') + (v.capSpeed > 0 ? ', cap ' + v.capSpeed + ' mm/s at the back' : '') +
      (v.build ? ', cascade (every ' + v.buildStep + ' mm, ' + v.buildBack + ' back' + (v.buildLead > 0 ? ', ' + v.buildLead + ' mm head start' : '') + (v.floorLeads ? v.floorLeads.split(', ').map(function (t, i) { return +t > 0 ? ', floor ' + (i + 2) + ' ' + t + ' mm behind floor ' + (i + 1) : ''; }).join('') : '') + (v.returnRetract !== 0 ? ', return retract ' + v.returnRetract + ' mm' : '') + (v.buildLayers > 0 ? ', ' + v.buildLayers + ' layers after the floors' : ', the floors only') + (v.buildPhase > 0 ? ', in overlapping phases of ' + v.buildPhase : '') + (v.topLines ? '' : ', patterned top') + ')' : '');
    if (v.reach != null && v.reach !== 30) w += ', ' + v.reach + ' mm out';
    if (v.width != null && v.width !== 40) w += ', ' + v.width + ' mm wide';
    if (v.floors > 0) {
      var f = [];
      if (v.floorFan >= 0) f.push('fan ' + v.floorFan + ' %');
      if (v.floorSpeed > 0) f.push(v.floorSpeed + ' mm/s');
      if (v.floorWallSpeed > 0) f.push('walls ' + v.floorWallSpeed + ' mm/s');
      if (v.floorWalls >= 0) f.push(v.floorWalls + (v.floorWalls === 1 ? ' wall' : ' walls'));
      /* (floors all Wave lines, tied: the test as it always was - not named; the pattern above the floors is the built layers') */
      var flAll = v.floorList && v.tie && v.floorList.split(', ').every(function (t) { return t === 'wave'; });
      if (v.floorList && !flAll) f.push('floors ' + v.floorList.split(', ').map(function (t) { var nme = t.split(' ')[0]; return (nme === 'wave' ? 'wave lines' : FLOOR_PATTERNS[nme] || nme) + t.slice(nme.length); }).join(' > '));
      if (v.floorPattern && v.floorPattern !== 'profile' && (v.build || !v.floorList || v.botLayers > 1 + v.floors && v.above > 0 && v.density > 0) && !(v.floorList && v.floorPattern === 'zigzag')) f.push(FLOOR_PATTERNS[v.floorPattern] + (MOTIF_FLOORS[v.floorPattern] ? ' ' + v.patternSize + ' mm' : '') + (v.build ? (v.tie ? ' over the ties' : '') : v.tie && !(v.botLayers > 1 + v.floors && v.above > 0 && v.density > 0) ? ' (untied only)' : ''));
      if (v.fillFirst) f.push('walls last');
      if (v.along) f.push('along');
      if (v.dash > 0 && v.gap > 0) f.push('dash ' + v.dash + '/' + v.gap);
      w += ' + ' + v.floors + (v.floors === 1 ? ' floor' : ' floors') + (f.length ? ' (' + f.join(', ') + ')' : '');
    }
    if (v.above > 0) w += ', ' + v.above + ' mm built above' + (v.ease > 0 ? ' (' + v.ease + ' eased' + (v.easeSpeed > 0 ? ' at ' + v.easeSpeed + (v.easeTo > v.easeSpeed && v.ease > 1 ? ' up to ' + v.easeTo : '') + ' mm/s' : '') + ')' : '');
    return w;
  }
  /* A PRISM from a convex outline (counter-clockwise, x-y), z0 to z1 - one closed shell, facing out */
  function prismZ(poly, z0, z1, out) {
    out = out || [];
    markShell(out, out.length);
    var tri = function (a, b, c) { out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); };
    for (var k = 1; k + 1 < poly.length; k++) {
      tri([poly[0][0], poly[0][1], z1], [poly[k][0], poly[k][1], z1], [poly[k + 1][0], poly[k + 1][1], z1]);
      tri([poly[0][0], poly[0][1], z0], [poly[k + 1][0], poly[k + 1][1], z0], [poly[k][0], poly[k][1], z0]);
    }
    for (var i = 0; i < poly.length; i++) {
      var a = poly[i], b = poly[(i + 1) % poly.length];
      tri([a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1]); tri([a[0], a[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]);
    }
    return out;
  }
  /* A PRISM from a convex side profile (counter-clockwise in x-z, seen from -y), y0 to y1 - one closed shell, facing out */
  function prismY(prof, y0, y1, out) {
    out = out || [];
    var tmp = prismZ(prof, y0, y1, []);
    markShell(out, out.length);
    for (var i = 0; i < tmp.length; i += 9) {          /* (x, z, y) -> (x, y, z) mirrors: each triangle turned back */
      out.push(tmp[i], tmp[i + 2], tmp[i + 1], tmp[i + 6], tmp[i + 8], tmp[i + 7], tmp[i + 3], tmp[i + 5], tmp[i + 4]);
    }
    return out;
  }
  /* A RING: rIn to rOut about (0, 0), z0 to z1 (rIn 0: a disc) - one closed shell, facing out */
  function ringZ(rIn, rOut, z0, z1, segs, out) {
    if (!(rIn > 0)) return pin(0, 0, rOut, z0, z1, segs, out);
    out = out || [];
    markShell(out, out.length);
    var tri = function (a, b, c) { out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); };
    for (var k = 0; k < segs; k++) {
      var a0 = 2 * Math.PI * k / segs, a1 = 2 * Math.PI * (k + 1) / segs, c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      var o0 = [rOut * c0, rOut * s0], o1 = [rOut * c1, rOut * s1], i0 = [rIn * c0, rIn * s0], i1 = [rIn * c1, rIn * s1];
      tri([o0[0], o0[1], z0], [o1[0], o1[1], z0], [o1[0], o1[1], z1]); tri([o0[0], o0[1], z0], [o1[0], o1[1], z1], [o0[0], o0[1], z1]);   /* outside */
      tri([i1[0], i1[1], z0], [i0[0], i0[1], z0], [i0[0], i0[1], z1]); tri([i1[0], i1[1], z0], [i0[0], i0[1], z1], [i1[0], i1[1], z1]);   /* inside */
      tri([o0[0], o0[1], z1], [o1[0], o1[1], z1], [i1[0], i1[1], z1]); tri([o0[0], o0[1], z1], [i1[0], i1[1], z1], [i0[0], i0[1], z1]);   /* top */
      tri([o0[0], o0[1], z0], [i1[0], i1[1], z0], [o1[0], o1[1], z0]); tri([o0[0], o0[1], z0], [i0[0], i0[1], z0], [i1[0], i1[1], z0]);   /* bottom */
    }
    return out;
  }
  /* A CONE (a frustum): radius r0 at z0 to r1 at z1, about (cx, cy) - one closed shell, facing out (r1 0: a point) */
  /* SEAM EDGE (the owner, 2026-12-11, the retraction cluster in Studio's preview: "Can we clean up the seams ... This looks like it would cloud
     the reading towards the top"): a round cone's every point scores alike for the aligned seam, so each layer's seam drifted to the nearest
     point and stepped round the cone. With `edge` (an angle) the cone is a teardrop: round but for one 90 degree edge there, standing out
     r (sqrt 2 - 1) - the sharpest corner of the loop, so every layer's seam lands on it, one straight line */
  function coneZ(cx, cy, r0, r1, z0, z1, segs, out, edge) {
    out = out || [];
    markShell(out, out.length);
    var tri = function (a, b, c) { out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); };
    /* the unit outline, counter-clockwise: a circle, or the teardrop - its point at `edge`, the arc from 45 degrees past it round to 45 before */
    var U = [];
    if (edge == null) for (var j = 0; j < segs; j++) U.push(2 * Math.PI * j / segs);
    else { U.push(null); for (var j2 = 0; j2 <= segs; j2++) U.push(edge + Math.PI / 4 + 1.5 * Math.PI * j2 / segs); }
    var dir = function (a) { return a === null ? [Math.SQRT2 * Math.cos(edge), Math.SQRT2 * Math.sin(edge)] : [Math.cos(a), Math.sin(a)]; };
    for (var k = 0; k < U.length; k++) {
      var d0 = dir(U[k]), d1 = dir(U[(k + 1) % U.length]), c0 = d0[0], s0 = d0[1], c1 = d1[0], s1 = d1[1];
      var b0 = [cx + r0 * c0, cy + r0 * s0, z0], b1 = [cx + r0 * c1, cy + r0 * s1, z0], t0 = [cx + r1 * c0, cy + r1 * s0, z1], t1 = [cx + r1 * c1, cy + r1 * s1, z1];
      tri(b0, b1, t1); if (r1 > 0) tri(b0, t1, t0);
      tri([cx, cy, z0], b1, b0); if (r1 > 0) tri([cx, cy, z1], t0, t1);
    }
    return out;
  }

  /*
   * NSO'S TORTURE TEST (the owner, 2026-12-08: "Come up with something based on what you see in these tests. Thought maybe the torture style test
   * could pair with some of the 'what's wrong?' questions"). NSO's own, built here, not anyone's file: the features the classic all-in-ones share,
   * each a MODULE that answers one What's wrong? symptom, on one base - or one module alone, on its own base, when a symptom asks for it. Every
   * module stands on z = B (the base's top), its own corner at (x0, y0).
   */
  var TORTURE_B = 1.6;
  var TORTURE = {
    /* OVERHANGS: four wedges off a wall, their undersides 30, 45, 60 and 70 degrees from upright, each tagged on its top */
    overhangs: { label: 'Overhangs', w: 32, d: 22, build: function (x0, y0, out) {
      var B = TORTURE_B, H = 10, angs = [30, 45, 60, 70];
      box(x0, y0, B - EMBED, x0 + 4, y0 + 22, B + H, out);
      angs.forEach(function (a, i) {
        var L = H * Math.tan(a * Math.PI / 180), ya = y0 + 0.5 + i * 5.4;
        prismY([[x0 + 3, B - EMBED], [x0 + 4, B - EMBED], [x0 + 4 + L, B + H], [x0 + 3, B + H]], ya, ya + 5, out);   /* the wedge, its underside at a from upright (from inside the base: no edge on the wall's foot) */
        faceTagFlat(String(a), x0 + 4 + Math.max(3, L / 2), ya + 2.5, B + H - EMBED, B + H + 0.4, 0.6, Math.max(3, L - 1), out);
      });
    } },
    /* BRIDGES: 10, 20 and 30 mm spans between 3 mm pillars, 6 tall, each tagged on its top */
    bridges: { label: 'Bridges', w: 37, d: 22, build: function (x0, y0, out) {
      var B = TORTURE_B, P = 6;
      [10, 20, 30].forEach(function (sp, i) {
        var ya = y0 + i * 7.5;
        box(x0, ya, B - EMBED, x0 + 3, ya + 6, B + P + 1, out); box(x0 + 3 + sp, ya, B - EMBED, x0 + 6 + sp, ya + 6, B + P + 1, out);
        box(x0, ya, B + P, x0 + 6 + sp, ya + 6, B + P + 1, out);
        faceTagFlat(String(sp), x0 + 3 + sp / 2, ya + 3, B + P + 1 - EMBED, B + P + 1.4, 0.7, sp - 1, out);
      });
    } },
    /* STRINGS: five spikes 15 mm tall, 8 mm apart - every layer a travel across the gaps */
    strings: { label: 'Spikes (strings)', w: 36, d: 6, build: function (x0, y0, out) {
      for (var k = 0; k < 5; k++) coneZ(x0 + 3 + k * 7.5, y0 + 3, 2.2, 0.25, TORTURE_B - EMBED, TORTURE_B + 15, 32, out);
    } },
    /* SMALL DETAILS: a stepped dome (discs 20, 16, 12, 8, 4 mm across, 1.2 tall each - the small layers last) and pins 1, 1.5, 2 and 3 mm across, 8 tall */
    details: { label: 'Small details', w: 36, d: 20, build: function (x0, y0, out) {
      var B = TORTURE_B;
      [10, 8, 6, 4, 2].forEach(function (r, i) { pin(x0 + 10, y0 + 10, r, B - EMBED + i * 1.2, B + (i + 1) * 1.2, 64, out); });
      [1, 1.5, 2, 3].forEach(function (d, i) { pin(x0 + 24 + i * 3.8, y0 + 10, d / 2, B - EMBED, B + 8, 24, out); });
    } },
    /* GAPS: six fingers 3 mm wide, 14 long, 5 tall, 0.2 to 0.6 mm apart - the slots that stay open */
    gaps: { label: 'Gaps', w: 23, d: 14, build: function (x0, y0, out) {
      var x = x0;
      [0, 0.2, 0.3, 0.4, 0.5, 0.6].forEach(function (g) { x += g; box(x, y0, TORTURE_B - EMBED, x + 3, y0 + 14, TORTURE_B + 5, out); x += 3; });
    } },
    /* CORNERS: a 12 x 20 mm block 20 tall, sharp corners - ripples after them (ringing) and seams */
    corners: { label: 'Corners (ringing)', w: 12, d: 20, build: function (x0, y0, out) { box(x0, y0, TORTURE_B - EMBED, x0 + 12, y0 + 20, TORTURE_B + 20, out); } }
  };
  /* the all-in-one: the modules in two rows on one base */
  var TORTURE_LAYOUT = [['overhangs', 0, 30], ['bridges', 40, 30], ['strings', 0, 22], ['details', 0, 0], ['gaps', 40, 0], ['corners', 66, 0]];
  function tortureSoup(focus) {
    var out = [], B = TORTURE_B, M = 3, items = focus && TORTURE[focus] ? [[focus, 0, 0]] : TORTURE_LAYOUT;
    var x1 = 0, y1 = 0;
    items.forEach(function (it) { var m = TORTURE[it[0]]; x1 = Math.max(x1, it[1] + m.w); y1 = Math.max(y1, it[2] + m.d); });
    var ox = -x1 / 2, oy = -y1 / 2;
    box(ox - M, oy - M, 0, ox + x1 + M, oy + y1 + M, B, out);                                  /* the base: its outside is the size to measure */
    items.forEach(function (it) { TORTURE[it[0]].build(ox + it[1], oy + it[2], out); });
    return { soup: out, w: round(x1 + 2 * M, 1), d: round(y1 + 2 * M, 1) };
  }

  /* the shape a test's Shape box holds (none in a page-less run: the test's own first) */
  function shapeIn(id, d) { var el = typeof document !== 'undefined' ? document.getElementById('cal-' + id + '-shape') : null; return el && el.value ? el.value : d; }

  /* the layers the First layers fan test covers, and the layer the cooling tiles' own fan starts after (the owner, 2026-12-10) */
  var FIRST_FAN_LAYERS = 2;
  /* the Z offset test's disc and the shrinkage piece (the owner, 2026-12-31) */
  var ZDISC = { d: 40, tab: 7, tabW: 16, gap: 4 };
  function zDisc(text, h) {
    var R = ZDISC.d / 2, poly = [], out = [];
    for (var k = 0; k < 96; k++) { var a = 2 * Math.PI * k / 96; poly.push([R * Math.cos(a), R * Math.sin(a)]); }
    prismZ(poly, 0, h, out);
    box(-ZDISC.tabW / 2, -R - ZDISC.tab, 0, ZDISC.tabW / 2, -R + 3, h, out);            /* the tab at the front, into the disc's edge */
    faceTagFlat(text, 0, -R - ZDISC.tab / 2 + 0.5, h, h + 0.4, TAG.px, ZDISC.tabW - 2, out);
    return out;
  }
  /* the bridge flow test's frame (the owner, 2027-01-01): a square of walls round an opening, a roof bridged over it, the value on top */
  var BRIDGEF = { open: 30, wall: 3, h: 5, roof: 1, gap: 6, speed: 10 };
  function bridgeFrame(text) {
    var C = BRIDGEF, x = C.open / 2, X = x + C.wall, out = [];
    box(-X, -X, 0, -x, X, C.h, out); box(x, -X, 0, X, X, C.h, out);           /* the left and right walls */
    box(-x, -X, 0, x, -x, C.h, out); box(-x, x, 0, x, X, C.h, out);           /* the front and back walls */
    box(-X, -X, C.h, X, X, C.h + C.roof, out);                                /* the roof */
    faceTagFlat(text, 0, 0, C.h + C.roof, C.h + C.roof + 0.4, TAG.px, 14, out);
    return out;
  }
  var SHRINK = { len: 40, wid: 20, h: 10, pillar: 10, base: 1, band: 2 };
  function shrinkPiece() {
    var C = SHRINK, x = C.len / 2, y = C.wid / 2, out = [];
    box(-x, -y, 0, x, y, C.base, out);                                /* the strip along the bottom */
    box(-x, -y, C.base, -x + C.pillar, y, C.h - C.band, out);         /* the two pillars */
    box(x - C.pillar, -y, C.base, x, y, C.h - C.band, out);
    box(-x, -y, C.h - C.band, x, y, C.h, out);                        /* the band across the top */
    return out;
  }
  var TEST_ROWS = { tempStep: 0, flowTest: '', paTest: '', fanTest: '', retractTest: '', outerSpeedTest: '', innerSpeedTest: '' };
  /* FLOW FROM START TO STOP (the owner, 2026-12-10: "allow all of the flow tests to have a start and stop point too. Can't seem to ever land
     on the numbers I want to test without extra numbers I don't need on the plate. Most tests are ranging from 90-120%"): a flow test's
     params with pct set are the values themselves, in per cent - Start 90, Step 5, Stop 120 is 0.90 ... 1.20 (first layer flow: 90 ... 120 %)
     - each held to lo...hi (per cent) and to dp decimals once divided by div, none twice, ten at most (the plate's room). [] when not pct. */
  var FLOW_MAX_SQUARES = 10;
  function pctValues(p, div, lo, hi, dp) {
    if (!p || !p.pct) return [];
    var n = clamp(Math.round(p.bands), 1, 30), out = [];
    for (var k = 0; k < n && out.length < FLOW_MAX_SQUARES; k++) {
      var v = round(clamp(round(p.start + k * p.step, 4), lo, hi) / div, dp);
      if (out.indexOf(v) < 0) out.push(v);
    }
    return out;
  }
  var hardened = function (ctx) { return ctx && ctx.nozzleMaterial === 'hardened'; };

  /* what a filament is, for the tests that differ for PETG and TPU: its type (app-print.js filamentType - an added filament's base's), and its id */
  var kindOf = function (ctx) { return ((ctx && ctx.filamentType) || '') + ' ' + ((ctx && ctx.filament) || ''); };

  /* THE TOP OF A TEMPERATURE TEST (the owner, 2026-12-10: "The bottom of the filament range is fine, it's the top range I'm interested in
     finding"): a band may go past the filament's stated top, to the hotend's own limit (HOTEND_MAX, both printers' stock hotends) - the card
     says so; under the filament's bottom, or past the hotend, it is refused */
  var HOTEND_MAX = 300, TEMP_OVER = 10;
  /* the PA tower: a band's height (mm) by default */
  var PA_TOWER = { band: 5 };
  /** A wall of exactly two lines w wide at layer height h: the outer line, and the inside one a line's spacing in (w - h (1 - pi / 4)) -
   *  no gap between them for gap infill. */
  /* WALL SPEED TOWERS (wallSpeedTest): the shapes' sizes, and the most bands (a tower 10 x 5 mm, the PA tower's) */
  var WALL_SPEED = { side: 40, radius: 25, band: 5, bands: 10, segs: 96 };
  /** The most a wall can print at on the tower: { top, why } - the printer's top speed, the filament's max flow over the wall's bead (its
   *  line and the layer, Studio's rounded-sides bead), and on the square what the wall's acceleration reaches up a side and back down. */
  function wallSpeedTop(ctx, which, shape, side) {
    side = side || WALL_SPEED.side;
    var h = num(ctx.layerMm, 0.2), w = which === 'outer' ? num(ctx.wallMm, 0.42) : num(ctx.innerWallMm, num(ctx.wallMm, 0.42));
    var bead = (w - h) * h + Math.PI * h * h / 4, mf = curr(ctx, 'maxFlow', 12);
    var lims = [{ v: num(ctx.maxXY, 500), why: 'the printer\'s top speed' }, { v: mf / bead, why: 'the filament\'s max flow (' + mf + ' mm\u00b3/s)' }];
    var acc = num(which === 'outer' ? ctx.outerAccel : ctx.innerAccel, 0);
    if (shape !== 'round' && acc > 0) lims.push({ v: Math.sqrt(acc * (side - 2)), why: 'what ' + acc + ' mm/s\u00b2 reaches along a ' + Math.round(side) + ' mm side' });
    return lims.reduce(function (a, b) { return b.v < a.v ? b : a; });
  }
  /**
   * THE TOWER'S SIZE (the owner, 2026-12-18, the corners twisted like a rope up a 40 mm tower: "Why don't we just make the tests layers take
   * 8 seconds, rather than adding a pause in because the test itself creates the problem?" - "One bigger tower."): a test layer is not slowed
   * for its time, so at the bands' speeds a 40 mm tower's layer went by in 4 s, the corners still soft under the next. The tower is made as
   * big as its fastest band needs for a layer of the filament's own layer time (slow_down_layer_time): its walls' length over their speeds -
   * the tested wall at the band's, the other at its own - counted without the slowing into the corners (a little over, not under). Never
   * smaller than the stock tower; no bigger than the plate allows (the card says what the fastest band's layer then takes).
   * vTop: the fastest band. { side (square) or radius (round), size (mm across), top (wallSpeedTop at that size), need (s), layerS (s), short }
   */
  function wallSpeedSize(ctx, which, shape, vTop, T) {
    var c = ctx.cooling || {}, need = String(c.slow_down_for_layer_cooling) === '0' ? 0 : num(c.slow_down_layer_time, 8);
    var other = which === 'outer' ? 'inner' : 'outer', vOther0 = curr(ctx, other + 'Speed', other === 'outer' ? 200 : 300);
    var round_ = shape === 'round', maxAcross = Math.max(round_ ? 2 * WALL_SPEED.radius : WALL_SPEED.side, Math.min(150, num(ctx.bedMm, 180) - 40));
    var across = round_ ? 2 * WALL_SPEED.radius : WALL_SPEED.side, top, vo, vi, perS;
    /* a layer's wall per mm across: two loops outside and two round the hole, the hole 2T narrower - square 8 (a - T), round 2 pi (a - T) */
    var lenOf = function (a) { return (round_ ? 2 * Math.PI : 8) * (a - T); };
    for (var it = 0; it < 4; it++) {
      top = wallSpeedTop(ctx, which, shape, round_ ? null : across);
      vo = Math.min(vTop, top.v); vi = Math.min(vOther0, wallSpeedTop(ctx, other, shape, round_ ? null : across).v);
      perS = 1 / vo + 1 / vi;
      var want = need > 0 ? need / perS / (round_ ? 2 * Math.PI : 8) + T : 0;
      var next = Math.min(maxAcross, Math.max(round_ ? 2 * WALL_SPEED.radius : WALL_SPEED.side, Math.ceil(want)));
      if (next === across) break;
      across = next;
    }
    var layerS = lenOf(across) * perS;
    return { side: across, radius: across / 2, size: across, top: top, need: need, layerS: layerS, short: need > 0 && layerS < need - 0.05 };
  }
  /* the tallies on a cylinder's front (radius r, facing -y): tallied's marks, each set into the curve at its own outer end - one face for all
     stood the widest out 1.3 mm at its ends, a ledge the slicer slowed the outer wall for (2026-12-16) */
  function talliedRound(out, bands, bandMm, r) {
    var h = Math.min(1.2, bandMm - 0.8), u = TALLY.u;
    for (var k = 0; k < bands; k++) {
      var n = k + 1, dashes = Math.floor(n / 5), dots = n % 5, marks = [];
      for (var d = 0; d < dashes; d++) marks.push(3 * u);
      for (var e = 0; e < dots; e++) marks.push(u);
      var w = marks.reduce(function (a, m) { return a + m; }, 0) + (marks.length - 1) * u, x = -w / 2, z0 = (k + 1) * bandMm - h;
      marks.forEach(function (m) {
        var far = Math.max(Math.abs(x), Math.abs(x + m));
        wallBlock(x, x + m, z0, z0 + h, -(Math.sqrt(r * r - far * far) - 0.2), -1, TAG_RELIEF, out);
        x += m + u;
      });
    }
    return out;
  }
  /**
   * THE FUZZY SKIN WALL (the owner, 2026-12-18, with a photo of a printed one: "make the fuzzy skin test a vertical wall with fuzzy tiles
   * that pop out of the side ... It has a couple different styles of skin" - fuzzy skin is a wall's alone, so the flat card's swatches showed
   * it only round their sides). A wall standing on a foot, a tile a swatch: a column each noise type (Studio's fuzzy_skin_noise_type -
   * Billow, Perlin, Ridged, Voronoi, Classic, three letters over the column), a row each thickness from the bottom up, and with it the feature size
   * (fuzzy_skin_scale), growing as the square of the row - a tenth of the top row's at the bottom of six, the photo's S 0.1 ... 3.6 - each row
   * named under it ("F3.6 T0.6": Studio's feature size and thickness). A tile is a part of its own (its fuzzy skin in printOver: Contour, its type, size and thickness, the
   * card's point distance), through a window in the wall, flush with its back and standing `rise` out of its front, its underside at 45 deg;
   * the window half the thickness wider each side, as the flat card's. Built facing -y, then turned to face -x: the wall's plane along y,
   * the A1 mini's bed swinging it edge on, not face on.
   */
  /* compact (the owner, 2026-12-18: "tighter margins between the rows ... as compact as possible without shrinking tile size"): between two rows
     the band's face is the row's label, engraved at 0.75 mm a unit (3.75 mm tall), ENGRAVE_EDGE.below over the window's sloped ceiling
     under it and .above under the next window: 19.3 mm a row (18.6 raised, until the labels were engraved) */
  var FUZZY_WALL = { tile: 12, gapX: 4, pitch: 19.3, wall: 3.2, rise: 2, side: 4, base: 5, head: 9, foot: 2, footD: 44, px: 1.1, rowPx: 0.75, max: 8 };
  /* each type: its Studio name, its tag over the column (three letters: a whole name at a readable size is wider than the column) */
  var FUZZY_TYPES = [['billow', 'Billow', 'BIL'], ['perlin', 'Perlin', 'PER'], ['ridgedmulti', 'Ridged', 'RID'], ['voronoi', 'Voronoi', 'VOR'], ['classic', 'Classic', 'CLA']];
  /* a tile's type, thickness and feature size as one number for the pick and the lock: type x 10^7 + thickness in hundredths x 10^4 + size in tenths */
  var fuzzyCode = function (ti, t, sc) { return ti * 1e7 + Math.round(t * 100) * 1e4 + Math.round(sc * 10); };
  var fuzzyOf = function (v) { var ti = Math.floor(v / 1e7), r = v - ti * 1e7, ty = FUZZY_TYPES[ti] || FUZZY_TYPES[0]; return { type: ty[0], name: ty[1], t: Math.floor(r / 1e4) / 100, s: (r % 1e4) / 10 }; };
  /** the rows: thickness start ... stop by step (FUZZY_WALL.max at most), each its feature size - the top's times ((row + 1) / rows) squared */
  function fuzzyRows(p) {
    var t0 = num(p.start, 0.1), st = Math.abs(num(p.step, 0.1)) || 0.1, n = clamp(Math.round(num(p.bands, 6)), 1, FUZZY_WALL.max), top = clamp(num(p.dstart, 3.6), 0.1, 500), ts = [];
    for (var k = 0; k < n; k++) { var v = round(clamp(t0 + k * st, 0.05, 1), 2); if (ts.indexOf(v) < 0) ts.push(v); }
    return ts.map(function (t, k) { return { t: t, s: Math.max(0.1, round(top * Math.pow((k + 1) / ts.length, 2), 1)) }; });
  }
  /* an outline in (y, z) wound counter-clockwise, as prismX wants it */
  function wind(poly) {
    var a2 = 0; for (var i = 0; i < poly.length; i++) { var pa = poly[i], pb = poly[(i + 1) % poly.length]; a2 += pa[0] * pb[1] - pb[0] * pa[1]; }
    return a2 < 0 ? poly.slice().reverse() : poly;
  }
  function fuzzyWall(ctx, rows, dist) {
    var F = FUZZY_WALL, S = F.tile, C = F.wall, nc = FUZZY_TYPES.length, nr = rows.length;
    var W = 2 * F.side + nc * S + (nc - 1) * F.gapX, z0 = F.foot + F.base, H = z0 + nr * F.pitch - (F.pitch - S) + F.head, x0 = -W / 2;
    var colX = function (c) { return x0 + F.side + c * (S + F.gapX); }, rowZ = function (r) { return z0 + r * F.pitch; };
    var wall = [];
    /* the foot, and the wall on it with a window a tile, half the row's thickness wider each side */
    box(x0, -F.footD / 2 + C / 2, 0, x0 + W, F.footD / 2 + C / 2, F.foot, wall);
    box(x0, 0, F.foot, x0 + W, C, z0, wall);
    rows.forEach(function (rw, r) {
      var za = rowZ(r), zb = za + S, e = round(rw.t / 2, 3), xs = [x0];
      for (var c = 0; c < nc; c++) xs.push(colX(c) - e, colX(c) + S + e);
      xs.push(x0 + W);
      /* the pillars between the windows; over the row the wall's band, its underside over each window sloped up to the back at 45 deg along
         the tile's sloped top - no flat ceiling hangs over a window (the next row's label on the band's face, clear of the slope) */
      var zTop = r === nr - 1 ? H : rowZ(r + 1), ceil = wind([[0, zb + F.rise], [C, zb + F.rise + C], [C, zTop], [0, zTop]]);
      for (var q = 0; q < xs.length; q += 2) box(xs[q], 0, za, xs[q + 1], C, zTop, wall);
      for (q = 1; q + 1 < xs.length; q += 2) prismX(ceil, xs[q], xs[q + 1], wall);
      faceTag('F' + rw.s + ' T' + rw.t, x0 + F.side + (3 * S + 2 * F.gapX) / 2, za - (F.pitch - S - F.rise) + ENGRAVE_EDGE.below + tagHeight(F.rowPx) / 2, 0, F.rowPx, wall, 3 * S + 2 * F.gapX);   /* under its row */
    });
    FUZZY_TYPES.forEach(function (ty, c) { faceTag(ty[2], colX(c) + S / 2, H - F.head + F.rise + ENGRAVE_EDGE.below + tagHeight(F.px) / 2, 0, F.px, wall, S + F.gapX - 1);   /* on the face over the top row's slope */ });
    var tiles = [];
    rows.forEach(function (rw, r) {
      FUZZY_TYPES.forEach(function (ty, c) {
        /* through the wall from its back, `rise` out of its front, the underside of what stands out at 45 deg */
        /* ...its top from the front edge up to the back at 45 deg, under the band's sloped underside */
        var za = rowZ(r), zb = za + S, R = F.rise, poly = wind([[C, za], [0, za], [-R, za + R], [-R, zb], [C, zb + R + C]]);
        tiles.push({ name: 'Fuzzy skin ' + ty[1] + ' F' + rw.s + ' T' + rw.t, soup: prismX(poly, colX(c), colX(c) + S),
                     printOver: { fuzzy: 'external', fuzzyNoise: ty[0], fuzzyScale: rw.s, fuzzyThick: rw.t, fuzzyDist: dist, fuzzyFirst: false } });
      });
    });
    /* turned to face -x (x, y) -> (y, -x), then each piece about its own middle, placed there */
    var place = function (soup) {
      var bx = [Infinity, Infinity, -Infinity, -Infinity], v;
      for (v = 0; v < soup.length; v += 3) { var x = soup[v], y = soup[v + 1]; soup[v] = y; soup[v + 1] = -x; }
      for (v = 0; v < soup.length; v += 3) { bx[0] = Math.min(bx[0], soup[v]); bx[1] = Math.min(bx[1], soup[v + 1]); bx[2] = Math.max(bx[2], soup[v]); bx[3] = Math.max(bx[3], soup[v + 1]); }
      var cx = (bx[0] + bx[2]) / 2, cy = (bx[1] + bx[3]) / 2;
      for (v = 0; v < soup.length; v += 3) { soup[v] -= cx; soup[v + 1] -= cy; }
      return [round(cx, 4), round(cy, 4)];
    };
    /* a tile's bottom over the wall's (the wall's on the bed): the plate holds it there (liftY) - not seated on the bed, where every row's
       tiles once landed in the bottom row's windows, the rows above printing empty (the owner, 2026-12-18) */
    var lowZ = function (soup) { var z = Infinity; for (var v = 2; v < soup.length; v += 3) z = Math.min(z, soup[v]); return round(z, 4); };
    var pieces = [{ name: 'Fuzzy skin wall', soup: wall, at: place(wall) }];
    tiles.forEach(function (t) { t.at = place(t.soup); t.lift = lowZ(t.soup); pieces.push(t); });
    return { pieces: pieces, W: W, H: H };
  }
  /**
   * SMALL PERIMETERS (the owner, 2026-12-18: "I'd like to now move to some small perimeter tests" - a speed sweep at a fixed threshold, the
   * swatches pins and holes). Studio slows a wall loop no longer than a circle of small_perimeter_threshold's radius to
   * small_perimeter_speed (a % of the wall's); Bambu ships 50 % with the threshold 0 - off. A swatch a speed: a 1.2 mm slab, five pins
   * standing on it and a block behind them with five holes through it, both 2, 3, 4, 6 and 8 mm across (every loop under SMALLP.r's
   * circle: all slowed), SMALLP.h tall, its value on the tab in front. Each swatch is its own piece (printOver: smallPerimSpeed and
   * smallPerimR - the planner's objectSmallPerim); the block's outside is no small loop, so it prints at the wall's speed on every swatch.
   */
  var SMALLP = { dia: [2, 3, 4, 6, 8], h: 8, base: 1.2, gap: 1.6, side: 2, block: 12, apart: 10, r: 5 };
  /* a hole: a pin's shell wound inward (a cut: solidify() takes it away) */
  function hole(cx, cy, r, z0, z1, out) {
    var tmp = pin(cx, cy, r, z0, z1, 48, []);
    markShell(out, out.length);
    for (var t = 0; t < tmp.length; t += 9) out.push(tmp[t], tmp[t + 1], tmp[t + 2], tmp[t + 6], tmp[t + 7], tmp[t + 8], tmp[t + 3], tmp[t + 4], tmp[t + 5]);
    return out;
  }
  function smallPerimSwatch(text, style) {
    var P = SMALLP, n = P.dia.length, W = 2 * P.side + P.dia.reduce(function (a, b) { return a + b; }, 0) + (n - 1) * P.gap, big = Math.max.apply(null, P.dia);
    var yPin = P.side + big / 2, y0 = P.side + big + P.side, D = y0 + P.block, yHole = y0 + P.block / 2;
    var out = tagged(W, D, P.base, text, 0.6, 0.4, style), x = -W / 2 + P.side;
    box(-W / 2, y0, 0, W / 2, D, P.h, out);
    P.dia.forEach(function (d) {
      pin(x + d / 2, yPin, d / 2, 0, P.h, 48, out);
      hole(x + d / 2, yHole, d / 2, -1, P.h + 1, out);
      x += d + P.gap;
    });
    return { soup: out, W: W, D: D };
  }
  /** The largest share of the wall speed that still changes what prints: past it the filament's max flow holds the wall. */
  function smallReach(ctx) { return clamp(Math.floor(100 * wallSpeedTop(ctx, 'outer', 'round').v / curr(ctx, 'outerSpeed', 200) + 1e-6), 5, 100); }
  function smallPerimTest() {
    return {
      id: 'smallperim', title: 'Small perimeters', brim: 'none',
      fixes: 'Pins and holes 2 to 8 mm across, a swatch at each small-perimeter speed (a share of the wall speed for every loop under 10 mm across): which speed keeps small round features round and smooth.',
      /* SHARES THAT PRINT (2026-12-29: at 200 mm/s walls and 3.2 mm³/s every swatch of 25 to 100 % printed at 42 mm/s): the share is of the
         wall speed, so past what the filament's max flow reaches it changes nothing */
      params: function (ctx) {
        var reach = smallReach(ctx);
        if (reach >= 100) return { start: 25, step: 15, bands: 6 };
        /* (on fives - the owner, 2026-12-30, on rows such as 6, 22, 38: "odd numbers ... showing up in rows") */
        var top = Math.max(10, Math.floor(reach / 5) * 5), step = Math.max(5, Math.floor((top - 5) / 5 / 5) * 5), n = Math.min(6, Math.floor((top - 5) / step) + 1);
        return { start: top - (n - 1) * step, step: step, bands: n };
      },
      plan: function (ctx, p) {
        var n = clamp(Math.round(p.bands), 2, 10), vals = [];
        var reach = smallReach(ctx), wall = curr(ctx, 'outerSpeed', 200);
        for (var k = 0; k < n; k++) { var v = clamp(Math.round(p.start + k * p.step), 5, 100); if (vals.indexOf(v) < 0) vals.push(v); }
        if (p.values && p.values.length) vals = p.values.map(function (v) { return clamp(Math.round(v), 5, 100); }).slice(0, 10);
        var m = vals.length, sw = smallPerimSwatch('0', 'raised'), G = SMALLP.apart, Dt = sw.D + TAG.depth;
        var fit = Math.max(1, Math.floor(((ctx.bedMm || 180) - 30 + G) / (sw.W + G))), perRow = Math.ceil(m / Math.ceil(m / fit)), rows = Math.ceil(m / perRow);
        return {
          pieces: vals.map(function (v, k) {
            var r = Math.floor(k / perRow), c = k % perRow, cols = Math.min(perRow, m - r * perRow);
            return { name: 'Small perimeters ' + v + ' %', soup: smallPerimSwatch(String(v), ctx.tagStyle).soup, printOver: { smallPerimSpeed: v, smallPerimR: SMALLP.r },
                     at: [(c - (cols - 1) / 2) * (sw.W + G), (r - (rows - 1) / 2) * (Dt + G)] };
          }),
          rows: Object.assign({}, TEST_ROWS),
          bands: vals.map(function (v) { return { label: v + ' % · ' + Math.round(wall * v / 100) + ' mm/s', value: v }; }),
          refused: vals.some(function (v) { return v > reach; }) ? 'Over ' + reach + ' % of the ' + wall + ' mm/s wall speed this filament\'s max flow holds every swatch at the same speed: set Stop to ' + reach + ' % or less, or raise Max flow.' : undefined,
          words: m + ' swatches, each five pins and five holes (' + SMALLP.dia.join(', ') + ' mm across), ' + SMALLP.h + ' mm tall, every loop under ' + 2 * SMALLP.r +
            ' mm across at its swatch\'s share of the wall speed: ' + vals.join(', ') + ' %. Each tab says its speed. The blocks\' outsides print at the wall speed on all of them.'
        };
      },
      read: 'In raking light, look round each pin and into each hole, the small ones most: round and smooth with the seam a dot is right; a pin leaning, wobbly or blobbed, or a hole gone oval or rough, is too fast. Pick the fastest swatch that looks as good as the slowest.',
      unit: '%', step: 5,
      result: function (ctx, v) { return { smallPerimSpeed: Math.round(clamp(v, 5, 100)), smallPerimR: SMALLP.r }; },
      resultWords: function (r) { return 'small perimeters ' + r.smallPerimSpeed + ' % (loops under ' + 2 * r.smallPerimR + ' mm across)'; }
    };
  }
  /* the surface patterns a test's own drop-down offers (app-print.js SURFACE_TO_CONFIG) */
  var SURF_NAMES = { monotonicline: 'monotonic line', monotonic: 'monotonic', zigzag: 'rectilinear', concentric: 'concentric', archimedeanchords: 'Archimedean chords', hilbertcurve: 'Hilbert curve',
                     octagramspiral: 'octagram spiral', wavescales: 'wave scales', herringbone: 'herringbone', chevron: 'chevron' };
  function surfPattern(v, d) { return SURF_NAMES[v] ? v : d; }
  /**
   * IRONING (the owner, 2026-12-24: "add an ironing test in. Similar build style as the fuzzy-skin test. One card - lots of different variables.
   * One for flat, and one for curved / domes"). A card of tiles, each a part of its own through a window in the card (printOver, as the fuzzy
   * wall's): a column each ironing flow, a row each line spacing, the rows repeated for each ironing speed - so three settings are read off
   * one print. The card carries the names: F and the flow over the columns, S and the spacing with V and the speed left of the rows. The
   * curved one's tiles are domes (the Nonplanar domes' shape), ironed along their curve. A tile stands over the card
   * and its names, so the nozzle ironing it passes over nothing else.
   */
  var IRON_PATTERNS = { 'zig-zag': 'back and forth', concentric: 'concentric' };
  var IRONT = { gap: 3, left: 21, head: 8, edge: 2, slack: 0.1, px: 0.75, max: 8 };
  /* a tile's settings as one number for the pick and the lock: pattern, flow (tenths of a %), spacing (thousandths), speed, inset (hundredths) */
  var ironCode = function (t) { return (t.pat === 'concentric' ? 1e14 : 0) + Math.round(t.f * 10) * 1e10 + Math.round(t.s * 1000) * 1e6 + Math.round(t.v) * 1e3 + Math.round(t.inset * 100); };
  var ironOf = function (c) {
    c = Math.round(c);
    var con = c >= 1e14; if (con) c -= 1e14;
    var f = Math.floor(c / 1e10); c -= f * 1e10; var s = Math.floor(c / 1e6); c -= s * 1e6; var v = Math.floor(c / 1e3); c -= v * 1e3;
    return { pat: con ? 'concentric' : 'zig-zag', f: f / 10, s: s / 1000, v: v, inset: c / 100 };
  };
  function ironSteps(from, step, count, lo, hi, dp) {
    var out = [], n = clamp(Math.round(num(count, 1)), 1, IRONT.max);
    for (var k = 0; k < n; k++) { var v = round(clamp(num(from, lo) + k * num(step, 0), lo, hi), dp); if (out.indexOf(v) < 0) out.push(v); }
    return out;
  }
  function ironTest(curved) {
    var Nm = curved ? 'Ironing dome' : 'Ironing tile';
    return {
      id: curved ? 'ironcurve' : 'ironflat', title: curved ? 'Ironing: curved' : 'Ironing: flat', brim: 'none',
      fixes: (curved ? 'Ironing on a curved top: a card of small domes, printed with nonplanar layers and ironed along the curve, each with its own settings.'
                     : 'Ironing on a flat top: a card of tiles, each ironed with its own settings.') +
        ' A column each ironing flow, a row each line spacing, the rows repeated for each speed - three settings read off one print. The names are on the card: F the flow, S the spacing, V the speed.',
      extra: ['sfrom', 'sstep', 'scount', 'vfrom', 'vstep', 'vcount', 'inset'].concat(curved ? ['slope', 'size', 'count'] : ['size']),
      sel: ['pattern', 'top'].concat(curved ? ['under'] : []),
      params: function () {
        return Object.assign({ start: 5, step: 5, bands: 4, sfrom: 0.1, sstep: 0.05, vfrom: 20, vstep: 20, inset: 0.21, pattern: 'zig-zag', top: 'monotonicline' },
          curved ? { scount: 2, vcount: 2, slope: 12, size: 24, count: 5, under: 'zigzag' } : { scount: 3, vcount: 2, size: 16 });
      },
      plan: function (ctx, p) {
        var I = IRONT, S = clamp(num(p.size, curved ? 24 : 16), 8, 60), pat = p.pattern === 'concentric' ? 'concentric' : 'zig-zag', inset = round(clamp(num(p.inset, 0.21), 0, 5), 2);
        var flows = ironSteps(p.start, p.step, p.bands, 1, 100, 1), sps = ironSteps(p.sfrom, p.sstep, p.scount, 0.03, 1, 3), vs = ironSteps(p.vfrom, p.vstep, p.vcount, 1, 300, 0), only = null;
        if (p.values && p.values.length) {                       /* (Print locked: these alone, as the lock has them) */
          only = p.values.map(ironOf); pat = only[0].pat; inset = only[0].inset;
          var uniq = function (k) { return only.map(function (t) { return t[k]; }).filter(function (v, i, a) { return a.indexOf(v) === i; }); };
          flows = uniq('f'); sps = uniq('s'); vs = uniq('v');
        }
        var rowsAll = []; vs.forEach(function (v) { sps.forEach(function (s) { rowsAll.push({ s: s, v: v }); }); });
        /* what the bed holds: columns and rows past it are left off, and said */
        var bed = (ctx.bedMm || 180) - 14, fitC = Math.max(1, Math.floor((bed - I.left - I.edge + I.gap) / (S + I.gap))), fitR = Math.max(1, Math.floor((bed - I.head - I.edge + I.gap) / (S + I.gap)));
        var cutC = flows.slice(fitC), cutR = rowsAll.slice(fitR), rs = rowsAll.slice(0, fitR);
        flows = flows.slice(0, fitC);
        var h = num(ctx.layerMm, 0.2), h1 = num(ctx.firstLayerMm, 0.2), zCard = round(h1 + 4 * h, 4), zName = round(zCard + 2 * h, 4), zTile = round(h1 + 7 * h, 4);
        var nc = flows.length, nr = rs.length, W = I.left + nc * S + (nc - 1) * I.gap + I.edge, H = I.head + nr * S + (nr - 1) * I.gap + I.edge, x0 = -W / 2, y1 = H / 2, e = I.slack;
        var colX = function (c) { return x0 + I.left + c * (S + I.gap); }, rowY = function (r) { return y1 - I.head - (r + 1) * S - r * I.gap; };   /* a tile's left and its front */
        var card = [];
        /* the card: a strip over each row the whole width, and between the windows of a row the pieces left */
        /* (the domes' windows are round, as they are: a square foot under a dome is a flat face touching the curve, and the slicer then takes the
           two for one stretch, too tall to curve - the first card came out in flat layers) */
        if (curved) box(x0, -y1, 0, x0 + W, y1, zCard, card);
        else { for (var r = 0; r <= nr; r++) box(x0, r === nr ? -y1 : rowY(r) + S + e, 0, x0 + W, r === 0 ? y1 : rowY(r - 1) - e, zCard, card);
        for (r = 0; r < nr; r++) for (var c = 0; c <= nc; c++)
          box(c === 0 ? x0 : colX(c - 1) + S + e, rowY(r) - e, 0, c === nc ? x0 + W : colX(c) - e, rowY(r) + S + e, zCard, card); }
        flows.forEach(function (f, c2) { strokeFlat('F' + f, colX(c2) + S / 2, y1 - I.head / 2, zCard, zName, I.px, S + I.gap - 2, card); });
        rs.forEach(function (rw, r2) {
          var cy = rowY(r2) + S / 2, dy = Math.min(3.4, S / 4);
          strokeFlat('S' + rw.s, x0 + I.left / 2, cy + dy, zCard, zName, I.px, I.left - 3, card);
          strokeFlat('V' + rw.v, x0 + I.left / 2, cy - dy, zCard, zName, I.px, I.left - 3, card);
        });
        var pieces = [{ name: 'Ironing card', soup: card, at: [0, 0] }], bands = [], tops = surfPattern(p.top, 'monotonicline'), unders = surfPattern(p.under, 'zigzag');
        var slope = clamp(num(p.slope, 12), 2, 30), D = S, rise = D / 2 * Math.tan(slope * Math.PI / 360);
        while (curved && rise > DOME_MAX_RISE) { slope = round(slope - 0.5, 1); rise = D / 2 * Math.tan(slope * Math.PI / 360); }
        rs.forEach(function (rw, r3) {
          flows.forEach(function (f, c3) {
            var t = { pat: pat, f: f, s: rw.s, v: rw.v, inset: inset };
            if (only && !only.some(function (q) { return q.f === f && q.s === rw.s && q.v === rw.v; })) return;
            var soup = [];
            if (curved) { domeSoup(D, 3, slope, soup); hole(colX(c3) + S / 2, rowY(r3) + S / 2, S / 2 + e, -1, zCard + 1, card); } else box(-S / 2, -S / 2, 0, S / 2, S / 2, zTile, soup);
            pieces.push({ name: Nm + ' F' + f + ' S' + rw.s + ' V' + rw.v, soup: soup, at: [round(colX(c3) + S / 2, 4), round(rowY(r3) + S / 2, 4)],
                          printOver: { ironType: 'topmost', ironPattern: pat, ironFlow: f, ironSpacing: rw.s, ironSpeed: rw.v, ironInset: inset, ironAngle: -1, ironAngleFixed: false } });
            bands.push({ label: 'F' + f + ' S' + rw.s + ' V' + rw.v, value: ironCode(t) });
          });
        });
        var direct = { ironType: 'no ironing', topSurf: tops, timelapse: false };
        if (curved) Object.assign(direct, { solidSurf: unders, npOn: true, npAngle: round(slope + 1, 1), npHeight: round(rise + 0.4, 2), npCount: clamp(Math.round(num(p.count, 5)), 0, 20), npSpeed: 60 });
        return {
          pieces: pieces, rows: Object.assign({}, TEST_ROWS), direct: direct, bands: bands,
          words: bands.length + (curved ? ' domes, ' + round(D, 1) + ' mm across and ' + slope + '\u00b0 at the rim (the curve rises ' + round(rise, 2) + ' mm), ' : ' tiles, ' + S + ' mm square, ') + 'on a card ' + round(W, 1) + ' x ' + round(H, 1) +
            ' mm: ironing flow ' + flows.join(', ') + ' % across, from the left; spacing ' + sps.join(', ') + ' mm down, from the back' + (vs.length > 1 ? ', and again for each speed: ' : ', at ') + vs.join(', ') + ' mm/s. ' +
            (pat === 'concentric' ? 'Concentric' : 'Back and forth at 45\u00b0 to the lines under it') + ', ' + inset + ' mm in from the edge, over a ' + SURF_NAMES[tops] + ' top' + (curved ? ', ' + SURF_NAMES[unders] + ' under it' : '') + '.' +
            (curved && slope < clamp(num(p.slope, 12), 2, 30) ? ' The slope is held at ' + slope + '\u00b0: steeper, a dome this wide would rise more than ' + DOME_MAX_RISE + ' mm.' : '') +
            (cutC.length ? ' No room for flow ' + cutC.join(', ') + ' %.' : '') + (cutR.length ? ' No room for ' + cutR.map(function (q) { return 'S' + q.s + ' V' + q.v; }).join(', ') + '.' : '') +
            ' Layer height, walls' + (curved && num(p.count, 5) > 0 ? ' and infill' : ', infill and the count of top layers') + ' are the Print card\'s.'
        };
      },
      read: 'In raking light, look for the ' + (curved ? 'dome' : 'tile') + ' that is smooth and even all over: the lines under it gone, no gaps between them left open. Dull or lined with the top\'s own lines still showing is too little flow or too wide a spacing; ridges, blobs or a rolled-up edge is too much flow; a rough, torn or melted patch is too hot, too close or too slow.' +
        (curved ? ' On a dome look at the rim too: the nozzle\'s flat tip digs in more the steeper it gets.' : '') + ' Tick it and Lock it: its flow, spacing, speed, pattern and inset go in the Print card\'s Ironing rows. Ironing itself stays as the card has it - turn it on there for a part you want ironed. The flat and the curved test fill the same rows: the last one locked is what they hold.',
      unit: '', step: 1,
      result: function (ctx, v) { var t = ironOf(v); return { ironFlow: t.f, ironSpacing: t.s, ironSpeed: t.v, ironPattern: t.pat, ironInset: t.inset }; },
      resultWords: function (r) { return 'ironing flow ' + r.ironFlow + ' %, spacing ' + r.ironSpacing + ' mm, ' + r.ironSpeed + ' mm/s, ' + (IRON_PATTERNS[r.ironPattern] || r.ironPattern) + ', inset ' + r.ironInset + ' mm'; }
    };
  }
  function fuzzyTest() {
    return {
      id: 'fuzzy', title: 'Fuzzy skin wall', brim: 'none', noPick: true,   /* (a reference: nothing ticked or locked - the owner, 2026-12-30: "Fuzzy skin doesn't need any of the locks it has") */
      fixes: 'Which fuzzy skin to print with: a standing wall of tiles, a column each noise type (Billow, Perlin, Ridged, Voronoi, Classic), each row thicker and coarser than the one under it, read side by side.',
      extra: ['dstart', 'dstep'],
      params: function (ctx) { return { start: 0.1, step: 0.1, bands: 6, dstart: 3.6, dstep: curr(ctx, 'fuzzyDist', 0.8) }; },
      plan: function (ctx, p) {
        var rows = fuzzyRows(p), dist = round(clamp(num(p.dstep, 0.8), 0.1, 5), 2), wl = fuzzyWall(ctx, rows, dist), bands = [];
        rows.forEach(function (rw) { FUZZY_TYPES.forEach(function (ty, ti) { bands.push({ label: ty[1] + ' \u00b7 F' + rw.s + ' T' + rw.t, value: fuzzyCode(ti, rw.t, rw.s) }); }); });
        return {
          pieces: wl.pieces,
          rows: Object.assign({}, TEST_ROWS),
          bands: bands,
          words: rows.length * FUZZY_TYPES.length + ' tiles on a wall ' + round(wl.W, 1) + ' mm wide and ' + round(wl.H, 1) + ' mm tall, on a foot, facing left: a column each noise type (' +
            FUZZY_TYPES.map(function (t) { return t[1] + ' (' + t[2] + ')'; }).join(', ') + ', its three letters over it), a row each from the bottom up - thickness ' +
            rows.map(function (r) { return r.t; }).join(', ') + ' mm, feature size ' + rows.map(function (r) { return r.s; }).join(', ') + ' mm (F and T under the row: feature size, thickness) - points ' + dist +
            ' mm apart. Octaves and persistence are the Print card\'s (' + curr(ctx, 'fuzzyOctaves', 4) + ', ' + curr(ctx, 'fuzzyPersist', 0.5) + '). Each tile is fuzzy on its outside (Contour, not the first layer); the wall is smooth. Classic has no feature size: its column shows the thickness alone.'
        };
      },
      read: 'Look across the tiles in raking light and run a finger over them. Pick the texture you want: its column is the noise type (BIL Billow, PER Perlin, RID Ridged, VOR Voronoi, CLA Classic, over it), its row the feature size and thickness (F and T, under the row). Too thick and the walls go ragged or blobby.',
      unit: '', step: 0.05
    };
  }
  /*
   * THE WALLS AND INFILL GRID (the owner, 2026-12-30, a sketch - wall loops 1 to 5 down the side, infill density 10 to 50 across the top, a
   * square each - "for testing different TPU Shores"): one block a pair, each a part of its own (printOver: its walls and density, gyroid,
   * the tops asked for - none, so the infill shows and no skin stiffens the squeeze), tagged walls/density. A reference: printed once a
   * filament and squeezed by hand, nothing ticked or locked.
   */
  var WFGRID = { walls: [1, 2, 3, 4, 5], minSize: 18   /* (a tab narrower than this is narrower than "5/45" on it) */, gapX: 6, gapY: 4 };
  function wallFillTest() {
    return {
      id: 'wallfill', title: 'Walls and infill grid', noPick: true,
      fixes: 'How firm a part is: a grid of blocks, a row each wall loops 1 to 5, a column each infill density from From to To a Step apart, gyroid, open on top unless asked - one grid a filament, to squeeze side by side. A reference: nothing is locked.',
      fields: [{ k: 'from', unit: '%' }, { k: 'step', unit: '%' }, { k: 'to', unit: '%' }, { k: 'size', unit: 'mm' }, { k: 'height', unit: 'mm' }, { k: 'tops', unit: '' }],
      params: function () { return { from: 10, step: 10, to: 50, size: 20, height: 20, tops: 0 }; },
      plan: function (ctx, p) {
        /* FROM, STEP, TO (the owner, 2026-12-30: "a set piece amount with an odd start stop ... 5-50 which I just did on the grid" gave uneven
           densities): a column each Step from From, none past To - the values typed, not five spread between the ends */
        var G = WFGRID, d0 = clamp(Math.round(num(p.from, 10)), 0, 99), d1 = clamp(Math.round(num(p.to, 50)), 0, 99)   /* (99: a tab holds four characters) */, dens = [];
        var st = Math.max(1, Math.round(Math.abs(num(p.step, 10)))), bed = (ctx.bedMm || 180) - 12;
        for (var d = Math.min(d0, d1); d <= Math.max(d0, d1) + 1e-9; d += st) dens.push(d);
        /* (as many columns as fit across the bed at the smallest block; the rest are named, not dropped unsaid) */
        var fitN = Math.max(1, Math.floor((bed + G.gapX) / (G.minSize + G.gapX))), cut = dens.slice(fitN);
        dens = dens.slice(0, fitN);
        /* (as big as five rows of block and tab, and the columns asked for, leave room for on the bed) */
        var room = Math.min(Math.floor((bed + G.gapY) / G.walls.length - G.gapY - TAG.depth), Math.floor((bed + G.gapX) / dens.length - G.gapX));
        var S = clamp(round(num(p.size, 20), 1), G.minSize, Math.max(G.minSize, Math.min(40, room))), H = clamp(round(num(p.height, 20), 1), 2, 60), tops = clamp(Math.round(num(p.tops, 0)), 0, 20);
        var nr = G.walls.length, nc = dens.length, pieces = [];
        G.walls.forEach(function (w, r) { dens.forEach(function (d, c) {
          pieces.push({ name: 'Walls and infill block ' + w + (w === 1 ? ' wall ' : ' walls ') + d + ' %', soup: tagged(S, S, H, w + '/' + d, 0.6, 0.4, ctx.tagStyle),
                        printOver: { walls: w, density: d, pattern: 'gyroid', topLayers: tops, topThick: 0 },
                        at: [(c - (nc - 1) / 2) * (S + G.gapX), ((nr - 1) / 2 - r) * (S + TAG.depth + G.gapY)] });   /* (1 wall at the back, as the sketch has it on top) */
        }); });
        return {
          pieces: pieces, rows: Object.assign({}, TEST_ROWS), bands: [],
          words: pieces.length + ' blocks, ' + S + ' mm square and ' + H + ' mm tall: wall loops ' + G.walls.join(', ') + ' from the back row to the front, infill ' + dens.join(', ') +
            ' % from left to right, gyroid, ' + (tops ? tops + ' top layer' + (tops === 1 ? '' : 's') : 'open on top') + '. Each tab says walls/density (3/30: 3 walls, 30 %). The bottom layers are the card\'s.' +
            (cut.length ? ' Not on the plate: ' + cut.join(', ') + ' % - no room across the bed. Raise Step, or print them as a second grid.' : '')
        };
      },
      read: 'Off the plate, squeeze the blocks between finger and thumb, across the sides without the tab. Along a row the infill does the work, down a column the walls. Find the one that feels right for the part and print the part with its tab\'s numbers: walls/density. Keep the grid, and print one a filament to compare them.',
      unit: '', step: 1
    };
  }
  function fuzzyTypeWord(t) { return ({ classic: 'Classic', perlin: 'Perlin', billow: 'Billow', ridgedmulti: 'Ridged', voronoi: 'Voronoi' })[t] || String(t); }
  function wallSpeedTest(id, which) {
    var key = which === 'outer' ? 'outerSpeed' : 'innerSpeed', row = which + 'SpeedTest', Which = which === 'outer' ? 'Outer' : 'Inner';
    return {
      id: id, title: Which + ' wall speed',
      fixes: which === 'outer'
        ? 'The fastest the outer wall goes before its face drifts: ringing after the corners, a wavy or rippled face, a seam that wanders. Each band prints the outer wall at its own speed, the inner at the profile\'s.'
        : 'The fastest the inner walls go before they show through: ribs or a wavy face on the outer wall, lines that pull apart. Each band prints the inner walls at its own speed, the outer at the profile\'s.',
      extra: ['band'],
      params: function (ctx) {
        var shape = shapeIn(id, 'square'), top = wallSpeedTop(ctx, which, shape).v, cur = curr(ctx, key, which === 'outer' ? 200 : 300);
        var n = WALL_SPEED.bands, start = Math.max(10, Math.round(Math.min(cur, top) * 0.5 / 10) * 10);
        var step = Math.max(5, Math.round((top - start) / (n - 1) / 5) * 5);
        while (n > 2 && start + (n - 1) * step > top + 1e-6) n--;
        return { start: start, step: step, bands: n, band: WALL_SPEED.band, shape: shape };
      },
      plan: function (ctx, p) {
        var B = clamp(num(p.band, WALL_SPEED.band), 2, 20), n = clamp(Math.round(p.bands), 2, 20), H = n * B, vs = [];
        for (var k = 0; k < n; k++) vs.push(Math.max(1, Math.round(p.start + k * p.step)));
        var round_ = p.shape === 'round', w = num(ctx.wallMm, 0.42), wi = num(ctx.innerWallMm, w), h = num(ctx.layerMm, 0.2);
        /* FOUR LINES (2026-12-16): the PA tower's two-line wall is two outer walls - the outside's and the hole's - and no inner wall at all.
           Two each side, an outer and an inner, as any part's wall: Studio's spacing, each line's width less h (1 - pi/4) where two touch */
        var T = round(2 * w + 2 * wi - 3 * h * (1 - Math.PI / 4), 2), soup;
        var size = wallSpeedSize(ctx, which, p.shape, Math.max.apply(null, vs), T), R = size.radius, S = size.side;
        if (round_) {
          /* the tube, a floor, the seam's rib at the back inside and out, the tallies on the front (a hair into the curve: flat marks on it) */
          /* the facets as wide as the stock cylinder's, however big it is (a 137 mm one on 96 had the tallies' marks across 4.5 mm flats) */
          var segs = Math.max(WALL_SPEED.segs, Math.ceil(WALL_SPEED.segs * R / WALL_SPEED.radius / 4) * 4);
          soup = ringZ(R - T, R, 0, H, segs);
          pin(0, 0, R - T + EMBED, 0, 0.6, segs, soup);
          talliedRound(soup, n, B, R);
          seamRib(soup, 0, R, H);
          box(-RIB.w / 2, R - T - RIB.d, 0, RIB.w / 2, R - T + EMBED, H, soup);
        } else {
          soup = seamRib(tallied(cup(S, S, H, T, 0.6), n, B, -S / 2, -1), 0, S / 2, H);
          box(-RIB.w / 2, S / 2 - T - RIB.d, 0, RIB.w / 2, S / 2 - T + EMBED, H, soup);
        }
        var top = size.top, over = vs.filter(function (v) { return v > top.v + 0.5; });
        var rows = Object.assign({}, TEST_ROWS); rows[row] = [p.start, p.step, B].join(', ');
        return {
          /* two bands or more past the reach would print alike: said before the slice, not found on the part */
          refused: over.length > 1 ? over.length + ' bands would all print at ' + Math.round(top.v) + ' mm/s, ' + top.why + ': set Stop to ' + Math.floor(top.v) + ' or less, or raise Max flow.' : undefined,
          pieces: [{ name: Which + ' wall speed ' + (round_ ? 'cylinder ' : 'tower ') + vs[0] + '-' + Math.min(vs[n - 1], Math.round(top.v)) + ' mm/s', soup: soup, at: [0, 0] }],
          rows: rows,
          bands: vs.map(function (v, k) { return { label: (k + 1) + ' \u00b7 ' + v + ' mm/s' + (v > top.v + 0.5 ? ' (held at ' + Math.round(top.v) + ')' : ''), value: v, fromZ: k * B, toZ: (k + 1) * B }; }),
          words: n + ' bands of ' + B + ' mm, the ' + which + ' wall' + (which === 'inner' ? 's' : '') + ' at ' + vs[0] + ' to ' + vs[n - 1] + ' mm/s, the wall four lines (' + T + ' mm: an outer and an inner each side), ' +
            (round_ ? 'a ' + 2 * R + ' mm cylinder' : 'a ' + S + ' mm square') + '. No slowing for the layer\'s time; the rest of the layer at its own speeds. ' +
            (size.need > 0 ? (size.short
              ? 'Even this big (the most the plate takes) the fastest band\'s layer takes about ' + size.layerS.toFixed(1) + ' s, under the filament\'s ' + size.need + ' s - a Cool wait of ' + size.need + ' s on the Print card makes up the rest. '
              : 'Sized so the fastest band\'s layer takes the filament\'s ' + size.need + ' s or more, the corners cool before the next layer. ') : '') +
            'The most it can reach here is ' + Math.round(top.v) + ' mm/s, ' + top.why + (over.length ? ': ' + over.length + ' band' + (over.length === 1 ? '' : 's') + ' past it print at it' : '') +
            '. Lock Max flow and Pressure advance first.'
        };
      },
      read: which === 'outer'
        ? 'In raking light, look along the face band by band from the bottom (the tallies on the front count them). The first band where the face goes wavy, ripples after a corner, or the lines stop lying evenly on each other is past it. Pick the last clean band: its speed is saved.'
        : 'Look at the outer face band by band from the bottom: the first band where the inner wall shows through - ribs, a wavy face, the two lines parting at the top edge - is past it. Pick the last clean band: its speed is saved.',
      unit: 'mm/s', step: 5,
      result: function (ctx, v) { var o = {}; o[key] = Math.round(clamp(v, 5, 1000)); return o; },
      resultWords: function (r) { return which + ' wall speed ' + r[key] + ' mm/s'; }
    };
  }
  function paWall(w, h) { return round(2 * w - h * (1 - Math.PI / 4), 2); }
  function tempLimits(ctx, temps) {
    var b = (ctx && ctx.base) || {}, lo = num(b.rangeLow, -Infinity), hi = num(b.rangeHigh, Infinity);
    var off = temps.filter(function (t) { return t < lo || t > HOTEND_MAX; }), past = temps.filter(function (t) { return t > hi && t <= HOTEND_MAX; });
    return {
      refused: off.length ? 'This filament prints from ' + lo + ' °C, and the hotend goes to ' + HOTEND_MAX + ' °C: ' + off.join(', ') + ' °C is outside that.' : null,
      note: past.length ? ' ' + past.join(', ') + ' °C is past the filament\'s stated top of ' + hi + ' °C - fine for finding where it stops printing well; watch it.' : ''
    };
  }
  /* THE OWNER'S COOL PLATES (2026-12-11, the makers' charts: "It's nice to have ranges in view for reference when tuning"): the P1S's is a BIQU
     Glacier, the A1 mini's a TMYPN. Bambu's own Cool Plate presets are for Bambu's plate (PLA 35, PETG 0 - "not for it"), under what these ask:
     with no bed locked on the plate, the Bed row and the bed test start in the middle of the maker's range for the filament */
  var COOL_PLATES = {
    p1s: { name: 'BIQU Glacier', ranges: { PLA: [45, 55], PETG: [60, 70] } },
    a1mini: { name: 'TMYPN cool plate', ranges: { PLA: [30, 50], PETG: [50, 70] } }
  };
  /** The owner's plate for `ctx` on `plate` (default the card's): { name, ranges, kind, range, mid } - range and mid null for a filament its maker gives none for. */
  function plateRange(ctx, plate) {
    var pl = plate !== undefined ? plate : ctx && ctx.plateType, cp = pl === 'Cool Plate' && ctx ? COOL_PLATES[ctx.printer] : null;
    if (!cp) return null;
    var f = kindOf(ctx), kind = /petg/i.test(f) ? 'PETG' : /tpu/i.test(f) ? '' : /pla/i.test(f) ? 'PLA' : '', r = kind ? cp.ranges[kind] : null;
    return { name: cp.name, ranges: cp.ranges, kind: kind, range: r || null, mid: r ? round5((r[0] + r[1]) / 2) : null };
  }
  /** The plate's ranges in words, for the bed test: "BIQU Glacier (the P1S's Cool Plate): PLA 45-55 °C · PETG 60-70 °C. ..." */
  function plateRangeWords(ctx) {
    var pr = plateRange(ctx);
    if (!pr) return '';
    return pr.name + ' (the ' + (ctx.printerLabel || ctx.printer) + '\'s Cool Plate), its maker says: ' +
      Object.keys(pr.ranges).map(function (k) { return k + ' ' + pr.ranges[k][0] + '–' + pr.ranges[k][1] + ' °C'; }).join(' · ') + '.' +
      (pr.range ? ' With none locked on it, this ' + pr.kind + ' starts in the middle, ' + pr.mid + ' °C.' : ' Nothing stated for this filament.');
  }
  function rangeWords(ctx) {
    var b = (ctx && ctx.base) || {};
    if (b.rangeLow == null || b.rangeHigh == null) return '';
    return (ctx.filamentLabel || 'This filament') + ': ' + b.rangeLow + ' to ' + b.rangeHigh + ' °C stated' + (b.nozzleTemp != null ? ', ' + b.nozzleTemp + ' °C its own' : '') +
      '. A test can go past the top to the hotend\'s ' + HOTEND_MAX + ' °C, not under the bottom.';
  }
  /* a flow ratio's range: down to 0.4 for a foaming filament (a TPU Air at 270 C prints at 0.52 - 2026-12-29) */
  var FLOW_MIN = 0.4, FLOW_MAX = 1.2;
  var TESTS = [
    {
      id: 'temp', title: 'Nozzle temperature: full tower',
      fixes: 'Layer bonding, stringing, bridges and first-layer grip all start here. Each band is a few degrees cooler than the one under it.',
      params: function (ctx) {
        var b = ctx.base || {}, lo = num(b.rangeLow, 190), hi = num(b.rangeHigh, 260), mid = num(b.nozzleTemp, 220);
        /* hardened steel moves heat into the filament more slowly: start the tower 10 C hotter */
        var start = clamp(Math.round((mid + 10 + (hardened(ctx) ? 10 : 0)) / 5) * 5, lo, hi);
        start = Math.max(start, Math.min(hi, round5(lo + 30)));   /* room for a tower above the filament's lowest: no band under it */
        var bands = clamp(Math.floor((start - lo) / 5) + 1, 2, 7);
        return { start: start, step: -5, bands: bands };
      },
      plan: function (ctx, p) {
        var B = p.bandMm || 8, n = clamp(Math.round(p.bands), 2, 10), b = ctx.base || {};
        var temps = [];
        for (var k = 0; k < n; k++) temps.push(p.start + k * p.step);
        var lim = tempLimits(ctx, temps);
        return {
          pieces: [{ name: 'Temperature tower ' + temps[0] + '-' + temps[n - 1], soup: tempTower(n, B, temps), at: [0, 0] }],
          rows: Object.assign({}, TEST_ROWS, { nozzleTemp: p.start, tempStep: p.step, tempBand: B }),
          bands: temps.map(function (t, k) { return { label: t + ' °C', value: t, fromZ: k * B, toZ: (k + 1) * B }; }),
          refused: lim.refused,
          words: n + ' bands of ' + B + ' mm, ' + temps[0] + ' °C at the bottom to ' + temps[n - 1] + ' °C at the top.' + lim.note
        };
      },
      read: 'Pick the coolest band whose bridge is flat, whose posts have no strings between them, and whose layers do not split when you bend the posts. Hotter bonds better; cooler bridges and strings less.',
      unit: '°C', step: 5,
      result: function (ctx, v) {
        /* the first layer as much hotter as the filament's preset has it, never past the filament's stated top. A filament of the owner's
           takes none: the preset under it is another filament's (2026-12-29: a TPU Air locked at 270 printed its first layer at 290, CR-TPU's
           235 over 215 added on, over its stated 270) */
        var b = ctx.base || {}, t = Math.round(v), lift = /^custom-/.test(ctx.filament || '') ? 0 : num(b.firstTemp, t) - num(b.nozzleTemp, t);
        return { nozzleTemp: t, firstTemp: Math.max(t, Math.min(t + lift, num(b.rangeHigh, HOTEND_MAX))) };
      },
      resultWords: function (r) { return 'nozzle ' + r.nozzleTemp + ' °C' + (r.firstTemp != null ? ', first layer ' + r.firstTemp + ' °C' : ''); }
    },
    {
      id: 'maxflow', title: 'Max flow', brim: 'both',      /* a 0.84 mm wall 25 mm tall on a 250 mm track: it lifts without one (the owner's P1S, twice) */
      fixes: 'How much the hotend can melt. Past it, lines come out thin and lose their grip on the layer below, whatever the flow ratio says, so fast parts look under-extruded and slow parts look fine.',
      params: function (ctx) {
        var b = ctx.base || {}, m = num(b.maxFlow, 12), start = Math.max(1, round(m * 0.6, 0)), s0 = m < 6 ? 0.5 : 1;
        /* no band past the printer's top speed (the owner's P1S track, 2026-12-07: 18-42 at 0.2 mm asked 580 mm/s of a 500 mm/s printer, and
           every band past 36 printed alike): the top band at most the flow the test's line carries at that speed (a stadium bead, 5 % kept
           back) - at the test's own layer and line (maxflowGeom). From a usable 60 % of the filament's max flow up to two and a half times
           it, where a hotend gives out, as far as that top allows; a flow step apart, wider where 25 bands would not reach */
        var g = maxflowGeom(ctx), top = maxflowTop(Object.assign({}, ctx, { layerMm: g.layer, wallMm: g.wall }), true);
        var end = Math.min(top, Math.max(m * 2.5, start + 4 * s0));
        if (end - start < 4 * s0) start = Math.max(s0, round(end - 4 * s0, 1));
        var step = s0;
        if ((end - start) / s0 + 1 > 26) step = Math.ceil((end - start) / 24 / (s0 / 2) - 1e-9) * (s0 / 2);
        return { start: start, step: step, bands: clamp(Math.floor((end - start) / step + 1e-9) + 1, 5, 25), bandMm: 1, top: round(top, 1) };
      },
      /*
       * THE MAX FLOW RING (the owner, 2026-12-07: "just having corners threw the whole test off, as it was speeding up and slowing down too
       * much to gain momentum" - a MakerWorld volumetric flow ring read the A1 mini's PETG at once, losing grip at 21 mm3/s, twice). A
       * stadium ring, no corner anywhere on it: two long straights and two wide round ends the nozzle takes at speed. Its wall two lines
       * (MAXFLOW_WALL, no gap infill to outrun the printer), a 1 mm band a flow step, every line of a band at exactly that flow. The flow is
       * written every five bands on a fin off the left end (facing front, where the ring's seam goes too), and G-scope's slider and Studio's
       * marks name every band.
       */
      plan: function (ctx, p) {
        /* a band a whole number of the test's layers (0.98 mm at 0.14, 1.12 at 0.28): no layer split between two flows */
        var G = maxflowGeom(ctx), B = round(G.layer * Math.max(1, Math.round(num(p.bandMm, 1) / G.layer)), 3), n = clamp(Math.round(p.bands), 2, 40), flows = [];
        for (var k = 0; k < n; k++) flows.push(round(p.start + k * p.step, 2));
        /* A RACETRACK ON THE DIAGONAL (the owner, 2026-12-07, the 150 x 100 ring: "the straight runs are only about 53 mm ... held all the way
           through"; and its round ends, each a run of short segments, held the nozzle far under the band's speed - most of every lap). Long and
           thin, laid along the bed's diagonal: straights as long as the bed allows (180 mm on the A1 mini), tight ends where alone it slows.
           At 450 mm/s it is up to speed in about 20 mm - the straights hold the band's flow, so the band past the hotend breaks */
        var bed = ctx.bedMm || 180, Wy = 30, Lx = Math.min(320, Math.floor((bed - 12) * Math.SQRT2 - Wy)), H = n * B;
        /* + 0.005: over the mesh checker's 0.42 (a float 0.42 reads 0.419998), and clear of the slicer's thin-wall limit (1.05 lines, 0.441):
           its outline is simplified to 0.012 mm, which on a curve's inside widens the band by up to that - at + 0.02 (0.440) stretches of the
           horseshoe read as two-line wall, printed as loops of their own and the line cut in three, 140 mm travels between (the owner,
           2026-12-08: "jumping back and forth to different places on the track") */
        var W = G.wall + 0.005, shoe = p.shape === 'horseshoe', gctx = Object.assign({}, ctx, { layerMm: G.layer, wallMm: G.wall });
        /* the horseshoe at its full size on the P1S, smaller on the A1 mini (its brim inside the bed), centred; one wall, nothing on it */
        var sc = Math.min(1, (bed - 32) / 170), line = shoe ? horseshoeLine(sc) : null;
        return {
          pieces: [shoe ? { name: 'Max flow horseshoe ' + flows[0] + '-' + flows[n - 1], soup: pathRing(line, W, H), at: [0, 0] } : { name: 'Max flow track ' + flows[0] + '-' + flows[n - 1], soup: stadiumRing(Lx, Wy, W, H), at: [0, 0], turn: -45 }],                /* front-right to back-left: clear of the P1S's no-print front-left corner (the owner, 2026-12-07) */                 /* turned onto the diagonal once merged (turnSoup: merged turned, the seams met in slivers) */
          rows: Object.assign({}, TEST_ROWS, { flowTest: [p.start, p.step, B].join(', '), layer: G.layer, lwOuter: G.wall }), layerMm: G.layer,
          bands: flows.map(function (f, k) { return { label: (k + 1) + ' \u00b7 ' + f + ' mm³/s', value: f, fromZ: k * B, toZ: (k + 1) * B }; }), byLayer: true,
          words: n + ' bands of ' + B + ' mm, ' + flows[0] + ' to ' + flows[n - 1] + ' mm³/s, ' + (shoe ? 'on a horseshoe, one wall (straights of ' + Math.round(54 * sc) + ' to ' + Math.round(95 * sc) + ' mm, no bend tighter than ' + Math.round(25 * sc) + ' mm)' : 'on a racetrack along the diagonal, one wall (straights of ' + (Lx - Wy) + ' mm)') + '. Every line of a band is printed at exactly that flow, whatever the speeds and the filament\'s max flow say. Printed at ' + G.layer + ' mm layers and a ' + G.wall + ' mm line (the nozzle\'s thickest layer, a line half again its width; the card\'s rows go back when it is locked): the printer\'s top speed carries about ' + maxflowTop(gctx, !shoe) + ' mm³/s' + (shoe || !ctx.perAxis ? '' : ' on the diagonal') + ', so each band runs faster than the one under it' + (flows[n - 1] > maxflowTop(gctx, !shoe) ? ' - up to ' + maxflowTop(gctx, !shoe) + '; a band past that prints slower than its number (G-scope says so)' : '') + '.'
        };
      },
      read: 'Look along the long straights: the first band that tears, goes thin or gappy, or loses its grip on the layer below is past the hotend - squeeze the straights and it splits there. Note the layer it breaks at - the printer\'s screen counts them as it prints, and Studio\'s slider - and find it in the layers listed above. Pick the last clean band; 10 % under it is saved.',
      unit: 'mm³/s', step: 0.5,
      result: function (ctx, v) { return { maxFlow: round(v * 0.9, 1) }; },
      resultWords: function (r) { return 'max flow ' + r.maxFlow + ' mm³/s'; }
    },
    {
      /* ONE TEST, TOWER OR LINES (the owner, 2026-12-30: "1- Pressure Advance Test. Toggle option of tower or lines"): the Shape picks the
         piece; the lines are the test that was Pressure advance: lines (TEST_BY_ID.paline, off the card), with their own range */
      id: 'pa', title: 'Pressure advance', shapeResets: true,
      brim: function (p) { return p && p.shape === 'lines' ? 'none' : null; },
      fixes: 'Bulging corners, gaps just after a corner, and seams that look different at different speeds. Tower: a band for each K, read at its corners. Lines: one line for each K on a pad, slow then fast then slow, read where it speeds up and slows down - for when the corners are hard to call.',
      params: function (ctx) {
        if (shapeIn('pa', 'tower') === 'lines') return Object.assign({}, TEST_BY_ID.paline.params(ctx), { band: PA_TOWER.band, shape: 'lines' });
        var f = kindOf(ctx), tpu = /tpu/i.test(f), petg = /petg/i.test(f);
        var o = { band: PA_TOWER.band, shape: 'tower' };
        return Object.assign(tpu ? { start: 0, step: 0.02, bands: 10 } : petg ? { start: 0, step: 0.01, bands: 10 } : { start: 0, step: 0.006, bands: 10 }, o);
      },
      /* THE CARD'S BAND (the owner, 2026-12-10, PLA and a clear PETG tower: "maybe 1-2 of the 4 corners on levels looking good. Spin more
         to confirm, and it gets screwy. Think we might need more time between modifiers"; 2026-12-11: "Scratch the pausing between layers ...
         If it's still convoluted, the answer is longer stretches between tallies") - taller bands, the tower run straight through */
      extra: ['band'],
      plan: function (ctx, p) {
        if (p.shape === 'lines') return TEST_BY_ID.paline.plan(ctx, p);
        /* 5 mm a band (the owner, 2026-12-09, two PETG towers of 2 mm bands: "more space between steps, so the changes are more clear") - 25
           layers a K, the corners settled before the next; ten bands 50 mm, MakerWorld's tower's height. Band on the card since 2026-12-10 */
        var B = clamp(num(p.band, PA_TOWER.band), 2, 20), n = clamp(Math.round(p.bands), 2, 20), ks = [], H = n * B;
        for (var k = 0; k < n; k++) ks.push(round(p.start + k * p.step, 4));
        /* EVERY CORNER THE SAME (2026-12-10): the 1.2 mm wall sliced as two loops with gap infill between - starting and stopping at every
           corner, a 0.9 mm dab in each - and the inside loop's seam on a corner. The wall is two lines now, nothing between them, and a rib
           on the inside as on the outside, so both loops start at the back's middle and every corner is passed at speed, uninterrupted */
        var w = num(ctx.wallMm, 0.42), h = num(ctx.layerMm, 0.2), T = paWall(w, h);
        var soup = seamRib(tallied(cup(40, 40, H, T, 0.6), n, B, -20, -1), 0, 20, H);
        box(-RIB.w / 2, 20 - T - RIB.d, 0, RIB.w / 2, 20 - T + EMBED, H, soup);
        return {
          pieces: [{ name: 'PA tower K' + ks[0] + '-' + ks[n - 1], soup: soup, at: [0, 0] }],
          /* (no wait between layers: the owner, 2026-12-11, "That's not the way.. If the infill was the problem, I want to let it run") */
          rows: Object.assign({}, TEST_ROWS, { paTest: [p.start, p.step, B].join(', ') }),
          bands: ks.map(function (v, k) { return { label: (k + 1) + ' \u00b7 K ' + v, value: v, fromZ: k * B, toZ: (k + 1) * B }; }),
          words: n + ' bands of ' + B + ' mm, K ' + ks[0] + ' to ' + ks[n - 1] + ', the wall two lines (' + T + ' mm). Every line at 90 % of the filament\'s max flow - the same speed in every band, no slowing for the layer\'s time - so lock Max flow first. When sending, turn off the printer\'s own flow dynamics calibration.'
        };
      },
      read: 'Tower: look at the four corners (the seam is on the rib at the back, out of the way): too little K bulges them and leaves a thin patch after; too much rounds them off and leaves a gap before. Pick the band with the sharpest, fullest corners. Lines: look along each line a quarter of the way in from each end, where it speeds up and slows down. Too little K: the line swells there. Too much: it thins or breaks just before the slow-down. Pick the line that keeps one even width all the way across; the pad numbers every other line. The two read at different speeds, so they need not agree to the last digit: lock the one whose piece is like what you print.',
      unit: 'K', step: 0.005,
      result: function (ctx, v) { return { pa: round(clamp(v, 0, 2), 4) }; },
      resultWords: function (r) { return 'pressure advance K ' + r.pa; }
    },
    /*
     * PA LINES (the owner, 2026-12-09: "I'd like to add one of these line tests as a follow-up to our tower. Fairly easy to read when it's not
     * clear" - Bambu Studio's line test read PETG Basic on the A1 mini at about 0.04 where the tower gave mixed readings). Bambu Studio's
     * layout: one line a K, 3.5 mm apart, the lowest K in front, each 80 mm - 20 slow, 40 fast, 20 slow - one layer on the plate, and a pad
     * beside them with every other line's K raised on it. Each line is a piece of its own, one line wide ("PA line K0.032": the planner's
     * objectPA gives it its K, an M900 before it, and its speeds - the fast half at 90 % of the max flow, as the tower; the quarters a quarter
     * of that). Where K is right the line stays one width through both speed changes; too little bulges where it slows, too much thins or
     * breaks. Shares the tower's rounds and its lock (base 'pa').
     */
    {
      id: 'paline', base: 'pa', title: 'Pressure advance: lines', brim: 'none',
      fixes: 'A follow-up to the tower, for when its corners are hard to call: one line for each K, slow then fast then slow. Read where each line speeds up and slows down.',
      params: function (ctx) {
        var cur = curr(ctx, 'pa', NaN), f = kindOf(ctx), tpu = /tpu/i.test(f), petg = /petg/i.test(f);
        /* round what the tower (or the filament) has: K 0.02 either side of it, a line every 0.002 */
        if (cur > 0) return { start: round(Math.max(0, cur - 0.02), 3), step: 0.002, bands: 21 };
        return tpu ? { start: 0, step: 0.01, bands: 21 } : petg ? { start: 0, step: 0.004, bands: 26 } : { start: 0, step: 0.002, bands: 30 };
      },
      plan: function (ctx, p) {
        var n = clamp(Math.round(p.bands), 2, 40), ks = [], h0 = ctx.firstLayerMm || 0.2, h = ctx.layerMm || 0.2, W = num(ctx.wallMm, 0.42) + 0.005;
        for (var k = 0; k < n; k++) ks.push(round(p.start + k * p.step, 4));
        if (p.values && p.values.length) ks = p.values.map(function (v) { return round(v, 4); }).slice(0, 40);
        /* ON A PAD (the owner, 2026-12-09, the lines laid straight on the A1 mini's textured sheet: "hard to read, but I see it" - a first-layer
           bead pressed into the texture hides its swell and thinning): three layers of flat plastic under the lines, each line on top of its own
           strip of it - the strips butt into one pad, and the pad lifts off whole to tilt to the light. The line's K and speeds are on its top
           layer only (nso-print-planner.js objPA); the pad prints at the locked K */
        var L = PALINE.len, Y = PALINE.gap, M = PALINE.margin, T = round(h0 + 2 * h, 3), y0 = -(ks.length - 1) * Y / 2, padW = PALINE.padW, x1 = L / 2 + M, px = 1.2;
        /* each piece built about its own middle and put at its place (`at`): the plate centres every piece on itself (the owner, 2026-12-09:
           all 21 lines built in place and put at [0, 0] printed as one) */
        var pieces = ks.map(function (v, k) {
          var so = box(-x1, -Y / 2, 0, x1, Y / 2, T);
          box(-L / 2, -W / 2, T, L / 2, W / 2, T + h, so);
          return { name: 'PA line K' + v, soup: so, at: [0, y0 + k * Y] };
        });
        /* the numbers' pad, as thick as the lines' pad: every other line's K raised a layer on it, level with its line */
        /* 1.5 mm past the first and last lines: their K (5 x 1.2 mm tall, over 3.5 mm lines) sits on the pad, not off its end */
        var padH = ks.length * Y + 3, pad = box(-padW / 2, -padH / 2, 0, padW / 2, padH / 2, T);
        ks.forEach(function (v, k) { if (k % 2 === 0) faceTagFlat(String(v), 0, y0 + k * Y, T, T + h, px, padW - 2, pad); });
        pieces.push({ name: 'PA line numbers', soup: pad, at: [x1 + 1 + padW / 2, 0] });
        return {
          pieces: pieces,
          rows: Object.assign({}, TEST_ROWS),
          bands: ks.map(function (v) { return { label: 'K ' + v, value: v }; }),
          words: ks.length + ' lines, K ' + ks[0] + ' to ' + ks[ks.length - 1] + ' (every other one numbered beside it), each ' + L + ' mm: a quarter slow, the middle half fast, a quarter slow. On a ' + T + ' mm pad, so the lines lie on flat plastic, not the sheet\'s texture.'
        };
      },
      read: 'Look along each line where it speeds up and where it slows down, a quarter of the way in from each end. Too little K: the line swells there. Too much: it thins or breaks just before the slow-down. Pick the line that keeps one even width all the way across - run a fingernail over the two changes if the light will not tell. The pad numbers every other line; the ones between are halfway.',
      unit: 'K', step: 0.001,
      result: function (ctx, v) { return { pa: round(clamp(v, 0, 2), 4) }; },
      resultWords: function (r) { return 'pressure advance K ' + r.pa; }
    },
    /*
     * WALL SPEEDS (the owner, 2026-12-16: "add calibration tests for inner/outer wall speeds, so we can find where quality starts to drift
     * exactly"; Shape: both, a square and a round tower; two tests, each its own lock; the lock fills the Print card's Outer / Inner wall
     * speed rows). A tower of four-line walls (an outer and an inner wall each side, nothing between) in bands of its own wall speed - the planner's
     * outerSpeedTest / innerSpeedTest: that wall alone at the band's speed, no slowing for the layer's time, the rest at its own. Square: a 40 mm
     * box, its seam on the rib at the back - ringing after the corners, wobble along the straights. Round: a 50 mm cylinder, no corners - an
     * even curve, the speed held all the way round. The bands run from half the row's speed up to the most the wall can reach: the printer's
     * top speed, the filament's max flow over the wall's bead, and (square) what the wall's acceleration reaches along a side.
     */
    wallSpeedTest('wallout', 'outer'),
    wallSpeedTest('wallin', 'inner'),
    /* SMALL PERIMETERS (smallPerimTest; the owner, 2026-12-18) */
    smallPerimTest(),
    /* THE FUZZY SKIN CARD (fuzzyTest; the owner, 2026-12-17) */
    fuzzyTest(),
    wallFillTest(),
    {
      id: 'flow', title: 'Flow ratio: full', brim: 'none',                /* 2 mm squares (and the quick one's) */
      fixes: 'Rough, ridged tops (too much) or gaps between top lines (too little). Run it after max flow, or the fast lines will be short whatever the ratio.',
      /* Start / Stop the flow ratio itself, in per cent: 10 under to 10 over the one now, 5 apart */
      params: function (ctx) { var c = Math.round(curr(ctx, 'flowRatio', 1) * 100); return { start: c - 10, step: 5, bands: 5, pct: 1 }; },
      plan: function (ctx, p) {
        var n = clamp(Math.round(p.bands), 2, 9), pieces = [], perRow = n > 5 ? Math.ceil(n / 2) : n, S = 20, G = 6, T = TAG.depth;
        var ratio = num(ctx.rows && ctx.rows.flowRatio, num(ctx.base && ctx.base.flowRatio, 1));
        /* each square at a flow ratio of two decimals - the number on its tag and in the Flow ratio row - its share of the ratio in its name */
        var targets = [];
        for (var k = 0; k < n; k++) targets.push(round(clamp(ratio * (1 + (p.start + k * p.step) / 100), FLOW_MIN, FLOW_MAX), 2));
        if (p.pct) { targets = pctValues(p, 100, FLOW_MIN * 100, FLOW_MAX * 100, 2); n = targets.length; perRow = n > 5 ? Math.ceil(n / 2) : n; }
        if (p.values && p.values.length) { targets = p.values.map(function (v) { return round(clamp(v, FLOW_MIN, FLOW_MAX), 2); }).slice(0, 10); n = targets.length; perRow = n > 5 ? Math.ceil(n / 2) : n; }
        targets.forEach(function (t, k) {
          var r = Math.floor(k / perRow), c = k % perRow, cols = Math.min(perRow, n - r * perRow);
          var x = (c - (cols - 1) / 2) * (S + G), y = n > perRow ? (r === 0 ? (S + T + G) / 2 : -(S + T + G) / 2) : 0;
          pieces.push({ name: 'Flow ratio test ' + signed(round((t / ratio - 1) * 100, 2)) + ' % (' + t.toFixed(2) + ')', soup: tagged(S, S, p.h || 3, t.toFixed(2), 0.6, 0.4, ctx.tagStyle), at: [x, y] });
        });
        return {
          pieces: pieces,
          rows: Object.assign({}, TEST_ROWS),
          bands: targets.map(function (t) { return { label: t.toFixed(2), value: t }; }),
          pending: { flowRatio: ratio },
          words: n + ' squares at flow ratio ' + targets.map(function (t) { return t.toFixed(2); }).join(', ') + ' (now ' + ratio + '). Each square\'s tab says its ratio.'
        };
      },
      read: 'Run a finger over the tops in good light. Pick the square whose top is smooth and closed, with no ridges and no gaps between lines: its tag is the flow ratio saved. For a closer look, print a second plate with a smaller Step around it.',
      unit: '', step: 0.01,
      result: function (ctx, v) { return { flowRatio: round(clamp(v, FLOW_MIN, FLOW_MAX), 3) }; },
      resultWords: function (r) { return 'flow ratio ' + r.flowRatio; }
    },
    {
      id: 'fan', title: 'Cooling: full part', brim: 'none',
      fixes: 'How much part fan a whole part wants. Tiles, a fan each, far enough apart that one tile\'s air does not reach the next. Inside each: a few layers of sparse infill, then a few solid, on repeat - every solid group starts as a bridge over the infill, where cooling shows most.',
      extra: ['sparse', 'solid', 'repeats', 'gap'],
      params: function (ctx) {
        var soft = /petg|tpu/i.test(kindOf(ctx));
        return Object.assign(soft ? { start: 0, step: 20, bands: 4 } : { start: 40, step: 20, bands: 4 }, COOL);
      },
      plan: function (ctx, p) {
        var n = clamp(Math.round(p.bands), 1, 16), fans = [];
        for (var k = 0; k < n; k++) { var f = clamp(Math.round(p.start + k * p.step), 0, 100); if (fans.indexOf(f) < 0) fans.push(f); }
        if (p.values && p.values.length) fans = p.values.map(function (v) { return clamp(Math.round(v), 0, 100); });
        return coolingStacks(ctx, fans, p);
      },
      read: 'Watch each solid group\'s first layer go down, or stop the print on one and look: it lies on the sparse infill as a bridge. Strands that sag between the infill lines, or stay soft and stringy: too little fan. Strands that curl up, lift at their ends or do not stick to the infill lines: too much. Then the top in raking light, and a nail across it. Tick the tile whose bridges lay flat and whose top is closed, and Lock it.',
      unit: '%', step: 10,
      result: function (ctx, v) { return { fanMax: Math.round(clamp(v, 0, 100)) }; },
      resultWords: function (r) { return 'fan at most ' + r.fanMax + ' %'; }
    },
    {
      /* ONE TEST (the owner, 2026-12-30: "1- Retraction test. Put the pillars into the dropdown of the cones test so any version can be put
         on the plate from the one test"): the Shape picks the piece - Pillars, or the cones test's three (TEST_BY_ID.retcone, off the card).
         One default range for every shape, the filament's: the cones' own (0.2 mm either side of the row's length) could show five bad
         lengths and lock one */
      id: 'retract', title: 'Retraction',
      fixes: 'Strings between parts, and the blob or the gap where the nozzle starts again after a travel. Pillars, for most parts: two pins, each band up them its own retraction length. Cones, Needles and Cluster, for filament that strings only on slim parts: a whole set for each length, side by side.',
      /* the owner, 2026-12-04: the P1S's rough spots were all where it lifts and moves - a nonplanar dome's rim, the wave's starts */
      params: function (ctx) {
        var f = kindOf(ctx), tpu = /tpu/i.test(f), petg = /petg/i.test(f);
        return Object.assign(tpu ? { start: 0, step: 0.1, bands: 8 } : petg ? { start: 0.4, step: 0.2, bands: 8 } : { start: 0.2, step: 0.2, bands: 8 }, { shape: shapeIn('retract', 'pillars') });
      },
      plan: function (ctx, p) {
        var B = p.bandMm || 4, n = clamp(Math.round(p.bands), 2, 15), lens = [];
        for (var k = 0; k < n; k++) lens.push(round(Math.max(0, p.start + k * p.step), 2));
        if (RETCONE[p.shape]) return coneSets(ctx, lens.filter(function (v, i) { return lens.indexOf(v) === i; }), p.shape);
        /* TWO ROUND PINS (the owner, 2026-12-06, a MakerWorld stringing test: "something like this instead of the dual towers ... a clearer
           reading on any gaps/stringing"): 6 mm pins 34 mm apart on a 1 mm base, every layer a retraction, a travel across the gap and a
           start - the strings hang in the open between them. The bands' tallies on a fin off the left pin's outside, facing front; the seam
           on a rib at each pin's back, away from the gap */
        var H = n * B, R = 3, X = 20, fw = Math.max(8, tallyWidth(n) + 2), fx1 = -X - R + 0.6, fx0 = fx1 - fw;
        return {
          pieces: [{ name: 'Retraction pins ' + lens[0] + '-' + lens[n - 1] + ' mm', soup: (function () {
            var out = [];
            box(fx0 - 1, -10, 0, X + R + 4, 10, 1, out);                      /* the base */
            pin(-X, 0, R, 0.8, H, 48, out); pin(X, 0, R, 0.8, H, 48, out);
            box(fx0, -1.2, 0.8, fx1, 1.2, H, out);                              /* the fin, 2.4 mm thick, its front at y -1.2 */
            tallied(out, n, B, -1.2, -1, (fx0 + fx1) / 2);
            seamRib(out, -X, R - 0.3, H); return seamRib(out, X, R - 0.3, H);
          })(), at: [0, 0] }],
          rows: Object.assign({}, TEST_ROWS, { retractTest: [p.start, p.step, B].join(', '), retractLen: '' }),
          bands: lens.map(function (v, k) { return { label: (k + 1) + ' \u00b7 ' + v + ' mm', value: v, fromZ: k * B, toZ: (k + 1) * B }; }),
          words: n + ' bands of ' + B + ' mm, retraction ' + lens[0] + ' to ' + lens[n - 1] + ' mm. Each layer the nozzle crosses 34 mm of air between the pins.'
        };
      },
      read: 'Look between the pins or cones, against a dark background, and where the nozzle arrives on each: too little retraction leaves strings across the gap and a blob where it starts; too much leaves a thin start or a gap after it, and can jam soft filament. Pillars: pick the shortest band with no strings and a clean start; the fin\'s marks count the band. Cones, Needles and Cluster: each set is one length from foot to tip, its tab says which - compare the sets at the same height, the tips hardest, and pick the shortest length whose set is clean as far up as you care about. Strings from one set across to the next are the hop between them: read inside a set.',
      unit: 'mm', step: 0.1,
      result: function (ctx, v) { return { retractLen: round(clamp(v, 0, 3), 2) }; },
      resultWords: function (r) { return 'retraction ' + r.retractLen + ' mm'; }
    },
    /*
     * RETRACTION: CONES (the owner, 2026-12-10: "I noticed PETG only strings on very slim columns/cones. Make a few cone options, so we can
     * cover different applications. and really hone each filament in"): the pillars' follow-up, sharing their lock - K-style, a fine round
     * about the length the pillars locked, on what strings: slim tips, where each layer is a few seconds and the nozzle never cools. Three
     * layouts, banded up the height as the pillars: Cones (two 10 mm cones 34 mm apart - parts that end in points), Needles (two 4 mm spikes
     * 15 mm apart - fine details: antennae, pins, text), Cluster (five 8 mm cones in a ring - many small parts, short hops every way)
     */
    {
      id: 'retcone', base: 'retract', title: 'Retraction: cones',
      fixes: 'The pillars\' follow-up, for filament that strings only on slim parts: cones a travel apart, each band its own retraction length about the one the pillars locked. Cones for parts that end in points, Needles for fine details, Cluster for many small parts.',
      params: function (ctx) {
        var cur = curr(ctx, 'retractLen', NaN), f = kindOf(ctx), tpu = /tpu/i.test(f), petg = /petg/i.test(f);
        /* round the locked length: 0.2 mm either side, a band every 0.1 */
        if (cur >= 0) return { start: round(Math.max(0, cur - 0.2), 2), step: 0.1, bands: 5, shape: shapeIn('retcone', 'cones') };
        return Object.assign(tpu ? { start: 0, step: 0.1, bands: 8 } : petg ? { start: 0.4, step: 0.2, bands: 8 } : { start: 0.2, step: 0.2, bands: 8 }, { shape: shapeIn('retcone', 'cones') });
      },
      plan: function (ctx, p) {
        var B = p.bandMm || 4, n = clamp(Math.round(p.bands), 2, 15), lens = [];
        for (var k = 0; k < n; k++) lens.push(round(Math.max(0, p.start + k * p.step), 2));
        var H = n * B, shape = RETCONE[p.shape] ? p.shape : 'cones', S = RETCONE[shape], out = coneLayout(shape, n, B);
        return {
          pieces: [{ name: 'Retraction ' + S.name + ' ' + lens[0] + '-' + lens[n - 1] + ' mm', soup: out, at: [0, 0] }],
          rows: Object.assign({}, TEST_ROWS, { retractTest: [p.start, p.step, B].join(', '), retractLen: '' }),
          bands: lens.map(function (v, k) { return { label: (k + 1) + ' \u00b7 ' + v + ' mm', value: v, fromZ: k * B, toZ: (k + 1) * B }; }),
          words: n + ' bands of ' + B + ' mm, retraction ' + lens[0] + ' to ' + lens[n - 1] + ' mm, on ' + S.words + ', ' + H + ' mm tall: each ' + (2 * S.r0) + ' mm at the foot, ' + (2 * S.r1) + ' mm at the tip.'
        };
      },
      read: 'Look between the cones against a dark background, from the tips down: the slimmer the cone, the more it strings, so the top bands are the hard ones. Too little retraction leaves strings or hairs between them; too much leaves a thin or missing start on the cone where the nozzle arrives. Pick the shortest band with no strings at the height you care about; the fin\'s marks count the band.',
      unit: 'mm', step: 0.05,
      result: function (ctx, v) { return { retractLen: round(clamp(v, 0, 3), 2) }; },
      resultWords: function (r) { return 'retraction ' + r.retractLen + ' mm'; }
    },
    /*
     * THE SUPPORT DISTANCES (the owner, 2026-12-31: "For the Overhangs section, Need a test or tests to dial in Top Z distance, Bottom Z
     * distance, and Support/object xy distance"; tree supports, free numbers, the shelf 10 mm over the slab "as 5 is tight to pull with
     * fingers if it's snug/fused"): three tests on one piece (supportC), a piece a value, each locking its own Supports row.
     */
    supportTest('suptop', 'supTopZ', 'Support: top Z distance', { lo: 0.05, hi: 1,
      fixes: 'Supports that weld to the underside they hold, or leave it rough and sagging. A shelf for each top Z distance, a tree support under it.',
      params: function () { return { start: 0.1, step: 0.05, bands: 7 }; },
      read: 'Pull each support out by hand, starting at the largest gap. Too small: it will not come off the shelf, or tears and leaves its top stuck there. Too large: it falls away, and the shelf\'s underside is loose strands that sag. Pick the smallest distance whose support comes off whole and leaves an underside you would accept.' }),
    supportTest('supbot', 'supBottomZ', 'Support: bottom Z distance', { lo: 0, hi: 1,
      fixes: 'Supports that weld to the surface they stand on and scar it, or that stand so loose they tip over mid-print. A slab for each bottom Z distance, the tree\'s foot on it.',
      params: function () { return { start: 0.1, step: 0.05, bands: 7 }; },
      read: 'Look at each foot before you pull: one that came loose or leaned during the print has too much distance. Then pull the supports and look at the slab where each stood. Too small: the foot will not let go, or leaves a patch torn into the slab. Pick the smallest distance whose foot held through the print and came off the slab clean.' }),
    supportTest('supxy', 'supXy', 'Support: XY distance', { lo: 0.2, hi: 3,
      fixes: 'Supports fused to the walls beside them, or standing so far off that the overhang next to a wall droops. A pocket for each support/object XY distance, the support boxed in by its three walls.',
      params: function () { return { start: 0.2, step: 0.1, bands: 7 }; },
      read: 'Pull each support out of its pocket by the front, the largest distance first, and feel how it comes: too small and it is wedged or stuck to the walls, and leaves marks down them. Then look at the roof\'s underside along the three walls: too large and the strip beside each wall had nothing under it and droops. Pick the smallest distance whose support slides out and leaves the walls clean. The least a support stands off a wall here is 0.2 mm (measured: 0.05, 0.1 and 0.15 all print as 0.2), so the test starts there.' }),
    /*
     * FIRST LAYERS FAN (the owner, 2026-12-08: "a cooling by layer test, so I can find the sweet spot for each filament ... I think the matte
     * likes more cooling than the standard petg on the initial layers"): tiles, each its own fan on the layers the filament holds its fan back
     * (Fan-off layers, Studio's close_fan_the_first_x_layers) - one value a tile, the rest of each tile at the filament's own fan. The winner
     * is the filament's First layers fan (first_x_layer_fan_speed).
     */
    {
      id: 'firstfan', title: 'Cooling: first layers', brim: 'none',   /* the corners lifting is the reading */
      fixes: 'Tiles two layers tall, both layers at the tile\'s own fan (the Fan-off layers set to 2), each tagged with its fan: grip, corners and how the first layers lie. The cooling tiles take it from the third layer.',
      params: function (ctx) { return /petg/i.test(kindOf(ctx)) ? { start: 0, step: 15, bands: 5 } : { start: 0, step: 20, bands: 5 }; },
      /* TWO LAYERS (the owner, 2026-12-10: "make the first layer cooling test only throw down 2 layers. The third layer is where most things
         start going a different direction, so I want that layer picked up in the cooling test with the tiles"): each tile the first layer
         and one more, both at its fan - the Fan-off layers row 2 for it, and locked with the winner, so the cooling tiles' own fan starts at
         the third layer */
      plan: function (ctx, p) {
        var n = clamp(Math.round(p.bands), 2, 10), fans = [];
        for (var k = 0; k < n; k++) { var f = clamp(Math.round(p.start + k * p.step), 0, 100); if (fans.indexOf(f) < 0) fans.push(f); }
        if (p.values && p.values.length) fans = p.values.map(function (v) { return clamp(Math.round(v), 0, 100); }).slice(0, 10);
        /* 20 mm apart, the fan set on the way between them (as the cooling tiles, 2026-12-10) */
        var S = TILE.size, H = round(num(ctx.firstLayerMm, 0.2) + num(ctx.layerMm, 0.2), 3), m = fans.length;
        return {
          pieces: fans.map(function (f, k) {
            return { name: 'First layers fan tile ' + f + ' %', soup: tagged(S, S, H, String(f), H, 0.4, 'dots'), printOver: { firstFan: f }, at: tileAt(ctx, k, m) };
          }),
          rows: Object.assign({}, TEST_ROWS, { fanOff: FIRST_FAN_LAYERS }),
          bands: fans.map(function (v) { return { label: v + ' %', value: v }; }),
          words: m + ' tiles, 25 mm square and two layers (' + H + ' mm) tall, both layers of each at ' + fans.join(', ') +
            ' % fan (Fan-off layers set to ' + FIRST_FAN_LAYERS + ' for it). Each tab says its fan.'
        };
      },
      read: 'On the plate, before you take them off: look at each tile\'s corners and edges - lifted or curled is too much fan for the plate to hold. Then the top of the second layer in raking light: lines lying flat and merged over the first is right; soft, smeared lines with a bulged edge is too little; lines that stayed round and separate, or ride up, is too much. Pick the most fan that keeps the corners down.',
      unit: '%', step: 5,
      result: function (ctx, v) { return { firstFan: Math.round(clamp(v, 0, 100)), fanOff: FIRST_FAN_LAYERS }; },
      resultWords: function (r) { return 'first layers fan ' + r.firstFan + ' %' + (r.fanOff ? ' (the first ' + (+r.fanOff === 1 ? 'layer' : r.fanOff + ' layers') + ')' : ''); }
    },
    /*
     * ELEPHANT FOOT (the owner, 2026-12-08: "an elephant foot compensation test, where the first layer is slightly smaller than the next ...
     * we can find that difference for filament/printer combo"): 20 mm blocks 5 mm tall, each its own compensation (the first layer pulled in
     * all round by it), tagged. The lip at the foot of the block that has none is the foot; the block whose foot is flush with its wall is the
     * value - Studio's elefant_foot_compensation, saved with the filament on this printer.
     */
    {
      id: 'efoot', title: 'Elephant foot', brim: 'none',                 /* the foot is the reading */
      fixes: '20 mm blocks, each with its first layer pulled in a little more, each tagged with how much: the lip at the foot of a part, measured and taken out.',
      params: function () { return { start: 0, step: 0.05, bands: 6 }; },
      plan: function (ctx, p) {
        var n = clamp(Math.round(p.bands), 2, 10), vals = [];
        for (var k = 0; k < n; k++) { var v = round(clamp(p.start + k * p.step, 0, 1), 2); if (vals.indexOf(v) < 0) vals.push(v); }
        if (p.values && p.values.length) vals = p.values.map(function (v) { return round(clamp(v, 0, 1), 2); }).slice(0, 10);
        var S = 20, H = 5, G = 6, m = vals.length, perRow = m > 5 ? Math.ceil(m / 2) : m, rows = Math.ceil(m / perRow), D = S + TAG.depth;
        var tag = function (v) { return v.toFixed(2).replace(/^0\./, '.'); };
        return {
          pieces: vals.map(function (v, k) {
            var r = Math.floor(k / perRow), c = k % perRow, cols = Math.min(perRow, m - r * perRow);
            return { name: 'Elephant foot block ' + v.toFixed(2) + ' mm', soup: tagged(S, S, H, tag(v), 0.6, 0.4, ctx.tagStyle), printOver: { efComp: v },
                     at: [(c - (cols - 1) / 2) * (S + G), (r - (rows - 1) / 2) * (D + G)] };
          }),
          rows: Object.assign({}, TEST_ROWS),
          bands: vals.map(function (v) { return { label: v.toFixed(2) + ' mm', value: v }; }),
          words: m + ' blocks, 20 mm square and ' + H + ' mm tall, the first layer of each pulled in by ' + vals.map(function (v) { return v.toFixed(2); }).join(', ') +
            ' mm. Each tab says its value (.05 is 0.05 mm). Print them at the bed temperature and first layer flow you have locked.'
        };
      },
      read: 'Measure each block across its left and right sides (not the tab side) with calipers: once on the very bottom edge, once 2 mm up. Bottom wider: still a foot - more is needed. Bottom narrower, or a step in you can feel with a nail: too much. Pick the block where the two measure the same and a nail runs down the side without catching.',
      unit: 'mm', step: 0.01,
      result: function (ctx, v) { return { efComp: round(clamp(v, 0, 1), 2) }; },
      resultWords: function (r) { return 'elephant foot ' + r.efComp + ' mm'; }
    },
    /*
     * Z OFFSET (the owner, 2026-12-31: "Z-Offset test (40mm flat disc)" ... "If you can do a set of discs each with their own z offset,
     * that'd be great ... Groups always preferred"): 40 mm discs one first layer thick, each printed with its own Z offset (printOver.zOffset:
     * nso-print-planner.js zLine) and tagged with it - as many as the plate holds (nine on the A1 mini).
     */
    {
      id: 'zoff', title: 'Z offset', brim: 'none',                 /* the first layer is the reading */
      fixes: '40 mm discs one layer thick, each printed a little higher or lower than the one before and tagged with how much: the first layer\'s squash, found in one print.',
      params: function () { return { start: -0.08, step: 0.02, bands: 9 }; },
      plan: function (ctx, p) {
        var h = num(ctx.firstLayerMm, 0.2), lo = -round(Math.max(0, h - 0.06), 2), n = clamp(Math.round(p.bands), 1, 40), vals = [];
        for (var k = 0; k < n; k++) { var v = round(clamp(p.start + k * p.step, lo, 0.5), 3); if (vals.indexOf(v) < 0) vals.push(v); }
        if (p.values && p.values.length) vals = p.values.map(function (v) { return round(clamp(v, lo, 0.5), 3); });
        var D = ZDISC.d, G = ZDISC.gap, cellW = D, cellD = D + ZDISC.tab, room = num(ctx.bedMm, 180) - 12;
        var perRow = Math.max(1, Math.floor((room + G) / (cellW + G))), maxRows = Math.max(1, Math.floor((room + G) / (cellD + G)));
        var cut = vals.slice(perRow * maxRows); vals = vals.slice(0, perRow * maxRows);
        var m = vals.length, rows = Math.ceil(m / perRow);
        var tag = function (v) { return (v > 0 ? '+' : v < 0 ? '-' : '') + Math.abs(v).toFixed(Math.abs(v * 100 % 1) > 1e-6 ? 3 : 2).replace(/^0\./, '.'); };
        var words = function (v) { return (v > 0 ? '+' : '') + v.toFixed(Math.abs(v * 100 % 1) > 1e-6 ? 3 : 2); };
        return {
          pieces: vals.map(function (v, k) {
            var r = Math.floor(k / perRow), c = k % perRow, cols = Math.min(perRow, m - r * perRow);
            return { name: 'Z offset disc ' + words(v) + ' mm', soup: zDisc(tag(v), h), printOver: { zOffset: v },
                     at: [(c - (cols - 1) / 2) * (cellW + G), ((rows - 1) / 2 - r) * (cellD + G)] };
          }),
          rows: Object.assign({}, TEST_ROWS),
          bands: vals.map(function (v) { return { label: words(v) + ' mm', value: v }; }),
          words: m + ' discs, ' + D + ' mm across and one first layer (' + h + ' mm) thick, each printed with a Z offset of its own: ' + vals.map(words).join(', ') +
            ' mm. + is higher (looser), - is lower (pressed harder). Each tab says its value (-.02 is -0.02 mm). Print them at the bed temperature you have locked.' +
            (cut.length ? ' Not on the plate: ' + cut.map(words).join(', ') + ' mm - no room. Raise Step, or print them as a second plate.' : '')
        };
      },
      read: 'Look at each disc on the plate and again off it, both faces in raking light. Too high: the lines lie round and apart, with gaps you can see through, and the disc peels up easily. Too low: the top is rough or rippled, ridges stand between the lines, the edge has a lip, or the lines are see-through thin. Pick the disc whose lines have just closed into one smooth sheet, flat on top and even underneath.',
      unit: 'mm', step: 0.01,
      result: function (ctx, v) { return { zOffset: round(clamp(v, -0.5, 0.5), 3) }; },
      resultWords: function (r) { return 'Z offset ' + (r.zOffset > 0 ? '+' : '') + r.zOffset + ' mm'; }
    },
    /*
     * SHRINKAGE (the owner, 2026-12-31: "Shrinkage test (20mmX40mmX10mm piece) 2-10mmX20mmX10mm tall pillars connected as the base, and by
     * a wave band at the top" ... "Shrinkage will be measured by calipers, and noted for shrinkage compensation when needed"): ONE PIECE,
     * MEASURED - no bands to tick. Its length and width by calipers go in the two boxes under it; Lock puts what they come to in the
     * Shrinkage row (measure). Printed at Shrinkage 100, whatever the row holds, so the reading is the filament's own.
     */
    {
      id: 'shrink', title: 'Shrinkage', brim: 'none', fields: [],
      fixes: 'One piece ' + SHRINK.len + ' x ' + SHRINK.wid + ' x ' + SHRINK.h + ' mm - two pillars joined along the bottom and by a band of waves across the top - to measure with calipers: how much this filament shrinks, for the Shrinkage row.',
      params: function () { return {}; },
      plan: function () {
        var C = SHRINK;
        return {
          pieces: [{ name: 'Shrinkage piece ' + C.len + ' x ' + C.wid, soup: shrinkPiece(), at: [0, 0] }],
          rows: Object.assign({}, TEST_ROWS, { shrink: 100, waveOverhangs: true, waveBridges: true }),
          bands: [],
          words: 'One piece ' + C.len + ' mm long, ' + C.wid + ' wide and ' + C.h + ' tall: two pillars ' + C.pillar + ' x ' + C.wid + ' mm standing ' + (C.len - 2 * C.pillar) + ' mm apart, joined by a ' + C.base +
            ' mm strip along the bottom and a ' + C.band + ' mm band across the top, laid as waves out from the pillars. Printed at Shrinkage 100 (none made up for), so what you measure is the filament\'s own.'
        };
      },
      read: 'Let it cool to the room, then measure with calipers: the length across the two pillars\' outer faces (drawn ' + SHRINK.len + ' mm), and the width across a pillar (drawn ' + SHRINK.wid + ' mm) - half way up, clear of the first layer\'s foot, a few times each, and take the middle. Type them in the two boxes. Lock puts the shrinkage in the Shrinkage row: every part is then grown that much in X and Y.',
      unit: '%', step: 0.01,
      /* what the two boxes come to, %: the measured over the drawn, both together (one alone: that one). null when neither holds a length */
      measure: function () {
        var L = parseFloat(($('cal-shrink-mlen') || {}).value), Wd = parseFloat(($('cal-shrink-mwid') || {}).value), got = 0, drawn = 0, parts = [];
        if (L > SHRINK.len * 0.9 && L < SHRINK.len * 1.1) { got += L; drawn += SHRINK.len; parts.push('length ' + L + ' of ' + SHRINK.len + ' mm (' + round(L / SHRINK.len * 100, 2) + ' %)'); }
        if (Wd > SHRINK.wid * 0.9 && Wd < SHRINK.wid * 1.1) { got += Wd; drawn += SHRINK.wid; parts.push('width ' + Wd + ' of ' + SHRINK.wid + ' mm (' + round(Wd / SHRINK.wid * 100, 2) + ' %)'); }
        return drawn ? { value: round(got / drawn * 100, 2), words: parts.join(', ') } : null;
      },
      result: function (ctx, v) { return { shrink: round(clamp(v, 90, 110), 2) }; },
      resultWords: function (r) { return 'shrinkage ' + r.shrink + ' %'; }
    },
    /*
     * BRIDGE FLOW (the owner, 2027-01-01, the support tests' undersides rough and ropey beside a wave: "What do you think about building a
     * bridge flow test? Thinking 9 square perimiters with 40mm openings. Each piece steps .1 increments in bridge flow. Looking for the most
     * uniform joined lines on the underside" ... "We can do 30x30's ... keep .5 as the floor, and bump the cap up to 1.75 ... 5mm height
     * is good ... Speed 10mm/s"): frames with a 30 mm square opening and a roof bridged over it, each at its own bridge flow
     * (printOver.bridgeFlow: nso-print-planner.js objectBridgeFlow), every bridge at BRIDGEF.speed.
     */
    {
      id: 'bridgeflow', title: 'Bridge flow',
      fixes: 'Frames with a ' + BRIDGEF.open + ' mm square opening and a roof bridged across it, each at its own bridge flow and tagged with it: the flow whose bridge lines lie even and joined on the underside.',
      params: function () { return { start: 0.8, step: 0.1, bands: 9 }; },
      plan: function (ctx, p) {
        var n = clamp(Math.round(p.bands), 1, 40), vals = [], C = BRIDGEF, S = C.open + 2 * C.wall, G = C.gap, room = num(ctx.bedMm, 180) - 30;
        for (var k = 0; k < n; k++) { var v = round(clamp(p.start + k * p.step, 0.5, 1.75), 2); if (vals.indexOf(v) < 0) vals.push(v); }
        if (p.values && p.values.length) vals = p.values.map(function (v) { return round(clamp(v, 0.5, 1.75), 2); });
        var fit = Math.max(1, Math.floor((room + G) / (S + G))), cut = vals.slice(fit * fit); vals = vals.slice(0, fit * fit);
        var m = vals.length, rows = Math.ceil(m / fit), perRow = Math.ceil(m / rows);
        return {
          pieces: vals.map(function (v, k) {
            var r = Math.floor(k / perRow), c = k % perRow, cols = Math.min(perRow, m - r * perRow);
            return { name: 'Bridge flow frame ' + v, soup: bridgeFrame(String(v)), printOver: { bridgeFlow: v }, at: [(c - (cols - 1) / 2) * (S + G), ((rows - 1) / 2 - r) * (S + G)] };
          }),
          rows: Object.assign({}, TEST_ROWS, { bridgeSpeed: C.speed }),
          bands: vals.map(function (v) { return { label: String(v), value: v }; }),
          words: m + ' frame' + (m === 1 ? '' : 's') + ', each ' + S + ' mm square with ' + C.wall + ' mm walls ' + C.h + ' mm tall round a ' + C.open + ' mm opening, and a ' + C.roof + ' mm roof bridged across it, its value raised on top. Each bridges at its own flow: ' +
            vals.join(', ') + '. Every bridge is laid at ' + C.speed + ' mm/s (the Bridge speed row, put back after the test). No supports.' +
            (cut.length ? ' Not on the plate: ' + cut.join(', ') + ' - no room. Raise Step, or print them as a second plate.' : '')
        };
      },
      read: 'Turn each frame over and look at the roof\'s underside in raking light. Too little: thin strands with gaps between them, some sagging or broken. Too much: fat, rough ropes that pile on each other, droop and blob at the walls. Pick the frame whose lines lie straight, even and just joined side by side across the whole opening.',
      unit: '', step: 0.05,
      result: function (ctx, v) { return { bridgeFlow: round(clamp(v, 0.5, 1.75), 2) }; },
      resultWords: function (r) { return 'bridge flow ' + r.bridgeFlow; }
    },
    /*
     * BED TEMPERATURE (the owner, 2026-12-08: "Single layer print for now is good. Looking to see how it effects the first layer adherence as
     * well as quality. Have some cold plates coming soon"): ONE VALUE A PRINT - the bed is the plate's, not a tile's. A single-layer pad at
     * the Bed row's value; each print is kept, and the ones printed are the choices to tick.
     */
    {
      id: 'bed', title: 'Bed temperature (optional)', history: true, brim: 'none',   /* one layer: the grip is the reading */
      /* SEVERAL GOOD ONES (the owner, 2026-12-11: "For the plates, I need to lock multiple temps that work so I don't get stuck on one temp"):
         every print ticked is kept as good on the plate (added to any kept before); the middle one goes in the Bed row, and the card's buttons
         put any other of them there */
      multiLock: true,
      fixes: 'One single-layer pad at one bed temperature a print, tagged with it: how well the first layer grips, and how it looks. Change the value and print again; every print is kept to pick from.',
      fields: [{ k: 'value', unit: '°C' }],
      /* (a plate the filament has no temperature for - PETG on the Cool Plate, 0 in Bambu's presets: its Smooth PEI one to start from) */
      params: function (ctx) {
        var b = curr(ctx, 'bedTemp', 60), alt = ctx.base && ctx.base.bedAlt, pr = plateRange(ctx);
        if (pr && pr.mid != null && !lockedFor((store && store.get(ctx)) || {}, ctx.plateType).bed) return { value: pr.mid };   /* the maker's middle (COOL_PLATES) */
        return { value: round5(b > 0 ? b : alt ? alt.temp : 60) };
      },
      plan: function (ctx, p) {
        var t = Math.round(clamp(num(p.value, 60), 0, 110)), S = 50, h = ctx.firstLayerMm || 0.2;
        return {
          pieces: [{ name: 'Bed temperature pad ' + t + ' C', soup: tagged(S, S, h, String(t), h, 0.4, 'dots'), at: [0, 0] }],
          rows: Object.assign({}, TEST_ROWS, { bedTemp: t }),
          bands: [{ label: t + ' °C', value: t }],
          words: 'One 50 mm pad, one layer (' + h + ' mm), at bed ' + t + ' °C (' + ctx.printerLabel + ', ' + (plateWords(ctx.plateType) || 'the plate the card is set to') + '). The tab says its temperature.' +
            (plateRange(ctx) && plateRange(ctx).range ? ' ' + plateRange(ctx).name + ': ' + plateRange(ctx).kind + ' ' + plateRange(ctx).range[0] + '–' + plateRange(ctx).range[1] + ' °C.' : '') +
            (ctx.base && ctx.base.bedAlt && !(curr(ctx, 'bedTemp', 0) > 0) && !(plateRange(ctx) && plateRange(ctx).range) ? ' Bambu\'s preset gives this filament no temperature for the ' + plateWords(ctx.plateType) + ' (0: not made for it), so this starts from its ' +
              plateWords(ctx.base.bedAlt.plate) + ' one, ' + ctx.base.bedAlt.temp + ' °C - lock what holds, and the plate keeps it.' : '')
        };
      },
      read: 'While it is still on the plate: try to lift a corner with a fingernail - it should not come up. After it cools, take it off: it should release without bending. Then look at it both sides in raking light - lines merged and flat, no gaps, no wrinkles, edges square. Too cool: corners lift or lines come loose. Too hot: it sticks hard, the underside glossy and the edges spread. Print again 5 °C either side, then tick the best of the prints.',
      unit: '°C', step: 5,
      /* ONE A PLATE (the owner, 2026-12-11: cool plates on both printers, "would like to simplify plate temp testing going forward"): the bed
         locked is the plate's the card is set to - Lock keeps it under bedByPlate, beside any other plate's (lockWinner) */
      result: function (ctx, v) { var o = { bedTemp: Math.round(clamp(v, 0, 110)) }; if (ctx && ctx.plateType) o.bedPlate = ctx.plateType; return o; },
      resultWords: function (r) { return 'bed ' + r.bedTemp + ' °C' + (r.bedPlate ? ' on the ' + plateWords(r.bedPlate) : ''); }
    },
    /*
     * WAVES (the owner, 2026-12-08: "it has to be one value for the straightest path forward. We've already got good starting points for two
     * filament types"): the wide band (models/wave-reach band_wide_30x40: a 6 mm post 5 mm tall, the band one layer, 30 mm out and 40 wide,
     * the strands along the 40) at ONE value of every wave lever - no stepping. Each print is kept with its values; tick the best one and
     * Lock: its values are this filament's wave settings, put in the rows whenever it is picked.
     */
    {
      id: 'waves', title: 'Waves', history: true, shapeKeeps: true, historyOff: true,   /* (historyOff: the "Printed so far" list, its ticks and Lock not shown - the owner, 2026-12-23: "unreadable and unmanageable at the length it's compiled in") */
      fixes: 'The wide wave band (as wide as Width, one layer, as far out as Reach) at one value of each wave setting - no stepping - and its floor: the layers laid on it, dialed in the same way. Change one value at a time and print again; every print is kept with its values, and the winner is saved with the filament and used by the Wave stair.',
      fields: [{ k: 'speed', unit: 'mm/s' }, { k: 'waveWalls', unit: '' }, { k: 'waveWall', unit: 'mm/s', own: 0, prof: function (ctx, df) { var el = $('cal-waves-speed'), v = el ? parseFloat(el.value) : NaN; return isFinite(v) ? v : df.speed; } }, { k: 'accel', unit: 'mm/s²' }, { k: 'fan', unit: '%' }, { k: 'spacing', unit: 'mm' }, { k: 'flow', unit: 'mm³/mm' },
               { k: 'temp', unit: '°C', own: 0, prof: OWN.temp }, { k: 'turnLen', unit: 'mm' }, { k: 'turnSpeed', unit: 'mm/s' }, { k: 'coast', unit: 'mm' }, { k: 'reach', unit: 'mm' }, { k: 'width', unit: 'mm' },
               { k: 'floors', unit: 'layers' }, { k: 'floorPattern', str: true }, { k: 'floorList', text: true }, { k: 'patternSize', unit: 'mm' }, { k: 'floorFan', unit: '%', own: -1, prof: OWN.fan }, { k: 'floorSpeed', unit: 'mm/s', own: 0, prof: OWN.solidSpeed },
               { k: 'floorWallSpeed', unit: 'mm/s', own: 0, prof: OWN.wallSpeed }, { k: 'floorWalls', unit: '', own: -1, prof: OWN.walls }, { k: 'fillFirst', bool: true },
               { k: 'dash', unit: 'mm' }, { k: 'gap', unit: 'mm' }, { k: 'tie', bool: true }, { k: 'links', bool: true }, { k: 'perim', bool: true }, { k: 'above', unit: 'mm' }, { k: 'returnRetract', unit: 'mm' }, { k: 'layer', unit: 'mm' }, { k: 'walls', unit: '' }, { k: 'topLayers', unit: 'layers' }, { k: 'botLayers', unit: 'layers' }, { k: 'density', unit: '%' }, { k: 'infill', str: true }, { k: 'bridgePat', str: true }, { k: 'ease', unit: 'layers' }, { k: 'easeSpeed', unit: 'mm/s' }, { k: 'easeTo', unit: 'mm/s' },
               { k: 'build', bool: true }, { k: 'buildStep', unit: 'mm' }, { k: 'buildBack', unit: 'mm' }, { k: 'buildLead', unit: 'mm' }, { k: 'floorLeads', text: true }, { k: 'buildLayers', unit: 'layers' }, { k: 'buildPhase', unit: 'layers' }, { k: 'topLines', bool: true },
               { k: 'capDepth', unit: 'mm' }, { k: 'capSpeed', unit: 'mm/s', own: 0, prof: function (ctx, df) { var el = $('cal-waves-speed'), v = el ? parseFloat(el.value) : NaN; return isFinite(v) ? v : df.speed; } }],
      params: function (ctx) {
        var rec = (store && store.get(ctx)) || {}, petg = /petg/i.test(kindOf(ctx));
        /* the owner's starting points (2026-12-07/08): PETG 4 mm/s at 300, fan 35 on the mini, 60 on the P1S; PLA fan 100; 0.35 / 0.15 both (PLA 0.33 / 0.14
           until 2026-12-19: "make wave spacing .35 and flow .15 default, as they work best on both pla and petg")
           (2026-12-19: the first tied PLA bands, fan 60 then 100 - the edges came straighter and the hot corners settled at 100, as PLA's
           overhangs want it).
           The floor: two layers at the profile's speed and fan, as the card's rows start */
        var d = { speed: 4, waveWalls: 0, waveWall: 0, accel: 300, fan: petg ? (ctx.printer !== 'p1s' ? 35 : 60) : 100, spacing: 0.35, flow: 0.15, temp: 0, turnLen: 0, turnSpeed: 2, coast: 0,
                  reach: 30, width: 40, floors: 2, floorFan: -1, floorSpeed: 0, floorWallSpeed: 0, floorWalls: -1, fillFirst: 0, along: 0, dash: 0, gap: 0, tie: 1, links: 0, perim: 0, above: 0, capDepth: 0, capSpeed: 0, ease: 3, easeSpeed: 30, easeTo: 0, floorPattern: 'profile', floorList: '', floorLeads: '', patternSize: 4, build: 0, buildStep: 2, buildBack: 0.6, buildLead: 0, buildLayers: 0, buildPhase: 0, topLines: 1, returnRetract: 0, layer: 0.2, walls: 2, topLayers: 5, botLayers: 3, density: 15, infill: 'grid', bridgePat: 'straight' };
        Object.keys(WAVE_KEYS).forEach(function (k) { var v = rec[WAVE_KEYS[k]]; if (k === 'floorPattern') { if (FLOOR_PATTERNS[v]) d[k] = v; } else if (k === 'floorList' || k === 'floorLeads') { if (typeof v === 'string') d[k] = v; } else if (v != null && isFinite(+v)) d[k] = +v; });
        /* (tied above, with the floor's perimeter, is where every print starts, whatever a lock from before it said; along is gone. Fill first, gone since 2026-12-19, is back as Floor walls last: the owner, 2026-12-27) */
        d.tie = 1; d.perim = 1; d.along = 0;
        return d;
      },
      plan: function (ctx, p) {
        /* BUILT ABOVE (v.above; the owner, 2026-12-19: "I think we can test the infill/walls on top of this now to check adherence"): the piece
           that much taller over its floors - the post and the band alike - printed as any part is, walls, infill and a top, from the layer over
           the floors up: what a real part does on a wave once its floors are tied in */
        var v = waveValues(p, ctx.printer), h = v.layer, T = h * (1 + v.floors) + v.above, L = v.reach, W = v.width, x0 = -(6 + L) / 2, y0 = -W / 2;
        /* THE OTHER SHAPES (the owner, 2026-12-21: "setup the waves test section with the other shapes we've tested (round, inside corner,
           outside corner) in a drop down so we can try our new method on different style waves" - models/wave-reach band_round,
           band_corner_out, band_corner_in, here as far out as Reach): round - a 12 mm round post, the band a disc Reach out all round, the
           fronts rings; outside corner - a 10 mm square post, the band Reach out on two sides and round the corner between; inside corner -
           an L-shaped post 6 mm thick, the notch between its arms (Reach square) filled, fronts from both arms meeting in the corner */
        var shape = shapeIn('waves', 'straight'), SH = WAVE_SHAPES[shape] ? shape : 'straight';
        L = Math.min(L, WAVE_SHAPES[SH].reach);
        var shapeWords = SH === 'round' ? 'Round: a 12 mm round post 5 mm tall, the band one layer (' + h + ' mm) a disc ' + L + ' mm out all round (' + (12 + 2 * L) + ' mm across)'
          : SH === 'cornerOut' ? 'Outside corner: a 10 mm square post 5 mm tall, the band one layer (' + h + ' mm) ' + L + ' mm out on two sides and round the corner between (' + (10 + L) + ' mm square)'
          : SH === 'cornerIn' ? 'Inside corner: an L-shaped post 6 mm thick and 5 mm tall, its arms ' + (6 + L) + ' mm long, the band one layer (' + h + ' mm) filling the ' + L + ' mm square between them'
          : 'The wide band: a 6 mm post 5 mm tall, the band one layer (' + h + ' mm) ' + L + ' mm out and ' + W + ' wide';
        return {
          pieces: [{ name: 'Wave band ' + (SH === 'straight' ? '' : WAVE_SHAPES[SH].name + ', ') + waveLabel(Object.assign({}, v, { reach: L, width: SH === 'straight' ? v.width : 40 })), soup: (function () {
            var out = [], c;
            if (SH === 'round') { pin(0, 0, 6, 0, 5 + T, 64, out); ringZ(0, 6 + L, 5, 5 + T, 128, out); }
            else if (SH === 'cornerOut') { c = -(10 + L) / 2; box(c, c, 0, c + 10, c + 10, 5 + T, out); box(c, c, 5, c + 10 + L, c + 10 + L, 5 + T, out); }
            else if (SH === 'cornerIn') { c = -(6 + L) / 2; box(c, c, 0, c + 6, c + 6 + L, 5 + T, out); box(c, c, 0, c + 6 + L, c + 6, 5 + T, out); box(c, c, 5, c + 6 + L, c + 6 + L, 5 + T, out); }
            else {
              box(x0, y0, 0, x0 + 6, y0 + W, 5 + T, out);               /* the post: 6 mm thick, as wide as Width (40), 5 tall */
              box(x0 + 6, y0, 5, x0 + 6 + L, y0 + W, 5 + T, out);      /* the band and its floor: the reach out */
            }
            return out;
          })(), at: [0, 0] }],
          rows: Object.assign({}, TEST_ROWS, { waveOverhangs: true, waveCap: true, waveOutline: !!(v.tie && v.perim), waveTie: !!v.tie, timelapse: false, waveSpeedStep: 0,
            waveSpeed: v.speed, waveAccel: v.accel, waveFan: v.fan, waveSpacing: v.spacing, waveFlow: v.flow, waveTemp: v.temp, waveTurnLen: v.turnLen, waveTurnSpeed: v.turnSpeed, waveCoast: v.coast, waveLinks: !!v.links,
            waveFloorLayers: Math.max(v.floors, 0), waveFloorSpeed: v.floorSpeed, waveFloorWallSpeed: v.floorWallSpeed, waveFloorFan: v.floorFan, waveFloorFillFirst: !!v.fillFirst,
            waveFloorWalls: v.floorWalls, waveFloorAlong: !!v.along, waveFloorDash: v.dash, waveFloorGap: v.gap,
            waveCapDepth: v.capDepth, waveCapSpeed: v.capSpeed, waveEase: v.ease, waveEaseSpeed: v.easeSpeed, waveEaseTo: v.easeTo, waveFloorPattern: v.floorPattern, waveFloorPatterns: v.floorList, waveFloorPatternSize: v.patternSize,
            waveBuildUp: !!v.build, waveBuildStep: v.buildStep, waveBuildBack: v.buildBack, waveBuildLead: v.buildLead, waveBuildLayers: v.buildLayers, waveBuildPhase: v.buildPhase, waveBuildTopLines: !!v.topLines }),
          /* (the same, and the print above the floors, straight to the slicer: app-print.js readSettings - no row, no row's limit) */
          direct: Object.assign({ waveOverhangs: true, waveCap: true, waveOutline: !!(v.tie && v.perim), waveTie: !!v.tie, timelapse: false, waveSpeedStep: 0,
            waveSpeed: v.speed, waveAccel: v.accel, waveFan: v.fan, waveSpacing: v.spacing, waveFlow: v.flow, waveTemp: v.temp, waveTurnLen: v.turnLen, waveTurnSpeed: v.turnSpeed, waveCoast: v.coast, waveLinks: !!v.links,
            waveFloorLayers: Math.max(v.floors, 0), waveFloorSpeed: v.floorSpeed, waveFloorWallSpeed: v.floorWallSpeed, waveFloorFan: v.floorFan, waveFloorFillFirst: !!v.fillFirst,
            waveFloorWalls: v.floorWalls, waveFloorAlong: !!v.along, waveFloorDash: v.dash, waveFloorGap: v.gap,
            waveCapDepth: v.capDepth, waveCapSpeed: v.capSpeed, waveEase: v.ease, waveEaseSpeed: v.easeSpeed, waveEaseTo: v.easeTo, waveFloorPattern: v.floorPattern, waveFloorPatterns: v.floorList, waveFloorPatternSize: v.patternSize,
            waveBuildUp: !!v.build, waveBuildStep: v.buildStep, waveBuildBack: v.buildBack, waveBuildLead: v.buildLead, waveWalls: v.waveWalls, waveWallSpeed: v.waveWall, waveFloorLeads: v.floorLeads, waveBuildLayers: v.buildLayers, waveBuildPhase: v.buildPhase, waveBuildTopLines: !!v.topLines }, { layer: v.layer, quality: null, walls: v.walls,
            /* (Infill 0 is hollow: the floors, and walls alone over them - the post under the wave solid, and no bottom layers counted up from the wave,
               which laid a solid layer over the floors, 2026-12-27) */
            /* (Infill 100 is solid all through, as its box says: every layer above the floors a top layer - at 100 % the slicer still laid them as
               sparse infill with a bridge layer over it, 2026-12-24) */
            topLayers: v.density >= 100 ? 100 : v.topLayers, topThick: 0, botLayers: v.density > 0 ? v.botLayers : Math.min(v.botLayers, 1), botThick: 0, wavePostSolid: !(v.density > 0), density: v.density, pattern: v.infill === 'wavelines' || v.infill === 'spokes' || v.infill === 'sawspokes' || v.infill === 'lilypad' ? 'grid' : v.infill, waveInfillAll: v.infill === 'wavelines', waveInfillSpokes: v.infill === 'spokes' || v.infill === 'sawspokes', waveInfillTeeth: v.infill === 'sawspokes', waveInfillLeaf: v.infill === 'lilypad', waveReturnRetract: v.returnRetract, waveBridgePattern: v.bridgePat }),
          bands: [{ label: waveLabel(v), value: 0 }],
          words: shapeWords + (v.floors ? ', ' + v.floors + ' floor layer' + (v.floors === 1 ? '' : 's') + ' over it' : ', nothing over it') +
            '; from one side, cap on, ' + (waveWallLaid(v) ? v.waveWalls + ' wall' + (v.waveWalls === 1 ? '' : 's') + ' round the wave last, at ' + (v.waveWall > 0 ? v.waveWall : v.speed) + ' mm/s' : 'outline off') + ', at ' + waveLabel(v) + '.' + (v.tie ? ' Tied above: after each front the nozzle climbs a staircase - the first floor over the joint two fronts back, the next floor two fronts further back, one step a floor layer - and comes down for the next front, so every floor grows with the band instead of going down on it once it is done.' : '') +
            (v.build && v.buildPhase > 0 ? ' In phases: ' + v.buildPhase + ' layer' + (v.buildPhase === 1 ? '' : 's') + ' at a time, overlapping - the next phase starts at the pillar while the last still grows out, as far behind as the toolhead needs.' : '') +
            (v.tie && v.perim ? ' Floor perimeter: each tied floor stops a wall short of the edge, and its own layer lays an outer wall round it last, once the floor is done; the wave layer itself stays edge to edge, no outline.' : '') +
            (v.capDepth > 0 ? ' Cap depth: the cap only ' + v.capDepth + ' mm back from the ledge; the post behind it prints first as an ordinary layer, at the profile\'s speed.' : '') +
            (v.capSpeed > 0 ? ' Cap speed: the cap\'s back row at ' + v.capSpeed + ' mm/s, each row nearer the ledge slower, the wave\'s ' + v.speed + ' mm/s at it.' : '') +
            (v.build ? ' Cascade: the floors' + (v.buildLayers > 0 ? ' and ' + v.buildLayers + ' layer' + (v.buildLayers === 1 ? '' : 's') + ' after them' : ' (nothing after them)') + ' are laid with the wave - each time the waves have grown ' + v.buildStep + ' mm the nozzle climbs through them and lays a strip of each, each layer ' + v.buildBack + ' mm further back than the one below, then comes down for the next fronts. The rest prints in its own turn.' : '') +
            (v.above > 0 ? ' Built above: ' + v.above + ' mm more over the floors, post and band alike, printed as any part - walls, infill and a top - to see how it holds on the tied floor.' +
              (v.ease > 0 ? ' Its first ' + v.ease + ' layer' + (v.ease === 1 ? '' : 's') + ' eased: over the band the fill starts at the post and goes out' + (v.easeSpeed > 0 ? ', at ' + v.easeSpeed + ' mm/s at most' + (v.easeTo > v.easeSpeed && v.ease > 1 ? ' on the first, a layer at a time up to ' + v.easeTo + ' mm/s on the last' : '') : '') + '.' : '') : '')
        };
      },
      choiceOf: function (p) { var v = waveValues(p); return { label: waveLabel(v) }; },
      read: 'Look along the band from the side, and at its underside: flat all the way out, every strand welded to the one before, no ripples, the tip and the corners level with the post. Lift at the tip or the corners while the band goes down: less fan or less speed. Sagging or loose strands: more fan, or less flow. Lift as the floor goes on (the lip): keep Tie as it grows on, a lower floor fan, one floor wall or none, or dashes. Once it is clean, go further out (Reach) until it is not: the last clean print is the one to lock.',
      unit: '', step: 1,
      result: function (ctx, v, p) {
        var w = waveValues(p || {}), out = {};
        Object.keys(WAVE_KEYS).forEach(function (k) { out[WAVE_KEYS[k]] = w[k]; });
        return out;
      },
      resultWords: function (r) { var v = {}; Object.keys(WAVE_KEYS).forEach(function (k) { v[k] = r[WAVE_KEYS[k]]; }); return 'waves ' + waveLabel(waveValues(v)); }
    },
    /*
     * THE WAVE STAIR (the owner, 2026-12-08: "start experimenting with building on top of the solid 20mm base with added pillars and wave
     * overhangs to create a floating staircase ... the wave final boss"; then: "Once that number is found, they apply to the stair tests,
     * where we can add some tricky floating stair types like rounds and spirals"). Printed at the card's wave settings - the Waves test's
     * winner, its reach the steps' unless typed. Nothing to pick: it holds or it does not.
     *   straight  side on: a 6 mm post, then 2 mm steps Reach out, each on a 6 mm pillar on the end of the step below, Rise apart
     *   round     the same in the round: a 12 mm round post, then rings Reach wide, each on a 6 mm ring wall on the edge of the one below
     *   spiral    a 10 mm column, treads Reach out from it a 45 degree slice each, each Rise over the one before, held by the column alone
     */
    {
      id: 'stair', title: 'Wave stair', noPick: true,
      fixes: 'A floating staircase at the card\'s wave settings - the Waves test\'s winner. Straight: 2 mm steps out from a post, each on a pillar on the end of the step below. Round: the same as rings round a round post. Spiral: treads round a column, each held by the column alone. Open: open treads between two saw-tooth stringers, each laid as waves from one to the other.',
      fields: [{ k: 'steps', unit: '' }, { k: 'reach', unit: 'mm' }, { k: 'rise', unit: 'mm' }],
      params: function (ctx) {
        var shape = shapeIn('stair', 'straight'), rec = (store && store.get(ctx)) || {}, won = rec.waveReach != null && isFinite(+rec.waveReach) ? +rec.waveReach : null;
        if (shape === 'round') return { shape: shape, steps: 3, reach: won != null ? Math.min(won, 15) : 10, rise: 5 };
        if (shape === 'spiral') return { shape: shape, steps: 8, reach: won != null ? Math.min(won, 30) : 20, rise: 3 };
        if (shape === 'open') return { shape: shape, steps: 8, reach: 10, rise: 6 };
        return { shape: 'straight', steps: 3, reach: won != null ? won : 20, rise: 5 };
      },
      plan: function (ctx, p) {
        var shape = p.shape || 'straight', T = 2, t = 6, out = [], name, words, H;
        if (shape === 'open') {
          /* OPEN TREADS (the owner, 2026-12-08, a model staircase: two saw-tooth stringers and open treads between them - "would probably
             come out really clean once floors were dialed"): stood up as it is used, each tread a span from one stringer to the other, laid as
             waves from one side (Wave instead of bridges); the stringers' undersides slope at the stair's own pitch */
          var nO = clamp(Math.round(num(p.steps, 8)), 2, 24), G = clamp(num(p.reach, 10), 4, 30), RO = clamp(num(p.rise, 6), 2, 20), WO = 30, ts = 2, TT = 1.6;
          var x0o = -nO * G / 2, y0o = -WO / 2;
          for (var ko = 0; ko < nO; ko++) {
            var xa = x0o + ko * G, xb = xa + G, za = ko * RO, zb2 = (ko + 1) * RO;
            var prof = [[xa, Math.max(0, za - RO)], [xb, Math.max(0, zb2 - RO)], [xb, zb2], [xa, zb2]];
            if (za - RO < 0 && zb2 - RO > 0) prof = [[xa, 0], [xa + G * (RO - za) / RO, 0], [xb, zb2 - RO], [xb, zb2], [xa, zb2]];   /* the foot: flat on the bed */
            prismY(prof, y0o, y0o + ts, out); prismY(prof, y0o + WO - ts, y0o + WO, out);   /* the two stringers, this step's piece of each */
            box(xa, y0o + ts - EMBED, zb2 - TT, xb, y0o + WO - ts + EMBED, zb2, out);         /* the tread, across from one to the other */
          }
          H = nO * RO;
          name = 'Wave stair open ' + nO + ' x ' + G + ' mm';
          words = nO + ' open treads, ' + G + ' mm deep and ' + (WO - 2 * ts) + ' mm across between two 2 mm stringers, ' + RO + ' mm apart (' + round(H, 1) + ' mm tall), each tread laid as waves from one stringer to the other.';
        } else if (shape === 'spiral') {
          var nS = clamp(Math.round(num(p.steps, 8)), 2, 24), RS = clamp(num(p.reach, 20), 5, 60), riseS = clamp(num(p.rise, 3), T + 0.4, 20), rc = 5, span = Math.PI / 4, base = 5;
          H = base + (nS - 1) * riseS + T;
          pin(0, 0, rc, 0, H, 48, out);                                              /* the column */
          for (var k = 0; k < nS; k++) {
            var a0 = k * span, poly = [[0, 0]], seg = 12, zb = base + k * riseS;
            for (var q = 0; q <= seg; q++) { var a = a0 + span * q / seg; poly.push([(rc + RS) * Math.cos(a), (rc + RS) * Math.sin(a)]); }
            prismZ(poly, zb, zb + T, out);                                           /* the tread: a 45 degree slice, from the column out */
          }
          name = 'Wave stair spiral ' + nS + ' x ' + RS + ' mm';
          words = nS + ' treads, each a 45° slice ' + RS + ' mm out from a 10 mm column, 2 mm thick, ' + riseS + ' mm over the one before (' + round(H, 1) + ' mm tall), held by the column alone.';
        } else if (shape === 'round') {
          var nR = clamp(Math.round(num(p.steps, 3)), 1, 4), LR = clamp(num(p.reach, 10), 5, 30), RR = clamp(num(p.rise, 5), 2, 20), r = 6, zr = 5;
          pin(0, 0, r, 0, zr + T, 64, out);                                          /* the post */
          for (var kr = 0; kr < nR; kr++) {
            var ri = r + kr * LR, ro = ri + LR;
            ringZ(kr ? ri - t : 0, ro, zr, zr + T, 96, out);                         /* the ring: a wave and its floors, from the wall below out */
            if (kr < nR - 1) ringZ(ro - t, ro, zr + T, zr + RR + T, 96, out);        /* the ring wall on its edge, up to the next ring's top */
            zr += RR;
          }
          H = 5 + T + (nR - 1) * RR;
          name = 'Wave stair round ' + nR + ' x ' + LR + ' mm';
          words = nR + ' rings, each ' + LR + ' mm wide, round a 12 mm post, 2 mm thick, ' + RR + ' mm apart (' + round(H, 1) + ' mm tall, ' + round(2 * (r + nR * LR), 1) + ' mm across), each standing on a 6 mm ring wall on the edge of the one below.';
        } else {
          var n = clamp(Math.round(num(p.steps, 3)), 1, 4), L = clamp(num(p.reach, 20), 5, 60), R = clamp(num(p.rise, 5), 2, 20), W = 20;
          var len = t + n * L, x0 = -len / 2, y0 = -W / 2, zb = 5;
          box(x0, y0, 0, x0 + t, y0 + W, zb + T, out);                               /* the post */
          for (var ks = 0; ks < n; ks++) {
            var xs = x0 + t + ks * L;                                                /* the step's held edge: the post's, or the pillar's outer face */
            box(xs, y0, zb, xs + L, y0 + W, zb + T, out);                            /* the step: a wave and its floors, L out */
            if (ks < n - 1) box(xs + L - t, y0, zb + T, xs + L, y0 + W, zb + R + T, out);   /* the pillar on its end, up to the next step's top */
            zb += R;
          }
          H = 5 + T + (n - 1) * R;
          name = 'Wave stair ' + n + ' x ' + L + ' mm';
          words = n + ' steps, each ' + L + ' mm out from a ' + t + ' mm post or pillar, 2 mm thick, ' + R + ' mm apart (' + round(H, 1) + ' mm tall in all).';
        }
        return {
          pieces: [{ name: name, soup: out, at: [0, 0] }],
          rows: Object.assign({}, TEST_ROWS, { waveOverhangs: true, timelapse: false, waveSpeedStep: 0 }, shape === 'open' ? { waveBridges: true } : {}),
          bands: [],
          words: words + ' At the card\'s wave settings.'
        };
      },
      read: 'Every step flat and level with what it grew from, every wave welded to its post, pillar or column, and each pillar standing straight on the step below. The first step that sags, lifts or breaks off is where the stack runs out - and what it does says which wave setting to look at. The spiral asks the most: each tread is held along the column alone, its fronts fanning out as arcs.'
    },
    /*
     * STEP-BACK LIMIT (the owner, 2026-12-20: "Build a step-back limit test to find out how many layers we can step ... Plan is to step this
     * thing up as high as we can physically print, so the entire lip grows with the wave"; then: "make the step-back test not a wave test" -
     * the nozzle's clearance alone, on solid ground; then, of the slabs: "This one takes an hour and a half. What can we do about finding
     * results in a quicker method of test. Looking for a hard number verified through a print, where the limit is for the A1 mini").
     *
     * STAIRS (the default): what the tie asks of the printer is that nothing on the toolhead touches what stands behind the nozzle while it is
     * down on the newest row - the stair of levels, each WAVE_TIE_LAG (2) rows further back, and behind that the ground already covered, as
     * many levels high. That is the same whenever the stair was laid, so it is built a level at a time, each whole, and after each the nozzle
     * comes down to the foot and runs the row the sweep would be laying, dry (nso_slicer.js stepProbePaths, NSO's nso_step_sweep_probe). A
     * piece is strips side by side, each stopping at its own number of levels (Start, Step, Stop: 2, 4 ... 20): a strip's top stays as it
     * was, and every later dip runs the whole toolhead over it, so a strip is marked if and only if that many levels touch. Four pieces, the
     * stair toward the front, the back, the left and the right of the nozzle: a toolhead is not the same all round, and a wave grows any way.
     *
     * SLABS (the first version): the sweep itself - every row laid, then the nozzle up a layer for each level, WAVE_TIE_LAG rows further back
     * each (stepSweepPaths) - a slab for each number of levels. Every level on every row: slow. For a last look at the number the stairs gave.
     */
    {
      id: 'wavestep', title: 'Step-back limit', brim: 'none',
      fixes: 'How many levels the nozzle can climb behind a fresh line before something on the toolhead touches what it laid - on solid ground, no waves. Stairs: four small stairs, one toward each side of the nozzle, built a level at a time; after each level the nozzle comes back down to the foot and runs along it, dry. Each stair is strips side by side, each stopping at its own number of levels: a strip the toolhead touched is marked. Slabs: the sweep itself, a slab for each number of levels - slow; for a last look at the number.',
      params: function () { return { start: 2, step: 2, bands: 10, speed: 20 }; },
      extra: ['speed'],
      plan: function (ctx, p) {
        var h = ctx.layerMm || 0.2, vals = [], v0 = clamp(num(p.speed, 20), 2, 200);
        var n = clamp(Math.round(p.bands), 1, 30);
        for (var k = 0; k < n; k++) { var v = clamp(Math.round(p.start + k * p.step), 1, STEP_MAX_LEVELS); if (vals.indexOf(v) < 0) vals.push(v); }
        if (p.values && p.values.length) vals = p.values.map(function (v) { return clamp(Math.round(v), 1, STEP_MAX_LEVELS); }).filter(function (v, q, all) { return all.indexOf(v) === q; });
        if (p.shape !== 'slabs') return stepStairs(ctx, vals, v0);
        var X = 24, Y = 24, G = 8, base = 1;
        var fit = Math.max(1, Math.floor(((ctx.bedMm || 180) - 20 + G) / (X + G)));
        vals = vals.slice(0, fit);
        var m = vals.length;
        return {
          pieces: vals.map(function (v, k) {
            /* (each slab about its own centre, AT its place in the row: a piece is put on the plate by `at` - with the place in the soup and
               `at` [0, 0] all the slabs landed on the one spot, 7 laid through each other - the owner's P1S, 2026-12-24) */
            var T = base + h * (1 + v), out = [];
            box(-X / 2, -Y / 2, 0, X / 2, Y / 2, T, out);
            return { name: 'Step-back ' + v + (v === 1 ? ' level' : ' levels'), soup: out, at: [(k - (m - 1) / 2) * (X + G), 0], printOver: { stepLevels: v, stepAt: base, stepSpeed: v0 } };
          }),
          rows: Object.assign({}, TEST_ROWS, { timelapse: false }),
          bands: vals.map(function (v) { return { label: v + (v === 1 ? ' level' : ' levels'), value: v }; }),
          words: m + ' slabs side by side, ' + X + ' x ' + Y + ' mm, each a ' + base + ' mm solid base and over it ' +
            vals.map(function (v) { return v + ' (' + round(base + h * (1 + v), 2) + ' mm tall)'; }).join(', ') + ' levels laid in one sweep, left to right - the taller the slab, the more levels. ' +
            'Each row of solid line, then a step up a layer for each level, ' + WAVE_TIE_LAG_CAL + ' rows further back each, at ' + v0 + ' mm/s; no waves.'
        };
      },
      read: 'Stairs: each stair is strips side by side, the lowest at one end, each a step taller than the last, in two groups with a slot between. Find the lowest strip with a mark on it - a scuff, a smear, a groove melted in, a rail behind it bent or broken - on any of the four stairs: the limit is the strip before it. Tick that one and Lock it; for the levels between it and the marked one, print a second plate with those two as Start and Stop and a smaller Step. Nothing marked: raise Stop and print again. A knock or a scrape heard as the nozzle comes down is the same reading - the print can be stopped there. Slabs: look across the top of each slab in raking light; the first with marks from the nozzle is past the limit.',
      unit: 'levels', step: 1,
      /* (the number kept, no row set: it went in the Print card's wave Floor layers, from when the test was the tied floors' - a limit of 18 locked
         gave the next wave part 18 floors) */
      result: function (ctx, v) { return { stepLevels: Math.round(clamp(v, 1, STEP_MAX_LEVELS)) }; },
      resultWords: function (r) { return 'the toolhead clears ' + r.stepLevels + (r.stepLevels === 1 ? ' level' : ' levels'); }
    },
    /*
     * NONPLANAR DOMES (the owner, 2026-12-24, his own 40 mm dome - 11.2 degrees at the rim, a 2 mm rise, "printed on the P1S plenty of times":
     * "would like to turn this into a nonplanar test with adjustable slope ... row of domes"): a dome for each slope from Start to Stop - a
     * cap of a sphere on a 3 mm disc, the slope its steepest, at the rim - printed with nonplanar layers, their angle limit raised to the
     * steepest dome on the plate. What the toolhead clears on a curve, where the Step-back limit's stairs are its reading on a staircase.
     * The curved part rises no more than DOME_MAX_RISE: the Step-back stairs' reading of where the toolhead's own body arrives (4.4 mm on the
     * P1S, its front cover off) - a slope whose dome would rise more is not put on the plate.
     */
    {
      id: 'npdome', title: 'Nonplanar domes', brim: 'none',
      fixes: 'How steep a curved top the nozzle can follow before something on the toolhead touches the dome beside it. Row: a row of domes, one for each slope from Start to Stop - the slope at the rim, where it is steepest - each a cap of a sphere on a 3 mm disc, printed with nonplanar layers: the top layers follow the curve instead of stepping up it. One dome: Start\'s slope alone, so the print never leaves it - for a last look at one slope, the locked one say. The slopes, patterns, curved layers and speed are this card\'s; layer height, walls and infill are the Print card\'s.',
      params: function () { return { start: 8, step: 4, bands: 4, width: 40, count: 0, speed: 60, top: 'monotonicline', under: 'zigzag' }; },
      extra: ['width', 'count', 'speed'], sel: ['top', 'under'],
      plan: function (ctx, p) {
        var D = clamp(num(p.width, 40), 10, 120), base = 3, G = 6, rad = Math.PI / 180;
        var rise = function (a) { var R = D / 2 / Math.sin(a * rad); return R * (1 - Math.cos(a * rad)); };
        var n = clamp(Math.round(p.bands), 1, 30), vals = [], cut = [];
        for (var k = 0; k < n; k++) { var v = round(clamp(p.start + k * p.step, 1, 45), 1); if (vals.indexOf(v) < 0) vals.push(v); }
        if (p.values && p.values.length) vals = p.values.map(function (v) { return round(clamp(v, 1, 45), 1); }).filter(function (v, q, all) { return all.indexOf(v) === q; });
        /* ONE DOME (the owner, 2026-12-24: "a single dome test as well, since these jump from one piece to another ... a way to reprint a locked
           setting"): Start's alone - the nozzle stays on it from its first layer to its last curved line */
        if (p.shape === 'one') vals = [round(clamp(p.start, 1, 45), 1)];
        vals.sort(function (a, b) { return a - b; });
        vals = vals.filter(function (v) { if (rise(v) <= DOME_MAX_RISE + 1e-9) return true; cut.push(v); return false; });
        if (!vals.length) vals = [round(clamp(p.start, 1, 45), 1)].filter(function (v) { return rise(v) <= DOME_MAX_RISE; });
        var bed = (ctx.bedMm || 180) - 20, cols = Math.max(1, Math.floor((bed + G) / (D + G))), rowsMax = Math.max(1, Math.floor((bed + G) / (D + G)));
        var left = vals.slice(cols * rowsMax);
        vals = vals.slice(0, cols * rowsMax);
        cols = Math.min(cols, vals.length || 1);
        var rows = Math.ceil(vals.length / cols) || 1, steep = vals.length ? vals[vals.length - 1] : 12;
        return {
          pieces: vals.map(function (v, k) {
            var out = [], c = k % cols, r = Math.floor(k / cols);
            domeSoup(D, base, v, out);
            return { name: 'Nonplanar dome ' + v + '\u00b0 (' + round(rise(v), 2) + ' mm rise)', soup: out, at: [(c - (cols - 1) / 2) * (D + G), ((rows - 1) / 2 - r) * (D + G)] };
          }),
          rows: Object.assign({}, TEST_ROWS, { timelapse: false }),
          /* (straight to the slicer, as the Waves test's: nonplanar layers on, their angle limit the steepest dome's and a little, their
             height limit the tallest rise's and a little - so every dome on the plate is curved to its rim) */
          direct: { npOn: true, npAngle: Math.min(45, round(steep + 1, 1)), npHeight: round(Math.min(DOME_MAX_RISE, vals.length ? rise(steep) : 2) + 0.4, 2),
                    npCount: clamp(Math.round(num(p.count, 0)), 0, 20), npSpeed: clamp(num(p.speed, 60), 5, 300),
                    /* the patterns, the test's own (the owner, 2026-12-24: "add top surface pattern, and curves layers selections") */
                    topSurf: surfPattern(p.top, 'monotonicline'), solidSurf: surfPattern(p.under, 'zigzag'), timelapse: false },
          bands: vals.map(function (v) { return { label: v + '\u00b0', value: v }; }),
          words: vals.length + (vals.length === 1 ? ' dome' : ' domes') + ', ' + D + ' mm across on a ' + base + ' mm disc' + (rows > 1 ? ', ' + cols + ' to a row' : ' in a row') + ', the gentlest at the ' + (rows > 1 ? 'back left' : 'left') + ' and each steeper than the last: ' +
            vals.map(function (v) { return v + '\u00b0 (the curve rises ' + round(rise(v), 2) + ' mm)'; }).join(', ') + '. Nonplanar layers on, ' + (num(p.count, 0) > 0 ? Math.round(p.count) + ' curved layers' : 'the top shell\'s layers curved') + ' - ' + SURF_NAMES[surfPattern(p.top, 'monotonicline')] + ' on top, ' + SURF_NAMES[surfPattern(p.under, 'zigzag')] + ' under it - at ' + clamp(num(p.speed, 60), 5, 300) + ' mm/s.' +
            (cut.length ? ' Not on the plate: ' + cut.map(function (v) { return v + '\u00b0'; }).join(', ') + ' - at ' + D + ' mm across the curve would rise more than ' + DOME_MAX_RISE + ' mm, past where the toolhead\'s own body arrives (the Step-back limit test). A narrower Width fits a steeper dome.' : '') +
            (left.length ? ' No room on the bed for ' + left.map(function (v) { return v + '\u00b0'; }).join(', ') + '.' : '')
        };
      },
      read: 'Look at each dome in raking light, from the rim up. A clean dome is smooth lines following the curve all the way round. Past the limit the toolhead marks it: a scuffed or shiny band partway up one side, lines dragged out of place, a flat worn into the curve, or the rim torn where the nozzle came down beside it - and usually on one side only, the side of the toolhead that touched. Tick the steepest dome that is clean all the way round and Lock it; for the slopes between it and the first marked one, print a second plate with those two as Start and Stop and a smaller Step. All clean: raise Stop and print again.',
      unit: '\u00b0', step: 0.5,
      result: function (ctx, v) { return { npAngle: round(clamp(v, 1, 45), 1) }; },
      resultWords: function (r) { return 'nonplanar layers up to ' + r.npAngle + '\u00b0'; }
    },
    ironTest(false),
    ironTest(true),
    /*
     * CLARITY (the owner, 2026-12-10: "ready for Clarity test to be added to special test section.. I have JAYO Clear in P1S with cool plate
     * ... Ready to dial in "glass" print quality"): solid blocks, one flow ratio each over the locked one - on clear filament flow shows as
     * how far you see through: too little leaves lines and voids, too much a haze of overpacked lines, between them the nearest to glass.
     * 6 mm thick to look through, 100 % infill, the wall loops and speed of a glass print (the card's Walls and Speed). Shares the flow
     * ratio's lock: the winner is the filament's flow ratio. Print it on a smooth plate (Cool Plate, Smooth PEI): the bottom is half the view
     */
    {
      id: 'clarity', base: 'flow', title: 'Clarity: glass', brim: 'none',
      fixes: 'Solid blocks of clear filament, each a little more flow than the last over the locked flow ratio, at 100 % aligned infill - every layer\'s lines one way - and a glass print\'s walls and speed: the block you see through best. On a smooth plate.',
      extra: ['walls', 'speed'],
      params: function (ctx) { return { start: 0, step: 3, bands: 5, walls: CLARITY.walls, speed: CLARITY.speed }; },
      plan: function (ctx, p) {
        var n = clamp(Math.round(p.bands), 2, 8), vals = [];
        for (var k = 0; k < n; k++) { var v = round(clamp(p.start + k * p.step, -20, 30), 1); if (vals.indexOf(v) < 0) vals.push(v); }
        if (p.values && p.values.length) vals = p.values.map(function (v) { return round(clamp(v, -20, 30), 1); }).slice(0, 8);
        var S = 20, H = CLARITY.thick, G = 10, m = vals.length, perRow = m > 4 ? Math.ceil(m / 2) : m, rows = Math.ceil(m / perRow), D = S + TAG.depth;
        var fr = curr(ctx, 'flowRatio', 1), sg = function (v) { return (v > 0 ? '+' : '') + v; };
        var plate = String(ctx.plateType || ''), smooth = /Cool|High Temp|Supertack|Engineering/.test(plate);
        return {
          pieces: vals.map(function (v, k) {
            var r = Math.floor(k / perRow), c = k % perRow, cols = Math.min(perRow, m - r * perRow);
            return { name: 'Clarity block ' + sg(v) + ' %', soup: tagged(S, S, H, sg(v), 0.6, 0.4, ctx.tagStyle), at: [(c - (cols - 1) / 2) * (S + G), (r - (rows - 1) / 2) * (D + G)] };
          }),
          rows: Object.assign({}, TEST_ROWS, { density: 100, sparsePattern: 'alignedrectilinear', walls: num(p.walls, CLARITY.walls), speedPct: num(p.speed, CLARITY.speed) }),
          bands: vals.map(function (v) { return { label: sg(v) + ' % (' + round(fr * (1 + v / 100), 3) + ')', value: v }; }),
          words: m + ' blocks, 20 mm square and ' + H + ' mm thick, at ' + vals.map(function (v) { return sg(v) + ' %'; }).join(', ') + ' over the flow ratio ' + fr + ' (' +
            vals.map(function (v) { return round(fr * (1 + v / 100), 3); }).join(', ') + '); 100 % infill, ' + num(p.walls, CLARITY.walls) + ' wall' + (num(p.walls, CLARITY.walls) === 1 ? '' : 's') +
            ', speed ' + num(p.speed, CLARITY.speed) + ' %, every layer\'s lines one way (aligned rectilinear, the solid layers too). The rows are set on Put - change any of them before Slice. ' +
            (smooth ? 'On the ' + plate + '.' : 'Not on a smooth plate (' + (plate || 'the textured one') + '): its texture clouds the bottom - pick the Cool Plate or Smooth PEI under Plate.')
        };
      },
      read: 'Hold each block over printed text, then up to a light, in the same spot. Lines or bubbles you can see into: too little flow. A milky haze, lines you cannot pick out but cannot see through either: too much. Pick the block the text reads clearest through. Moisture fogs every block alike - dry the spool first.',
      unit: '%', step: 1,
      result: function (ctx, v) { return { flowRatio: round(clamp(curr(ctx, 'flowRatio', 1) * (1 + v / 100), FLOW_MIN, 1.5), 3) }; },
      resultWords: function (r) { return 'flow ratio ' + r.flowRatio + ' (clarity)'; }
    },
    {
      id: 'torture', title: 'Torture test', noPick: true,
      fixes: 'NSO\'s own all-in-one: overhangs at 30 to 70°, bridges of 10 to 30 mm, five spikes for strings, a stepped dome and fine pins, gaps of 0.2 to 0.6 mm and a sharp-cornered block, on one base - or one of them alone, which What\'s wrong? picks for a symptom. At everything Dial in has locked.',
      fields: [],
      params: function () { return { shape: shapeIn('torture', 'all') }; },
      plan: function (ctx, p) {
        var f = p.shape && TORTURE[p.shape] ? p.shape : null, t = tortureSoup(f);
        return {
          pieces: [{ name: 'Torture test ' + (f ? TORTURE[f].label.toLowerCase() : 'all in one'), soup: t.soup, at: [0, 0] }],
          rows: Object.assign({}, TEST_ROWS),
          bands: [],
          words: (f ? 'The ' + TORTURE[f].label.toLowerCase() + ' module alone' : 'Every module') + ' on a ' + t.w + ' x ' + t.d + ' mm base, at the card\'s settings - everything Dial in has locked.'
        };
      },
      read: 'Module by module. Base: calipers across it against the size the panel gave (dimensions). Overhangs: the steepest wedge still smooth underneath, tagged 30 to 70° from upright - droop or curl past it is Cooling, or waves. Bridges: the longest span still straight - sag is Cooling and bridge speed. Spikes: sharp tips, nothing between them - strings are Retraction, then Temperature. Small details: the dome\'s top steps crisp, the thinnest pin standing - melted tops want more fan or a cool wait. Gaps: the narrowest slot you can see light through - closed ones are flow or Elephant foot. Corners: ripples just after each corner on the long faces, and bulges or gaps at the corners themselves - Pressure advance, or less speed and acceleration.'
    }
  ];
  TESTS.forEach(function (t) { t.group = 'fine'; });
  var TEST_BY_ID = {};
  TESTS.forEach(function (t) { TEST_BY_ID[t.id] = t; });

  /**
   * QUICK START (the owner, 2026-12-01: "I selected first layers fail, and it wants me to print an entire tower"). Four short prints for a
   * new filament or nozzle, before the full tests: three-band Temperature, Flow ratio, the first layer's flow, then Cooling (the owner's order, 2026-12-04).
   * The owner, the same day: only what a print setting can change - the printer levels its own bed - so the first layer is a flow test,
   * every square tagged with its value.
   */
  var curr = function (ctx, k, d) { return num(ctx.rows && ctx.rows[k], num(ctx.base && ctx.base[k], d)); };
  var round5 = function (v) { return Math.round(v / 5) * 5; };
  function quick(id, baseId, o) { return Object.assign({}, TEST_BY_ID[baseId], { id: id, group: 'quick', base: baseId }, o); }
  var signed = function (m) { return m > 0 ? '+' + m : String(m); };
  var QUICK = [
    quick('qtemp', 'temp', {
      title: 'Nozzle temperature', minutes: 20,
      fixes: 'Bands 5 °C apart from the filament\'s own temperature up to 10 °C past its stated top, or from Start to Stop. Cluster: five slim cones, for strings and hot tips on fine parts. Tower: bonding, bridges and strings.',
      /* FROM ITS OWN TEMPERATURE TO PAST ITS TOP (the owner, 2026-12-10: "the temp cluster, from base nozzle temp up above max an extra 10
         degrees. That made even the PLA string slightly towards the top"): coolest at the bottom, a band every 5 °C */
      params: function (ctx) {
        var b = ctx.base || {}, lo = num(b.rangeLow, 190), top = Math.min(HOTEND_MAX, num(b.rangeHigh, 260) + TEMP_OVER);
        var start = clamp(round5(num(b.nozzleTemp, 220) + (hardened(ctx) ? 5 : 0)), lo, top - 10);
        return { start: start, step: 5, bands: Math.floor((top - start) / 5) + 1, bandMm: 5 };
      },
      /* START, STOP AND A CLUSTER (the owner, 2026-12-10, the cone clusters: the A1 mini's PETG Matte hairy only at the tips, the P1S's PETG
         stringing at every retraction length - "Make the temp-banded cluster as a dropdown option under the initial temp quick test ...
         Tower or cluster covers both bases. Start and stop point for temps so I can test both ends"): the card's Start, Step and Stop, and a
         Shape - the short tower, or the retraction test's five-cone cluster banded by temperature at the locked retraction, for strings and
         hot tips on slim parts */
      ranged: true,
      plan: function (ctx, p) {
        if (p.shape !== 'cluster') return TEST_BY_ID.temp.plan(ctx, p);
        var B = p.bandMm || 5, n = clamp(Math.round(p.bands), 2, 10), b = ctx.base || {}, temps = [];
        for (var k = 0; k < n; k++) temps.push(p.start + k * p.step);
        var lim = tempLimits(ctx, temps);
        return {
          pieces: [{ name: 'Temperature cluster ' + temps[0] + '-' + temps[n - 1], soup: coneLayout('cluster', n, B), at: [0, 0] }],
          rows: Object.assign({}, TEST_ROWS, { nozzleTemp: p.start, tempStep: p.step, tempBand: B }),
          bands: temps.map(function (t, k) { return { label: t + ' °C', value: t, fromZ: k * B, toZ: (k + 1) * B }; }),
          refused: lim.refused,
          words: n + ' bands of ' + B + ' mm up five cones in a ring (8 mm at the foot, 1.5 mm at the tip, 14 mm apart), ' + temps[0] + ' °C at the bottom to ' + temps[n - 1] + ' °C at the top, at the locked retraction. The fin\'s marks count the bands.' + lim.note
        };
      },
      read: 'Tower: pick the coolest band whose bridge is flat and whose posts do not split when you bend them. Cluster: the coolest band with no hairs between the cones and sharp tips - then snap a cone there: it should break across, not peel apart along its layers.'
    }),
    quick('qflow', 'flow', {
      title: 'Flow ratio', minutes: 14,
      fixes: '20 mm squares at five flow ratios 0.05 apart - 0.90 to 1.10, or around the filament\'s own where that is under 0.90 or over 1.10 (a foaming TPU at 0.52) - or from Start to Stop (in per cent: 90 is 0.90), each tagged with its ratio. The tops show too much or too little.',
      /* the owner, 2026-12-04: "I'd like the flow ratios to start at .9/.95/1/1.05/1.1" - the same five on any filament, one row; Start and
         Stop since 2026-12-10 */
      ranged: true,
      params: function (ctx) {
        var r = num(ctx && ctx.rows && ctx.rows.flowRatio, num(ctx && ctx.base && ctx.base.flowRatio, 1)) * 100;
        var start = r >= 90 && r <= 110 ? 90 : clamp(round5(r - 10), FLOW_MIN * 100, FLOW_MAX * 100 - 20);
        return { start: start, step: 5, bands: 5, h: 2, pct: 1 };
      },
      read: 'Pick the square whose top is smooth and closed: no ridges, no gaps between lines.'
    }),
    {
      id: 'first', group: 'quick', title: 'First layer flow', minutes: 14, brim: 'none',
      fixes: 'Squares one first layer each, five to a row, from Start to Stop (first layer flow in per cent): 10 under to 35 over the one now unless you set them. Each square carries its value on a tab, read on the plate and after.',
      /* the owner's PLA Glow on hardened steel (2026-12-02): still short at 110 - a second row goes on up (115 ... 135), so one plate covers a
         filament that wants much more on its first layer as well as one that wants a little less */
      ranged: true,
      params: function (ctx) { var c = Math.round(curr(ctx, 'firstFlow', 100)); return { start: c - 10, step: 5, bands: 10, pct: 1 }; },
      plan: function (ctx, p) {
        var n = clamp(Math.round(p.bands), 2, 10), S = 25, G = 4, D = S + TAG.depth, GY = 6, h = ctx.firstLayerMm || 0.2, cur = curr(ctx, 'firstFlow', 100), targets = [];
        /* each square at a whole per cent of first layer flow - the number on its tag and in the First layer flow row (none twice where 150 caps it) */
        for (var k = 0; k < n; k++) {
          var t0 = Math.round(clamp(cur * (1 + (p.start + k * p.step) / 100), 50, 150));
          if (targets.indexOf(t0) < 0) targets.push(t0);
        }
        if (p.pct) targets = pctValues(p, 1, 50, 150, 0);
        /* a plate given as a list of values (the locked value's own print; a round saved before 2026-12-30): as they are */
        if (p.values && p.values.length) targets = p.values.map(function (v) { return Math.round(clamp(v, 50, 150)); }).slice(0, 10);
        /* five to a row, the lowest values in front (the printer's front, -y): the row each square's tab faces */
        var perRow = 5, rows = Math.ceil(targets.length / perRow);
        return {
          pieces: targets.map(function (t, k) {
            var r = Math.floor(k / perRow), c = k % perRow, cols = Math.min(perRow, targets.length - r * perRow);
            return { name: 'First layer flow test ' + signed(round((t / cur - 1) * 100, 2)) + ' % (' + t + ')', soup: tagged(S, S, h, String(t), h, 0.4, 'dots'),
                     at: [(c - (cols - 1) / 2) * (S + G), (r - (rows - 1) / 2) * (D + GY)] };
          }),
          rows: Object.assign({}, TEST_ROWS),
          bands: targets.map(function (t) { return { label: t + ' %', value: t }; }),
          pending: { firstFlow: cur },
          words: targets.length + ' squares, one first layer each (' + h + ' mm), at first layer flow ' + targets.join(', ') + ' % (now ' + cur + ' %), the lowest in the front row. Each tab says its value, raised on the layers after.'
        };
      },
      read: 'Too little flow: gaps between the lines, light shows through. Too much: ridges, a rough top and a lip at the edges. Pick the square that is one smooth, closed sheet, top and underside: its tag is the first layer flow saved.',
      /* ONE A PLATE (the owner, 2026-12-11: "I'm getting gaps on the clear using cold plate, which was very solid before on the textured"): the
         first layer flow locked is the plate's the card is set to - kept under firstFlowByPlate, beside the others' (lockWinner) */
      result: function (ctx, v) { var o = { firstFlow: Math.round(clamp(v, 50, 150)) }; if (ctx && ctx.plateType) o.firstPlate = ctx.plateType; return o; },
      resultWords: function (r) { return 'first layer flow ' + r.firstFlow + ' %' + (r.firstPlate ? ' on the ' + plateWords(r.firstPlate) : ''); }
    },
    /*
     * TOP SURFACE (the owner, 2026-12-02, having found Bambu Studio's dev-mode Top surface flow ratio: "a good final tuning if/when needed ...
     * if the top surface is the final straw without breaking anything else"). Step 8 of the dial-in since 2026-12-10 (the owner's order of
     * locks: "max ratio, top ratio, pressure advance ..."). Tagged squares whose top surface alone prints at its value (a share of the flow ratio; the walls and the solid under it at
     * the flow ratio): "Top surface flow test +5 % (1.05)", objectTopFlow in the planner. The winner is Top surface flow
     * (top_solid_infill_flow_ratio in the file).
     */
    {
      id: 'qtop', group: 'quick', base: 'top', title: 'Top surface flow', minutes: 14, brim: 'none',
      fixes: '20 mm squares whose top layer alone gets less or more flow, from Start to Stop (in per cent of the flow ratio: 95 is 0.95), each tagged with its value. A finish tweak for when the flow ratio is right everywhere but the tops.',
      ranged: true,
      params: function (ctx) { var c = Math.round(curr(ctx, 'topFlow', 1) * 100); return { start: c - 5, step: 5, bands: 4, pct: 1 }; },
      plan: function (ctx, p) {
        var cur = num(ctx.rows && ctx.rows.topFlow, 1), S = 20, G = 6, targets = [];
        for (var k = 0; k < clamp(Math.round(p.bands), 2, 10); k++) targets.push(round(clamp(cur * (1 + (p.start + k * p.step) / 100), 0.5, 1.5), 2));
        if (p.pct) targets = pctValues(p, 100, 50, 150, 2);
        if (p.values && p.values.length) targets = p.values.map(function (v) { return round(clamp(v, 0.5, 1.5), 2); }).slice(0, 10);
        targets = targets.filter(function (v, i, a) { return a.indexOf(v) === i; });
        var n = targets.length, perRow = n > 5 ? Math.ceil(n / 2) : n, T = TAG.depth;
        return {
          pieces: targets.map(function (t, k) {
            var r = Math.floor(k / perRow), c = k % perRow, cols = Math.min(perRow, n - r * perRow);
            return { name: 'Top surface flow test ' + signed(round((t / cur - 1) * 100, 2)) + ' % (' + t.toFixed(2) + ')', soup: tagged(S, S, 2, t.toFixed(2), 0.6, 0.4, ctx.tagStyle),
                     at: [(c - (cols - 1) / 2) * (S + G), n > perRow ? (r === 0 ? (S + T + G) / 2 : -(S + T + G) / 2) : 0] };
          }),
          rows: Object.assign({}, TEST_ROWS),
          bands: targets.map(function (t) { return { label: t.toFixed(2), value: t }; }),
          words: n + ' squares, their top surface alone at ' + targets.map(function (t) { return t.toFixed(2); }).join(', ') + ' of the flow ratio (now ' + cur + '). Each square\'s tab says its value.'
        };
      },
      read: 'In raking light: pick the top that is sealed and smooth, the lines blended, no ridges or a raised edge. Its tag is the top surface flow saved.',
      result: function (ctx, v) { return { topFlow: round(clamp(v, 0.5, 1.5), 3) }; },
      resultWords: function (r) { return 'top surface flow ' + r.topFlow; }
    }
  ];
  /* ONE TEST A SETTING (the owner, 2026-12-30: "Flow ratio test. Get rid of the \"full\" version. The quick is sufficient ... same thing with
     Temp section.. 1 nozzle temp test"): a setting's one test on the card is the short one. The long one it was made from stays here as
     what it is built on (TEST_BY_ID) - its plan, its lock and the records kept under its name - and is no longer a test of its own. */
  var RETIRED = { flow: 1, temp: 1, paline: 1, retcone: 1 };
  TESTS = TESTS.filter(function (t) { return !RETIRED[t.id]; });
  var ALL = QUICK.concat(TESTS);
  QUICK.forEach(function (t) { TEST_BY_ID[t.id] = t; });

  /* PICK AND LOCK (the owner, 2026-12-30: "Not really feeling the whole narrow down/widen function ... rather have input flexibility on all
     tests so we can put exactly what needs to be on the plate"): a plate is what Start, Step and Stop say; one band is ticked and locked.
     A closer look is a second plate with a smaller Step typed in. (Narrow down and Widen built the next plate themselves, 2026-12-02 to
     2026-12-30, and gave values such as 0.16 and 0.38.) */
  function catOf(test) { return test.base || test.id; }
  /** The settings a filament is dialed in by, in order: each locked one carries into the next print. All locked: a verified default. */
  /* THE ORDER (the owner, 2026-12-10: "bed temp, then the temp cluster, from base nozzle temp up above max an extra 10 degrees ... Then First
     layer flow, to set a good base to work from. Then first layer cooling to make sure the first few are solid. Then full flow ratio. Then
     cooling. Then max ratio, top ratio, pressure advance, retraction, and wave. That would be the suggested flow of locks for any filament.
     They all build and support the next lock until you get to special tests") */
  /* ...AS THE CARD READS, top to bottom (the owner, 2026-12-30, on the sections' new order: "so it's easier to flow through"; the bed
     "(optional)" and so not a step) */
  var DIAL = [{ cat: 'temp', test: 'qtemp' }, { cat: 'firstfan', test: 'firstfan' }, { cat: 'fan', test: 'fan' },
              { cat: 'flow', test: 'qflow' }, { cat: 'first', test: 'first' }, { cat: 'top', test: 'qtop' }, { cat: 'maxflow', test: 'maxflow' },
              { cat: 'pa', test: 'pa' }, { cat: 'retract', test: 'retract' }, { cat: 'waves', test: 'waves' }];

  /** What a test's Result offers: its own choices when it has them, else the bands or squares it prints with these numbers. */
  function choicesOf(test, ctx, p) {
    if (test.choices) return test.choices(ctx);
    /* ONE VALUE A PRINT (bed temperature, waves): the prints made so far are the choices, each its own value - or its index, for a set */
    if (test.history) {
      var pg = progressOf(ctx, test), hist = pg && pg.history && pg.history.length ? pg.history : [p || test.params(ctx)];
      return hist.map(function (h, i) { var b = test.plan(ctx, h).bands[0]; return { value: test.choiceOf ? i : b.value, label: (hist.length > 1 ? (i + 1) + ': ' : '') + b.label }; });
    }
    var plan = test.plan(ctx, p || test.params(ctx));
    return plan.bands.map(function (b) { return { value: b.value, label: b.label }; });
  }

  /** The values a record holds, and the card row each one fills (app-print.js FILAMENT_ROWS). */
  var RECORD_ROWS = { nozzleTemp: 'slice-set-nozzle-temp', firstTemp: 'slice-set-first-temp', bedTemp: 'slice-set-bed-temp', firstFlow: 'slice-set-first-flow', topFlow: 'slice-set-top-flow', maxFlow: 'slice-set-max-flow', flowRatio: 'slice-set-flow-ratio',
                      pa: 'slice-set-pa', fanMax: 'slice-set-fan-max', retractLen: 'slice-set-retract-len',
                      firstFan: 'slice-set-first-fan', fanOff: 'slice-set-fan-off', efComp: 'slice-set-ef-comp',
                      zOffset: 'slice-set-z-offset', shrink: 'slice-set-shrink', bridgeFlow: 'slice-set-bridge-flow',
                      supTopZ: 'slice-set-sup-topz', supBottomZ: 'slice-set-sup-bottomz', supXy: 'slice-set-sup-xy',
                      smallPerimSpeed: 'slice-set-small-perim-speed', smallPerimR: 'slice-set-small-perim-r',
                      /* the Waves test's winner: this filament's wave settings */
                      waveSpeed: 'slice-set-wave-speed', waveAccel: 'slice-set-wave-accel', waveFan: 'slice-set-wave-fan', waveSpacing: 'slice-set-wave-spacing',
                      waveFlow: 'slice-set-wave-flow', waveTemp: 'slice-set-wave-temp', waveTurnLen: 'slice-set-wave-turn-len', waveTurnSpeed: 'slice-set-wave-turn-speed', waveCoast: 'slice-set-wave-coast',
                      /* ...and its floor (waveReach has no row: the Wave stair's steps take it) */
                      npAngle: 'slice-set-np-angle', waveFloorLayers: 'slice-set-wave-floor', waveFloorSpeed: 'slice-set-wave-floor-speed', waveFloorWallSpeed: 'slice-set-wave-floor-wall', waveFloorFan: 'slice-set-wave-floor-fan',
                      waveFloorFillFirst: 'slice-set-wave-floor-first', waveFloorWalls: 'slice-set-wave-floor-walls', waveFloorAlong: 'slice-set-wave-floor-along', waveTie: 'slice-set-wave-tie', waveLinks: 'slice-set-wave-links', waveOutline: 'slice-set-wave-outline',
                      waveFloorDash: 'slice-set-wave-floor-dash', waveFloorGap: 'slice-set-wave-floor-gap',
                      waveCapDepth: 'slice-set-wave-cap-depth', waveCapSpeed: 'slice-set-wave-cap-speed', waveBuildUp: 'slice-set-wave-build-up', waveBuildStep: 'slice-set-wave-build-step', waveBuildBack: 'slice-set-wave-build-back', waveBuildLead: 'slice-set-wave-build-lead', waveBuildLayers: 'slice-set-wave-build-layers', waveBuildPhase: 'slice-set-wave-build-phase', waveBuildTopLines: 'slice-set-wave-build-top-lines', waveEase: 'slice-set-wave-ease', waveEaseSpeed: 'slice-set-wave-ease-speed', waveEaseTo: 'slice-set-wave-ease-to', waveFloorPattern: 'slice-set-wave-floor-pattern', waveFloorPatterns: 'slice-set-wave-floor-patterns', waveFloorPatternSize: 'slice-set-wave-floor-pattern-size',
                      /* the wall speed towers' winners (the Print card's Speed rows) */
                      outerSpeed: 'slice-set-outer-speed', innerSpeed: 'slice-set-inner-speed',
                      /* the fuzzy skin wall's winner (the Print card's Fuzzy skin rows; fuzzyDist the flat card's, in records locked before the wall) */
                      fuzzyThick: 'slice-set-fuzzy-thick', fuzzyDist: 'slice-set-fuzzy-dist', fuzzyNoise: 'slice-set-fuzzy-noise', fuzzyScale: 'slice-set-fuzzy-scale',
                      /* the ironing cards' winner */
                      ironFlow: 'slice-set-iron-flow', ironSpacing: 'slice-set-iron-spacing', ironSpeed: 'slice-set-iron-speed', ironPattern: 'slice-set-iron-pattern', ironInset: 'slice-set-iron-inset' };

  /** The key a record is kept under: printer, nozzle size and material, filament, spool (any case, any spaces). */
  function recordKey(ctx) {
    return [ctx.printer || '-', String(ctx.nozzle || 0.4), ctx.nozzleMaterial === 'hardened' ? 'hardened' : 'stainless', ctx.filament || NEW_PLA,
            String(ctx.spool || '').trim().toLowerCase().replace(/\s+/g, ' ')].join('|');
  }

  /** A record's values in words: "230 °C, max flow 9 mm³/s, flow ratio 0.96, K 0.03, fan at most 60 %". */
  function recordWords(rec) {
    if (!rec) return '';
    var p = [];
    if (rec.nozzleTemp != null) p.push(rec.nozzleTemp + ' °C' + (rec.firstTemp != null && rec.firstTemp !== rec.nozzleTemp ? ' (first layer ' + rec.firstTemp + ')' : ''));
    if (rec.bedByPlate) Object.keys(rec.bedByPlate).forEach(function (pl) { var ok = (rec.bedOkByPlate || {})[pl] || []; p.push('bed ' + rec.bedByPlate[pl] + ' °C on the ' + plateWords(pl) + (ok.length > 1 ? ' (good: ' + ok.join(', ') + ')' : '')); });
    else if (rec.bedTemp != null) p.push('bed ' + rec.bedTemp + ' °C');
    if (rec.maxFlow != null) p.push('max flow ' + rec.maxFlow + ' mm³/s');
    if (rec.pa != null) p.push('K ' + rec.pa);
    if (rec.firstFlowByPlate) Object.keys(rec.firstFlowByPlate).forEach(function (pl) { p.push('first layer flow ' + rec.firstFlowByPlate[pl] + ' %' + (pl === ANY_PLATE ? ' (other plates)' : ' on the ' + plateWords(pl))); });
    else if (rec.firstFlow != null) p.push('first layer flow ' + rec.firstFlow + ' %');
    if (rec.flowRatio != null) p.push('flow ratio ' + rec.flowRatio);
    if (rec.topFlow != null) p.push('top surface flow ' + rec.topFlow);
    if (rec.fanMax != null) p.push('fan at most ' + rec.fanMax + ' %');
    if (rec.firstFan != null) p.push('first layers fan ' + rec.firstFan + ' %');
    if (rec.efComp != null) p.push('elephant foot ' + rec.efComp + ' mm');
    if (rec.zOffset != null) p.push('Z offset ' + (rec.zOffset > 0 ? '+' : '') + rec.zOffset + ' mm');
    if (rec.bridgeFlow != null) p.push('bridge flow ' + rec.bridgeFlow);
    if (rec.shrink != null) p.push('shrinkage ' + rec.shrink + ' %');
    if (rec.supTopZ != null) p.push('support top Z ' + rec.supTopZ + ' mm');
    if (rec.supBottomZ != null) p.push('support bottom Z ' + rec.supBottomZ + ' mm');
    if (rec.supXy != null) p.push('support XY ' + rec.supXy + ' mm');
    if (rec.smallPerimSpeed != null) p.push('small perimeters ' + rec.smallPerimSpeed + ' %' + (rec.smallPerimR ? ' under ' + 2 * rec.smallPerimR + ' mm' : ''));
    if (rec.outerSpeed != null) p.push('outer wall ' + rec.outerSpeed + ' mm/s');
    if (rec.innerSpeed != null) p.push('inner wall ' + rec.innerSpeed + ' mm/s');
    if (rec.fuzzyThick != null) p.push(rec.fuzzyNoise ? 'fuzzy skin ' + fuzzyTypeWord(rec.fuzzyNoise) + ' ' + rec.fuzzyThick + ' mm' + (rec.fuzzyNoise !== 'classic' && rec.fuzzyScale != null ? ' / size ' + rec.fuzzyScale + ' mm' : '') : 'fuzzy skin ' + rec.fuzzyThick + ' / ' + rec.fuzzyDist + ' mm');
    if (rec.waveSpeed != null) { var wv = {}; Object.keys(WAVE_KEYS).forEach(function (k) { wv[k] = rec[WAVE_KEYS[k]]; }); p.push('waves ' + waveLabel(waveValues(wv))); }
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
        'and melt less per second, so the Temperature tower starts 10 °C hotter, and Max flow is worth printing again. If the first layers fail, start with First layer flow, then Temperature.' });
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
    { id: 'firstlayer', label: 'The first layers fail', tests: ['first', 'qtemp', 'qflow'],
      text: 'Start with First layer flow: one layer, five tagged squares, the one you pick sets the first layer\'s flow. Then the short Temperature print (a hotter nozzle bonds the first layers better), then Flow ratio.' },
    { id: 'bonding', label: 'Layers split or bond unevenly', tests: ['qtemp', 'fan'],
      text: 'Layer bonding is heat: the nozzle\'s temperature and how hard the fan cools each layer. The short Temperature and Cooling prints first; the full ones if it is still unclear.' },
    { id: 'flowjumps', label: 'Flow changes do not act the same twice', tests: ['maxflow', 'qflow'],
      text: 'Once a line asks for more filament than the hotend can melt, the flow ratio stops mattering: lines come out thin anyway, more so on fast, long moves. Find the max flow, then the flow ratio under it.' },
    { id: 'speed', label: 'Quality changes with speed', tests: ['maxflow', 'pa'],
      text: 'Every speed is held under the max flow, so the right max flow is what lets a print go fast cleanly. Pressure advance keeps corners and seams the same at every speed.' },
    { id: 'corners', label: 'Bulging corners or gaps after them', tests: ['pa'], text: 'That is pressure advance.' },
    { id: 'tops', label: 'Rough tops, or gaps between top lines', tests: ['qflow'], text: 'That is the flow ratio, once the temperature and max flow are right.' },
    { id: 'strings', label: 'Strings and blobs', tests: ['torture', 'retract', 'qtemp'], focus: 'strings',
      text: 'The torture test\'s spikes show how bad it is (Torture test is set to them). Retraction settles most of it; then cooler strings less - the coolest band that still bonds.' },
    /* ...and the ones the torture test's modules show (the owner, 2026-12-08: "the torture style test could pair with some of the 'what's wrong?' questions") */
    { id: 'overhangs', label: 'Overhangs droop or curl', tests: ['torture', 'fan', 'waves'], focus: 'overhangs',
      text: 'The torture test\'s overhang wedges (set to them) show the steepest angle that holds. Past it: more fan for a droop, less for a curl - or the waves, which lay an overhang flat with no supports.' },
    { id: 'bridges', label: 'Bridges sag or break', tests: ['torture', 'fan', 'qtemp'], focus: 'bridges',
      text: 'The torture test\'s bridges (set to them) show the longest span that stays straight. A sagging bridge wants more fan and a cooler nozzle; the bridge speed and flow are under Printer and filament.' },
    { id: 'details', label: 'Small details melt or lose shape', tests: ['torture', 'fan', 'qtemp'], focus: 'details',
      text: 'The torture test\'s dome and pins (set to them): tiny layers print too fast to cool. More fan, a cooler nozzle, or a Cool wait under Printer and filament.' },
    { id: 'fit', label: 'Holes too tight, gaps close up, parts too big', tests: ['torture', 'efoot', 'qflow', 'first'], focus: 'gaps',
      text: 'The torture test\'s gaps (set to them) show the narrowest slot that stays open. Closed at the bottom only: Elephant foot. Closed all the way up: too much flow.' },
    { id: 'ringing', label: 'Ripples after corners', tests: ['torture', 'pa'], focus: 'corners',
      text: 'The torture test\'s block (set to it): ripples just after each corner come from the speed and acceleration the corner is taken at; bulges or gaps at the corner itself are Pressure advance.' }
  ];

  /** One record store over a storage object (localStorage on the page; a plain object in a test). */
  var STORE_KEY = 'nso.calibration.v1';
  /**
   * PROFILE (PLA) IS BAMBU PLA BASIC (the owner, 2026-12-02: "everything that has been tuned on Profile (PLA) is Bambu PLA Basic. I'd like to
   * transfer any present defaults ... and delete the profile PLA from the list"). A record kept under the filament 'profile' moves to the same
   * printer, nozzle and spool's Bambu PLA Basic record. Where both hold a field, Bambu PLA Basic's own wins (a lock, a value, a round in
   * progress); the profile's fills what it lacks. Done on every read, so it holds for records written by an older page too.
   */
  var OLD_PLA = 'profile', NEW_PLA = 'bambu-pla-basic';
  /* ...unless the spool names another filament: the owner's first PLA Glow tests ran as Profile (PLA) with the spool "PLA Glow", before
     Bambu's own filaments were on the list - those go to Bambu PLA Glow (and a record an earlier move put on Basic goes on to it) */
  var SPOOL_NAMES = [[/\bpetg\b.*\bmatte\b|\bmatte\b.*\bpetg\b/, 'bambu-petg-matte'], [/\bpetg\b/, 'bambu-petg-basic'], [/\bglow\b/, 'bambu-pla-glow'],
                     [/\bsilk\b/, 'bambu-pla-silk'], [/\bmatte\b/, 'bambu-pla-matte']];
  function spoolFilament(spool) {
    var s = String(spool || '').toLowerCase();
    for (var i = 0; i < SPOOL_NAMES.length; i++) if (SPOOL_NAMES[i][0].test(s)) return SPOOL_NAMES[i][1];
    return NEW_PLA;
  }
  function migrate(o) {
    var moved = false;
    Object.keys(o).forEach(function (k) {
      var p = k.split('|');
      var again = p[3] === NEW_PLA && o[k] && o[k].movedFrom && spoolFilament(p[4]) !== NEW_PLA;
      if (p[3] !== OLD_PLA && !again) return;
      p[3] = spoolFilament(p[4]);
      var nk = p.join('|'), from = o[k] || {}, to = o[nk] || {}, out = Object.assign({}, from, to);
      ['locked', 'progress'].forEach(function (f) { if (from[f] || to[f]) out[f] = Object.assign({}, from[f] || {}, to[f] || {}); });
      out.verified = !!(to.verified || from.verified) || undefined;
      if (!out.verified) delete out.verified;
      out.movedFrom = 'Profile (PLA)';
      o[nk] = out; delete o[k]; moved = true;
    });
    return moved;
  }
  function makeStore(storage) {
    var write = function (o) { try { if (storage) storage.setItem(STORE_KEY, JSON.stringify(o)); return true; } catch (e) { return false; } };
    var read = function () {
      var o;
      try { var t = storage && storage.getItem(STORE_KEY); o = t ? JSON.parse(t) : {}; o = o && typeof o === 'object' ? o : {}; } catch (e) { return {}; }
      if (migrate(o)) write(o);
      return o;
    };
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
      /** IMPORT: records from a calibration file (or a print file's). A combination this browser lacks is taken in; one it has keeps whichever
       *  was saved later, with any lock only the other holds added. Returns { added, updated, kept }. */
      take: function (records) {
        var o = read(), n = { added: 0, updated: 0, kept: 0 };
        migrate(records = Object.assign({}, records || {}));
        Object.keys(records).forEach(function (k) {
          var r = records[k];
          if (!r || typeof r !== 'object' || k.split('|').length !== 5) return;
          var have = o[k];
          if (!have) { o[k] = r; n.added++; return; }
          var newer = String(r.updated || '') > String(have.updated || ''), win = newer ? r : have, lose = newer ? have : r;
          var out = Object.assign({}, win);
          out.locked = Object.assign({}, lose.locked || {}, win.locked || {});
          if (!Object.keys(out.locked).length) delete out.locked;
          var same = JSON.stringify(out) === JSON.stringify(have);
          o[k] = out; if (same) n.kept++; else n.updated++;
        });
        write(o);
        return n;
      },
      /** BRING HERE: the record under `fromKey` laid over this combination's - its values and locks win, this one's round in progress stays
       *  for a test it has not locked; the one it came from stays where it is. */
      bring: function (fromKey, ctx) {
        var o = read(), src = o[fromKey], k = recordKey(ctx);
        if (!src || fromKey === k) return null;
        var to = o[k] || {}, out = Object.assign({}, to, src);
        out.locked = Object.assign({}, to.locked || {}, src.locked || {});
        var pr = Object.assign({}, to.progress || {}, src.progress || {});
        Object.keys(out.locked).forEach(function (c) { var t = out.locked[c] && out.locked[c].test; if (t) delete pr[t]; });
        out.progress = pr;
        out.verified = DIAL.every(function (d) { return out.locked[d.cat]; }) ? (to.verified || src.verified || new Date().toISOString()) : undefined;
        if (!out.verified) delete out.verified;
        delete out.movedFrom;
        out.broughtFrom = fromKey; out.updated = new Date().toISOString();
        o[k] = out; write(o);
        return out;
      },
      /** The spools a filament has records for on any printer (for the spool box's list). */
      spools: function (filament) {
        var seen = {};
        Object.keys(read()).forEach(function (k) { var p = k.split('|'); if (p[3] === filament && p[4]) seen[p[4]] = 1; });
        return Object.keys(seen).sort();
      }
    };
  }

  /** The row values a record puts on the card: { row id: value }, only for what it holds. The bed: the one locked for `plate` (the plate the
   *  card is set to when not given) - a record with beds a plate (bedByPlate) puts none for a plate it has none for, so the row keeps the
   *  filament's own for that plate; an older record's one bedTemp goes in on any plate. */
  function recordRows(rec, plate) {
    var out = {};
    if (!rec) return out;
    /* numbers, and the one word a record holds: the fuzzy skin's noise type (a select's value) */
    Object.keys(RECORD_ROWS).forEach(function (f) {
      if (rec[f] == null) return;
      if (f === 'ironPattern') { if (IRON_PATTERNS[rec[f]]) out[RECORD_ROWS[f]] = rec[f]; } else if (f === 'fuzzyNoise') { if (/^(classic|perlin|billow|ridgedmulti|voronoi)$/.test(rec[f])) out[RECORD_ROWS[f]] = rec[f]; } else if (isFinite(+rec[f])) out[RECORD_ROWS[f]] = +rec[f];
    });
    if (rec.bedByPlate) {
      var pl = plate !== undefined ? plate : curPlate(), b = pl ? rec.bedByPlate[pl] : null;
      if (b != null && isFinite(+b)) out[RECORD_ROWS.bedTemp] = +b; else delete out[RECORD_ROWS.bedTemp];
    }
    var ff = firstFlowFor(rec, plate !== undefined ? plate : curPlate());
    if (rec.firstFlowByPlate) { if (ff != null) out[RECORD_ROWS.firstFlow] = ff; else delete out[RECORD_ROWS.firstFlow]; }
    return out;
  }
  /* FIRST LAYER FLOW A PLATE: firstFlowByPlate { plate: % }, ANY_PLATE the one locked before plates were kept apart (for a plate with none of its own) */
  var ANY_PLATE = '*';
  /** The first layer flow a record has for `plate`: its own, else the one from before plates were kept apart, else (a record with no plates) firstFlow. */
  function firstFlowFor(rec, plate) {
    if (!rec) return null;
    if (!rec.firstFlowByPlate) return rec.firstFlow != null && isFinite(+rec.firstFlow) ? +rec.firstFlow : null;
    var v = plate && rec.firstFlowByPlate[plate] != null ? rec.firstFlowByPlate[plate] : rec.firstFlowByPlate[ANY_PLATE];
    return v != null && isFinite(+v) ? +v : null;
  }
  /** The plate the card is set to ('' outside the page). */
  function curPlate() { try { return rowVal('slice-set-plate') || ''; } catch (e) { return ''; } }
  /** A plate's name in words: "Cool Plate", "Textured PEI Plate" ... as Studio's, "Supertack" as Bambu sells it. */
  function plateWords(pl) { return pl ? String(pl).replace(/^Supertack Plate$/, 'Cool Plate SuperTack') : ''; }
  /** A record's locks for `plate`: the bed counts as locked only for a plate it was locked on (an older record's, with no plate, for any). */
  function lockedFor(rec, plate) {
    var lk = Object.assign({}, (rec && rec.locked) || {});
    if (lk.bed && rec.bedByPlate) {
      var b = rec.bedByPlate[plate];
      if (b == null) delete lk.bed;
      else {
        var ok = (rec.bedOkByPlate || {})[plate] || [];
        lk.bed = Object.assign({}, lk.bed, { value: b, label: b + ' °C', words: 'bed ' + b + ' °C on the ' + plateWords(plate) + (ok.length > 1 ? ' (good: ' + ok.join(', ') + ' °C)' : ''), plate: plate, good: ok });
      }
    }
    if (lk.first && rec.firstFlowByPlate) {
      var own = rec.firstFlowByPlate[plate] != null, f = firstFlowFor(rec, plate);
      if (f == null) delete lk.first;
      else lk.first = Object.assign({}, lk.first, { value: f, label: f + ' %', words: 'first layer flow ' + f + ' %' + (own ? ' on the ' + plateWords(plate) : ' (locked before plates were kept apart)'), plate: own ? plate : ANY_PLATE });
    }
    return lk;
  }

  var api = {
    TESTS: TESTS, QUICK: QUICK, ALL: ALL, choicesOf: choicesOf, lockedParams: lockedParams, isTestPiece: function (name) { return TEST_PIECE.test(String(name || '')); }, catOf: catOf, DIAL: DIAL, SYMPTOMS: SYMPTOMS, RECORD_ROWS: RECORD_ROWS, STORE_KEY: STORE_KEY,
    test: function (id) { return TEST_BY_ID[id] || null; },
    studioPresets: function (all, labels) { return studioPresets(all, labels); },
    strokeOutline: strokeOutline, faceTagFlat: faceTagFlat, STROKE: STROKE, STROKE_W: STROKE_W, coolingStacks: coolingStacks, COOL: COOL, tileAt: tileAt, TILE: TILE, supportC: supportC, SUPC: SUPC, supportPlan: supportPlan, SUPTEST: SUPTEST, coneLayout: coneLayout, coneSets: coneSets, coneSet: coneSet, CONESET: CONESET, RETCONE: RETCONE, rangeWords: rangeWords, tempLimits: tempLimits, CLARITY: CLARITY, HOTEND_MAX: HOTEND_MAX, rangeOf: rangeOf, stopOf: stopOf, MAXFLOW_WALL: MAXFLOW_WALL, maxflowTop: maxflowTop, maxflowGeom: maxflowGeom, PALINE: PALINE, PA_TOWER: PA_TOWER, COOL_PLATES: COOL_PLATES, firstFlowFor: firstFlowFor, ANY_PLATE: ANY_PLATE, plateRange: plateRange, plateRangeWords: plateRangeWords, paWall: paWall, layersOf: layersOf, stadiumRing: stadiumRing, pathRing: pathRing, horseshoeLine: horseshoeLine, turnSoup: turnSoup, box: box, pin: pin, ring: ring, cup: cup, stampedTab: stampedTab, STAMP: STAMP, dotTab: dotTab, DOTS: DOTS, prismX: prismX, prismY: prismY, prismZ: prismZ, ringZ: ringZ, coneZ: coneZ, tortureSoup: tortureSoup, TORTURE: TORTURE, wallBlock: wallBlock, shellSoups: shellSoups, solidify: solidify, tempTower: tempTower, glyphs: glyphs, tagged: tagged, faceTag: faceTag, tagPx: tagPx, tallied: tallied,
    recordKey: recordKey, migrate: migrate, spoolFilament: spoolFilament, recordWords: recordWords, recordRows: recordRows, lockedFor: lockedFor, plateWords: plateWords, coolingWords: coolingWords, advice: advice, makeStore: makeStore
  };


  // ===========================================================================
  // The card: Calibrate, the Print card's second mode (#print-mode-cal, #cal-panel)
  // ===========================================================================
  //
  // The owner (2026-12-01): "move this to the top of the print card as its own toggle ... right there when you enter the card so it doesn't
  // get mixed into the print controls", and a beginner's way in: pick the filament, a few short prints, then "What's wrong?". The card has
  // two modes, Print and Calibrate (the switch at its top, remembered). In Calibrate the print rows are hidden; the printer, its nozzle and
  // the Slice / Preview / Export rows stay (.cal-keep), since a test is sliced and sent like any plate.

  if (typeof document === 'undefined' || !document.getElementById) return api;

  var $ = function (id) { return document.getElementById(id); };
  var storage = null;
  try { storage = root.localStorage; } catch (e) { storage = null; }
  var store = makeStore(storage);
  var MAT_KEY = 'nso.calibration.nozzle', SPOOL_KEY = 'nso.calibration.spool', MODE_KEY = 'nso.print.mode', TAGS_KEY = 'nso.calibration.tags', BRIM_KEY = 'nso.calibration.brim';
  /* a filament's tags: as set for it (Calibrate > Tags), else stamped for a clear one (its name says clear, transparent or translucent) */
  function tagStyleFor(fil, label) {
    var t = prefs(TAGS_KEY)[fil];
    return t === 'stamped' || t === 'raised' ? t : /clear|transparent|translucent/i.test(String(label || '') + ' ' + String(fil || '')) ? 'stamped' : 'raised';
  }
  var C = { symptom: '', mode: 'print' };
  /* a piece this section put on the plate: taken off when the next test goes on (one Undo each puts them back) */

  function prefs(key) {
    var o;
    try { var t = storage && storage.getItem(key); o = t ? JSON.parse(t) : {}; o = o && typeof o === 'object' ? o : {}; } catch (e) { return {}; }
    /* Profile (PLA)'s spool moves (to the filament it names, else Basic); and once (the flag), a spool an earlier move put on Basic that names
       another filament goes on to it - one named on Basic afterwards is the owner's and stays */
    if (key === SPOOL_KEY) {
      var changed = false, first = !o._spoolsMoved;
      [OLD_PLA, NEW_PLA].forEach(function (f) {
        if (o[f] == null || (f === NEW_PLA && !first)) return;
        var t = spoolFilament(o[f]);
        if (t === f) return;
        if (o[t] == null) o[t] = o[f];
        delete o[f]; changed = true;
      });
      if (first) { o._spoolsMoved = 1; changed = true; }
      if (changed) { try { if (storage) storage.setItem(key, JSON.stringify(o)); } catch (e) { /* private window */ } }
    }
    return o;
  }
  function savePref(key, field, value) { var o = prefs(key); o[field] = value; try { if (storage) storage.setItem(key, JSON.stringify(o)); } catch (e) { /* private window */ } }
  function safe(fn) { try { return fn(); } catch (e) { return null; } }
  /* THE PROFILE'S NUMBER OVER EVERY TEST (the owner, 2026-12-20, after the Waves fields showed theirs: "Apply this to all of the calibrate
     tests"): what the setting a test dials in is now - the card's row, else the filament's, else the profile's - in the test's own words
     (its base test's, so Clarity reads as the flow ratio it changes), a reference to set Start and Stop round. The Waves test shows its
     own in its fields' placeholders; a test with nothing to lock (the stair, the torture test) shows none. */
  var NOW_DEFAULT = { pa: function (ctx) { return ctx.paDefault; }, topFlow: 1, firstFlow: 100 };
  var NOW_KEEP = { bedPlate: 1, firstPlate: 1, smallPerimR: 1, fanOff: 0 };
  function nowWords(t, ctx) {
    if (!t.result || !t.resultWords || t.noPick || (t.fields && t.fields.some(function (f) { return f.prof; }))) return null;
    var p = safe(function () { return t.params(ctx); }) || {};
    var probe = safe(function () { return t.result(ctx, num(p.start, num(p.value, 1)), p); });
    if (!probe) return null;
    var r = {}, gap = false;
    Object.keys(probe).forEach(function (k) {
      if (NOW_KEEP[k]) { r[k] = probe[k]; return; }
      var v = ctx.rows ? ctx.rows[k] : null;
      if (v == null || v === '') v = ctx.base ? ctx.base[k] : null;
      if (v == null || v === '') { var d = NOW_DEFAULT[k]; v = typeof d === 'function' ? d(ctx) : d; }
      if (v == null || v === '') gap = true;
      r[k] = typeof v === 'string' && v.trim() !== '' && isFinite(+v) ? +v : v;
    });
    /* no fan cap: the filament's own fan, as high as it swings */
    if (gap && 'fanMax' in probe && r.fanMax == null) {
      var c = ctx.cooling || {}, hi = Math.max(num(c.fan_max_speed, 0), String(c.enable_overhang_bridge_fan) !== '0' ? num(c.overhang_fan_speed, 0) : 0);
      return 'no fan cap - the filament\'s fan, up to ' + hi + ' %';
    }
    if (gap) return null;
    var words = (t.base && TEST_BY_ID[t.base] && TEST_BY_ID[t.base].resultWords) || t.resultWords;
    var w = safe(function () { return words(r); });
    /* fuzzy skin off on the card: its numbers are what it would be with it on */
    if (w && t.id === 'fuzzy' && ctx.rows && (ctx.rows.fuzzy == null || ctx.rows.fuzzy === 'none')) w = 'fuzzy skin off (' + w.replace(/^fuzzy skin /, '') + ' when on)';
    return w;
  }

  function P() { return root.NSO_Print || null; }
  function st() { return typeof state !== 'undefined' && state ? state : null; }   // eslint-disable-line no-undef
  function printerId() { var s = st(); return s ? s.plate : null; }
  function rowVal(id) { var el = $(id); return el ? el.value : ''; }
  function config() { var pr = P(); return pr && pr.card && typeof pr.card.config === 'function' ? pr.card.config() : null; }

  /** The calibration context: what the card is set to now. */
  function context() {
    var pr = P(), cfg = config(), fil = rowVal('slice-set-filament') || NEW_PLA, printer = printerId();
    var mat = prefs(MAT_KEY)[printer || '-'] || 'stainless';
    /* the spool saved for THIS filament (the panel's box saves it on every change): the box itself still shows the filament picked before
       while the Print side, on a filament change, asks for its record first - the owner's stars (2026-12-02) sliced at Bambu PLA Glow's own
       220 C, 0.98 and 100 % first layer, their dialed-in 225 C, 0.96 and 110 % not found under a blank spool */
    var spool = prefs(SPOOL_KEY)[fil] || '';
    var base = pr && cfg ? safe(function () { return pr.filamentBase(cfg, fil); }) : null;
    var settings = pr && pr.card && typeof pr.card.settings === 'function' ? pr.card.settings() : null;
    var ex = pr && cfg && settings && pr.plannerExtras ? safe(function () { return pr.plannerExtras(cfg, Object.assign({}, settings, { fanMax: null })); }) : null;
    var raw = function (k) { var v = cfg ? cfg[k] : null; return Array.isArray(v) ? v[0] : v; };
    var closeFirst = num(raw('close_fan_the_first_x_layers'), 1);
    if (pr && cfg && fil !== 'profile') { var fk = pr.filamentKeys(cfg, fil); if (fk.close_fan_the_first_x_layers != null) closeFirst = num(fk.close_fan_the_first_x_layers, closeFirst); }
    var prof = pr && printer ? pr.profileFor(printer) : null;
    return {
      printer: printer, printerLabel: prof ? prof.short : printer || 'no printer', bedMm: printer === 'p1s' ? 256 : 180,
      firstLayerMm: num(raw('initial_layer_print_height'), 0.2),
      layerMm: num(settings && settings.layer, num(raw('layer_height'), 0.2)), wallMm: num(raw('outer_wall_line_width'), 0.42), maxLayerMm: num(raw('max_layer_height'), 0),
      /* the profile's own speeds and wall loops (the Waves test's placeholders: OWN) */
      paDefault: (function () { var fk = pr && cfg && fil !== 'profile' ? safe(function () { return pr.filamentKeys(cfg, fil); }) : null; var v = fk && fk.pressure_advance != null ? fk.pressure_advance : raw('pressure_advance'); v = Array.isArray(v) ? v[0] : v; return v == null || v === '' ? null : num(v, null); })(),
      solidSpeed: num(raw('internal_solid_infill_speed'), 0) || null, outerWallSpeed: num(raw('outer_wall_speed'), 0) || null, wallLoops: num(raw('wall_loops'), NaN),
      maxXY: Math.min(num(raw('machine_max_speed_x'), 500), num(raw('machine_max_speed_y'), 500)), perAxis: String(raw('printer_structure') || '') === 'i3',
      /* the walls' own line and acceleration (the wall speed towers' reach) */
      innerWallMm: num(raw('inner_wall_line_width'), 0) > 0 ? num(raw('inner_wall_line_width'), 0.45) : num(raw('line_width'), 0.42),
      /* (0: Studio's 'the default acceleration') */
      outerAccel: num(raw('outer_wall_acceleration'), 0) > 0 ? num(raw('outer_wall_acceleration'), 0) : num(raw('default_acceleration'), 0),
      innerAccel: num(raw('inner_wall_acceleration'), 0) > 0 ? num(raw('inner_wall_acceleration'), 0) : num(raw('default_acceleration'), 0),
      nozzle: num(rowVal('slice-set-nozzle'), 0.4), nozzleMaterial: mat, filament: fil, plateType: rowVal('slice-set-plate') || '',
      filamentLabel: pr && pr.FILAMENTS[fil] ? pr.FILAMENTS[fil].label : fil, spool: spool,
      filamentType: pr && pr.filamentType ? safe(function () { return pr.filamentType(fil); }) : null,
      tagStyle: tagStyleFor(fil, pr && pr.FILAMENTS[fil] ? pr.FILAMENTS[fil].label : fil),
      base: base, rows: settings, cooling: ex ? ex.cooling : null, closeFirst: closeFirst
    };
  }
  function who(ctx) {
    return ctx.printerLabel + ', ' + ctx.nozzle + ' mm ' + (ctx.nozzleMaterial === 'hardened' ? 'hardened steel' : 'stainless') + ', ' + ctx.filamentLabel + (ctx.spool ? ' (' + ctx.spool + ')' : '');
  }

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
  var ROW_OF = { bridgeSpeed: 'slice-set-bridge-speed', ifaceAngle: 'slice-set-iface-angle', shrink: 'slice-set-shrink', supStyle: 'sup-style', supRest: 'sup-rest', supIndep: 'slice-set-sup-indep', supExactGap: 'slice-set-sup-exact', supZOverXy: 'slice-set-sup-zover',
                 nozzleTemp: 'slice-set-nozzle-temp', tempStep: 'slice-set-temp-step', tempBand: 'slice-set-temp-band', flowTest: 'slice-set-flow-test',
                 paTest: 'slice-set-pa-test', fanTest: 'slice-set-fan-test', outerSpeedTest: 'slice-set-outer-speed-test', innerSpeedTest: 'slice-set-inner-speed-test',
                 /* the retraction tests' bands (the owner, 2026-12-10: never wired - the pillars printed at one length, the filament's, in every band) */
                 retractTest: 'slice-set-retract-test', retractLen: 'slice-set-retract-len', pa: 'slice-set-pa',
                 /* the max flow tests' own layer and line (maxflowGeom) */
                 layer: 'slice-set-layer', lwOuter: 'slice-set-lw-outer',
                 /* the clarity blocks' glass print */
                 density: 'slice-set-density', sparsePattern: 'slice-set-pattern', walls: 'slice-set-walls', speedPct: 'slice-set-speed-pct', fanMax: 'slice-set-fan-max', fanOff: 'slice-set-fan-off', coolWait: 'slice-set-cool-wait', bedTemp: 'slice-set-bed-temp',
                 /* the wave tests' rows */
                 waveOverhangs: 'slice-set-wave', waveBridges: 'slice-set-wave-bridges', waveCap: 'slice-set-wave-cap', waveOutline: 'slice-set-wave-outline', waveTie: 'slice-set-wave-tie', waveLinks: 'slice-set-wave-links', timelapse: 'slice-set-timelapse',
                 waveSpeedStep: 'slice-set-wave-speed-step', waveSpeed: 'slice-set-wave-speed', waveAccel: 'slice-set-wave-accel', waveFan: 'slice-set-wave-fan',
                 waveSpacing: 'slice-set-wave-spacing', waveFlow: 'slice-set-wave-flow', waveTemp: 'slice-set-wave-temp', waveTurnLen: 'slice-set-wave-turn-len', waveTurnSpeed: 'slice-set-wave-turn-speed', waveCoast: 'slice-set-wave-coast',
                 npAngle: 'slice-set-np-angle', waveFloorLayers: 'slice-set-wave-floor', waveFloorSpeed: 'slice-set-wave-floor-speed', waveFloorWallSpeed: 'slice-set-wave-floor-wall', waveFloorFan: 'slice-set-wave-floor-fan',
                 waveFloorFillFirst: 'slice-set-wave-floor-first', waveFloorWalls: 'slice-set-wave-floor-walls', waveFloorAlong: 'slice-set-wave-floor-along',
                 waveFloorDash: 'slice-set-wave-floor-dash', waveFloorGap: 'slice-set-wave-floor-gap',
                 waveCapDepth: 'slice-set-wave-cap-depth', waveCapSpeed: 'slice-set-wave-cap-speed', waveBuildUp: 'slice-set-wave-build-up', waveBuildStep: 'slice-set-wave-build-step', waveBuildBack: 'slice-set-wave-build-back', waveBuildLead: 'slice-set-wave-build-lead', waveBuildLayers: 'slice-set-wave-build-layers', waveBuildPhase: 'slice-set-wave-build-phase', waveBuildTopLines: 'slice-set-wave-build-top-lines', waveEase: 'slice-set-wave-ease', waveEaseSpeed: 'slice-set-wave-ease-speed', waveEaseTo: 'slice-set-wave-ease-to', waveFloorPattern: 'slice-set-wave-floor-pattern', waveFloorPatterns: 'slice-set-wave-floor-patterns', waveFloorPatternSize: 'slice-set-wave-floor-pattern-size' };
  /** The rows the tests set, back as they were before the first of them (C.testRowsWere) - only `test`'s own (its plan's rows, not the
   *  test rows Lock turns off itself) when given - and forgotten. */
  function restoreHeld(test) {
    var held = C.testRowsWere || {}, only = null;
    if (test) { try { only = Object.keys(test.plan(context(), plateParams(test, context())).rows || {}).map(function (k) { return ROW_OF[k]; }); } catch (e) { only = []; } }
    Object.keys(held).forEach(function (id) {
      if (only && only.indexOf(id) < 0) return;
      if (only && Object.keys(TEST_ROWS).some(function (k) { return ROW_OF[k] === id; })) return;
      setRow(id, held[id]); delete held[id];
    });
  }
  function applyRows(rows) { Object.keys(rows).forEach(function (id) { setRow(id, rows[id]); }); }

  /** The test's own numbers: a full test's boxes (else its defaults for this filament); a quick test has none to change. */
  function paramsOf(test, ctx) {
    var d = test.params(ctx);
    if (test.group === 'quick' && !test.ranged) return d;
    if (test.fields) {
      var out = Object.assign({}, d);
      test.fields.forEach(function (f) {
        var el = $('cal-' + test.id + '-' + f.k);
        if (el && f.bool) { out[f.k] = el.checked ? 1 : 0; return; }
        if (el && f.str) { if (el.value) out[f.k] = el.value; return; }
        if (el && f.text) { out[f.k] = el.value; return; }
        var v = el ? parseFloat(el.value) : NaN; if (isFinite(v)) out[f.k] = v; else if (el && f.prof && el.value.trim() === '') out[f.k] = f.own;
      });
      var shf = $('cal-' + test.id + '-shape');
      if (shf && shf.value) out.shape = shf.value;
      return out;
    }
    var g = function (k, dv) { var el = $('cal-' + test.id + '-' + k); var v = el ? parseFloat(el.value) : NaN; return isFinite(v) ? v : dv; };
    var sh = $('cal-' + test.id + '-shape');
    var ex = {};
    (test.sel || []).forEach(function (k) { var el = $('cal-' + test.id + '-' + k); ex[k] = el && el.value ? el.value : d[k]; });      /* ...and its own drop-downs */
    (test.extra || []).forEach(function (k) { var v = g(k, d[k]); if (v != null && isFinite(v)) ex[k] = v; });      /* a test's own fields beside Start / Stop (the clarity blocks' Walls and Speed) */
    return Object.assign({}, d, rangeOf(g('start', d.start), g('step', d.step), g('stop', stopOf(d))), ex, sh && sh.value ? { shape: sh.value } : {});
  }

  /* START / STOP / STEP (the owner, 2026-12-08: "only thing I'd change, is a stop point. Start/Stop/Step should suffice. Not really sure what
     bands does"): the card asks where a test ends, not how many bands; the bands are as many as fit from Start to Stop a Step apart (Stop
     below Start steps down; the Step's sign is Stop's side of Start, whatever was typed), 2 to 30 */
  function decimalsOf(x) { var m = /\.(\d+)/.exec(String(x)); return m ? Math.min(4, m[1].length) : 0; }
  function stopOf(p) { return round(p.start + (p.bands - 1) * p.step, Math.max(decimalsOf(p.start), decimalsOf(p.step))); }
  function rangeOf(start, step, stop) {
    var mag = Math.abs(step) || 1, dir = stop < start ? -1 : 1;
    var n = Math.floor(Math.abs(stop - start) / mag + 1e-6) + 1;
    return { start: start, step: round(dir * mag, decimalsOf(mag) + 1), bands: Math.max(2, Math.min(30, n)) };
  }

  /** The earlier test pieces off the plate (each its own Undo), so a test prints alone. How many went. */
  function takeOffTests() {
    var s = st();
    if (!s || typeof deleteSelectedPlaced !== 'function') return 0;   // eslint-disable-line no-undef
    var n = 0;
    for (var i = s.placed.length - 1; i >= 0; i--) {
      var p = s.placed[i], m = p && s.models.find(function (x) { return x && x.id === p.sourceId; });
      if (!TEST_PIECE.test((m && m.name) || (p && p.name) || '')) continue;
      s.multiSel = null; s.selectedIndex = i;
      deleteSelectedPlaced();   // eslint-disable-line no-undef
      n++;
    }
    return n;
  }

  /** What is kept of a test's rounds for this combination: { round, params } of the plate it last put down, or null. */
  function progressOf(ctx, test) { var rec = store.get(ctx); return rec && rec.progress && rec.progress[test.id] ? rec.progress[test.id] : null; }
  function keepProgress(ctx, test, value) {
    var rec = store.get(ctx) || {}, pr = Object.assign({}, rec.progress || {});
    if (value) pr[test.id] = value; else delete pr[test.id];
    store.put(ctx, { progress: pr });
  }
  /** The plate a test's picks are read from: the round on the plate (kept), else what Put on plate would put down now. */
  function plateParams(test, ctx) { var pg = progressOf(ctx, test); return pg && pg.params ? pg.params : paramsOf(test, ctx); }

  /**
   * The test's model onto the plate, as one Undo, and its rows set. `params` and `round`: a plate other than the boxes' (the locked value alone); none, round 1 from
   * the test's own numbers. The round is kept with the combination, so the picks after the print are read off the plate that was printed.
   */
  function putOnPlate(test, params, round) {
    var ctx = context(), s = st();
    if (!ctx.printer || !P() || !P().profileFor(ctx.printer)) { say('Pick an A1 mini or P1S plate first: the tests are sliced for its printer.', true); return Promise.resolve({ ok: false }); }
    if (typeof THREE === 'undefined' || typeof addModelFromZUpGeometry !== 'function' || !s) { say('The tests need the viewport.', true); return Promise.resolve({ ok: false }); }   // eslint-disable-line no-undef
    var p = params || paramsOf(test, ctx), shapeEl = $('cal-' + test.id + '-shape');
    if (shapeEl && shapeEl.value && !p.shape) p = Object.assign({}, p, { shape: shapeEl.value });   /* (a plate given by params keeps the shape picked) */
    var plan = test.plan(ctx, p);
    /* PUT ON PLATE NEVER CHANGES THE TEST'S OWN BOXES (the owner, 2026-12-31, the nozzle temperature test greyed after one press - "Clicked
       put on plate once, and that is all"): a box holding a value the card did not know was typed (the browser puts a form's values back
       after a reload) built the plate, and the card then filled it with its default again - the box at 250, the plate at 265. The boxes as
       they were when the plate was built are put back after it, and kept as typed */
    var boxesWere = boxesOf(test).map(function (el) { return { el: el, v: el.type === 'checkbox' ? el.checked : el.value }; });
    var keepBoxes = function () {
      boxesWere.forEach(function (b) {
        if (b.el.type === 'checkbox') { if (b.el.checked !== b.v) { b.el.checked = b.v; b.el.dataset.touched = '1'; } }
        else if (b.el.value !== b.v) { b.el.value = b.v; b.el.dataset.touched = '1'; }
      });
      C.plateTest = { id: test.id, sig: inputSig(test) };     /* (whose Slice button may turn to Preview: syncSliceButtons) */
      syncSliceButtons();
    };
    if (plan.refused) { say(plan.refused, true); return Promise.resolve({ ok: false, reason: plan.refused }); }
    if (C.placing) return Promise.resolve({ ok: false, reason: 'busy' });
    /* each model merged into one solid first (solidify: the app's boolean kernel), so the plate, the mesh checker and the supports card see a
       clean part - not boxes pressed together */
    C.placing = true;
    say('Building the ' + test.title.toLowerCase() + ' test\u2026', false);
    return Promise.all(plan.pieces.map(function (pc) { return solidify(pc.soup, root.NSO_CSG); })).then(function (solids) {
      C.placing = false;
      solids.forEach(function (sd, i) { plan.pieces[i] = Object.assign({}, plan.pieces[i], { soup: turnSoup(sd.soup, plan.pieces[i].turn) }); });
      var unmerged = solids.filter(function (sd) { return !sd.merged && sd.reason; }).length;
      var r = place(test, ctx, s, p, plan, round);
      if (r.ok && !params) keepBoxes(); else if (r.ok) { C.plateTest = { id: test.id, sig: inputSig(test) }; syncSliceButtons(); }
      if (r.ok && unmerged) say(r.said + ' (The boolean kernel was not available, so ' + unmerged + ' piece' + (unmerged === 1 ? ' is' : 's are') + ' still built of touching parts: it slices the same.)', false);
      return r;
    }, function (err) { C.placing = false; say('The test could not be built: ' + (err && err.message || err), true); return { ok: false }; });
  }
  function place(test, ctx, s, p, plan, round) {
    var gone = takeOffTests(), others = s.placed.length;
    var ids = [], editBefore = s.editId, cutBefore = s.cutT;
    plan.pieces.forEach(function (pc) {
      var g = new THREE.BufferGeometry();   // eslint-disable-line no-undef
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pc.soup), 3));   // eslint-disable-line no-undef
      var id = addModelFromZUpGeometry(pc.name, g, { keepSelection: true, silent: true });   // eslint-disable-line no-undef
      if (id == null) return;
      var made = s.models.find(function (x) { return x && x.id === id; });
      if (made && pc.printOver) made.nsoPrintOver = Object.assign({}, pc.printOver);      /* the piece's own settings (a cooling tile's fan) */
      /* the plate's display frame is Y up: a piece's plate Y is the display's -Z */
      var ent = made && typeof placeModelMovable === 'function' ? placeModelMovable(made, pc.at[0], -pc.at[1]) : null;   // eslint-disable-line no-undef
      /* a piece that stands off the bed (a fuzzy tile in its window): held pc.lift over the bed, as the bridge holds a piece (liftY) */
      if (ent && pc.lift > 0 && typeof settlePlacedOnBed === 'function') { ent.liftY = pc.lift; settlePlacedOnBed(ent); }   // eslint-disable-line no-undef
      ids.push(id);
    });
    if (!ids.length) { say('The test piece came out empty - nothing added.', true); return { ok: false, said: '' }; }
    if (typeof pushUndo === 'function') pushUndo({ type: 'addModels', ids: ids, editId: editBefore, cutT: cutBefore });   // eslint-disable-line no-undef
    ['renderModelList', 'updateOptimizeButton', 'updateEditSize', 'updateAdjustUI'].forEach(function (f) { if (typeof root[f] === 'function') safe(root[f]); });
    /* WHAT AN EARLIER TEST LEFT (the owner, 2026-12-09: "locked settings might not be holding through other tests ... variance in top and
       bottom layer thickness / bonding through different tests"): a test's rows stayed on the card after it - the temperature tower's
       nozzle temperature, the bed pad's bed temperature, the PA tower's emptied K, the waves' rows - and the next test printed with them.
       Before this test's rows: every row an earlier test set goes back as it was before the first one touched it, the combination's
       locked values over them, then this test's own */
    var held = C.testRowsWere || (C.testRowsWere = {});
    Object.keys(held).forEach(function (id) { setRow(id, held[id]); });
    var recNow = store.get(ctx);
    if (recNow) applyRows(recordRows(recNow));
    /* one test at a time: the other tests' rows off, this one's on; no supports (the bridges are the test) */
    Object.keys(plan.rows).forEach(function (k) {
      var id = ROW_OF[k];
      if (!id) return;
      if (!Object.prototype.hasOwnProperty.call(held, id)) { var el = $(id); held[id] = el ? (el.type === 'checkbox' ? el.checked : el.value) : ''; }
      setRow(id, plan.rows[k]);
    });
    /* (supports off for every test but the support tests: plan.supports) */
    setRow('sup-on', !!plan.supports);
    if (plan.supports && root.NSO_SUPPORTS_CARD && root.NSO_SUPPORTS_CARD.mode) safe(function () { root.NSO_SUPPORTS_CARD.mode('auto'); });
    /* (a test with settings of its own - the Waves test: straight to the slicer while its piece is on the plate; any other test: none) */
    if (root.NSO_Print && root.NSO_Print.card && root.NSO_Print.card.setTestOverride) root.NSO_Print.card.setTestOverride(plan.direct ? { ids: ids, settings: plan.direct } : null);
    /* THE BRIM (the owner, 2026-12-07: the max flow track popped off the P1S plate twice): Calibrate's Brim - On puts one round every test
       piece, Off none, Auto the test's own (the max flow track's thin wall always, every other the Print card's brim as it is) */
    /* ...and the max flow track's both sides: one line has nothing else to hold it (the owner's A1 mini, 2026-12-08: "it's one-sided") */
    /* ...and ONLY ON WHAT STANDS (the owner, 2026-12-08: "Auto brim is putting a brim on first layer bed temp slices ... only going on standing
       items"): a test that is flat, or whose foot is what it reads (the bed pad, the first layer squares, the flow squares, the tiles, the
       elephant foot blocks), says 'none' and gets none even with Brim On; Auto is the slicer's own auto brim - a part tall for its foot (height
       over the square root of its first layer's area, 2 or more: a tower, a spike), never a pad - not whatever brim the last test left on the
       card (the max flow track's both-sides brim stayed on for the bed pad) */
    var bp = prefs(BRIM_KEY)[ctx.printer || '-'] || 'auto', tb = typeof test.brim === 'function' ? test.brim(p) : test.brim;
    var want = tb === 'none' ? 'none' : bp === 'on' ? (tb === 'both' ? 'both' : 'outer') : bp === 'off' ? 'none' : tb || 'auto';
    setRow('slice-set-brim', want);
    var r = round || 1;
    var hist = null;
    if (test.history) {
      var was = progressOf(ctx, test), key = JSON.stringify(p);
      hist = ((was && was.history) || []).filter(function (h) { return JSON.stringify(h) !== key; }).concat([p]).slice(-12);
    }
    /* (the locked value's own print: not a round - the test's rounds, its ticks and its plate stay as they were) */
    if (!p.lockedOnly) {
      /* the plate and the flow ratio it prints with: what Lock saves against, whatever the card says by then */
      var was0 = { plate: ctx.plateType, ratio: curr(context(), 'flowRatio', 1) };
      keepProgress(ctx, test, Object.assign(hist ? { round: 1, params: p, history: hist, at: new Date().toISOString() } : { round: r, params: p, at: new Date().toISOString() }, was0));
    }
    render();
    var said = (p.lockedOnly ? 'The locked value on the plate, for a last look: ' : r > 1 ? 'Round ' + r + ' on the plate: ' : 'On the plate: ') + plan.words + (gone ? ' The earlier test piece' + (gone === 1 ? ' was' : 's were') + ' taken off (Undo puts ' + (gone === 1 ? 'it' : 'them') + ' back).' : '') +
        (others ? ' The plate also has ' + others + ' other piece' + (others === 1 ? '' : 's') + ': ' + (others === 1 ? 'it prints' : 'they print') + ' with these settings too.' : '') +
        (test.measure ? ' Press Slice beside it and print it. Then measure it, type the two lengths under it and Lock.' : test.noPick || test.historyOff || p.lockedOnly ? ' Press Slice beside it and print it.' : test.history ? ' Press Slice beside it and print it. Change a value and print again, then tick the best print and Lock it.'
          : ' Press Slice beside it and print it. Then tick the one that printed best and Lock it.');
    say(said, false);
    return { ok: true, ids: ids, plan: plan, round: r, said: said };
  }

  /** The layers (1 the first, as the printer and Studio count them) a band from z0 to z1 prints on: "a-b". */
  function layersOf(ctx) {
    var f = num(ctx.firstLayerMm, 0.2), h = num(ctx.layerMm, 0.2);
    var first = function (z) { return z < f - 1e-6 ? 1 : Math.floor((z - f) / h + 1e-6) + 2; };
    var last = function (z) { return z < f - 1e-6 ? 1 : Math.floor((z - f) / h + 1e-6) + 1; };
    return function (z0, z1) { return first(z0) + '-' + last(z1); };
  }
  function showBands(test, plan, ctx) {
    var el = $('cal-' + test.id + '-bands-list');
    if (!el) return;
    var withZ = plan.bands.filter(function (b) { return b.fromZ != null; });
    /* BY LAYER (the owner, 2026-12-08, max flow: "the layer reading will be sufficient, and accurate"): the printer's screen and Studio's
       slider count layers, so a test read that way lists its bands as the layers they print on */
    var lay = plan.byLayer && ctx ? layersOf(plan.layerMm ? Object.assign({}, ctx, { layerMm: plan.layerMm }) : ctx) : null;
    el.textContent = withZ.length ? withZ.map(function (b) { return (lay ? 'layers ' + lay(b.fromZ, b.toZ) : b.fromZ + '-' + b.toZ + ' mm') + ': ' + b.label; }).join(' · ') : '';
    el.hidden = !withZ.length;
  }

  /** The bands to tick: every square or band of the plate (the round on it, else what Put on plate would put down), as it is tagged. */
  function fillPick(test, ctx) {
    var el = $('cal-' + test.id + '-pick');
    if (!el) return;
    var p = plateParams(test, ctx), list = choicesOf(test, ctx, p), was = picks(test).map(String);
    /* THE WINNER STAYS TICKED (the owner, 2026-12-04: "for ease of visual reading while scanning down the card"): a locked test, with no new
       round on the plate, shows its winner ticked - fixed, marked, and not one of the picks Lock reads */
    var rec = store.get(ctx), lk = lockedFor(rec, ctx.plateType)[catOf(test)], won = lk && !progressOf(ctx, test) ? String(lk.value) : null;
    if (won != null && !list.some(function (c) { return String(c.value) === won; })) list = [{ value: lk.value, label: lk.label || won }].concat(list);
    /* (the bed's good ones on this plate, every one marked) */
    var goodSet = lk && lk.good && lk.good.length ? lk.good.map(String) : null;
    el.innerHTML = '';
    list.forEach(function (c) {
      var lab = document.createElement('label'), box = document.createElement('input');
      lab.className = 'cal-chip';
      box.type = 'checkbox'; box.value = String(c.value); box.checked = was.indexOf(String(c.value)) >= 0;
      if (won != null && (String(c.value) === won || (goodSet && goodSet.indexOf(String(c.value)) >= 0 && !progressOf(ctx, test)))) {
        box.checked = true; box.disabled = true; box.dataset.winner = '1';
        lab.classList.add('is-winner'); lab.title = 'Locked: the winner. Put on plate starts a new round.';
      }
      box.addEventListener('change', function () { pickButtons(test); });
      lab.appendChild(box); lab.appendChild(document.createTextNode(' ' + c.label));
      el.appendChild(lab);
    });
    showBands(test, test.plan(ctx, p), ctx);
    pickButtons(test);
  }
  function picks(test) {
    var el = $('cal-' + test.id + '-pick');
    return el ? Array.prototype.filter.call(el.querySelectorAll('input[type=checkbox]'), function (b) { return b.checked && !b.dataset.winner; }).map(function (b) { return b.value; }) : [];
  }
  /** Lock: exactly one ticked (the bed, which keeps every good one: one or more). */
  function pickButtons(test) {
    var n = picks(test), lb = $('cal-' + test.id + '-lock');
    var ctx = context();
    if (lb) lb.disabled = test.multiLock ? !n.length : n.length !== 1;
    var nx = $('cal-' + test.id + '-next');
    if (!nx) return;
    if (test.multiLock && n.length) {
      var had0 = ((store.get(ctx) || {}).bedOkByPlate || {})[ctx.plateType] || [];
      var sv = had0.concat(n.map(Number)).filter(function (x, i, a) { return a.indexOf(x) === i; }).sort(function (a, b) { return a - b; });
      nx.textContent = sv.length === 1 ? 'Lock keeps it as good on the ' + plateWords(ctx.plateType) + '. Tick more that worked to keep them all.'
        : 'Lock keeps ' + sv.join(', ') + ' °C as good on the ' + plateWords(ctx.plateType) + '; the middle, ' + sv[Math.floor((sv.length - 1) / 2)] + ' °C, goes in the Bed row - the buttons under it switch to another.';
      nx.hidden = false;
      return;
    }
    nx.textContent = !test.multiLock && n.length > 1 ? 'Tick one alone to lock it. For a closer look between two, put a new plate on with them as Start and Stop and a smaller Step.' : '';
    nx.hidden = !nx.textContent;
  }

  /* PRINT THE LOCKED VALUE ALONE (the owner, 2026-12-24: "a way to reprint a locked setting. That's one aspect missing from all of the
     tests. A final check on just the locked value"): the test's own piece at the one value its lock holds - or, for a test that cannot
     print fewer than two, the smallest plate it prints with the locked value on it. The lock, the round and the card's boxes stay. */
  function lockedParams(test, ctx, v, base0) {
    var base = base0 || paramsOf(test, ctx), st0 = Math.abs(num(base.step, 1)) || 1, best = null;
    var tries = [{ values: [v] }, { value: v }, { start: v, step: st0, bands: 1, values: null }, { start: v, step: st0, bands: 2, values: null }, { start: v - st0, step: st0, bands: 2, values: null },
                 { start: v - st0, step: st0, bands: 3, values: null }];
    tries.forEach(function (t) {
      var p = Object.assign({}, base, t, { lockedOnly: true }), pl;
      if (p.values == null) delete p.values;
      try { pl = test.plan(ctx, p); } catch (e) { return; }
      if (!pl || pl.refused || !pl.pieces || !pl.pieces.length) return;
      var bands = (pl.bands || []).map(function (b) { return +b.value; });
      /* (a test whose bands are not its values - the Waves test's one print: its plan as the lock's own print has it) */
      var has = bands.some(function (b) { return Math.abs(b - v) < 1e-6; });
      if (!has) return;
      if (!best || bands.length < best.n) best = { params: p, n: bands.length };
    });
    return best;
  }
  function printLocked(test) {
    var ctx = context(), rec = store.get(ctx) || {}, lk = (rec.locked || {})[catOf(test)];
    if (!lk) { say('Nothing is locked for this test yet.', true); return Promise.resolve({ ok: false, reason: 'not locked' }); }
    var got = lockedParams(test, ctx, +lk.value);
    if (!got) { say('This test cannot print ' + lk.label + ' on its own: put the test on the plate with Start at it.', true); return Promise.resolve({ ok: false, reason: 'no single print' }); }
    return putOnPlate(test, got.params, 1).then(function (r) { if (r && r.ok) r.lockedOnly = got.n; return r; });
  }
  /** The test's own Slice: the card's Slice (the plate as it is), and its line here when it is done - the slice rows are under the tests. */
  /*
   * SLICE BECOMES PREVIEW (the owner, 2026-12-31: "Would it be a problem to make the Slice button for each test, become a preview button
   * once sliced? Then when/if an input changes, it returns to the slice button ... the card would stay exactly where it was left upon
   * preview and return. Right now I'm having to scroll down to bottom for preview, then back up to make alterations"): the test on the
   * plate, its slice fresh and its boxes as they were when it was put on - its button says Preview and opens the slice in G-scope (the
   * card's own Preview, #btn-sup-slice). A box changed, the plate or a row changed, another test put on: Slice again.
   */
  function boxesOf(test) {
    var sec = $('cal-test-' + test.id);
    if (!sec || !sec.querySelectorAll) return [];
    return Array.prototype.filter.call(sec.querySelectorAll('input, select'), function (el) { return !(el.closest && (el.closest('.cal-pick') || el.closest('.cal-measure'))); });    /* (not the ticks, nor a measured test's readings) */
  }
  function inputSig(test) {
    return boxesOf(test)
      .map(function (el) { return el.id + '=' + (el.type === 'checkbox' ? el.checked : el.value); }).join('|');
  }
  function previewReady(test) {
    var pr = P(), on = C.plateTest;
    if (!on || on.id !== test.id || !pr || !pr.card || !pr.card.fresh || !pr.card.state) return false;
    var sc = root.NSO_SUPPORTS_CARD;
    if (pr.card.state().busy || (sc && ((sc.busy && sc.busy()) || (sc.sliceBusy && sc.sliceBusy())))) return false;
    return !!pr.card.fresh() && inputSig(test) === on.sig;
  }
  /* ...AND SLICE IS OFF WHILE THE PIECE IS BEHIND ITS BOXES (the owner, 2026-12-31: "to avoid any confusion.. when making alterations to
     inputs after a slice/preview.. the slice button needs to be disabled/greyed until put on plate is used. we can add a small redline
     noting the need to update piece on plate before slice"): the test on the plate with a box changed since it was put on - its Slice is
     greyed and a red line under it says why, until Put on plate (or the box put back) */
  /* THE WAIT SHOWN AT THE TEST (the owner, 2026-12-31, the card's sweeping bar and "Slicing 1 object - 4 s" ringed at the foot of the
     card: "Can we add one of these little status waves where the redline goes, just below put on plate/slice. After hitting slice there
     can be a long delay until preview button shows up. I can scroll down to see this but it would be great right there"): while the
     plate's supports build or it slices, the test on the plate carries the card's own bar and its stage line under its two buttons */
  function plateBusy() {
    var pr = P(), sc = root.NSO_SUPPORTS_CARD;
    return !!((pr && pr.card && pr.card.state && pr.card.state().busy) || (sc && ((sc.busy && sc.busy()) || (sc.sliceBusy && sc.sliceBusy()))));
  }
  function syncWait() {
    var on = C.plateTest, busy = !!on && safe(plateBusy) === true;
    ALL.forEach(function (t) {
      var w = $('cal-' + t.id + '-wait'), mine = busy && on.id === t.id, b = $('cal-' + t.id + '-slice');
      if (!w && mine && b && b.parentNode && b.parentNode.insertAdjacentElement && typeof document !== 'undefined' && document.createElement) {
        w = document.createElement('div'); w.id = 'cal-' + t.id + '-wait'; w.className = 'cal-wait';
        w.innerHTML = '<div class="sup-progress is-indeterminate" role="progressbar" aria-label="Slicing"><div class="sup-progress-fill"></div></div><p class="bend-readout cal-wait-line" role="status"></p>';
        b.parentNode.insertAdjacentElement('afterend', w);
      }
      if (!w) return;
      w.hidden = !mine;
      if (!mine) return;
      var stage = $('slice-stage'), sup = $('sup-count'), line = w.querySelector('.cal-wait-line');
      var txt = stage && !stage.hidden && stage.textContent ? stage.textContent : sup && sup.textContent ? sup.textContent : 'Working\u2026';
      if (line && line.textContent !== txt) line.textContent = txt;
    });
  }
  function boxesAhead(test) { var on = C.plateTest; return !!on && on.id === test.id && inputSig(test) !== on.sig; }
  function syncSliceButtons() {
    ALL.forEach(function (t) {
      var b = $('cal-' + t.id + '-slice');
      if (!b) return;
      if (b.dataset.sliceTitle == null) b.dataset.sliceTitle = b.title || '';
      var pv = safe(function () { return previewReady(t); }) === true, ahead = !pv && safe(function () { return boxesAhead(t); }) === true;
      var state = pv ? 'preview' : ahead ? 'ahead' : 'slice';
      if (b.dataset.state === state && b.textContent) return;
      b.dataset.state = state; b.dataset.preview = pv ? '1' : '0';
      b.textContent = pv ? 'Preview' : 'Slice';
      b.disabled = ahead;
      b.title = pv ? 'Open this test\'s slice in G-scope. Change a box above, the plate or a row and this is Slice again.'
        : ahead ? 'A box above changed since this test was put on the plate: press Put on plate to update the piece, then Slice.' : b.dataset.sliceTitle;
      var note = $('cal-' + t.id + '-stale');
      if (!note && ahead && typeof document !== 'undefined' && document.createElement && b.parentNode && b.parentNode.insertAdjacentElement) {
        note = document.createElement('p'); note.id = 'cal-' + t.id + '-stale'; note.className = 'bend-readout cal-stale is-bad';
        note.textContent = 'A box changed: Put on plate to update the piece before slicing.';
        b.parentNode.insertAdjacentElement('afterend', note);
      }
      if (note) note.hidden = !ahead;
    });
  }
  function sliceTest(test) {
    if (boxesAhead(test) && !previewReady(test)) { syncSliceButtons(); return { ok: false, reason: 'boxes changed' }; }
    if (previewReady(test)) { var pvb = $('btn-sup-slice'); if (pvb && !pvb.disabled) { pvb.click(); return { ok: true, preview: true }; } }
    var go = $('btn-sup-all'), pr = P();
    if (typeof setTimeout === 'function') setTimeout(syncWait, 60);       /* (the bar at once, not at the next look) */
    if (!go || go.disabled || !pr || !pr.card) { say('Nothing to slice yet: put the test on the plate first.', true); return { ok: false }; }
    say('Slicing the ' + test.title.toLowerCase() + ' test…', false);
    go.click();
    var t0 = Date.now(), started = false;
    var timer = setInterval(function () {
      var stt = pr.card.state(), sc = root.NSO_SUPPORTS_CARD;
      /* (a test with supports: the build comes first, and is no slice yet) */
      if (stt.busy || (sc && ((sc.busy && sc.busy()) || (sc.sliceBusy && sc.sliceBusy())))) { started = true; return; }
      if (!started && Date.now() - t0 < 3000) return;
      clearInterval(timer);
      var ro = $('slice-readout');
      syncSliceButtons();
      say(stt.fresh ? 'Sliced: ' + (ro ? ro.textContent : '') + ' This button is Preview now; Export and Send to printer are under the tests. Print it, then tick the one that printed best.'
                    : 'The slice did not finish: ' + (ro ? ro.textContent : ''), !stt.fresh);
    }, 250);
    return { ok: true };
  }

  /**
   * LOCK: the one winner ticked is saved for this printer, nozzle, filament and spool, goes into the rows, and is what every later print starts
   * from. The dial-in moves on to the next setting; with all four locked the combination is a verified default.
   */
  function lockWinner(test, value) {
    var ctx = context(), p = picks(test), good = null, on = progressOf(ctx, test), ticked = value == null;
    var cat0 = catOf(test);
    if (ticked && !on && /^(bed|first|flow|top)$/.test(cat0)) { say('Put the test on the plate and print it first: there is nothing printed to lock from.', true); return { ok: false, reason: 'not printed' }; }
    if (on && on.plate && (cat0 === 'bed' || cat0 === 'first')) ctx = Object.assign({}, ctx, { plateType: on.plate });
    if (value == null && test.multiLock && p.length) {
      /* every one ticked kept as good, with those kept before on this plate; the middle in the row */
      var had = ((store.get(ctx) || {}).bedOkByPlate || {})[ctx.plateType] || [];
      good = had.concat(p.map(Number)).filter(function (x, i, a) { return a.indexOf(x) === i; }).sort(function (a, b) { return a - b; });
      value = good[Math.floor((good.length - 1) / 2)];
    }
    if (value == null) {
      if (p.length !== 1) { say('Tick exactly one winner to lock.', true); return { ok: false }; }
      value = p[0];
    }
    var v = parseFloat(value), choice = choicesOf(test, ctx, plateParams(test, ctx)).filter(function (c) { return String(c.value) === String(value); })[0];
    var pg0 = progressOf(ctx, test), hp = test.choiceOf && pg0 && pg0.history ? pg0.history[Math.round(v)] : null;
    var patch = test.result(ctx, v, hp || (test.choiceOf ? paramsOf(test, ctx) : null)), pg = progressOf(ctx, test), cat = catOf(test), prev = store.get(ctx) || {};
    /* the bed: this plate's, beside the others' */
    if (patch.bedPlate) patch.bedByPlate = Object.assign({}, prev.bedByPlate || {}, (function (o) { o[patch.bedPlate] = patch.bedTemp; return o; })({}));
    if (patch.bedPlate) {
      var okNow = (good || (((prev.bedOkByPlate || {})[patch.bedPlate]) || []).concat([patch.bedTemp])).filter(function (x, i, a) { return a.indexOf(x) === i; }).sort(function (a, b) { return a - b; });
      patch.bedOkByPlate = Object.assign({}, prev.bedOkByPlate || {}, (function (o) { o[patch.bedPlate] = okNow; return o; })({}));
    }
    /* the first layer flow: this plate's, beside the others' - one locked before plates were kept apart stays, for the plates with none of their own */
    if (patch.firstPlate) {
      var fbp = Object.assign({}, prev.firstFlowByPlate || (prev.firstFlow != null ? (function (o) { o[ANY_PLATE] = prev.firstFlow; return o; })({}) : {}));
      fbp[patch.firstPlate] = patch.firstFlow;
      patch.firstFlowByPlate = fbp;
      var rbp = Object.assign({}, prev.firstFlowRatioByPlate || {});
      rbp[patch.firstPlate] = (pg && pg.ratio) || curr(ctx, 'flowRatio', 1);
      patch.firstFlowRatioByPlate = rbp;
    }
    var locked = Object.assign({}, prev.locked || {});
    locked[cat] = { value: v, label: choice ? choice.label : String(value), words: test.resultWords(patch), round: (pg && pg.round) || 1, test: test.id, at: new Date().toISOString() };
    if (patch.bedPlate) locked[cat].plate = patch.bedPlate;
    if (patch.firstPlate) locked[cat].plate = patch.firstPlate;
    var pr = Object.assign({}, prev.progress || {}); delete pr[test.id];
    var lkNow = lockedFor(Object.assign({}, prev, patch, { locked: locked }), ctx.plateType);
    var all = DIAL.every(function (d) { return lkNow[d.cat]; });
    var rec = store.put(ctx, Object.assign({}, patch, { locked: locked, progress: pr, verified: all ? (prev.verified || new Date().toISOString()) : null }));
    /* its ticks go: the next plate of it is read afresh */
    var pk = $('cal-' + test.id + '-pick');
    if (pk) pk.querySelectorAll('input[type=checkbox]').forEach(function (b) { b.checked = false; });
    /* the test's own rows off again, the found values in */
    var off = { temp: 'tempStep', maxflow: 'flowTest', pa: 'paTest', fan: 'fanTest', wallout: 'outerSpeedTest', wallin: 'innerSpeedTest' }[cat];
    if (off) setRow(ROW_OF[off], TEST_ROWS[off]);
    /* ...and every other row the test set back as it was (the PA tower's layer time, the clarity blocks' glass print) */
    restoreHeld(test);
    applyRows(recordRows(patch));
    render();
    var next = DIAL.filter(function (d) { return !lkNow[d.cat]; })[0];
    say('Locked: ' + test.resultWords(patch) + ' for ' + who(ctx) + '. ' + (all ? 'All ' + DIAL.length + ' are locked: this combination is a verified default, and every print of it starts there.'
      : 'Next: ' + TEST_BY_ID[next.test].title + ' - Put on plate.'), false);
    return { ok: true, record: rec, verified: all };
  }
  function unlock(test) {
    var ctx = context(), prev = store.get(ctx) || {}, locked = Object.assign({}, prev.locked || {});
    /* the first layer flow: this plate's only (its own, else the one from before plates were kept apart, that it was using) */
    if (catOf(test) === 'first' && prev.firstFlowByPlate) {
      var fbp = Object.assign({}, prev.firstFlowByPlate);
      if (fbp[ctx.plateType] != null) delete fbp[ctx.plateType]; else delete fbp[ANY_PLATE];
      var anyLeft = Object.keys(fbp).length > 0;
      if (!anyLeft) delete locked.first;
      var rbp = Object.assign({}, prev.firstFlowRatioByPlate || {});
      if (prev.firstFlowByPlate[ctx.plateType] != null) delete rbp[ctx.plateType];
      store.put(ctx, { firstFlowRatioByPlate: Object.keys(rbp).length ? rbp : null });
      store.put(ctx, { locked: locked, verified: null, firstFlowByPlate: anyLeft ? fbp : null, firstFlow: anyLeft ? prev.firstFlow : null, firstPlate: null });
      render();
      say(test.title + ' unlocked on the ' + plateWords(ctx.plateType) + ': its value stays in the rows until another is locked; the other plates keep theirs.', false);
      return;
    }
    /* the bed: this plate's only - the other plates' stay locked */
    var beds = catOf(test) === 'bed' && prev.bedByPlate ? Object.assign({}, prev.bedByPlate) : null;
    if (beds) delete beds[ctx.plateType];
    if (!beds || !Object.keys(beds).length) delete locked[catOf(test)];
    var oks = beds && prev.bedOkByPlate ? Object.assign({}, prev.bedOkByPlate) : null;
    if (oks) delete oks[ctx.plateType];
    store.put(ctx, beds ? Object.assign({ locked: locked, verified: null, bedByPlate: Object.keys(beds).length ? beds : null, bedOkByPlate: oks && Object.keys(oks).length ? oks : null },
      Object.keys(beds).length ? {} : { bedTemp: null, bedPlate: null }) : { locked: locked, verified: null });
    render();
    say(test.title + ' unlocked: its value stays in the rows until another is locked. The combination is not verified until it is locked again.', false);
  }

  /** One of the plate's good bed temperatures picked to print at: in the record for the plate, and in the Bed row. */
  function useGoodBed(t) {
    var ctx = context(), rec = store.get(ctx) || {}, pl = ctx.plateType, beds = Object.assign({}, rec.bedByPlate || {});
    if (!pl) return;
    beds[pl] = t;
    store.put(ctx, { bedByPlate: beds, bedTemp: t, bedPlate: pl });
    setRow(RECORD_ROWS.bedTemp, t);
    render();
    say('Bed ' + t + ' °C on the ' + plateWords(pl) + ': in the Bed row, and the one used from now on.', false);
  }
  /** app-print.js asks this when it fills the filament rows: the record's values for what the card is set to now (they win over the filament's own). */
  root.nsoCalibrationRows = function () {
    var ctx = context(), rows = recordRows(store.get(ctx)), pr = plateRange(ctx);
    /* no bed locked on the plate: the owner's cool plate's middle for the filament (COOL_PLATES) */
    if (rows[RECORD_ROWS.bedTemp] == null && pr && pr.mid != null) rows[RECORD_ROWS.bedTemp] = pr.mid;
    return rows;
  };

  /* CALIBRATION THAT TRAVELS (the owner, 2026-12-02: the records lived in this browser alone). The file: { kind, version, saved, records:
     { key: record }, spools: { filament: spool }, nozzles: { printer: material } } - Export writes every record; a slice's file carries the one
     it was made with (Metadata/nso_calibration.json, app-print.js); Import takes either. */
  var CAL_KIND = 'nso-calibration', CAL_PART = 'Metadata/nso_calibration.json';
  function fileOf(records, ctx) {
    var sp = prefs(SPOOL_KEY), nz = prefs(MAT_KEY), spools = {}, nozzles = {};
    Object.keys(records).forEach(function (k) {
      var p = k.split('|');
      if (sp[p[3]] != null && ctx == null) spools[p[3]] = sp[p[3]];
      if (nz[p[0]] != null && ctx == null) nozzles[p[0]] = nz[p[0]];
    });
    if (ctx) { if (ctx.spool) spools[ctx.filament] = ctx.spool; if (ctx.printer) nozzles[ctx.printer] = ctx.nozzleMaterial; }
    /* the owner's own filaments a record names (app-print.js nsoCustomFilaments): imported with it, the record has its filament again */
    var CF = root.nsoCustomFilaments, used = {};
    Object.keys(records).forEach(function (k) { used[k.split('|')[3]] = 1; });
    var filaments = CF ? CF.list().filter(function (c) { return used[c.id]; }) : [];
    return { kind: CAL_KIND, version: 1, saved: new Date().toISOString(), records: records, spools: spools, nozzles: nozzles, filaments: filaments };
  }
  /** The flow ratio the first layer flow in the row was locked at, on this plate; null when the row holds anything else. */
  root.nsoFirstFlowRatio = function (row) {
    var printer = printerId(), fil = rowVal('slice-set-filament') || NEW_PLA, pl = rowVal('slice-set-plate') || '';
    var rec = store.get({ printer: printer, nozzle: num(rowVal('slice-set-nozzle'), 0.4), nozzleMaterial: prefs(MAT_KEY)[printer || '-'] || 'stainless', filament: fil, spool: prefs(SPOOL_KEY)[fil] || '' });
    if (!rec || !rec.firstFlowByPlate || rec.firstFlowByPlate[pl] == null || +rec.firstFlowByPlate[pl] !== parseFloat(row)) return null;
    return (rec.firstFlowRatioByPlate || {})[pl] || null;
  };
  /** What a slice made now is calibrated with: the one record, or null. */
  root.nsoCalibrationNow = function () {
    var ctx = context(), rec = store.get(ctx);
    if (!rec) return null;
    var one = {}; one[recordKey(ctx)] = rec;
    var f = fileOf(one, ctx); f.slicedWith = who(ctx) + ': ' + (recordWords(rec) || 'nothing locked yet');
    return f;
  };
  function takeFile(obj, from) {
    if (!obj || obj.kind !== CAL_KIND || !obj.records || typeof obj.records !== 'object') { say(from + ' holds no NSO calibration.', true); return null; }
    var CF = root.nsoCustomFilaments;
    (obj.filaments || []).forEach(function (c) { if (CF && c && c.id && c.label && c.base) CF.add(c.label, c.base, c.id); });
    var n = store.take(obj.records);
    var sp = prefs(SPOOL_KEY), nz = prefs(MAT_KEY), sw = false, nw = false;
    Object.keys(obj.spools || {}).forEach(function (f) { if (sp[f] == null) { sp[f] = obj.spools[f]; sw = true; } });
    Object.keys(obj.nozzles || {}).forEach(function (p) { if (nz[p] == null) { nz[p] = obj.nozzles[p]; nw = true; } });
    try { if (storage && sw) storage.setItem(SPOOL_KEY, JSON.stringify(sp)); if (storage && nw) storage.setItem(MAT_KEY, JSON.stringify(nz)); } catch (e) { /* private window */ }
    render(); offerRecord();
    say('From ' + from + ': ' + n.added + ' combination' + (n.added === 1 ? '' : 's') + ' added, ' + n.updated + ' updated (the later save wins, every lock kept), ' + n.kept + ' already here.', false);
    return n;
  }
  function importCalFile(file) {
    if (!file) return Promise.resolve(null);
    var name = file.name || 'the file';
    return file.arrayBuffer().then(function (buf) {
      var bytes = new Uint8Array(buf);
      if (bytes[0] === 0x50 && bytes[1] === 0x4B) {                                       /* a ZIP: a .gcode.3mf or .3mf NSO wrote */
        var R = root.NSO3MFRead, zip = R && R.openZip ? R.openZip(bytes) : null;
        if (!zip || !zip.has(CAL_PART)) { say(name + ' carries no calibration (it was not sliced by NSO with one dialed in).', true); return null; }
        return zip.read(CAL_PART).then(function (d) { return takeFile(JSON.parse(new TextDecoder().decode(d)), name); });
      }
      return takeFile(JSON.parse(new TextDecoder().decode(bytes)), name);
    }).catch(function (err) { console.error('[calibration import]', err); say('Could not read ' + name + ': ' + ((err && err.message) || err), true); return null; });
  }
  /* FOR BAMBU STUDIO AND ORCA (the owner, 2026-12-07: "I'm unable to load these configs into any other slicer" - Studio's Import Configs read
     NSO's calibration file as "0 configs imported"). Studio and Orca take filament presets: a JSON per filament, "from": "User", built on one of
     their own presets ("inherits") with only the calibrated keys over it. One per printer / nozzle / filament / spool dialed in, in a .zip
     (File > Import > Import Configs takes the .zip or any one .json in it). What a filament preset cannot carry - first layer and top surface
     flow are Studio's process settings - is listed in the zip's README. */
  function studioPresets(all, labels) {
    var STUDIO_PRINTER = { a1mini: { name: 'Bambu Lab A1 mini', tag: '@BBL A1M' }, p1s: { name: 'Bambu Lab P1S', tag: '@BBL P1S' } };
    var B = root.NSO_BAMBU_FILAMENTS || (typeof module === 'object' && module.exports && typeof require === 'function' ? require('./nso-bambu-filaments.js') : null);
    var CF = root.nsoCustomFilaments, out = [], notes = [];
    Object.keys(all).sort().forEach(function (k) {
      var p = k.split('|'), printer = p[0], nozzle = p[1], fil = p[3], spool = p[4], r = all[k] || {}, P = STUDIO_PRINTER[printer];
      if (!P) return;
      var keys = {};
      var put = function (key, v) { if (v != null && isFinite(v)) keys[key] = [String(+(+v).toFixed(4))]; };
      put('nozzle_temperature', r.nozzleTemp); put('nozzle_temperature_initial_layer', r.firstTemp != null ? r.firstTemp : r.nozzleTemp);
      put('filament_flow_ratio', r.flowRatio); put('filament_max_volumetric_speed', r.maxFlow); put('filament_retraction_length', r.retractLen);
      if (r.fanMax != null) put('fan_max_speed', r.fanMax);
      if (r.pa != null) { keys.enable_pressure_advance = ['1']; put('pressure_advance', r.pa); }
      if (!Object.keys(keys).length) return;
      /* built on: Bambu's own preset for this filament and printer (0.4 nozzle), else the Generic one of its type */
      var bd = B && B.data && B.data[fil], own = bd && bd.printers && bd.printers[printer];
      var tm = /(petg|pla|abs|asa|tpu|pctg|pc)/i.exec(fil);
      var known = CF && CF.label && CF.label(fil);      /* (a filament this browser does not list: its type from its name) */
      var type = String((known && CF.type ? CF.type(fil) : null) || (bd && bd.type) || (tm && tm[1]) || 'PLA').toUpperCase();
      var inherits = own && nozzle === '0.4' ? own.preset : 'Generic ' + type + (printer === 'a1mini' ? ' @BBL A1M' : '');
      /* a calibrated fan ceiling under the base's floor: the floor brought down to it */
      var baseMin = own && own.keys ? parseFloat(own.keys.fan_min_speed) : NaN;
      if (r.fanMax != null && isFinite(baseMin) && baseMin > r.fanMax) put('fan_min_speed', r.fanMax);
      var label = (CF && CF.label && CF.label(fil)) || (labels && labels[fil]) || (bd && bd.label) || fil;
      var name = label + (spool && label.toLowerCase().indexOf(String(spool).toLowerCase()) < 0 ? ' ' + spool : '') + ' (NSO) ' + P.tag + (nozzle !== '0.4' ? ' ' + nozzle + ' nozzle' : '');
      /* as Studio writes a user preset: its printers come from what it inherits; its version, the system presets' it was read from */
      var ver = B && B.tag ? String(B.tag).replace(/^v/, '').split('.').map(function (x) { return String(+x); }).join('.') : '2.0.0.0';
      var json = Object.assign({ type: 'filament', name: name, inherits: inherits, from: 'User', filament_settings_id: [name], is_custom_defined: '0', version: ver }, keys);
      /* (one name once: the same filament with and without its spool named - the one saved last) */
      var dup = out.findIndex(function (o) { return o.name === name; });
      if (dup >= 0) { if ((r.updated || '') < (out[dup].updated || '')) return; out.splice(dup, 1); notes = notes.filter(function (n) { return n.indexOf(name + ':') !== 0; }); }
      out.push({ name: name, json: json, updated: r.updated });
      var left = [];
      var asStudio = function (f, pl) { var at = r.firstFlowRatioByPlate && r.firstFlowRatioByPlate[pl]; return f / 100 * (at > 0 && r.flowRatio > 0 ? at / r.flowRatio : 1); };
      if (r.firstFlowByPlate) Object.keys(r.firstFlowByPlate).forEach(function (pl) { var f = r.firstFlowByPlate[pl];
        if (f !== 100) left.push('first layer flow ' + f + ' %' + (pl === ANY_PLATE ? ' (other plates)' : ' on the ' + plateWords(pl)) + ' (initial_layer_flow_ratio ' + asStudio(f, pl).toFixed(2) + ', where your slicer has it)'); });
      else if (r.firstFlow != null && r.firstFlow !== 100) left.push('first layer flow ' + r.firstFlow + ' % (initial_layer_flow_ratio ' + (r.firstFlow / 100).toFixed(2) + ', where your slicer has it)');
      if (r.topFlow != null && r.topFlow !== 1) left.push('top surface flow ' + r.topFlow + ' (top_solid_infill_flow_ratio, where your slicer has it)');
      if (r.outerSpeed != null) left.push('outer wall speed ' + r.outerSpeed + ' mm/s (outer_wall_speed)');
      if (r.innerSpeed != null) left.push('inner wall speed ' + r.innerSpeed + ' mm/s (inner_wall_speed)');
      if (r.smallPerimSpeed != null) left.push('small perimeters ' + r.smallPerimSpeed + ' %, threshold ' + r.smallPerimR + ' mm (small_perimeter_speed, small_perimeter_threshold: loops under ' + 2 * r.smallPerimR + ' mm across)');
      if (r.fuzzyThick != null) left.push(r.fuzzyNoise
        ? 'fuzzy skin ' + fuzzyTypeWord(r.fuzzyNoise) + ', thickness ' + r.fuzzyThick + ' mm' + (r.fuzzyNoise !== 'classic' ? ', feature size ' + r.fuzzyScale + ' mm' : '') + ' (fuzzy_skin_noise_type, fuzzy_skin_thickness, fuzzy_skin_scale; fuzzy_skin on the parts you want rough)'
        : 'fuzzy skin thickness ' + r.fuzzyThick + ' mm, point distance ' + r.fuzzyDist + ' mm (fuzzy_skin_thickness, fuzzy_skin_point_distance; fuzzy_skin on the parts you want rough)');
      if (left.length) notes.push(name + ':\n  ' + left.join('\n  '));
    });
    return { presets: out, notes: notes };
  }
  function exportStudio() {
    var all = store.all(), Z = root.NSO3MF, sp = studioPresets(all);
    if (!sp.presets.length) { say('Nothing dialed in here yet to make a filament preset of.', true); return null; }
    if (!Z || !Z.buildZip) { say('The ZIP writer is not loaded.', true); return null; }
    var enc = new TextEncoder(), safe = function (s) { return s.replace(/[\\/:*?"<>|]/g, '-'); };
    var entries = sp.presets.map(function (p) { return { name: 'filament/' + safe(p.name) + '.json', data: enc.encode(JSON.stringify(p.json, null, 4)) }; });
    var readme = 'NSO calibration as Bambu Studio / Orca filament presets.\n\nImport: File > Import > Import Configs, and pick this .zip (or any one .json in it).\n' +
      'Each preset is built on Bambu\'s own (inherits) and carries only what was calibrated: nozzle temperatures, flow ratio, max volumetric speed,\n' +
      'retraction length, fan ceiling and pressure advance.\n' + (sp.notes.length ? '\nNot in a filament preset - set these in the process:\n' + sp.notes.join('\n') + '\n' : '');
    entries.push({ name: 'README.txt', data: enc.encode(readme) });
    var name = 'nso-filament-presets-' + new Date().toISOString().slice(0, 10) + '.zip';
    return Z.buildZip(entries).then(function (bytes) {
      try {
        var a = document.createElement('a'), url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
        a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      } catch (e) { say('The download did not start: ' + e.message, true); return null; }
      say(sp.presets.length + ' filament preset' + (sp.presets.length === 1 ? '' : 's') + ' for Bambu Studio / Orca in ' + name + ': File > Import > Import Configs.', false);
      return bytes;
    });
  }
  function exportCal() {
    var all = store.all();
    if (!Object.keys(all).length) { say('Nothing dialed in on this browser to export yet.', true); return null; }
    var text = JSON.stringify(fileOf(all), null, 1), name = 'nso-calibration-' + new Date().toISOString().slice(0, 10) + '.json';
    try {
      var a = document.createElement('a'), url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    } catch (e) { say('The download did not start: ' + e.message, true); return null; }
    say('Exported ' + Object.keys(all).length + ' combination' + (Object.keys(all).length === 1 ? '' : 's') + ' to ' + name + '. Import it on any browser or the desktop app.', false);
    return text;
  }

  /** The two modes: Print (the print rows) and Calibrate (this panel, with the printer and the slice rows). */
  function setMode(mode) {
    C.mode = mode === 'cal' ? 'cal' : 'print';
    try { if (storage) storage.setItem(MODE_KEY, C.mode); } catch (e) { /* private window */ }
    var card = $('supports-card'), panel = $('cal-panel');
    if (card) card.classList.toggle('is-cal', C.mode === 'cal');
    /* an added filament's own panel (Starts as, Temp range, Remove) under the list this mode shows (app-print.js) */
    if (typeof root.nsoFilamentOwnPlace === 'function') { try { root.nsoFilamentOwnPlace(); } catch (e) { /* the Print card is not up */ } }
    if (panel) panel.hidden = C.mode !== 'cal';
    [['print-mode-print', 'print'], ['print-mode-cal', 'cal']].forEach(function (b) {
      var el = $(b[0]);
      if (el) { el.classList.toggle('is-on', C.mode === b[1]); el.setAttribute('aria-pressed', C.mode === b[1] ? 'true' : 'false'); }
    });
    if (C.mode === 'cal') render();
  }

  function render() {
    var ctx = context();
    var head = $('cal-for');
    if (head) head.textContent = 'For ' + who(ctx) + '.';
    var fil = $('cal-filament');
    if (fil && fil.value !== ctx.filament) fil.value = ctx.filament;
    var mat = $('cal-nozzle-material');
    if (mat && mat.value !== ctx.nozzleMaterial) mat.value = ctx.nozzleMaterial;
    /* the plate: the Print card's own row (its list is the printer's plates), picked from here too */
    var cpl = $('cal-plate'), spl = $('slice-set-plate');
    if (cpl && spl) { if (cpl.innerHTML !== spl.innerHTML) cpl.innerHTML = spl.innerHTML; if (cpl.value !== spl.value) cpl.value = spl.value; }
    var tg = $('cal-tags');
    if (tg && tg.value !== ctx.tagStyle) tg.value = ctx.tagStyle;
    var br = $('cal-brim'), brv = prefs(BRIM_KEY)[ctx.printer || '-'] || 'auto';
    if (br && br.value !== brv) br.value = brv;
    var dl = $('cal-spools');
    if (dl) dl.innerHTML = store.spools(ctx.filament).map(function (x) { return '<option value="' + x.replace(/"/g, '&quot;') + '"></option>'; }).join('');
    savedList(ctx);
    var rec = store.get(ctx), line = $('cal-record');
    if (line) line.textContent = rec && recordWords(rec) ? 'Dialed in: ' + recordWords(rec) + '.' : 'Nothing dialed in yet for this combination: it prints with the filament\'s own settings.';
    ['cal-use', 'cal-forget'].forEach(function (id) { var b = $(id); if (b) b.disabled = !rec; });
    var adv = $('cal-advice');
    if (adv) {
      adv.innerHTML = '';
      advice(ctx).forEach(function (a) { var p = document.createElement('p'); p.className = 'slice-settings-note cal-advice-' + a.kind; p.textContent = a.text; adv.appendChild(p); });
    }
    var sy = SYMPTOMS.filter(function (x) { return x.id === C.symptom; })[0], why = $('cal-symptom-why');
    if (why) { why.textContent = sy ? sy.text + ' Marked below: ' + sy.tests.map(function (id) { var t = TEST_BY_ID[id]; return t.title; }).join('; then ') + '.' : ''; why.hidden = !sy; }
    /* THE DIAL-IN: which settings are locked, the next one, and the verified default once all of them are */
    var locked = lockedFor(rec, ctx.plateType), progress = rec && rec.progress ? rec.progress : {};
    var next = DIAL.filter(function (d) { return !locked[d.cat]; })[0], nLocked = DIAL.filter(function (d) { return locked[d.cat]; }).length;
    var ver = $('cal-verified');
    if (ver) {
      ver.textContent = !next ? 'Verified default' + (rec.verified ? ' (' + String(rec.verified).slice(0, 10) + ')' : '') + ': ' + DIAL.map(function (d) { return locked[d.cat].words; }).join(', ') +
        '. Every print of this combination starts here; the special tests and What\'s wrong? are for anything left.'
        : 'Dial-in: ' + nLocked + ' of ' + DIAL.length + ' locked. Next: ' + TEST_BY_ID[next.test].title + '.';
      ver.classList.toggle('is-verified', !next);
    }
    ALL.forEach(function (t) {
      var sec = $('cal-test-' + t.id);
      if (!sec) return;
      var lk = locked[catOf(t)], pg = progress[t.id];
      sec.classList.toggle('is-suggested', !!(sy && sy.tests.indexOf(t.id) >= 0));
      sec.classList.toggle('is-done', !!lk);
      sec.classList.toggle('is-next', !!(next && next.test === t.id));
      if (t.fields) {
        var df = t.params(ctx);
        t.fields.forEach(function (f) {
          var el = $('cal-' + t.id + '-' + f.k);
          if (!el) return;
          if (f.prof) { var pv = f.prof(ctx, df); el.placeholder = pv == null || pv === '' || (typeof pv === 'number' && !isFinite(pv)) ? '' : String(pv); }
          if (el.dataset.touched === '1') return;
          if (f.text) el.value = String(df[f.k] == null ? '' : df[f.k]); else if (f.bool) el.checked = !!+df[f.k]; else el.value = f.prof && +df[f.k] === f.own ? '' : String(df[f.k]);
          if (el.tagName === 'SELECT' && el.selectedIndex < 0 && el.options.length) el.selectedIndex = 0;   /* (a choice the list no longer offers - "the profile's": its first) */
        });
        if (t.id === 'waves') waveFloorBoxes();
      } else if (t.group !== 'quick' || t.ranged) {
        var d = t.params(ctx);
        var shown = { start: d.start, step: Math.abs(d.step), stop: stopOf(d) };
        (t.extra || []).concat(t.sel || []).forEach(function (k) { shown[k] = d[k]; });
        ['start', 'step', 'stop'].concat(t.extra || [], t.sel || []).forEach(function (k) { var el = $('cal-' + t.id + '-' + k); if (el && el.dataset.touched !== '1') el.value = String(shown[k]); });
      }
      /* the filament's stated range over a temperature test's Start and Stop (the owner, 2026-12-10: "so I'm not shooting in the dark") */
      var rg = $('cal-' + t.id + '-range');
      if (rg) { var rgT = t.id === 'bed' ? plateRangeWords(ctx) : rangeWords(ctx); rg.textContent = rgT; rg.hidden = !rgT; }
      var nw = $('cal-' + t.id + '-now');
      if (!nw && typeof document !== 'undefined' && document.createElement) {
        var fx = sec.querySelector && sec.querySelector('.cal-fixes');
        if (fx) { nw = document.createElement('p'); nw.id = 'cal-' + t.id + '-now'; nw.className = 'bend-readout cal-range cal-now'; nw.hidden = true; fx.insertAdjacentElement('afterend', nw); }
      }
      if (nw) { var nwT = nowWords(t, ctx); nw.textContent = nwT ? 'Profile now: ' + nwT + '.' : ''; nw.hidden = !nwT; }
      sec.classList.toggle('cal-history-off', !!t.historyOff);
      fillPick(t, ctx);
      var rd = $('cal-' + t.id + '-round');
      if (rd) {
        var vals = choicesOf(t, ctx, plateParams(t, ctx));
        rd.textContent = pg && t.history ? 'Printed so far: ' + vals.map(function (c) { return c.label; }).join(' · ') + '. Tick the best one.' : pg ? 'On the plate: ' + vals.map(function (c) { return c.label; }).join(', ') + '. Tick the one that printed best.' : '';
        rd.hidden = !pg;
      }
      /* the bed's good ones on this plate: a button each, the one in the row marked - another pressed goes in the row */
      var gd = $('cal-' + t.id + '-good');
      if (gd) {
        var gl = lk && lk.good && lk.good.length > 1 ? lk.good : [];
        gd.innerHTML = '';
        gl.forEach(function (g) {
          var b = document.createElement('button');
          b.type = 'button'; b.className = 'sup-seg' + (g === lk.value ? ' is-on' : ''); b.textContent = g + ' °C'; b.setAttribute('aria-pressed', g === lk.value ? 'true' : 'false');
          b.title = 'Print at ' + g + ' °C on the ' + plateWords(ctx.plateType) + ': it goes in the Bed row and stays the one used until another is picked.';
          b.addEventListener('click', function () { useGoodBed(g); });
          gd.appendChild(b);
        });
        gd.hidden = !gl.length;
      }
      var dn = $('cal-' + t.id + '-done'), ub = $('cal-' + t.id + '-unlock');
      if (dn) { dn.textContent = lk ? 'Locked: ' + lk.words + (lk.round > 1 ? ' (round ' + lk.round + ')' : '') : ''; dn.hidden = !lk; }
      if (ub) ub.hidden = !lk;
      var rb = $('cal-' + t.id + '-relock');
      if (rb) rb.hidden = !lk;
    });
    /* a symptom opens the groups holding its tests */
    /* (Dial in: its sections - Temp, Flow, Pressure advance, Retraction, Special - open where a symptom's tests are, and where the next one is) */
    var openAt = function (id) { var sec = $('cal-test-' + id), det = sec && sec.closest('details.cal-sec'), grp = sec && sec.closest('details.cal-group'); if (det) det.open = true; if (grp) grp.open = true; };
    if (sy) sy.tests.forEach(openAt);
    /* (not where the next test is, nor where a round is on the plate: Dial in's sections stay folded until opened - the owner, 2026-12-19:
       "keep all of the test tabs closed inside dial in by default, as it makes it easier to get back and forth between the preview/export
       buttons when using individual tests". A symptom picked still opens its tests: asked for) */
  }

  function mount() {
    var panel = $('cal-panel');
    if (!panel) return;
    /* the filament: the Print card's own row, picked from here too (one choice) */
    var fil = $('cal-filament'), src = $('slice-set-filament');
    if (fil && src) {
      fil.innerHTML = src.innerHTML;
      fil.value = src.value;
      fil.addEventListener('change', function () { setRow('slice-set-filament', fil.value); });
    }
    /* THE PLATE (the owner, 2026-12-11: "add a plate type selection to the calibrate tab. It's the one thing I keep going back to print tab to
       change"): the Print card's Plate row, picked from here too - its bed temperature, and the bed locked for it */
    var cpl = $('cal-plate'), spl = $('slice-set-plate');
    if (cpl && spl) {
      cpl.innerHTML = spl.innerHTML;
      cpl.value = spl.value;
      cpl.addEventListener('change', function () { setRow('slice-set-plate', cpl.value); });
      /* the Print card's list fills once the printer's template is in, after a reload maybe after this panel drew: taken again on opening it */
      var plateList = function () { var sp = $('slice-set-plate'); if (sp && cpl.innerHTML !== sp.innerHTML) { cpl.innerHTML = sp.innerHTML; cpl.value = sp.value; } };
      cpl.addEventListener('focus', plateList);
      cpl.addEventListener('pointerdown', plateList);
    }
    var spool = $('cal-spool');
    var spoolFor = function () { var f = rowVal('slice-set-filament') || NEW_PLA; return prefs(SPOOL_KEY)[f] || ''; };
    if (spool) {
      spool.value = spoolFor();
      spool.addEventListener('change', function () { savePref(SPOOL_KEY, rowVal('slice-set-filament') || NEW_PLA, spool.value.trim()); render(); offerRecord(); });
    }
    var mat = $('cal-nozzle-material');
    /* the nozzle's material is the printer's: set from what was kept for it now, and whenever the plate's printer changes - the Print side
       slices with it (nozzle_type in the file), Calibrate open or not */
    var matFor = function () { var v = prefs(MAT_KEY)[printerId() || '-'] || 'stainless'; if (mat && mat.value !== v) mat.value = v; };
    matFor();
    if (mat) mat.addEventListener('change', function () { savePref(MAT_KEY, printerId() || '-', mat.value); render(); offerRecord(); });
    var sym = $('cal-symptom');
    if (sym) {
      sym.innerHTML = '<option value="">Pick one…</option>' + SYMPTOMS.map(function (x) { return '<option value="' + x.id + '">' + x.label + '</option>'; }).join('');
      sym.addEventListener('change', function () {
        C.symptom = sym.value;
        /* a symptom the torture test shows: its module picked, so Put on plate prints that alone */
        var sy = SYMPTOMS.filter(function (x) { return x.id === sym.value; })[0], ts = $('cal-torture-shape');
        if (sy && sy.focus && ts) ts.value = sy.focus;
        render();
      });
    }
    ALL.forEach(function (t) {
      var put = $('cal-' + t.id + '-put'), lb = $('cal-' + t.id + '-lock'), ub = $('cal-' + t.id + '-unlock');
      if (put) put.addEventListener('click', function () { putOnPlate(t); });
      if (lb) lb.addEventListener('click', function () { if (t.measure) { var mv = t.measure(); if (mv) lockWinner(t, mv.value); } else lockWinner(t); });
      /* A MEASURED TEST (Shrinkage): its boxes are the reading - Lock is live while they hold one, and the line under them says what it comes to */
      if (t.measure) {
        var mSync = function () {
          var mv = t.measure(), ln = $('cal-' + t.id + '-calc');
          if (lb) lb.disabled = !mv;
          if (ln) { ln.hidden = !mv; ln.textContent = mv ? 'Measured: ' + mv.words + '. ' + t.title + ' ' + mv.value + ' ' + t.unit + ' - Lock puts it in the ' + t.title + ' row.' : ''; }
        };
        Array.prototype.forEach.call(document.querySelectorAll('#cal-test-' + t.id + ' .cal-measure input'), function (el) { ['input', 'change'].forEach(function (ev) { el.addEventListener(ev, mSync); }); });
        mSync();
      }
      if (ub) ub.addEventListener('click', function () { unlock(t); });
      var rlb = $('cal-' + t.id + '-relock');
      if (rlb) rlb.addEventListener('click', function () { printLocked(t); });
      var sl = $('cal-' + t.id + '-slice');
      if (sl) sl.addEventListener('click', function () { sliceTest(t); });
      /* (a Shape that changes what the test's numbers mean - Pressure advance: tower or lines - puts the new shape's own back in the boxes) */
      var shr = !t.fields && t.shapeResets ? $('cal-' + t.id + '-shape') : null;
      if (shr) shr.addEventListener('change', function () { ['start', 'step', 'stop'].concat(t.extra || []).forEach(function (k) { var el = $('cal-' + t.id + '-' + k); if (el) delete el.dataset.touched; }); render(); });
      var shp = t.fields ? $('cal-' + t.id + '-shape') : null;
      /* (the Waves test's shape is one more lever: the other fields stay as typed - t.shapeKeeps) */
      if (shp) shp.addEventListener('change', function () { if (!t.shapeKeeps) t.fields.forEach(function (f) { var el = $('cal-' + t.id + '-' + f.k); if (el) delete el.dataset.touched; }); render(); });
      /* (the Waves test's floor boxes follow Floor layers - before the fields' own listener reads them) */
      if (t.id === 'waves') document.addEventListener('change', function (ev) { var id = ev.target && ev.target.id || ''; if (/^cal-waves-(tie|build|buildBack)$/.test(id)) waveFloorLeadBoxes(true); if (/^(cal-waves-|slice-set-)/.test(id)) waveCardNote(); });
      if (t.id === 'waves' && $('cal-waves-floors')) ['input', 'change'].forEach(function (ev) { $('cal-waves-floors').addEventListener(ev, function () { waveFloorBoxes(true); }); });
      /* THE ARROWS STEP BY THE TEST'S OWN STEP (the owner, 2027-01-01: "when clicking up on the start input boxes, it jumps from .1 where it
         starts to 1 with a single uptick"): the boxes were step="any", which a browser's arrows take as 1. Typing any value still works */
      if (t.step > 0) ['start', 'step', 'stop'].forEach(function (k) { var se = $('cal-' + t.id + '-' + k); if (se && se.type === 'number') se.step = String(t.step); });
      ['start', 'step', 'stop'].concat((t.fields || []).map(function (f) { return f.k; }), t.extra || [], t.sel || []).forEach(function (k) {
        var el = $('cal-' + t.id + '-' + k);
        if (el) el.addEventListener('change', function () {
          el.dataset.touched = '1';
          var cx = context();
          /* a placeholder that follows another field (the cap speed: the wave speed's) */
          (t.fields || []).forEach(function (g) { var ge = g.prof && $('cal-' + t.id + '-' + g.k); if (ge) { var pv = g.prof(cx, t.params(cx)); ge.placeholder = typeof pv === 'number' && !isFinite(pv) ? '' : String(pv == null ? '' : pv); } });
          fillPick(t, cx);
        });
      });
    });
    /* each test's Slice button: Preview while its slice stands (looked at twice a second - a row, the plate or a box may change anywhere) */
    if (typeof setInterval === 'function') setInterval(function () { if (C.mode === 'cal' && C.plateTest) { syncSliceButtons(); syncWait(); } }, 500);
    var brs = $('cal-brim');
    if (brs) {
      brs.value = prefs(BRIM_KEY)[printerId() || '-'] || 'auto';
      brs.addEventListener('change', function () { savePref(BRIM_KEY, printerId() || '-', brs.value); say('Brim for the tests on this printer: ' + brs.options[brs.selectedIndex].text + '. The next test put on the plate has it.', false); });
    }
    var tgs = $('cal-tags');
    if (tgs) tgs.addEventListener('change', function () { savePref(TAGS_KEY, rowVal('slice-set-filament') || NEW_PLA, tgs.value); render(); say('Tags ' + tgs.value + ' for ' + context().filamentLabel + ': the next test put on the plate has them.', false); });
    var ex = $('cal-export'), im = $('cal-import'), imf = $('cal-import-file');
    var exs = $('cal-export-studio'); if (exs) exs.addEventListener('click', function () { exportStudio(); });
    if (ex) ex.addEventListener('click', exportCal);
    if (im && imf) { im.addEventListener('click', function () { imf.value = ''; imf.click(); }); imf.addEventListener('change', function () { importCalFile(imf.files && imf.files[0]); }); }
    var use = $('cal-use');
    if (use) use.addEventListener('click', function () { var rec = store.get(context()); if (rec) { applyRows(recordRows(rec)); say('The rows now hold ' + recordWords(rec) + '.', false); } });
    var forget = $('cal-forget');
    if (forget) forget.addEventListener('click', function () {
      var ctx = context();
      if (typeof confirm === 'function' && !confirm('Forget what was dialed in for ' + who(ctx) + '?')) return;
      store.forget(ctx); render(); say('Forgotten. The rows keep what they hold; Profile values (Print) puts the filament\'s own back.', false);
    });
    var done = $('cal-done');
    if (done) done.addEventListener('click', function () { restoreHeld(); var rec = store.get(context()); if (rec) applyRows(recordRows(rec)); Object.keys(TEST_ROWS).forEach(function (k) { setRow(ROW_OF[k], TEST_ROWS[k]); }); say('Test rows off: the next Slice prints normally, with what was saved.', false); });
    var mp = $('print-mode-print'), mc = $('print-mode-cal');
    if (mp) mp.addEventListener('click', function () { setMode('print'); });
    if (mc) mc.addEventListener('click', function () { setMode('cal'); });
    /* what the card is set to: the printer, its nozzle, the filament - the panel follows */
    ['slice-set-filament', 'slice-set-nozzle', 'slice-set-plate', 'plate-select', 'print-printer'].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener('change', function () { if (id === 'slice-set-filament' && spool) spool.value = spoolFor(); setTimeout(function () { matFor(); if (C.mode === 'cal') render(); }, 0); });
    });
    var menu = $('menu-supports');
    if (menu) menu.addEventListener('toggle', function () { if (menu.open && C.mode === 'cal') render(); });
    var saved = null;
    try { saved = storage && storage.getItem(MODE_KEY); } catch (e) { saved = null; }
    setMode(saved === 'cal' ? 'cal' : 'print');
  }

  /** The spool or the nozzle changed: the record for the new combination goes into the rows (app-print.js does it when the filament changes). */
  /* SAVED ON THIS BROWSER (the owner, 2026-12-02: "None of the calibration locks held it seems" - they were saved under another combination, out
     of sight): every record, in words, and Bring here for each one that is not the combination the panel is on */
  function keyWords(k) {
    var p = k.split('|'), pr = P(), F = pr && pr.FILAMENTS ? pr.FILAMENTS : {};
    var fl = p[3] === 'profile' ? 'Profile (PLA)' : F[p[3]] ? F[p[3]].label : p[3];
    return (p[0] === 'p1s' ? 'P1S' : p[0] === 'a1mini' ? 'A1 mini' : p[0]) + ', ' + p[1] + ' mm ' + (p[2] === 'hardened' ? 'hardened steel' : 'stainless') + ', ' + fl + (p[4] ? ' (' + p[4] + ')' : ', no spool name');
  }
  function savedList(ctx) {
    var box = $('cal-saved-list'), head = $('cal-saved-head');
    if (!box) return;
    var all = store.all(), here = recordKey(ctx), keys = Object.keys(all).sort();
    if (head) head.textContent = 'Saved on this browser (' + keys.length + ')';
    box.innerHTML = '';
    if (!keys.length) { var none = document.createElement('p'); none.className = 'hint'; none.textContent = 'Nothing dialed in on this browser yet.'; box.appendChild(none); return; }
    keys.forEach(function (k) {
      var r = all[k] || {}, row = document.createElement('div'); row.className = 'cal-saved-row';
      var lk = Object.keys(r.locked || {}), pg = Object.keys(r.progress || {});
      var p = document.createElement('p'); p.className = 'slice-settings-note';
      p.textContent = (k === here ? 'This one: ' : '') + keyWords(k) + ' - ' + (recordWords(r) || 'no values') + '. ' + lk.length + ' locked' +
        (lk.length ? ' (' + lk.join(', ') + ')' : '') + (pg.length ? ', a round on the plate for ' + pg.join(', ') : '') + (r.verified ? ', verified' : '') + '.';
      row.appendChild(p);
      if (k !== here) {
        var b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-secondary cal-saved-bring'; b.dataset.key = k; b.textContent = 'Bring here';
        b.title = 'Copy these values and locks into ' + who(ctx) + ' (this record stays where it is).';
        b.addEventListener('click', function () {
          var c = context();
          if (typeof confirm === 'function' && !confirm('Bring ' + keyWords(k) + ' into ' + who(c) + '?')) return;
          var rec = store.bring(k, c);
          if (rec) { applyRows(recordRows(rec)); render(); say('Brought into ' + who(c) + ': ' + (recordWords(rec) || 'its rounds') + '. The rows hold it.', false); }
        });
        row.appendChild(b);
      }
      box.appendChild(row);
    });
  }

  function offerRecord() {
    var rec = store.get(context());
    if (rec && recordWords(rec)) { applyRows(recordRows(rec)); say('Dialed in for ' + who(context()) + ': ' + recordWords(rec) + '. The rows hold it.', false); }
  }

  api.card = { bands: function (id, p) { var t = TEST_BY_ID[id], ctx = context(); return t.plan(ctx, p || t.params(ctx)).bands; }, context: context, mode: function (m) { if (m) setMode(m); return C.mode; }, putOnPlate: function (id) { return putOnPlate(TEST_BY_ID[id]); }, printLocked: function (id) { return printLocked(TEST_BY_ID[id]); },
               lock: function (id, value) { return lockWinner(TEST_BY_ID[id], value); },
               unlock: function (id) { return unlock(TEST_BY_ID[id]); }, useGoodBed: function (t) { return useGoodBed(t); }, render: render, store: store, exportCal: exportCal, importCalFile: importCalFile, takeFile: takeFile,
               busy: function () { return !!C.placing; } };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();

  return api;
});
