# G-scope - the contract

READ THIS FIRST. Every G-scope ticket from the redo on (round 1a onward) reads
this file before touching `app-microscope.js` and the `app-gscope-*.js` files,
and keeps it current in the same PR: what a ticket changes in the behaviour
below, it changes here. The older per-feature notes (GCODE-MICROSCOPE.md,
GSCOPE-SELECT.md, GSCOPE-FEATURES.md, ...) still hold for what this file does
not cover; where they disagree with this file, this file is right.

Each item says what the user sees, then where it lives and what checks it.

## 1. Two plates, side by side - no toggle (round 1a; made the same in round 2b, item 6)

**What it is.** Bambu Studio's multi-plate view. Both plates stand on one floor,
**plate 1** on the left and **plate 2** to its right. They are the same size
(120 mm, or bigger if what either holds spreads wider; both grow together), a
plate and a gap apart. Each has a small label lying on the floor in front of
it ("Plate 1", "Plate 2"). What each plate holds, and how every control acts on
it, is item 6.

**Active plate.** One plate is active. A **click on a plate** - its floor, its
label, or anything standing on it - makes it active: its outline lights, the
other's dims. A *drag* that starts on the other plate orbits and activates
nothing. **Every G-scope tool, the Features list, the slider, the readouts and
EXPORT act on the active plate.** Nothing on screen moves when the active plate
changes: the plates stay where they stand.

**Copying across** is item 11: press the thing on one plate, drag it over the
other, let go - a copy lands there, where it was let go.

