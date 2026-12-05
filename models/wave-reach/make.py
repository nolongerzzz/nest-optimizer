"""Wave overhang test pieces (docs/SLICER.md "Wave overhangs"): short posts, the overhang the subject.

  wave_reach_<L>.stl  an L in side view: a 6 mm thick, 20 mm wide post 5 mm tall, a 2 mm plate straight out
                      L mm from its top (10, 20, 30, 40) - the fronts straight lines, how far they reach
  wave_mushroom.stl   a 12 mm round post 5 mm tall under a 36 mm square plate 2 mm thick - the fronts rings,
                      out to about 19 mm at the corners
  wave_stairs.stl     a floating staircase side-on: the same post, then three 2 mm steps each 10 mm out, each
                      standing on a 5 mm riser built on the outer half of the step below - a wave grown from a
                      riser that itself stands on a wave (the owner, 2026-12-03: adhesion and building up on a
                      floating cantilever)

python3 make.py writes them here (binary STL, mm, Z up, on the bed at z 0)."""
import math, struct, os

def write(name, tris):
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), name), 'wb') as f:
        f.write(b'NSO wave test'.ljust(80, b' '))
        f.write(struct.pack('<I', len(tris)))
        for a, b, c in tris:
            u = [b[i] - a[i] for i in range(3)]; v = [c[i] - a[i] for i in range(3)]
            n = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]]
            l = math.sqrt(sum(x*x for x in n)) or 1
            f.write(struct.pack('<12fH', *[x/l for x in n], *a, *b, *c, 0))


def lshape(t, H, T, L, W):
    # the profile, counter-clockwise in x-z, with (t, H+T) on the top edge so the caps meet without a T-junction
    P = [(0, 0), (t, 0), (t, H), (t + L, H), (t + L, H + T), (t, H + T), (0, H + T)]
    caps = [[0, 1, 2, 5, 6], [2, 3, 4, 5]]          # the post and the plate, each convex
    tris = []
    p3 = lambda i, y: (P[i][0], y, P[i][1])
    for cap in caps:
        for k in range(1, len(cap) - 1):
            a, b, c = cap[0], cap[k], cap[k + 1]
            tris.append((p3(a, 0), p3(b, 0), p3(c, 0)))      # y = 0 face, outward -y (the profile ccw seen from -y)
            tris.append((p3(a, W), p3(c, W), p3(b, W)))
    for i in range(len(P)):
        j = (i + 1) % len(P)
        tris.append((p3(i, 0), p3(j, W), p3(j, 0)))
        tris.append((p3(i, 0), p3(i, W), p3(j, W)))
    return tris

def box(x0, x1, y0, y1, z0, z1):
    v = lambda x, y, z: (x, y, z)
    c = [v(x0, y0, z0), v(x1, y0, z0), v(x1, y1, z0), v(x0, y1, z0), v(x0, y0, z1), v(x1, y0, z1), v(x1, y1, z1), v(x0, y1, z1)]
    f = [(0, 2, 1), (0, 3, 2), (4, 5, 6), (4, 6, 7), (0, 1, 5), (0, 5, 4), (1, 2, 6), (1, 6, 5), (2, 3, 7), (2, 7, 6), (3, 0, 4), (3, 4, 7)]
    return [(c[a], c[b], c[d]) for a, b, d in f]

def cylinder(r, z0, z1, n=96):
    t = []
    for k in range(n):
        a, b = 2 * math.pi * k / n, 2 * math.pi * (k + 1) / n
        A, B = (r * math.cos(a), r * math.sin(a)), (r * math.cos(b), r * math.sin(b))
        t.append(((0, 0, z1), (A[0], A[1], z1), (B[0], B[1], z1)))
        t.append(((0, 0, z0), (B[0], B[1], z0), (A[0], A[1], z0)))
        t.append(((A[0], A[1], z0), (B[0], B[1], z0), (B[0], B[1], z1)))
        t.append(((A[0], A[1], z0), (B[0], B[1], z1), (A[0], A[1], z1)))
    return t

