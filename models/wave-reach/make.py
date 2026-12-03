"""Wave overhang test pieces (docs/SLICER.md "Wave overhangs"): short posts, the overhang the subject.

  wave_reach_<L>.stl  an L in side view: a 6 mm thick, 20 mm wide post 5 mm tall, a 2 mm plate straight out
                      L mm from its top (10, 20, 30, 40) - the fronts straight lines, how far they reach
  wave_mushroom.stl   a 12 mm round post 5 mm tall under a 36 mm square plate 2 mm thick - the fronts rings,
                      out to about 19 mm at the corners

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

for L in (10, 20, 30, 40):
    write('wave_reach_%d.stl' % L, lshape(6, 5, 2, L, 20))
# the round post runs up into the plate (one part: the slicers union the two)
write('wave_mushroom.stl', cylinder(6, 0, 7) + box(-18, 18, -18, 18, 5, 7))
