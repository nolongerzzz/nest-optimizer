# Print planner: NSO writes Bambu's dialect

Module: `nso-print-planner.js` (`NSOPrintPlanner.plan`, `toGcode3mf`, `settingsFrom`, `engineOptions`, `thaw`, `estimateLines`)
Frozen blocks: `fixtures/print-planner/<printer>/frozen.json`, made by `tools/print-planner/freeze.js`
Gate: `npm run print:planner` (`tools/print-planner/planner-check.js`)
References: `fixtures/supports/top_clip_x2_supports.gcode.3mf`, `simple_overhang_bambu.gcode.3mf` (A1 mini 0.4), `simple_overhang_p1s.gcode.3mf` (P1S 0.4) - the owner's Studio 02.08.02.61 slices

## Goal

A `.gcode.3mf` that Bambu Studio opens as a project and sends to the printer
**without slicing it again**. The planner and the packager are engine: no G-scope
file loads them. The one door to them is the left bar's Slice card
(`app-print.js`, below). `nso_slicer.js`'s `toGcode()` is unchanged - it is
G-scope's own text (a toolpath to read), not a file to print.

```
sliceObjects()  ->  plan()  ->  gcode  ->  toGcode3mf()  ->  .gcode.3mf
 (shared engine)   template + NSO cooling   nso-gcode3mf-write.js (#270)
```

## What owns what

| | owner |
| --- | --- |
| speeds, accelerations, retraction, z-hop, wipe, temperatures, bed, flow ratio, volumetric limit | the printer template's project settings |
| the 14 cooling keys: fans, layer-time slowdown, overhang fan | NSO (`nso-cooling-profiles.js`); they win over the template's |
| machine start / end G-code, the filament start, the per-layer hooks, the CONFIG_BLOCK | Studio's own, frozen from the owner's slice of the template plate |
| the toolpath, its feature names (support paths typed `Support` / `Support interface` / `Support transition`) | the engine |

Templates: A1 mini 0.4 is `fixtures/bambu-templates/a1mini-0.4/` (the Phase 0
export's). P1S 0.4 is `fixtures/bambu-templates/p1s-0.4/`: the owner's own P1S project
(mouse1.3mf, Studio 02.09.01.70) and its slice, which the start / end are frozen from;
its model id (`C12`) is the one in that slice's `slice_info.config`. Studio 2.9 keeps some
filament keys once per filament and extruder variant (`filament_self_index`); the project
writer's cooling overlay reads that layout too.

## The planner

`plan(res, { config, printer, cooling?, hooks?, labelIds? })` ->
`{ ok, gcode, layers, labels, stats }`. It refuses a plate off the bed or taller
than the printer, and a result without a first layer.

**Speed.** `v = min(feature speed, filament_max_volumetric_speed / bead area)`,
the bead being the stadium `nso-gcode-lines.js` inverts. This reproduces
Studio's own figures exactly: outer wall F9547.055 and inner wall F8843.478 at
0.42 / 0.45 mm lines, support F9000 (150 mm/s is under the limit). The first
layer takes `initial_layer_speed` (walls, supports) or `initial_layer_infill_speed`
(infill, bottom surface). A bridge over sparse infill is a round bead of the nozzle's diameter, one over open air a line of the layer's height (docs/SLICER.md "A bridge's strand, by its kind"); before 2026-11-14 every bridge was a round bead of the nozzle's diameter
(`; LAYER_HEIGHT` and `; LINE_WIDTH` both 0.4, as Studio writes it).

**Acceleration.** `M204` per feature from the template (`inner_wall_acceleration`
0 and absent keys mean `default_acceleration`), `travel_acceleration` for
travels, `travel_short_distance_acceleration` for a short one that does not
retract, `initial_layer_*` on layer 1; written only when it changes.

**E** = bead area x length / filament area x `filament_flow_ratio` (0.98).

**Retraction.** 0.8 mm at 30 mm/s, taken along a 2 mm wipe of the path just
printed (95 % of it during the wipe, the last 5 % as `G1 E-.04`), then a z-hop
of 0.4 mm and the deretraction at the next start. A travel inside the layer's
own section, or under `retraction_minimum_travel`, neither retracts nor hops; a
travel between objects always does. Retraction on a layer change follows
`retract_when_changing_layer`; the last wipe of a layer is written after the next
`CHANGE_LAYER`, as Studio does.

**Cooling.** `uniform_cooling` slows a layer under `slow_down_layer_time` to one
common speed (never under `slow_down_min_speed`); `quality_first` scales every
move by one factor. Bridges keep their speed; the first layer is not slowed. The
part-cooling fan runs between `fan_min_speed` and `fan_max_speed` by layer time,
off for `close_fan_the_first_x_layers`, 2 % dead band between layers
(`reduce_fan_stop_start_freq`); bridges and overhang walls get
`overhang_fan_speed` and the layer's fan is restored after. On a printer with an
auxiliary fan the planner writes `M106 P2` from `additional_cooling_fan_speed`.

## Start and end: frozen

`machine_start_gcode` and `machine_end_gcode` are Studio's template language.
NSO has no evaluator. `freeze.js` cuts the blocks Studio **expanded** for the
owner's slice out of the slice, and keeps them as text. Only what the template
computes from the plate is a token:

| token | the template's expression |
| --- | --- |
| `{N}` `{N-20}` `{N-40}` `{T}` | `nozzle_temperature_initial_layer` (and -20 / -40), `nozzle_temperature` |
| `{B}` | `bed_temperature_initial_layer_single` |
| `{BX}` `{BY}` `{BW}` `{BH}` `{CY}` | `first_layer_print_min / _size`, the first layer's centre Y |
| `{Z+0.4}` / `{Z+0.5}` `{Z+100}` `{Z+98}` | `max_layer_z` plus the amount; the end block's `{if (max_layer_z + 100) < cap}` pair |

Every rule says how many lines it must change. The tool thaws each block with
the slice's own numbers and requires the slice's lines back; `--check` also
requires the committed JSON to be a fresh freeze (the gate runs it). Literals
stay literal: the A1 mini's PLA flush at 220 and the P1S's 250 are the
template's, not the filament's.

What is therefore frozen with the plate it came from: the bed type (Textured
PEI: `G29.1 Z-0.02`), the filament start's fan by bed temperature, the
calibration lines' speeds (`outer_wall_volumetric_speed`), and the start's and
end's M73 positions (turned into `M73 P/R` from the planner's own time).
**Changing the bed type or the filament's volumetric limit means a new freeze
from a new Studio slice.**

