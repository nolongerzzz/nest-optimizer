# Wall plate — a pegboard plate for Skådis-style hooks, any size and shape, solid / shell / open, single or modular

`nso_wallplate.js` (headless, THREE-free, on the Manifold kernel), `app-wallplate.js` (the card), in
the **Wall mount** card (left column, between Sculpt and Assemble), part **Plate** (`app-wallmount.js` picks the part). It makes **new pieces** on the plate; it edits nothing.

```
node tools/nso_wallplate_test.js           headless: closed meshes, volumes, sections, screws, rows/cols, tiles, imports, refusals
node tools/nso_wallplate_drive_check.js    the real card: preview, map clicks, Add / Undo, modular, SVG import
```

`npm run wallplate` (testSteps), `npm run wallplate:drive` (driveSteps; `WALLPLATE_SHOTS=dir` writes screenshots).

## The card

| | |
|---|---|
| **Shape** | Rectangle, Circle (oval when Width ≠ Height), Hexagon (Width across the corners), L shape (Notch W / H), **Import** (SVG or DXF: the biggest closed shape, scaled to Width) |
| **Width / Height** | overall size, mm; Corners round / square with R; Edge: the front face's outside edge square or a 0.5 mm round |
| **Thick** | 5 mm by default (what Skådis hooks are made for) |
| **Body** | **Solid** (full thickness), **Shell** (a solid Face, walls only behind it: a Rim round every slot, the edge and each screw), **Open** (no face: the rims and a honeycomb of Rib on a Cell pitch) |
| **Slots** | Pattern: Skadense 10 x 20 grid, Skådis 40 x 20 stagger, Stagger 20 x 20, Custom, No slots; W / L / Across / Up; **Rows / Cols** keep that many from the middle out (blank = all); Margin to the edge |
| **Screws** | 4 corners, corners + sides, none; Ø, Inset; Countersink (90°) with Head Ø; **Standoff** posts behind each screw so the plate stands off the wall |
| **Modular** | Tiles on: split into tiles that fit the bed (P1S / A1 mini, 5 mm spare a side, or custom W / H) |
| **Map** | click a slot: off / on. Click a screw: drop it. Shift+click: add a screw. Dashed amber lines are seams, numbers the tiles. Reset clicks undoes them all |
| **Add to plate** | the plate, or every tile, as pieces of their own beside the selection; one Undo |

The pieces print **front face down**: the face is z = 0, the back (and any posts) up.

## How it is made

`layout(spec)` is plain JS and draws the map: the outline (rounded by tangent arcs), slot centres on the grid or stagger,
each kept only if every point of it is inside the outline by Margin, then Rows / Cols trimmed from the middle out, the
off-list, the screws (each corner of the box `Inset` in, walked toward the middle until its boss is on the plate), and any
slot a boss would touch (status `screw`, drawn red).

`make(wasm, spec)` builds on the Manifold kernel (`NSO_CSG.load()`, the one Join and the slicer use):

- **one extrusion, then subtractions** - a union of stacked slabs costs several times a subtraction: solid = (region − slots − holes) × thick; shell = that, less the pockets between the walls from Face up; open = the walls less the cut-outs.
- pockets too narrow to print (nothing left after a 0.7 mm inset) are filled, not left as slivers.
- the round edge is three thin rings taken off the outside only - rounding a few hundred slot edges costs seconds a step for nothing visible on the wall.
- each screw is ONE revolved profile (hole + countersink), so no two primitives meet on the hole wall.
- the soup drops triangles two of whose corners are one float (slivers the booleans leave, sound by index); every piece is checked closed edge for edge in the test.

**Modular**: seams are placed along slot centre lines where one is near (within a quarter tile), so a cut slot is half
on each tile and whole on the wall - the layout of the printed modular Skådis board. Each tile is the plate ∩ its
rectangle, with its own rims (Shell / Open), its own screws (the Place rule, per tile) and is its own piece.

## Times (node, vendored kernel)

250 x 220 Skadense: solid ~0.25 s, shell ~0.8 s, open ~0.45 s; 500 x 400 Skådis, 6 tiles, shell ~1.1 s. The preview
rebuilds 350 ms after the last change.

## Known limits

- An imported outline is one closed loop: holes inside it in the file are ignored (the biggest shape wins).
- The slot edges are not rounded (see above).
- Open's honeycomb is cut by the rims, so cells next to a slot are partial.
