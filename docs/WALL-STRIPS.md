# Wall strips — uprights for the wall plates: taped to the wall, standing on the desk, locked end to end without a screw

`nso_wallstrip.js` (headless, THREE-free, on the Manifold kernel), `app-wallstrip.js` (the panel), in the **Wall mount**
card (left column, between Sculpt and Assemble; `app-wallmount.js`). It makes **new pieces** on the plate; it edits nothing.

```
node tools/nso_wallstrip_test.js           headless: the plan, closed meshes, the joints put together, plate fit, foot, bracket, rail, refusals
node tools/nso_wallstrip_drive_check.js    the real card: the part picker, each part's preview, the fields, Fit the plate, Add part / Add set / Undo
```

`npm run wallstrip` (testSteps), `npm run wallstrip:drive` (driveSteps; `WALLSTRIP_SHOTS=dir` writes screenshots).

## What it is for

A strip stands against the wall. Hook-and-loop tape on its flat back keeps it there; a **foot** under it carries the load
down into the desk. Wall plates screw to the front of two strips and tie them together. A **bracket** hooks onto the top
end, over the plates, and carries a shelf; a **header rail** ties the strips' tops together and adds tape where the shelf
pulls. Nothing goes into the wall. On its own - no foot, bracket or rail - a strip is a printed furring strip: something on
the wall, behind a plate or floor to ceiling, that takes a screw anywhere up its front.

## The Wall mount card

**Part** picks what the fields set, what the preview shows and what **Add <part>** drops: **Plate** (docs/WALL-PLATE.md)
or one of the strip system's four parts. One spec describes the whole assembly; **Add set** drops every part that is on.
A new wall-mount part is a tile in `#wm-part-row`, an entry in `PARTS` (app-wallmount.js) and its panel.

| Part | Fields |
|---|---|
| **Strip** | Height (desk to top end, the foot included) / Width (40 takes a 1 1/2 in tape) / Depth; Bed (P1S 246, A1 mini 170, custom); **Tab below** and **Socket above** for a strip with no foot or bracket; Joint (Neck, Tip, length, **Cap**, **Fit**); Screw points (Ø, **Pitch**, **Spread**, depth) and the plate they carry (thickness, Standoff, Inset, Rows). **Fit the plate** sets these from the Plate part |
| **Foot** | Strips stand on a foot (on / off); Out, Wide, Toe |
| **Bracket** | on / off, **Heel screws**, Board holes; Arm, Leg, Thick, Arm T, Web, Lip |
| **Rail** | on / off, **Across** (strip to strip, centre to centre), High |

Below them: the drawing (side and front; the picked part is lit, joints amber), Count, Add <part>, Add set.

Strip pieces and the foot print **on their backs**, the rail **front face down**, all without supports; the bracket prints
**on its side** and needs support under its tab only.

## How it goes together

- **The foot** is its own part, so it can be printed in TPU to take up a little vibration. It is Toe + Out tall under the
  strip and has a strip's capped socket in its top; the strip starts on top of it and its bottom tab drops in from the wall
  side. With Foot off the strip runs from the floor: a plain bottom end, or a tab (Tab below); and a socket on top
  (Socket above) if another strip is to stand on it.
- **The joint.** The upper piece has a dovetail tongue on its bottom end; the lower a socket in its top end. The socket
  is open to the wall side and roofed at the front by the Cap (a bridge across the socket when printed). Slide the tongue
  in from the back, then put the strip on the wall: the wall is behind the tongue, the cap in front, the dovetail holds
  it up, down and sideways. The shoulders each side of the tongue carry the load.
- **Screw points** repeat every Pitch: counted up from just above the foot, or - with a bracket - down from the top, the
  top row Inset + 0.5 under it, so a plate's top edge is level with the strip's top and the plates run right up under the lip. Seams are placed between two rows, so a joint costs
  no screw point when Pitch has room for it (Pitch − hole − dovetail length ≥ 2 mm); otherwise the rows in the joint are
  left out and the readout says how many.
- **Two plates on one strip.** The two columns are Spread apart, one each side of the centre line. A plate's screws,
  `inset` from its edge, land on the near column; the next plate's on the other. `fitPlate()` works out, for a plate with
  `rows` between its top and bottom screws: Pitch = rows / n (12 to 30 mm) for the n that leaves the smallest gap between
  stacked plates, Spread = 2 × inset + 1, strips plate width + 1 apart. For the 250 x 220 plate with screws 8 in: Pitch 17
  (204 = 12 × 17; plates stack every 221 = 13 × 17), Spread 17, strips 251 apart - the card's defaults.
