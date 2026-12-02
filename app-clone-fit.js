/* CLONE INTO THE GAPS: a shape-aware free spot for Clone.

   cloneSelectedModel() (app-core.js) first tries its tidy rule: a row beside
   the original, judged by bounding boxes. On a plate that is already nested -
   stars turned and tucked into each other - every row's box reaches the edge,
   so that rule reports "no room" while there is plainly room between the
   real shapes. This is the fallback it asks then.

   How: the plate is rasterised (cell ~0.5 mm) from the real triangles of every
   placed piece as posed, projected straight down. A distance transform gives,
   for every cell, how far it is from the nearest piece. The clone's own
   silhouette is rasterised once and turned in 5-degree steps; a spot is good
   when every cell of the turned silhouette is on the plate and at least `gap`
   from every piece. The spot nearest `near` wins (all turns are tried at each
   spot before moving further away). After a clone is placed its silhouette is
   added to the plate, so the next clone in the same press fits around it.

   window.nsoCloneFitter(model, plate, gap) -> { find(near), occupy(spot) } or null
     find(near)   -> { x, z, rotY } or null   (rotY: the turn for p.rotY)
     occupy(spot) -> marks the clone placed at spot as taken                    */
(function () {
  'use strict';

  function rasterTri(grid, W, H, ax, az, bx, bz, cx, cz) {
    // cell (i, j) centre is at (i + 0.5, j + 0.5) in these units
    let i0 = Math.max(0, Math.floor(Math.min(ax, bx, cx) - 0.5));
    let i1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx) - 0.5));
    let j0 = Math.max(0, Math.floor(Math.min(az, bz, cz) - 0.5));
    let j1 = Math.min(H - 1, Math.ceil(Math.max(az, bz, cz) - 0.5));
    if (i0 > i1 || j0 > j1) return;
    const area = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    if (Math.abs(area) < 1e-12) {
      // a sliver seen edge-on: mark the cells under its vertices
      [[ax, az], [bx, bz], [cx, cz]].forEach(([x, z]) => {
        const i = Math.floor(x), j = Math.floor(z);
        if (i >= 0 && i < W && j >= 0 && j < H) grid[j * W + i] = 1;
      });
      return;
    }
    const s = area > 0 ? 1 : -1;
    for (let j = j0; j <= j1; j++) {
      const pz = j + 0.5;
      for (let i = i0; i <= i1; i++) {
        const px = i + 0.5;
        const w0 = s * ((bx - ax) * (pz - az) - (bz - az) * (px - ax));
        const w1 = s * ((cx - bx) * (pz - bz) - (cz - bz) * (px - bx));
        const w2 = s * ((ax - cx) * (pz - cz) - (az - cz) * (px - cx));
        if (w0 >= -1e-9 && w1 >= -1e-9 && w2 >= -1e-9) grid[j * W + i] = 1;
      }
    }
    // tiny triangles that cover no cell centre still mark their vertex cells
    if (i1 - i0 <= 1 && j1 - j0 <= 1) {
      [[ax, az], [bx, bz], [cx, cz]].forEach(([x, z]) => {
        const i = Math.floor(x), j = Math.floor(z);
        if (i >= 0 && i < W && j >= 0 && j < H) grid[j * W + i] = 1;
      });
    }
  }

  /* Rasterise a geometry's triangles, under matrix `m` (THREE.Matrix4), into
     grid cells: world x -> (x - ox) / cs, world z -> (z - oz) / cs. */
  function rasterGeometry(grid, W, H, geo, m, ox, oz, cs) {
    const pos = geo.attributes && geo.attributes.position;
    if (!pos) return;
    const e = m.elements;
    const n = pos.count;
    const X = new Float64Array(n), Z = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      const x = pos.getX(k), y = pos.getY(k), z = pos.getZ(k);
      X[k] = ((e[0] * x + e[4] * y + e[8] * z + e[12]) - ox) / cs;
      Z[k] = ((e[2] * x + e[6] * y + e[10] * z + e[14]) - oz) / cs;
    }
    const idx = geo.index ? geo.index.array : null;
    const tris = idx ? idx.length / 3 : n / 3;
    for (let t = 0; t < tris; t++) {
      const a = idx ? idx[3 * t] : 3 * t, b = idx ? idx[3 * t + 1] : 3 * t + 1, c = idx ? idx[3 * t + 2] : 3 * t + 2;
      rasterTri(grid, W, H, X[a], Z[a], X[b], Z[b], X[c], Z[c]);
    }
  }

  /* Squared Euclidean distance (in cells) from every cell to the nearest set
     cell. Felzenszwalb & Huttenlocher, separable. */
  function edt(grid, W, H) {
    const INF = 1e20;
    const f = new Float64Array(Math.max(W, H));
    const d = new Float64Array(Math.max(W, H));
    const v = new Int32Array(Math.max(W, H));
    const zz = new Float64Array(Math.max(W, H) + 1);
    const out = new Float64Array(W * H);
    for (let k = 0; k < W * H; k++) out[k] = grid[k] ? 0 : INF;
    function pass(n) {
      let k = 0; v[0] = 0; zz[0] = -INF; zz[1] = INF;
      for (let q = 1; q < n; q++) {
        let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
        while (s <= zz[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
        k++; v[k] = q; zz[k] = s; zz[k + 1] = INF;
      }
      k = 0;
      for (let q = 0; q < n; q++) {
        while (zz[k + 1] < q) k++;
        d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
      }
    }
    for (let i = 0; i < W; i++) {
      for (let j = 0; j < H; j++) f[j] = out[j * W + i];
      pass(H);
      for (let j = 0; j < H; j++) out[j * W + i] = d[j];
    }
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) f[i] = out[j * W + i];
      pass(W);
      for (let i = 0; i < W; i++) out[j * W + i] = d[i];
    }
    return out;
  }

  function nsoCloneFitter(model, plate, gap, opts) {
    if (!model || !model.geometry || typeof THREE === 'undefined' || !plate) return null;
    const o = opts || {};
    const placedList = o.placed || (typeof state !== 'undefined' ? state.placed : []) || [];
    const cs = Math.max(0.5, Math.max(plate.w, plate.d) / 400);
    const W = Math.max(1, Math.round(plate.w / cs)), H = Math.max(1, Math.round(plate.d / cs));
    const ox = -plate.w / 2, oz = -plate.d / 2;
    const occ = new Uint8Array(W * H);
    placedList.forEach(p => {
      if (!p || !p.mesh || !p.mesh.geometry) return;
      p.mesh.updateMatrix();
      rasterGeometry(occ, W, H, p.mesh.geometry, p.mesh.matrix, ox, oz, cs);
    });
    // a cell must be this far (in cells, squared) from any piece; +0.75 cell covers the raster's own error
    const need = (gap / cs + 0.75);
    const need2 = need * need;
    let dist = edt(occ, W, H);

    /* The clone's silhouette, flat, at a finer cell; turned copies are
       sampled from it. */
    const fcs = cs / 2;
    const geo = model.geometry;
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    const R = Math.max(Math.hypot(bb.min.x, bb.min.z), Math.hypot(bb.max.x, bb.min.z),
      Math.hypot(bb.min.x, bb.max.z), Math.hypot(bb.max.x, bb.max.z)) + 2 * cs;
    const FN = Math.ceil(2 * R / fcs);
    const base = new Uint8Array(FN * FN);
    rasterGeometry(base, FN, FN, geo, new THREE.Matrix4(), -R, -R, fcs);
    const inBase = (x, z) => {
      const i = Math.floor((x + R) / fcs), j = Math.floor((z + R) / fcs);
      return i >= 0 && i < FN && j >= 0 && j < FN && base[j * FN + i] === 1;
    };
    const STEP = (o.stepDeg || 5) * Math.PI / 180;
    const NA = Math.round(2 * Math.PI / STEP);
    const masks = [];
    const rN = Math.ceil(R / cs);
    for (let a = 0; a < NA; a++) {
      const ang = a * STEP;
      // THREE: rotation.y = ang maps local (x, z) to world (x cos + z sin, -x sin + z cos)
      const c = Math.cos(ang), s = Math.sin(ang);
      const di = [], dj = [];
      for (let j = -rN; j <= rN; j++) {
        for (let i = -rN; i <= rN; i++) {
          const wx = i * cs, wz = j * cs;
          // inverse turn: local = R(-ang) * world
          const lx = wx * c - wz * s, lz = wx * s + wz * c;
          if (inBase(lx, lz)) { di.push(i); dj.push(j); }
        }
      }
      if (!di.length) continue;
      // check order: spread over the shape so a collision is found early
      const n = di.length, order = [];
      const stride = 7919 % n || 1;
      const seen = new Uint8Array(n);
      for (let k = 0, p = 0; k < n; k++) { while (seen[p]) p = (p + 1) % n; seen[p] = 1; order.push(p); p = (p + stride) % n; }
      const DI = new Int32Array(n), DJ = new Int32Array(n);
      order.forEach((q, k) => { DI[k] = di[q]; DJ[k] = dj[q]; });
      let mi0 = Infinity, mi1 = -Infinity, mj0 = Infinity, mj1 = -Infinity;
      for (let k = 0; k < n; k++) {
        if (DI[k] < mi0) mi0 = DI[k]; if (DI[k] > mi1) mi1 = DI[k];
        if (DJ[k] < mj0) mj0 = DJ[k]; if (DJ[k] > mj1) mj1 = DJ[k];
      }
      masks.push({ rotY: ang, DI, DJ, mi0, mi1, mj0, mj1 });
    }
    if (!masks.length) return null;

    function fits(mk, ci, cj) {
      if (ci + mk.mi0 < 0 || ci + mk.mi1 >= W || cj + mk.mj0 < 0 || cj + mk.mj1 >= H) return false;
      const DI = mk.DI, DJ = mk.DJ;
      for (let k = 0; k < DI.length; k++) {
        if (dist[(cj + DJ[k]) * W + ci + DI[k]] < need2) return false;
      }
      return true;
    }

    function find(near) {
      const nx = near && isFinite(near.x) ? near.x : 0, nz = near && isFinite(near.z) ? near.z : 0;
      const ti = (nx - ox) / cs - 0.5, tj = (nz - oz) / cs - 0.5;
      const N = W * H;
      const keys = new Float64Array(N);
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) keys[j * W + i] = (i - ti) * (i - ti) + (j - tj) * (j - tj);
      const ord = new Uint32Array(N);
      for (let k = 0; k < N; k++) ord[k] = k;
      ord.sort((a, b) => keys[a] - keys[b]);
      for (let k = 0; k < N; k++) {
        const cell = ord[k], ci = cell % W, cj = (cell - ci) / W;
        for (let m = 0; m < masks.length; m++) {
          if (fits(masks[m], ci, cj)) {
            return { x: ox + (ci + 0.5) * cs, z: oz + (cj + 0.5) * cs, rotY: masks[m].rotY, ci, cj, m };
          }
        }
      }
      return null;
    }

    function occupy(spot) {
      const mk = masks[spot.m];
      if (!mk) return;
      for (let k = 0; k < mk.DI.length; k++) occ[(spot.cj + mk.DJ[k]) * W + spot.ci + mk.DI[k]] = 1;
      dist = edt(occ, W, H);
    }

    return { find, occupy, cell: cs };
  }

  window.nsoCloneFitter = nsoCloneFitter;
})();
