# The GUN - point into a gap, spray, it fills from plate to face

`nso_foam_gun.js` (the engine), `app-foam.js` (the GUN section), `index.html`
(`#btn-foam-gun`, `#foam-gun-panel`) in the **Fill & fix** card.
Tests: `tools/nso_foam_gun_test.js` (in `npm run foam:test`, 129 gates) and
`tools/nso_foam_drive_check.js` sections 16-18 (in `npm run foam:drive`).

## 1. What it is

A spray-foam gun. No box, no field. Arm GUN, aim into a gap - a slot, a crack,
a notch, the space left between two welded parts - at its wall, and hold the
mouse. That gap fills, rising from the plate, while you hold; letting go sets
it as one Undo. The gun stays armed for the next gap.

| Foam tool | what it fills | how it is aimed |
|---|---|---|
| **FOAM, Box** (default) | every bit of buried space inside a box | Crop's Box, by its handles (docs/FOAM.md §10, §11) |
| **FOAM, Hollows** | one sealed hollow, to a level | the hollow list / a click in the ghost (docs/FOAM.md §1-9) |
| **GUN** | the one gap the click is in, plate to face | the click itself |
| **Patch** | an open hole in the surface | hover a hole's rim (docs/PATCH.md) |

FOAM and GUN share nothing but the orange: the GUN's engine is its own file, and
`nso_foam.js` (foamBox, the hollow Foam) is unchanged by it.

## 2. The model

- **up** is the plate's vertical as the piece lies (the same `upRaw` as Foam).
- **the seed**: the click's ray meets the gap's wall; 0.02 mm back along the ray,
  in the air it came through, is the seed. A click on the top face puts the seed
  over the piece: refused, "aim into a gap, at its wall".
