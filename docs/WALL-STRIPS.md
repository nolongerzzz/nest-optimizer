# Wall strips — uprights for the wall plates: taped to the wall, standing on the desk, locked end to end without a screw

`nso_wallstrip.js` (headless, THREE-free, on the Manifold kernel), `app-wallstrip.js` (the card), in
**Generate > Wall strips**, under Wall plate. It makes **new pieces** on the plate; it edits nothing.

```
node tools/nso_wallstrip_test.js           headless: the plan, closed meshes, the joint put together, plate fit, foot, bracket, refusals
node tools/nso_wallstrip_drive_check.js    the real card: preview, fields, Fit Wall plate, Add / Sets / Undo
```

`npm run wallstrip` (testSteps), `npm run wallstrip:drive` (driveSteps; `WALLSTRIP_SHOTS=dir` writes screenshots).

## What it is for

A strip stands on the desk (or the floor) against the wall. Hook-and-loop tape on its flat back keeps it on the wall; the
**foot** carries the load down into the desk. Wall plates screw to the front of two strips and tie them together. A
**bracket** hooks onto the top end, over the plates, and carries a shelf; a **header rail** ties the strips' tops together
and adds tape where the shelf pulls. Nothing goes into the wall. Without the foot and bracket it is a printed
furring strip: something on the wall, or floor to ceiling, that takes a screw anywhere up its front.

## The card

| | |
|---|---|
| **Height / Width / Depth** | desk to the strip's top end; across the wall (40 takes a 1 1/2 in tape); off the wall |
| **Bed** | P1S (pieces to 246 mm), A1 mini (170), or custom Longest; **Sets**: how many strips Add to plate drops |
| **Joint** | the dovetail's Neck, Tip and length; **Cap**: the roof in front of the socket; **Fit**: clearance round the tongue |
| **Screw points** | Pilot holes Ø, **Pitch** up the strip, **Spread** between the two columns (0 = one), depth; the plate's thickness, Standoff and screw Inset. **Fit Wall plate** sets all of these, and the rail's Across, from the Wall plate card's plate |
| **Foot** | Out (forward of the strip), Wide (on the desk), Toe (height at the tip) |
| **Shelf bracket** | Arm (reach from the wall), Leg (down the front of the plates: longer = a deeper brace), Thick, Arm T, Web, Lip; Board holes along the arm's top |
| **Header rail** | on / off, **Across** (strip to strip, centre to centre), High (40 takes the tape) |
| **Drawing** | left: from the side as it stands; right: from the front. Amber = joints |
| **Add to plate** | every piece, Sets times over, as pieces of their own beside the selection; one Undo |

Strip pieces print **on their backs** (wall face down), the rail **front face down**, both without supports; the bracket
prints **on its side** and needs support under its tab only (8 x 11 x 18 mm, 8 mm off the bed).

## How it goes together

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
  the wall is behind it. It lifts straight out. The tab sits between the two columns of screw points, so the top row of
  holes stays; with one column (Spread 0) the rows in the pocket are left out.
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
- The leg is as wide as the bracket (24) and lies over the seam between two plates: it covers 12 mm of each plate's edge.
