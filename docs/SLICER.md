# In-house slicer — real layers, walls, infill and overhang calls

`nso_slicer.js` (`window.NSO_Slicer`, and a Node module) · G-scope's **Slice**
action (`app-gscope-slice.js`) · checks `slicer:test`, `slicer:bambu`,
`gcode:gscope-slice`, all in `npm test`.

**What it is for:** reverse-engineering and internal iteration. It is a real
slicer: exact sections, measured offsets and real line families. You
can read its output line by line in G-scope and measure it against a real
slice.

---

## 1. The geometry foundation, and the licence chain (Task 1)

### Choice: Clipper2, through the manifold-3d build the repo already vendors

Clipper (Angus Johnson, Boost Software License 1.0) was the leading candidate.
It turned out to be **already in the stack**. `vendor/manifold/manifold.wasm`
(manifold-3d 3.5.3, Apache-2.0) compiles in **Clipper2**, Clipper's successor
by the same author under the same licence. It exposes it to JS as
`wasm.CrossSection`:

- `new CrossSection(polys, fillRule)`
- `offset(delta, 'Miter' | 'Round' | 'Square', miterLimit)`
- `add`, `subtract`, `intersect`, `CrossSection.union`
- `area`, `isEmpty`, `toPolygons`, `decompose`, `simplify`, `bounds`

All of these were probed in Node and in the page. The kernel already loads in
both places: `NSO_CSG.load()` in the app, and the vendored file in Node.

So this adds **no new dependency and no new binary**. The alternatives were
`clipper-lib` (npm, a JS port of Clipper 1, BSL-1.0) and `js-angusj-clipper`
(MIT, a WASM build of Clipper 1). Both are clean, but either would have put a
second, older Clipper next to the one already shipped.

Two binding facts the adapter (`geometry()`) exists for:

- `new CrossSection([])` throws, because its `polygons2vec` reads
  `polygons[0]`.
- A list whose first polygon has fewer than 3 points is taken for a single
  polygon.

Both are handled. Every WASM object made during a slice is freed with it.

### Audited, not assumed

| layer | what | licence | how verified |
|---|---|---|---|
| kernel | manifold-3d 3.5.3 | Apache-2.0 | `vendor/manifold/LICENSE` |
| compiled into `manifold.wasm` | Clipper2 (`Clipper2Lib`), linalg, a TBB init hook, the Emscripten runtime | BSL-1.0; Unlicense; Apache-2.0; MIT/NCSA | `strings` on the wasm. No GPL / AGPL marker found |
| npm, whole lockfile | `three` (MIT), `playwright`, `playwright-core` (Apache-2.0), `fsevents` (MIT) | permissive | `package-lock.json`, every package |
| this code | `nso_slicer.js`, `app-gscope-slice.js` | the repo's MIT | written here |

**No GPL or AGPL code anywhere in the chain.** Two things were checked and are
stated so nobody has to re-check them:

- **The rules are measured, not ported.** Every wall, infill, shell and
  top-surface rule below was fitted to real Bambu Studio *G-code output*
  (black-box) and is cited to that measurement. No source was copied or ported
  from Bambu Studio, OrcaSlicer or PrusaSlicer (all AGPL) or from Cura (LGPL).
  Triangle/plane sectioning, polygon offsetting and scanline hatching are
  textbook computational geometry.
- **AGPL data exists in the repo, not in this chain.** `fixtures/3mf/pa_pattern.3mf`
  and `flowrate-test-pass2.3mf` are Bambu Studio calibration files,
  redistributed as AGPL test data (`fixtures/3mf/README.md`). The slicer never
  loads them. The two real slices it measures against are the user's own
  projects.

---

## 2. The pipeline (Tasks 2–5)

1. **Layers.**
   - `print_z` is the top of each layer; the section is cut at mid-layer.
   - The first layer height is configurable.
   - All objects share one layer grid and one drop onto the plate.
2. **Exact sections** (`sliceMesh`, pure JS).
   - Vertices are welded at the repo's one tolerance (1e-4 mm, first
     representative, as `mesh_validate.py` does).
   - A vertex exactly on a plane counts as above it.
   - A crossing point is keyed by its **mesh edge**, so the two triangles
     sharing an edge produce bit-identical points. The loop closes by key with
     no tolerance.
   - Orientation comes from triangle winding: the segment runs from the
     edge crossing down to the edge crossing up. Outer loops come out CCW and
     holes CW (checked on a tube).
   - Inside-out meshes are detected and read reversed.
   - Open meshes: open chains are stitched end to start, then chorded shut
     within `gapCloseMm`. That value is 2 mm, **stated, not measured**. A
     non-solid piece gets 0. Anything left is dropped and counted.
3. **Regions.** Positive fill rule. Bambu's `slice_closing_radius` (0.049) and
   `resolution` (0.012) are applied, both taken from the real config blocks.
4. **Walls** (`perimeters`). The loops are:
   - outer: the section shrunk by `w/2`;
   - second: shrunk again by half of each spacing;
   - each further loop: one more spacing in.

   Spacing is `w − h(1 − π/4)`, the stadium model `nso-gcode-lines.js`
   inverts. A loop that offsets to nothing is where the part is too thin, and
   the layer gets fewer walls there.

   With **Detect thin wall** on (`thinWalls`), a wall narrower than the bead
   is printed as one pass down its middle first, and only the rest gets these
   loops. See [Thin walls](#thin-walls-classic-walls-with-detect-thin-wall-on).
5. **Shells.** A layer is solid wherever the next `T` layers above, or the `B`
   layers below, do not all cover it. `T = max(top_shell_layers,
   ⌈top_shell_thickness / h⌉)`.
   - Exposed from above: Top surface.
   - Exposed from below: Bottom surface on layer 0, Bridge otherwise.
   - Solid laid onto the layer below's sparse: an internal Bridge.
   - Everything else: Internal solid infill.
6. **Infill** (`scanFill` + `connect`).
   - Lines on a global grid, so a family lands on the same lines every layer.
   - Crossings are half-open, so a vertex on a line counts once.
   - Joined into paths by the nearest free end.
   - `grid`: both families on every layer, each at `2·spacing/density`.
   - `zigzag` / `lines`: one family per layer at `spacing/density`,
     alternating direction; `lines` is never joined.
   - Solid infill: zigzag at the spacing, direction alternating per layer.
7. **Overhang** (`overhangs`). This layer's section, minus the layer below
   grown by the printable step `h / tan(threshold)`.
   - Islands under one line² are dropped.
   - Islands are linked upward into 3D regions across one step plus one
     line, because a growing overhang such as a sphere's underside moves
     outward by a step each layer.
   - Each region reports the layer range, footprint, and what a support would
     stand on (`plate`, `model` or `both`, with areas).
   - Wall runs over air are tagged `Overhang wall`.
8. **Conflicts.** Two objects whose sections overlap on a layer, numbered from
   1 as Bambu numbers layers.
9. **G-code** (`toGcode`). Bambu's own tags (`; CHANGE_LAYER`, `; Z_HEIGHT`,
   `; LAYER_HEIGHT`, `; FEATURE`), M83, with E computed from the coordinates
   **as written**. `parseGcode` recovers every width to 2e-4 mm with nothing
   assumed.

---

## 3. The rules, measured on a real slice

`fixtures/3mf/supportwithinsupport.gcode.3mf` is the user's Bambu slice: 0.6 mm
nozzle, 0.62 mm lines, 0.3 mm layers. Its lower block has a footprint of
**30.000 × 30.000 mm** in `Metadata/plate_1.json`, known independently of every
move. `slicer:bambu` §1 re-measures all of this on every run:

| rule | Bambu, measured | formula | used as |
|---|---|---|---|
| outer wall centre inside the part | 0.310 / 0.310 mm (x / y) | `w/2` = 0.310 | the outer loop |
| outer → inner wall | 0.556 mm | `w − h(1−π/4)` = 0.5556 | every loop step |
| inner wall → infill line centres | 0.472 mm | 0.85 × spacing = 0.4722 (`infill_wall_overlap` 15 %) | the infill boundary |
| sparse `grid`, one family's pitch | 7.408 mm, 45° and 135° on every layer | `2 × spacing / density` = 7.408 | the grid |
| grid joins | 2.22 / 4.11 / 6.37 mm along the boundary, to the nearest line of *either* family; never the 10.48 mm hop | nearest free end | `connect` |

Three more rules were fitted where the first pass disagreed with Bambu. Each is
labelled a fit, and its evidence is stated:

- **One wall on top surfaces** (`top_one_wall_type = all top` in both files).
  - At z 8.1 of `supportwithinsupport`, 13 ribs sit on the block's top.
  - Bambu keeps **one** inner loop around the whole rib field, at
    75.204 / 79.260.
  - Rule: grow the layer above by `topWallMergeMm` (2w; this merges the
    1.125 mm rib gaps). The exposed rest loses its extra walls, and so does
    everything within `topWallKeepMm` of it (2w + 0.985 mm).
  - Result: the loop lands on Bambu's to **1 µm**. It is one data point, so
    it is a fit.