def columns(cols, W):
    """A closed prism from a side profile given as columns [(x0, x1, z0, z1)] side by side in x, each one
    rectangle, extruded along y from 0 to W. The caps' and walls' vertices are matched (no T-junctions)."""
    xs = sorted(set([c[0] for c in cols] + [c[1] for c in cols]))
    def zs_on(x, z0, z1):   # every column corner on the line x between z0 and z1
        out = set([z0, z1])
        for c in cols:
            for cx in (c[0], c[1]):
                if abs(cx - x) < 1e-9:
                    for cz in (c[2], c[3]):
                        if z0 - 1e-9 <= cz <= z1 + 1e-9: out.add(cz)
        return sorted(out)
    tris = []
    p3 = lambda p, y: (p[0], y, p[1])
    for (x0, x1, z0, z1) in cols:
        ring = [(x0, z0), (x1, z0)] + [(x1, z) for z in zs_on(x1, z0, z1)[1:]] + [(x0, z1)] + [(x0, z) for z in reversed(zs_on(x0, z0, z1)[1:-1])]
        for k in range(1, len(ring) - 1):
            tris.append((p3(ring[0], 0), p3(ring[k], 0), p3(ring[k + 1], 0)))
            tris.append((p3(ring[0], W), p3(ring[k + 1], W), p3(ring[k], W)))
    # the walls: each column's edges not shared with a neighbour, split where the caps are
    for i, (x0, x1, z0, z1) in enumerate(cols):
        segs = [((x0, z0), (x1, z0)), ((x1, z1), (x0, z1))]           # bottom, top (horizontal: one column only)
        for (x, sgn) in ((x1, 1), (x0, -1)):
            nb = [c for c in cols if (c[0] if sgn > 0 else c[1]) == x]
            free = [(z0, z1)]
            for c in nb:   # take away the neighbour's overlap
                lo, hi = max(z0, c[2]), min(z1, c[3]); nf = []
                for a, b in free:
                    if hi <= a or lo >= b: nf.append((a, b)); continue
                    if a < lo: nf.append((a, lo))
                    if hi < b: nf.append((hi, b))
                free = nf
            for a, b in free:
                zz = [z for z in zs_on(x, a, b)]
                pts = [(x, z) for z in zz] if sgn > 0 else [(x, z) for z in reversed(zz)]
                segs += list(zip(pts, pts[1:]))
        for a, b in segs:
            tris.append((p3(a, 0), p3(b, W), p3(b, 0)))
            tris.append((p3(a, 0), p3(a, W), p3(b, W)))
    return tris

for L in (10, 20, 30, 40):
    write('wave_reach_%d.stl' % L, lshape(6, 5, 2, L, 20))
# the 30 mm reach with a 0.6 mm plate: at 0.2 mm layers the waves and two floor layers, nothing over them (the owner's layer-by-layer test, 2026-12-04)
write('wave_reach_30_thin.stl', lshape(6, 5, 0.6, 30, 20))
# the round post runs up into the plate (one part: the slicers union the two)
write('wave_mushroom.stl', cylinder(6, 0, 7) + box(-18, 18, -18, 18, 5, 7))
write('wave_stairs.stl', columns([(0, 6, 0, 7), (6, 11, 5, 7), (11, 16, 5, 12), (16, 21, 10, 12), (21, 26, 10, 17), (26, 36, 15, 17)], 20))

# ---- THE BAND ALONE (2026-12-05): the overhang one layer (0.2 mm) - the wave and nothing over it, its own limits ----
# The owner: "it lays down flat ... figure out how big that flat layer can be, what shapes it can be". Every post 5 mm tall; the slicers
# union overlapping parts. Print with Wave cap on (see README).
B, H = 0.2, 5
for L in (40, 50, 60):
    write('band_reach_%d.stl' % L, lshape(6, H, B, L, 20))
write('band_double_30.stl', lshape(6, H, 2 * B, 30, 20))                    # two layers: the band and one more over it - a thicker first wave (README)
write('band_wide_30x40.stl', lshape(6, H, B, 30, 40))                    # the same 30 mm reach, strands twice as long
write('band_round.stl', cylinder(6, 0, H + B) + cylinder(21, H, H + B))   # a 12 mm round post, a disc 15 mm out all round: rings
write('band_corner_out.stl', box(0, 10, 0, 10, 0, H + B) + box(0, 25, 0, 25, H, H + B))     # fronts turning round a post's outside corner
write('band_corner_in.stl', box(0, 6, 0, 20, 0, H + B) + box(0, 20, 0, 6, 0, H + B) + box(0, 20, 0, 20, H, H + B))  # the notch of an L post
# MID-AIR WELDS, the short contacts first: two 6 mm posts G mm apart, a band across - the fronts grow from both and meet in the middle
for G in (2, 4, 8, 16):
    write('band_join_%d.stl' % G, box(0, 6, 0, 20, 0, H + B) + box(6 + G, 12 + G, 0, 20, 0, H + B) + box(0, 12 + G, 0, 20, H, H + B))
# ONE-SIDED SPANS: a 6 mm column and a 3 mm one G mm apart - with Wave from one side on, the band grows from the bigger column only,
# across the gap and onto the other
for G in (2, 4, 8, 16):
    write('band_span_%d.stl' % G, box(0, 6, 0, 20, 0, H + B) + box(6 + G, 9 + G, 0, 20, 0, H + B) + box(0, 9 + G, 0, 20, H, H + B))
