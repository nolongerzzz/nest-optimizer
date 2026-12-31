# Cut: the sized blade, strands, and notches

The Cut card's **Blade** block is the first thing in the card, under the Cut | Crop switch: a row of four buttons - **Chop**, **Dice**,
**Notch**, **Plane** - and, on a row of its own under them as one thin full-width button, **Whole plate** (one level blade across every
piece on the plate: its own write-up, [CUT-PLATE.md](CUT-PLATE.md)). The fields each blade shows (Dice's Width / Depth / Kerf, Whole
plate's Height, Notch's, Follow strand's) open directly under the buttons. (Chop and Dice were "Full blade" and "Sized blade";
the ids `btn-cut-blade-full` / `-sized` and the modes `full` / `sized` are unchanged.)

- **Plane**: shave an end off flat - see [Plane](#plane) below.
- **Chop** (the default, unchanged): a plane across the whole piece. It
  splits everything in its path, all the way through, with no kerf. One piece
  becomes two that add back to the original.
- **Dice**: a **knife** - a short Chop. Click a finger, an arm, a cord: the
  blade fits that one **strand** (the blob of the plane's section under the
  click) and cuts clean **through** it; what comes off is a piece of its own.
  Everything else the plane crosses is left alone. There is nothing to set
  (Width / Depth / Kerf are gone - it was never meant to be a box of any size).
  It is Chop's own cut with **no kerf** (`cutDiceAt`, app-cut.js): the piece
  split at the plane in the kernel, each part read for the strands it carries
  a cut face of, and the parts that meet on every strand but the clicked one
  joined back exactly - their cap faces dropped, the two sides' rims meeting
  point for point (one split made them). The two halves go through Chop's
  commit: two pieces, one Undo, left where they were. A strand joined round
  the other way (a ring) cannot come off, and Dice says so. **Follow strand**
  turns it square across a cord and walks it along, a slice at a time with no
  kerf between ([CUT-FOLLOW.md](CUT-FOLLOW.md)); a place already cut is not
  offered. Off, the blade stays square to the piece and still cuts only the
  strand clicked.
- **Notch**: click a face or an edge (a face the upright blade stands parallel to turns the mitre a quarter, so
  the blade can go into it). **Notch length** shortens the run from the face's whole length; a short notch has a
  **Move along** slider, and a drag moves it about on the face. The notch **rides** it and cuts **into**
  it - `Notch width` (its kerf) and `Notch depth` - never through. By default
  the width runs along the blade's travel (From / To) and the notch runs
  across the face; **Turn 90°** swaps them: the width runs across the face,
  centred on the click, and the notch runs the face's whole length (a tape
  pocket down the back of a part, a groove along a rail). Turned, it is the
  same notch laid in the other plane: the section through the click square to
  the face's run, the face run found along the blade's own travel in it - so
  inside corners stop it flush and outside ones it goes through. While it is turned, the blade's slider, mm box,
  arrows and drag move it **across** the face (mm up from the bottom on an upright face): the plane they moved before
  runs the same way as the notch, so sliding it changed nothing.

**Sizes are sliders.** Notch width and Notch depth are each a slider with a number box beside it; they are the same
number, and the blade in the viewport and the readout follow as you drag. The
slider's range comes from the piece, with room to breathe (width to twice its
biggest section dimension, depth to 1.5 times it, kerf and notch width to three
quarters of its length; each at least 20 mm, so a 15 mm notch or kerf is always
within reach);
the number box takes anything, and the slider's range grows to hold what it is
given, so a slider never sits at its end while its box says something else.

**Hide blade.** A box just under the Blade block (above the axes row and the wheels) hides the blade - the per-piece blade with its tab, and the
whole-plate blade - so a piece can be turned or leaned without the blade moving about on screen. While it is hidden a
click on a piece only picks it (the blade is not placed or dragged, and a press where the hidden tab was takes no hold),
the Rotate piece wheel and everything else on the card work as usual, and **Cut is off** (greyed, with the reason in its
tooltip): nobody should cut at a plane they cannot see. It is a toggle for use while the card is open, not a setting: an
Undo keeps it, and nothing else does - shutting the card clears it, and the blade is out whenever the card opens.

