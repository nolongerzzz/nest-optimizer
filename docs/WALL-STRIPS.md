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
**bracket** on the top end carries a shelf. Nothing goes into the wall. Without the foot and bracket it is a printed
furring strip: something on the wall, or floor to ceiling, that takes a screw anywhere up its front.

## The card

| | |
|---|---|
| **Height / Width / Depth** | desk to the strip's top end; across the wall (40 takes a 1 1/2 in tape); off the wall |
| **Bed** | P1S (pieces to 246 mm), A1 mini (170), or custom Longest; **Sets**: how many strips Add to plate drops |
| **Joint** | the dovetail's Neck, Tip and length; **Cap**: the roof in front of the socket; **Fit**: clearance round the tongue |
| **Screw points** | Pilot holes Ø, **Pitch** up the strip, **Spread** between the two columns (0 = one), depth. **Fit Wall plate** sets Pitch and Spread from the Wall plate card's plate |
| **Foot** | Out (forward of the strip), Wide (on the desk), Toe (height at the tip) |
| **Shelf bracket** | Arm (reach from the wall), Leg (down the strip's front), Thick, Arm T, Web, Lip; Board holes along the arm's top |
| **Drawing** | left: from the side as it stands; right: from the front. Amber = joints |
| **Add to plate** | every piece, Sets times over, as pieces of their own beside the selection; one Undo |

Strip pieces print **on their backs** (wall face down); the bracket prints **on its side**. No supports.

## How it goes together

- **The joint.** The upper piece has a dovetail tongue on its bottom end; the lower a socket in its top end. The socket
  is open to the wall side and roofed at the front by the Cap (a bridge across the socket when printed). Slide the tongue
  in from the back, then put the strip on the wall: the wall is behind the tongue, the cap in front, the dovetail holds
  it up, down and sideways. The shoulders each side of the tongue carry the load.
- **Screw points** start just above the foot and repeat every Pitch. Seams are placed between two rows, so a joint costs
  no screw point when Pitch has room for it (Pitch − hole − dovetail length ≥ 2 mm); otherwise the rows in the joint are
  left out and the readout says how many.
- **Two plates on one strip.** The two columns are Spread apart, one each side of the centre line. A plate's screws,
  `inset` from its edge, land on the near column; the next plate's on the other. `fitPlate()` works out, for a plate with
  `rows` between its top and bottom screws: Pitch = rows / n (12 to 30 mm) for the n that leaves the smallest gap between
  stacked plates, Spread = 2 × inset + 1, strips plate width + 1 apart. For the 250 x 220 plate with screws 8 in: Pitch 17
  (204 = 12 × 17; plates stack every 221 = 13 × 17), Spread 17, strips 251 apart - the card's defaults.
- **The bracket** sits with its lip on the strip's top end - that is where the weight goes into the strip - and its leg
  down the front. Two screws go down through the lip into pilot holes in the top end, from above, where a driver reaches;
  they only stop the bracket tipping forward. The leg covers the top `Leg` mm of the strip's front: plates go below it.

## How it is made

`plan(spec)` is plain JS and draws the card's views: the rows of holes, the seams (even pieces, snapped to sit under a
row, moved a row up or down when that makes every piece fit), each piece's holes, the bracket's outline.

`make(wasm, spec)` builds each piece: the strip is a box plus the dovetail extrusion (Depth − Cap − Fit tall), plus the
foot (its side profile extruded across and turned), less the socket (the dovetail grown by Fit, Depth − Cap deep from
the back) and the holes in one subtraction. The bracket is its side outline less the window (the triangle moved in by
Web), extruded by Thick, less its holes. Each part is moved to stand beside the last on z = 0.

## Known limits

- The back is flat: tape thickness stands the whole strip off the wall, foot included.
- One bracket shape (a right triangle with a window); the shelf board itself is not made here - a Wall plate with
  No slots, cut to tiles, screws to the Board holes.
- The bracket is as long as its Arm on the bed: 240 does not fit an A1 mini (the readout says so).
