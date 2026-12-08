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

## The band alone (2026-12-05)

The 30 mm cap band on `wave_reach_30_thin` laid dead flat; what pulled it was everything laid over it. These make the overhang one layer
(0.2 mm) - the wave and nothing on it - to map how far, and in what shapes, the band holds on its own. Every post 5 mm tall.

Settings for all: Wave overhangs on, **Wave cap** on, outline off, 0.35 / 0.15, fan 30, Timelapse & clog-check blocks off. Wave layer
times at 2 mm/s (A1 mini):

| File | What it asks | Extra settings | Wave layer |
|---|---|---|---|
| `band_reach_40/50/60.stl` | how far the straight band reaches (30 held) | - | 21 / 26 / 31 min |
| `band_wide_30x40.stl` | 30 mm out, strands twice as long (40 mm): does each strand's longer cooling matter | - | 33 min |
| `band_round.stl` | a 12 mm round post, a disc 15 mm out all round: the cap and the fronts as rings | - | 32 min |
| `band_corner_out.stl` | a 10 mm square post, the band out 15 mm on two sides and round the corner between | - | 8 min |
| `band_corner_in.stl` | the notch of an L-shaped post filled: fronts from two edges meeting in the corner | - | 9 min |
| `band_join_2/4/8/16.stl` | MID-AIR WELD, short contacts first: two posts G mm apart, a band grown from both, meeting in the middle | Wave instead of bridges on | 6 (2 mm) to 13 (16 mm) |
| `band_span_2/4/8/16.stl` | ONE-SIDED SPAN: a 6 mm column and a 3 mm one G mm apart; the band starts at the big column and carries on across the gap and over the small one | Wave instead of bridges on, **Waves from one side** on | 5 (2 mm) to 11 (16 mm) |
| `band_double_30.stl` | a thicker first wave: two layers, the band and one more | the second layer as a second wave: Floor fill along the waves on, floor fill first, Floor speed 2 | 17 min + the second |

The speed test rides on any of them: **Wave speed test: step** / **every** - e.g. Wave speed 2, step 4 every 5 mm lays the first 5 mm
out from the post at 2 mm/s, the next 5 at 6, and so on (30 mm/s at the tip of `band_reach_40`). Where the band stops laying flat, the
band before it is the fastest it takes. Measure out from the post's edge.

Each post gets its own cap: straight strands from its back edge (or, free on two sides, from its middle out), rings on a round or cornered
post. Where two bands meet, a strand within half a spacing of another is laid once.

### Results: how far the band reaches (2026-12-07)

| Printer, filament | Wave fan | Reach | Result |
|---|---|---|---|
| A1 mini, JAYO PETG Clear (calibrated) | 30 | 40 mm | dead flat to the tip |
| A1 mini, JAYO PETG Clear | 30 | 60 mm | prints whole, but slopes up past ~45 |
| A1 mini, JAYO PETG Clear | under 30 | - | crashed: too soft to hold |
| P1S, Bambu PLA Basic | 100 | 40 mm | tip curled up from ~30 |
| P1S, Bambu PLA Basic, door open | 50 | 40 mm | whole, a gentle upward bow along its length |
| P1S, Bambu PLA Basic, 0.33 / 0.14, door open | - | ~58 mm (stopped) | held, fine ripples from ~35 out |
| P1S, Bambu PLA Basic, 0.33 / 0.14, door closed, outline off | 40 | 40 mm | ripples much smaller; the tip's last strands rolled up and were lost |

**40 mm is the safe flat reach** for the PETG band on the A1 mini. Past ~45 it rises; no lever tried took it further cleanly: less fan
crashed it, more flow or wider spacing bent it more. PLA bows up as fan rises - on this band, more cooling means more curl, not less.

### Results: how fast the band goes (2026-12-07)

A1 mini, JAYO PETG Clear (calibrated), band_reach_40, spacing 0.35, flow 0.15, cap on, timelapse & clog-check blocks off.

| Wave speed | Acceleration | Fan | Slow at the turns | Result |
|---|---|---|---|---|
| 2 + 2 every 10 mm (speed test) | 5000 (the wall's) | 30 | - | bonds well at every step; the corners droop as it speeds up |
| 2 + 2 every 10 mm (speed test) | 500 | 30 | 3 mm at 2 | the whole sheet curled up off the post - the slow ends set first, the fast middle shrank between them |
| 4 | 300 | 35 | - | dead flat to 20 mm (stopped) |
| 6 | 300 | 35 | - | the full 40: flat, a slight crown; the long edges droop a little (an arch across the width) |
| 6 | 300 | 35 | 2 mm at 4 | the full 40, the same: flat, the small arch across the width unchanged |
| 6 | 300 | 50 | 2 mm at 4 | the full 40; the tip flicks up a little - more fan, more lift |

**6 mm/s at acceleration 300 is the wave speed** for the PETG band on the mini - three times the old 2, flat to 40 mm. One speed a
print (no stepping) gave the clean answers. Fan 35 lays it flattest; the small droop of the strands' turned ends across the width is
under a millimetre and no lever tried (slower ends, more fan) took it out without adding lift.


### Tie each wave above (2026-12-07)

The card's **Tie each wave above**: after each front the nozzle steps up a layer and lays a bead over the joint between it and the
front before, then comes down for the next front - the sheet two layers thick from a strand behind the front out to the tip, built
as it grows. On `band_reach_40` (one layer) the ties add a second layer on top; on `band_double_30` (two layers) they are the second
layer, and the layer over the band leaves what they laid. Results to come; round band (2026-12-07, 4 mm/s, no ties): flat, solid
welds, a very slight cup, a seam line where the rings start. Outside corner (`band_corner_out`, same settings): flat as a board; the two legs'
fronts meet along a clean diagonal from the post's corner to the band's. Inside corner (`band_corner_in`, 4 mm/s, acceleration 300): flat;
each front turns 90 deg along the diagonal, the steps there a little rougher than the outside corner's, the welds solid. Wide band (`band_wide_30x40`, 40 mm strands, 30 out): super clean -
flat to the tip, square edges, the strands' length no trouble. **All the band shapes flat at 4 mm/s, acceleration 300, fan 35.**

### Joins and spans (2026-12-07)

16 mm gap, 4 mm/s, acceleration 300, fan 35, Wave overhangs instead of bridges. **Join** (`band_join_16`, grown from both posts to meet
mid-air): tore into strings where the two fronts met. **Span** (`band_span_16`, Waves from one side: grown from the big post, carried
across, landed on the thin one): flat and clean across. The owner: "Waves from one side is the only valid option" - it is always on
now (the row hidden; a file can still say `wave_overhang_one_side` = 0).

**One side everywhere (2026-12-07, checked in print-slice-check.js):** a layer's air in pieces apart grows each piece from the biggest
column touching it (two shelves and a span on one part, a bigger block holding none: each from its own column); a gap held on facing
sides by one island - a box's lid on four walls, a slot on three - is swept straight across from its longest held edge onto the far
wall, each front laid end to end (wall, gap, wall), no longer grown in from every wall to meet mid-air. Rounds and corners keep their
one-way track. The 90-degree tie-in is the floor layers' job above.