**The tab.** The blade carries a tab on the front-left end of its top edge, as the place to take hold of it: a flat bar
running straight out from the blade with a ball on its end. A thin blade is hard to catch, and the tab is not: press the ball or
the bar and drag, and the blade slides (the drag starts from where you took hold, so taking hold moves nothing). It is built
onto the blade, an extension of it: the bar lies in the blade's plane, 3 mm wide and 1 mm thick, with its upper edge in line
with the blade's top edge; the ball sits on the bar's centreline at its end; both are the blade sheet's own dark translucent
colour; and ONE yellow outline - the frame's - runs on from the blade's top edge along the bar, round the ball and back along the
bar's lower edge to the blade, which keeps the tab in view over the dark plate as the frame keeps the blade. "Top" is the plate
vertical seen in the blade's own plane; "front-left" is the top corner toward the viewer and the left of the home view (a smooth
choice: it does not flip as the blade turns). The tab stays on that corner through a mitre, a bevel and a turn of the piece; where
the blade lies flat it stands on the first axis across the plane. It is drawn through the piece like the rest of the blade. On the
Full blade a press that reaches the ball before the piece behind it takes hold of the blade; on the Sized blade and the Notch, where
a click on the piece is how the blade is placed, a click that lands on the ball over the piece still places the blade, and the tab
is a handle where it stands clear of the piece. A strip where the blade's plane met the plate used to do this job; it floated off
the blade wherever the blade lay near-flat (a piece leaned past upright) and is gone.

**The three wheels (Mitre, Rotate, Bevel) have their number IN the centre and their name at the wheel's top-left corner.** The centre
reads out as the wheel turns (`30°`) and is also the number box: click it, type, Enter (Esc puts the reading back; Up / Down step
1 degree, Shift 0.1). There is no box under any wheel and no hint text on the card.
The **Bevel wheel is a half wheel**: the bevel only ever swings through -90 .. 90, so it is the top half of a dial, its flat edge the piece's own line
(far end to the right). It sits in the same two columns as Mitre and Rotate - its wheel lines up with Mitre's, and its - / + and **Plumb** stand
in Rotate's column, beside the wheel, lined up with Rotate's - / +.

**Mitre buttons.** Under the Mitre wheel's - / +, side by side, **Square** sets the mitre to 0 and **90°** to 90 - the
opposite blade direction, a quarter-turn about the vertical - without dragging the wheel or typing an angle. **Plumb** sits beside the
Bevel wheel.

**Rotate** (the Rotate piece wheel) is a wheel beside the Mitre wheel, for turning or leaning a piece close up. It
replaces the rotate rings, which Cut no longer shows (they stood too far out of view on a small
piece). Its number is the **centre of the wheel**: it reads out as the wheel turns, and a click in it
selects it so you can type one (Enter, or leaving it, sets the piece; Esc puts the reading back; Up / Down
step it a degree, Shift a tenth) - there is no separate box under the wheel. Three choices in one row above the wheels
pick the axis, one at a time: **Horizontal** (the default: about
the plate's vertical, clockwise seen from above), **Front/back** (tips the piece along its length,
its ends going up and down) and **Side/side** (across it, one long edge up). They are the rotate
rings' own three motions (the position lock is honoured, one Undo step per drag, typed value or
run of presses).

**It spins in place, about one line.** The piece pivots about its own centre, through the plate
where it must, and does not jump: it is not stood on the plate after every step, and not after a
pause or when a drag is let go either. It lands on the plate when you are done with the wheel -
another axis ticked, a click anywhere outside the card, Cut pressed, the card closed. The line it
turns about is picked once, when you start (a lean's is the footprint's along / across line as the
piece then lay) and held: a piece tipping over changes its footprint (a near-square one swaps its
long side), and a line named afresh at each step turned the piece about a different axis each time.

**The reading is the true turn.** Horizontal: the heading (0 for a piece as loaded, 90 after a
clockwise quarter turn). A lean: the tilt of the piece's upright from the vertical about that line -
0 flat as it lay when you started, 90 on its edge, 120 past it, 180 upside down, signed - not
re-based to the nearest upright face. After an Undo or a Redo the wheel reads the pose that came
back. The wheel is a jog, not a pointer: pressing the rail does nothing until the pointer moves,
then the piece follows the pointer's turn about the wheel, resting on a 45 degree tick it passes
within 3. The centre takes a reading; the - / + buttons under the wheel step 1 degree (Shift 0.1, Alt 5,
hold to repeat) and so do the arrow keys on the wheel. The blade goes with the piece. Each wheel has
its - / + directly under it (the Mitre's with Square and 90° under those, Rotate's with the axis ticks). Real-browser check: `npm run rotate-dial:drive`.

