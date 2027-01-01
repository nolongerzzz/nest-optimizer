# The Print card: one place for the printer, the slice and the supports

`index.html` `#menu-supports` (the column's **Print** drop-down), `app-supports-card.js` (the card), `app-print.js` (the slice and its settings),
`app-gscope-slice.js` (G-scope's view). 2026-11-14.

The owner: *"The supports card already is the print/prep card, just currently titled supports. It needs to become the only card that handles all
slice, printer, supports settings, so all levers live in one place. G-scope is for strictly preview and inspection of whatever goes in."*

Before this the slice settings lived in three places: the Supports card's Slice section, its Advanced rows, and G-scope's own Slice settings box.
There is one now. The card kept its file and its ids (`sup-*`, `slice-set-*`), so everything that drove the Supports card drives this one.

## 1. What is on it

| | |
|---|---|
| Saved settings | the row at the top: every lever of the card under a name (section 5) |
| Printer | `#print-printer`: the Plate panel's choice (`#plate-select`), shown here too. Either one changes the plate; the other follows |
| Nozzle | `#slice-set-nozzle`, under Printer (2026-11-25): the A1 mini 0.2 / 0.4 / 0.6 / 0.8, the P1S 0.2 / 0.4 / 0.6 - Bambu's printer preset for it (section "Nozzle and quality") |
| Filament | `#slice-set-filament`, right under Printer (2026-11-23): the second of the two first choices. It fills the filament's rows (under Printer and filament) and the support rows it holds (PETG: Top Z distance 0.33) |
| Quality | `#slice-set-quality`, under Filament: Bambu's quality presets for the printer and nozzle (0.28 mm Extra Draft ... 0.08 mm Extra Fine); picking one starts the rows at it |
| Max flow | `#slice-set-max-flow`, beside Quality (it was under Printer and filament): the filament's own when empty - on a big part it is what sets the time |
| Supports | the **Supports** tick (`#sup-on`), under Max flow: on, Slice builds them first; off, the plate is sliced bare |
| **Slice** | `#btn-sup-all`: the one button that makes the plate's slice (section 2) |
| **Preview** | `#btn-sup-slice`: opens that slice in G-scope's preview mode (docs/GSCOPE.md item 17: settings, time, layers, Export, Back to Print card) |
| **Export** | `#btn-slice-export`: saves it as `.gcode.3mf` |
| **Send to printer** | `#btn-slice-send`, under Save as: **desktop app only** (hidden on the web). Hands the fresh slice's file to the app, which picks the printer, asks before anything moves, uploads and starts it ([DESKTOP.md](DESKTOP.md)) |
| **Printers...** | `#btn-slice-printers`, beside Send to printer: **desktop app only**. Opens the Printers window. Under the two, `#slice-printer-line` says what each printer is doing ("testmini: printing, 42 %, 18 min left") |
| Printer and filament | nozzle, temperatures, max flow, flow ratio, retraction length and speed, z-hop, temperature steps |
| Print / Calibrate | the switch at the top of the card. Calibrate hides the print rows and shows a quick start (first layer, temperature, flow, cooling), What's wrong?, the full tests, and what they found filling the rows per printer, nozzle, filament and spool ([CALIBRATION.md](CALIBRATION.md)) |
| Adhesion | Brim, Raft layers, Raft contact - outside the part the tick greys, so a raft is set with or without supports. Just under Printer and filament, above Quality (the owner, 2026-12-07: the brim without going to the bottom of the card) |
| Quality | layer height, **line width** (Studio's nine: Default, Initial layer, Initial layer infill, Outer wall, Inner wall, Top surface, Sparse infill, Internal solid infill, Support - 0 is the Default), wall generator (Classic / Arachne, and Arachne's six levers when it is picked - [SLICER.md "Arachne"](SLICER.md#arachne-wallgenerator-arachne-2026-11-16)), bridge speed, bridge flow, bridge temp |
| Strength | walls (0: none, the infill to the outline), infill density and pattern; Studio's surface rows in its order: **top surface pattern** and **density**, top shell layers and thickness, **top paint penetration layers**, **bottom surface pattern** and **density**, bottom shell layers and thickness, **bottom paint penetration layers**, **internal solid infill pattern** (0 layers: no shell - the thickness adds layers only to 1 or more) |
| Supports (section) | Auto / Assisted / Custom, **Reset tips and circles** (`#sup-reset`, Assisted and Custom, 2027-01-01: the piece's tips, turned-off spots, landing circles and erased members forgotten and its supports off, one Undo - the old REMOVE ALL's reset, which nothing short of Clear plate did once that button went), Paint, Supports Blocker, Angle, Type, Size, May rest on the part, Exclude small overhangs, Interface angle, Tree settings, Advanced (Bambu's 17 rows), Tree planner |

Every section opens closed, Supports too. Slice, Preview and Export are the only buttons on the web; the desktop app adds Send to printer. Gone: Generate, None, Remove, the Slice section's own Slice button, the second support angle,
the interface-rule row, "Platform under flat faces" (the owner does not use it), and G-scope's settings box.

## 2. Slice

`printSlice()` in `app-supports-card.js`.

- **Supports ticked:** builds the plate's supports, then slices. One piece on the plate is built as the card's piece; two or more as the plate
  build. If nothing changed since the last build (`printSig()`: the angle, the mode, the type, every tree number, the blockers and paint, the
  pieces and where they stand) the supports on the plate are kept and only the slice is made again. **To regenerate supports: change a setting
  and press Slice.** A plate with nothing that hangs is sliced as it is.
- **Supports unticked:** the plate's supports are taken off (`plateTakeOff()`, one Undo puts them back) and the bare plate is sliced. The tick
  is what "None" was: it is not a type.
- The slice is the plate's one slice (docs/GSCOPE.md): Preview and Export use it, and G-scope shows it.

## 3. Types

`#sup-style`: **Straight strut**, **Tree**, **Gecko Hands**. They are what a support is made as; whether there are supports at all is the tick.

**One planner for the tree** (`flowFed()`, `nso_support_gridpack.js` `planFlow(rawTris, opts, F)`): Assisted and Custom grow the Tree type with
the flow tree Auto uses (docs/SUPPORT-FLOW.md), so every mode gets the same branches, the same merging and the same landing rules.

- Assisted: the detector's spots, less the ones turned off, thinned to tips as Auto's are.
- Custom: the tips given are every tip, each stood as given (no thinning, no twigs, no spots added).
- The flow tree lands where its reach field lets it and has no members to erase, so under the Tree type the landing circles, the eraser and
  Tune are not shown. Straight strut and Gecko Hands keep them (they are the lattice planner's).
- A piece is turned off, whole or in part, with a Supports Blocker (or by clicking an area out in Auto): there are no per-piece settings.

## 4. One angle, one interface rule

- The card's **Angle** is the slicer's support threshold too (`readSettings`: `sup-angle`). The second angle row is gone. An oblique face that
  is not picked up at 30 needs the angle raised (the owner's Supporttest was sliced at 46), and the slicer now follows.
- The interface is the slicer's **column** rule, always (`interfaceRule()` / `ifaceRule()` return `'column'` when the Print card is on the page).

## 5. Starting values, per plate, saved settings

- **The profile's own filament cools as its printer's template says** (`profileCooling`, 2026-11-29): Generic PLA on the A1 mini slows a
  layer under 8 s; Bambu PLA Basic on the P1S runs the fan at 100 % all print and slows only under 4 s, as Studio's own P1S slice does.
  Before this both printers took NSO's one default (60-80 %, 6 s), which is Bambu PLA Basic @BBL A1M's. A filament picked on the card
  (TPU, PETG) keeps its own cooling, unchanged.
- **The first layer's fill** is laid at the first layer's width (0.50) when the profile has no `initial_layer_infill_line_width`
  (the A1 mini's template, from Studio 02.08), as Studio's own slice of it lays it; it was 0.42.
- **Every row starts at the printer profile's value** (`settingsFromConfig`): for the A1 mini that is top Z 0.2, first layer 90 %, max bridge
  length 0 (every bridge supported), angle 30. A slice with no settings at all (a test; G-scope looking at a loose STL) is given the same.
- The numbers NSO used before are the built-in saved setting **NSO classic** (top Z 0.18, first layer solid, bridges to 5 mm). It sets only
  those three rows, and cannot be deleted or saved over.
- **Per plate:** each plate keeps its own card (`BEDSET`, keyed by the bed's id; `bedSync()` on every tick). Switching plates puts that plate's
  levers back. The printer itself is one for all plates (the app has one `state.plate`).
- **Saved settings** (docs/SUPPORTS-CARD.md 10) keep the whole card now: the Supports tick, the slice rows, the filament. Not the printer or
  its nozzle - a saved setting goes with any printer.
- Brim is one row (`slice-set-brim`): auto, outer, none. The supports' own brim tick is gone; with auto a tall supported part gets its ring.

## 6. G-scope is a view

G-scope's Normal / Slice switch shows a slice; it sets none. There is no settings box, only a note saying whose slice is on screen:

- the plate -> the Print card's slice, made with the card's settings;
- anything else opened there (an STL, a 3MF) -> sliced at the printer profile's values, to be looked at;
- a `.gcode.3mf` -> the file as it was sliced.

Every inspection tool (regions, gap ruler, bands, features, measure, play) works on all three.

## 7. Held by

- `npm run print:slice` (109): the card's markup - the three buttons, the sections, the types, nothing left of the old cards, no G-scope rows;
  the profile's starting values; a slice with no settings equals the untouched card's.
- `npm run support:advanced` (28): each row from the profile, changed, to the slicer and to Bambu's key.
- `npm run print:card` (11, headless): Slice builds, builds nothing when nothing changed, builds again after a change; Assisted and Custom
  on the flow tree; strut still the lattice; the tick off takes the supports away.
- `npm run gcode:gscope-slice` section 9 (a guard, 2026-12-08): Filament, Nozzle and Printer changed on the card by hand, each followed by
  Preview - the file G-scope shows names the new choice (PETG at 245 C, a 0.6 nozzle drawn wider, the P1S's 256 mm bed); the card opened
  after a G-scope Slice offers every nozzle.
- `npm run support:settings`, `npm run support:settings-drive` (the real page: Slice ticked and unticked, Undo, NSO classic, Preview, the Printer row).
- The support gates (`support:gate`, `support:gate-rest`) slice at the engine's own 0.18 / solid first layer; `--profile` runs them at the
  profile's 0.2 / 90 %.

## 8. Known edges

- Fixed 2026-12-08: a plate sliced in G-scope (or previewed) before the card was first opened left Nozzle at 0.4 alone and Quality at one
  choice - the card skipped a template another path had already fetched (`seedFromTemplate`). It takes it now.
- Fixed 2026-12-08: after Settings for Plate | Object (a1bdfd4) no slice was ever fresh - the slice stored its settings' signature
  without the parts' own settings, which `settingsSignature()` now holds - so Preview and G-scope's Slice refused every slice ("The plate
  changed while it was slicing"). The slice stores the same shape now; `gcode:gscope-slice` section 2 holds it.

- The A1 and the other printers without a slice profile can be picked on the card; Slice then says which printers it can slice for.
- With Supports unticked the supports leave the plate (Undo brings them back); they are not hidden and kept.
- The Assisted and Custom tools work on one piece's points (pick the piece to place them); Slice builds every piece on the plate, each with
  its own spots, tips and blockers.

## The export's name, and Save as (2026-11-14)

An export is named after the file its pieces were opened from, then the printer: `String_test - A1 mini.gcode.3mf`.
A 3MF's objects carry whatever its designer called them (the owner's string test came out as
"IngeniousLeelo-Habbi"), so a model keeps `sourceFile` (`app-core.js` `import3MF`), the Print card's pieces
carry it as `file`, and `fileName` (`app-print.js`) uses it before the piece's own name. Pieces of one file
share its name; of several files they are counted ("3 pieces").

**Save as...** under Export saves the same file under a name its owner picks (`saveAs`, `gcodeName`). Chrome and
Edge open the system's save dialog (`showSaveFilePicker`), so the folder is picked too; Safari and Firefox have
no such dialog for a page, so the name is asked for and the file goes to Downloads under it. Checked in
`print:slice` (the names) and by hand in the page (the buttons).


## A Studio project's own settings (2026-11-19)

A Bambu Studio project opened into NSO (a `.3mf` with its meshes) keeps its `Metadata/project_settings.config`
(`nso-3mf-read.js` `projectSettings`, kept per file in `window.nsoProjects` by `app-core.js` `import3MF`). When every
part on the plate came from that one project (supports aside), the Print card slices it with the project's settings
(`app-print.js` `plateProject`):

- **What is taken:** every process setting the project changed from its system preset, its
  `different_settings_to_system` first entry, as the project has it. That includes the settings no row shows
  (`skeleton_infill_density`, `skin_infill_density`, `thick_bridges` and so on): they go into the slice's config, so
  the engine, the planner and the file all read them. No preset name, printer or bed key is taken: the plate's
  printer profile keeps its own start and end G-code.
- **The rows** show the project's values. A row moved by hand writes its own value over the project's.
- **The line under the printer** names the project and lists each change. It also says when:
  - the project's process preset or printer is not the profile's;
  - which filament the project used (the Filament row stays the card's);
  - an object has settings of its own in the project (Studio's Objects tab). Those are not taken: a plate is sliced
    with one set of settings.
- **Profile values** lets the project go; **Project settings** brings it back.
- **Who wins:** the project stands where the printer profile stood. A saved setting you picked lays its rows over
  the project's, and then the rows the project changed are the project's again. What was set in Studio is what a
  slice compared with Studio's must have.
- **When:** as soon as the parts are on the plate (looked at twice a second, card open or shut), and before every
  slice, which waits for the rows. So G-scope's Slice right after opening a project is already the project's.

Held by `print:slice` 3e:
- the reader on `supp_ref.3mf`;
- the plate's project, and none with another file's part on it;
- the rows, the config and a row moved off one;
- one of the owner's feet sliced through the card with its project's 8 changes: Sparse infill alone, within 1.5 %
  of Studio's length.

And by `support:settings-drive`: `Supporttest.3mf`'s three support changes, and a saved setting over them.

## The first choices (2026-11-23)

The owner: *"Printer and filament are the two main first choices on the card, without going into settings ... click on the printer/filament,
enable supports or not, slice, print ... and have a happy outcome. Also have all of the levers needed."* So the card opens with **Printer**,
**Filament** and the **Supports** tick, then Slice; every lever is still in the sections below them, unchanged. A filament carries what was
found to print it cleanly on each printer (docs/FILAMENTS.md "A printer and a filament").

## Studio's Strength and Line width rows (2026-11-24)

The owner: *"add the rest of these levers to the quality and strength settings"* (Studio's Strength tab and its Line width section). One table
in `app-print.js` (`EXTRA_ROWS`) holds them - the setting, its row, Studio's key, its kind and Bambu's default - and every step reads it:
the profile's value is where a row starts (`settingsFromConfig`), the card's row is the setting (`readSettings` / `showSettings`), a row moved
off the profile's value is written under Studio's key (`configOverlay`), and the planner hands it to the engine (`engineOptions`). The one
surface row before them (`surface`, the three surfaces as one) is gone; a saved setting that has it gives it to all three.

The surfaces take Monotonic line, Monotonic, Rectilinear, Concentric, Archimedean chords, Hilbert curve, Octagram spiral (Studio's Aligned
Rectilinear is drawn as Rectilinear). Bambu's profiles: the top Monotonic line, the bottom Monotonic, the solid infill Rectilinear - and
those are now sliced as themselves ([SLICER.md "Monotonic"](SLICER.md)); before, every surface was NSO's rectilinear.

## Seam (2026-12-02)

Studio's Quality > Seam section, in its order and with its defaults, as more `EXTRA_ROWS` (new kinds: `bool` written `1` / `0`, `enum`, `num`):
Seam position (`seam_position`: aligned, nearest, back, random), Seam placement away from overhangs, Seam gap, Smart scarf seam application,
Scarf application angle threshold, Scarf around entire wall, Scarf steps, Scarf joint for inner walls, Override filament scarf seam setting -
and, shown only when that is ticked, Scarf joint placement (None / Contour / Contour and hole), start height, slope gap and length (without it
a line says what the filament does: every NSO filament has none) - then Wipe speed and Role-based wipe speed. Under the bridge rows: Smooth
speed discontinuity area and Smooth coefficient (Studio's Speed > Overhang speed). What each does in the print:
[PRINT-PLANNER.md "Scarf joints", "Wipe speed", "Smoothed speed changes"](PRINT-PLANNER.md), and
[SLICER.md "Seam position"](SLICER.md). Embedded seam headroom (`seam_embedded_headroom`, Studio 02.09.02's 10 mm; the templates predate it, so a missing key is 10) sits under Seam
position ([SLICER.md "Seam position"](SLICER.md)).

## Nozzle and quality (2026-11-25)

The owner has the A1 mini's 0.2, 0.4, 0.6 and 0.8 nozzles and the P1S's 0.2, 0.4 and 0.6, and asked for Studio's quality presets
("Extra Draft knocked an hour off") on the card. `nso-bambu-presets.js` is Bambu Studio 02.09.01.70's own profiles, flattened through their
inherits (`tools/nso_bambu_presets_make.py` regenerates it from the Studio tag):

- **a nozzle** is Bambu's printer preset for it laid over the 0.4 template: `nozzle_diameter`, the layer limits, the retraction (0.4 at
  0.2, 1.4 at 0.6, 3 at 0.8), `printer_settings_id`. On a 0.2 the filament's max flow is held to Bambu's Generic 0.2 presets' (PLA 1.6,
  PETG 1 mm^3/s). The P1S's start G-code differs by nozzle in three places, which the planner puts into the frozen start
  (`nozzleFrozen`): the header names the nozzle, at 0.2 and 0.6 the second chamber-fan line runs full over a 50 C bed, at 0.6 the purge
  line lays E25 / E1.166 (0.4: E15 / E0.7). The A1 mini's start is one text for every nozzle.
- **a quality** is Bambu's process preset for that printer and nozzle (the P1S's are the X1C's): what it changes of 0.20mm Standard -
  the layer height, line widths, speeds, walls, shells. 10 at 0.4, 8 at 0.2, 6 at 0.6, 5 at 0.8 (A1 mini). Picking a nozzle starts at its
  standard quality (0.10 / 0.20 / 0.30 / 0.40 mm); picking a quality starts every row at it - the filament, its rows and the project stay.
  A row changed afterwards is written over the preset, as over the profile.

An untouched card writes no preset: the template is 0.4 at its own 0.20mm Standard, and slices as before. `print-slice-check` 5f slices a
box on every nozzle of both printers: Bambu's standard quality, its line (0.22 / 0.42 / 0.62 / 0.82), its retraction, the file's
nozzle_diameter and slice_info, the P1S's purge (E25 at 0.6) and header; Extra Draft is layer_height 0.28; a nozzle with no profile is refused.
Not checked against a Studio slice at another nozzle yet - one from the owner would pin the start block and the speeds.

## Plate (2026-12-04)

The owner, going to a smooth plate (or tape) for clear PETG. **Plate** (Printer section, `slice-set-plate`, settings `plateType` ->
`curr_bed_type`): the printer's own plates (those its preset gives a bed temperature; the A1 mini has no Engineering Plate) - Textured PEI,
Smooth PEI / High Temp, Cool Plate, Cool Plate SuperTack. The bed is the filament's temperature for that plate (`bedKeyOf`); the file names it
(project_settings, the CONFIG_BLOCK, plate_1.json's bed_type, the start's `;curr_bed_type=` line); the start's texture offset
(`G29.1 Z-0.02` on the A1 mini, `-0.04` on the P1S - Bambu's "the nozzle was touching topmost of the texture when homing") is written on the
Textured PEI plate only (nso-print-planner.js `thaw`). A filament with no bed temperature for the plate (Bambu's PETG on the Cool Plate: 0)
is refused in words. Held by `print:slice` 3b.

The added filament's Starts as / Temp range / Remove panel is Calibrate's alone (the owner: "kinda funky on the print card").

## The 3MF carries the profile (2026-12-07)

The owner, trying the Unlayered slicer ("I think Bambu doesn't honor the pressure advance settings"), which cannot open a .gcode.3mf: the plate's
plain 3MF export (Export > .3mf, and G-scope's Export card) now writes the project settings a slice of the plate writes (app-print.js
`projectSettingsNow`: the printer's template, one filament slot unless painted in several, configOverlay - the filament preset, the
calibrated values, the plate, every row - and the filament's cooling), where it wrote the bare template. Pressure advance, which the slice
writes as M900, is also the filament's own enable_pressure_advance / pressure_advance in the project (not while the PA test steps it), so a
slicer opening the project uses it. Held by `print:calibrate-drive` (the export of Bambu PETG Basic at flow ratio 0.93, 250 C, PA 0.025).

## Plate and Object (2026-12-07)

The owner: "a toggle for plate/object, so it will cover both different parts tuning, as well as color changes with AMS" - Studio's
Global / Objects. **Settings for: Plate | Object** sits above the sections.

- **Plate**: the rows are the whole plate's, as before. Parts with settings of their own are listed under the toggle (n own, x takes
  them away).
- **Object**: the list holds the plate's parts; the picked one (or the piece selected on the plate) is shown in the rows - the plate's
  settings with its own over them. A row changed now is that part's alone: marked (an amber edge) with a back-to-the-plate button.
  Rows the whole plate shares are greyed. Plate puts the plate's rows back.

What a part can have of its own (`PART_KEYS`, app-print.js): walls, shells, fill density and pattern, the seam, ironing, and every
wave row (speed, spacing, flow, fan, cap, outline, one side, tie, acceleration, the speed test, the turns, the floors). Not the
printer, nozzle, layer height, filament and its temperatures, the speeds and fan the planner writes for the plate, supports, brim,
raft or the tests: one set a plate.

How it slices: a part's own (`model.nsoPrintOver`, row keys) rides on its piece (`printOver`); the build lays it over the plate's
settings and runs it through the same rows-to-slicer path (`objectSliceOver` -> `slicerOptions`); the slicer options that come out
different are the part's (`sliceOver`), and the slicer builds that part's layers with them (nso_slicer.js `P.partOver`). A wave's
acceleration rides on its path (`waveAccel`). The readout after a slice names the parts with their own; G-scope's report carries
each object's `ownOptions`.

Out and in: a project 3MF writes a part's own as Studio keys in model_settings.config (its Objects tab in Studio / Orca:
`nsoObjectConfigKeys`); a Studio project opened with objects' own settings gives those parts the rows they can have as their own.

**Fan** (2026-12-08, `partFan`, Print card above Fan test): a fixed fan % for the whole plate (-1: the filament's own, as before),
and a part's own in Object - "fan speed adjustable per part as well as layer" (the owner). A part with its own runs at it on every layer
from the filament's first fan layer, overhangs and bridges included; -1 as a part's own hands it back to the layer fan. The planner
sends an M106 at each part change (`objectFan`, nso-print-planner.js). Per layer stays with the Fan test row / Cooling bands.

Not yet: a filament (AMS slot) per object - next, with the plate's filament list on the card.

## Vase mode (2026-12-16)

The first row of **Strength**: **Vase mode (spiral, no seam)**, Studio's Spiral vase (`spiral_mode`). The part's bottom
layers print as the Bottom shell rows set them; above them every layer is the outer wall alone, and the nozzle climbs
steadily round it, a layer's height a loop, so the side is one continuous line with no seam, no retraction and no z hop.
One wall, no infill and no top, whatever Wall loops, Sparse infill density and Top shell layers say: the file is written
with `spiral_mode 1`, `wall_loops 1`, `sparse_infill_density 0%` and `top_shell_layers 0`, as Studio writes them, so
Studio opening it shows the vase it was sliced as.

- **Only the outside counts** (2026-12-17). A hole in a layer - a tube's bore, a cup modelled with its own walls - is
  ignored: the spiral is the outside outline, so an open-ended tube spirals too. Its bottom layers are its own wall's
  ring, filled. The model's wall thickness does not matter; the printed wall is one line, the Outer wall line width.
- **One piece, one outline.** A layer with two separate islands prints as an ordinary layer and the spiral starts
  again above it; a second piece on the plate (or supports) means every layer has a travel between them, so each
  layer's loop still climbs but the layers no longer run straight on.
- **No timelapse photo** on the spiral layers: the head going to the camera would leave the mark the spiral is there
  to avoid.
- The readout says how much of it ran as a spiral: `50 layers - ... - vase mode: 46 layers spiral`.

The slicer's side is in docs/SLICER.md "Spiral vase"; held by `npm run print:slice` (5h).
