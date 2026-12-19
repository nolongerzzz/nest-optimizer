#!/usr/bin/env python3
"""Full validation battery for a triangle mesh (ASCII or binary STL).

Reports real numbers, not pass/fail booleans:
  triangles, unique welded vertices
  open / non-manifold / odd edge counts   (watertight evidence)
  signed volume (mm^3) and surface area   (orientation + solidity evidence)
  degenerate + sliver triangle counts     (seam-sliver evidence)
  inconsistent winding count              (boolean-boundary winding evidence)
  self-intersecting triangle pairs        (split coplanar vs piercing)

Usage:
  python3 tools/mesh_validate.py mesh.stl [--weld 1e-4] [--sliver-aspect 100]
                                          [--no-selfint] [--selfint-raw] [--json]
                                          [--gate] [--non-solid]
                                          [--min-wall 0.42] [--wall-probe 5]

--gate turns the numbers into a verdict (exit 1 on any failing check).
--non-solid declares the piece intentionally open (docs/NON-SOLID.md): the
  open-edge count leaves the verdict and the wall/gap check joins it. Nothing
  else changes - non-manifold edges, inconsistent winding, degenerate
  triangles and piercing self-intersections still fail, flag or no flag.
--min-wall enables the wall/gap check (see wall_thickness) at that threshold;
  --non-solid switches it on at 0.42 mm, one extrusion line at a 0.4 nozzle,
  the same figure nso_skin.js uses for its thinnest rib. --min-wall 0 turns
  it off again.

Self-intersection uses the Moller triangle/triangle overlap test over a uniform
spatial hash. Pairs sharing at least one welded vertex are skipped: adjacent
triangles touch by construction, so counting them would report every mesh as
self-intersecting. Coplanar overlaps are counted separately from true piercing
because a boolean seam legitimately produces coplanar contact, while a piercing
pair never is legitimate.

Stdlib only, to match tools/stl_watertight_check.py.

=========================================================================
CANONICAL self-intersection checker (consolidation, 2026-09-15)
=========================================================================
Three independent implementations existed. This file is the canonical one;
NSO_Repair.js carries a transcription of the same policy for the browser, and
tools/nso_selfint_equiv_test.js asserts the two agree pair-for-pair on every
fixture so they cannot drift again. The third copy, in tools/nso_fuse_testlib.js,
has been deleted.

Four policy axes separated the three. Each was settled by measurement, not by
which branch wrote its version first:

1. GEOMETRY UNDER TEST -- welded, not raw.
   The dominant axis, and the one nobody had written down. NSO_Repair scored
   the welded mesh; this file and the JS copy scored the raw soup. On the tape
   fixture at weld 1e-4 that is 187 piercing pairs against 3,073 -- a 16x
   spread, larger than the other three axes combined. Scoring the raw soup
   while using the weld for adjacency is incoherent, and it re-reports every
   hairline gap the weld just closed. Welded wins. --selfint-raw keeps the old
   behaviour for comparison.

2. ADJACENCY WELD -- radius weld at 1e-4, not a grid snap at 1e-5.
   Two changes. (a) 1e-5 is tolerance-poisoned on real parts: the tape reads
   1,406 open edges and Euler -297 at 1e-5, and 0 open edges and Euler 2 at
   1e-4. That is the same failure weld-eps1 fixed in NSO_weldEpsFor, whose
   measured safe plateau -- 2e-5 .. 3e-4 -- brackets 1e-4. fixtures/repair/
   synth_near_dup_vertex.stl is the clean demonstration: at any tol <= 2e-5 it
   reports 3 piercing pairs and Euler -3, at any tol >= 5e-5 it reports 0 and
   Euler 2, and it is a closed box. The 3 were false. (b) a bare grid snap is
   not a correct "within tol" test at any tol -- two vertices either side of a
   cell boundary never merge however close they are. See weld().

3. ENDPOINT TOUCH -- epsilon-tolerant, not strict.
   Two triangles whose Moller intervals meet at exactly one endpoint touch
   without penetrating. No existing fixture separates the two policies: they
   agree on all 13 across eps 1e-12 .. 1e-5, and differ only on the tape, by
   180 pairs in 3,254. The case that does separate them had to be built (see
   tools/nso_selfint_equiv_test.js, "endpoint" cases), and it decides it:
   strict calls a zero-overlap contact a pierce, and calls an overlap of 1e-12
   a pierce too. STL coordinates are float32, whose ULP is 9.5e-7 at 8 mm and
   1.2e-4 at 1500 mm, so an overlap that small is not geometry -- it is below
   what the file can represent. Strict is reporting its own rounding.

4. COPLANAR OVERLAP -- classified and reported, but kept out of the gate total.
   NSO_Repair deliberately dropped coplanar (docs/NSO_Repair.md "Coplanar
   overlap is not counted"), because counting it needs real 2D polygon overlap
   and a cheap test false-positives on ordinary adjacent geometry. This file
   has the real test -- separating-axis in the plane, strict separation, so
   edge-sharing and point-touching correctly do not overlap -- which retires
   that objection. Coplanar is therefore measured and reported. It stays a
   SEPARATE number rather than being folded into the piercing count, because
   NSO_Repair's repair gate is tuned against piercing and a boolean seam
   produces legitimate coplanar contact.

Broad phase is NOT one of the axes. A uniform hash and a BVH are both
conservative supersets feeding the same exact narrow-phase test, so the choice
is performance only and cannot change a count. It was verified rather than
assumed: NSO_Repair's BVH self-traversal was checked against brute force on
6,000 tape triangles and missed 0 of 39,816 box-overlapping pairs. Each keeps
the structure that suits it -- a hash here, the BVH there.
"""
from __future__ import annotations

import argparse
import bisect
import json
import math
import struct
import sys
from collections import defaultdict
from pathlib import Path


# ------------------------------------------------------- canonical tolerances

# Vertex weld radius, mm. Matches NSO_Repair.WELD_TOL. See axis 2 above.
WELD_TOL = 1e-4

