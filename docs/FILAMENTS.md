# Filaments: printing something other than the template's PLA

The printer templates (`fixtures/bambu-templates/<printer>`) are PLA projects, and until this the
plate could only be sliced as PLA: 220 C, and a volumetric limit of 12 mm^3/s (A1 mini) or 21 (P1S).
The Slice card now has a filament and the numbers a filament is tuned by.

## The rows (the Print card: Filament under Printer, the rest under Printer and filament)

| Row | What it sets | Empty means |
| --- | --- | --- |
| **filament** | which filament: `Profile (PLA)` or one of `FILAMENTS` in `app-print.js` - at the top of the card, under Printer | - |
| **temp** | `nozzle_temperature` (every layer after the first) | the filament's own |
| **first layer** | `nozzle_temperature_initial_layer` | the filament's own |
| **bed** | the plate type's bed temperature, both layers | the filament's own |
| **max flow** | `filament_max_volumetric_speed`, mm^3/s: every speed is held under it | the filament's own |
| **temp step** / **every** | change the nozzle temperature by this much at every band of height | 0: off |
| **print speed** | every line of every layer but the first at this % of its speed, the max flow still holding it, before the slowing for layer time ("Keep moving") | 100 |
| **speed ramp** | no layer's speed more than this % over or under the layer beside it: the slowing for layer time eased in and out over the layers around a small one ("Keep moving") | the filament's own (CR-TPU 10; else off) |
| **cool wait** | a minimum layer time, s, kept by waiting off the part when slowing down cannot reach it ("CR-TPU prints straight up") | the filament's own (none since 2026-11-30); off |
| **cool pillar** | with a cool wait: a 6 mm pillar beside the part, printed first on each layer, the wait spent over it | the filament's own (none since 2026-11-30); off |

Picking a filament fills the four number rows with that filament's values; they stay editable.
`Profile values` puts everything back to the printer profile, the filament included. An untouched
card slices exactly as before: the same G-code, byte for byte (`print:slice` holds that).

## What a filament is (`FILAMENTS` in `app-print.js`)

- **keys**: its Bambu Studio filament keys, written over the template's on every filament slot, so
  the planner, the G-code's CONFIG_BLOCK, `project_settings.config` and `slice_info.config` all
  hold them (the last is what tells the printer what is loaded: `type="TPU"`).
- **cooling**: what it changes of NSO's cooling keys (fans, layer-time slowdown) - an object, or a
  function of the template when the printers differ.
- **printerKeys**: what that printer's own preset changes of the keys.
- **start**: its own filament start G-code, in place of the PLA filament's.
- **studioId**: the Studio preset the file names for that printer.

### Creality CR-TPU (95A)

No RFID, no Studio preset, and too soft for the AMS and the AMS lite: **external spool only**.
The keys are Bambu Studio's Generic TPU (`fdm_filament_tpu` > `Generic TPU @base`):
3.2 mm^3/s, 0.4 mm retraction, flow ratio 1, fan 100 %, printable 200 - 250 C. On top of them, the
owner's A1 mini temperature tower (2026-11-13, dried spool, 240 down to 210 C):

- **215 C** nozzle, **235 C** the first layer (since 2026-11-15; 235 throughout before). The tower
  said 240 - 235 for walls and 210 - 215 for bridges; the string test and the roof prints below settled
  it at 215 once the slicer printed islands one at a time and anchored its bridges.
- The bed on the A1 mini is Studio's own for it, which is what that tower printed on: **30 C**
  (`Generic TPU @BBL A1M`).
- **On the P1S it is the owner's own Studio preset** (Generic TPU with their edits; their slice of
  2026-11-18, a squishy cube, kept slim as
  `fixtures/print-planner/p1s-0.4/studio-owner-cr-tpu-squishy.slim.gcode.3mf`): **220 C**, the first
  layer too; bed **30 C** on every plate; **3 mm^3/s**; the fan **40 - 65 %** (Studio's Generic TPU:
  100); overhangs past 50 % at **70 %**. Its start G-code is Generic TPU @base's: no chamber-fan
  line at a 30 C bed. The A1 mini's 215 is not carried over: the P1S prints as the owner set it up.

