# Wave overhang tests (2026-12-03)

The owner's first wave print (docs/SLICER.md "Wave overhangs") held flat; these shorten the post right
down and make the overhang the subject. `python3 make.py` writes them.

| File | Shape | What it asks |
|---|---|---|
| `wave_reach_10/20/30/40.stl` | an L side-on: post 6 mm thick, 20 mm wide, 5 mm tall; a 2 mm plate straight out 10 / 20 / 30 / 40 mm | how far the straight fronts reach before the tip sags |
| `wave_stairs.stl` | a floating staircase side-on: the same post, three 2 mm steps each 10 mm out (36 mm in all, 17 mm tall), each standing on a 5 mm riser built on the outer half of the step below | adhesion, and building up on a floating cantilever: each step a wave grown from a riser that stands on a wave |
| `wave_mushroom.stl` | a 12 mm round post 5 mm tall under a 36 mm square plate 2 mm thick | the fronts as rings, out to about 19 mm at the corners |

NSO, A1 mini PLA, Wave overhangs on (0.35 / 0.15 / 2 mm/s / 100 %): the wave layer alone takes about
20 min for the 40 mm reach, 29 min for the mushroom, 5 min each for the stairs' three (33 min in all); the rest of each piece minutes.

Measure: calipers on the plate at the post and at the tip (a sag shows as a thicker tip, the top
being levelled by the layers over it); the underside, straight on.