# Plane-distance / interval-overlap epsilon, mm. Below this a triangle vertex
# counts as lying in the other triangle's plane, and an interval overlap counts
# as contact rather than penetration. See axis 3 above.
SELFINT_EPS = 1e-9


# ---------------------------------------------------------------- STL parsing

def parse_stl(path: Path):
    data = path.read_bytes()
    if data[:5].lower() == b"solid" and b"facet" in data[:300].lower():
        return parse_ascii(data.decode("utf-8", errors="replace"))
    return parse_binary(data)


def parse_ascii(text: str):
    tris, verts = [], []
    for line in text.splitlines():
        parts = line.strip().split()
        if len(parts) >= 4 and parts[0] == "vertex":
            verts.append(tuple(float(x) for x in parts[1:4]))
            if len(verts) == 3:
                tris.append(tuple(verts))
                verts = []
    return tris


def parse_binary(data: bytes):
    if len(data) < 84:
        return []
    n = struct.unpack_from("<I", data, 80)[0]
    tris, off = [], 84
    for _ in range(n):
        if off + 50 > len(data):
            break
        v = struct.unpack_from("<12f", data, off)
        tris.append((v[3:6], v[6:9], v[9:12]))
        off += 50
    return tris


# ------------------------------------------------------------ vector helpers

def sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0])


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def norm(a):
    return math.sqrt(dot(a, a))


# ------------------------------------------------------------------- measures

def tri_area(a, b, c):
    return norm(cross(sub(b, a), sub(c, a))) * 0.5


def signed_volume(tris):
    """Divergence-theorem volume. Positive for outward-facing CCW winding."""
    total = 0.0
    for a, b, c in tris:
        total += dot(a, cross(b, c))
    return total / 6.0


def aspect_ratio(a, b, c):
    """longest edge / (2 * inradius). Equilateral = 1. Sliver -> large."""
    ea, eb, ec = norm(sub(b, a)), norm(sub(c, b)), norm(sub(a, c))
    s = (ea + eb + ec) * 0.5
    area = tri_area(a, b, c)
    if area <= 0.0 or s <= 0.0:
        return float("inf")
    inradius = area / s
    if inradius <= 0.0:
        return float("inf")
    return max(ea, eb, ec) / (2.0 * inradius)


# ------------------------------------------------------------------ topology

