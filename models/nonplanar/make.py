"""Nonplanar layers test (the owner, 2026-12-04, the Unlayered Slicer's "Use nonplanar layers", max angle 12, max height 5):
a 40 mm disc 3 mm tall under a spherical cap 2 mm high - its steepest slope, at the rim, about 11.5 degrees, inside the 12.
Planar, its top is a stack of rings (stair steps); nonplanar, the top layers should follow the curve.
python3 make.py writes nonplanar_dome.stl here (binary STL, mm, Z up)."""
import math, struct, os
R_BASE, H_DISC, H_CAP, N, RINGS = 20.0, 3.0, 2.0, 128, 24
R = (R_BASE ** 2 + H_CAP ** 2) / (2 * H_CAP)                  # the cap's sphere
def zcap(r): return H_DISC + math.sqrt(R * R - r * r) - (R - H_CAP)
tris = []
ring = lambda r, z: [(r * math.cos(2 * math.pi * k / N), r * math.sin(2 * math.pi * k / N), z) for k in range(N)]
bottom = ring(R_BASE, 0.0)
tops = [ring(R_BASE * (1 - i / RINGS), zcap(R_BASE * (1 - i / RINGS))) for i in range(RINGS)]
apex = (0.0, 0.0, H_DISC + H_CAP)
for k in range(N):
    j = (k + 1) % N
    tris.append(((0, 0, 0), bottom[j], bottom[k]))                       # bottom
    a, b, c, d = bottom[k], bottom[j], tops[0][j], tops[0][k]             # side wall
    tris += [(a, b, c), (a, c, d)]
    for i in range(RINGS - 1):                                            # the cap, ring by ring
        a, b, c, d = tops[i][k], tops[i][j], tops[i + 1][j], tops[i + 1][k]
        tris += [(a, b, c), (a, c, d)]
    tris.append((tops[-1][k], tops[-1][j], apex))
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'nonplanar_dome.stl'), 'wb') as f:
    f.write(b'NSO nonplanar dome'.ljust(80, b' ')); f.write(struct.pack('<I', len(tris)))
    for a, b, c in tris:
        u = [b[i] - a[i] for i in range(3)]; v = [c[i] - a[i] for i in range(3)]
        n = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]]; l = math.sqrt(sum(x*x for x in n)) or 1
        f.write(struct.pack('<12fH', *[x / l for x in n], *a, *b, *c, 0))
print('rim slope %.1f deg' % math.degrees(math.asin(R_BASE / R)))