- **Narrow sparse strips print solid, where they border solid infill (2026-11-20).**
  - Strips 0.875 mm wide (under the ribs) came out solid; strips 1.0 mm wide
    (over the tabletop's leg arms) stayed sparse.
  - Both lie between solid regions. A strip between **walls** stays sparse in Studio down to 0.52 mm between
    the infill lines' centres: three L legs of the walls tester, Arachne and Classic alike. So the rule
    applies only to a narrow piece that borders solid infill.
  - The threshold is 1.7 × spacing = 0.944 mm, inside that bracket. The same
    width folds narrow solid strips between top surfaces into the top
    surface, as z 8.1 shows.
- **Internal bridges need room.**
  - Over the tabletop's 1.0 mm leg arms Bambu printed plain solid; over the
    27 mm field under the block's lid it printed a Bridge.
  - Opened by one line width. The bracket is wide.

---

## 4. The measured constants (Task 6)

`NSO_Slicer.CONSTANTS`. Each entry carries a `source` string, and `slicer:test`
§8 fails if one is missing.

| constant | value | source | drives |
|---|---|---|---|
| wall / infill line | **0.42 mm @ 0.4, 0.63 mm @ 0.6** (1.05 × nozzle) | `nso_thickness.js floorFor`, pinned by `wall:test` | the default widths |
| Bambu's own line at 0.6 | 0.62 set, 0.609 recovered from E | both real slices' config / moves | the like-for-like comparison |
| support threshold | 30° Bambu; 45° auto-aim | both real config blocks; `NSO_SupportAim` marks 45 "stated, not measured" | the default (30), and the 45 comparison |
| tree taper | d = 2 + 2 tan 5° × depth (measured eqD = 1.97 + 0.172 × depth, r² 0.988, 1,824 slices) | `docs/SUPPORT-TREE-SHAPE.md`, `tree:shape` | read back off the sliced tree, `slicer:bambu` §4 |
| tree wall | one line from 2.2 mm up | the same file, Finding 2 | the tree wall-count check |
| support gap | 0.18 designed, **0.182** measured | `GAP_MM`; commit `131c524` (`nso_tri_distance.js`) | layers 88 / 89 / 90 / 91 on the tape artifact |
| interface strands | NSO 0.42 @ 1.2 pitch, 2 layers; Bambu 0.61 @ 1.09 | `nso_support_interface.js` / `nso_crosshatch.js`; `gcode:zfilter`, `tree:reference` | read back off the sliced interface |

The line width is the one number the two sources disagree on. The repo's floor
at 0.6 is **0.63**; the real Bambu profile runs **0.62**. The slicer defaults
to the repo's 0.63. The Bambu comparison passes Bambu's 0.62 explicitly,
because it compares like with like.

---

## 5. Validation against real Bambu slices (Task 7)

`npm run slicer:bambu`: 58 checks, about 90 s. Result: **58 passed, 8 findings
recorded.** §5, the coupon export's sheet against Bambu's own slice of it, is
described under [Thin walls](#thin-walls-classic-walls-with-detect-thin-wall-on);
its eighth finding records the run counts (Bambu 2 a layer, NSO 1).

### What there is to compare with, honestly

- **Two real slices, no meshes.** Both real Bambu slices in `fixtures/3mf/`
  carry G-code and settings but **no source mesh**: `3D/3dmodel.model` is
  empty. So each piece was **reconstructed**, from evidence independent of
  the logic under test:
  - `supportwithinsupport`: the block's footprint comes from `plate_1.json`.
    Heights come from the layers each part occupies. The ribs and the
    20.000 × 20.000 upper box come from their outer walls at the measured
    inset.
  - `tabletop`: four X-shaped legs and a 70 × 70 slab. Every reconstructed
    number came out round: 1.000 mm cards 14.000 mm long, a 70.000 mm slab.
    That is the evidence it is the part and not a fit to it.
  - Outer-wall *position* is therefore partly circular and is reported as a
    consistency check. Wall **count**, inner-wall position, shells, infill and
    every overhang call are independent.
- **The strut / tree artifact.** Its only real Bambu record is the relayed
  report: *"the tree and the piece overlapping at layer 91"*. **This repo holds
  no Bambu G-code of it**, so its wall counts can only be compared with what
  Bambu does to its *own* trees. The user's staged sources on `nest-wip` were
  not reachable from this session.

### Agreement

| | in-house | Bambu |
|---|---|---|
| object layer heights | every one | — |
| wall-loop count per layer | **48 / 48** (supportwithinsupport), **73 / 73** (tabletop) | — |
| thin X legs (1.0 mm cards) | one wall, like Bambu | one wall |
| inner wall position | Hausdorff **0.001 mm** on both pieces | — |
| outer wall position (consistency) | 0.001 / 0.010 mm | within its own `resolution` 0.012 |
| feature set per layer | same on **47 / 48** and **71 / 73** layers | — |
| solid infill length | ×1.049 and ×0.998 | — |
| sparse infill length (supportwithinsupport) | ×0.877 | — |
| tabletop slab needs support from the plate | footprint 4,671 mm² | interface there; **100 % / 100 %** coverage both ways at one 1.09 mm pitch |
| upper box needs support, on the model | 400 mm² at z 9.3 | interface printed on the block, reaching 1.4–3.1 mm past it (support expansion, not built here) |
| no other support-need region | 1 on each piece | 1 on each piece |
| tape, pre-interface | tree / piece overlap at **layer 91** (5.34 mm², the largest); the strut clear | *"overlapping at layer 91"* |
| tape, with interface | no overlap; supports end at 89; layer 90 empty; underside from 91 | — (the artifact tool's prediction) |
| sliced interface | 2 strands × **0.420 mm** at **1.200 mm** pitch, 90° apart | NSO design |
| sliced tree trunk | follows the taper law to **0.0002 mm** over 27 layers; tip 2.060 = law | the law Bambu's trees were measured to |
| tree tube walls at 0.4 | one wall on every tube layer (82 / 82) | Bambu's trees: one line |

### Disagreement, and challenges (the 7 findings)

1. **detectOverhangs vs the real slice.** Under supportwithinsupport's upper
   box, Bambu printed support interface (`support_on_build_plate_only = 0`),
   and the layer comparison calls the same region. `NSO_SupportAim.detectOverhangs`
   calls it *self-supported* at 30° and at 45°, because its downward ray meets
   the block 0.9 mm below. That is by design, since auto-aim only builds
   plate-standing struts. But **detectOverhangs is not a support-NEED detector
   for anything over the piece itself**. On the tabletop both agree.
2. **Shells above a bridge.** In both files Bambu thins the **third** layer
   over a bridge:
   - supportwithinsupport z 10.2: a solid centre with a sparse ring by the
     walls;
   - tabletop z 21.0: sparse over the legs only.

   It keeps the first two fully solid, including z 20.4 / 20.7 over the leg
   arms. The in-house rule counts plain layers, so it differs on those three
   layers. A black-box hypothesis consistent with both: bridge shells anchored
   about 1 mm into the supported area, shrinking layer by layer. It is **not
   built**, because two data points do not pin it.
3. **Tape, extra overlap layers.** The in-house slice also reports:
   - layers 87 and 88: 0.01 and 0.07 mm², a tree tip grazing a side wall (the
     0.26 mm reach commit `e50eaea` measured);
   - layer 92: 1.17 mm², the same tip as layer 91.

   Whether Bambu lists every layer is not on record, so these are neither
   confirmed nor contradicted.
4. **The artifact at the real nozzle.** The tape tree is bored at a **0.42 mm**
   wall (`floorFor(0.4)`). Sliced with the 0.6 nozzle's 0.63 mm line, **76 of
   82 tube layers get no wall at all**. This is an in-house prediction, not yet
   seen in a real 0.6 slice. For the 0.6 nozzle, build the tree at
   `hollowWallMm = 0.63`.
5. **Interface strands.** NSO builds 0.42 mm strands at a 1.2 mm pitch. Bambu's
   own interface is 0.61 mm at 1.09 mm: the same two-layer,
   one-direction-per-layer construction at 0.6-nozzle widths.
6. **Not built:**
   - `Floating vertical shell` (`ensure_vertical_shell_thickness`), skipped in
     the comparison;
   - support *generation* (detection only);
   - support expansion;
   - wall ordering beyond inner-then-outer (seams: see "Aligned seams");
   - ironing, gap fill, arc fitting;
   - Arachne variable-width walls (both real files use `classic`).
7. **Sparse infill length** is 12 % short on supportwithinsupport. The
   diagonal lines agree to 3.6 %; the rest is the grid's boundary joins.

---

## 6. G-scope: the Slice action (Task 8)

Slice is the View row's **Slice view** button (`#ms-cam-slice`), the other
half of a Normal / Slice view toggle (docs/GCODE-MICROSCOPE.md, "The View
toggle"). It is offered for any mesh document: *Read the plate*, or an STL /
3MF opened into G-scope. It slices at once with whatever the **Slice
settings** hold - a disclosure in the Slice (in-house) section, collapsed by
default, whose values persist across round trips. Defaults are the real
setup: a 0.6 nozzle, 0.3 mm layers, 2 walls, 15 % grid, support below 30°.

**Slice view** does four things:

1. slices every piece in one frame;
2. writes the G-code text;
3. reads it back with `NSOGcodeLines.parseGcode`;
4. opens it with `NSO_MICROSCOPE.openToolpathResult`, **the entry a
   `.gcode.3mf` import uses**.

From the parser down, nothing can tell an in-house slice from an imported one.
The legend, Pick a line, Isolate, the layer slider, Clear from view, the solid
view, Crop and both exports work unchanged. `gcode:gscope-slice` (45 checks,
real clicks) proves:

- the document keys, segment schema and move schema equal those of
  `supportwithinsupport.gcode.3mf` opened through the import route;
- its moves are, move for move, the direct call's.

The panel reports layers, walls per layer, each support-need region (z,
footprint, and what it stands on), and any **CONFLICT** by layer - that report
line, and the status line, are where an overhang call and a conflict are
stated. The floating list is the slice's one list, **All features**: one row
per feature the slice printed, each a show / hide toggle, no tab strip. (It
used to open on a Detected features tab that mixed feature families with
per-object Overhang / Conflict rows; those belong to the Supports tool, which
marks overhangs on the mesh itself.) **Normal** goes back through
`backToMesh()`, which re-opens the source: the whole part as it was, nothing
selected or isolated.

**The piece stays exportable the whole time its slice is shown.** The Slice
section keeps **Export piece to plate** and **Export piece as STL** for the
piece(s) the slice was made from, with no selection needed and nothing to go
back for. They build the same geometry, use the same name and make the same
calls as G-scope's own Export to plate / Export as STL for a loaded piece.
The slice's own beads export through G-scope's Export row as for any imported
slice.

- **Paint scope: none.** Slice reads geometry and writes nothing. Export
  piece to plate adds a copy of the piece as a new piece and edits none, as
  G-scope's own Export to plate does.
- **Non-solid scope.** It reads `nsoNonSolid`. A flagged piece keeps its open
  chains open.

### Supports slice as support

Bambu's slice of an NSO export labels NSO's supports **Support** /
**Support interface** and prints them as their own line types. The in-house
slicer now does the same, and stops reporting a host as needing support
right over the sheet that holds it.

- **Roles in.** `app-gscope-slice.js` passes every piece with its id
  (`key` = `sourceId`) and a role: a piece labelled `m.nsoSupport` goes as
  `role: 'support'` with `hostKey` = its `hostSourceId`; every other piece is
  a `part`. A file opened straight into G-scope has no labels: all parts.
- **Typed from the geometry, not a tag** (`typeSupports`, `nso_slicer.js`).
  A support's TOP is the part of a layer lying under its host's section
  within gap (0.18 mm) + one layer, with nothing of the support over it.
  The layer's islands that reach under the host are closed by 0.5 mm, so a
  layer of 0.84 mm-pitch lines reads as the footprint it holds, less what
  lies within 0.5 mm of its own next layer - but outside that layer's filled
  outline, only what lies within a quarter line of it, opened by a quarter
  line, where that part runs 2 mm or more under a SLOPED underside - the
  first layer of the part over it covers under 90 % of it (a stair's band,
  below; under the coupon's flat leg ceiling the tops of two tips cut at the
  gap beside its sheet, 2.3 x 0.8 mm, read as a top without it: T T I I
  became T I I I, slicer:bambu section 5). From each top
  the sheet is followed down island by island (each layer's lines cross the
  ones above): its top 2 layers are **Support interface**, the 2 under them
  **Support transition** (`nso_support_interface.js` SHEET_ROLES), and every
  other line of the object is **Support**. A STAIR (docs/SUPPORT-INTERFACE.md
  section 7) is read by the same rule, with two allowances (each only for a
  top that runs 2 mm or more under a sloped underside, `supportSheet.stairRunMm`,
  `stairCoverShare`): a top may lie a
  layer deeper under the host (`supportSheet.stairLayers`) where it lies
  outside its next layer's outline - a band whole beads wide stands its back
  edge up to 0.55 mm under the part; a flat sheet's I1 seen through a channel of
  I2 is inside it - and past its 2 + 2 layers the transition runs on while a
  layer repeats the footprint of the one over it (a steep stair stands
  several layers alike). Grown by 0.5 mm, the next strip hid each strip's
  exposed edge. The arc's stair: every one of
  its 46 layers' bands interface or transition; the clip coupon unchanged
  (`slicer:supports` 26 of 26). No wall, infill or overhang wall
  comes out of a support object: the same beads, one type, as Bambu prints
  support.
- **A support is hollow** (`CONSTANTS.supportWalls`, supports-one-trunk sixth round). A support object is sliced with the two overrides its export
  carries (`SHEET.slicerSettings`: `wall_loops` 1, `sparse_infill_density` 0 %), as `thinWall.supportsOn` carries the third: one wall round a trunk, no
  filler inside it - as Bambu's own tree is. Its shells are none on top and the first layer underneath (`topShellLayers` 0, `bottomShellLayers` 1: the pad, and
  one layer of bridge under a branch that leans out), and no sparse island or narrow strip is printed solid (`narrowSparseMm`, `minSparseAreaMm2` 0): a trunk
  3 - 5 mm across has a sparse island of 10 mm2, under the profile's minimum, which was printed solid, and a tapering trunk has a hair-thin top ring on every
  layer - both read as a filled trunk. Before, G-scope sliced a trunk with two walls and a layer of solid fill. `support:onetrunk`: at 3 mm a trunk's lines
  are one wall (1.0 x the circle of its width, was 3.3).
- **The sheet is filled** (supports-one-trunk seventh round). The sheet's own layers - a flat sheet's, a stair's strips - are the one thing in a support that
  is solid: where `typeSupports` finds a layer's region in the sheet's zone (below), it is filled with solid lines inside the one wall, as Bambu lays its
  interface. The tree under it is not. G-scope's Slice reads the sheet's interface layers off the support (`nsoSupport.interfaceLayers`, the card's Dense: 3).
- **A stair's posts are Support** (`typeSupports`, STAIR ZONES, supports-one-trunk sixth round). A stair's tips are posts under its strips, a row of
  them one blade; at a layer a post is one island with the strip it touches, so walking the strip's zone down by islands took the whole blade for the
  sheet (the Oblique's slab hung orange fins, and its Support stopped flat under the first strip). A stair's zones now hold only where the part is over
  the line within the stack's own depth (`gap` + the interface layers - 1, + 0.25 mm for the interface; + the transition layers, + 0.35 mm for the transition), and so does every zone on a layer that holds a stair's strip: the 3 + 2 layers under the
  part are interface and transition, a column further down is Support, and a path that is part strip and part post is split where its type changes.
  A flat sheet's islands are untouched (a dome's flat sheet lies up to its reach under the part at the rim and is all sheet). The Oblique now reads,
  layer by layer, as Bambu's does: Support, transition and interface in the same layer, the Support running up beside the stair.
- **Overhang, as a slicer types a wall** (`typeSupports`, supports-stair-body).
  Each line of a support is also read against the layer under it - that
  layer as the footprint it holds (closed by 0.5 mm, as above), grown by
  half a line: the length of it over air, sampled every 0.1 mm, is the
  path's `overhangMm`, each run of it over air one of its `overhangRuns`
  (a span between what holds it), and `P.sheet.overhangPaths` / `overhangMm` count them
  by type. A line over air is what Bambu prints as an overhang wall when it
  slices a support as an object. Typing only: the G-code is the same.
- **The host is credited.** Each of the host's overhang islands is cut,
  layer by layer, by the closed tops of its supports within gap + one layer
  under it. The region carries `coveredMm2`, `coveredBy` (which support, how
  much) and `uncoveredMm2`. The uncovered part is opened by half a line and
  its islands under the overhang floor are dropped: a strip narrower than a
  line beside a sheet is bridged by the first layer. The readout lists only
  what is uncovered:
  `z 12.00: 61.2 mm² overhang, 49.0 covered by support 2.1, 12.2 uncovered`.
  A host with nothing uncovered reads
  `no support needed (2 supports cover 311.7 mm²)`.
- **A support's own line** says what it holds:
  `support for top_clip_x2: 6 tips, sheet at z 11.00–11.80` (the bottom of
  the sheet's lowest layer to its top). It never lists its own sheet as an
  overhang, because the sheet is held by design.
- **With no support in the slice, nothing changes.** The G-code is byte for
  byte what it was, and so is the report: no credit fields, the same words.
  This was checked against the pre-change slicer on the sphere, the 20 mm
  box, the coupon and the wedge at both nozzles, and on a two-object plate.
- **The sheet prints by the thin-wall pass.** The card builds the sheet for a
  0.4 mm nozzle at 0.2 mm layers, with 0.40 mm lines (0.95 of a bead), and
  every support object carries `detect_thin_wall = 1`. So a support object
  is sliced with Detect thin wall on, and each sheet layer is one pass a
  piece: the loop, then the serpentine (see Thin walls below). Sliced at the
  panel's 0.6 default, the 0.40 line is under that nozzle's thin width too
  (0.66 mm), so it prints as one pass at 0.63 mm. At 0.3 mm layers the
  sheet's 0.8 mm spans fewer slicer layers than it has, so the trunk tips
  under it take the transition rows; that is not changed. `slicer:supports`
  and `gscope:select` §10 slice at 0.4 / 0.2.

`slicer:supports` holds all of this on the clip coupon,
`fixtures/supports/top_clip_x2.stl`: a 10 x 10 x 16 post with an 8 x 8 clip
under its top on each side, and the card-default supports built for it.

### Concentric (`solidPattern` / `topPattern` / `bottomPattern` / `sparsePattern: 'concentric'`)

Rings that follow the region's outline, in place of the lines. Measured
black-box on a real slice: `concentric.gcode.3mf` (Bambu Studio 02.09.01.70,
A1 mini, 0.4 nozzle, 0.2 layers, 2 classic walls, ten flat shapes 0.8 - 1.0 mm
tall with every surface and the solid infill concentric). Seven of its shapes
(the straight-sided ones) are pinned in
`fixtures/slicer-concentric-reference.json`. A second slice of the same plate
in monotonic lines (`monotonic_3dhoneycomb.gcode.3mf`) has the same 72 wall
loops point for point, so only the fill differs between the two.

| rule | measured | here |
|---|---|---|
| ring to ring | 0.377 at 0.42 / 0.2, 0.457 at the first layer's 0.5: the bead spacing | `spacingOf(w, h)` |
| the outermost ring | 0.333 from the inner wall's centre at 0.45 / 0.42, 0.388 at 0.5 / 0.5: 0.85 x the mean of the two spacings (`infill_wall_overlap` 15 %) | `ringRoom` grows the fill region (bead centres, 0.85 x the wall's spacing) by the difference and half a spacing, along the walls only |
| the middle | beads across = width / spacing; every ring is nominal but the last, which takes the remainder: one ring 0.354 - 0.63 wide, or one line 0.55 - 0.69 wide down the middle | a piece under two spacings deep is measured (`insetDepth`) and gets 0 - 4 beads: a line under 1.5 spacings, a pair of rings under 2.75, a line between rings under 3.5 |
| order | from the middle outward, each ring starting beside the last one's start | post-order over the pieces, `ringFrom` |
| bridges | straight lines | unchanged: only Bottom surface (first layer), Top surface and Internal solid infill take the pattern |

Against the reference, on a solid layer and the top of each of the seven
shapes: the outermost ring within 0.001 mm, the same number of paths, the
innermost ring's width within 0.0012 mm, the volume laid within 0.2 %.

Where it differs, and what is stated rather than measured:

- **The reference's pentagon** ends its solid layers in a dot 0.645 wide; this
  lays a last ring 0.344 wide in the same room (1.6 spacings: one bead there,
  two here). Its rectangle has two at 1.70 and its right triangle two at 1.42,
  so the switch is not a width alone.
- **A middle whose width changes along it** (the semicircle, the ellipse):
  Bambu steps the line's width every 0.3 - 0.4 mm and may run it as a loop;
  this lays one medial line (`medialPaths`) with its width stepped by 0.04 to
  the room, or the last ring.
- **Necks.** Where a region pinches between two lobes the rings split and each
  lobe ends in its own middle; the wedge left at the pinch is not filled.
- **Sparse concentric is stated, not measured**: the reference is all shell
  (no sparse layer; the second file's 3D honeycomb never prints either). The
  first ring lies along the walls, the rest a spacing over the density apart,
  all nominal width.
- **The first layer's own width** (`initial_layer_line_width` 0.5) is not a
  setting of this slicer; its first layer is laid at the infill's width.
- A ring closes on itself; the planner leaves its own seam gap, as on a wall.

The print card and G-scope offer **concentric** on both pattern rows (see
"The two pattern rows"). A template that names concentric for one of the four
project keys alone is sliced that way (`NSOPrintPlanner.engineOptions`).

### Rectilinear (the lists' name for `zigzag`)

Bambu Studio's **Rectilinear** - `zig-zag` in its profile - is the pattern this
slicer has always called `zigzag`: lines at `infill_direction` (45), turned 90
degrees with every layer, joined at their ends. The pattern rows of the print
card and G-scope list it as **rectilinear** (the option's value stays
`zigzag`), the summaries say rectilinear, and the engine takes `rectilinear`
or `zig-zag` for any of its four pattern options.

Checked against `rectilinear.gcode.3mf` (the concentric plate cut again with
every pattern Rectilinear; its walls are the same 72 loops), pinned in
`fixtures/slicer-rectilinear-reference.json`: on two solid layers and the top
of each of the seven straight-sided shapes the lines run at Bambu's angle, as
many of them within 2, the length laid within 3.5 %. The differences: Bambu
widens the line (0.420 - 0.428) so a whole number fits across, where this
keeps the nominal spacing; and it draws every layer in one path, where this
breaks the path at some slanted edges (the hexagon's layer in 9). Like the
other two files this one is all shell, so its sparse Rectilinear never prints.

### Archimedean chords (`'archimedeanchords'`, any of the four pattern options)

One spiral from the middle outward, cut to the region. Measured black-box on
`archimedeanchords.gcode.3mf`: the concentric plate's ten shapes, 9.8 mm tall
(so the sparse infill prints: 44 layers of it), every pattern Archimedean
chords, sparse 15 % at 0.45. Seven shapes pinned in
`fixtures/slicer-archimedean-reference.json`.

| rule | measured | here |
|---|---|---|
| the curve | from the centre a straight stroke one pitch long at 135 degrees, then counter-clockwise, one pitch further out with every turn; the same on every layer | `spiralFill`: r = pitch (1 + turn), a polyline within 0.01 mm of the curve |
| the pitch | 0.377 in a solid fill (the bead spacing at 0.42 / 0.2, 0.457 on the first layer's 0.5), 2.713 in the sparse one (0.407 / 15 %) | `spacingOf(w, h)`, over the density when sparse |
| a solid fill's centre | not the box's middle on a shape without point symmetry: the middle of the fill region's box in the frame turned 45 degrees (`infill_direction`) - the triangle's 7 mm below its box's middle | `turnedBoxCentre(region, 45 deg)`, one spiral a connected piece |
| a sparse fill's centre | the middle of the object's own box (the part's, not the wall's: 0.105 above the walls' on the triangle, whose apex is mitred), the same on all 44 layers | the middle of the box of all the object's layers |
| the ends | cut where the spiral leaves the region. Sparse: where it comes back in, the two ends are joined along the wall unless an earlier join already runs there; the ends left turn 1.63 mm along the wall (4 spacings: `infill_anchor` 400 %) | `clipLine`, then joins the shorter way round (`outlineTrack`), sparse up to `sparseAnchorMaxMm` with 4-spacing hooks, solid up to 3 spacings |

Against the reference: on a solid layer of each of the seven shapes the
spiral's start within 0.005 mm, the length laid within 0.4 %, the number of
paths the same or one more; on a sparse layer (sliced at the reference's 0.45)
the start within 0.001 mm and the length within 13 % - the spiral is the same
curve, the joins and hooks along the walls are placed by a simpler rule than
Bambu's.

Not matched, or stated: Bambu writes the sparse spiral in arcs (G2 / G3), this
in short lines; the slicer has one infill width (the reference's sparse lines
are 0.45, its solid 0.42), so a sparse spiral at 0.42 is 8 % tighter than
Bambu's; a solid fill in several pieces on one layer (a top beside solid
infill) is one spiral a piece, which the reference does not show.

The pattern rows list it as **archimedean chords**, for the infill and for the surfaces.

### Hilbert curve (`'hilbertcurve'`: the surfaces and the solid infill)

One square space-filling line. Measured black-box on
`hilbertcurve_3dhoneycomb.gcode.3mf` (the concentric plate's shapes, 43.6 mm
tall; every surface and the solid infill Hilbert curve). Points on Bambu's
lines are pinned in `fixtures/slicer-hilbert-honeycomb-reference.json`.

| rule | measured | here |
|---|---|---|
| the grid | one bead spacing (0.377 at 0.42 / 0.2, 0.457 on the first layer), turned so every stroke lies at 45 or 135 degrees | `hilbertFill`, the frame at 135 degrees |
| the curve | the plain Hilbert curve of the smallest power of two that covers the region (128 across on every shape), from the low corner of the region's box in that frame; the same on every layer | `hilbertPoint`; quadrants off the box are not made |
| where the box is | Bambu's region lies 0.013 mm outside this slicer's (0.85 x half the difference of the wall's spacing and the fill's - the concentric rings' measure, found again in the grid's phase) | the box grown by that |

Against the reference, on a solid layer of all ten shapes, 100 % of Bambu's
line lies on this one (99.8 % on the square) and 96 - 99 % of this one on
Bambu's: the curve is the same, and more of the cut ends are joined along the
walls here (4 - 24 paths a layer against 59 - 97), which is the 1 - 4 % more
length.

### 3D honeycomb (`sparsePattern: '3dhoneycomb'`)

Wavy lines whose waves and direction change with height. Measured on the same
file's sparse infill (15 %, 0.45 wide, 0.2 layers, 210 layers of it). In the
frame turned 45 degrees (`infill_direction`), about the middle of the object's
own box:

| rule | measured | here |
|---|---|---|
| a layer | one family of lines D = 3.579 apart, the middle one through the centre; each a square wave with slanted flanks: flats D - 2 a long, a to one side of the line then a to the other, the flanks at 45 degrees to the line (along X or Y on the plate); the wave 2 D long; next-door lines mirror images | `honeycomb3dFill` |
| with height | a goes + D/4 -> - D/4 over 10 layers, back over the next 10 (0.179 a layer); the lines are straight every 10th layer (every H = 2.0 mm); they run along the frame's first axis going down, along its second coming back; + D/4 on layers 5, 25, 45... | `honeycomb3dAt` |
| the ends | cut at the region, joined to the next line along the wall | `clipLine`, joins up to `sparseAnchorMaxMm` |

Against the reference: 960 points pinned on Bambu's lines (three shapes,
layers 5 - 23, both directions and both sides of straight, clear of the walls)
lie within 0.005 mm of these lines; the length laid is within 11 % (the joins
along the walls are placed differently).

**D is fitted to this slice and stated:** D = (1 + sqrt(3)/2) / sqrt(2) x
spacing / density (3.5802 against the measured 3.5788).

**The wave's height is a length (2026-11-19).** A second real slice, at another
density, settled the other number: the owner's TPU anti-vibration feet
(`bambu_arachne.gcode.3mf`: Studio 02.09, 3D honeycomb **10 %**, 0.45 / 0.2, no
walls, no shells; `fixtures/slicer-feet-reference.json`). There D is 5.369
(this formula: 5.371), and the lines are straight at z 3.0, 6.0, 9.0 ... -
every **15** layers. So the straight-to-straight height H scales with D as
spacing / density does: 2.000 mm at 15 %, 3.000 at 10 % (H = 0.5585 x D).
The rule before, a quarter wave of whole layers rounded up (D / 4h: 4.47 -> 5
here), gave 7 there - straight every 14 layers, a layer early each wave, and
per-layer lengths up to 9 % off. The wave now runs on the print height itself:
a quarter is H / 2h layers, 5 here and 7.5 there. On the feet every layer's
length is within 2.5 % of Bambu's, and 7284 points pinned on its lattice (1.5 mm
and more in from the edge) lie within 0.015 mm of these lines; what differs is
the links along the outline (`slicer:test` "The anti-vibration feet").

### Motif fills (`'wavescales'`, `'herringbone'`, `'chevron'`: NSO's own)

No Studio pattern stands behind these (the owner, 2026-12-22: custom patterns
for the wave tests, from a seigaiha print and a herringbone / chevron chart).
`motifFill` draws a motif over the plate's own grid and cuts it to the region;
every line lies one bead spacing from the next, so each is a solid layer.

| pattern | what is laid | size (`patternSizeMm`, 4) |
|---|---|---|
| wave scales | rows of round scales, each row half a radius up and a radius along; a scale is the half rings about its centre, cut where the scales in front lie over it, laid ring to ring there and back from its middle out to its rim, a scale at a time and a row at a time - over a wave, out from what holds it (2026-12-22: not nearest first, which jumped out to the tips and came back for the gaps) | a scale's radius (whole spacings) |
| herringbone | planks three widths long, each at a right angle to the next up a staircase; a plank is the lines along it, one stroke | twice a plank's width |
| chevron | lines that turn a right angle every leg, each nested in the last | one leg across |
| fishbone | a spine of three lines from what holds the wave to its tip, ribs off both sides swept back at 45°: at the tip's corners they run across the corner (the owner's sketch against curling, 2026-12-24) | not used: one drawing, its spine mid the wave |

The frame follows the layer's infill angle (on a 45 degree layer the scales
stand upright, the chevron's lines run along X, the planks along the
diagonals), so it turns a quarter each layer. **Over a wave** (a floor layer, or
one built above as it goes) the scales and the chevron point the way the waves
grow instead, on every layer (`waveBuildFrame`; the owner, 2026-12-22: "turned
90 degrees so they point where they're going on these waves"), every other
layer moved half a motif along the fronts so its lines cross those under it;
herringbone keeps the layer's angle. All three are laid out along the growth
there, never nearest first (`motifFill`'s `grow`): scales row by row, chevron
line by line, herringbone plank by plank in bands a plank's width deep, each
plank begun at its end nearer what holds the wave. They are offered as the **Floor pattern**
over waves (`wave_overhang_floor_pattern`, with
`wave_overhang_floor_pattern_size`: Pattern size, 1 to 30 mm) on the Print card
and in Calibrate's Waves test, and in the Print card's solid infill, top and
bottom surface lists (Pattern size sets their size there too). On the eased
layers a motif's stroke is left whole at the eased speed (as a Hilbert curve's).

### Octagram spiral (`'octagramspiral'`: the surfaces and the solid infill)

Eight-pointed stars, one inside the next, drawn as one line from the middle
outward. Measured on `OctogramSpiral_Gyroid.gcode.3mf` (the same plate, the
surfaces and the solid infill Octagram spiral), pinned in
`fixtures/slicer-octagram-gyroid-reference.json`. In bead spacings from the
centre, read off the circle's solid layer: the first stroke goes to (-1, 1);
star n has its sides n spacings off the two axes, its points n (1 + sqrt 2)
out and its notches n sqrt 2 out on the axes; it ends on the +Y axis, from
where the line steps out to the next star's first corner. The centre is the
Archimedean spiral's (the middle of the region's box in the 45 degree frame),
and like it the star is the same on every layer. It is `spiralFill` with
another line.

Against the reference, on a solid layer of all ten shapes: 100 % of Bambu's
line on this one, 99.6 - 100 % of this one on Bambu's, the length within
0.2 %.

### Gyroid (`sparsePattern: 'gyroid'`)

Each layer is the cut through one smooth surface. Measured on the same file's
sparse infill (15 %, 0.45 wide, 210 layers): the lines of every layer lie on

    cos X sin Y + cos Y sin Z + cos Z sin X = 0,   X, Y, Z = 2 pi / wavelength x (x, y, z)

with x and y from the middle of the object's own box and z the layer's top
from the plate. 145 000 points of four shapes over all 210 layers lie on it
within 0.03 mm at **one** wavelength for the three axes, 6.988 mm. A layer is
cut as y(x) where |sin Z| >= |cos Z| (wavy lines along X, half a wavelength
apart) and as x(y) elsewhere, so the lines turn from one axis to the other
every eighth of a wavelength up (`gyroidFill`). The ends are joined along the
walls as the 3D honeycomb's are.

Against the reference: 960 points pinned on Bambu's lines (three shapes,
layers 4 - 25) lie within 0.06 mm of these (Bambu writes the curves in arcs,
this in lines 0.15 mm long); the length laid is within 16 % (the joins along
the walls).

**One number is fitted to this one slice, and stated:** the wavelength is
2 pi / 2.44 x spacing / density (6.9881 against the measured 6.988). A slice
at another density would confirm the 2.44.

### Cubic (`sparsePattern: 'cubic'`)

Measured on `cubic_sparse.gcode.3mf` (15 %, 0.45 wide, 0.2 layers; the shapes
35.8 - 43.6 mm tall), pinned in `fixtures/slicer-cubic-reference.json`. A layer
is three families of straight lines at 45, 105 and 165 degrees (the infill
direction and on by 60), each 3 x spacing / density apart (8.141). Each family
slides sideways by the layer height over sqrt 2 a layer (0.1414), the middle
one against the other two: the lines are the cut through three sets of planes
at right angles to each other - cubes standing on a corner. All three pass
through the middle of the object's box at the plate (z 0), whatever the
object's height. `linesFill` with `cubicAt`.

Against the reference: 840 points pinned on Bambu's lines (three shapes of
three heights, layers 4 - 150) lie within 0.02 mm of these.

### Adaptive cubic (`sparsePattern: 'adaptivecubic'`)

Measured on `Adaptivecubic_sparse.gcode.3mf`, pinned in
`fixtures/slicer-adaptivecubic-reference.json`. The cubic's sliding lines,
with three differences:

- the families lie at 0, 60 and 120 degrees (not turned by the infill
  direction);
- they are 11.023 apart: cubes 9.000 on edge, which is 3 x the line's
  **width** over the density (0.45 / 15 %) - fitted to this one slice;
- all three pass through the middle of the object's box in the cubes' own
  frame, in all three directions: for a prism its middle in plan at half its
  height (the reference's shapes are of five heights, and each one's lines sit
  where its own half height puts them). `adaptiveCubicLattice` takes the
  object's triangles for it.

**The adapting is not measured and not done.** Bambu's cubes grow coarser deep
inside a large part; none of the reference's parts (24 - 39 mm across) is
large enough to show a coarser cell, so every cell here is the finest. On a
large part this lays more than Bambu would. A slice of a part some 80 mm
across would show the rule.

Against the reference: 840 pinned points within 0.03 mm.

### Honeycomb (`sparsePattern: 'honeycomb'`)

Measured on `honeycomb_sparse.gcode.3mf`, pinned in
`fixtures/slicer-honeycomb-reference.json`. One lattice of regular hexagons
for the whole object, the same on every layer: 2 x spacing / density across
the flats (5.427), a side 3.133, a pair of edges along 135 degrees and the
others along 75 and 15. A layer draws it as zigzag lines along one of the
three edge directions - 135 on layer 4 (the first sparse one), 75 on the next,
15 on the third, and round again (the layer's index modulo 3). Where two
zigzags meet they run side by side one spacing apart - the doubled walls -
each half a spacing off the hexagon's true edge, so over three layers every
edge is doubled once. A hexagon's middle lies (W, a) from the middle of the
object's box (W = spacing / density, a the side): the same on all ten shapes,
but read at one density, so that it scales with W is stated. `honeycombFill`.

Against the reference: 960 pinned points (three shapes, the three directions
twice round and layers 50 and 101) within 0.002 mm; the length laid within
12 %.

### Lightning (`sparsePattern: 'lightning'`)

**Trees, grown from the top down** (2026-12-28; until then combs - straight
stubs from two walls along the infill direction, eleven unbraced fins on the
owner's 5 mm wave band build: "Can we build a better functioning Lightning
infill than this?"). In Bambu's `Lightning_sparse.gcode.3mf` (the plate's
shapes, 35.8 - 43.6 mm tall, 15 %) the sparse layers are empty from the bottom
shell up to 39 - 89 layers under the top shell; from there branches rooted on
the walls reach further in with every layer, and on the last layer under the
top they lie as dense as lines sqrt 2 spacings over the density apart (0.247 -
0.268 mm of line a mm2 inside the walls). Bambu's own procedure cannot be read
off a slice; `lightningFill` grows this slicer's trees to those measures. A
tree is joints and branches, its foot on the wall. From the top of the object
down, on every layer:

| step | what happens | constant |
|---|---|---|
| prune | every twig loses a layer height at its tip (45 degrees); a twig used up takes the rest from the branch it grew on | - |
| fit | where the walls are not where they were, what the layer no longer holds is cut off; a foot left clear of the wall is led back to it (within 2 spacings) | `LIGHTNING_ROOT` 2 |
| grow | under a **roof** - sparse infill with none over it: the top shell, a pocket's floor - the place furthest from every wall and branch is joined to the nearest of them by a straight branch, again and again, until nowhere is further than 0.55 spacings from a branch or 0.3 from a wall (a spacing: sqrt 2 x the bead's / density). A branch is taken sooner than a wall, while it is no more than 1.3 times as far: fewer lone stubs on the walls | `LIGHTNING_REACH` 0.55, `LIGHTNING_WALL` 0.3, `LIGHTNING_NEAR` 1.3 |
| kink | a branch longer than a spacing and a half is laid in spacing-long legs, each joint 0.2 spacings to one side then the other: no trunk stands as a straight fin | `LIGHTNING_KINK` 0.2 |
| tie | on the roof's own layer each tip is tied on, ahead of it, to the nearest of another tree or the wall within a spacing - that layer only, a short bridge: the top lies on a web | `LIGHTNING_TIE` 1 |
| laid | a tree at a time, nearest foot first: its trunk from the wall to its furthest tip, then each branch from its joint outward; the ties last | - |

The deepest place goes first, so the first branch is a trunk to the nearest
wall and the rest come off it: branches from whichever wall or branch is
nearest, each tree braced by its own branches, every stroke begun on the wall
or on plastic already laid.

**Both surfaces** (the owner, 2026-12-28: "a Lightning that would serve both
surfaces ... upgrade the current Lightning to cover all the bases" - the goal
a light wave that does not buckle). The same is done from the bottom up:
**ribs** are grown on every **floor** - sparse infill with none under it: over
the bottom shell, over a wave's floors - where the trees' own branches do not
already lie on that layer, kinked and tied into a web the same way. Nothing
overhangs going up, so a rib loses two layer heights a layer at its tips and is
gone 2 mm up at the latest (`LIGHTNING_RIB` 2, `LIGHTNING_RIB_MM` 2).

Against the reference (`fixtures/slicer-lightning-reference.json`, seven
shapes): the trees' first branch at layer 69 - 153 where Bambu's is at 90 - 159
(within 40 layers on each); under the top 0.27 - 0.38 mm of line a mm2, ties
and all, against Bambu's 0.26 - 0.27; the floor's web as dense, under 15 % of
it left 1 mm up and nothing 2.2 mm up; the whole object's sparse infill, ribs
included, 0.67 - 1.03 x Bambu's. Under a 60 x 60 mm top the widest place
between branches and walls is 4.5 mm across and 95 % of it under 3 mm, where
the combs' lines were 3.8 apart.

### Joining lines along the walls

Every sparse pattern here ends its lines on the fill region and joins one
line's end to the next along the wall (`chainAlongOutline`) when that is no
longer than `sparseAnchorMaxMm` and no earlier join runs there - a stretch of
wall is traced once. Bambu's own joins and hooks follow a finer rule
(`infill_anchor`); the lines are the same, the length laid on a sparse layer
differs by up to 10 - 30 % on these small parts, most where a layer has few
lines (adaptive cubic).

### The grid runs wall to wall (`sparseWallRuns`, 2026-12-13)

The grid is laid on the plate's own lattice, so where a part stands decides
where its diamonds meet its walls. Studio's joins (`connect`: each end to the
nearest free end) leave the two families meeting the wall in V points where
the lattice puts their ends together, and between the Vs half diamonds open
against the wall - 1.47 mm deep on the owner's elephant foot blocks (0.2
nozzle, 0.1 mm layers, four walls), on the right side of the left column
only, where their 26 mm spacing put the lattice. The first solid layer over
the infill turned over those pockets and its line ends dropped into them: the
owner saw "the layer, following the infill pattern, stopping just at the side
of the inner-outer wall" mid-print, covered by the top.