**Plates 3 to 6** (2026-11-12, the owner: "allow multi plate preview, since we
have up to 6 plates"). The main view has up to six beds (docs/BEDS.md), and a
bed's Preview lands on G-scope's plate of the same number: `openFile` /
`openSlice` take `opts.plate` (1 to 6) and make that plate active before the
file is read; the other plates are not touched. Without `opts.plate` (one bed,
Import) the file lands on the active plate, as before. Plates 1 and 2 always
stand; plates 3 to 6 stand only while they hold something (or are the active
one), in number order right of plate 2, and an emptied one goes once another
plate is made active. Everything on them works as on plates 1 and 2, except a
drag copies from plates 3 to 6 to plate 1 (1 and 2 copy to each other).
Internally they are `'p3'` ... `'p6'`; `NSO_MICROSCOPE.livePlates()` lists the
plates standing, `bedPlate(n)` maps bed n to its plate. Compare's plate (`'cmp'`)
is labelled **Compare** (it was "Plate 3") and stands last; Compare still takes
plates 1 and 2. Gate: `gscope:bed-plates` (tools/nso_gscope_bed_plates_test.js).

**Removed.** The LENS | TAKE toggle, the names LENS and TAKE anywhere a user
reads them, and the shown-plate switch (one plate drawn at a time). The corner
row is **BACK · ◎ · CLEAR · EXPORT · CLOSE**; ◎ (`#ms-btn-frame`) frames both
plates and everything on them, which is also the default view every open
starts in.

**Export follows the active plate, the same on either.**
- **Selection** (or **Selected piece**, on a plate of pieces), and **Sliced
  piece** while a slice made here is shown.
- **Whole plate**, on any plate that holds pieces or a mesh: every piece to the
  main plate (each its own object, one Undo), or as one STL, `Plate_1.stl` or
  `Plate_2.stl`.
- The same content on either plate exports byte-identical files.

**How it is built** (`app-microscope.js`, "Two plates, side by side").
- The module variables (`doc`, the selection, boxes, layer range, ...) are the
  active plate's. The other plate's are stashed, with its own three scene
  groups, meshes and clip planes.
- **The active plate always stands at the world origin**, so every coordinate
  in the file (picks, boxes, clip planes, a drop) is the active plate's own,
  exactly as when one plate was shown at a time. The other plate's groups and
  floor are drawn beside it (`placePlates`), and a change of active plate moves
  the camera by the same step (`shiftView`).
- Internally the plates keep their old keys, `'lens'` (plate 1) and `'take'`
  (plate 2): `NSO_MICROSCOPE.plate()`, `plateDoc(name)`, `showPlate(name)` /
  `activatePlate(name)`, `plateOffset(name)`, `plateSide()`, `plateState(name)`
  (camera in that plate's own frame), `takePieces(name)` (a plate's mesh
  objects; plate 2's by default), `frame()`.

## 2. CLEAR (round 1a; round 2b, item 9)

Item 9: CLEAR empties the active plate and nothing else. Shift-CLEAR is gone.

## 3. CLOSE and BACK keep the plates (round 1a; 2026-11-11)

Since 2026-11-11 (the owner: "make all plates survive a close, so I can jump back
and forth between main and G-scope") CLOSE, BACK (a producer's way back, e.g.
Picture), and every export that leaves G-scope **put G-scope away with its plates**:

- plates 1 to 6 and the Compare plate (a compare, its Compare state with it) come back
  as they were left when the rail button opens G-scope again - the same
  documents, what was isolated or selected, the slider, the Features list - on
  the plate that was showing;
- **plate 1, when it is a read of the main plate or empty, is read again** on
  that open (the main plate may have changed meanwhile; an empty main plate
  empties it; an emptied plate 1 - CLEAR, then CLOSE - keeps nothing). Anything
  else on plate 1 - an import, a slice - is kept as it was;
- a close still ends what is half done: a Compare pick, the drag in hand, the
  ▾ menu or Export card, REGION;
- while G-scope is put away plate 1 is the active plate, so a file opened from
  the main view (Import, or a Preview with one bed) lands on plate 1 as before,
  and the other plates are untouched. With more than one bed, a Preview lands
  on the plate of its bed's number (item 1, Plates 3 to 6).

With nothing on any plate a close is the old end of the visit: `reset()`, and
the next open reads the plate (or the imported file) fresh. `NSO_MICROSCOPE.reset()`
still drops everything.

`close()` keeps the scene and records the plate that was showing
(`keptPlate`); the rail button calls `resumeKept()` before anything else.
Gate: `gscope:close-keep` (tools/nso_gscope_close_keep_test.js).

## 4. The Features list: checkboxes only (round 1b)

**What it is.** The slicer's line types, Bambu-style - swatch, name (count), a
checkbox - and nothing but checkboxes:

- **Shown = the union of the checked rows.** All checked is the whole piece;
  none checked is nothing; checking a row again draws that line type again,
  type by type.
- **A click on the row text toggles its box** (the text is the box's
  `<label>`), and does nothing else. **Hovering a row does nothing.** There is no
  row-click isolate, no hover preview, no snap-back, and a row is not dragged.
- **Whatever is shown is what a click, Isolate, a drag and Export act on.** A selection
  keeps its moves, but only the checked line types' moves are exported, copied
  across to the other plate or swept as a solid (`actedOn()`); a press where an unchecked
  type is drawn has nothing to take. Check it again and it is acted on again.
- **Check all** (`#ms-btn-show-all`, in the list's own head since round 2c; it
  was the VIEW card's, and before that Show all) checks every box - Travel
  too - and nothing else: an isolation stays as it is.
- One set of boxes for both plates (`FEATURE_OFF`): unchecked on plate 1 is
  unchecked on plate 2.

## 5. The column: IMPORT · READ PLATE | SELECT · VIEW (round 1b; gone in round 2c)

Round 2c took the column away: ONE card holds what it did (item 12). The
round-1b moves below stand, with their homes as they are now:

| was | now |
|---|---|
| **OVERHANGS** | Gone from G-scope. Overhang detection is the plate **SUPPORTS** card's. The row (`ms-support-row`, `ms-btn-overhangs`, `ms-overhang-angle`, `ms-support-read`) is deleted; `app-gscope-support.js` still loads but nothing in G-scope switches its markers on (only its `setOn()` API). `gcode:gscope-support` and `support:ui` tested that G-scope UI, not the engine (the engine is `support:*`, `tree:*`, `support:card`, `support:workflow`), so both are **retired**. |
| **RENDER** (Toolpath / Solid) | A row of the card's **Slice** side (item 12): shown while a toolpath is open (a slice made here, or a sliced file). |
| **True width** (a toggle under Toolpath / Solid, on by default) | Toolpath view only: every extrusion move is also drawn as a bead (`beadMesh`) - a hexagonal section at its real width and height, top at the nozzle Z, the way Bambu Studio draws a slice - so how lines lie and touch can be compared from any side. Moves printed without a stop are one body with mitred joints (no corner notch); a bead that stops, or turns back by more than 100 deg (an infill turnaround), ends in a point. Display only: the thin lines stay on top and are still what is picked and hovered; Travel gets no bead; off, or in Solid, the view is the hairline lines as before. It is not the solid Export writes (that is NSOGcodeSolid). |
| **SLICE** (nozzle, layer, walls, infill, pattern, support below) | Was **"Slice settings"**, the card's Slice side; since the Print card (docs/PRINT-CARD.md) G-scope sets no slice: the Slice row is a note saying whose settings made what is shown, and a file opened here is sliced at the printer profile's defaults. The two Slice exports (piece to plate / as STL) were already the EXPORT card's "Sliced piece". |
| **CROP Z** ("Crop out band") | **TAKE BAND**, the card's Slice side: the slider's range IS the band, and Take band (`#ms-btn-take-band`) isolates it as one piece - the Range card's selection (`rangeTarget`) - to drag onto the other plate or export. Nothing is cut out of anything any more (`cropZBand` is gone). |

## 6. The two plates are the same (round 2b)

**What the user sees.** Plate 2 is a second plate 1: its own zone, not a
staging area. Every control acts on the **active** plate and works identically
on either:
- **IMPORT** and **READ PLATE** (IMPORT ▾) load into the active plate, in
  place of what it held. The other plate is not touched.
- The **Features list**, the **slider**, the card (its switch and both sides'
  rows) and **EXPORT** act on the active plate's document, whatever it is.
- A drag copies across in **both** directions (item 11).
- **CLEAR** empties the active plate (item 9).

Nothing needs a drag to plate 2 just to export: each plate exports itself.

**What a plate holds.** Nothing (an empty plate shows "Plate N is empty" and
waits for Import, Read plate or a drag), or one document:
- a plate read;
- an imported file (STL, 3MF, sliced `.gcode.3mf`);
- a slice made here;
- or **pieces**: what drags set down on a plate that was empty, a mesh
  document of pieces (source `'take'`).

A piece copied off a slice keeps its moves, so it can join a slice or be
exported "as solid".

**How it is built.**
- `plateDoc(name)` is either plate's document. Both plates start empty
  (`freshPlate`).
- `open(d)` loads into the active plate. The plate side is what either plate's
  document needs (`sizePlates`).
- The imported file is kept as a copy (`importCopy`), so whatever is set down
  on the plate showing it never reaches the file itself.
- Nothing is gated on which plate is active any more. The Slice card, the range
  card's drag and every Export row read the active document. The checks that
  used to read "plate 2" now read what the document is: `isPieces(doc)`, or
  `hasBeads(doc)` (a mesh holding pieces still made of beads).

## 7. REGION: place, then isolate (round 2c)

**What the user sees.** REGION is a row of the card, on both sides. Its button
(`#ms-mode-select`) arms and disarms the capture box; off, a click in the view
is the piece's.

- Armed, the hover shows the box a click would place - a wire, with what it
  would hold outlined. On a sparse spot of a slice, where no move's midpoint
  falls inside the default box, the box still shows, holding nothing (before,
  the hover showed nothing there, and the click placed nothing).
- **One click PLACES the box** - the default size, or the last box's shape -
  **and does nothing else.** What it holds is the selection, lit; nothing is
  isolated. Another click places another box; the selection is what they hold
  together.
- The box's dots size it (item 8). Sizing isolates nothing either.
- **Isolating is a second, deliberate action**: a click **inside** the box -
  on the box itself, never on a dot - or **Isolate** in the REGION row. Either
  isolates what the boxes hold, taken from the boxes again (a piece moved or
  dropped since may have been selected). Click inside again, or Escape, and it
  is whole again. A click on a piece the box holds but outside the box places
  another box, as any click does while REGION is armed; once something is
  isolated, a click on it makes it whole again whatever REGION is.
- A press inside the box that travels past the slop scales the box's
  footprint, from where it was pressed; one let go in place is the click
  above, and a hand's jitter on the way does not resize the box.
- Where the box would hold nothing, the press is not taken: a drag from there
  orbits, as on bare floor, and a click there still places the box.
- **Escape removes a box that is not isolated** - the last one placed. With no
  box left, Escape disarms REGION, and only then closes G-scope (item 12's
  Escape ladder). **Clear boxes** removes them all.

**How it is built** (`app-microscope.js`). `clickTarget` places a `'box'`
target and returns - it never isolates it. A press inside a placed box
(`boxOwnsPress` → `'face'`) is noted as `view.boxPress`, and `onPullUp`
isolates on a click that never travelled (`isolateBoxes`, which Isolate calls
too); a `'dot'` press never isolates. The box handler's footprint drag
(`resizeR`) waits for the slop and scales from the press. `targetAt`, armed,
answers with the box even when `selectByBox` catches nothing (`items: []`),
and `onPressCapture` leaves such a press to the orbit (`view.regionPress`
places the box on a click). Armed and nothing isolated, the selection under
the pointer is not "the selection" (`selectionTakes`), in `pressTarget`, the
hover and the plate-2 grab alike. `removeLastBox`, `disarmRegion`.

## 8. The handle balls: always on top, always theirs (round 2c)

- A box's three dots - the centre (move, blue), the top (thickness, orange)
  and the corner (X and Y, green) - are **drawn over everything**: no depth
  test, after the hover and the highlight (`renderOrder` 20), like the rotate
  rings. And **never smaller than 6 px** on screen, whatever the zoom.
- **They always own the pointer.** A left press on a dot is a handle drag in
  every mode - REGION armed or not - even with the piece between the camera
  and the dot. It never falls through to the piece: no pick, no pull, no
  isolate. A dot is picked **on screen**, within 10 px of where it is drawn
  (`dotAt`), in the old order where two overlap: centre > top > corner. A
  right press still pans.
- A dot pressed and let go without moving isolates nothing. Over a dot the
  cursor is the grab hand, and nothing new is outlined.

**How it is built.** `makeBoxVisuals` (the materials), `dotsOnScreen` (the
render loop keeps each dot's least size), `dotAt` (used by `boxOwnsPress` in
`onPressCapture`, by the box drag handler and by the hover).
`NSO_MICROSCOPE.boxDots()` gives the dots' screen points, for checks.

## 9. CLEAR empties the active plate (round 2b)

- **CLEAR** empties the **active** plate and nothing else: its document,
  pieces, selection, boxes, isolation, clears and slider (`emptyPlate`). The
  other plate is not touched, byte for byte. The active plate stays active,
  empty, ready for **Import** or **Read plate** (or a drag). The same on either
  plate, from a fresh page or mid-session.
- **Shift-CLEAR is gone**: Shift changes nothing.
- On a fresh open with only plate 1 loaded, CLEAR on plate 1 is the
  start-over: plate 1 empty. If the plate cleared was showing the imported file
  (and the other plate is not), the import is forgotten, so the next open reads
  the plate again.
- The Features set is shared by both plates, so CLEAR leaves it as it is.

## 10. Speed (round 2a)

**What the user sees.** G-scope keeps up with the hand on a real slice: an
orbit runs at the screen's rate, a dragged piece follows the pointer on every
move - across plate 1, over to plate 2, on plate 2 - and a hover or a press
answers within a frame. Nothing is drawn differently for it.

**The contract.**

- **Nothing renders under G-scope.** The panel covers the window, so the main
  viewport's loop (`app-core.js`, `animate`) skips its `render()` while
  G-scope is open. Every other part of that loop still runs, and the plate is
  drawn again on the first frame after CLOSE.
- **A pick never walks a slice.** A feature's line mesh of 20,000 moves or more
  (`LINE_INDEX_MIN`) gets a tree over its segments: `nso_bvh.js`'s tree, built in
  its worker. Its `raycast` runs three.js's own segment test on just the
  segments within reach of the ray, so it picks exactly the line the walk picked.
  Until the tree is ready, it walks. Plate 2's pieces are meshes, so the viewer's
  `Mesh.raycast` already asks the same file.
- **A hover always answers.** Over a big piece (300,000 triangles and up)
  whose tree is still building, `nso_bvh.js` answers a hover's raycast with
  nothing rather than walk every triangle. G-scope's hover (Piece and Region)
  then takes where the ray enters the piece's bounding box (`objectHitAt`), as
  a drag holds such a piece, until the tree is ready. A press asks without
  the hover flag and gets the real surface. `gscope:select` holds it on a
  400,000-triangle sheet with no tree when the pointer comes: one move from a
  G-scope button straight onto the sheet, so that ray is the first to ask for
  the tree, and the outline must say the box answered (`hoverInfo().stand`
  is `'box'`).
- **The pointer's last move always gets its hover, and no older move after
  it.** G-scope hovers at most once per 40 ms (`HOVER_EVERY`). A move inside
  the window is kept as the one pending (a newer move replaces it), and ONE
  timer answers it when the window is up; a timer that fires early waits out
  the rest. The clock is `performance.now()`, and a last-hover time ahead of
  it waits for nothing. A pointer that leaves the canvas, presses or drags
  drops what was pending.
  - Before, every such move armed a timer of its own. A stale timer firing
    within 40 ms of a hover took the newest move and dropped it, so the
    pointer came to rest with no outline, or later painted an older move over
    a newer one.
  - Which mode lost the race depended on the machine's frame and timer timing
    (Region on one software-GL box, Feature and Line on another, Piece here on
    d7abbea). No GPU readback is involved: the hover is plain geometry.
  - `gscope:select` 1b drives both sequences on a fake clock.
- **A piece is built once.** A piece's drawn geometry (a slice's beads as
  12-triangle prisms coloured by line type, or a mesh's own triangles) is kept
  with the piece (`pieceGeometry`). A redraw of its plate (a pull, a drop, a
  click that activates it) hands the same geometry to the new mesh. A piece
  moved on the bed keeps it too, and the mesh stands where the piece went
  (`userData.base`). It is rebuilt only when what it is drawn from changes: a
  seat that turns the piece, or a line type switched on or off. A pull's copy is
  drawn from the prisms the pull already built (round 2b: the ghost, item 11), not from a
  second build. The hover outline of a bead piece is each prism's 12 box edges,
  read straight off its triangles, and is kept too.
- **The prisms are built in typed arrays.** `buildLineGeometry` (nso-gcode-lines.js)
  writes straight into a Float32Array, value for value what it wrote before
  (`gcode:lines-build` held the two equal on every move of both committed
  slices; it retired on 2026-12-08, the old build long gone). Plate 2's normals, bounding box and sphere are made in flat passes,
  to the same values three.js would compute, and its line-type colours are
  bytes.
- **A pull's copy is grabbed where the ray enters its box** while it has no
  tree, not by a walk of its triangles. Its tree is asked for when it is set
  down, so the next press on it does not walk either.

**Measured** (`gscope:speed`, 1280 x 800, `tabletop.gcode.3mf` standing in for
the user's file - 202,877 moves; main-thread milliseconds, headless Chromium):

| | 346bc38 (before round 1) | d7abbea (round 1) | round 2a |
|---|---|---|---|
| main viewport renders under G-scope | every frame | every frame | never |
| orbit, main thread a frame | < 1 | < 1 | < 1 |
| orbit on the small slice, frames a second | - | 14 | 49 |
| pick - the selection pass (med / max) | 19 / 33 | 22 / 36 | 1.5 / 2.6 |
| hover, a pointermove (max) | 51 | 61 | 17 |
| click: select and isolate the piece | 177 | 92 | 60 |
| the move that starts a pull (202,877 moves copied) | 2,765 | 2,919 | 972 |
| mousedown to the copy's first frame | 2,438 | 2,308 | 927 |
| let go over plate 2 | 1,815 | 2,067 | 380 |
| press on a plate 2 piece | 275 | 267 | 11 |
| a move with the piece in hand (max) | 1 | 6 | 0.5 |
| moves that followed, of 60 (pull / plate 2) | 59 / 58 | 59 / 58 | 59 / 58 |

Round 1 did not make G-scope slow: 346bc38 and d7abbea measure the same. The
slowness was the full rebuilds and walks above, and they predate the two plates.
The frame rate on tabletop in this box is SwiftShader's (a software GPU), about
6 fps whatever the code does, so the gate holds the main thread's share of a
frame there (2a, <= 33 ms). On the small committed slice
(`supportwithinsupport.gcode.3mf`) the main thread's share is gated at <= 2 ms
(2b), and its frame rate over tabletop's at >= 5.2 (2c, `ORBIT_RATIO_MIN`,
the two orbits measured back to back): both drawn by the same software GPU on
the same box, so a starved runner slows both and the ratio holds, where a
">= 30 fps" floor read the runner's speed. Each frame rate is logged as a
finding (ticket ci-timing-gates).

**Checks.** `gscope:speed` (`tools/nso_gscope_speed_test.js`) measures and gates
the items above. It uses `tools/fixtures-local/baseline.gcode.3mf` when that
file is there (the user's, git-ignored), else `NSO_GSCOPE_SPEED_FILE`, else
tabletop; `NSO_GSCOPE_SPEED_ROOT` points it at another checkout for a before /
after. It is run by hand, not in CI (2026-12-08): frame-rate gates on a shared
runner measured the runner. `gscope:speed-orbit`, `-drag-small` and `-drag-file`
run one part each.

## 11. The drag: a ghost, both ways (round 2b)

**What the user sees.** Press a thing on one plate (a piece, what the capture
boxes hold, an isolation - a band Take band took, say - the slider's range) and
drag. Past 3 px
a copy of it is in hand, **drawn under the pointer on every frame of the
way**: over the plate it came from, across the gap, over the other plate. It
slides on whichever bed is under the pointer, seats onto a piece of the other
plate, or floats in the air. Let go and it **lands exactly where it was let
go** - no jump, no pop-in. The plate it came from is not changed. The other
plate is then active, with the copy selected.

- Let go **back over the plate it came from**: nothing is copied ("Let go
  over plate N - nothing copied"), and that plate is active again. **Escape**
  mid-drag: cancelled, nothing kept.
- A **piece** on a plate (one a drag set down there) is grabbed instead: it
  *moves* on its bed, onto another piece (seated at the Seat gap), into the
  air - the main plate's grab (`app-grab-drop.js`). Carried over the **other**
  plate's bed and let go, it is **copied** there, where it was let go, and it
  stays where it was too. This is how a piece goes plate 2 → plate 1.
- A press that never travels is a click: it isolates (REGION armed, it places
  a box - item 7); a capture box's dots always keep their press (item 8); a
  press on bare floor orbits.

**Where it lands.**
- **An empty plate** becomes a plate of pieces.
- **A plate holding a mesh** (pieces, a plate read, an imported STL / 3MF) gets
  one more piece.
- **A plate holding a slice** gets the piece's **moves**: they join the slice
  as one more object, drawn as its lines, with new move numbers and runs of
  their own, and the layers and slider steps are made again (`appendToSlice`).
- A piece with no moves (a mesh, or one a seat turned) cannot join a slice:
  refused, nothing copied.

**How it is built.**
- `pullSpec` reads the thing pressed: a slice's moves as their prisms, a
  mesh's triangles, or bead pieces' shown moves.
- `makeGhost` draws it once, as it will land (prisms in line-type colours,
  or the piece colour), in the scene itself, its footprint centre and bottom
  at the mesh's origin.
- At the slop the other plate becomes active (nothing on screen moves) and
  `ghostWorld` carries the ghost. `pieceWorld` carries a grabbed piece.
- Both answer `underCarry`: the active plate's pieces to seat onto, then
  **either plate's bed** (so the carried thing never leaves the pointer), then
  the air.
- On release `setDownOn` lands it at the ghost's position. On a mesh plate the
  ghost's geometry *is* the piece's from then on (nothing rebuilt, so nothing
  moves).
- `copyAcross` does the same for a grabbed piece let go over the other plate.

## 12. One card (round 2c)

**What the user sees.** The left column is gone. One card stands top-left,
always:

```
┌─────────────────────────────────────────┐
│ [ IMPORT ▾ ]      Normal ○━━● Slice      │
│─────────────────────────────────────────│
│  selection options for the current side  │
└─────────────────────────────────────────┘
```

- **IMPORT** opens a file into the active plate; it stands where the main
  page's Import slab stands, so it does not move as G-scope opens. Its **▾**
  holds **READ PLATE** - the backup: opening G-scope from the plate already
  brings the plate. Both load into the active plate (item 6). The ▾ menu shuts
  on a choice, a press outside it, Escape or CLOSE.
- **The switch is the view**: Normal (the mesh) | Slice (the toolpaths). The
  document decides its side: a toolpath - a slice made here, a sliced file,
  moves set down into a slice - is the Slice side; a mesh, pieces or an empty
  plate is the Normal side. **The plate has one slice** (the owner: "It needs
  to be one slice"): Slice on the plate opens the Supports card's slice - the
  file Generate wrote, the one Preview and Export have - and slices nothing of
  its own; with no slice of the plate as it stands it makes that slice (the
  Supports card's settings), then opens it. Slice on an STL / 3MF opened here
  slices it at the printer profile's defaults (G-scope sets none: the Print card's). Normal on a slice
  made here or the plate's slice goes back to its mesh, whole
  again; Normal on a mesh re-frames; a sliced file has no mesh, so Normal is
  off there. The track between the two flips it too. **Flipping it changes the
  rows**:
  - **Normal side**: REGION (item 7) · WHOLE PART (back out of any isolate).
  - **Slice side**: REGION · TAKE BAND (the slider's range isolated as one
    piece) · Toolpath | Solid · the Slice note · MEASURE (folded,
    item 13) · PLAY (folded, item 15); BACK (item 14) stands beside the card's head. An isolation there is undone by Escape, or a click on it.
- **The Slice note** (was Slice settings; gone with the Print card, docs/PRINT-CARD.md:
  *"G-scope is for strictly preview and inspection"*): G-scope sets no slice. The
  row says whose settings made what is shown - the plate's slice is the Print
  card's, an imported slice was sliced already, and anything else opened here is
  sliced at the **plate's printer profile** (on the A1 mini a 0.4 mm nozzle and
  0.2 mm layers, the owner's own Bambu slice:
  `fixtures/supports/top_clip_x2_supports.gcode.3mf`, "Bambu Lab A1 mini 0.4
  nozzle", "0.20mm Standard @BBL A1M"; on any other printer the app's 0.4 nozzle
  and half of it), 2 walls, 15 % grid and support below 30°.
- The **Features list** stays bottom-left (checkboxes only, item 4; Check all
  in its head), the **slider** on the right, the **corner row** top-right. The
  left wall stays under the card whichever side it shows.
- **Escape**, one step at a time: the open ▾ menu or Export card shuts → an
  isolation is whole again → the last box not isolated goes → REGION disarms
  → G-scope closes.

**Every job a removed control did, and where it is now.**

| was | now |
|---|---|
| SELECT › Piece | a click / drag in the view (the default) |
| SELECT › Feature | the Features list: what is checked is what a click, Isolate, a drag and Export take |
| SELECT › Line | gone (2026-12-17, item 17): the SELECTION / SEGMENT INFO box and the hover read-out are removed; `pickLine` / `stepLine` stay in the API |
| SELECT › Layer | the slider (one step is one layer) + TAKE BAND |
| SELECT › Region | the REGION row, both sides (item 7) |
| VIEW › Normal / Slice view | the switch |
| VIEW › Toolpath / Solid, Slice settings | the Slice side's rows |
| VIEW › Check all | the Features list's head |
| VIEW › Clear from view | the corner CLEAR, which empties the active plate (item 9). Hiding a selection from view has no button now; `clearFromView()` is the API's |
| VIEW › Select shown | gone: what is shown is what is acted on, and TAKE BAND at All takes everything shown (`selectVisible()` stays in the API) |
| READ PLATE | inside IMPORT ▾ |

**How it is built.**
- `index.html` `#ms-main-card`: each row names the sides it shows on
  (`data-on`), the card names its side (`data-side`), and CSS shows the
  side's rows. Every control with a new home keeps its id (`ms-btn-open`,
  `ms-btn-plate`, `ms-cam-normal` / `ms-cam-slice`, `ms-mode-select`,
  `ms-btn-isolate`, `ms-btn-clear`, `ms-btn-back`, `ms-btn-take-band`,
  `ms-render-*`, `ms-slice-*`, `ms-btn-show-all`): Watch and the plate-side
  checks find them by id.
- `app-microscope.js`: `cardSide()` / `syncCard()` (from `syncPlate` and
  `redrawDoc`), the Shell's `SHELL_CARDS` (the ▾ menu and Export: one open
  at a time), `watchCard` (publishes `--ms-card-bottom` for the left wall and
  the support pop). The modes are Piece and Region only.
- `app-gscope-slice.js` owns the switch (`syncToggle`), the settings
  (`profileDefaults`, `seedSettings`, `setSettingsOpen`) and the Slice report.

## 13. MEASURE: the numbers, shut until asked for (round 3a)

**What the user sees.** One more row on the Slice side of the card, last, as a
single quiet line - `▸ MEASURE` - the way Slice settings was. Shut, it shows
nothing and computes nothing. A click opens it:

- a line of totals for what is measured - the selection, or with none, the moves
  the Features list and the slider leave drawn: moves, mm, layers, Z range and the
  average move;
- a row per line type (moves, mm), longest first;
- **Layers**: a row per layer and support line type - runs, long lines, mm,
  angle, line pitch, footprint - a table that scrolls inside the card, folded
  until pressed;
- **Copy report**: all of it as plain text on the clipboard;
- a line that names the line types ONE plate has and the other has not (the whole
  of each plate, not the selection) - a type a slice never makes is the kind of
  difference the eye misses.

It stays shut by default and is never in the way: no table is drawn until it is
asked for.

**How it is built.** `nso_gscope_measure.js` is pure (no DOM): `summarize`,
`layerRows`, `compare`, `report`. The card calls it from `syncMeasure()`
(`app-microscope.js`), re-run on a selection, the slider or a document change
only while the row is open; the checks call the same functions, so a number read
off the card is a number a test holds. A *run* is moves laid without lifting (each
starting where the one before ended); a *long line* is a straight stroke of
2 mm or more; the pitch is read across the dominant direction. The numbers are the
ones the support-interface work used against Bambu's reference slice - on its flat
head: 2 runs a layer, about 259 mm, pitch 0.46.

The parser is the viewer's own (`NSOGcodeLines`), which flattens Bambu's arc
moves (G2/G3); a reader that skips them undercounts Bambu's slices - the
reference's Support line type is 35 499 moves in the viewer, 8 665 when arcs are
skipped.

## 14. BACK: one step back, beside the card (round 3b)

**What the user sees.** A button, `↩ Back`, just right of the card's head, level
with its top (the corner row is for leaving and framing; this is for the view).
Grey at the starting point. Each change the user makes to the view leaves one step
behind it, per plate, and a press takes the latest one back:

- isolating a piece, a band or a box's contents (it is whole again; the selection
  stays);
- placing a capture box (the last one goes), arming REGION (it disarms);
- opening a card or a row: Export, the IMPORT ▾ menu, Measure and its Layers
  table, Play (each shuts);
- moving the layer-range slider (one drag is one step; it goes back to where the
  drag began);
- checking or unchecking a line type in the Features list.

It never closes G-scope (Close does), never touches what a plate holds - a copy, a
CLEAR, an Import and a slice are not view steps - and a step already undone another
way (Escape, the row's own button) is skipped, so a press always changes something
or the button is grey. Escape's chain (item 12) is unchanged. The stack is per
plate, emptied when a plate is emptied or a file replaces it.

**How it is built.** `pushStep(undo, kind)` / `stepBack()` in `app-microscope.js`
(exported with `clearSteps`, `stepCount`); the changes above call `pushStep` at the
point they happen. Undoing
replays through the same setters with pushes switched off. Checked in
`gscope:shell` (its position beside the card, grey at the start, three steps undone
in reverse order, a skipped step, a line type's check and an isolate).

## 15. PLAY: a layer, in real time (round 3c; real time 2026-12-05)

> **Changed 2026-12-17 (item 17):** the folded `▸ PLAY` row is gone. Play is now the
> **toolpath bar** under the view, shown for every slice; what follows still describes
> the timeline, the motions and the readout it plays.

**What the user sees.** One more folded row on the Slice side, `▸ PLAY`, under
Measure; shut it shows nothing and draws nothing. Opened, it plays **the slider's
top layer** (one step is one layer) the way Bambu Studio's horizontal move slider
does, with a play button:

- **◀ · Play/Pause · ▶** and a speed as a **multiple of real time** (0.05x - 100x,
  1x by default), and a **scrubber** across the layer's **time** (hundredths of a
  second). Every move takes the time its feed rate gives it (the file's `F`; no
  acceleration, so a real print is a little slower on short moves), and the nozzle
  **glides along** a move rather than stepping a whole move at a time - a long
  line takes the track its print takes, so nothing leaps. ◀ ▶ step one step: a
  move, a travel, a retraction, a wipe;
- between the moves, **what lays nothing** is played too, from the file: travels,
  Z hops and Z drops (dashed grey, at their real height), **wipes** (dashed violet),
  **retractions** (a red dot) and **unretractions** (a green dot). Where two moves
  on the view are not next to each other in the file (isolated, cleared from view)
  the nozzle's path between them is one straight dashed **jump**;
- the printed part is drawn in bright lines that fade with age (the last 80 moves
  are the trail), and a marker on the nozzle coloured by what it is doing: orange
  printing, grey travelling, **red travelling retracted**, violet wiping, red / green
  retracting / priming, yellow on a Z move - on top of everything, so a buried
  layer is still readable;
- a readout: `Layer, Z - move N of M`, then the step: the move's line type, X / Y,
  length, speed and **G-code line**; or the travel's length and speed (and whether it
  is made retracted); the retraction's or prime's filament; the wipe's length and what
  it retracts; the Z move. Then the clock, `0:01.25 of 0:05.92`.

A new layer (the slider moved, the other plate made active) shows the whole layer,
scrubber at the end, until Play is pressed - Play from the end starts again from 0.
Isolated, it plays the isolation's own moves on that layer. Dragging the scrubber or pressing ◀ ▶ pauses. It changes nothing: the document, the
selection and the Features list are as they were. BACK shuts it (item 14); a
document change or CLEAR shuts it too.

**How it is built.** `nso-gcode-lines.js` keeps, besides `moves`, a list of
`motions` - every G0-G3 that lays nothing (`travel`, `retract`, `unretract`, `wipe`
(an XY move that retracts, or anything between `; WIPE_START` and `; WIPE_END`),
`zmove`), each with its from / to, `e`, feed `f`, G-code `line`, `layer` and `after`
(how many printing moves came before it) - and the modal `F` on every move
(`opts.motions === false` skips them). After the file's last printing move only the
wipe and retraction that finish it and the first Z move are kept: the machine's end
G-code (parking, cooling) is no layer's, and the last layer would otherwise play it. `app-microscope.js`: `playLayerMoves` (the
segments of the top step, in file order), `playTimeline` (kept per list; the timeline
itself is `NSOGcodeLines.playTimeline` in nso-gcode-lines.js, pure, so Node checks it:
those moves with the motions put back between them by `after`, each step timed), `timelineGroup`
(the trail, the dashed travels and wipes, the dots and the nozzle at a time `t`,
positioned by the active plate's offset), `playSeekTime` / `playSeek` (by move count)
/ `playStep` / `playRunSet` (a `requestAnimationFrame` clock in seconds), `syncPlay`
(called with the slider and the card). Checked in `gscope:shell` (shut by default; a
real click opens it on the top layer with the scrubber at the layer's end in time;
the layer has travels, retractions and unretractions; the scrubber at 0 and at 10;
scrubbing by time sees the nozzle print and travel; ▶ then ◀ comes back; Play runs to
the end and stops; BACK shuts it). **Guarded** in `gcode:lines` section 8 (Node, 2026-12-08):
a hand-built file read motion by motion with its feed rates and timed step by step; on
both committed Bambu slices, every middle layer has travels, retractions, unretractions
and wipes, nothing after the last line but its wipe, retraction and first Z move, and on
every layer the times add up and each step starts where the last one ended.

**Not here yet.** Edits on a layer (snip, a detour) and playing a draft through GRISPR's
verifier are the next rounds; Play is the layer they will be drawn and checked on.

## 16. The slider's top handle, between layers (round 3d)

> **Changed 2026-12-17 (item 17):** the layer slider is whole layers again; the part
> layer (`zr.part`) is set by the toolpath bar, not by dragging the top handle.

**What the user sees.** Drag the **top handle** of the layer slider on a slice and the
piece is printed as the handle goes up: every layer under it whole, the layer it stands
in drawn **up to the nozzle** (the moves the handle has passed, in print order), a nozzle
marker and a fading trail on the last of them, nothing above. Isolated, it is that
isolation's own moves - one piece, bottom to top, the way Play shows one layer. The
handle no longer snaps to layers: layer k stands over k/n - (k+1)/n of the track, and the
place inside it is how far through the layer's moves the nozzle is. The label reads
`Z 8.20 - 50%` and the count `40.5 / 100 layers`. The top of the track is the last layer
whole. The handle rests where it is let go (pause the print mid-layer); a step by key, the
`All` button or the band drag makes the top layer whole again. The bottom handle, the
keys and Take band are by layers as before - Take band on a part layer takes what is
drawn.

**How it is built.** `zr` gains `part` (under 1 = part drawn) and `t` (where the handle
stands on the track); `setZHead(f)` is the pointer's way in, `setZRange(lo, hi, part, t)`
the general one (callers that move by layers are unchanged). `inMainRange` is every
whole layer - what the overview and the isolation are built from, rebuilt only when a
layer is crossed - and `inZRange` adds the part layer's drawn moves, so Take band,
Measure and the hover count what is drawn. Inside a layer only `drawScrub` runs: the
layer's first moves as lines (and beads, under True width) plus `timelineGroup` - the
nozzle and trail Play draws, now a function both use - so a frame is a layer's worth of
lines, not the piece's (about 11 ms a frame on a 107,000-move slice; a layer crossing
costs what a layer step always did). With Play's row open the nozzle is Play's own and
follows the handle. The drag is one BACK step (item 14), which puts the handle back
where it stood. Checked in `gscope:shell` (a whole layer has no part layer; the handle
half way up draws the layer's first moves and the nozzle; further up the same layer draws
more, still one BACK step; the top is whole; isolated, it scrubs the isolation's moves;
BACK; a step by layer makes the layer whole).

The handle's place along the layer is a place in **time** (Play's timeline): a long
line or a long travel takes the track its print takes, so the nozzle never leaps, and
it glides along the move the handle stands in.

**Not here yet.** The bottom handle is by layers; scrubbing a piece through the Play
row's speed (a piece-long Play button) is the next small step.

## 17. Preview mode, the toolpath bar, Print settings, no hover highlight (the owner, 2026-12-17)

**Preview mode.** The Print card's **Preview** (`#btn-sup-slice`) opens G-scope in a
limited mode (`previewInGscope()` passes `preview: true`; G-scope's own Slice switch does
not). The `ms-preview` class on `#microscope` hides the main card, BACK, CLEAR, the
corner Export, the slice readout and the badges; only the active plate is shown. What
stays: the view, the Features list, the layer slider, the toolpath bar, Print settings
and the **Preview card** (`#ms-preview-card`): the file name, print time / filament /
layers, **Export .gcode.3mf** (the card's `exportFile`, refused if the slice is stale),
**Back to Print card** (closes G-scope, opens the card scrolled to it) and **All
G-scope tools** (leaves preview mode in place). Opening G-scope from the rail, or
importing a file, is the full toolset as before. API: `setPreviewMode(on)`,
`previewMode()`.

**The toolpath bar** (`#ms-mv`, first in the readouts row, every toolpath doc): ◀ ·
Play · ▶ · a scrubber across the top layer's time · speed (0.05x - 100x) · a two-line
readout. It sets `zr.part` (`playSeekTime` → `setZRange(lo, hi, t/T)`), so the top
layer is drawn up to the nozzle while the **layer slider stays whole layers** (its
handles no longer stop mid-layer, its label shows no %). A new layer starts the bar at
its end (the whole layer). `syncBar()` keeps it in step with the slider and the doc.

**Print settings** (`#ms-settings`, top right, foldable): what the file was sliced with,
from its own G-code - the HEADER_BLOCK (time, filament length / weight, layers) and the
CONFIG_BLOCK (`; key = value`), which `nso-gcode-lines.js` now returns as `header` and
`config`. Groups: Printer (model, nozzle, plate), Filament (each slot used, swatch,
nozzle / bed temps), Slice (process, layer heights, walls, shells, infill, seam, and
vase / fuzzy / ironing when on), Supports and adhesion. `settingsModel(doc)`, API
`printSettings()`. Works the same for the app's slices and Bambu files.

**Hover.** Nothing is outlined or tinted on hover any more (no cyan); the cursor still
shows what a click would take, and REGION's armed box keeps a faint grey wire. Click to
isolate is unchanged. The SELECTION / SEGMENT INFO box is removed (`hoverLine` is a
no-op).

**Round 2 (the owner, 2026-12-17, after a drive through it).**

- **Print settings:** the head is the print time alone, in bold. Filament weight and length
  are a **Total** row under Filament; the layer count is a **Layers** row under Slice.
  **Supports** reads what the moves are: NSO's supports are parts of the plate, so its
  slices write `enable_support = 0` and still print supports - those read "Modelled on the
  plate (NSO)", not Off.
- **Full card / All settings** (a button in the box's head): the box runs top to bottom
  beside the slider. On the plate's slice (Preview, or the Slice switch) it is the **Print
  card's settings, itemized** (round 3): a row each - label, value with its unit - grouped by
  the card's own sections, with a filter; a grey value is the profile's own (left empty on the
  card); the Dial in panel and the action rows are left out, and it reads the same whatever
  mode the card is in. When the card has changed since the slice it says so. On an imported file, which the card did not make, it is **every setting the file
  holds** (its CONFIG_BLOCK), with a filter; long values (the machine's G-code templates)
  are cut to a line, whole on hover. `setSettingsFull(on)`.
- **Whole print** (the bar's Layer | Whole print choice): one clock over every layer,
  bottom to top - the slider's top handle follows, each layer printed in turn, the top one
  up to the nozzle. Each layer's time is Play's timeline (`printTimes()`, built once a doc:
  about 46 ms on 272 layers); `printSeek(t)`; ◀ ▶ step across layer ends; speeds run to
  2500x (Whole print starts at 100x). The clock is the moves at their feed rates, without
  acceleration or the start G-code, so it reads short of the file's own estimate, which the
  readout shows beside it.
- **Selection** (the bar's third choice, 2026-12-19): plays the layer slider's range - the
  layers selected, its bottom layer to its top - on one clock, without the whole print. The
  bottom handle holds on the selection's first layer while the top handle follows the
  nozzle; at the end the slider is back on the whole selection. Moving the slider (anything
  but the play itself) makes its range the new selection. Speed starts at 10x at least.
  `setPlaySpan('range')`; `playState().sel` is `[first, last]`.
- **Layout:** the toolpath bar is in the head, top centre, its own row under the file
  line. **web tools** is directly under the layer slider. **Watch's log** in G-scope sits
  right of the Features list at the bottom, 410 x 220 px (the readouts start past it), and starts
  collapsed to its bar on every way into G-scope (main keeps its own setting); in preview mode it
  is the middle of the left wall, under the Preview card (nso-watch.js, `NSOWatch.dock()`).

**Round 3 (the owner, 2026-12-17): Watch placed and dragged.** On the main page Watch's log
stands just right of an open column card (the Print card above all), at the bottom; with no
card open it is where it always was. On the main page and in G-scope it can be **dragged by
its head** anywhere in the view, a floating toolbar: it stays where it was put, per place
(main, G-scope) and across a reload (`localStorage` `nso.watch.pos`), and takes no room from
G-scope's bottom row while it floats. A **double-click on its head** docks it again.
`NSOWatch.floating()`, `NSOWatch.unfloat(all)`.

**Layer edit (2026-12-19).** The owner: "turn a layer of solid infill into sparse infill, or
change the direction of line path of a layer, so I can experiment with how things go down"
- in the main card (All G-scope tools), not preview: "I can see it in preview, and edit in
the main g-scope". On the plate's slice only (the Print card's; an imported file has no
card to slice it again), a **Layer edit** row on the Slice side, folded until opened:

- **Which layers:** the layer slider's range, or its top layer alone.
- **Infill:** As sliced / All sparse / All solid - the whole inside of those layers (top,
  bottom and bridges too); the walls stay. **Sparse density** (%): empty is the card's.
- **Line direction:** As sliced / 0 / 45 / 90 / 135 / custom - those layers' infill lines,
  solid and sparse, all one way (not turned 90 degrees layer to layer). Bridges keep theirs.
- **Apply and slice** adds the edit to the plate's list and slices the plate again with the
  Print card; G-scope opens the new slice in full mode on the same layers. Each edit is
  listed with its own remove (sliced again without it); **Clear all** takes them all.

The edits are the plate's (app-print.js `layerEditsBy`, `NSO_Print.card.layerEdits()` /
`setLayerEdits()`), part of the card's settings (a slice made before an edit is stale), and
ride into the slice as `nso_layer_edits` (nso-print-planner.js `layerEdits`): nso_slicer.js
fills a part's layers whose print Z falls in an edit's range as it says. The Print card's
profile line says "N layer edits (G-scope)". Guard: `gscope:layer-edit`.

**Layer edit: start point and speed (2026-12-19).** The owner, on a wave floor: "the infill
starts on the tip of the lip, pulling it back immediately. So I want to relocate the start
position of that layer, and ... slow that layer down so it doesn't yank the wave up again."

- **Speed** (%, 5 - 300): every line of those layers at that share of its speed, after the
  card's own slow-downs (minimum layer time); empty or 100 is as sliced.
  (nso-print-planner.js `layerEditSpeed`, after `scaleSpeeds`.)
- **Fill starts: Pick on layer** arms a pick (crosshair; Esc drops it); the next click on the
  canvas lands on the slider's top layer's plane and sets the point, marked with a green
  ball (x drops it). The edit's `startAt` is that point in the file's coordinates.
  nso_slicer.js `fillFrom` reorders those layers' infill (sparse, internal solid, top,
  bottom) nearest-first from the point, each open line begun at its nearer end - so the
  layer's infill begins at the line end nearest the click and works out from there. Walls
  keep their place and order; gap infill is not moved. The point is cleared after Apply.

**Layer edit: Waves start (2026-12-20).** The owner, on a tied wave band: "I want to change some of
what's over the pillar. Shorten where the waves lay down." Waves start, Pick on layer: a click on
the pillar (a pink ball) and Apply. The edit carries `waveFrom` [x, y]; the slicer lays the wave
cap only as far back from the ledge as that point, and the pillar behind it is ordinary walls and
infill, laid first. Tied above is untouched. The edit may sit on the wave layer or on a floor
layer over it (the ties are drawn up there). Same cut as the Waves test's Cap depth, set by eye.

**Line edit (2026-12-20).** Hand edits to the lines of a slice - pick, drag, speed, flow, fan,
order, reverse, delete - with no generated paths. See [GSCOPE-EDIT.md](GSCOPE-EDIT.md).

**Waves drawn as they print (2026-12-19).** A strand laid in air - NSO's wave fronts, and
bridges - is not squashed to the layer height, so its flow over the layer height (the
stadium model every other line is read with) made it far wider than it lies: a wave's
0.15 mm³ a mm read as 0.78 mm at 0.2 mm, the fronts 0.35 apart, overlapping and standing
out past the wall. An Overhang wall or Bridge line whose flow would make it over 1.35x the
file's own `; LINE_WIDTH` is drawn at that width (`move.widthSource` 'tag'; otherwise
'flow'). And every bead's end is blunt - a short chamfer and a flat face - not a point, so
ends side by side (a wave band's edge) read as the straight edge they print, not a sawtooth.

**Preview is a look, not a workbench (2026-12-19).** In preview mode a press on a piece is
not taken: a drag turns the view (as on bare floor) and a click still isolates, so a piece
can no longer be dragged off to Plate 2 by accident. A plate that is not standing (preview
shows the previewed plate alone) is out of the scene with what it holds, not only its
floor - a Plate 2 made earlier no longer floats beside the preview. Watch collapses to its
bar in preview too, docked or dragged off.

## 18. The Show look (the owner, 2027-01-02)

**What the user sees.** **Show**, on the toolpath bar's second row, off by default. On, a slice is drawn the way a toolpath demo is:
everything laid in one matte tan, rounded beads at their real width and height; the strand being laid now - the unbroken extrusion up
to the nozzle - in cyan; no lines, no travels, no trail. On a travel nothing is being laid, so nothing is cyan. The Features list, an
isolation, the slider and a click pick as they did; True width and Solid wait under it and are back as they were when it goes off. BACK
undoes it.

**The nozzle** stands where Play's marker stood, in both looks: a cone, the sock and a heater block. In the Show look bronze and grey. In
the normal view the cone keeps the marker's colours (what the nozzle is doing) and the body is see-through, so it hides no line. Its
shape is the owner's A1 mini measurements; no other printer is measured, so they are **drawn with the same body** and only the tip
follows the file's nozzle diameter. It is a picture: the clearance check does not read it.

**How it is built.** `nso_gscope_show.js` `buildBeads` (pure, Node-checked) makes ONE mesh of every line that can be shown, by layer and
in print order, and says which triangles each line owns. `showBeads()` in `app-microscope.js` keeps it until the document, the
isolation, the Features list or what is cleared changes; the slider and Play only move two draw ranges over it (`showSync`) and draw
the one line the nozzle stands in. So a layer crossed costs less than in the normal view, where the beads are rebuilt. Materials are
kept too: letting one go takes its compiled shader with it. API: `setShowLook(on)`, `showState()`. Checked in `gscope:show-geom`
(Node) and `gscope:play-look` (real clicks; the cyan compared with the file's timeline at 39 places; the cost of a step against the
normal view's).

Not here: a plate that is not the active one changes look when it is next made active.

## 19. Follow: the camera keeps to the nozzle (the owner, 2027-01-02)

**What the user sees.** **Follow · Wide · Close** beside Show, off by default. On, the nozzle stays in the middle of the view while
playing or scrubbing. **Wide** is 62 mm off, looking down 30 degrees; **Close** 9 mm off the tip, 15 degrees over the layer. Wide or
Close alone turns it on. The side it looks from is the one the camera had. An orbit, a pan, a zoom, the framing button or an isolation
turns it off and leaves the camera where it is; a click that stays put on bare floor does not (a click on a piece isolates it, which
frames it, as ever). **BACK gives the view back** as it was before Follow - first, even when Play has moved the slider since: the
slider's own step goes under Follow's. On a whole layer (no nozzle drawn) it looks at the layer's end.

**How it is built.** `followCam()` in `app-microscope.js`, every frame before the controls' update: it eases after the nozzle
(`FOLLOW_EASE_S`) and never lets it further from the middle than `FOLLOW_SLACK` of the half view, whatever the speed. Distances in
`FOLLOW`. API: `setFollow(on, 'wide' | 'close')`, `followState()`. Checked in `gscope:play-look --only=follow`: the nozzle's place in
every frame drawn while playing, a real wheel and a real right-drag letting go, BACK.

## 20. The height graph (the owner, 2027-01-02)

**What the user sees.** **Height**, on the bar's second row, off by default: at the lower right of the bar, the nozzle's Z over the time
the bar spans (the layer, the selection, the whole print), a dot at now and the value in mm. Inside one layer it shows the levels - a
wave, its ties and floors, a cascade's strips - and the hops. Pointed at, it reads the height there.

**The dashed line is the printer's climb cap** (the planner's `waveMaxClimb`, read through `engineOptions`: 10 layers, 18 on the A1
mini), standing over **the height the nozzle comes down to after the climb it is in**. That height, not the layer's own, is what the
material would stand over: a cascade's second phase comes down to its own floor, and the line moves up with it. Under the graph: the
cap, whose it is, and the most layers the nozzle comes down between one line and the next. With overlapping phases that can pass the
cap, the two phases far apart on the plate: the graph knows heights, not places. A printer that has no cap of its own shows the
P1S's, as the slicer uses it, and says so; a file that names no printer has no line.

**How it is built.** `heightTrace` / `climbAt` in `nso_gscope_show.js` (pure, Node-checked); `heightData()` reads the span once and
keeps it, `drawHeight()` draws it and the dot. API: `setHeightGraph(on)`, `heightState()`. Checked in `gscope:play-look
--only=height` on Calibrate's wave band with a phased cascade, sliced for both printers (`tools/nso_gscope_play_plates.js`).

**Known limit.** Selection and Whole print play **layer by layer**, bottom to top. A file that prints a part at a time (the cooling
tiles, `visitLayers`) goes back down for each part; Play does not, so neither does the graph.

## 21. The clearance check (the owner, 2027-01-02)

**What the user sees.** **Clearance**, on the bar's second row, off by default; the choice is kept for the browser, so once it is on
every slice says how it stands when it opens: `Clearance: passed`, or `N hits, the worst 0.80 mm (the left duct)`. Under it, whose
toolhead is used and that it is approximate. With hits:

- a red mark on the scrubber at each, and on the layer slider at each layer with one (a click goes to the first of them);
- at a hit the readout names the move, its G-code line, the part of the head and the overlap in mm;
- **Play stops there, once** - at the first hit of a part of the head in a layer and at any deeper one after it, not at each of a
  cascade's hundred alike. **Next hit** goes round the same ones;
- a **side view** cut through the worst of it, along or across the bed, whichever way it lies from the nozzle: what stands (tan), the
  toolhead (grey), the overlap (red).

**What is checked.** Every move in the order the **file** prints - not layer by layer as Play shows it - travels, wipes and hops as
well as extrusions, each against everything laid before it. So a part or a tile at a time (`visitLayers`), cascades and phased layers
are checked as they print. A hit is a stretch of moves in a row that overlap, told by its worst.

**The envelope** (`nso_clearance.js`, `A1_MINI`): the owner's measurements of 2027-01-01 and 02, good to 1 - 2 mm, each height less
0.5 mm (`ALLOWANCE`). Heights over the nozzle's tip; the nozzle 17 mm from the front, 72 from the back:

| Part | Where | Measured | Checked at |
| --- | --- | --- | --- |
| Nozzle under the sock | round the nozzle | 2 | 1.5 |
| Sock | its flat underside, 9.2 mm wide (photo); its shoulder, 15 mm wide | 2; 4 | 1.5; 3.5 |
| Side ducts | 8 to 27 mm out, to 15 mm behind (photo) | 4.5 | 4.0 |
| Rear fan duct | full width, behind the nozzle to the back edge | 6 | 5.5 |
| Front of the head | full width, ahead of the nozzle | **not measured** | 5.5 |
| X rail | the whole bed's width, 27 to 53 mm behind (photo) | 30 | 29.5 |

- The X rail is the limit on a finished part's height over the layer another part prints, where the rail passes over it; under the
  head itself the ducts' limits hold.
- **The sock's 15 mm is taken at its shoulder**, with the chamfer under it read off the owner's photo (the flat is 0.61 of the
  shoulder's width). Taken as 15 mm at the very bottom it touches the Step-back stairs at 8 levels, and they were clean to 20.
- **The nozzle's own tip** counts only from a layer and a quarter up (`NOZZLE_LAYERS`): a cascade lays each strip against one a layer
  higher, and the tip brushes it on every climb.
- **P1S:** a footprint only (51 x 76 mm). Its heights are not measured, so the check reads `not available`. Any other printer the same.

**Validated** (`gscope:clearance`, Node; `gscope:play-look --only=clear`, real clicks): the Step-back stairs at 20 levels pass; carried
on to 24 they are flagged from the 21st and never before it stands; the cooling tiles pass; ordinary slices pass; random moves agree with
trying every cell. **Not validated:** a print that touched. The one the owner has is the P1S's (22 to 24 levels reached the body), and
there is no P1S envelope to hold against it. A cascade in phases of 18 at the card's own 0.6 mm step back reads hits of 0.10 mm
under the sock, all inside the 0.5 mm allowance: the sock's flat, a photo's number, decides it.

**Limits.** What stands is a height map (0.25 mm cells): a gap under a bridge counts as solid. The head is a box in plan; its rounded
back corners are not cut off. The nozzle parked, purging or ending the print is not the file's moves and is not checked. Play and its marks go by
layer, so on a part-at-a-time print the 3D view at a hit shows other parts' later visits missing or early; the side view shows what
really stood.

## Checks

| check | what it holds |
|---|---|
| `gscope:take` (`tools/nso_gscope_take_test.js`) | items 1-3, 6, 9, 11, 12: the two plates and click-to-activate; drags 1 -> 2 with the ghost under the pointer on every move and the copy landing exactly where let go; drag 2 -> 1 onto a plate read and into a slice; the refusals; grab and drop on a plate; Import, and IMPORT ▾ → Read plate, onto the active plate 2; the same content exporting byte-identical files from either plate; CLEAR on each plate emptying only that plate, from a fresh page and mid-session; CLOSE / BACK then reopen clean (REGION off, the ▾ menu shut, the settings folded); an import surviving a close |
| `gscope:shell` | item 12: the column gone and the card present on open; IMPORT at the main page's Import spot; IMPORT ▾ → Read plate into the active plate; the switch flipping the view and the rows (Normal 2, Slice 6); no Slice settings of its own (the note; a slice made here at the printer profile's 0.4 / 0.2); every removed control's job at its new home; the corner row (BACK · ◎ · CLEAR · EXPORT · CLOSE), the Export card, the dock clear of the card; the retired ids gone; shots of the card on both sides |
| `gscope:select` | items 7, 8, 10, 12: the hover's clock on a fake clock; every hover waited for (up to 2 s, the failure says how long); REGION - click places a box, nothing isolated; a dot dragged resizes it, nothing isolated; a click inside / Isolate isolates exactly what it holds; Escape removes it; a dot behind the piece still takes the mousedown, in either mode; Region's hover where no move midpoint falls in the box; a big piece's hover answering while its tree builds; Piece in the view, a move's readout on hover, a layer by the slider + Take band; item 4's checkbox contract (two rows checked - exactly those two types drawn; none - nothing; hover changes nothing; the text toggles; Check all; Export and a drag take only what is shown) |
| `gscope:measure` (`tools/nso_gscope_measure_test.js`) | item 13: a made zigzag reads back as one run at its pitch and angle; a row per (Z, feature); a feature only one side has is named; every move of a real slice counted once; with `NSO_MEASURE_REF=<supp_ref.gcode.3mf>` the reference's flat head reads 2 runs a layer, about 259 mm, pitch 0.46. The row's own gate is in `gscope:shell` (shut by default, a real click opens it) |
| `gscope:routes` (`tools/gcode-test/gscope-routes-drive-check.mjs`, a guard, 2026-12-08) | each file kind lands in the right place (a slice by Import, renamed, dropped or picked: G-scope, nothing on the plate; a plain 3MF: the plate); looking (box, Isolate, Whole part, solo, clear from view, the slider) changes nothing on the plate; Export as STL and Export to plate are the same triangles, one Undo step. It replaces `gcode:scope-drive`, `gcode:scope-overlay` and `gcode:gscope` |
| `gscope:layout` (`tools/gcode-test/gscope-layout-drive-check.mjs`, a guard, 2026-12-17) | at 1280 x 800, 1440 x 900 and 1920 x 1040: in full G-scope on a slice, the card, BACK, the head (the toolpath bar in it), the corner row, Print settings (and its All settings view, top to bottom), the slider, web tools, the Features list and Watch's log cover nothing of each other and stand inside the window; web tools under the slider; Watch collapsed on the way in, then beside the Features list. In preview mode (the Print card's Preview): no card or BACK, the Preview card, Watch on the left wall between it and the Features list, one plate standing, nothing covering anything; the Full card view itemized (a row each, grouped, filtered). On the main page: Watch just right of the open Print card; dragged, it floats and stays put (card shut too), double-click docks it; dragging in G-scope too |
| the #205 set | the older G-scope drive checks (camera, zoom, slice, solid, legend, ...) still hold, driven through the card; `gcode:gscope-support` and `support:ui` are retired (item 5) |
| `gscope:speed` | items 10 and 11: a 60-move drag follows on plate 1, across and on plate 2; the ghost drawn on every frame of a pull; orbit (the main thread's share of a frame: <= 33 ms on the file, <= 2 ms on the small slice; the small slice's frame rate over the file's >= 5.2; each frame rate a logged finding); the pick <= 16 ms; nothing renders under G-scope; no press or held move past a frame; a pull's first move per thousand moves copied Run by hand, not in CI. |
| `page:manifest` | the page loads each script once |

## Not done here

Neither plate is saved with the session, and a plate has no Undo of its own
(CLEAR is the way to start over). A piece's beads last only until a seat turns
it. A piece dragged INTO a slice stays part of that slice: it is not grabbed
and moved afterwards, as a plate's pieces are.

## 13. Compare plates: side by side, then overlaid, then measured

**Filament, side by side** (the owner: "a side by side filament readout in the top centre box, whatever the comparison may be"). While the
Compare plate holds two sliced pieces - Plates, Pieces, Lasso or Selected - the head box deepens: under its file line, a table of each
piece's filament (metres and grams) over what is shown - the line types checked in the Features list and, when the slider holds a band,
that band - in total and line type by line type, with how much more or less the orange piece takes than the blue. It is each move's own
E summed (no estimate); grams at 1.24 g/cm3 of a 1.75 mm filament. `NSO_MICROSCOPE.compareFilament()` returns the same numbers.
Gate: `gscope:compare`.

**What the user sees.** With a file on each plate, the card shows a folded row, *Compare plates*, with four
ways in, each one click or two. **Plates** sets both whole plates down side by side on a **third plate**
(Compare) - nothing to isolate, no region box to drag. **Pieces** asks for a click on a piece on plate 1, then
plate 2 is shown and asks for a click on a piece there; the second click sets both pieces down on the Compare plate
(press Pieces again to leave the pick). **Lasso** is Pieces with a loop: press on plate 1 and draw round a piece, any shape (a square item
gets a square) - a yellow loop follows the pointer, the card counts its points - and let go: the loop closes itself and everything inside its
cylinder is taken, at every height (all layers, every line type that is shown, supports with the piece). Then the same on
plate 2, and both land on the Compare plate. A segment is in when its midpoint is inside the loop (even-odd); a mesh piece when any triangle
centroid is. A loop that holds nothing, or a stroke that encloses nothing (under 3 mm across), is refused and you draw it again; Esc or the button again leaves the pick. **Selected** is the older way: isolate something on each plate - a
piece with its supports, one line type, a layer band: whatever a drag would carry - then press it. On the Compare plate,
plate 1's is at the left in orange and plate 2's at the right in blue, each at the height it came from, the
camera close on them.

**What a Pieces click takes (2026-11-11).** A piece is a head **with its supports and brim**, as one body, whichever
of them is clicked:
- *One OBJECT_ID, many bodies* (a plate exported as one STL, e.g. supp_ref_2x: six heads under id 318): the click takes
  the **island** under the pointer - the lines of that id that touch it layer on layer (1 mm cells, layers up to
  0.65 mm below; `islandOf`).
- *A head and its supports as separate ids* (NSO's own slice: every support and brim is an object of its own, so
  Export and the exclude mask can name it; Bambu prints them under the head's label): G-scope reads which head each id
  holds - the Supports card's slice from the document's `nsoPlateSlice` (labels -> plate pieces -> `hostSourceId`),
  G-scope's Slice switch from `pieceHeads` (the slicer's result now reports each object's `key` / `hostKey`) - and
  the click takes the head's group, then its island (`headsOf`, `headOf`). The owner's Oblique came out as two
  pieces, depending on whether the lip was clicked.
- Outside Compare a click still takes one OBJECT_ID.
Gates: `gscope:compare-island`, `gscope:compare-heads`.

Plates 1 and 2 are not touched: with Pieces or Lasso each plate is made whole again (un-isolated,
nothing selected) as soon as its pick is taken, so **Clear compare** empties the Compare plate and returns to plates 1 and 2 side by
side, whole, with no selection. **Overlay** moves the blue
one so the two parts' outlines coincide (XY only; the heights stay; with no part walls - supports alone - it
lines up by everything drawn) and draws both see-through. **Side by side** (or the card's **Back**) undoes it: the blue piece
returns beside plate 1's, opaque again. The arrows nudge the blue piece by the step chosen
(0.05 - 5 mm), Z too; the row reads the total. **Colours** puts the line types' own colours back. The
Features list and the layer slider act on both pieces at once. **Clear compare** empties the Compare plate.

**Measure** (Diff readout). Reads the two pieces' moves, already in one frame, and writes a table: per line
type (part, support tree, interface, transition) the Z range and layer count of each side and the area only
A's, only B's, and both; the *first layer of every plate region* (interface / transition lines joined across
1 mm) with the tree under it, whether there is none (**GAP**), and the tree standing out past the plate's
outline (**overshoot**, area and furthest reach); and the layers that differ most. **Copy JSON** gives the same
as data: `compareReport()`. **Hide** folds the results (the tables and the worst-layer buttons) away so Features and the sliders are in reach while you compare; **Show** brings them back, a new Measure opens them, and the report is kept either way (`compareFold()`). **Where** (`gaps`): the support-family material only one side has, joined across 1 mm into
pieces of 1 mm2 or more and stacked layer on layer into regions - each with Z from/to, layers, area, centre X Y and
bounding box, in *plate 1's own file coordinates* (the piece's offset on the compare plate is read off `srcAt`, its first
move's place in its file, and taken off): `aLacks` (the reference has it, ours does not - the ones to fix, largest 12)
and `bLacks` (ours has it, the reference does not). "The layer under" is each side's own last layer that carries support (Bambu's
support layers sit at their own Z between the part's), and only if within 0.5 mm below.

**How it is built.** `compareStart` reads each plate's selection with `pullSpec` (the drag's own read) and
sets the two copies down on the Compare plate with `makeGhost` / `setDownOn` at a chosen XY and the height they came
from - so a compare is a plate of two pieces, and every piece control (move, seat, Export) works on it. A
piece's `tint` is written into its kept geometry's colours (`tintGeometry`); `alpha` draws it see-through.
`bakePiece` moves the blue piece for Overlay and the nudges. The measuring is `nso-gscope-diff.js`
(`NSOCompareDiff.compute / text`): pure, each move painted at 0.1 mm as the stadium it prints, exact
distances by EDT. State: `NSO_MICROSCOPE.compareState()`; `compareStart / compareOverlay / compareNudge /
compareTint / compareClear / compareDiff / compareReport`.

**Not built (on purpose).** Swapping the reference's layers into our output, or feeding the differences back
to the generator, is not done; the report is the input to either.

**Check.** `compare:diff` (`tools/nso_compare_diff_test.js`, synthetic moves with known answers) and
`gscope:compare` (`tools/nso_gscope_compare_test.js`): refused with nothing isolated; the Compare plate holds two
tinted pieces, plates 1 and 2 byte-identical; Overlay's outlines coincide; the nudge moves only the blue
piece; Colours off and on again are exact; Clear compare empties the Compare plate; the measurement reads. `COMPARE_A` /
`COMPARE_B` name two other `.gcode.3mf` files for it.

## Colour by filament (the owner, 2026-12-14)

"I'm unable to see colors in g-scope ... Color by filament in g-scope would be great."

- **The Colour by box**, under the Features list's head on a slice: *Colour by line type* (the slicer's colours, as ever) or
  *Colour by filament*. Kept for this browser (`nso.gscope.colourBy`).
- **By filament**, every move is drawn in its filament's own colour, read from the file's `filament_colour` (a near-black lifted
  to a dark grey so it reads on the dark view; the swatch keeps the true colour, ringed so white and black both show). Lines,
  true-width beads, the Solid view, an isolated selection and Play's scrub all follow it.
- **The list becomes the filaments**: a row a slot - swatch, number, preset name, grams (the header's `total filament weight`),
  moves - each with its checkbox (`FIL_OFF`). Unticked, a filament's moves leave the view and Select, drag and Export leave them
  too, as a line type's do (`lineOff`). Check all ticks every one; going back to line types shows every filament again.
- **The layer slider marks each layer the filament changes on** (`F2`, ringed in the new filament's colour; two changes on one
  layer read `Filament 1 -> 2 -> 1`); a click shows the print up to there, as the other marks do.
- **The segment line** names the move's filament on a multi-filament file.

A move's filament is the parser's (`nso-gcode-lines.js`): Bambu's first `M620 S<n>A` (the start block's load) is the slot the
print starts in, then each `T<n>` (n < 255; `T255` unloads, `T1000` is the start block's own) - so it reads NSO's slices and
Studio's alike. `meta.filaments` ({ slot, colour, name, grams, moves }) and `meta.toolChanges` carry it. Checked in
`gscope:filament` on the 3-colour pyramid's Studio slice.