def weld(tris, tol):
    """Map float coords -> integer vertex ids, merging anything within `tol`.

    Hash into tol-sized cells, then search the 27-cell neighbourhood and accept
    the first vertex within a true radius `tol`. The neighbourhood search is the
    point: a bare grid snap puts two vertices that straddle a cell boundary into
    different cells no matter how close they are, so it under-welds by an amount
    that depends on where the geometry happens to sit relative to the origin. On
    the tape fixture at tol 1e-5 a bare snap leaves 16,837 vertices and 1,406
    open edges where the radius weld leaves 16,585 and 570 -- 252 vertex pairs
    inside tolerance that the snap refused to merge. Radius weld matches
    NSO_Repair.weldToIndexed, which is what lets the two agree.
    """
    inv = 1.0 / tol
    tol2 = tol * tol
    cells, verts, index = defaultdict(list), [], []
    for tri in tris:
        row = []
        for p in tri:
            ci = (math.floor(p[0] * inv), math.floor(p[1] * inv), math.floor(p[2] * inv))
            vid = -1
            for di in (-1, 0, 1):
                if vid >= 0:
                    break
                for dj in (-1, 0, 1):
                    if vid >= 0:
                        break
                    for dk in (-1, 0, 1):
                        if vid >= 0:
                            break
                        for cand in cells.get((ci[0] + di, ci[1] + dj, ci[2] + dk), ()):
                            q = verts[cand]
                            d2 = ((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 +
                                  (p[2] - q[2]) ** 2)
                            if d2 <= tol2:
                                vid = cand
                                break
            if vid < 0:
                vid = len(verts)
                verts.append(p)
                cells[ci].append(vid)
            row.append(vid)
        index.append(tuple(row))
    return verts, index


def edge_report(index):
    """Undirected edge multiplicity, plus directed-edge winding consistency."""
    undirected = defaultdict(int)
    directed = defaultdict(int)
    for i, j, k in index:
        for u, v in ((i, j), (j, k), (k, i)):
            undirected[(u, v) if u < v else (v, u)] += 1
            directed[(u, v)] += 1

    open_e = sum(1 for n in undirected.values() if n == 1)
    nonman = sum(1 for n in undirected.values() if n > 2)
    odd = sum(1 for n in undirected.values() if n != 2)

    # A consistently wound closed surface traverses each edge once per
    # direction. Two triangles walking (u,v) the same way are flipped
    # relative to each other.
    bad_winding = sum(1 for e, n in directed.items() if n > 1)

    return {
        "unique_edges": len(undirected),
        "open_edges": open_e,
        "nonmanifold_edges": nonman,
        "odd_edges": odd,
        "inconsistent_winding_edges": bad_winding,
    }


# --------------------------------------------------- Moller tri/tri intersect

def _intervals(vp0, vp1, vp2, d0, d1, d2, d0d1, d0d2):
    """Project the segment where a triangle crosses the other's plane."""
    if d0d1 > 0.0:          # d0, d1 same side -> d2 is the lone vertex
        return _isect(vp2, vp0, vp1, d2, d0, d1)
    if d0d2 > 0.0:
        return _isect(vp1, vp0, vp2, d1, d0, d2)
    if d1 * d2 > 0.0 or d0 != 0.0:
        return _isect(vp0, vp1, vp2, d0, d1, d2)
    if d1 != 0.0:
        return _isect(vp1, vp0, vp2, d1, d0, d2)
    if d2 != 0.0:
        return _isect(vp2, vp0, vp1, d2, d0, d1)
    return None             # coplanar


def _isect(vp_lone, vp_a, vp_b, d_lone, d_a, d_b):
    t0 = vp_lone + (vp_a - vp_lone) * d_lone / (d_lone - d_a)
    t1 = vp_lone + (vp_b - vp_lone) * d_lone / (d_lone - d_b)
    return (t0, t1) if t0 <= t1 else (t1, t0)


def _coplanar_overlap(T1, T2, N, eps):
    """Do two coplanar triangles overlap with positive area?

    Dropped to 2D on the plane's dominant axis, then separating-axis over all
    six edge normals. Triangles that merely share an edge or touch at a point
    have a separating axis and are correctly reported as NOT overlapping --
    which is what makes the coplanar count mean something at a boolean seam.
    """
    drop, big = 0, abs(N[0])                # first of the largest, as max() picks
    if abs(N[1]) > big:
        drop, big = 1, abs(N[1])
    if abs(N[2]) > big:
        drop = 2
    ax, ay = (drop + 1) % 3, (drop + 2) % 3
    A = [(p[ax], p[ay]) for p in T1]
    B = [(p[ax], p[ay]) for p in T2]
    (a0x, a0y), (a1x, a1y), (a2x, a2y) = A
    (b0x, b0y), (b1x, b1y), (b2x, b2y) = B

    for poly in (A, B):
        for i in range(3):
            x0, y0 = poly[i]
            x1, y1 = poly[(i + 1) % 3]
            nx, ny = -(y1 - y0), (x1 - x0)
            L = math.hypot(nx, ny)
            if L < 1e-18:
                continue
            nx, ny = nx / L, ny / L
            pa0, pa1, pa2 = nx * a0x + ny * a0y, nx * a1x + ny * a1y, nx * a2x + ny * a2y
            pb0, pb1, pb2 = nx * b0x + ny * b0y, nx * b1x + ny * b1y, nx * b2x + ny * b2y
            if (max(pa0, pa1, pa2) <= min(pb0, pb1, pb2) + eps or
                    max(pb0, pb1, pb2) <= min(pa0, pa1, pa2) + eps):
                return False
    return True


def tri_tri_intersect(T1, T2, eps):
    """Returns 'pierce', 'coplanar', or None.

    Plane distances are divided by the triangle normal's length, so `eps` is a
    distance in mm and means the same thing for a 5e-3 mm sliver as for an
    80 mm face. Without that division the test is not even symmetric: a sliver
    has a tiny unnormalised normal, so every distance measured against ITS
    plane is tiny and gets zeroed, while the same pair measured against the big
    triangle's plane is not. On the tape fixture that made pair (21845, 22092)
    read 'coplanar' one way round and None the other, and which answer you got
    depended on the order the broad phase happened to visit the pair in. Both
    the hash here and the BVH in NSO_Repair.js visit pairs unordered, so the
    two disagreed on that one pair (7 coplanar against 6) until this was fixed.
    The interval arithmetic below is unaffected -- it uses only ratios of
    distances, and the normalisation cancels.
    """
    return _tri_tri_planes(T1, T2, _plane(T1), _plane(T2), eps)


def _plane(T):
    """(N, |N|, -N.V0) of triangle T, as tri_tri_intersect uses them."""
    V0, V1, V2 = T
    N = cross(sub(V1, V0), sub(V2, V0))
    return N, norm(N), -dot(N, V0)


def _tri_tri_planes(T1, T2, P1, P2, eps):
    """tri_tri_intersect with each triangle's _plane() supplied, so a broad
    phase that tests one triangle against many computes it once."""
    V0, V1, V2 = T1
    U0, U1, U2 = T2
    N1, L1, d1 = P1
    N2, L2, d2 = P2
    if L1 <= 0.0 or L2 <= 0.0:
        return None                                  # degenerate, counted apart

    # Written out longhand - this runs ~10 M times on welded_gaps.stl - with
    # every sum in the order dot()/cross() use, so every value is the same
    # double. `-eps < x < eps` is `abs(x) < eps`, NaN included.
    n10, n11, n12 = N1
    n20, n21, n22 = N2
    neps = -eps
    du0 = (n10 * U0[0] + n11 * U0[1] + n12 * U0[2] + d1) / L1
    du1 = (n10 * U1[0] + n11 * U1[1] + n12 * U1[2] + d1) / L1
    du2 = (n10 * U2[0] + n11 * U2[1] + n12 * U2[2] + d1) / L1
    if neps < du0 < eps: du0 = 0.0
    if neps < du1 < eps: du1 = 0.0
    if neps < du2 < eps: du2 = 0.0
    du0du1, du0du2 = du0 * du1, du0 * du2
    if du0du1 > 0.0 and du0du2 > 0.0:
        return None                                  # tri2 entirely one side

    dv0 = (n20 * V0[0] + n21 * V0[1] + n22 * V0[2] + d2) / L2
    dv1 = (n20 * V1[0] + n21 * V1[1] + n22 * V1[2] + d2) / L2
    dv2 = (n20 * V2[0] + n21 * V2[1] + n22 * V2[2] + d2) / L2
    if neps < dv0 < eps: dv0 = 0.0
    if neps < dv1 < eps: dv1 = 0.0
    if neps < dv2 < eps: dv2 = 0.0
    dv0dv1, dv0dv2 = dv0 * dv1, dv0 * dv2
    if dv0dv1 > 0.0 and dv0dv2 > 0.0:
        return None                                  # tri1 entirely one side

    # |N1 x N2| / (|N1||N2|) is the sine of the angle between the planes, so
    # this cutoff is an angle and not a size, same reasoning as above.
    # (The axis is the first of the largest |D[i]|, as max() picks it.)
    D = (n11 * n22 - n12 * n21, n12 * n20 - n10 * n22, n10 * n21 - n11 * n20)
    axis, big = 0, abs(D[0])
    if abs(D[1]) > big:
        axis, big = 1, abs(D[1])
    if abs(D[2]) > big:
        axis = 2
    if abs(D[axis]) / (L1 * L2) < 1e-20:
        # Parallel planes. Only the same plane can overlap, and only then if
        # the two triangles actually share area -- being coplanar is not by
        # itself a defect, so it must be tested, not assumed.
        if abs(dv0) > eps or abs(dv1) > eps or abs(dv2) > eps:
            return None
        return "coplanar" if _coplanar_overlap(T1, T2, N1, eps) else None

    i1 = _intervals(V0[axis], V1[axis], V2[axis], dv0, dv1, dv2, dv0dv1, dv0dv2)
    i2 = _intervals(U0[axis], U1[axis], U2[axis], du0, du1, du2, du0du1, du0du2)
    if i1 is None or i2 is None:
        return "coplanar" if _coplanar_overlap(T1, T2, N1, eps) else None

    # Touching exactly at an interval endpoint is contact, not penetration.
    if i1[1] <= i2[0] + eps or i2[1] <= i1[0] + eps:
        return None
    return "pierce"


def self_intersections(tris, index, eps, max_report, verts=None):
    """Spatial-hash broad phase + Moller narrow phase, skipping adjacent pairs.

    Geometry under test is the WELDED mesh (pass `verts`), not the raw soup.
    Using the weld to decide adjacency but the raw coordinates to decide
    intersection is incoherent -- it calls two vertices the same vertex for the
    skip test and different points for the overlap test -- and it reports every
    sub-tolerance wobble the weld just repaired. On the tape fixture at weld
    1e-4 the raw soup scores 3,073 piercing pairs and the welded mesh 187; the
    2,886 difference is entirely hairline gaps narrower than the weld radius.
    Pass verts=None to score the raw soup instead (--selfint-raw).
    """
    if verts is not None:
        tris = [(verts[i], verts[j], verts[k]) for i, j, k in index]
    n = len(tris)
    if n == 0:
        return {"pairs_tested": 0, "pierce": 0, "coplanar": 0, "examples": [],
                "adjacent_pairs_skipped": 0}

    # Cell size = mean triangle bounding-box diagonal, so a triangle spans
    # only a handful of cells regardless of mesh scale.
    diag_sum, boxes = 0.0, []
    for a, b, c in tris:
        lo = (min(a[0], b[0], c[0]), min(a[1], b[1], c[1]), min(a[2], b[2], c[2]))
        hi = (max(a[0], b[0], c[0]), max(a[1], b[1], c[1]), max(a[2], b[2], c[2]))
        boxes.append((lo, hi))
        diag_sum += norm(sub(hi, lo))
    cell = max(diag_sum / n, 1e-9)

    # THE DEFINITION. Every triangle goes in each cell of this hash that its
    # box touches. A pair is a candidate if some cell holds both, and each
    # candidate is visited once, in the order "for each cell in insertion
    # order, for each pair in it in index order", skipping pairs already
    # visited. A candidate sharing a welded vertex counts as adjacent; else,
    # if the boxes overlap to within eps it is tested, and the first
    # `max_report` hits in visit order are the examples.
    #
    # Walked literally that is every candidate pair: on
    # fixtures/welded_gaps.stl, whose long slivers make the cell 16.6 mm on a
    # 41 x 55 x 27 mm part, 162 M of them, ~45 s, and 12.6 GB when the
    # visited set was kept. The same counts and examples come from the pairs
    # that matter: adjacent pairs from each vertex's fan, tested pairs from a
    # sweep over overlapping boxes (any tested pair's boxes overlap), each kept
    # only if its two cell ranges meet. Hits are put back in visit order by the
    # first cell, in insertion order, that holds both.
    spans, rank = [], {}
    for lo, hi in boxes:
        x0, x1 = int(math.floor(lo[0] / cell)), int(math.floor(hi[0] / cell))
        y0, y1 = int(math.floor(lo[1] / cell)), int(math.floor(hi[1] / cell))
        z0, z1 = int(math.floor(lo[2] / cell)), int(math.floor(hi[2] / cell))
        spans.append((x0, x1, y0, y1, z0, z1))
        for ix in range(x0, x1 + 1):
            for iy in range(y0, y1 + 1):
                for iz in range(z0, z1 + 1):
                    key = (ix, iy, iz)
                    if key not in rank:
                        rank[key] = len(rank)

    def share_cell(a, b):
        A, B = spans[a], spans[b]
        return (A[0] <= B[1] and B[0] <= A[1] and A[2] <= B[3] and B[2] <= A[3]
                and A[4] <= B[5] and B[4] <= A[5])

    def first_cell(a, b):
        A, B = spans[a], spans[b]
        return min(rank[(ix, iy, iz)]
                   for ix in range(max(A[0], B[0]), min(A[1], B[1]) + 1)
                   for iy in range(max(A[2], B[2]), min(A[3], B[3]) + 1)
                   for iz in range(max(A[4], B[4]), min(A[5], B[5]) + 1))

    vsets = [set(row) for row in index]

    # Adjacent: pairs sharing a welded vertex, counted at the lowest vertex
    # they share so a pair sharing an edge is counted once.
    fans = defaultdict(list)
    for t, vs in enumerate(vsets):
        for v in vs:
            fans[v].append(t)
    adjacent = 0
    for v, fan in fans.items():
        m = len(fan)
        for i in range(m):
            a = fan[i]
            va = vsets[a]
            for j in range(i + 1, m):
                b = fan[j]
                common = va & vsets[b]
                if len(common) > 1 and min(common) != v:
                    continue
                if share_cell(a, b):
                    adjacent += 1

    # Tested: sweep along the axis with the fewest overlapping intervals.
    # Boxes are taken in order of their low end on that axis, and each is
    # compared with those after it until one starts beyond its high end; the
    # overlap test is the hash walk's own `h < l - eps` on the same doubles.
    def sweep_cost(k):
        starts = sorted(lo[k] for lo, _ in boxes)
        return sum(bisect.bisect_right(starts, hi[k] + eps) - bisect.bisect_left(starts, lo[k])
                   for lo, hi in boxes)
    k = min(range(3), key=sweep_cost)
    order = sorted(range(n), key=lambda t: boxes[t][0][k])
    # Per sorted position: each low end less eps (the very doubles the
    # overlap test compares against) and each high end, axis by axis.
    lxm = [boxes[t][0][0] - eps for t in order]
    lym = [boxes[t][0][1] - eps for t in order]
    lzm = [boxes[t][0][2] - eps for t in order]
    hx = [boxes[t][1][0] for t in order]
    hy = [boxes[t][1][1] for t in order]
    hz = [boxes[t][1][2] for t in order]
    lkm = (lxm, lym, lzm)[k]        # non-decreasing, since `order` sorts lo[k]
    planes = [_plane(T) for T in tris]
    tested, hits = 0, []
    for ii in range(n):
        p = order[ii]
        lpx, lpy, lpz = lxm[ii], lym[ii], lzm[ii]
        hpx, hpy, hpz = hx[ii], hy[ii], hz[ii]
        # Boxes after this one start at or above its low end, so they can
        # only fail to overlap it by starting beyond its high end on axis k -
        # which, the starts being sorted, is everything from `end` on.
        end = bisect.bisect_right(lkm, (hpx, hpy, hpz)[k], ii + 1)
        vp = vsets[p]
        for jj in [jj for jj in range(ii + 1, end)
                   if not (hpx < lxm[jj] or hx[jj] < lpx or
                           hpy < lym[jj] or hy[jj] < lpy or
                           hpz < lzm[jj] or hz[jj] < lpz)]:
            q = order[jj]
            if vp & vsets[q]:
                continue
            if not share_cell(p, q):
                continue
            a, b = (p, q) if p < q else (q, p)
            tested += 1
            hit = _tri_tri_planes(tris[a], tris[b], planes[a], planes[b], eps)
            if hit is not None:
                hits.append((a, b, hit))

    pierce = sum(1 for h in hits if h[2] == "pierce")
    coplanar = sum(1 for h in hits if h[2] == "coplanar")
    hits.sort(key=lambda h: (first_cell(h[0], h[1]), h[0], h[1]))
    examples = [{"a": a, "b": b, "kind": kind} for a, b, kind in hits[:max_report]]

    return {"pairs_tested": tested, "pierce": pierce, "coplanar": coplanar,
            "adjacent_pairs_skipped": adjacent, "examples": examples}


# ------------------------------------------------------------ wall / gap check

# One extrusion line at a 0.4 mm nozzle. nso_skin.js states the same default
# for its thinnest rib ("thinner and the slicer drops the rib"). A stated
# default, not a measured one.
#
# This used to be the only printability floor in the repo. It is now shared:
# nso_thickness.js is a JS port of wall_thickness() below, with the same floor
# (floorFor(0.4) == 0.42) and the same report, so the app can ask the question
# this file could only answer from a CLI. That port is checked against THIS
# implementation on every fixture in tools/nso_wall_thickness_test.js and must
# agree to 1e-9 - if you change the algorithm here, that test will tell you.
# See docs/WALL-THICKNESS.md.
NOZZLE_MIN_WALL = 0.42
WALL_PROBE = 5.0


def _ray_tri(orig, d, T, eps):
    """Moller-Trumbore. Distance along `d` (unit) to triangle T, or None."""
    a, b, c = T
    e1 = sub(b, a)
    e2 = sub(c, a)
    p = cross(d, e2)
    det = dot(e1, p)
    if -1e-14 < det < 1e-14:
        return None
    inv = 1.0 / det
    s = sub(orig, a)
    u = dot(s, p) * inv
    if u < -eps or u > 1.0 + eps:
        return None
    q = cross(s, e1)
    v = dot(d, q) * inv
    if v < -eps or u + v > 1.0 + eps:
        return None
    t = dot(e2, q) * inv
    return t if t > eps else None


def _dda(o, d, cell, inv):
    """Cells of a uniform grid pierced by the ray o + d*s, in order, each with
    the ray parameter at which it is entered (0 for the first). Unbounded:
    the caller stops it."""
    ci = [int(math.floor(o[k] * inv)) for k in range(3)]
    step, t_max, t_delta = [0, 0, 0], [float("inf")] * 3, [float("inf")] * 3
    for k in range(3):
        if d[k] > 1e-15:
            step[k] = 1
            t_max[k] = ((ci[k] + 1) * cell - o[k]) / d[k]
            t_delta[k] = cell / d[k]
        elif d[k] < -1e-15:
            step[k] = -1
            t_max[k] = (ci[k] * cell - o[k]) / d[k]
            t_delta[k] = -cell / d[k]
    entry = 0.0
    while True:
        yield (ci[0], ci[1], ci[2]), entry
        k = min(range(3), key=lambda i: t_max[i])
        entry = t_max[k]
        ci[k] += step[k]
        t_max[k] += t_delta[k]


def _split_poly(P, k, c):
    """Cut polygon P by the plane x_k = c into its two closed sides."""
    lo, hi = [], []
    n = len(P)
    for i in range(n):
        p, q = P[i], P[(i + 1) % n]
        pk, qk = p[k], q[k]
        if pk <= c:
            lo.append(p)
        if pk >= c:
            hi.append(p)
        if (pk < c < qk) or (qk < c < pk):
            f = (c - pk) / (qk - pk)
            x = (p[0] + f * (q[0] - p[0]), p[1] + f * (q[1] - p[1]), p[2] + f * (q[2] - p[2]))
            x = x[:k] + (c,) + x[k + 1:]
            lo.append(x)
            hi.append(x)
    return lo, hi


def _fine_cells(T, fcell, finv, slack):
    """Cells of the fine wall grid that triangle T must be registered in: every
    cell within `slack` of a point of T, give or take a cell's slack margin.
    T is cut along grid planes until each piece's slack-grown box spans at
    most three cells per axis, and those boxes are registered. A bounding box
    alone would put a diagonal 17 mm sliver in hundreds of cells it never
    touches; the pieces put it in about the cells it passes through."""
    cells = set()
    stack = [list(T)]
    while stack:
        P = stack.pop()
        c0, c1 = [], []
        for k in range(3):
            lo = min(p[k] for p in P)
            hi = max(p[k] for p in P)
            c0.append(int(math.floor((lo - slack) * finv)))
            c1.append(int(math.floor((hi + slack) * finv)))
        k = max(range(3), key=lambda i: c1[i] - c0[i])
        if c1[k] - c0[k] > 2:
            cut = ((c0[k] + c1[k] + 1) // 2) * fcell
            lo_side, hi_side = _split_poly(P, k, cut)
            if lo_side:
                stack.append(lo_side)
            if hi_side:
                stack.append(hi_side)
            continue
        for ix in range(c0[0], c1[0] + 1):
            for iy in range(c0[1], c1[1] + 1):
                for iz in range(c0[2], c1[2] + 1):
                    cells.add((ix, iy, iz))
    return cells


def _wall_ray_coarse(t, o, d, tris, vsets, grid, cell, inv, probe, eps):
    """The wall ray as specified: walk the coarse hash cell by cell, test every
    triangle the first time a cell offers it, stop once the next cell starts
    beyond the closest hit. Returns (distance, hit face) or (None, None)."""
    best, best_u = None, None
    seen = set()
    for ci, entry in _dda(o, d, cell, inv):
        if entry > probe or (best is not None and entry > best):
            break
        for u in grid.get(ci, ()):
            if u == t or u in seen:
                continue
            seen.add(u)
            if vsets[u] & vsets[t]:
                continue
            s = _ray_tri(o, d, tris[u], eps)
            if s is not None and s <= probe and (best is None or s < best):
                best, best_u = s, u
    return best, best_u


def _wall_ray_fine(t, o, d, pre, vsets, fgrid, fcell, finv, slack,
                   spans, cell, inv, probe, eps):
    """The same answer as _wall_ray_coarse, from far fewer ray tests.

    Every triangle whose ray test can succeed within the probe is collected
    from a fine grid in which each triangle is registered piece by piece (see
    wall_thickness), so a long sliver sits in the few cells it passes through
    rather than every cell of its bounding box. That gives the closest hit
    distance s. Which face is reported for it, when several tie, depends on the
    order the coarse walk meets them, so that walk is replayed over just the
    tied faces, using the coarse cell ranges they are registered under. The
    coarse walk reaches the first of them, since it only stops at a cell
    entered beyond its best so far and nothing is closer than s. Returns
    (None, None) for a sheet, or False when the replay finds no tied face on
    the coarse walk, which sends the ray back to _wall_ray_coarse.
    """
    hits, smin = {}, None
    seen = {t}
    vt = vsets[t]
    ox, oy, oz = o
    dx, dy, dz = d
    for fc, entry in _dda(o, d, fcell, finv):
        if entry > probe + slack or (smin is not None and entry > smin + slack):
            break
        for u in fgrid.get(fc, ()):
            if u in seen:
                continue
            seen.add(u)
            if vsets[u] & vt:
                continue
            # _ray_tri(o, d, tris[u], eps) inlined over the precomputed corner
            # and edges: the same operations in the same order, so the same
            # bits. This line runs some 20 M times on welded_gaps.stl.
            ax, ay, az, e1x, e1y, e1z, e2x, e2y, e2z = pre[u]
            px = dy * e2z - dz * e2y
            py = dz * e2x - dx * e2z
            pz = dx * e2y - dy * e2x
            det = e1x * px + e1y * py + e1z * pz
            if -1e-14 < det < 1e-14:
                continue
            rdet = 1.0 / det
            sx, sy, sz = ox - ax, oy - ay, oz - az
            bu = (sx * px + sy * py + sz * pz) * rdet
            if bu < -eps or bu > 1.0 + eps:
                continue
            qx = sy * e1z - sz * e1y
            qy = sz * e1x - sx * e1z
            qz = sx * e1y - sy * e1x
            bv = (dx * qx + dy * qy + dz * qz) * rdet
            if bv < -eps or bu + bv > 1.0 + eps:
                continue
            s = (e2x * qx + e2y * qy + e2z * qz) * rdet
            if eps < s <= probe:
                hits[u] = s
                if smin is None or s < smin:
                    smin = s
    if smin is None:
        return None, None
    ties = sorted(u for u, s in hits.items() if s == smin)
    for ci, entry in _dda(o, d, cell, inv):
        if entry > smin:
            break
        for u in ties:
            x0, x1, y0, y1, z0, z1 = spans[u]
            if x0 <= ci[0] <= x1 and y0 <= ci[1] <= y1 and z0 <= ci[2] <= z1:
                return smin, u
    return False


def wall_thickness(index, verts, min_wall, probe, eps, max_report):
    """Distance from each face to the nearest surface BEHIND it.

    From every triangle's centroid a ray is cast along the inward normal (the
    side the material is on for an outward-wound surface) and stopped at the
    first triangle it meets within `probe` mm, ignoring the source triangle
    and anything sharing a welded vertex with it. On a shell with two coherent
    sides - a cup, a thin-walled toy - that distance is the wall thickness,
    measured on the dimension that matters for an open piece instead of the
    closure it was never meant to have. A face that meets nothing within the
    probe is a SHEET: a single-surface vase-mode wall whose width the slicer
    decides, or a wall thicker than the probe. Sheets are counted, not failed.

    The ray does not ask which way the hit triangle faces. Behind a real wall
    the nearest surface is always its far side, so a thin wall can never be
    missed; what the test can additionally report is a thin GAP - two sheets
    closer than a line width, which an FDM printer fuses into one. On a woven
    sheet that number is the crossing clearance, and it matters for the same
    reason. The name is `wall` because that is what it is on a shell; read it
    as "nearest surface behind" on anything else.

    Below `min_wall` (less one weld radius of float32 slack) counts as thin.
    Broad phase is the same uniform hash as
    the self-intersection test, walked cell by cell along the ray (3D DDA) and
    stopped as soon as the next cell starts beyond the closest hit so far
    (_wall_ray_coarse; nso_thickness.js ports exactly this). The same answer
    is found faster on a finer grid (_wall_ray_fine), which falls back to the
    coarse walk for any ray it cannot settle; see the note below.
    """
    tris = [(verts[i], verts[j], verts[k]) for i, j, k in index]
    n = len(tris)
    out = {"threshold_mm": min_wall, "probe_mm": probe, "faces_measured": 0,
           "thin_faces": 0, "sheet_faces": 0, "min_wall_mm": None,
           "examples": []}
    if n == 0 or not (probe > 0):
        return out

    diag_sum, boxes = 0.0, []
    for a, b, c in tris:
        lo = (min(a[0], b[0], c[0]), min(a[1], b[1], c[1]), min(a[2], b[2], c[2]))
        hi = (max(a[0], b[0], c[0]), max(a[1], b[1], c[1]), max(a[2], b[2], c[2]))
        boxes.append((lo, hi))
        diag_sum += norm(sub(hi, lo))
    cell = max(diag_sum / n, 1e-9)
    inv = 1.0 / cell

    grid = defaultdict(list)
    spans = []
    for t, (lo, hi) in enumerate(boxes):
        x0, x1 = int(math.floor(lo[0] * inv)), int(math.floor(hi[0] * inv))
        y0, y1 = int(math.floor(lo[1] * inv)), int(math.floor(hi[1] * inv))
        z0, z1 = int(math.floor(lo[2] * inv)), int(math.floor(hi[2] * inv))
        spans.append((x0, x1, y0, y1, z0, z1))
        for ix in range(x0, x1 + 1):
            for iy in range(y0, y1 + 1):
                for iz in range(z0, z1 + 1):
                    grid[(ix, iy, iz)].append(t)

    # The coarse hash above defines the answer (_wall_ray_coarse); the fine
    # grid below only finds it faster (_wall_ray_fine). With the cell at the
    # mean bounding-box diagonal, a mesh of long slivers gets cells far longer
    # than the probe and buckets of thousands: fixtures/welded_gaps.stl
    # (3 um x 17-27 mm triangles) has 22 cells of up to 9,478 triangles, and
    # this pass took ~270 s there; ~13 s on the fine grid.
    #
    # The fine cell is at most a quarter of the probe. Each triangle is
    # registered in every cell within `slack` of it (_fine_cells), so a ray
    # meets every triangle it can hit in a cell entered no later than the hit.
    # `slack` - a thousandth of a cell plus four eps of the longest edge -
    # covers _ray_tri's eps band around a triangle and the rounding of the hit
    # point. What it does not cover is a ray lying almost exactly in a
    # triangle's plane, whose determinant sits just above _ray_tri's 1e-14
    # floor: there the computed distance is mostly rounding and need not be
    # near the triangle at all. No fixture has such a hit: every ray of every
    # STL under fixtures/ and library/ gave the same (distance, face) both
    # ways, at probes of 1, 5 and 20 mm, when this was written.
    fcell = min(cell, probe / 4.0)
    finv = 1.0 / fcell
    longest = max((max(norm(sub(b, a)), norm(sub(c, b)), norm(sub(a, c))) for a, b, c in tris),
                  default=0.0)
    slack = fcell * 1e-3 + 4.0 * eps * longest
    fgrid = defaultdict(list)
    for t, T in enumerate(tris):
        for key in _fine_cells(T, fcell, finv, slack):
            fgrid[key].append(t)

    pre = [a + sub(b, a) + sub(c, a) for a, b, c in tris]
    vsets = [set(row) for row in index]
    best_all = None
    for t in range(n):
        a, b, c = tris[t]
        N = cross(sub(b, a), sub(c, a))
        L = norm(N)
        if L <= 0.0:
            continue                                   # degenerate, counted apart
        d = (-N[0] / L, -N[1] / L, -N[2] / L)          # inward
        o = ((a[0] + b[0] + c[0]) / 3.0, (a[1] + b[1] + c[1]) / 3.0, (a[2] + b[2] + c[2]) / 3.0)

        res = _wall_ray_fine(t, o, d, pre, vsets, fgrid, fcell, finv, slack,
                             spans, cell, inv, probe, eps)
        if res is False:
            res = _wall_ray_coarse(t, o, d, tris, vsets, grid, cell, inv, probe, eps)
        best, best_u = res

        out["faces_measured"] += 1
        if best is None:
            out["sheet_faces"] += 1
            continue
        if best_all is None or best < best_all:
            best_all = best
        # A wall built AT the threshold passes: float32 coordinates put a
        # 0.42 mm rib at 0.419998, and that is the file's rounding, not a
        # thin wall. One weld radius of slack, the same figure used everywhere
        # else in this file for "the same point".
        if best < min_wall - WELD_TOL:
            out["thin_faces"] += 1
            if len(out["examples"]) < max_report:
                out["examples"].append({"face": t, "hit": best_u, "mm": round(best, 5)})
    out["min_wall_mm"] = best_all
    return out


# ------------------------------------------------------------------- verdict

def verdict(r, non_solid):
    """The checks that decide pass/fail, and the ONE that the flag removes.

    Kept as a list so the split is readable in one place and cannot drift
    into a blanket bypass: every entry but `open edges` applies whether or
    not the piece is declared non-solid. See docs/NON-SOLID.md.
    """
    fails = []
    if r["nonmanifold_edges"]:
        fails.append("non-manifold edges %d" % r["nonmanifold_edges"])
    if r["inconsistent_winding_edges"]:
        fails.append("inconsistent winding %d" % r["inconsistent_winding_edges"])
    if r["degenerate_tris"]:
        fails.append("degenerate triangles %d" % r["degenerate_tris"])
    si = r.get("self_intersection")
    if si and si["pierce"]:
        fails.append("self-intersecting (piercing) pairs %d" % si["pierce"])
    if not non_solid and r["open_edges"]:
        fails.append("open edges %d (declare --non-solid if intentional)" % r["open_edges"])
    w = r.get("wall")
    if w and w["thin_faces"]:
        fails.append("wall/gap under %g mm on %d face(s), thinnest %.3f mm"
                     % (w["threshold_mm"], w["thin_faces"], w["min_wall_mm"]))
    return fails


# ----------------------------------------------------------------------- main

def validate(path: Path, weld_tol: float, sliver_aspect: float,
             do_selfint: bool, eps: float, selfint_raw: bool = False,
             non_solid: bool = False, min_wall: float = 0.0,
             wall_probe: float = WALL_PROBE):
    tris = parse_stl(path)
    verts, index = weld(tris, weld_tol)

    degen, slivers, area = 0, 0, 0.0
    worst_aspect = 0.0
    for a, b, c in tris:
        ar = tri_area(a, b, c)
        area += ar
        if ar < 1e-12:
            degen += 1
            continue
        asp = aspect_ratio(a, b, c)
        if asp > worst_aspect:
            worst_aspect = asp
        if asp > sliver_aspect:
            slivers += 1

    lo = [min(p[i] for t in tris for p in t) for i in range(3)] if tris else [0, 0, 0]
    hi = [max(p[i] for t in tris for p in t) for i in range(3)] if tris else [0, 0, 0]

    out = {
        "file": str(path),
        "triangles": len(tris),
        "welded_vertices": len(verts),
        "weld_tol": weld_tol,
        "bbox_min": [round(v, 6) for v in lo],
        "bbox_max": [round(v, 6) for v in hi],
        "bbox_size": [round(hi[i] - lo[i], 6) for i in range(3)],
        "signed_volume": signed_volume(tris),
        "surface_area": area,
        "degenerate_tris": degen,
        "sliver_tris": slivers,
        "sliver_aspect_threshold": sliver_aspect,
        "worst_aspect_ratio": worst_aspect,
    }
    out.update(edge_report(index))
    # Euler characteristic V - E + F; a closed genus-0 solid gives 2.
    out["euler_characteristic"] = len(verts) - out["unique_edges"] + len(tris)
    if do_selfint:
        out["self_intersection"] = self_intersections(
            tris, index, eps, 8, None if selfint_raw else verts)
        out["self_intersection"]["geometry"] = "raw" if selfint_raw else "welded"
    out["non_solid"] = bool(non_solid)
    if min_wall and min_wall > 0:
        out["wall"] = wall_thickness(index, verts, min_wall, wall_probe, eps, 8)
    out["verdict_fails"] = verdict(out, non_solid)
    out["verdict"] = "PASS" if not out["verdict_fails"] else "FAIL"
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("stl")
    ap.add_argument("--weld", type=float, default=WELD_TOL)
    ap.add_argument("--sliver-aspect", type=float, default=100.0)
    ap.add_argument("--eps", type=float, default=SELFINT_EPS)
    ap.add_argument("--no-selfint", action="store_true")
    ap.add_argument("--selfint-raw", action="store_true",
                    help="score self-intersection on the raw soup instead of "
                         "the welded mesh (pre-consolidation behaviour)")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--gate", action="store_true",
                    help="exit 1 if any verdict check fails")
    ap.add_argument("--non-solid", action="store_true",
                    help="the piece is intentionally open: open edges leave the "
                         "verdict, the wall/gap check joins it (docs/NON-SOLID.md)")
    ap.add_argument("--min-wall", type=float, default=None,
                    help="wall/gap threshold in mm (default off; --non-solid "
                         "defaults it to %g; 0 disables)" % NOZZLE_MIN_WALL)
    ap.add_argument("--wall-probe", type=float, default=WALL_PROBE,
                    help="how far behind a face to look for the far wall, mm")
    args = ap.parse_args()
    min_wall = args.min_wall
    if min_wall is None:
        min_wall = NOZZLE_MIN_WALL if args.non_solid else 0.0

    path = Path(args.stl)
    if not path.exists():
        print("missing file", path, file=sys.stderr)
        return 2

    r = validate(path, args.weld, args.sliver_aspect, not args.no_selfint,
                 args.eps, args.selfint_raw, args.non_solid, min_wall,
                 args.wall_probe)
    rc = 1 if (args.gate and r["verdict_fails"]) else 0
    if args.json:
        print(json.dumps(r, indent=2))
        return rc

    print(f"file                      {r['file']}")
    print(f"triangles                 {r['triangles']}")
    print(f"welded_vertices           {r['welded_vertices']}  (tol {r['weld_tol']})")
    print(f"bbox_size                 {r['bbox_size']}")
    print(f"signed_volume             {r['signed_volume']:.6f} mm^3")
    print(f"surface_area              {r['surface_area']:.6f} mm^2")
    print(f"unique_edges              {r['unique_edges']}")
    print(f"open_edges                {r['open_edges']}")
    print(f"nonmanifold_edges         {r['nonmanifold_edges']}")
    print(f"odd_edges                 {r['odd_edges']}")
    print(f"inconsistent_winding      {r['inconsistent_winding_edges']}")
    print(f"euler_characteristic      {r['euler_characteristic']}")
    print(f"degenerate_tris           {r['degenerate_tris']}")
    print(f"sliver_tris(aspect>{r['sliver_aspect_threshold']:g})  {r['sliver_tris']}")
    print(f"worst_aspect_ratio        {r['worst_aspect_ratio']:.3f}")
    si = r.get("self_intersection")
    if si:
        print(f"selfint_geometry          {si['geometry']}")
        print(f"selfint_pairs_tested      {si['pairs_tested']}")
        print(f"selfint_adjacent_skipped  {si['adjacent_pairs_skipped']}")
        print(f"selfint_piercing          {si['pierce']}")
        print(f"selfint_coplanar          {si['coplanar']}")
        for ex in si["examples"]:
            print(f"  example {ex['kind']}: tri {ex['a']} vs tri {ex['b']}")
    w = r.get("wall")
    if w:
        mw = "none within probe" if w["min_wall_mm"] is None else f"{w['min_wall_mm']:.4f} mm"
        print(f"wall_threshold            {w['threshold_mm']:g} mm (probe {w['probe_mm']:g} mm)")
        print(f"wall_min                  {mw}")
        print(f"wall_thin_faces           {w['thin_faces']}")
        print(f"wall_sheet_faces          {w['sheet_faces']}  (nothing behind within probe)")
        for ex in w["examples"]:
            print(f"  example thin: tri {ex['face']} -> tri {ex['hit']} at {ex['mm']} mm")
    print(f"non_solid                 {'yes' if r['non_solid'] else 'no'}")
    print(f"verdict                   {r['verdict']}" +
          (("  [" + "; ".join(r["verdict_fails"]) + "]") if r["verdict_fails"] else ""))
    return rc


if __name__ == "__main__":
    sys.exit(main())