Not yet measured for this spool: the real max flow (3.2 / 3 are Studio's conservative values) and
the flow ratio. The A1 mini prints used a 1.5 mm retraction typed into the row; the filament's own
is still Studio's 0.4.

When sending: untick the AMS, and turn off flow dynamics calibration (Bambu's advice for TPU).

### ELEGOO PETG

An ELEGOO spool, printed from the owner's Studio slices (kept slim as
`fixtures/print-planner/a1mini-0.4/studio-owner-elegoo-petg.slim.gcode.3mf` and
`fixtures/print-planner/p1s-0.4/studio-owner-generic-petg.slim.gcode.3mf`), both from Studio's
Generic PETG (`fdm_filament_pet`): printable 220 - 270 C, density 1.27.

| | A1 mini (`ELEGOO-PETG-A1mini`, from `Generic PETG @BBL A1M`) | P1S (`Generic PETG`, untouched) |
|---|---|---|
| Nozzle | 245 C, first layer too (owner's) | 255 C, first layer too |
| Max flow | 10 mm^3/s (owner's) | 12 mm^3/s |
| Flow ratio | 0.95 | 0.95 |
| Bed (textured) | 70 | 70 |

**The P1S went back to Generic PETG (2026-11-20).** The owner's second P1S PETG print, a desk
hanger on Studio's Generic PETG as it is, came out a little better than their ELEGOO-PETG preset
(245 C, flow ratio 1, bed 75 after a 70 first layer), so the P1S now prints Studio's own values and
the file names `Generic PETG`. The A1 mini keeps the owner's preset until it has printed PETG
against Generic too.

Both: the fan off for the first 3 layers, then 40 - 90 % between a 30 s and a 12 s layer, slowing to
20 mm/s at most; overhangs past 10 % at 90 %; no aux fan. The start G-code turns the chamber fan to
180 over a 60 C bed (255 over 80), then two empty lines. Retraction is the printer's (0.8 mm): the
presets leave it unset. It is not marked external: it can feed from the AMS.

### The owner's presets are checked against their slices

`tools/print-slice-check.js` section 5a holds each of those three slices against NSO: every Studio
key the filament writes is the preset's value, the fans are the preset's, the start block and the
filament's own start G-code are Studio's line for line, the card's rows start at the preset, and a
plate slices with it. (The A1 mini PETG slice also caught the bed-mesh box: Studio writes six
significant digits, `Y4.06651`, where NSO wrote four decimals.)

## The start block follows the filament

The frozen start block (`fixtures/print-planner/<printer>/frozen.json`) was Studio's expansion of
`machine_start_gcode` for PLA, with PLA's numbers in it as text. A 3.2 mm^3/s TPU sent through it
would have been purged at PLA's 12 - 15 mm^3/s before the first layer. What the template computes
from the filament is now a token (`tools/print-planner/freeze.js` has the list and each rule):

| Token | Template expression | PLA, A1 mini | CR-TPU |
| --- | --- | --- | --- |
| `{FTYPE}` | `filament_type` | PLA | TPU |
| `{FLUSHF}` | `flush_volumetric_speeds / 2.4053 * 60` | F299.339 | F79.8237 |
| `{FLUSHT}` | `flush_temperatures` | 240 | 250 |
| `{OW*60}` `{OW*100}` `{OW*400}` | the purge line's feeds, from `outer_wall_volumetric_speed` | F720 / F1200 / F4800 | F192 / F320 / F1280 |
| `{PLA?a:b}` | `{if filament_type == "PLA"} a {else} b {endif}` | a | b |
| `{?PLA}` `{?PLAHOT}` | a line the template writes only for PLA (and a bed over 45) | kept | dropped |

`outer_wall_volumetric_speed` is the outer wall's speed times its bead, never over the filament's
limit. The PLA slice only shows the PLA side of each `{PLA?a:b}`; the other side is read off
`machine_start_gcode` in the printer's template and stated beside its rule. `freeze.js` still
thaws each block with the slice's own values and requires the slice's own lines back, so PLA is
unchanged (`print:planner`).

**The TPU side is checked against Studio on both printers.**
`fixtures/print-planner/<printer>/studio-generic-tpu-tower.gcode.3mf` is the owner's temperature
tower as Studio 02.09.01.70 sliced it: Generic TPU @BBL A1M at 240 C on a 30 C bed for the A1 mini,
Generic TPU at 240 C on a 35 C bed for the P1S. `print:slice` (3c and 5) thaws NSO's start block
with each slice's numbers and requires Studio's lines back (472 and 269), and the filament start
G-code after it. The P1S slice is why a `{?PLA}` line is absent for another filament, not empty:
Studio's TPU start has none of the PLA fan block's four lines.

The planner also reads the filament's own retraction (`filament_retraction_length`, where it is
not `nil`): Studio's TPU slice retracts 0.4 mm while its CONFIG_BLOCK still says
`retraction_length = 0.8`, and NSO writes the same. The CONFIG_BLOCK holds a changed per-filament
value once per slot.

## Temperature steps

`plan(res, { tempSteps: { stepC, bandMm } })`. A layer whose underside is at or above
`n x bandMm` prints at `nozzle_temperature + n x stepC`; the first layer keeps its own
temperature. Each change is one line at the layer change:

    M104 S235 ; NSO temperature step

M104, not M109: the nozzle does not park on the part while it settles. A step that leaves the
filament's `nozzle_temperature_range` is refused with the height it happens at, not clamped. The
card's readout lists the bands as written, and `stats.tempBands` holds them.

A temperature tower is then any model: temp 240, temp step -5, every 10 mm.

## Bridges and stringing

Seven more rows on the Print card (2026-11-14). The first three are the process's and start at the
printer profile's values; the other four are the filament's, and an empty one is the filament's own.

| Row | Section | Bambu key | PLA profile | CR-TPU |
| --- | --- | --- | --- | --- |
| **Bridge speed** | Quality | `bridge_speed` | 50 mm/s | 50 (prints at 39.3 over open air) |
| **Bridge flow** | Quality | `bridge_flow` | 1 | 1 |
| **Bridge temp** | Quality | NSO's own (see below) | off | off |
| **Flow ratio** | Printer and filament | `filament_flow_ratio` | 0.98 | 1 |
| **Retraction length** | Printer and filament | `filament_retraction_length` | 0.8 mm | 0.4 mm |
| **Retraction speed** | Printer and filament | `filament_retraction_speed`, `filament_deretraction_speed` | 30 mm/s | 30 mm/s |
| **Z hop** | Printer and filament | `filament_z_hop` | 0.4 mm | 0.4 mm |

- **A bridge's speed is the row's, never over what the filament's max flow allows its strand.**
  Over open air the strand is a line of the layer's height (0.45 x 0.2): at 3.2 mm^3/s that is
  39.3 mm/s, so for CR-TPU only a Bridge speed under 39.3 changes anything. Over sparse infill it is
  the round strand of the nozzle's diameter (25.5 mm/s). Bridge flow scales either. The card says
  so under the rows when the max flow is what holds the bridges.
- **The retraction rows are the filament's own keys**, as Studio writes them: the printer's
  `retraction_length`, `retraction_speed` and `z_hop` stay as they are in the file, and the planner
  uses the filament's where it names one (`settingsFrom`: `own()`).
- The readout after a slice gives the numbers as printed:
  `bridges 12 mm/s (flow 0.9), flow ratio 1, retract 0.8 mm at 30 mm/s, z-hop 0 mm`.
- Saved settings keep all six.

Not built: "avoid crossing walls" on travels, and wipe distance as a row.

### What the first prints said (CR-TPU, A1 mini, 2026-11-14)

- **Slower bridges are worse.** Bridge speed 12 against the default's 25.5 mm/s left the strands
  hanging in curls: a soft strand laid slowly has no tension on it.
- **The direction was wrong, and that was most of it.** The level's roof is 30 mm long and 8 mm
  deep, open on both faces: only the two pillars hold it. Studio lays that bridge lengthwise,
  pillar to pillar (lines up to 31 mm). NSO laid it at the solid infill's 45 degrees, lines
  8 - 11 mm long with both ends in the air: those are the loops. The slicer now lays a bridge over
  open air across its gap (docs/SLICER.md "A free bridge's direction").
- **Temperature is second.** In Studio's tower, with the bridge laid right, the 210 C band bridged
  clean and the 235 - 240 C bands sagged.
- **The second print (direction fixed, Bridge temp 215):** most of the bridge drew tight; the first
  perimeter over the gap hung low, and the bridge still drooped as a bundle. The file against
  Studio's, same layer: NSO printed the walls over the gap at 10 mm/s in 0.2 mm moves where Studio
  prints each as one move at the bridge's speed, and laid the bridge as a 0.4 mm round strand at
  25.5 mm/s where Studio lays a line of the layer's height at 41.6. Both are Studio's now
  (docs/SLICER.md "A wall over a gap", "A bridge's strand, by its kind"). An untouched CR-TPU
  bridge over open air prints at 39.3 mm/s.
- Retraction 0.8 mm against 0.4 did not change the stringing.

## Bridge temperature

**Bridge temp** (Quality; empty: off) prints a layer's bridges at their own nozzle temperature,
**changed while printing** - an M104 at the layer change, no stop - as the printer's touchscreen
changes it (the owner, 2026-11-30: "Any temp changes should happen realtime, rather than stop ->
change temp -> continue"). A hotend takes 10-12 s to swing 20 C, so the change into a stretch is
written `BRIDGE_TEMP_LEAD` (1) layer early, the nozzle cooling while it prints the layer under the
bridges (`opts.bridgeTemp`):

    ; NSO bridge temperature: 212 for the bridges
    M104 S212

Until 2026-11-30 the change was made off the part: lifted, parked at the A1 mini's purge spot,
M109, primed and wiped - a stop on every change, the same ooze-and-drag the cool wait gave TPU, and
the A1 mini only. Now any printer.

- **A whole stretch, one change in and one out** (the owner's first print with it, 2026-11-14,
  cooled for the bridge lines and came back up for the fill beside and over them, layer after
  layer: six changes on one tower level). A layer with bridges prints whole at the bridge
  temperature - its walls over the gap and its fill too - and so does the layer over it, which is
  laid straight onto the bridge. The layer after that an M104 brings the layer's own
  temperature back (`... 235 after the bridges`). Both changes are made at a layer change.
  Stretches two layers apart or less are one.
- **Only a bridge over open air counts** (the slicer's `path.free`), 10 mm of it or more in the
  layer. A bridge over sparse infill is held from below every few millimetres and prints well hot;
  it used to cost a pair of waits near the top of every part.
- The change is outside every object's M624 / M625, so skipping an object does not skip it.
- With temperature steps, "after the bridges" is the band's temperature.
- **From a layer on** (the card's **Bridge temp from layer**, `opts.bridgeTempFrom`; the preview's
  layer numbers, the first is 1): every layer from that one to the top prints at the bridge
  temperature - one change going in (a layer early), none coming out. For a part whose walls want it
  hot and whose roof wants it cool: the owner's CR-TPU tower level of 2026-11-15, 235 C (240 the
  first layer) for the walls under the roof and 215 from layer 36, the layer after the cone's tip,
  through the bridge and the roof. Empty: only the bridges' own stretches. It needs a Bridge temp.
- Refused, in words: a bridge temperature outside the filament's range.
- The changes cost no time. The readout: `bridges at 215 °C on 1 layer: 2 nozzle temperature changes while printing`.
- The owner's tower level: two changes a level (in at the roof's bridge layer, out two layers on).

Not printed on the fly yet. What a print has to show: whether one layer's lead is enough for the
nozzle to have cooled by the bridge (on a small layer it may not be).

## Stringing: what the string test said (2026-11-14)

The owner printed a two-cone string test in CR-TPU on the A1 mini five ways. The baseline (235 C,
0.4 mm retraction, 0.4 mm Z hop) was clean for the bottom two thirds and strung where the layers get
small. 225 C was worse, from the first layers up; 245 C was no better; no Z hop was no better. What
changed it was the slicer's order - one island, then the next (docs/SLICER.md) - which takes the
cones from five crossings a layer to one. With that order the cooler prints won: 210 and 220 were
nearly clean (210 bonded solid, no give when pulled apart), 215 between them, and 235 strung top to
bottom.

### Locked: 215 C, no bridge temperature (2026-11-15)

A tower level at a flat 210 and then 215 C (Bridge temp off) dropped the roof's lines into the window.
The roof was not anchored: its bridge lines stopped at the gap's edge, and a strip was left open along
the front wall (docs/SLICER.md "A bridge reaches onto what holds it", "A bridge fills its gap wall to
wall"). With both fixed the same level at a flat 215 printed the owner's best bridge so far, the
window's inside clean; a little sag on the front lip. So CR-TPU prints at 215 (first layer 235) and
asks for no bridge temperature of its own. Bridge temp stays on the card for a job that
wants it.

### No fill piece under 1 mm (2026-11-15)

CR-TPU carries one slicer rule of its own (`slicer: { shortFillMm: 1 }`): a fill piece shorter than
1 mm is not laid, so no prime and retraction is spent on a crumb at a corner (docs/SLICER.md "No
crumbs"). The owner's lead-in print of the tower level had the back edge clean but a looser lip than
the clean-lip print before it, whose layers below the roof it matches move for move: what changed
there was the print, not the file.

### Retract before wipe (the card's row, `filament_retract_before_wipe`)

Bambu's profiles pull the retraction along the wipe: the nozzle moves back over the wall it has just
laid while the filament comes out of it. On a small hot TPU layer that is a nozzle still under
pressure dragging through soft plastic. The row is Bambu's `retract_before_wipe`, a per cent: that
share is pulled standing still at the end of the line (`G1 E-.4 F1800`), then `; WIPE_START`, and
the rest along the wipe. At 100 the wipe is bare moves. Empty is the filament's own (0 so far, for
every filament: not printed yet, so not CR-TPU's own). `nso-print-planner.js` `flushRetract`,
`S.retract.beforeWipe`; checked in `print:slice` 3c.

## The filament holds its dials

The owner (2026-11-14): TPU is what made these dials necessary, so they belong to the filament -
picking it is all a TPU job should need, and nothing outside that filament moves.

A `FILAMENTS` entry has, beside its Studio keys, `tune(config)`: its own values for the rows that
are not a filament key in Studio - **Bridge speed**, **Bridge flow**, **Bridge temp**. Those three
rows now work like the other filament rows: empty is the filament's own, picking a filament fills
them in, and a number typed in wins. For Bridge temp, 0 is "none" whatever the filament brings.

| | Profile (PLA) | CR-TPU, A1 mini | CR-TPU, P1S |
| --- | --- | --- | --- |
| Bridge speed | the profile's 50 | 50 | 50 |
| Bridge flow | the profile's 1 | 1 | 1 |
| Hanging wall speed | the bridge's speed | the bridge's speed | the bridge's speed |
| Bridge temp | none | none (it prints at 215) | none (no park moves written) |

- CR-TPU carried a Bridge temp of 215 on the A1 mini from 2026-11-14 (its nozzle was 235) until
  2026-11-15, when 215 became its nozzle temperature.
- On a printer with no park moves the filament asks for no bridge temperature, so CR-TPU still
  slices for the P1S; only a number typed into the row there is refused.
- What a slice is made with is `bridgeTempOf(config, settings)`; the card's note under the filament
  rows says what the filament brought.
- A tested value goes into the entry's `keys` (a Studio filament key) or its `tune` (the rest), with
  the print it came from beside it. Saved settings are still there for a job's own levers.

## Hanging wall speed (the card's row, 2026-11-15)

A wall that hangs over open air from end to end - the edge of a roof over a window - is found by the
slicer the way overhangs are (`spanPieces`, `path.span`, docs/SLICER.md "A wall over a gap") and
printed at the bridge's speed, as Studio prints it. For CR-TPU that is the max flow's 42 mm/s, and the
front lip of the owner's 215 level sagged there; his Studio reference printed those walls at 10.

**Hanging wall speed** (Quality, beside the bridge rows) slows just those walls: empty is the
filament's own (none brings one), else the bridge's speed; never faster than the bridge's
speed, and the max flow still holds it. The bridge lines keep their speed (slower bridges curled on
TPU), and walls that only partly hang keep the profile's overhang speeds (10 mm/s at 75-100 %). The
readout says "hanging walls 10 mm/s" when it applies. `app-print.js` `hangSpeedOf`, the planner's
`opts.hangSpeed` / `S.speed.hang`; checked in `print:slice` (the doorway).

CR-TPU carried 10 of its own for one print (2026-11-15): the lip no better, the bridges worse. So it
has none - its hanging walls print at the bridge's speed, as Studio's do - and the row stays for a
job that wants it.

## Bridges before the walls (`bridgeFirst`, being printed, 2026-11-15)

The owner watched the nozzle bend a CR-TPU lip down: on the roof layer the walls go first, the front
and back ones hanging over the window, and the bridge's first line then runs 0.36 mm beside the inner
one - the nozzle's face rides over the soft lip, presses it down, and the bridge welds it there. The
same at the slot over the cone. The slicer's `bridgeFirst` lays a layer's open-air bridges before its
walls (`nso_slicer.js`, before `islandOrder`), so the bridge is anchored on what holds it and touches
nothing, and the hanging walls are laid against a sheet. Off by default (walls first, as Studio);
settings `bridgeFirst: true` turns it on. Not on the card or in any filament yet: one print decides.

## A printer and a filament (the goal, 2026-11-23)

The owner: find clean print settings for every filament tested, on each printer, and save them as NSO's defaults - support settings
included - so that picking the printer and the filament, ticking Supports or not, and pressing Slice prints well. What a filament has been
proven to need on a printer goes into its entry (`keys`, `printerKeys`, `cooling`, `tune`), with the print it came from beside it.

| | A1 mini | P1S |
|---|---|---|
| Profile (PLA) - the owner's PLA is Bambu PLA Basic on both | the template (Generic PLA, 12 mm^3/s: to become PLA Basic after the mini's service, then its own flow bars) | Bambu PLA Basic, **30 mm^3/s** (the flow bars, 2026-11-26: walls held to 36, a faint line where 28 stepped to 30; Bambu's 21) |
| CR-TPU 95A | 215 / 235 C, bed 30, slicer rules (temperature tower, string test, roofs); **supports: Top Z 0.2** (the shelves, 2026-11-25) | the owner's preset: 220 C, bed 30, fan 40 - 65 % |
| ELEGOO PETG | the owner's preset 245 C, 10 mm^3/s; **supports: Top Z 0.33** (Supporttest, 2026-11-23) | Generic PETG 255 C, **16 mm^3/s** (the flow bars, 2026-11-26: long walls clean to 32, corners rough from 11.9 mm - the 18 band - so 16, two under; Generic's 12 before); supports: Top Z 0.33 |

**NSO's baseline support gap is 0.33 mm** (`nsoBaseline` in `app-print.js`, written into each printer's template as it is fetched, so
every filament and the card start there; a template or project with its own number keeps it, and it stays over the fine quality presets'
own 0.06 - 0.18). The owner's PLA test on the P1S (2026-11-24: 0.2, 0.26, 0.28, 0.30, 0.33): 0.33 is the least that **released** - every
smaller gap left little tree tips welded on; at 0.33 easy on obliques, fair on slopes, pliers in tight spots. With PETG's Supporttest
(below) it is the baseline for both. For CR-TPU 0.33 is too close (the owner: TPU will not let go there) and the Supporttest
too hard a first test: `models/tpu-support-ladder` is four flat shelves at 0.4, 0.6, 0.8 and 1.0, one gap each (a support object's own
`supportGapMm`), sliced in CR-TPU on the A1 mini - its print sets CR-TPU's own gap. Printed 2026-11-25: all four peeled off about equally, no loose strands.
NSO had rounded each gap up to whole part layers (0.21 - 0.40 all print 0.4 at 0.2 mm layers), so the 0.4 shelf is the 0.33 baseline as NSO
prints it - CR-TPU releases there. **Exact top gap** (support rows, `supExactGap`) now prints a gap to the dot: the support's own layers end
the gap under the part. Then: 0.36 - 0.39 exact peeled off equally too; **0.2 (one layer of air) peeled off and
left the smoothest underside**, a little sticky at the edges; four interfaces at 0.2 (the default, closed crosswise, closed one way, closed
concentric) with a 20 s interface wait could not be told apart. **CR-TPU's own support gap is 0.2** (`tune`: `supTopZ`), the default
interface, no wait. Then exact gaps under it (2026-11-26: 0.05, 0.1, 0.15, 0.2): 0.15 still peeled, 0.1 and 0.05
did not, and 0.15's underside could not be told from 0.2's - **0.2 stays**, a margin over where peeling stops.

Still open: supports for CR-TPU against a print, and the PETG Supporttest printed from NSO's own slice.

### CR-TPU prints straight up, and waits for a thin layer to set (2026-11-25)

The owner's capsule (a tall stem narrowing to 1.5 mm necks, CR-TPU on the A1 mini) wound into a knot at the same height twice. The G-code
climbed every layer; the part did not: each neck layer printed in about 2 s even at the 10 mm/s floor (the filament asks for 8 s), so the
tip was still soft when the nozzle came back, bent under it and gathered the plastic into coils. Every layer also wiped across the neck and
spiralled up and back over it.

- **No wipe, no z hop**: CR-TPU's `keys` carry `filament_wipe = 0` and `filament_z_hop = 0`. The retraction stays (0.4 mm, one pull).
  The Z hop row puts a lift back for a job that wants one.
- **Cool wait** (the card's row under Printer and filament, `coolWait`, s; CR-TPU's `tune`: 8): a layer that still prints faster than this
  once slowed to `slow_down_min_speed` is followed by a wait off the part - retracted, 1 mm up, 10 mm off the layer's outline in X, a
  `G4 P` for what the layer lacks, the fan still on - and the next layer's own travel brings the nozzle back down. No filament is spent
  (a sacrificial pillar beside the part would spend some; this is the owner's "smallest amount"). The print's time counts the waits;
  the readout says how many layers waited and for how long. 0 turns it off; empty is the filament's.

On the capsule rebuilt from Studio's G-code, the necks print in about 1 s and wait about 6 s; the 10 mm body about 4 s and waits about 4 s.

- **Cool pillar** (the card's select under Printer and filament, `coolPillar`; CR-TPU's `tune`: on). The owner, the same day: coming back
  from a wait - or from the wiper - brings a glob back with it, and a pillar gives more control. With a cool wait, the app slices the plate
  once, finds the last layer that would print faster than the wait at `slow_down_min_speed` (its length over that speed), and slices again
  with a **6 mm square pillar 12 mm to the right of the parts** (else the left; none when the bed has no room) up to that height
  (`coolPillarFor` in `app-print.js`). The planner (`opts.coolPillarObj`) prints the pillar first on each layer, waits what is still
  lacking hovering 1 mm over the pillar's first point, comes down onto it - the ooze goes into the pillar - and then goes to the part
  clean. The pillar is no piece of the owner's: it is left out of the result's labels and objects, and the readout's time includes it.
  On the rebuilt capsule: about 2.5 g of pillar (the part is 1.8 g), the waits down from about 40 min to about 3 min, the same 1 h 26 min.
  "Off" keeps the wait 10 mm off the part.
- **Brace every** (the card's row, `braceEvery`, mm; any filament, off by default). The owner's capsule got further with pauses alone,
  then the nozzle dragged the cooled 1.5 mm tip round in circles: past a height, cooling is not the problem, stiffness is. The pillar
  becomes a printed steady rest: **8 mm square, 4 mm off the part**, as tall as the part's last link, and every `braceEvery` mm a
  **1 x 0.6 mm link** (three layers) from its face to where the first slice's outer wall crosses the pillar's line, 0.4 mm into that wall.
  The column and its links are one stack of prisms (a link's layers a T), so no two shells overlap. Clip the links off afterwards.
- **Pause at** (the card's row, `pauseAt`, mm): before the first layer at or over each height the nozzle retracts, lifts 5 mm, parks
  (the A1 mini's purge spot; elsewhere the plate's back-left corner) and `M400 U1` pauses the printer. For the steady chuck
  (`models/steady-chuck`): a printable three-jaw steady rest, dropped over the stem by hand at a pause.
- **A flow test needs straight sides.** On a ring the printer never reaches the speeds the bands ask: a 40 mm ring in 160 segments turns
  2.25 deg at each joint, and Bambu's 9 mm/s jerk holds a joint like that to about 229 mm/s (9 / the turn in radians) - PLA's rings sounded
  the same from bottom to top, PETG's sped up only through its first bands. `models/flow-test` now has bars: three 110 x 14 mm hollow bars,
  whose long sides reach the asked speed (10000 mm/s^2 gets to 487 mm/s in 12 mm).
- **The corners decide.** A bar's long side shows where the hotend stops melting; its corners show where the nozzle's pressure stops
  keeping up with the braking. PLA Basic held both to 36. ELEGOO PETG held its long walls to 32 but its corners only to about 18. A part is
  mostly corners and curves: the max flow is where the corners still hold, less a little. Better pressure advance (Bambu's flow dynamics
  calibration) may raise PETG's corners - a test for later.
- **Flow test** (the card's row, `flowTest`: start, step, every mm): a max-volumetric tower from any model. From the second layer every
  line of a band prints at exactly that flow of filament through the hotend (the bead times the flow ratio), whatever the feature's speed
  or the filament's max flow, with no slowing for layer time (`opts.flowTest` in the planner). Each band is marked in the file and the
  readout. `models/flow-test`: a 50 mm tube with a band table.
- **No cool wait after a layer of supports alone** (2026-11-26): with independent support layer height a support's own layers fall
  between the part's, and each is tiny - the owner's supp_test in CR-TPU stopped 1 - 2 s off the plate on 15 of them under its trees.
  The cool wait now follows only a layer with some of the part in it.
- **A support ring with no wipe** (2026-11-26): the owner's CR-TPU trees (supp_test, A1 mini) split straight up their seams - one-wall rings,
  every seam over the last, each stopping 0.06 mm short (the seam gap) with no wipe forward to seal it, the very split the wipe had cured on
  the P1S's PLA trunks. The slicer now starts every support ring further round each layer (`supportSeamStagger`), and with no wipe the planner
  runs a support ring 0.3 mm past its own start (`SUPPORT_RING_OVERLAP_MM`); `npm run support:exact-gap` checks it. Filaments that wipe are unchanged.
- With no z hop, the timelapse hook's way back is now always a travel of its own: a top run's glide after the hook had gone at the hook's
  F18000 (found on the pillar's top).

### Keep moving: no waits, a speed ramp (2026-11-30)

The owner, on small CR-TPU prints: *"The cooling waits and towers are ultimately ruining prints. We can't just hold off of a print while the
filament oozes. There's gotta be a way to speed up and slow down an entire print in increments."* So CR-TPU no longer brings a cool wait or a
cool pillar (both stay as rows, off unless typed), and:

- **Slower floor.** CR-TPU's `slow_down_min_speed` is 3 mm/s (its Studio preset's is 10, NSO's one departure from it): a small layer slows
  further instead of stopping. A 3 mm neck now takes about 7.5 s a layer at 3 mm/s, where at 10 it took 2 s and waited out the rest. A layer
  too small for even that keeps moving and prints short of 8 s - no wait.
- **Speed ramp** (`speedRamp`, % a layer; CR-TPU's `tune`: 10). Each layer's own slowdown is worked out first (its speed cap, or
  quality_first's factor), then no layer is allowed more than (1 + ramp) x the cap of the layer beside it, both ways: the print slows down
  over the layers before a small section and speeds up again over the layers after, rather than crawling for one layer and jumping back. The
  floor still holds, bridges keep their own speed, the first layer is its own. At 10 % a layer the climb from 3 mm/s back to 40 mm/s takes
  about 27 layers (5.4 mm at 0.2): the price is time - the test hourglass (20 mm blocks, a 3 mm neck 4 mm tall) goes from 21 min to 63 min
  at 10 %, 42 min at 25 %. The readout says how many layers were eased. `npm run print:slice` checks the speeds layer to layer.
- **Print speed** (`speedPct`, %): the whole print faster or slower in one row - every line but the first layer's at that share of its speed,
  never over the max flow - before the slowing for layer time, so a small layer still slows to the same floor.

### Next: bridges instead of supports (the owner, 2026-11-25, for a session of its own)

The owner watched the P1S lay a 54 mm PLA bridge flat with no support; NSO's Max bridge length starts at 0 (every bridge supported). To weigh,
once each filament's max flow is known (it bears on bridge and support speeds): (1) a per printer x filament bridge length, behind a
"Bridge instead of support" checkbox; (2) posts every ~40 mm under a longer span instead of a full support; (3) better bridges (speed, flow,
fan, bridge temperature) to push the length up; (4) a steeper support threshold where overhangs hold. First a test plate: bridges 20 - 80 mm
and an overhang fan 35 - 60 deg, no supports, PLA on the P1S, then PETG and CR-TPU.

### PETG's support gap (`tune`: `supTopZ` 0.33)

The owner's Supporttest in PETG on the A1 mini, from Bambu's slice at a 0.33 mm top gap: every support broke off cleanly or fell off.
NSO's gate on the same piece (`npm run support:gate-petg`, docs/SUPPORT-FLOW.md 4b'): at 0.33 NSO's interface is Bambu's - two layers of
air under all of the contact; at the profile's 0.2 most of it had one, which PETG welds to. A filament's `tune` may now hold support rows
(`FILAMENT_SUP_ROWS`, the Top Z distance so far): picking the filament puts its value in the row, and a number typed there afterwards wins.

## Bambu's own filaments: PLA Basic, Glow, Matte, Silk; PETG Basic, Matte (2026-12-02)

The owner: the exported file said Bambu PLA Basic (the P1S template) or Generic PLA (the A1 mini's) whatever was loaded, and a pre-sliced
file cannot be changed in Studio (any change throws its G-code away) - *"add the proper filaments from the Bambu presets so the file reads
the same, and AMS selections store properly"*, then *"add PETG Basic and PETG Matte as well"*. The owner's PLA is Bambu PLA Basic; the Glow
is Bambu PLA Glow, RFID, on the A1 mini with a hardened steel nozzle (Bambu's own prompt when it was loaded). ELEGOO PETG and Creality CR-TPU
are the only other brands.

**Where they come from**: `tools/nso_bambu_filaments_make.py` reads Bambu Studio 02.09.02.62's presets (the owner's Studio), flattens each
through its `inherits`, picks for each printer the one preset of that filament that lists the printer's 0.4 nozzle (never a guessed name),
writes a number as Studio writes it into a project (`12.0` -> `12`), and writes `nso-bambu-filaments.js` (per filament and printer: the preset's name and every key a
template holds) and `fixtures/bambu-filaments/bambu-filaments.json` (the whole flattened presets). `app-print.js` `bambuFilament()` makes
each a `FILAMENTS` entry; `print:calibrate` section 8 holds every key of every slice against the fixture. To add one: a line in the script's
`FILAMENTS`, an `<option>`, a line in `bambuFilament`'s list; run the script.

| | A1 mini (0.4) | P1S (0.4) |
|---|---|---|
| Bambu PLA Basic | `Bambu PLA Basic @BBL A1M`, GFA00: 220 C, 21 mm^3/s, fan 60 - 80 % | `Bambu PLA Basic @BBL P1S 0.4 nozzle`, GFA00 - the owner's **30 mm^3/s** kept (`own`) |
| Bambu PLA Glow | `Bambu PLA Glow @BBL A1M`, GFA12: 220 C, 18 mm^3/s, fan 50 - 100 %, hot plate 65, `required_nozzle_HRC` 40 | `Bambu PLA Glow @BBL X1C`, GFA12: 18 mm^3/s, HRC 40 |
| Bambu PLA Matte | `Bambu PLA Matte @BBL A1M`, GFA01 | `Bambu PLA Matte @BBL P1S 0.4 nozzle`, GFA01 |
| Bambu PLA Silk | `Bambu PLA Silk @BBL A1M`, GFA05 | `Bambu PLA Silk @BBL X1C`, GFA05 |
| Bambu PETG Basic | `Bambu PETG Basic @BBL A1M 0.4 nozzle`, GFG00: 245 C, 13 mm^3/s, flow 0.94, fan 30 - 50 %, plate 70 | `Bambu PETG Basic @BBL X1C`, GFG00: 255 C (first layer 245), 15 mm^3/s, flow 0.95, fan 20 - 40 % |
| Bambu PETG Matte | `Bambu PETG Matte @BBL A1M 0.4 nozzle`, GFG03: 255 C, 13 mm^3/s, flow 0.94, fan 30 - 50 %, plate 70 | `Bambu PETG Matte @BBL P1P 0.4 nozzle` (Bambu files the P1S's there), GFG03: 250 C (245), 15 mm^3/s |

- **What the file says**: `filament_settings_id` the preset, `filament_ids` / slice_info's `tray_info_idx` Bambu's id - what the AMS slot
  mapping and the printer's stored flow dynamics go by - and every preset key the template holds. The cooling is the preset's, read off
  the overlaid config (`profileCooling`).
- **The start G-code**: the preset's own text in the file's settings, and expanded for the plate's temperature by the planner's Studio
  template reader (`studioTemplate`): Bambu's A1 mini PLA sets the aux fan at 200 over a 55 C bed, PETG at 180 over 60.
- **PETG's support gap** is 0.33 (`tune`), as ELEGOO PETG's.
- **The nozzle's material**: Calibrate's **Nozzle is** (kept per printer) is a slice setting (`nozzleMat`): hardened steel writes
  `nozzle_type = hardened_steel` (listed as the printer's change) where the template has the key - the A1 mini's does, the owner's P1S project
  does not. Studio checks it against a filament's `required_nozzle_HRC`. A filament asking for more than stainless (Glow's 40) on a nozzle
  set as stainless says so under the filament rows.
- The presets are the 0.4 nozzle's: another nozzle keeps the 0.4's filament preset (Bambu's 0.2 / 0.8 ones change the max flow).
- **Profile (PLA)** stays the template's (byte for byte: `print:slice`).

**Held against the owner's own Studio** (2026-12-02): the owner sliced a cube in each of the six on the A1 mini in Bambu Studio 02.09.02.62
(0.20mm Standard, Textured PEI). Every filament key both files hold (about 130 each) is the same in NSO's file, and so is the expanded filament
start G-code, line for line (`print:calibrate` section 9; the slices' keys and start blocks kept in
`fixtures/bambu-filaments/studio-a1mini-slices.json`). The one difference found was a number's form (`filament_dev_chamber_drying_time`
12.0 in the preset, 12 in Studio's project), now written as Studio writes it. Their Studio writes a few keys the A1 mini template (an
older Studio's) does not hold (`effect_plate_temp`, `filament_idle_travel_cooling_enabled`, `filament_pre_heating_enabled`, ...); Studio fills
them when it opens the file. It writes no `nozzle_type`: in Studio 02.09.02 the nozzle comes from the printer (the owner: "the nozzle
selection is on the printer itself, which is synced to studio"). NSO's file says hardened steel where the A1 mini template held stainless; the
filament's `required_nozzle_HRC` is in both.

## Calibrate (2026-12-01)

The Print card's Calibrate section prints a test for each setting in turn and keeps what it found per printer, nozzle (size and material),
filament and spool, filling the rows as the filament's own would ([CALIBRATION.md](CALIBRATION.md)). A value that holds for every spool of a
filament still belongs in its entry here, with the print it came from.

## Adding a filament

A Bambu filament: see "Bambu's own filaments" (the generator). Another brand: one entry in `FILAMENTS` (`app-print.js`) and one `<option>` in
`#slice-set-filament` (`index.html`). Start from the Studio profile it inherits, then put measured values on top and say
where they came from. `tools/print-slice-check.js` section 3c is the pattern for its checks; with a
Studio slice of the owner's own preset, add it to section 5a (a slim copy: through the first layer,
the end and the settings).

## Your own filaments (2026-12-04)

The owner: "an off brand PETG on the mini right now - can you make an 'add filament' option to the filament dropdown, so I can add filaments
and go into calibration?" Both Filament lists (the Print card's and the Calibrate panel's) end in **+ Add filament...**: a name and the
filament it **starts as** (the one that was picked). It prints as that filament - its keys, cooling, start G-code and the preset its file
names (Studio sees the base's preset) - until Calibrate dials it in, under its own id `custom-<type>-<name>` (the type the base's: a test that
reads PETG or TPU in the filament reads it). Kept in this browser (`nso.filaments.custom`); **Remove** beside the list takes one off (what was
dialed in for it stays saved). A calibration file (Calibrate > Saved on this browser > Export) carries the filaments its records name, and
Import adds them back. app-print.js `filamentAdder` / `addCustomFilament`; held by `print:filament-add`.

Later the same day (the owner's JAYO PETG, added starting as ELEGOO PETG: its tower refused at 249 C, "this filament prints between 190 and
240" - the profile's PLA): the slice runs in a worker, which has no localStorage, so it never knew an added filament and sliced it as the
profile's own. Every job now carries the owner's filaments to the worker (`runAway` extra.customFilaments, registered in `buildForWorker`).
And an added filament has its own **temperature range** (the spool's label: written as its nozzle_temperature_range_low / _high), and what
it **starts as** can be changed afterwards - both under the list while it is picked (`#filament-own`), its id and what was dialed in for it
kept. The tests that differ for PETG and TPU read the filament's type (its base's), not its id (app-calibrate.js `kindOf`).

## Preset files

"Add filament" takes a Bambu Studio or Orca preset (`.zip`, `.3mf` or filament `.json`; app-print.js `presetFromStudio`). Its filament keys
stand instead of the base filament's; its process changes fill the card's rows where there is one (a typed number wins), and the rest are
written with the filament and named under it. Shipped the same way: `nso-owner-presets.js`, Siraya Tech TPU Air 65A / 70A / 75A (A1 mini 0.4).