- **The bracket** goes on over the plates. Its lip sits on the strip's top end - that is where the weight goes into the
  strip - and reaches forward over the plates' top edge; its leg hangs in front of the plates (strip depth + Standoff +
  Plate + 0.3 off the wall) and leans on them where their own posts back them. A tab under the lip drops into a pocket
  in the strip's top end, behind 5 mm of the strip's front (the bracket's cap): pulled forward the tab meets that cap, and
  the wall is behind it. The tab sits between the two columns of screw points, so the top row of
  holes stays; with one column (Spread 0) the rows in the pocket are left out.
- **The heel.** The upper hook takes the pull; the leg's foot only pushes on the plates. To fix that end too, the leg runs
  on below the brace as a heel with a hole each side (countersunk when the bracket is wide enough), placed on the plates'
  own lower corner screws (top row − Rows): those screws, about 30 mm long there, go through heel, plate and post into
  the strip. Leg must end at that row - 220 for the 220 plate; a Leg that does not says which does. No new holes anywhere.
- **The header rail** lies between two strips, level with their tops. Each end has a dovetail that drops, from the
  front, into a socket in the strip's side with a 3 mm floor on the wall side. The rail lies over those floors: its tape
  holds the strips' tops to the wall, and the dovetails keep the strips from spreading or racking. Put the strips up,
  then press the rails in.

## How it is made

`plan(spec)` is plain JS and draws the card's views: the rows of holes, the seams (even pieces, snapped to sit under a
row, moved a row up or down when that makes every piece fit), each piece's holes, the bracket's outline.

`make(wasm, spec)` builds each piece: the strip is a box plus the dovetail extrusion (Depth − Cap − Fit tall), plus the
foot (its side profile extruded across and turned), less the socket (the dovetail grown by Fit, Depth − Cap deep from
the back), the bracket's pocket, the rail sockets and the holes in one subtraction. The bracket is its side outline less
the window (the triangle moved in by Web), extruded by Thick, plus the tab, less its holes. The rail is a box and its two
dovetails, turned over. Each part is moved to stand beside the last on z = 0.

## Known limits

- The back is flat: tape thickness stands the whole strip off the wall, foot included.
- One bracket shape (a right triangle with a window); the shelf board itself is not made here - a Wall plate with
  No slots, cut to tiles, screws to the Board holes.
- The bracket is as long as its Arm and as wide as Leg + Arm T + Lip on the bed, the rail Across less the strip width:
  the defaults fit a P1S, not an A1 mini (the readout says so).
- Every top piece gets a rail socket in both sides; on the last strip of a run the outer one is unused.
- The leg is as wide as the bracket (28) and lies over the seam between two plates: it covers 14 mm of each plate's edge.

## The rail made for the top plate (2026-12-18)

With a plate locked (Wall mount card), the Rail part makes the header rail for the TOP plate between its strips too:

- **Pad** - its front fills the gap behind the plate (the posts' standoff less 0.2), so the plate's top pushed back lands on
  the rail. A pocket behind every slot it covers lets hooks (a cradle's too) go in and hang.
- **Tabs for the plate** - the Bar part's tabs (docs/WALL-BAR.md): forward through picked slots of the plate's top row, up in
  front of its face. Hold the plate a catch (5.5) high, push it back over them, drop it, then the screws. Pick them on the
  *Top plate* view (click a ringed slot); leave the cradles' slots without.

The rail's band is the strip's top; the plate's top is worked out from the top screw row (with a bracket, 0.5 under the
strips' tops). With a pad or tabs it prints on its back, a little support under the dovetails' ends and the catches. Both off,
or no plate locked: the plain rail, front face down. Tested in tools/nso_wallbar_test.js (section 7) and
tools/nso_wallbar_drive_check.js (section 5).

## The TPU shoe (2026-12-18)

For a foot printed hard (PLA), the Foot part's **Print** can be *Shoe* (or *Foot + shoe*): a TPU cup the foot's flat bottom
sits in - a **Sole** (3) under it and a **Rim** (4, lower than the toe) up its sides and front, 2 mm thick, 0.3 clear, OPEN on
the wall side so it cannot hold the foot off the wall. It lifts the strips by the sole. Prints flat, no supports. With the
strips velcroed up, lower the desk, set a shoe under each foot, raise the desk back up. Tested in tools/nso_wallstrip_test.js
(7b) and tools/nso_wallstrip_drive_check.js (5b).

## The bottom rail, and the bracket pocket off (2026-12-19)

**Bottom rail** (Rail part): a second rail at the TOP PLATE'S BOTTOM edge, **High** (50) up from it. It ties the strips
together there too and, made for the locked plate, is a pad with a pocket behind every slot it covers (no tabs): what hangs on
the plate pushes its bottom back onto the rail, not into the gap, so the plate cannot crack there. Its sockets are cut in the
strip piece that holds them whole, its dovetails as high in its band as they go clear of a seam - at 50 that is the top piece,
so the base pieces stay as they were (a shorter rail can land under the seam, and says so). **Print**: Both / Header / Bottom.

**Bracket pocket** (Strip part): off leaves the shelf bracket's pocket out of the top piece. The rows of screw points stay
where the bracket put them, so new top pieces match the base pieces already printed.

Tested in tools/nso_wallstrip_test.js (6c: seams, rows and base pieces unchanged; the bottom rail between two top pieces)
and tools/nso_wallbar_test.js (8: the plate's bottom lands on it, a cradle's lowest hooks clear it).