Files: `nso_notch.js` (the geometry, THREE-free, `npm run notch:test`),
`app-cut.js` (`cutBladeSpec`, `cutBuildSizedBlade`, `cutNotchAt`, the card
wiring), `app-core.js` (the click's point and face, the ring grab under Cut), `app-rotate-handles.js` (rings under Cut), the Cut card
in `index.html`. Real-browser checks: `npm run notch:drive` (bars) and
`npm run notch:strand-drive` (a spiral of cord).

## The square blade, and Undo

**Which way "square" runs.** The blade loads square across the piece's longest dimension as it lies, and the length is read off the footprint's narrowest
rectangle (nso-bounds.js, `pieceFrame`). On a chunky, stepped footprint - a bracket whose legs differ in length - that rectangle can lie on a diagonal
by a few percent of area, and the blade then ran across a piece whose every wall is square to its own axes (the owner's Desk Side Hanger loaded at
29.7 degrees while the card said "square"). The Cut blade now also reads the piece's **side walls** (`pieceFrame(mesh, { walls: true })`, "WALLS ALONG
THE BODY"): if at least 30% of the wall length runs along the body axes, within 2 degrees, and the box along those axes is no more than 30% bigger than
the narrowest rectangle, the body axes are the frame and the blade is square to the walls. A bar modelled on a slant has its walls along the bar, so it
still reads off its hull and the blade is square to the bar. Every other tool keeps the frame it had.

**Undo of a cut keeps the card.** A cut made with the Cut card open (Chop or Plane) is undone with the card still open: the piece is back and selected,
and the blade is where it stood - the same blade, place, mitre and bevel (`cutMemo` on the Undo entry, `cutRestoreAfterUndo`). A cut made with the card
shut still closes it. Real-browser check: `npm run cut-square:drive`.

## Plane

**Plane** is Chop with one side thrown away: the blade is the same (slider, the mm box, mitre, bevel), but Cut takes the **nearer end** of
the piece off at the plane, all the way across, caps the cut face flat, and keeps **one piece** - the same name, in the place it stood, no
gap and no second piece. The readout says what it will do: `PLANE @ 0.2 mm - takes 0.2 mm off the low end, keeps 228.4 mm (Y)`. One Undo
puts the piece back (one step per Plane).

Chop and Dice keep 1 mm on each side of the blade (`MIN_CUT_SIDE_MM`): they make two pieces and neither may be a sliver. Plane makes one,
so its blade may stand **0.1 mm** (the slider's grid step) from either end. That is what it is for: taking off a thin standing artifact -
the 0.16 mm needles a thicken repair left on a piece's end faces, a rim of squashed first layer, a burr - without losing a millimetre of
real piece. A mitre or a bevel slants the cut face. Which end comes off is not chosen: it is the nearer one (the low end at dead
middle). The engine is Chop's own (`cutSplitAt`, app-cut.js, then `rawCut`: weld, clip, flat cap), so what is left is closed;
`app-cut-plane.js` keeps the one side and replaces the piece. Real-browser check: `npm run cut-plane:drive`.

Plane lands the blade on the 0.1 mm grid, so 0.2 mm from an end face that carries a 0.16 mm needle takes the needle and also the
0.04 mm of real face under it; a plane exactly on a face needs a finer position than the slider offers.

## Why a box, not a thinner plane

A cut that stops partway has a floor, and a floor needs a width: a
zero-thickness slit inside a solid is not a manifold. So the sized blade is a
solid and the cut is that solid subtracted from the piece (the manifold kernel,
the same `NSO_CSG` Carve and Subtract use). Kerf / notch width has a floor of
0.2 mm; under a nozzle width a slot cannot print, and the card clamps what you
type to it.

The full blade stays a split because a split is a different thing: the halves
meet exactly. A sized blade that happens to cover the whole section severs the
piece and loses the kerf, and says so.

## Strands

Cut a spiral of cord with a plane and the section is not one shape but one
**blob per turn the plane crosses**. `NSO_Notch.sectionClusters` slices the
piece's triangles at the plane and joins the section segments that share an end;
each group is a strand. The one whose outline passes nearest where the click met
the plane is "the" strand (distance is to the outline's segments, not its
corners - a click mid-way along a long flat face is far from its own corners).
It is outlined in yellow in the viewport and named in the readout ("1 of 6").

- **Sized + Follow strand**: what the blade's box holds is split into one solid
  per strand (`decompose`); the one nearest the click is taken, the others stay.
- **Notch**: the blade is made as wide as that strand's own section plus 0.5 mm
  each side, and starts at the strand's *own edge* on the side the click came
  from: a click on the top of a cord goes in from the top, on its flank goes in
  from the side. `Notch depth` is measured from that edge.

Checked, not assumed: on a spiral, the strand cut removes the same volume as a
plain blade narrowed to just that strand with detection off (10.6488 vs
10.6487 mm^3), and a notch of twice the width takes 2.016 times the volume, as a
slab of twice the thickness must.

### One thing that was wrong on the way, and why it is the way it is

The first strand cut subtracted *the strand's own piece* (blade ∩ piece) from
the piece. That solid's skin lies exactly on the piece's own skin, and a boolean
on coincident faces left a **pinched edge shared by four triangles** (found on
the real connector-string file: 0 non-manifold edges before, 1 after - at every
weld tolerance, with the kernel itself reporting a valid manifold). The blade is
now subtracted instead, clipped to a box a hair (0.05 mm) bigger than that
strand's extent, so nothing it does touches the piece's skin; the same volume
comes out and the result is clean. If another strand comes inside that clip box
the clip would take it too (checked by volume), so the exact piece is used and
the status line carries a warning if the result is not clean. The spiral drive
check asserts 0 open / 0 non-manifold edges on every cut.

## The blade turns in place

Mitre and bevel turn the cut plane about a pivot. For the full blade (an infinite
plane) that pivot is the piece's centre line, and it is invisible. A sized blade
is a finite box where you clicked, so turning it about the centre line swung it
round that line - up to 13 mm away from the click at a 90 degree mitre on a test
piece ("the blade flies around"). Now a sized or notch blade turns about its own
centre: the click carried onto the plane, which keeps passing through it. The
blade holds its place in its own plane through every angle (checked from bevel
-90 to 90 and mitre 0 to 270, and against the old code, which fails it).
A cut keeps 1 mm of piece each side of the plane, so on a click right on the top
face with the blade turned flat the plane can sit up to 1 mm off the click.

## What the kernel does to a piece, and what the status line says about it

The cut runs through the manifold kernel, which on the way in re-triangulates a
piece's *flat faces*. On a piece with fine detail in one it can leave pinched edges
and a zero-volume fin that the original did not have as the app counts it. The
text-repaired hand (`text_repair_test.3mf`, 148,578 triangles, 0 open and 0
non-manifold edges to the app) comes back from the kernel with **no blade at all**
as 2 bodies and 20 non-manifold edges, around the detail on its flat base: 217
triangles there become 205 different ones. Not near-duplicate vertices (welding
finds none) and not degenerate triangles (there are none).

So the cut is judged against **the piece as the kernel holds it**, not against the
original soup:

- the cut added edges -> `WARNING: the cut added N ... (before -> after)`;
- it added none but the kernel's own count is not zero -> "the boolean kernel
  already leaves N pinched edges in this piece before any cut ... the cut added
  none - Check piece can repair them".

That fin is also what made Split to parts refuse a cut hand ("part 2 is too small
to be a piece"): another reason the separation folds dust in.

Speed: the edge counts use a quick rounded-edge counter (`cutEdgeFaults`, about a
tenth of a second on 150,000 triangles) instead of `NSO_buildAdjacency` (about
seven seconds each, three times a cut); the distance weld only runs when the
result is worse than the piece already was. The hand cut went from 42 s to 19 s;
the rest is the app's overlap check (6.6 s), the kernel import (2.5 s) and Split
to parts' analysis (6 s).

## Using it

1. Open **Cut**. Pick **Sized blade** or **Notch**.
2. **Click the face** the blade should go into. It anchors there and goes in
   *against that face's normal*: a click on a top face comes down, on a side face
   comes in from the side. The readout says which. A face lying in the cut plane
   has no sideways lean to read, so the blade comes down from above - or, with
   the blade lying flat, goes in through the section edge nearest the click.
3. Slide it along the piece with the slider / arrows; angle it with the mitre and
   bevel. The blade is drawn as the box it will cut. (Clicking *inside* the
   blade's own box still drags the blade, as it always did; click the piece
   outside it to move the anchor.)
4. **Cut.** One Undo (`Undo: Notch reverted`) puts the piece back vertex for vertex.

The sized blade starts 1 mm clear of the face so its edge is never coplanar with
it. That 1 mm is air: **Depth is measured from the face** (for Notch, from the
strand's edge), and the volume taken is exactly `kerf x width x depth` on a flat
face, at mitre and bevel too (the slant of a bevelled blade averages out across
the kerf). The blade starts where the clicked face meets the *plane*, not where
you clicked - a bevel swings the plane away from the click, and a blade started
from the click's depth ends up buried.

## What can come out

- **A notch / nick** - one piece, closed (0 open, 0 non-manifold edges).
- **A severed piece** - a blade through a finger, a strand, or wide and deep
  enough to cover the section. The bodies it leaves are **separated into pieces**,
  as the full blade does: Split to parts runs for you, each piece where it stood
  (close Cut to drag them apart). It is its own Undo step, so one Undo takes the
  separation back and the next takes the cut back. A body under 0.1 mm across -
  a sliver the model carried, which Split to parts alone would refuse over - is
  folded into the largest part, not dropped and not refused. If nothing real came
  away (only such a sliver), the status says so.
- **A refusal, with the piece untouched** - kerf / width / depth under the floor,
  a Notch whose plane crosses nothing ("slide it onto a strand"), a blade that
  does not reach the piece, a piece that is not a closed solid the kernel can
  cut, or a cut that would leave nothing.

## Notch on a part with an inside, and From / To

A channel, a U, a slot in a wall: the plane's section is one blob, but its
bounding box is not the wall that was clicked. When the section is not convex
the notch is fitted to the FACE under the click (nso_notch.js `faceRun`): it
goes in from that face, as wide as the face runs; where the face ends in an
inside corner the notch is carried through the fillet and stops flush with the
wall it meets. Where it ends at an outside corner the notch goes THROUGH the
corner - on while there is still material in its band (a rounded or chamfered
mouth, up to 5 mm), out into air, then the 0.5 mm margin past - so no strip of
the corner is left standing on the face as a step. Cords and bars (convex sections) are notched as before,
across the whole strand.

With the blade lying flat (mitre 90, bevel 90) a click on the TOP of a wall is
a face in the blade's own plane: it does not move the blade (the slider sets
the height), and the blade goes in through the section's edge nearest the
click (`edgeEntry`) - near a wall's inner edge, the inside face.

**From / To** (Notch fields, app-cut-notch-span.js) set the notch by its two
ends: the blade goes to the middle and Notch width becomes the gap. With the
blade flat they are heights up from the bottom of the piece; otherwise they
are on the slider's scale. The slider steps in 0.1 mm; the notch carries the
remainder, so the ends are exactly what was typed until the slider moves.
Checked by `npm run notch:span:drive`.

What a box holds can come apart into the material and a sliver of no volume
where the box grazes the surface; the strand "nearest the click" is chosen among
the parts with a real volume (it used to pick the sliver and report that the
blade did not reach the piece). After a Notch, Sized or whole-plate cut the
piece's white edge is drawn again on its new mesh: it stayed on the old one.

The blade's handle (ball and bar) is drawn over everything, so a press where
it is seen takes hold of the blade on every blade, never the face behind it.

## Not done (said plainly)

- **No wall-thickness check.** A notch that stops 0.2 mm short of the far side is
  cut as asked and leaves a 0.2 mm skin. Carve refuses that (`NSO_Thickness`);
  this does not yet. Run **Check piece** after a deep notch.
- **Notch is a nick across the strand, not a groove along it.** A channel that
  follows a strand's edge lengthwise round the spiral is a different, larger
  tool (path-following) and is not built.
- **Position is by click.** No in-plane drag or typed offset; to move the blade
  sideways, click again. After a cut the anchor resets (the piece is re-centred).
- **Pockets.** A face *parallel* to the cut plane cannot be pocketed by Depth.
  Use Kerf as the pocket depth and slide the plane to the face.
- **Curved faces** use the tangent plane at the click.
- **Follow strand** picks by the plane's section, so two strands that *touch*
  (one blob) are one strand.
- **Mitre and bevel** are supported; bevel's removed volume is checked on a flat top face only.
- **The kernel's own pinched edges** (above) are not repaired by the cut; the status line names them, and Check piece can repair them.
- **Separated pieces stay where they stood**, a kerf apart; the full blade also parts its halves on the plate.