With `sparseWallRuns` (`anchorAlongOutline`) the ends along each outline are
taken in order and neighbours joined along it - the set of joins, no end
twice, that runs along the most of the wall (a pass round the outline, so each
wall gets its own pairing; two ends meeting at a V are each joined to the next
line instead of to each other). Joined all round, the lines and runs close in
loops; a loop is printed from the middle of one of its lines back to it, every
run kept. The runs are the sparse infill's own path, on the infill's old
outline (15 % into the innermost wall's bead, as the line ends were) - no gap
infill, nothing further onto the walls. On the .00 block the right side's
deepest pocket goes 1.46 -> 0.20 mm and no side is over 0.6; the layer's
sparse line is about 10 % longer (293 -> 324 mm).

Every NSO print slices with it on (`app-print.js` `slicerOptions`); the engine
default is off, so the comparisons with Studio's own slices (`slicer:test`'s
Arachne block: 6.8 % more grid than Studio's with it) stay Studio's. Held by
`slicer:test` ("The grid runs wall to wall").

### The two pattern rows

Bambu sets the sparse infill and the surfaces apart (this file: Hilbert curve
on the surfaces, 3D honeycomb inside), so the print card and G-scope have two
rows: **infill** (grid, rectilinear, lines, concentric, archimedean chords, 3D
honeycomb, gyroid, honeycomb, cubic, adaptive cubic, lightning -> `sparse_infill_pattern`) and **surfaces** (rectilinear,
concentric, archimedean chords, hilbert curve, octagram spiral -> `top_surface_pattern`,
`bottom_surface_pattern`, `internal_solid_infill_pattern`, the three as one
choice). Concentric and Archimedean chords no longer set both from the infill
row. In G-scope the two selects share one cell of the settings grid (infill
first), so the card is no taller than it was.

### Thin walls (classic walls with Detect thin wall on)

Bambu Studio, with the **classic** wall generator and **Detect thin wall** on,
prints a modelled wall narrower than its bead as **one pass** down the wall's
middle, at the bead's own width. NSO's 0.40 mm support sheet prints that way:
one pass per line, E/mm 0.0307, the same as Bambu's outer wall. The owner's
breakaway print of 2026-10-20 confirmed it. Without Detect thin wall, the
classic inset (`w/2`) keeps nothing of such a wall, or keeps a sliver drawn
out and back. `nso_slicer.js` now has the same pass (`thinWalls`). It is
classic semantics, not Arachne: one fixed width, no variable bead.

- **Who has it on.**
  - Support objects (`role: 'support'`): on, because every NSO support
    carries `detect_thin_wall = 1` (`CONSTANTS.thinWall.supportsOn`).
  - Parts: off by default (`detectThinWall: false`), as in both real
    profiles (`detect_thin_wall = 0`).
  - An object's own `detectThinWall` overrides either.
- **What is thin.**
  - Shrink the layer's region by half the thin width (**1.05 x the bead**,
    0.441 mm at 0.42; STATED in `CONSTANTS.thinWall`) and grow it back. That
    is what holds a wall of its own.
  - Specks don't count. A corner or a junction of thin walls leaves a speck
    under half a bead across (an L of a 0.40 strip keeps a 0.47 mm circle, a
    T a 0.50 one).
  - The rest, opened by the thinnest wall printed (**0.13 mm**, PR #256's
    reading of Bambu's behaviour), is thin.
  - A thin piece whose centreline is a bead long or more prints as that
    centreline and nothing else. Everything else keeps its walls and infill.
  - A layer with no thin piece is sliced exactly as before.
- **The centreline** (`medialPaths`, pure JS):
  1. Rasterise the piece at 20 pixels a bead.
  2. Thin it to a one-pixel skeleton (Zhang-Suen, a textbook method).
  3. Trace it into chains between ends and junctions, and prune spurs under a
     bead. These are the medial axis's prongs into corners and line ends.
  4. Find corners on a quarter-bead simplification, and put each one where
     its two least-squares lines cross.
  5. Draw the graph as the fewest paths that draw every chain once: an Euler
     trail per pair of odd nodes.

  So a closed thin loop is one closed path, and a serpentine joined to it at
  one point continues it: the loop, then the serpentine, with no travel
  between.
- **Ends.** A free end stops half the local width short of the piece's edge,
  so the bead ends flush. An end that meets a walled part (a sheet line
  against a trunk) runs on into it, as far as the part's outer wall.
- **Typed as walls.** A part's thin pass is an `Outer wall` path at the outer
  wall's width (flow for a full bead). It is not split for overhang, so it
  stays one path. In a support object, `typeSupports` types it like any other
  line: `Support interface` for the top 2 layers, `Support transition` for the
  2 below.
- **What it does to the coupon export** (`slicer:bambu` §5):
  - Each slab sheet layer is ONE path of **408 mm** in 55 moves (I1: 36).
    Bambu's record is one run of 54 extrusions and about 434 mm.
  - Each leg layer is one path of 56.9 mm.
  - The 0.43 export gives the same path count, layer for layer.
  - Read back by `nso_slicer_audit.js`, every line is printed once, at
    1.00 x the outer wall's E/mm.
  - **Against Bambu's own slice of it**
    (`fixtures/supports/top_clip_x2_supports.gcode.3mf`, the owner's
    breakawayV1, Bambu Studio 02.08.02.61, classic walls + Detect thin wall),
    every sheet layer is one connected drawing in both and every line is
    printed in both. NSO's total is within 0.5 - 3.6 % of Bambu's: 408.0
    against 404.7 - 405.9 mm on the slab, 56.9 against 54.9 - 56.5 on the
    leg. Bambu's thin wall runs at 1.06 x its outer wall's E/mm (0.0327
    against 0.0307); NSO's at 1.00.
  - **Runs differ, by design.** Bambu draws each layer in 2 runs. On the slab
    it starts at the foot of a serpentine line, goes one way to the free end,
    travels back, then goes the other way through the bridge and round the
    loop (its 54 extrusions and 3 travels). On the leg it draws the loop
    closed, then the serpentine as a run of its own ending on the loop. NSO
    draws each layer in ONE run, the loop then the serpentine, as asked. It
    is the same connected wall; `slicer:bambu` records the run counts as a
    finding.
- **Pinned.** The repo meshes give the same G-code byte for byte with the
  flag off and on (`slicer:test` §9, 32 slices at both nozzles). None of them
  has a thin wall 0.13 mm or wider.

---

### No walls, no shells (`wallLoops: 0`, 2026-11-19)

The owner's TPU anti-vibration feet (`bambu_arachne.gcode.3mf`) print as pure 3D honeycomb: `wall_loops = 0`,
`top_shell_layers = 0`, `bottom_shell_layers = 0`. Studio lays every line of every layer as Sparse infill:
- **No walls:** the infill runs out to half its own line from the outline (0.225 mm at the 0.45 line).
  `perimeters()` returns no loop and that region; before, it always laid an outer wall.
- **No shells:** a shell thickness adds layers only to a count of one or more. That file keeps
  `top_shell_thickness = 1` with 0 top layers and has no top at all. This engine read the thickness as 5 top
  layers.

The Print card's **Wall loops** row now takes 0.

---

### Arachne (`wallGenerator: 'arachne'`, 2026-11-16)

Bambu Studio's second wall generator, picked on the Print card under **Quality → Wall generator**
(`#slice-set-wall-gen`) or by a profile's `wall_generator = arachne`. Classic stays the default: both real
profiles say `classic`.

**What it changes.** Classic lays every wall one fixed width, a fixed spacing in. A part whose thickness is
not a whole number of beads gets a gap down its middle, and a feature thinner than a bead prints nothing
(or a sliver drawn out and back). Arachne fits the walls to the thickness. The beads' count and width
vary so a thin rib, fin, neck or wedge is filled wall to wall.

**NSO's own construction, not a port.** Arachne lives in CuraEngine and in Bambu Studio / OrcaSlicer, all
AGPL, so nothing is taken from them (section 1). `arachneWalls()` is written here from the behaviour and
from the six settings Studio shows, on top of what this slicer already has: Clipper offsets, `insetDepth`
and the raster centreline `medialPaths`.

1. **Thick and thin.** The region is opened (eroded, then grown back with mitred corners) by
   `N × spacing + spacing / 2`, the half-thickness that holds the `N` classic walls and some fill. What
   survives is the thick part. It gets `perimeters()` exactly, with its walls, top-wall rule and infill
   region. What the opening took off is thin, and is all walls. A layer with nothing thin is sliced as
   Classic, byte for byte (`slicer:test`, the box and the cylinder).
2. **A thin piece** (the rules measured on two real Studio slices, 2026-11-20; see below).
   - **Its thickness `T`** is its typical one, not its deepest point (an L's corner is deeper than its legs).
     A piece with no hole is a rectangle of the same area and outline, `T = (P − √(P² − 16A)) / 4` (exact for
     a strip or an L). A piece with holes is a ring, `T = 2A / P` (exact for a tube). Never more than twice its
     deepest inset.
   - **The count.** Nominal walls are laid from the outside in (the outer wall's spacing, then the inner
     wall's), as many pairs as leave a middle at least `ARACHNE_ADD` (0.75) × the inner wall's line. That
     middle is one wall up to `ARACHNE_SPLIT` (1.65) × the line, and a pair beyond it. Never more than two
     walls a wall loop.
   - **The widths.** With Wall distribution count 1, only the middle varies: the middle wall of an odd count,
     the innermost pair of an even one. Every wall outside them keeps its own width. A higher count spreads
     the leftover over the innermost `d` walls a side. Each varying wall is
     `(T − fat − 2 × fixed spacings) / their count + fat` wide (`fat = w − spacing`, the stadium overlap).
   - They are laid as insets of the piece, edge to edge. A loop is dropped where its two sides would lie on
     each other (it is opened by a quarter of its spacing), so where the piece narrows, the count drops and
     the middle wall takes the room.
   - **A dot.** A piece too small to have a centreline a bead long (a decimal point) is one short bead across
     its long way, the outer wall's width.
3. **The middle.** What the loops leave is drawn down its centreline, each 0.1 mm step as wide as the room
   there. The room is measured to the nearest edge and on to the edge across, since the raster centreline
   can sit half a pixel off the middle. A step bounded by the piece's own outline is that stretch's
   **Outer wall** and takes no overlap. A step between beads is an **Inner wall** plus `fat`.

| lever (Studio's key) | default | here |
|---|---|---|
| Wall transitioning threshold angle (`wall_transition_angle`) | 10° | between loops, a stretch where the room opens faster than a wedge of this angle (read over the transition length) gets no middle bead |
| Wall transitioning filter margin (`wall_transition_filter_deviation`) | 25 % | a bead's width changes only when the room moves by more than this |
| Wall transition length (`wall_transition_length`) | 100 % | a bead's width follows the room averaged over this length |
| Wall distribution count (`wall_distribution_count`) | 1 | the innermost walls a side that share a thin piece's leftover width |
| Minimum wall width (`min_bead_width`) | 85 % | a narrower bead is printed this wide: 85 % of the **inner wall's line**, measured (Studio's 0.20 mm tube at 0.38 = 0.85 × 0.45; of the nozzle it would be 0.34) |
| Minimum feature size (`min_feature_size`) | 25 % | a thinner feature is not printed (of the nozzle) |

The engine takes the percentages as fractions (`minBeadWidth: 0.85`). The planner reads all seven keys (`engineOptions`). The card writes those that
differ from the profile (`configOverlay`), so the G-code's config block and the project's settings say
what was sliced. A slice with Arachne also writes `; wall_generator = arachne` in the engine's own
config block.

**Scope.** A support or a brim keeps the classic generator, with its Detect thin wall pass, because its
export says `wall_generator = classic`. Detect thin wall has no work under Arachne: thin features are its
job.

**Measured on a real Arachne slice (2026-11-19), where it agrees with Classic.** The owner's TPU
anti-vibration feet, sliced by Studio 02.08 with Arachne and its default levers, 2 walls (0.42 outer, 0.45
inner), grid 15 %, 3 bottom / 5 top: four 60 mm blocks, nothing thin. Every wall is its nominal width, and
each feature is where Classic's rules put it: the outer wall 0.210 from the edge, the inner 0.602, the
sparse from 0.948, and on top one wall with the surface from 0.530. Sliced from the file's own settings,
this engine lays every feature on every layer within 0.03 % of Bambu's length, at those insets to 2 µm
(`fixtures/slicer-feet-reference.json`, `slicer:test` "The anti-vibration feet"). So on a thick part,
Arachne is Classic, as rule 1 says.

**Measured on thin parts (2026-11-20).** Two of the owner's Studio projects, each with its mesh and
Studio's own Arachne slice (Studio 02.09, 2 walls, 0.42 / 0.45):
- **Erik's wall-thickness benchmark:** tubes 0.2 to 1.6 mm thick, L legs 0.4 to 3.2 mm, raised digits.
  PLA Matte, flow 0.98.
- **A board of thin bars**, 0.15 to 2.0 mm. PETG, flow 0.94.

Each mesh was sliced with its project's settings, placed where Studio placed it, and compared island by
island. Studio's widths carry the flow ratio (the planner applies it to NSO's), so NSO's are scaled by it.
What Studio does, and NSO now does:

| thickness | Studio | rule |
|---|---|---|
| 0.15 – 0.3 mm | one wall, 0.36 – 0.38 | the minimum wall width, of the inner line |
| 0.4, 0.6, 0.7 (a digit's stroke) | one wall, its own width | a middle up to 1.65 × the line |
| 0.8, 1.0 | two walls, 0.42 / 0.52 | the middle splits; each `(T + fat) / 2` |
| 1.2, 1.4 | three: 0.42 outer, middle 0.44 / 0.64 | a middle of at least 0.75 × the line is added |
| 1.6, 2.0 | four: 0.42 outer, inner pair 0.44 / 0.64 | the middle splits again; two walls a loop at most |
| 2.4 and up | Classic's walls and sparse infill | the thick part |
| a 0.8 mm dot | one short 0.42 bead | a dot |

`slicer:test` "Arachne, measured" slices every test piece of both, 74 sections from
`fixtures/slicer-arachne-reference.json` (`tools/nso_slicer_arachne_reference.js` remakes it from the four
files). Every piece's walls are within 2 % of Studio's plastic and its mean width within 0.015 mm: worst
1.0 % / 0.008 mm on the tester, 0.7 % / 0.006 mm on the board. Whole prints: −1.7 % and −1.1 % of
Studio's plastic, all of it in the infill and shells.

The split and add thresholds are fitted, bracketed by the samples: a 0.70 middle stays one wall and 0.79
splits; a 0.25 middle is none and 0.45 is one. The middle of each bracket is taken. `slicer:test`
"Arachne" also holds the rules on made shapes:
- strips from 0.05 to 0.6 mm;
- 1.0 mm as two walls of 0.52;
- 1.4 mm as 0.42 / 0.64 / 0.42;
- the distribution count;
- the two minimums;
- a wedge to a point;
- the threshold angle;
- supports stay Classic;
- the G-code reads back each width.

Known edges:
- **A thin piece meeting a thick part:** the thin piece's loops run along the cut edge where it meets the
  thick part, so the walls there are two loops side by side, not one continuous wall.
- **The digit 8:** Studio draws it with pairs of 0.36 mm walls while it draws a 0 of like strokes as one
  0.70 wall. It decides by local shape at the 8's junctions. NSO draws both as one wall: 5 % of the 8's
  plastic.
- Classic's Gap infill is its own section below ("Gap infill"). Arachne needs none.

---

### Gap infill (`gapFill`, Classic, 2026-11-20)

Studio's Classic fills a strip that no wall loop and no infill covers with **Gap infill**: one line down the
strip's middle, as wide as the room there. Measured on the owner's two Studio Classic slices of the walls tester
and the thin board, the projects with their meshes (`fixtures/slicer-arachne-reference.json`, the two Classic
sets). On by default; `gapFill: false` is the slice as it was. Supports and brims keep it off: their slices were
fitted on Bambu's support slices.

`perimeters()` and `gapPaths()`:
1. **An inner loop that would lie on itself is dropped.** Its centres' region is opened by `GAP_LOOP_MIN`
   (0.72) × a spacing, so a loop is laid only where its two sides stand apart. On the walls tester, a 1.4 mm
   tube's inner loop, 0.196 between its sides, is dropped for a 0.62 gap line; a 1.6 mm tube's, at 0.396, is
   kept. That bracket is 0.48–0.97 of the 0.407 spacing, and 0.72 is its middle.
2. **Infill only where one infill line fits.** The infill region (bead centres) is opened by half the infill
   line: the 2.4 mm L's 0.50 core stays sparse, as Studio's, and the 1.4 mm tube's 0.34 core becomes a gap line.
3. **The gap** is the region (less the outer bead's overlap) that no loop's band and no infill's reach covers,
   opened by the minimum feature size. A piece too thin for any loop is all gap. That is the same whether or
   not another island on the layer has loops, as Studio prints the board's 0.4 mm bar with Detect thin wall off.
4. **Each strip** is drawn down its centreline (`medialPaths`), each 0.1 mm step as wide as the room plus the
   bead overlap (`variableRuns`). The floor is the minimum feature size, not the minimum wall width: Studio's
   gap lines go down to 0.22.
5. An opening that takes nothing away keeps the outline as it was, so a part with no gap (the box, the
   cylinder, the clip) slices byte for byte as before.

| piece | Studio | NSO |
|---|---|---|
| 1.0 mm tube / bar | outer loop, gap 0.22 | outer loop, gap 0.24 |
| 1.2 mm tube, 1.2 mm L | outer loop, gap 0.42 | outer loop, gap 0.44 |
| 1.4 mm tube | outer loop, gap 0.62 (no inner loop) | the same, gap 0.64 |
| 2.0 mm L / bar | two loops, gap 0.42 between them | the same |
| 1.6 mm tube, 0.8 mm | loops, no gap | the same |

Gap infill over whole prints:
- walls tester: 7,472 against Studio's 7,482 (−0.1 %);
- thin board: 4,343 against 4,113 (+5.6 %).

`slicer:test` "Classic, measured":
- every piece Studio gap-fills has NSO's gap infill too, walls and gap within 3 % of Studio's plastic (worst
  1.4 % on the tester's 5, 1.1 % on the board's 42);
- 13 of the tester's 16 pieces are within 5 %, and 44 of the board's 50.

**What still differs is Detect thin wall's, not gap infill.**
- With it on (the walls tester), Studio lays a thin feature as one wall of its own thickness plus the bead
  overlap: the 0.2 mm tube 0.24, the 0.4 0.44, the 0.6 one 0.63 wall. NSO's thin wall is the bead's fixed
  0.42, and up to 1.05 beads (0.44) wide: the 0.2 tube is +73 %, and the 0.6 tube is laid as two loops,
  +31 %.
- With it off (the board), Studio lays a 0.4–0.6 mm bar as its outer loop narrowed to 0.38. NSO lays the 0.5
  and 0.6 at the loop's 0.42 (+9.6 %), and the 0.4 as one gap line (−53 %).

---

### The brim (supports-one-trunk, third round)

`brimType` ('none' by default; 'auto' | 'outer'), `brimWidthMm` 5, `brimObjectGapMm` 0.1, `brimLineWidthMm` (null: 1.25 x the nozzle,
Bambu's 0.5 first-layer line), `brimAutoRatio` 2, `brimSupportGapMm` 0.02. Read off the six heads of
`fixtures/supports/tree_slimsupports.gcode.3mf` (A1 mini, `brim_type = auto_brim`, `brim_width = 5`, `brim_object_gap = 0.1`): on the first
layer only, round the part's outer boundary, 10 loops of a 0.5 mm line at the stadium spacing 0.457, the first 0.1 mm off the wall
(centres 0.35 mm off the outline), the outermost 4.46 mm, printed outermost first and before everything else on the layer, as feature
`Brim` (G-code `; FEATURE: Brim`). Each loop is cut where it would come within half a line (+ 0.02 mm) of another object's first layer -
a support's pad - so the brim and the pad touch edge to edge (Bambu's: 0 - 0.05 mm) and never join; a run under 1 mm is dropped. Auto
brims a part that is tall for its foot (height over the root of the first layer's area at least 2: the stem of a chalice, a tower).
**A part on supports gets no auto brim** (the owner: "the box is unchecked" - Brim round the foot off is no brim): its brim is the
supports card's (Brim round the foot, a brim object of its own, below) or none. Bambu's supp_ref_v2 rings the trunks' feet in auto; NSO does not.
The brim is a tall thin part's added hold, the way the tree's pad is the support's: for these heads it is all that holds the stem
when the pad is a hand wider than the trunk. G-scope's Slice settings carry a **brim** select (auto / every part / off, auto at rest);
the print planner reads the project's own `brim_type` (`auto_brim` -> auto, `outer_only` / `outer_and_inner` -> outer, `no_brim` -> none),
`brim_width` and `brim_object_gap`. Gate: `npm run slicer:brim`. Not done: the inner brim of `outer_and_inner`, brim ears, a brim
shared between neighbouring parts (two brims may overlap each other; neither enters a pad or another part's first layer).

**A brim built with the supports** (the supports card, fourth round). `NSO_Slicer.brimFor(soup, over, wasm, avoid, zPlate)` returns the brim a part wants
(`brimWanted`: auto = tall for its foot, outer = every part) as ONE solid layer: the ring from `brimObjectGapMm` to `brimWidthMm` round the first layer's outer
boundary, less every `avoid` soup's first layer (the supports' pads, the other pieces) grown `brimSupportGapMm`, pieces under 1 mm2 dropped, extruded one
first layer thick from `zPlate` - `{ ok, needed, soup, polys, areaMm2, loops }`, `needed: false` where the part stands on a wide foot. An object of **role
'brim'** (with the part's `key` as its `hostKey`) is sliced as Brim and nothing else: its first layer's section, shrunk half a line and then a first-layer
spacing at a time (`brimLoops`; a ring 4.9 mm wide gives 5 + 5 loops, a ring cut by the pad 5 racetrack loops of the same length), feature `Brim`; no walls, infill or
supports typed on it, never a host; a part with a brim object of its own gets no `addBrims` brim.

### Supports on their own layer grid (`supportLayerMaxMm`)

Bambu's *independent support layer height* cuts supports on a grid of their own: z0 0.2, anchored at each sheet's top and the last layer, every stretch
split into equal steps of at most the limit (0.28 -> about 0.2755 over 14.6 mm of the Base; 0.2774 on the Oblique's stair), and where anchors lie
within one step of each other (a stair, a sloped top) the part's 0.2. `supportLayerMaxMm: 0.28` does the same here; the default 0 keeps every support
on the part's planes (byte for byte as before, pinned). Each support is sliced on its own `planes` (`supportGrid`), the tree, interface and
transition typing are done on those planes against the host's by height (`layersOverX`, `layersUnderX`), and `toGcode` merges the layers of all
objects by Z, a `; LAYER_HEIGHT:` per object where it differs. The print planner and other consumers of `res.planes` do not know the grid: G-scope's
Slice turns it on for a Dense sheet (`nsoSupport.sheetLayerMm`) only.
With it on, every sheet zone is typed by the part's nearness (the stair's way): interface while the part lies within the top support layer's reach (the gap + a layer, 0.4) + 2
of the support's own layers over it, transition within 2 more, cell by cell, so a slope's plate has the 3 + 2 across its ribbon (`hostEx`).

### The raft (`raftLayers`)

Bambu's raft is its own system between the plate and the first layer of everything on it - part, support or both - not a part of any support style
(the owner's circle slices, 1 - 10 layers; `fixtures/supports/raft_circle.gcode.3mf`, 8 layers under a 50 mm disc, and `supp_ref_raft.gcode.3mf`, 10
under the six heads' trees). Read off both and built as `raftPlan` / `addRaft`:

- **Layers**: N = `raft_layers`; the top ceil(N/2) are interface (`Support interface`), the rest base (`Support`) - 1: 1 interface, 2: 1 + 1, 3: 1 + 2,
  10: 5 + 5. The first at the first layer's height, every other 0.75 x the nozzle (0.2, 0.5, 0.8 ... 2.9 for 10).
- **The plate on it**: everything is lifted the raft's top + `raft_contact_distance` (0.1), and its first layer is an ordinary layer (2.3 + 0.1 + 0.16 =
  2.56 for the circle's 8, as Bambu). Each support's first layer gets a layer of its own under it that closes the 0.1 gap (Bambu's 3.0 under each
  trunk). No brim with a raft.
- **Region**: the first layer of everything, grown `raft_expansion` (1.5) under the top layer, 0.5 more under the others, 1.0 more again under the first
  (the circle: 1.5 / 2.0 / 2.9 - 3.4 past the disc).
- **Lines** (0.42): the first layer solid along Y; the base along X at `support_base_pattern_spacing` + a bead's spacing (2.5 -> 2.856, Bambu's own
  2.856); the interface at `support_interface_spacing` + a bead's spacing, along Y under supports (supp_ref: 0.45) and 45 / 135 in turn under a part
  alone (the circle: 0.886). Each layer one zig-zag joined along its edge.
- **Settings**: the Slice card and G-scope's Slice panel have *raft N layers* and *contact mm*; the .gcode.3mf records them as `raft_layers` /
  `raft_contact_distance`, and a profile's own raft keys are read (`nso-print-planner.js` engineOptions).

- **On the plate**: a slice with a raft hands its layers back (`raftToPlate`) and the plate is drawn as it prints - the bed (surface,
  grid, border, ticks; display only) lowered by the lift and the raft's layers between it and the pieces, base light green, interface dark
  (`app-print.js` showRaftView). The pieces do not move; the raft is no piece (never picked, sliced or exported) and goes when its slice is
  the plate's no more (checked once a second while drawn). With a raft the supports card builds no brim.

Not matched yet: under a tree, Bambu's first raft layer is about 0.9 mm *inside* the base layers where under the bare disc it is 1 mm outside; here it
is outside for both. Bambu's tree also prints its own Support through the raft's interface layers where the trunk stands; here the interface covers it.

### A free bridge's direction (`freeBridgeAngle`, 2026-11-14)

A bridge line holds only if both its ends rest on the layer below. NSO laid every bridge at the
layer's solid-infill angle (45 / 135), which is right over a hole with walls all round and wrong
over a slot that is open on its long sides: the owner's CR-TPU tower level has a roof 30 mm long
and 8 mm deep between two pillars, and at 45 degrees its bridge lines were 8 - 11 mm long with both
ends in the air. They printed as hanging loops. Studio's slice of the same level runs them 31 mm,
pillar to pillar.

For each piece of bridge over open air (`bottomOpen`, a layer above the first, no support object
under it):

- every 5 degrees is tried: the piece is filled with lines at that angle, and a line counts as
  held when a point 0.3, 0.8 or 1.5 mm past each of its ends is over the layer below
  (`BRIDGE_REACH_MM`: a bridge's fill ends inside the walls that stand on what holds it);
- of the directions that hold as much line as the best (within 2 %), the one with the shortest
  lines is taken;
- a piece the layer's own angle already holds whole (98 %) is left at it, so is one nothing holds
  (a cantilever), and so is one where the best direction is not 5 % better.

When no piece changes, the layer's bridge is filled in one call as before, so those slices are
byte for byte what they were. `o.bridgeAngleAuto === false` turns it off. A bridge over a support
object is still laid by the support rules (`bridgeAt`), and `bridge_angle` still wins over both.

The bridge paths over open air carry `free: true` (the ones over sparse infill do not): the print
planner's bridge temperature counts only those.

Pinned slices that changed: `hinge_knuckle_box` at 0.4 and `top_clip_x2_coupon` at both nozzles
(`slicer:test`). Held by `print:slice` 3c: a doorway's roof is laid 99 % along its 30 mm gap.


**Choosing among the angles that hold (2026-11-15).** The 5-degree tries were compared by the length
of their held lines, and the tie among those within 2 % broken by the mean line length. Both are
the scan's phase as much as the geometry - the same area is the same length of line at any angle,
give or take a line - and on the owner's tower the 2.4 x 9.6 mm slot over the cone (the top of the
round hole) was laid at 10 degrees: every line slanted, the first and last starting and ending in
mid-air, a build-up the owner traced to that layer. Now the tries are compared by the share of their
lines held at both ends, and among those within 2 % of the best the one with the piece's shortest
extent along the lines wins: the slot goes straight across, 0 degrees. Checked in `slicer:test`
("Bridges": a 2.4 mm slot open at both ends).

### A bridge reaches onto what holds it (`bridgeAnchorMm`, 2026-11-15)

An open-air bridge is the layer's solid minus the layer below, so its lines used to stop at the gap's
edge: on the owner's TPU tower roof 11 of 40 line ends lay on nothing and the rest on 0.05 mm, and the
roof's lines dropped into the window on two prints (210 and 215 C, 2026-11-14 and -15). Bambu Studio
carries the bridge on past the edge: on its slice of the same tower
(`fixtures/print-planner/a1mini-0.4/studio-generic-tpu-tower.gcode.3mf`, z 9.354, 19.304, 29.453,
39.403) every roof line has 0.65 to 2.2 mm of its last 3 mm over the layer below.

Each open-air piece wide enough to be a bridge (two lines across, so the slivers along a sloping wall
are left alone) now grows `bridgeAnchorMm` (1 mm) into the layer's fill that is not top surface,
solid or sparse, and that ground is laid as part of the bridge, in its direction; it is taken out of
the solid, internal-bridge and sparse fill. The direction is still chosen on the gap itself
(`freeBridgeAngle`). 1 mm puts NSO's roof line ends where Studio's are (left 71.5 / 83.0 against
Studio's 71.2-71.6 / 82.6-82.8, right 102.2 against 101.9) and gives every end 0.85 to 1.85 mm on
material. `bridgeAnchorMm: 0` is the old edge. Checked in `slicer:test` ("Bridges"): two posts under
a roof, every turn of the bridge at least 0.6 mm over a post.

### A bridge fills its gap wall to wall (`bridgeFitSpacing`, 2026-11-15)

The fill lines sit on a global grid, so across the owner's 8.1 mm roof gap the first bridge line fell
0.35 mm in from the region's edge and a strip about 0.25 mm wide was left open along the front wall -
in Studio's preview of NSO's file, a line missing. Bambu evens out a solid fill's spacing to the
width it fills (`adjust_solid_spacing`): its slice of the same tower lays the roof as 22 lines from
85.9 to 94.1, the outer two on the walls. An open-air bridge piece now gets its own spacing, its
width across the lines over the nearest whole number of spacings, with a line on each edge: the roof
is 21 lines, 85.96 to 94.04, 0.404 apart. Slivers along a sloping wall (narrower than two lines) and
the bridges over sparse infill keep the grid. `bridgeFitSpacing: false` is the grid. Checked in
`slicer:test` ("Bridges").

### A loop starts where it is held (`seamOffOverhang`, 2026-11-15)

A wall loop that an overhang cuts into pieces is still one loop, laid piece after piece. Its seam
fell on a corner of the owner's roof gap, so both back walls began with their 15.7 mm hanging run:
the first line laid into the air from a start that rested on nothing and was pulled along, and on
CR-TPU it went off the back edge (a bump the next layer printed over), where the front walls,
entered from the block beside the gap, held. Such a loop now begins on the held wall just before
the run - the piece before it is cut 3 mm (`SEAM_LEAD_IN_MM`) from its end and the loop starts
there - so the nozzle primes on the layer below, close to the old start, and comes into the run
already laying. Only a run that hangs from end to end moves the start: the first try turned any loop
that began on an overhang piece to its first held one, which moved the slanting lip face's start too
and put the CR-TPU prime and wipe on that face, and sent the roof's loops across the bridge to a
prime at the gap's far corner (the owner's next print: squirts off the lip, a leak on the roof).
`seamOffOverhang: false` is the seam where it fell.
Checked in `slicer:test` ("Bridges").

### No crumbs (`shortFillMm`, 2026-11-15)

Every fill piece is its own travel, prime and retraction. At a corner where the fill meets a wall
at a slant the zigzag leaves pieces of a fraction of a millimetre: the owner's CR-TPU tower level had
62 primes that laid less than 1.5 mm, among them 0.03 mm and 0.31 mm of solid infill at the tip of the
roof, each with the whole 1.5 mm prime pushed out and pulled back on the spot - and whole lines hung
off that tip. `shortFillMm` drops an open fill piece (sparse, solid, top, bottom, bridge) shorter than
it; walls and closed loops always stay. It is 0 by default - Studio lays every piece, and the
Studio-matched fixtures keep them - and a filament asks for it (`FILAMENTS[id].slicer`; CR-TPU: 1 mm,
which left that level 40 primes fewer). Checked in `slicer:test` ("No crumbs").

### A wall over a gap (`spanPieces`, `path.span`, 2026-11-14)

An Overhang wall is a wall whose whole width hangs. Bambu prints it two ways. Measured on the
owner's Studio slice of the CR-TPU tower, every Overhang wall move against the nearest line of the
layer below:

| Studio's speed | moves | how far from the layer below |
| --- | --- | --- |
| 10 mm/s (`overhang_4_4_speed`) | 213, 507 mm | 0.42 - 0.5 mm (never over 0.74): it hugs the layer below |
| 39.5 mm/s (the bridge's, at the flow limit) | 91, 676 mm | up to 8.5 mm: the walls of a roof, 29 mm in one move |

Studio's PLA slice of the A1 mini coupon says the same: its Overhang wall tops out at
`bridge_speed` (F3000). NSO printed every Overhang wall at 10 mm/s, in a move every 0.2 mm, and over
a gap a soft filament laid that slowly hangs - the first line of the owner's roof.

So a hanging piece is cut where it is a line width or more from the layer below on both sides.
Those runs (2 mm or longer, `overhangSpanMinMm`) carry `span: true`, with the points on a straight
line dropped, and the planner prints them at the bridge's speed and acceleration, exempt from the
layer-time slowdown as a bridge is. What hugs the layer below stays at `overhang_4_4_speed`. On the
tower NSO now has 577 mm at 10 mm/s and 623 mm at the bridge's speed, against Studio's 507 and 676.

Pinned slices that changed: `hinge_knuckle_box` 0.4, `top_clip_x2` and `top_clip_x2_coupon` at both
nozzles. Held by `print:slice` 3c (the doorway's four wall spans, each one 30 mm move) and
`print:planner` (an Overhang wall is at one speed or the other).


### One island, then the next

A layer's walls are built a depth at a time and its fill after them, so a layer of two islands used
to run inner wall, inner wall, outer wall, outer wall, fill, fill: five crossings of the gap between
them every layer, each one a retraction and a chance of a string. The owner's TPU string test
(two 5 mm cones 10 mm apart, 2026-11-14) strung from where the layers get small, and nozzle
temperature (225, 235, 245), no Z hop and a longer retraction did not move it.

Bambu Studio finishes an island - its walls, then its fill - and goes to the next (its Generic TPU
slice of the temperature tower, `fixtures/print-planner/a1mini-0.4/studio-generic-tpu-tower.gcode.3mf`,
any layer of several islands). `islandOrder` (`nso_slicer.js`) does the same after a part's layers
are built: the paths are filed by the island of the layer's section they lie in, keep their order
inside it, and the islands follow nearest first, starting from the one nearest where the layer
below ended. The cones went from 74 crossings to 20, one a layer.

- A part only: a support's layers keep their own order.
- A layer of one island is not touched, so a part that is one piece at every height slices byte for
  byte as before.
- `islandOrder: false` is the order by depth, for comparing.
- Checked in `slicer:test` ("Islands"): two posts, one move across a layer, the same paths.

### A bridge's strand, by its kind (the planner's `beadOf`)

Every Studio slice in the repo (`thick_bridges = 0`) writes a bridge over open air as a line of
the layer's own height, 0.40 - 0.43 wide; only the bridge over sparse infill is the round strand of
the nozzle's diameter (0.4 x 0.4). NSO laid every bridge as the round one: 1.6 times the plastic
over a gap, and at a volumetric limit a slower one (25.5 against 39.3 mm/s for CR-TPU). The planner
now reads `thick_bridges` (default off) for a bridge with `path.free` and
`thick_internal_bridges` (default on) for the rest.

## 7. Scope and complexity, as found

- **The real work was measurement.** The textbook core is the smaller part.
  Being *trustworthy* took the reconstruction and the black-box fits in §3. Each one was a place the first pass disagreed with Bambu and the
  G-code said why.
- **Bambu's shell logic is not linear.** Its behaviour over bridges (finding 2)
  is the largest remaining gap. More real slices with their source meshes
  would settle it, and would settle the three fitted rules too. **The single
  most useful input now is a few real `.gcode.3mf` files sliced from STLs that
  are in this repo.**
- **Found in passing, not fixed here:** `parseGcode` stamps `layers[i].z` from
  the *previous* layer's `; Z_HEIGHT` tag, because the tag comes after
  `; CHANGE_LAYER`. Every move's own `z` is right; only the layer record lags
  by one.

## 8. Checks

| step | what | time |
|---|---|---|
| `slicer:test` | 63 checks: sections equal manifold's own `Manifold.slice` on 6 repo meshes (worst rel 1.3e-9); orientation; open and inside-out meshes; wall offsets and counts; grid pitch and angles; density scaling; shells; overhang on cones either side of 30° / 45°, a mushroom (area exact to the step), model vs plate; G-code round trip; conflicts; constants; thin walls (a strip, a ring, a loop with its serpentine, a fin on a block, the 1.05-bead threshold, who has it on) and the repo meshes' G-code pinned byte for byte, flag off and on | ~8 s |
| `slicer:bambu` | §5 above: 58 checks, 8 findings | ~90 s |
| `gcode:gscope-slice` | 45 checks, real clicks, screenshots in `tools/gscope-slice-out/` | ~10 s |
| `slicer:supports` | 26 checks on the clip coupon and its 2 card-default supports: every support line Support / transition / interface, interface exactly the top 2 layers' moves and transition the 2 below, the three Features rows, each clip's overhang credited to the support under it (uncovered 0 under the sheet), the readout's words, byte-identical G-code without supports | ~2 s |
| `gcode:gscope-slice-view` | 50 checks: Normal -> Slice view -> Normal twice, the one All features list and its toggles, settings persisted, the whole-part state restored exactly | ~15 s |

### Exact reach in the depth typing

`typeSupports` (own grid, `supportLayerMaxMm` > 0) asks how near the part is over each support layer's top. The part's layers answered in 0.2 mm steps, so on a slope the interface/transition edge moved in jumps against a 0.275 grid. `hostExCs` now keeps the part's layers whose middle is within the reach and adds the part cut at exactly top + reach (`makeP`'s `exactAt`, one cut pass per host and support). Plate score moves a little (foot IoU +0.01 to +0.02 on Circular, Negative Sphere2, Oblique).

What the score still shows on the Oblique ribbon (supp_ref): the generated slab is steady layer to layer (25 mm2), as Bambu's footprint is (26); what alternates is which lines of the slab are typed transition (a 0.7 mm strip holds one line or none depending on the phase of the loops). Bambu's plate is ~0.4 mm longer/wider than ours (growing the region plate uniformly by 0.3 - 0.5 mm was tried and scored worse on every piece, so it is not one uniform margin). The trunks under the plate are Bambu's merged wide ones against our thin columns (tree len 0.33 - 0.75).

### The plate laid by its regions (own grid)

Typing one fill by position left the transition strip of a sloped plate one line or none by the phase of the fill's lines (Oblique: 3 to 28 mm of transition a layer against Bambu's steady 23). On a support's own grid the plate is now laid as Bambu lays it (checked on supp_ref's Oblique, z 10.0: a transition loop, an interface loop and the interface zig-zag): the interface region (the part within the interface layers over the cell) and the transition region (within the transition layers over that) each get their loop on the slab's edge, the support's own wall run that lay in them is dropped (the loop replaces it), and the zig-zag fills the interface and the transition wherever it is wider than a line; a narrow transition strip is its loop alone. Foot IoU: Oblique 0.66 -> 0.71, Sphere 0.68 -> 0.78, Circular 0.64 -> 0.67, Negative Sphere 0.69 -> 0.73; Negative Sphere2 0.69 -> 0.62 (its plate is three crescents where Bambu's is one big C round the hole: the footprint is the generator's, not this).

Note on the fill's width test: the zig-zag fills a transition region only where it is wider than 2.4 line widths (the region opened by 1.2 line widths); at 0.6 the strip of the Oblique's ramp was filled too and the transition ran 32 - 42 mm a layer against Bambu's 23 (seen in a real export, 644 vs 468 mm), at 1.2 it is 21 - 23 a layer. Judge a change to this on the per-layer lengths of the real export, not on the score's totals alone.

### Time: the exact cuts are welded once (2026-11-10)

Generate ends with the plate's slice (acdd25e), so the slicer's time is Generate's. On supp_ref_2x (one piece, 10 supports) the slice was 70 of
Generate's 83 s, and half of it was `indexSoup`: `exactAt` (the support typing's cut of the part at heights of its own: `prepExact`, `cavSection` /
`holeAtZ`) called `sliceMesh`, which welded the whole part again on every call, and every support asked the part for the same heights again.
Now `makeP` welds an object once (`prepSoup`: the welded mesh and each triangle's z range) for its layers and every exact cut, and `exactAt`
keeps each section by its height (the same float), so a height ten supports ask is cut and closed once. Same bytes: the plate's .gcode.3mf
from the page and `support:gate --rule column --json` are identical before and after.

| headless Chromium, GENERATE pressed to idle | before | after |
|---|---|---|
| supp_ref (6 pieces) | 31 s | 25 s |
| supp_ref_2x (1 piece) | 83 s (slice 70 s) | 42 s (slice 31 s) |

What is left in the 2x slice: the exact sections' closing offsets and `unionAll` in the typing (manifold, about 18 s), and the layers themselves.

**Second round (the typing).** The slice of the page's own Generate job (captured from the worker, replayed in node, the G-code compared byte for byte):
- `geometry()`'s operations are kept by their inputs: a section is never changed once made, so `unionAll`, `union`, `offset`, `diff`, `inter`
  and `dropSmall` asked again of the same sections (by identity) and the same numbers return the first answer. The typing asks the host's layers
  the same unions and cuts for every support layer and every support (the column rule's window of host layers, `dropSmall` of each, the
  overhang of each layer, per support). Cleared by `free()`.
- `prepExact` no longer cuts all six reaches of every layer up front: a height is cut when it is first read (1,670 cuts -> 486 on the 2x).
- `topUnder` makes its `cover` (the next layer's closed, filled footprint) only when the layer reaches under the host at all.
- `indexSoup`: the weld grid is an open-addressed table on the cells' integer coordinates, not a Map of string keys (10 - 20 x; same V and T,
  checked on every object of the 2x job).
- `splitOverhang` tests its points against the layer below through `insideIndex` (edges filed by horizontal bands; every answer is `inside`'s).

| the plate's slice, node replay of the page's job | before | after |
|---|---|---|
| supp_ref (sheet typing) | 7.7 s | 4.4 s |
| supp_ref_2x (sheet typing) | 30.3 s | 14.7 s |
| supp_ref_2x (column rule) | 38.4 s | 15.1 s (`columnRule` 15.4 -> 4.0 s) |

Headless Chromium, GENERATE to idle: supp_ref 25 -> 18 s, supp_ref_2x 42 -> 26 s, supp_ref_2x with the column rule 41 -> 31 s. The G-code is
the same bytes in all three; `support:gate` and `support:gate --rule column` print the same JSON. What remains of the slice is mostly the
layers themselves (walls, infill, the sections of every object: `buildLayers` and `makeP`, about 9 s of the 2x).

**Third round (the build, before the slice).** A probe `leg(a, b, 0, 0, 0, 0)` - a bare line, no section, no clearance - built its eight
rails at radius 0: the axis itself, cast again eight times to the same answer (and, on a miss, the inside test nine times). The horns' wall
probes and `hornUnderMap` (18 maps of 101 x 101 columns, up to 12 casts each, on the 2x) are made of them. `leg` now answers a bare line from
the axis alone: the same numbers. supp_ref_2x with the column rule, the build's own time in the page 13.1 -> 8.4 s, GENERATE 31.7 -> 25.5 s;
the plate's G-code the same bytes on all three plates, both gates the same JSON. Looked for and not repeated work: the 11 crowns' meshes
(`blobSoup`) are 11 different bodies, `leg` asked the same question twice is 0.3 s of 1.8, and the thickness probes are built once a mesh.


### Aligned seams (`seamAligned`, 2026-11-23)

Every loop has a seam: where it starts, the seam gap where it ends, the wipe and the next prime
beside it. NSO began each loop where its polygon happened to begin; on the owner's half-size Gulf
logo a gap-infill ring between the rim's two walls began half way down the rim's smooth right side,
and printed there as a break with a grey fleck in the white. Studio (`seam_position = aligned`)
began the same loops in the concave corner where the rim meets the white band.

`placeSeam` scores each vertex by the loop's turn round it, taken about a millimetre either side
(so a curve of many short edges is one gentle turn): a concave corner is best, a sharp convex one
next, a straight or gently curving stretch worst (Studio's `compute_angle_penalty`). It adds 0.02 per
mm from the nearest seam on the layer below (to 10 mm), so a loop with no corner keeps its seam
where the one below was. A gap line whose ends meet is a ring and begins the same way, beside the
walls' seams. The box's seam stays on one corner, the cylinder's in one line, all the way up.

### Seam position, away from overhangs, holes (`seamPosition`, `seamAwayFromOverhang`, path.hole, 2026-12-02)

`placeSeam` takes Studio's `seam_position`: `aligned` as above; `nearest` scores corners the same way but by the distance to the last loop's
start on this layer, not the seams below (the nozzle is near there); `back` takes the most hidden corner among the vertices within a line width
of the loop's highest Y; `random` a vertex picked by a hash of the layer and the loop, so it moves every layer. With
`seam_placement_away_from_overhangs` a vertex the layer below does not hold scores 10 worse (any held one wins; random tries again). Every part
wall loop round a hole is marked `path.hole` (`loopIsHole`: a point just inside its own ring is not in its material) for the scarf joint's
Contour / Contour and hole.

**Embedded seam headroom** (`seamEmbeddedHeadroomMm`, Studio's `seam_embedded_headroom`: "when a seam can be hidden inside the print (e.g. at
the joint of two materials), prefer the seam position that leaves at least this much hidden wall in the printing direction before the wall
becomes visible"). Only a colour's region of a painted piece (`P.Sfull`) has walls inside the piece: a point of its outer wall is hidden when
it is more than 1.5 outer line widths inside the whole piece's outline. When the loop has any vertex from which the next `headroom` mm (sampled
every 0.25 mm) is all hidden, only those may take the seam (scored as usual among them); else the seam is placed as without it. On the owner's
Gulf logo (P1S, three filaments): 9 of its 51 colour outer walls have 10 mm of hidden joint, and at 10 all 9 begin there (at 0, 7 did).

### A top face stops as little as it can (`topRuns`, path.glide, 2026-11-23) - a Rectilinear top

Every place a top run stops is a retraction, a wipe, a lift and a prime on the finished face - a
mark. The layer's top was filled as one lot, the nearest free line next, so the nozzle came into a
letter part way along its lines, swept to one end and came back for the rest: on the owner's Gulf
logo the l (a rectangle) took two runs, the f five, the top layer stopped 40 times (Studio's: 28),
and each stop left a curl where the wipe folded over a corner's short strokes. Ending each run on a
long line instead only moved the wipe into the middle of the letter: a scar across it (the next print).

Now each piece of the top is filled on its own, nearest piece next, begun at whichever of its two
outermost lines is nearer: a plain shape is one zig-zag. A concave piece that still takes several
runs goes from one to the next inside itself without a stop (path.glide: a move under 15 mm whose
line crosses no edge of the piece, at the layer's height, nothing retracted - Studio's top goes
line to line the same way). The one stop left on a piece wipes back along its last stroke only
(the planner's `wipePath(..., oneStroke)`), the rest of the retraction taken standing. The logo's
top layer: 14 stops.

### A connector may not cut across the outline (`crossesOutline`, 2026-11-23)

Fill lines were joined by a straight connector when its midpoint lay inside the fill; an 18 mm
sparse connector on the logo jumped the G's open counter and stayed bare on the top. A connector
that crosses the fill's outline is now a travel.


### Monotonic and Monotonic line (`monotonicRuns`, 2026-11-24)

Bambu's profiles lay the top in **Monotonic line** and the bottom in **Monotonic**; NSO drew both as its rectilinear until the owner asked
for a closer look (they are Studio's `FillMonotonicLineWGapFill` and `FillMonotonic`, FillRectilinear.cpp, 02.09.01.70 - not a reordering
of rectilinear). Measured on the owner's Studio slices (the Gulf logo's top layer, the PETG Supporttest, the overhang arc):

| | Studio's Monotonic line | NSO's rectilinear top before |
|---|---|---|
| the lines | in one sweep across each piece, each beside the last (monotonic regions, laid in order) | nearest line next: two sweeps can meet |
| line to line | a step, nothing laid (`G1 X Y` at the line's speed, no retraction, within 3 line widths: `extrusion_entities_append_paths_with_wipe`) | a connector laid along the wall |
| where a line ends | 0.207 from the outer wall's centre: the area with no wall overlap (half the wall's spacing in), less 0.05 of its own spacing | 0.320 (0.85 x the wall's spacing) |
| the line | the top's own width (`top_surface_line_width` 0.42: spacing 0.377) | the sparse infill's 0.45 |
| the grid | half a spacing off the G-code's own origin (every Studio top measured; the P1S's extruder offset counts) | NSO's frame, phase 0 |
| a scan line | laid only where it crosses the piece shrunk by a further 0.45 spacing (`ExPolygonWithOffset`'s inner contour) | every crossing |
| the gaps | what the lines leave, 0.2 - 2 spacings wide, filled down their middles and woven into the lines (`plan_monotonic_route`) | none |

**Monotonic** is the same sweep with each region's lines joined into one zig-zag, the connector laid; from one region to the next is a
step when it stays inside the piece (Studio joins them round the outline).

Against Studio's slice of the Gulf logo (`print-slice-check` 5e): the top layer's top surface 8364 mm (Studio's 8366), its first line
(168.299, 105.639) -> (167.644, 104.985) where Studio's is (168.3, 105.66) -> (167.62, 104.98), the lines 0.013 mm off Studio's grid; the
1.2 layer 18347 mm (18356) with 10 stops (9); the first layer 35762 mm (35614) with 2 stops (2). On the top layer NSO stops 43 times on the top
and 33 in its gap fill, Studio 28 and 74. Not matched yet: Studio chains its regions with an ant-colony search (`chain_monotonic_regions`)
where NSO takes the nearest region whose neighbours are down; and the 0.6 layer's split between top and solid differs (15827 / 23115 mm
against Studio's 18762 / 19378 - the top detection, not the pattern).

The engine also takes each feature's own line width now (`topWidthMm`, `solidWidthMm`, `firstLayerWidthMm`, `firstLayerInfillWidthMm`;
null: as before) and the surfaces' densities (`topDensity`, `bottomDensity`: the lines spacing / density apart).

## Ensure vertical shell thickness (2026-12-03)

Studio's `ensure_vertical_shell_thickness` (on in every Bambu process; `none` turns it off, read by `engineOptions` as `ensureVerticalShell`).
The owner's PETG cooling steps tore along every step's back edge: on the first step's top layer the slicer left the band the second step's
walls would stand on as sparse infill (15 %), so those walls - and the top's edge beside them - were laid on almost nothing. Now, for the top
shell's layers under it, the band a wall of a layer above fills (outer wall plus the inner ones: `wallBandOf`) is solid where it would be
sparse - only where that wall starts well inside the layer (deeper than twice the wall band from its outline). A slope's walls step in a
fraction of a band a layer; making the band under them solid thickened slopes beyond Studio's (a painted P1S model's tower lengths +15 %).
Held by `print:calibrate` 6 (the cooling steps' band is solid infill) and the pinned slices of `slicer:test` (the sphere's cap, the torus's top
and the coupon's ledge changed; the box, cylinder, tube, hinge and clips did not).

## Wave overhangs (`waveOverhangs`, `waveZoneOf` / `wavePaths`, 2026-12-03)

The owner asked for Studio's **Use wave overhangs** (the WaveOverhangs project's `wave_overhangs`,
waveoverhangs.com, which follows Arc Overhangs): an overhang straight out over air printed with no
support under it. NSO's version is its own, written from the idea, not ported (the fork is AGPL):

- **Which air.** On a part's layer, the air is its section less the layer below. A piece of it is
  grown as waves when it is at least `WAVE_MIN_LINES` (2) lines wide (narrower is a sloping wall's
  sliver: the overhang walls have it), touches the layer below (else there is nothing to grow from),
  and is not a bridge: scan lines every 15 degrees, a line held when both ends land on the layer
  below (`BRIDGE_REACH_MM`); if no direction holds `WAVE_BRIDGE_HOLD` (half) of its lines, it is a
  cantilever. A doorway's roof stays a bridge, its layer the same with the row on as off.
- **The walls stop at the held edge.** That layer's walls and fill are made for the section less the
  wave zone, so no wall hangs over the air; the walls along the cut lie on the layer below and anchor
  the first front.
- **The fronts.** Front k is the outline of the layer below grown by `WAVE_FIRST` (0.35) of a line plus
  k spacings, clipped to the zone (bead centres half a line in from the part's outline): parallel to a
  straight edge, rings round a column. Each is laid alongside the last, held at its side, never between
  two ends; the nearest end first, so the nozzle zig-zags front to front. Then the part's own outline
  round the zone is traced, over the fronts' ends. All are `Overhang wall` with `path.wave`: the
  planner's overhang 4/4 speed (Bambu's 10 mm/s) and the overhang fan.
- **The layers over it.** The zone is in the layer's section for the layers above, so they stand on it
  as on a bridge, and the bottom shell counts from it (solid infill over the waves, not sparse).
- `L.overhangCs` leaves the zone out, so the supports card does not ask for support under it.

- **The strand: the Unlayered Slicer's.** The owner's file from the Unlayered Slicer (0.1.10, an Orca
  fork; `Support_Test_Model_0.20mm_50_PLA`, 2026-12-03) lays the same fronts - offsets of the held layer,
  clipped, each its own run, its outline traced - but as a heavy strand: 0.35 mm apart, 0.15 mm³ a mm
  (twice a 0.42 line at 0.2), at 2 mm/s, the fan at 100 %. NSO takes its keys and defaults
  (`wave_overhang_line_spacing`, `wave_overhang_flow_mm3_per_mm`, `wave_overhang_print_speed`,
  `wave_overhang_fan_speed`, rows under Quality > Overhangs) and its `wave_overhangs_instead_of_bridges`
  (a roof held at both ends grown as waves too). The planner lays a `path.wave` at its own area and
  speed (no slowing for the layer's time - it is slow already) under its own fan.

- **The floor layers** (`waveFloorPaths`; Unlayered's `wave_overhang_floor_layers` 2, `_print_speed`,
  `_perimeter_speed`, `_fan_speed`). The owner's PETG reach ladder (0.3 spacing, 2026-12-03) curled up,
  every plate, the 10 mm one too: the layer over the waves laid its border, then its solid infill from
  the TIP back to the post, and the tip, laid and set first, lifted as the rest shrank down against it.
  Over waves, for the floor layers, a fill piece now starts at its end nearest the held edge and the
  pieces go out from it, the way the waves did - the free tip laid last; and the floor's fill and walls
  can be slowed and its fan set (rows Floor layers, Floor speed, Floor wall speed, Floor fan; 0 / -1
  the profile's). First print with it (the owner, 2026-12-04, JAYO PETG Clear, freshly calibrated, A1 mini): `wave_reach_10` alone, flat
  off the post side-on, no curl at the tip, a clean edge - where the red PETG ladder's 10 mm plate had
  curled before it. (That ladder's 10 mm piece had also stood 0.1 mm up - placeModelMovable, fixed - and
  popped off at the first floor wall.) The owner still saw a faint bow - the lip's corners up a hair - as
  the first floor layer went down: its file had the floor fill at 20 mm/s, outward, but the floor WALLS
  at the profile's 120-130 mm/s, round the lip before any fill. Floor wall speed 20, all else the same:
  flat all the way through (2026-12-04). So on PETG: Floor speed 20 and Floor wall speed 20 (both 0 -
  the profile's - by default, as Unlayered); to be made NSO's default once the 20-40 mm plates agree.
  `wave_reach_20`, the same settings: flat, a success - but its far back corner "springboarded" on the
  first floor layers (bouncy under the nozzle, flattened as the fill went on). One wave layer is a thin
  sheet; on the A1 mini the bed itself is what moves in Y, at the profile's full acceleration, between
  the slow floor moves. Next if 30 mm bounces more: the floor layers' acceleration lowered (a row), or
  the plate pointed along X so the bed's travel does not swing it.

- **The wave temperature** (`waveTemp`; Unlayered's `wave_overhang_nozzle_temp`, 0 off; row Wave temp). The
  owner's JAYO PETG `wave_reach_30` (A1 mini, 2026-12-04: spacing 0.3, flow 0.13, wave fan 60, floor 20/20,
  fan 40, brim): it finished, its underside the smoothest yet - but the one-strand wave sheet cupped up
  toward its free end while it was being laid (photos, video), the floor layers pressed it down under the
  nozzle and it sprang back, and the finished lip still bows up to the tip. The nozzle at 240 C crawling
  at 2 mm/s over the strands it has just laid keeps their tops hot: they set last and shrink last. The
  layers holding waves now print at their own nozzle temperature, an M104 a layer early and back the
  layer after (no stop, as the bridge temperature). Next print: Wave temp 220-225 on PETG.

One layer of waves per overhang: the layers above stand on it. Checked in `print:slice` (a T: 10 mm
straight out each side; the doorway).

**First print (the owner, 2026-12-03, P1S, PLA):** an L - a thick post with a flat plate straight out
from its top, about as far again as the post is wide, brim on, supports off, the Unlayered defaults
(0.35 / 0.15 / 2 mm/s / 100 %). The plate grew out flat and square from the post, no visible droop
side-on; the only strays were the P1S's own start-of-line strings (its nozzle not cleaning itself, a
separate fault). The owner: "This is an insane discovery." The underside: even rows of strands, "almost
equal or better than with supports on". It held to about 32.5 mm out; there the outer few mm - a band of
strands several layers deep - came away whole, along a front (the fronts join only side to side, so a
crack runs along one), after the tip had sagged a little and the layers over it were laid out of reach
of it. Next: `models/wave-reach` (10-40 mm, a short post) to find the reach; then spacing 0.3 and slower
layers over the waves (Unlayered's `wave_overhang_floor_*`). Still to measure: caliper the plate at the
root and the tip (a sag shows as a thicker tip), the underside's finish, and a round post (curved fronts).

## Nonplanar layers (`nonplanarLayers`, `nonplanarPrep`, 2026-12-04)

The Unlayered Slicer's `nonplanar_layers`, built into NSO so it can be tested on Bambu printers without LAN mode (the owner's P1S, PLA).

- **Where.** The part's top is mapped from above on a grid (0.25 mm cells): each cell's highest upward face and its slope. A connected
  stretch no steeper than `nonplanar_max_angle` (12°), with some slope in it (over 0.5° somewhere: a flat top stays flat) and rising no
  more than `nonplanar_max_height` (5 mm), is a curved top. Its outline is clipped to the part's.
- **The flat layers under it** stop K layers under the surface: in the curved region, each layer is cut back to the part's section K
  layers higher (K = `nonplanar_layer_count`, 0: the top shell layers). What is under them is sparse, as on Unlayered's slice.
- **The curved layers** are the region sliced as a stack of K flat layers (all solid, the top one a top surface, walls as any layer),
  then each line split every 0.8 mm and laid at the surface's height there less one layer for each layer under the top - the surface
  height raycast on the mesh itself. They print after the flat layers under them: each is placed in the print at its highest point.
- **Printing them (the planner).** Each curved line is no faster than `nonplanar_print_speed` (NSO's, 60 mm/s) nor than lets Z keep to
  60 % of `machine_max_speed_z` (20 on the P1S and A1 mini: 12 mm/s) on its steepest stretch; its filament is by its length along the
  surface. Off a curved line the head retracts where it ends (no wipe: a wipe back along it runs into the slope) and lifts - over the
  layer's highest point, or to a curved line close by only as high as the surface between can reach (the higher end plus the maximum
  slope over half the way, plus 0.2) - then travels and plunges straight down to the next line's start.
- **Unlayered's own slice of the dome** (the owner's `nonplanar_dome_PLA` file, 0.12 layers): 5 curved layers, walls, internal solid
  and top surface, the planar layers under them sparse - the same as NSO's. It printed them at the profile's speeds (solid infill 350
  mm/s), asking Z for about 70 mm/s; the P1S's Z limit is 20.
- **Laid uphill (2026-12-04).** A curved fill line laid beside a higher one has the nozzle's flat face ride over that line's top and
  smear it (11° at 0.4 mm apart: 0.08 mm). The owner's NSO domes were rough exactly where each layer's monotonic sweep ran down the slope
  to the rim (front left on the plate, where layers 34, 36 and 38 ended). The fill is now cut into its straight strokes and laid from the
  low side up to the highest stroke, then from the far side up to it; walls go outer first. Points riding over a higher neighbour went from
  about 950 a layer to 2. Steps between strokes go at the higher end's height.
- **The first curved layer's plastic** follows its real gap to the flat layers (0.4 - 2x), the flat layers stopping on their own grid.

## Ironing (`ironingType`, IRONING, 2026-12-04)

Studio's `ironing_type` (no ironing / top / topmost / solid), `ironing_pattern` (zig-zag / concentric), `ironing_flow` (% of a line of the
layer's height at the ironing spacing), `ironing_spacing`, `ironing_inset`, `ironing_speed`, and Orca's `ironing_angle` (from the top's own
lines; -1: the profile's `ironing_direction`, Studio's 45°) and `ironing_angle_fixed` (the angle from the plate's X axis). After a layer's fill,
the ironed area (shrunk by the inset) is covered again in close lines - feature `Ironing`. On a part with nonplanar layers the curved top's
ironing is cut the same way and laid on the surface last, so a dome is ironed along its curve.

## Spiral vase (`spiralMode`, 2026-12-16)

Studio's `spiral_mode` (the Print card's **Vase mode**). `sliceObjects` forces one wall, no sparse infill and no top
(`wallLoops 1`, `sparseDensity 0`, `topShellLayers 0`), then, after every part's layers are built, a pass over each
part (not a painted one, not a support or brim) replaces every layer above its bottom shells (at least one) whose
section has a single outside outline by one closed path - its holes ignored (2026-12-17: a tube's bore, a modelled cup's
inside are not walls of the vase, so an open-ended tube spirals) -: that outline, filled, offset in by half the outer wall's width,
`{ feature: 'Outer wall', spiral: true, spiralFirst }`, turned the way the part's own outer walls turn. Its start
(`ringFrom`) is the point nearest where the loop below started, put into the ring between two of its points when it
falls there, so the line runs straight on; the first loop starts at the seam the layer's own outer wall had. A layer
with more than one outside outline keeps its ordinary paths and the next spiral loop is a `spiralFirst` again. The
result's object carries `spiralLayers`.

The planner (`layerItems`): a spiral path gets no seam gap and no scarf; its `dz` runs from `-h` at the start to `0`
at the end by distance along the loop, so Z climbs from the layer below's height to its own. A `spiralFirst` loop sits
on a flat layer: its flow (`ef`) grows from 0 to 1 with the gap under it. In `plan`, a layer whose only path is a
spiral loop that is not the first (`vaseOn`) is run on from the layer before: that layer's last path does not
retract or wipe, and the layer change has no z hop, no travel (or a step along the wall) and no timelapse hook.
`stats.vase.layers` counts them.

## Fuzzy skin (`fuzzySkin`, `fuzzySkinPass`, 2026-12-17)

Studio's Fuzzy skin keys, its classic displacement (PrusaSlicer's `fuzzy_polygon`): `fuzzy_skin` (none / external / all / allwalls),
`fuzzy_skin_thickness`, `fuzzy_skin_point_distance` and `fuzzy_skin_first_layer`. These are read by `engineOptions` and turned into the slicer
options `fuzzySkin`, `fuzzySkinThicknessMm`, `fuzzySkinPointDistMm` and `fuzzySkinFirstLayer`. Its noise types (2026-12-18) too:
`fuzzy_skin_noise_type` (classic / perlin / billow / ridgedmulti / voronoi), `fuzzy_skin_scale`, `fuzzy_skin_octaves` and
`fuzzy_skin_persistence` -> `fuzzySkinNoise`, `fuzzySkinScale`, `fuzzySkinOctaves`, `fuzzySkinPersistence`. Studio's `fuzzy_skin_mode`
(displacement / extrusion / combined) is not built: displacement only.

- The noise types (`fuzzyNoise`): Classic pushes each point by a random amount. The others read a noise field at the point's x, y and the
  layer's z, so neighbouring points and layers are pushed alike and the wall shows a texture: libnoise's modules as Studio builds them -
  frequency 1 / scale, each octave twice the frequency and `persistence` times the amplitude. Perlin sums the octaves' gradient noise;
  Billow folds each (2 |n| - 1); Ridged is libnoise's ridged multifractal (1 - |n| squared, each octave weighted by the last); Voronoi cuts
  space into cells round jittered seeds, each cell one height. The noise is held to -1 ... 1 and times the thickness.
- A pass after the layers (and after the vase's spiral) redraws a part's walls. The new points are a random 3/4 to 5/4 of the point distance
  apart along the old line, and each is pushed off it, square to the line, by a random amount up to the thickness either way. The loop keeps
  its first point, so the seam stays where it was placed.
- Which walls: `external` is the outer wall round the outside (not a hole's); `all` adds the holes' outer walls; `allwalls` adds every
  inner wall too. A hanging wall (Overhang wall), a thin wall, an Arachne variable-width line and a vase's spiral are left smooth. The first
  layer is left smooth unless `fuzzySkinFirstLayer` is set.
- Each part reads its own options (`P.partOver`): the Print card's Object scope can set fuzzy skin for one part, and Calibrate's fuzzy card
  gives each swatch its own.
- The randomness is seeded by the part, the layer and the path, so the same plate always slices to the same file.