## Markers

HEADER_BLOCK (the "cm^3" volume is mm^3 under Studio's label, as Studio writes
it), CONFIG_BLOCK (Studio's, with NSO's cooling keys put in), EXECUTABLE_BLOCK,
`MACHINE_START_GCODE_END` / `MACHINE_END_GCODE_START`, `M73 P/R` and `M73 L`,
`CHANGE_LAYER` / `Z_HEIGHT` / `LAYER_HEIGHT` / `M991`, and per object `OBJECT_ID`,
`start / stop printing object`, `M624 <mask>` / `M625`.

- **Labelling happens only when the plate has more than one object**, as in
  Studio: the owner's one-object A1 mini arc has `OBJECT_ID` per layer and no
  `M624`, no label ids in the header.
- **The M624 mask** is one bit per object, by its place in the plate's label
  order, as a 64-bit little-endian integer in base64: `AQAAAAAAAAA=`,
  `AgAAAAAAAAA=`, both `AwAAAAAAAAA=` (measured on the owner's two-object slice;
  confirmed past two by their four-object P1S desk hanger of 2026-11-20: all four
  `DwAAAAAAAAA=`, the second and fourth `CgAAAAAAAAA=`).
- **The objects still to print (P1S).** On a plate of several objects Studio
  02.09.01.70 on the P1S writes `; remaining object ids: <ids>` and `M639 <mask>`
  (M624's mask of those objects): right after `; MACHINE_START_GCODE_END`, again at
  the layer change where some object has printed its last layer (after that
  layer's closing `M625`, before `; layer num`), and once more, empty
  (`M639 AAAAAAAAAAA=`), after the last object closes. NSO writes the same
  (`REMAINING` in `nso-print-planner.js`). Not on the A1 mini: no Studio slice
  of it has shown the list yet. Checked in `print-slice-check` 5a.
- **The hook** (timelapse photo, nozzle-clog check) goes after the first run of
  walls in a layer, inside the union mask. Each of timelapse / clog / spaghetti
  can be left out per profile (`hooks: { timelapse: false }`); the default is the
  template's.

## Time

`estimateLines` times a G-code text from its own `F`, `M204` and moves: each run
of XY moves goes through the machine's look-ahead (classic jerk at the corners,
acceleration both ways, a trapezoid or a triangle per move). The planner times
the lines it wrote with it, so the `M73` markers, the header, `slice_info`'s
`prediction` and the layer slowdown's sums come from one model. Held to Studio's
own prediction by running it over Studio's own G-code: **0.958 / 0.971 / 1.029**
on the coupon, the A1 mini arc and the P1S arc. Studio ignores the timelapse
hooks' waits; so does this.

The start block's and end block's time are Studio's, from the slice's M73s
(340 s and 25 s on the A1 mini).

## Decisions the ticket did not make

- **The gap list** was not in the repo; this page's list below is the ticket's
  own itemisation.
- **P1S template.** The owner's own P1S project (mouse1) and its slice; before it, the
  settings were scraped from the P1S arc slice (still the arc's toolpath reference in print:planner).
- **`simple_overhang_bambu.gcode.3mf`** was on three unmerged `supports-*`
  branches (the same blob on each); it is added here at the same path.
- **The CONFIG_BLOCK is frozen too** (Studio's, per printer), not rebuilt from
  `project_settings.config`: the two differ in the form of 18 keys on the A1 mini
  and ~100 on the P1S (quoted strings, per-slot collapsing, `;` or `,` joins),
  and the packager reads the block.
- **The end block needs `max_layer_z`**, so the substitution is more than
  temperatures and the first-layer box.
- **Engine options from the template** (`engineOptions(config)`): widths, wall
  loops, shell layers, density, thin walls. The engine has one infill width, so
  the sparse infill's 0.45 is used for solid and top as well (Studio: 0.42).
- **Overhang walls** print at `overhang_4_4_speed` (10 mm/s): the engine does not
  grade how far one hangs. Studio's own figures are 10 and 50.
- **Support transition** prints at `support_speed`.
- **Spiral lift** (`G17 G3 ... P1`) at layer changes and at the hook, radius
  1.2 mm (Studio's runs 1.217); a lift between islands is a sloped travel.
- **Fan time** is the unslowed layer time; Studio's layer-2 fan figure
  (S201.45) implies a slightly different time, so the fan values differ by a few
  percent.
- **Label ids** are 1001, 1002 ... (Studio uses its runtime ids; `labelIds`
  overrides).
- **`overlayProjectSettings`** is exported from `nso-3mf.js` (one line; its
  `?v=` is bumped) so the `.gcode.3mf` carries the template's settings with
  NSO's cooling keys on every slot, `different_settings_to_system` included.

## The gap list

What Studio's file has that `toGcode()`'s text does not, and where each landed.

| | status |
| --- | --- |
| per-feature `F` (outer, inner, sparse, solid, top, first layer, travel, support, interface, bridge, gap) | **landed** (gap infill has a speed; the engine makes none) |
| `M204` per feature | **landed** |
| retraction 0.8 @ 30, z-hop 0.4, retract on layer change, wipe | **landed** |
| nozzle and bed temperatures from the template filament | **landed** (in the thawed start block, and `M104` / `M140` on layer 2 if they differ) |
| fans from the cooling keys, per-layer slowdown | **landed** |
| machine start / end, per printer | **landed**, frozen (A1 mini, P1S) |
| HEADER / CONFIG / EXECUTABLE blocks | **landed** |
| `M73 P/R`, `M73 L`, `M991` | **landed** |
| `OBJECT_ID`, `start/stop printing object`, `M624` / `M625` | **landed** (labelled plates only, as Studio) |
| `; FEATURE` names exactly Bambu's, supports typed | **landed** |
| spaghetti / timelapse / clog hooks per profile | **landed** |
| time model for `M73` and `slice_info` | **landed** (within 5 % of Studio's on its own G-code) |
| `Gap infill`, `Floating vertical shell` | **not landed - the engine**: it makes neither (Studio: 133 and 9 layers on the arc) |
| first layer's 0.5 mm line | **not landed - the engine** has one width per path set |
| solid vs sparse in a narrow body | **not landed - the engine**: the coupon's 15 % sparse is solid infill in NSO (56 layers) |
| arc fitting (`G2` / `G3` for curves) | not landed: `G1` only, so the files are larger |
| graded overhang speeds | not landed (see decisions) |
| variable / adaptive layer height | not landed: the engine's layers are uniform |
| seam placement, scarf joints, ironing, brim / skirt, pressure advance | not landed (the template has them off or `auto`) |
| multi-filament, AMS | not landed: one filament |
| one-object plates: `plate_1.json` footprints | **landed**: layer 1's extrusion is the footprint when the G-code has no labels (`docs/GCODE3MF-PACKAGER.md`) |
| real thumbnails | not landed (placeholders, the packager's) |

## The Slice card (print-slice-main-plate)

The filament rows (which filament, its temperatures and max flow, temperature steps by height) and what the
start block takes from the filament are in [FILAMENTS.md](FILAMENTS.md).

`app-print.js`, `#slice-card`: the **last section of the supports card** (`#sup-slice-sec`), not a
button of its own in the left bar any more (the owner: one job, not a slice to draw the supports and
another to print them). **Generate slices**: once every piece's supports are built, the plate is
sliced once with this card's printer and settings (the raft included), the supports are drawn from
that slice (nso_slicer.js `columnStacks`) and the slice waits here, fresh; **Preview**, right under
Generate, opens it in G-scope as it is (it slices first only when the plate or a setting changed
since). Cancel beside Generate stops the build and its slice. Style **None** builds no supports: Generate
just slices the plate (with its raft). The **Raft** rows sit in the supports card's settings. This
section keeps the printer line, the folded Slice settings, **Slice** (again, after a change) and
**Export .gcode.3mf**. It is UI only and download only: no Send, no printer link.

- **What it does.** Slices every piece on the plate, supports included, for the
  plate's printer profile, and reads out layers, estimated time and filament grams.
  Then **Export .gcode.3mf** downloads the packaged file and **Preview** (the supports card's, under Generate)
  opens that same file through G-scope's existing `.gcode.3mf` import
  (`NSO_MICROSCOPE.openFile`), read-only, so the supports show as Support /
  Support interface / Support transition. A plate the planner refuses (off the bed,
  too tall, no first layer) shows the planner's reason in the card.
- **The printer profile** is the plate picker's plate, read, not edited:
  `a1mini` -> A1 mini 0.4 (`fixtures/bambu-templates/a1mini-0.4/project_test.3mf`,
  `fixtures/print-planner/a1mini-0.4/frozen.json`); `p1s` ("P1S 256") -> P1S 0.4 (the owner's
  own P1S project, `fixtures/bambu-templates/p1s-0.4/project_test.3mf` - mouse1, Studio 02.09.01.70,
  Bambu PLA Basic @BBL P1S, 0.20mm Standard @BBL X1C, Textured PEI - and its start / end frozen from
  that project's slice, `mouse1.gcode.3mf` beside it, into `fixtures/print-planner/p1s-0.4/frozen.json`).
  The "A1 / X1C 256" plate has no profile any more (it used to take the P1S's, and an A1 is
  another printer). Any other plate has no profile and the card says so.
- **Slice settings** (folded under the profile line): the rows G-scope's Slice side
  has - nozzle, layer, walls, infill % and pattern, support below, brim, interface -
  but the card's own (`slice-set-*`; it never reads or writes G-scope's `ms-slice-*`
  rows). They start at the template's values (`settingsFromConfig`; the markup's
  defaults are the same, shown until the open card has fetched the template), and go
  back to them when another printer is picked or **Profile values** is pressed. A
  value changed from the template's is written into a copy of the template's project
  settings (`configOverlay` / `withOverlay`), so the engine, the planner, the G-code's
  CONFIG_BLOCK (`plan(..., { configOver })`) and the file's `project_settings.config`
  (listed as a change to the process preset) all carry it; an untouched card slices
  byte for byte as the template does. The first layer stays the profile's. The nozzle
  is the profile's: 0.6 is shown but off, since it needs its own start / end blocks
  (`build()` refuses one). The interface rule is one choice with G-scope's
  (`nsoSupportInterfaceRule` / `nsoSetSupportInterfaceRule`), read on the page and
  handed to the worker with the rest. A changed setting makes the slice stale, as a
  moved piece does, and the readout names the settings when they are not the
  profile's.
- **The plate becomes the engine's input** through G-scope's `plateObjects()` (a
  read of the plate, not an edit of G-scope): each piece's Z-up soup, moved by half
  the printer's bed (the viewport's plate is centred on 0,0, a bed starts at its
  corner), a support carrying its host and `role: 'support'` (the engine types its
  paths; the UI retypes nothing), a non-solid piece sliced with its open edges open.
  The engine's options are the template's (`engineOptions(config)`), with the card's
  settings written in.
- **The slice runs on a worker** (it loads the engine files the page loaded, found
  from the page's own `<script>` tags), so the page stays alive; the card shows the
  stage ("Slicing 3 objects", "Writing the G-code and packing the file") and the
  seconds, with no invented percent, and Cancel ends the worker.
  `tools/nso_slice_pool.js` is the Node-only pool and is not used.
- **Stale.** Export and Preview exist only for a slice of the plate as it stands; a
  piece moved, added or removed, another plate picked, or a Slice setting changed,
  greys them and says so.
- **Static files.** The frozen blocks and the template are fetched when Slice is
  pressed; a missing one says which path and that `fixtures/` must be served.
- **Gate:** `npm run print:slice` (`tools/print-slice-check.js`): the plate with
  supports through `build()` -> a `.gcode.3mf` whose FEATURE lines carry Support,
  Support interface and Support transition, the packager's checks, the Slice
  settings (the profile's values change nothing; a changed one reaches the slicer,
  the CONFIG_BLOCK and project_settings.config), the refusals,
  the coupon on the P1S, the markup and the load order. The browser drive of the card belongs to
  the audit driver, not to `testSteps`.
- **Not wired:** a 0.6 nozzle profile; Send / a printer link; supports on the card (the
  Supports card is separate: Slice works on what is on the plate); a profile for the
  Prusa, Ender and Custom plates.

## Owner test

Open the downloaded file from the Slice card in Bambu Studio's preview: the supports
show as support.

After the PR: one small coupon on the A1 mini, watched; then the two-piece plate
with NSO supports. Watch the first layer (a 0.42 mm line where Studio's is 0.5),
the first retraction and z-hop, and that the head lifts clear at the end.

## Supports on their own layer grid

A Dense support (`sheetLayerMm` 0.275 in its meta) is sliced on its own layer grid (`supportLayerMaxMm` 0.28, see docs/SLICER.md), as G-scope's Slice does. The Print card sets the option the same way (`build()` in app-print.js), and `plan()` first puts the objects' grids into one timeline (`alignGrids`): every height any object prints at, ascending, each object's layers on the heights it has. A slice with no own grids passes through untouched. A bead takes its own layer's height, so the gcode carries a `; LAYER_HEIGHT` line where a support's layer differs from the part's. Checked on the real page with `node tools/nso_support_plate_page_slice.mjs out.json print.gcode.3mf` (Generate, Print card Slice, save the file): the six supp_ref supports start their transition/interface at Bambu's heights.

## The start routine's time follows the filament (2026-11-15)

`timing.startSeconds` is measured on the Studio slice a printer's blocks were frozen from (PLA). The
block's purges run at the filament's flush speed (`{FLUSHF}`, `{OW*n}`), so a TPU start - 3.2 mm^3/s
against PLA's 12 - takes about a minute longer: Studio read NSO's TPU string test as 6 m 54 s of
preparation where NSO had counted 5 m 40 s. `plan()` now times the start block's own moves twice, with
this print's values and with the frozen slice's (`Pr.values`), and adds the difference; the waits for
temperature stay as measured. The block's lines are indented inside `M620`, so they are trimmed before
timing. PLA's start is unchanged (340 s on the A1 mini); `build()` reports it as `stats.startSeconds`.
Checked in `print:slice` 3c.

## Where a travel need not retract (2026-11-15)

Studio retracts and lifts for every travel of a part except one wholly inside the layer's sparse
infill (`GCode::needs_retraction`, `reduce_infill_retraction`): on its slice of the owner's TPU tower
it retracts 371 of 377 times from an outer wall to solid infill, 119 of 124 from solid to sparse
infill. NSO skipped the retraction for any travel inside the layer's section, so 30 of 77 travels off
an outer wall went at the layer's height - on the owner's CR-TPU level the nozzle leaving the wall's
end at the corner dragged the soft lip it had just laid (a bump on the same spot, two prints running).
The slicer now hands each part layer its sparse region (`sparsePolys`), and `layerItems` takes that
for `travelInside`; a support's layer keeps its section, as Studio's travels keep its islands. On the
level: 74 of 77 from an outer wall now retract, 31 of 32 from solid to sparse.


## Scarf joints (2026-12-02)

The owner: *"NSO is not capable of scarf seams, and the results are trickling into print testing."* The Print card's Quality > Seam rows
([PRINT-CARD.md "Seam"](PRINT-CARD.md)) write Studio's own keys; the planner reads them (`scarfOf`) and lays the joint (`scarfLoop`).

**Where the settings come from.** With `override_filament_scarf_seam_setting` on, the process's `seam_slope_type`, `seam_slope_start_height`,
`seam_slope_gap` and `seam_slope_min_length`; off, the filament's `filament_scarf_seam_type`, `_height`, `_gap` and `_length` (every NSO
filament and both templates: `none`). Always the process's: `seam_slope_conditional`, `scarf_angle_threshold`, `seam_slope_entire_loop`,
`seam_slope_steps`, `seam_slope_inner_walls`, `apply_scarf_seam_on_circles`.

**Which loops.** A closed Outer wall (and Inner wall with inner walls on), not on the first layer (nothing under it to start low over), not a
support or a brim. `external` (Studio's Contour) skips loops round a hole - the slicer marks them `path.hole` (`loopIsHole`); `all` takes
them too. With smart scarf (`seam_slope_conditional`) a loop takes it only when its sharpest corner, measured over ~2 line widths either side of
each vertex, is at least `scarf_angle_threshold` open (155: a cylinder yes, a box no - its corners hide a plain seam), or it is a circle and
`apply_scarf_seam_on_circles` is on. A loop cut into pieces by an overhang is not closed and keeps the plain seam.

**The path**, one item with a Z and a flow share for every point (`it.dz`, `it.ef`; the emitter writes `G1 X Y Z E`), as Studio 02.09.02
lays it - read off the owner's Scarf Seam Test (cylinder with a hole, A1 mini; its scarfed walls are
`fixtures/print-planner/a1mini-0.4/studio-scarf-cylinder-hole.walls.gcode`):

1. the slope: the loop starts at the start height over the layer below (start 0: Z 0.6 on the 0.8 layer) and climbs straight to the layer's
   height over the scarf length (or the whole loop with Scarf around entire wall) - Z by the distance along it, the loop's own points kept and
   the slope cut into `seam_slope_steps` pieces at least (Studio's 20 mm slope round a 12 mm radius is 32 moves: the loop's own). Each move
   lays the share of a full bead the slope's height is where the move ends (Studio: 0.023 at 0.46 of 20 mm, 0.054 at 1.08);
2. the rest of the loop at the layer's height, full flow;
3. over the slope again at the layer's height, each move laying 1 less the slope's share where it ends, down to nothing - stopping the seam
   gap and the scarf gap short of the slope's end (Studio: 0.10 mm = 15 % + 10 % of the 0.4 nozzle).

No seam gap at the loop's own start; the wipe goes on forward round the loop from where it stopped (Studio's does too). `print:seam` reads
Studio's walls and NSO's of the same settings the same way: start a layer down, 20 mm, the share by the move's end within 0.03, 0.1 mm short.

Not followed: that slice's `wall_sequence = inner-outer-inner wall` (NSO lays inner then outer).

## Wipe speed (2026-12-02)

`role_base_wipe_speed` on (both templates): the wipe at the speed of the line it ends, as before. Off: at `wipe_speed` - a % of the travel
speed, or mm/s.

## Smoothed speed changes (2026-12-02)

`smooth_speed_discontinuity_area` (on in both templates) and `smooth_coefficient` (A1 mini 80, P1S 150). Where one wall runs straight on into
the next at another speed - a loop cut by an overhang: wall, Overhang wall, wall - the faster one's speed is eased to the slower's at the joint
(`smoothSpeeds`): it changes by at most coefficient / 10 mm/s for every mm along the wall (80: 200 down to 10 mm/s over 24 mm), laid in pieces
of 1 mm at most, each with its own F (`it.vCap`). 0 is off. NSO's own rule: Studio says only "the smaller the number, the longer the speed
transition", and the audit's `; Slow Down Start/End` stretches in its files were not matched to a rule. On the coupon plate it steps the speed
122 times and adds 0.2 s.