- **a gap at a height**: the piece is sliced there (the kernel's `slice`). The
  section's outline is **closed** by a radius r (grown by r, shrunk by r) and its
  holes filled; what that holds that is not material is the gaps. r = 0 is a gap
  closed all round (a slot). A gap open to the side - a notch - needs the r its
  mouth needs: the smallest of 0, 0.005, 0.01, 0.02, 0.035, 0.05, 0.1, 0.2, 0.4 ...
  6.4 mm (and no more than a quarter of the piece's smaller width) that puts the
  seed in a gap at least 8 r² in area. Closing also rounds every inside corner by
  about 0.21 r², and a corner is not a gap - a wide shallow groove is refused, not
  filled. Past the ladder the seed is in open air: refused, in words.
- **out to the outside**: the smallest r shuts a mouth at its narrowest; a mouth
  that flares leaves the rest of it outside that (a weld's hairline crack does; a
  notch's arms run on past their narrowest). Wider closings, each up to 2.5 x the
  last, take the gap out to where its mouth meets the outside while the gap they
  give still holds the first: up to 0.1 mm (a hairline's flare) so long as it is
  still a pocket, and past that up to 4 x the r it was found at so long as each step
  grows the gap by no more than 25% - a mouth closing flush grows gently (the
  welded notch's outer channel: 1.74, 1.85, 1.91, 1.96 mm² from r 0.3 to 1.2), a
  closing that has reached open air jumps. The readout names the mouth at its
  narrowest, not the closing that took it out.
- **needles**: a triangle the kernel leaves with three corners in a line (no
  area) goes, and the triangle across its long edge is split at its middle corner.
- **reach**: a hairline slit is narrower than the seed's 0.02 mm step back off the
  wall, and seen from above a click lands on the top face beside it. A gap within
  `reach` of the seed counts as aimed at (the nearest wins), and a click on the top
  or bottom face is taken just inside it. The page passes 6 pixels' worth of mm at
  the hit's depth (0.02 - 0.5 mm): a gap is aimed at when the cursor is within 6 px.
- **slabs**: the piece's height is cut at every height a corner of it lies on -
  heights within 1e-4 mm of each other are one (float noise on a flat face is one
  level) - and no slab is taller than 0.5 mm. A slab's gap is read at its middle.
  Exact for walls that stand straight up; a slanted wall is followed in 0.5 mm
  steps.
- **the pocket**: the seed's gap in its slab, then slab by slab down and up, the
  next slab's gaps that overlap it. It ends where a slab has none (a floor or a
  ceiling, in material) or at the piece's end - **the plate** below, **the face**
  above. A gap whose bottom is within 0.5 mm of the plate over air (a part standing
  a hair proud of the plate) drops to the plate: foam stands on the plate.
- **the foam**: slabs whose pocket is the same shape go up as one prism (a gap with
  straight walls is one extrusion, plate to face) holding the outlines of every slab
  in it. Each is grown 0.03 mm into the walls - never past the closed outline - and
  at the plate and the face it overshoots by 0.05 mm, then the whole is trimmed back
  to the piece's own end heights. A flat face spread over float noise then leaves no
  hair-thin tunnel along the foam's edge (a flush union on fixtures/welded_gaps.stl left 15).
- **walls that slant across the slabs**: a slab's pocket read at its middle is exact
  only for walls that stand straight across the slabs. A wall that slants across them
  moves inside the slab, and the middle alone leaves the wide end's wedge at every
  slab - a staircase of slivers (Float across a round hole: genus 38 left; the owner's
  coax wall plate, 157 slivers round its centre hole and along its hex boss). So each
  slab's outline also holds its pocket read 0.001 mm inside both its ends, kept inside
  the held outline at all three heights (never past the piece's outside); and past the
  pocket's last slab, the gap at that slab's near end is stood up through it (the wedge
  of a round hole's side beyond the last slab that crosses it). Exact for faceted walls:
  between two corner heights every face is flat.
- **specks**: after the weld, a sealed void under 0.001 mm³ is dropped (filled) - a few
  microns of tetrahedron the kernel's union leaves where many foams meet, or a sliver's
  sealed tip. On the coax plate the bulk fill (§7) left 14 of them before this, 1e-9 mm³ each.
- **the union** is the boolean kernel's (manifold-3d, vendored), then corners
  closer than 1e-4 mm fold together (`simplify`), and a triangle whose corners
  land on one float32 point is dropped.
- **amount** 0..100: the foam is cut flat at that fraction of the pocket's height.

## 3. What it promises, and what it does not

It is the forgiving tool. It works on what welds and unions leave - float noise on
flat faces, needle triangles, a wall pinched to nothing - which foamBox, being
exact, refuses.

- **Promised**: the result is one closed, 2-manifold solid (by exact corners, the
  census Foam uses); it gained exactly the volume it reports; nothing is added past
  the piece's own outline except across a closed mouth.
- **Not promised**: faces the foam did not reach coming back bit for bit. The kernel
  lays the mesh again where foam and piece meet, and `simplify` re-lays flat
  regions whose corners are within 1e-4 mm of where they were (on
  welded_gaps.stl the triangle count drops from 34,964 to about 10,000; the shape
  does not change by more than that).
- **Not repaired**: what was wrong with the piece away from the gap. welded_gaps.stl
  fails `tools/mesh_validate.py --gate` before (1,068 piercing pairs at its 1e-4 mm
  weld, a bottom face folded over itself) and still does after (about 50, all on
  that bottom face, which the gun does not touch).

## 4. Controls

The cursor is a little foam gun (nozzle tip at the hotspot), and it says what a press
would do before you press:

| cursor | means |
|---|---|
| plain gun | off the piece - a press there orbits |
| grey dots | reading the piece (on arming, and after each set) |
| **green tick** | over a gap the gun can fill: **hold now** |
| red bar | over the piece but not in a gap (the top face, a wide groove) - nothing to fill |
| orange foam | spraying |

Straight down a through-gap the ray meets nothing; the gun then aims at the middle of the
ray's run through the piece's box, so a slot seen from above shows the tick too. A press
there is the gun's only when the cursor already shows the tick; otherwise it orbits.

| step | what happens |
|---|---|
| **GUN** | armed; the piece is read at once (the busy cursor), and the ghost's and the foam's shaders are built then, so the first press does not wait for them. FOAM (either mode) steps aside. |
| **hover** | each move asks the engine `probe` - only the slab under the cursor, a few ms on a read piece. Rest on a gap for 120 ms and its foam is built ahead. |
| **press** on a ready gap | the ghost, the spraying cursor and the foam at once (built ahead); elsewhere the gap is read and built after two frames, so the ghost shows first |
| **hold** | the foam rises from the pocket's bottom, 0 to 100 in 3 s (`GUN_SECONDS`); the readout "+412 mm³ - holding" |
| **release** | the amount reached is set, one Undo ("Undo: Foam reverted"); the readout "+1,044 mm³ set - the gap is filled" (or "- 40% of the gap"), and the foam that went in glows over the piece for 1.4 s, fading, so it is plain what changed |
| **tap** | let go before any foam has visibly risen (a 250 ms hold's worth), or before the gap was read: **nothing is set**, and the readout says to hold |
| **again** | the next press takes the piece as it now is |
| **Escape / Cancel / GUN** | put the gun away; sprays already set stay |

Times (fixtures/welded_gaps.stl, in Node): the piece read once, about 0.4 s; a probe under 5 ms
after the first; a spray 0.1 - 0.8 s. Slabs are cut between corner heights and subdivided only
where a slanted face spans them, and runs of slabs with one outline go up as one prism (the long
slot: 1 prism, not 58).

## 5. Results (`tools/nso_foam_gun_test.js`)

| gate | result |
|---|---|
| a through-slot in a block | 800 mm³ exactly, plate to face, genus 1 -> 0 |
| a slot open at the top only / at the plate only | 240 mm³ each, floor to face / plate to ceiling |
| a 20 mm-wide groove in the outside wall | refused: not a gap |
| a chamber behind a 0.4 mm mouth | 863 mm³ of 864 (the mouth's closing arc), the block whole again |
| amount 50 | 400 mm³, level half way |
| float noise (2e-5 mm) on the faces | 799.999 mm³, plate to face |
| fixtures/welded_gaps.stl, four shots | 1,044 + 140 + 1.2 + 151 mm³, each closed, genus 2 -> 0, 0.1-0.8 s each |
| ...then its hairline slit to the outside, clicked on the top face beside it | 0.62 mm³, out to its flared mouth; a click 0.4 mm away is refused |
| ...then the notch's outer channel (its mouth shut at its narrowest by the notch shot) | 56 mm³: the arm's edge runs on into the S-curve; the same shot again finds no gap |

## 6. FLOAT - two points, a straight edge, the dip between floated

`NSO_FoamGun.float(piece, a, b, opts)` (nso_foam_gun.js), the FLOAT section of app-foam.js,
`#btn-foam-float` / `#foam-float-panel` in Fill & fix. Topping compound floated with a straight
edge: the follow-up for what the GUN cannot click - an uneven seam, a step between two welded
faces, a shallow notch, a pit in a face. It only fills; it never cuts.

- **The points**: two clicks on the piece, each a point and its face's outward normal (raw).
- **The sweep**: on a wall (the normals across the plate's vertical, |n . up| < 0.7) the fill runs
  across the way the points were clicked: side by side (the edge more level than steep), up the
  wall whatever height each point was at; one above the other, along the wall. On a face it floats
  across the face, square to the edge (s = edge x normal). Snapped to a raw axis within 25 degrees.
  The piece is read in slabs along the sweep, as the GUN reads it along up.
- **The straight edge rests on the high spots**: in each slab, in the strip between the two points
  (a chord's length out into the air and into the piece), the hull of the piece's material that is
  joined to the surface along the edge (within 0.05 mm of it, either side) is the edge's line -
  material elsewhere in the strip (a hook, a lip, the far side of a channel) is not the surface
  being floated and has no say. The dip is the open air inside that hull that is connected to the
  outside of the whole section - never a hole in the piece, and a lip standing in front does not
  wall the air in. A second point on the proud face of a step does not drag the edge into it: the
  edge rests on the step's corner, and the ramp ends there.
- **Holes**: points on the flat face either side of a hole float it closed flush in one go. Points on
  a countersink's bevel float it up to them, not past them (the edge sits where it was put); points
  on the flat face round it then take the rest. On a wall in a narrow band between two ledges (a
  slatwall's back wall between its bevel and its hook), click along the band: across it, the points
  land on the ledges and the edge floats the band itself, the whole length of the piece.
- **Only the air the edge spans**: of the open air inside that hull, only the parts that reach the
  straight edge are the dip. The hull can close over air behind the surface - a hex boss hanging
  from the back of a wall plate's skin, the hull running from the boss's foot to the skin either
  side - and those wedges of the open back are not under the edge. Floating them is what put steps
  beside the coax plate's boss (176 mm³ outside a 318 mm³ hole), and the steps are what left slivers.
- **Along the dip**: slab by slab from the points' own, out while the dip goes on.
- **Not a dip**: a dip less than 0.002 mm deep on average along the edge is an even face's float
  noise - "nothing to float", nothing drawn, nothing set.
- **Closed, or nothing**: a result the kernel's float32 corners would leave open is refused in words,
  nothing changed (the GUN too). The readout says how far along the dip the fill ran ("along 9.0 mm
  of the dip"), so a fill that ran the whole piece is plain.
- **The foam** is the GUN's (`fillPockets`, shared): each slab's dip grown 0.03 mm into the piece,
  never past the edge, prisms, one union, the overshoot at the piece's ends trimmed back.

| step | what happens |
|---|---|
| **Float** | armed, the crosshair; the GUN, the box and Hollows step aside |
| **first click** on the piece | a point (a 10 px orange dot); a line follows the mouse from it |
| **second click** | the piece turns to a ghost and the foam fills along the dip, one end to the other, in 1.2 s (`FLOAT_SECONDS`), the readout counting "+0.9 mm³ - floating"; then it is set, one Undo, the piece flashes, "+1.9 mm³ floated". Two points on an even face: "nothing to float", nothing drawn |
| **Escape** | during the fill: stops it, nothing set; else drops the first point; with none down, puts Float away |
| **Cancel / Float / the card closing / leave-tool** | Float put away; what was floated stays |

Refusals, in words, nothing changed: the two points too close together; nothing to float (the
surface between them already straight or proud); not one closed solid; non-solid; paint.

Float across a hole in a face (a round hole, a hex boss's recess) fills it whole: the slab
ends (§2, walls that slant across the slabs) take the staircase out - gate 12. Across a hole
through a boss behind a plate's skin it fills the hole and nothing of the open back - gate 14.

| gate (tools/nso_foam_gun_test.js, 11-12) | result |
|---|---|
| a 0.05 mm step between two welded faces, points 6 and 8 mm either side | 3.006 mm³ (closed form 3: the ramp to the step's corner), up the wall at any click heights |
| a V-groove down a wall | its own volume, within 1% |
| a pit 2 x 2 x 0.3 mm in a top face | 1.206 mm³ (1.2), floated across the face |
| two points on a flat wall / on top of each other | refused |
| fixtures/welded_step.stl's seam (fronts 0.054 mm apart) | 1.93 mm³ against shapely's 1.95, 0.14 s |
| a countersunk hole in a wall, in a band between two ledges, standing on end | points along the band: 163.4 of 163.8 mm³ in one go; on the bevel: 150.1, the same points again nothing, then the flat face round it: 163.5 |
| the coax plate's hole: a 9.5 mm hole through a 1.5 mm skin and a hex boss behind it, the boss to the plate or 0.5 mm short, three pairs of points | 353.40 / 318.06 mm³ = the hole, exactly, nothing behind (before: 494.40, 176 mm³ of steps beside the boss) |
| a round hole (48 sides) / a hex hole turned 15° through a 5 mm plate, floated across its face | 250.6103 / 467.6537 mm³ = the hole, exactly; one shell, genus 0, no sliver in any section (before: genus 38 / 52 and a sealed sliver) |

## 7. GAPS - every gap glowing, picked by taps, filled by one hold

`NSO_FoamGun.scan(piece, opts)` and `NSO_FoamGun.sprayMany(piece, gaps, opts)`, the GAPS section of
app-foam.js, `#foam-gun-gaps`, `#btn-foam-gun-pickall`, `#btn-foam-gun-clear`, `#btn-foam-gun-fill`
in the GUN's panel. The follow-up for what the GUN asks one click per gap for: the slivers a float or a
weld leaves - on the owner's coax wall plate, 157 of them, each 0.00002-0.03 mm³, many sealed inside.

- **scan**: every slab's gaps - the holes in its section, and what a 0.1 mm closing shuts that is a
  pocket (at least 8 r²) - chained slab to slab where they overlap: one gap per chain. Each comes
  back with a seed in it, its centre, its volume by its slabs, its width (twice the largest circle
  that fits its widest slab) and its outline at every slab's middle, raw. **Thin** is narrower than
  1 mm at every slab: a sliver, not a hole the piece was made with (a screw hole is a gap; it is
  not thin). A sealed void is found too - no click can reach one.
- **sprayMany**: each gap read from its seed as a click would be (the slabs' gaps are kept with the
  piece, so 157 readings share them), every one's prisms in one union, one weld, one Undo. The
  amount rises over all of them together (one level, as one gun sprays).
- Both give the page back every 40 ms (the bulk fill, 150 ms) and stop when the piece is read again
  under them or the page cancels.

| step | what happens |
|---|---|
| **GUN** | armed; the piece is read, then scanned a slab at a time ("Finding gaps… 40%"). Every gap glows: a dot at its middle the same size at any zoom, shown through the piece and breathing; a sliver also its outline. Amber a sliver, blue a wider gap, green picked, white under the cursor |
| **tap a dot** | picks it (green) - again drops it. Nothing is filled. The cursor shows the tick over a dot. A press on a dot is always the gaps' (never the single spray's), so a tap is never taken for a shot |
| **hold on a dot** | fills that gap with every pick - a sealed void no ray can reach is filled this way |
| **Pick all slivers (N)** | picks every thin gap; screw holes and other real openings are left out (tap their dots to add them) |
| **hold** (anything picked) | on the piece or on a dot: past a tap's 250 ms the piece ghosts, the picks are read ("reading 157 gaps… 60%"), the foam rises in all of them; let go and they are set, in full, one Undo. Let go before they are read and they are still filled when they are. A tap still only picks |
| **Fill picked (N)** | the same without holding |
| **after a set** | the foam that went in glows and fades, and the piece is scanned again |
| **nothing picked** | the GUN as in §4: hold on a gap to spray it |

| gate | result |
|---|---|
| tools/nso_foam_gun_test.js 13: a plate with a 4 mm screw hole, five 0.15 mm slits (slanted ones among them), a sealed sliver | 7 gaps, 6 thin, the screw hole 3.97 mm wide; the slits 2.25 mm³ each; sprayMany of the six: 12.05 mm³, one shell, genus 1, the plate's volume; a scan after finds only the hole; amount 50, no gaps, cancel |
| foam:drive 18: the same plate in the page | 7 dots through the piece; a real tap picks, again drops; Pick all slivers 6; a real hold fills the six, one Undo, closed; the rescan shows the hole alone; Undo, the seven glow again; a hold on the sealed sliver's dot fills it (0.80 mm³); Escape takes the glow |
| the owner's coax wall plate (after the float that left the slivers; Node / headless Chromium) | scan 4.4 s / 6-8 s: 160 gaps, 157 slivers, the two screw holes and the back cavity not; Fill all 157: 8.6 s / 12.7 s, +1.2 mm³, one shell, genus -6 -> 2 (the screw holes), `mesh_validate.py --gate` PASS; a scan after finds the 3 openings only |

### Limits, stated

- The scan reads every slab twice (two closings) and the bulk fill builds each gap's prisms with
  its slab ends: seconds on a piece of a few thousand triangles with hundreds of slabs. Both stay
  out of the way (sliced), but they are not instant.
- A gap is found where a slab's section holds it; a sliver thinner than 1e-6 mm² in every section is
  not found (the specks rule fills sealed ones on the next set).
- The dots pick by screen distance (14 px): where two gaps' dots sit on top of each other, the nearer
  one to the cursor is picked; zoom in to tell them apart.
