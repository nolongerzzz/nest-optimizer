# Calibrate: dialing a filament in, per printer (2026-12-01)

`app-calibrate.js` (the section), `index.html` `#print-sec-calibrate` (the Print card, between Printer and filament and Quality),
`nso-print-planner.js` (the fan test, the PA test, the dialed-in K, the flow squares), `app-print.js` (the rows, the fan cap).

The owner: print quality does not stay the same from one filament or printer to the next. PETG's layer bonding comes and goes through a
print. A PLA Glow on a hardened steel nozzle failed six test plates in the first few layers. Moving the flow ratio did not change things the
same way twice. They suspected flow ratio and print speed. What they asked for: *a calibration tab in the print card, with tests that could be
printed and dialed in for each filament and printer, to resolve each area of issue.*

## What was going on (before any test)

- **PETG's fan swings layer to layer.** ELEGOO PETG's cooling (Studio's Generic PETG) runs the part fan at 40 % on a layer that takes 30 s or
  more, rising to 90 % on a layer under 12 s, and at 90 % on any overhang past 10 %. A part whose cross-section changes gets
  different cooling at different heights, so its layers bond more at some heights than others. That fits "comes and goes throughout layers".
  The section spells this out for whatever filament is picked, and the Cooling test finds a cap (**Max fan**).
- **Flow ratio only works under the max flow.** When a line asks the hotend for more than it can melt, the line comes out thin whatever the flow ratio
  says. Fast, long moves suffer; slow ones look right. So a flow-ratio change seems to act differently each time. Max flow has to be found
  first, and the flow ratio under it.
- **Hardened steel conducts heat less well** than the stock stainless nozzle. The same filament wants more heat and melts less per second
  through it. Glow and other filled filaments are also thicker in the melt. The tower starts hotter for hardened steel, and the section suggests
  starting there when first layers fail.

## The section

| Row | |
|---|---|
| For ... | what the card is set to: printer, nozzle size and material, filament, spool |
| Nozzle is | Stainless (stock) / Hardened steel, kept per printer (`nso.calibration.nozzle`) |
| Spool | free text (PLA Glow, ELEGOO PETG black ...), remembered per filament; two spools of one filament keep their own numbers |
| Dialed in | the record for this combination; **Use these** puts it in the rows again, **Forget** drops it |
| What's wrong? | a symptom marks the tests that settle it and says why (`SYMPTOMS`) |
| Advice | the fan's swing in words, the hardened steel line, the filled-filament line, the order |
| 1 - 5 | the tests, below |
| Done testing | every test row off (Temp step 0, Flow test, PA test, Fan test empty) |

Each test has Start / Step / Bands (filled from the filament on this printer, editable), **Put on plate** (the model onto the plate as one
Undo, the rows set to print it, every other test row off, **Supports unticked**), the bands it printed as a line, what to look for, and
**Result** + **Save**.

| # | Test | Model | Rows it sets | Result saves |
|---|---|---|---|---|
| 1 | Temperature | two 8 x 10 mm posts, a 14 mm bridge over them, every 8 mm band | Nozzle temp = start, Temp step, every 8 mm | `nozzleTemp`, and `firstTemp` as far over it as the filament's own first layer is |
| 2 | Max flow | a 100 x 14 mm hollow bar (1.2 mm walls, 0.6 mm floor) | Flow test `start, step, 3` | `maxFlow` = the last clean band less 10 % |
| 3 | Pressure advance | a 40 mm hollow square tower | PA test `start, step, 2`, Pressure advance emptied | `pa` |
| 4 | Flow ratio | 20 mm squares 3 mm tall, each named `Flow ratio test +5 %` | none (the names carry it) | `flowRatio` = the ratio they printed at x (1 + %) |
| 5 | Cooling | a 60 x 12 mm hollow box | Fan test `start, step, 5`, Max fan emptied | `fanMax` |

Starting numbers: the tower at the filament's nozzle + 10 C (+ 20 on hardened steel), -5 a band down towards the bottom of its range,
refused in words past either end. Max flow from 60 % of the filament's own. K from 0 (step 0.005 PLA, 0.01 PETG, 0.02 TPU). Squares -10
to +10 % by 5. Fan from 0 % by 10 for PETG and TPU, from 20 % for the rest.

## The record

`localStorage['nso.calibration.v1']`: `{ "printer|nozzle|material|filament|spool": { nozzleTemp, firstTemp, maxFlow, flowRatio, pa, fanMax,
updated } }`. The spool is compared in lower case with its spaces collapsed. **It fills the rows wherever the filament's own values
would**: `app-print.js` `showFilamentRows` asks `nsoCalibrationRows()` after laying the filament's values in. So picking the filament, Profile
values, or a nozzle or spool change in the section all bring it back. A number typed in a row still wins, and so does a saved setting that
holds one. The record stays in this browser; saved settings (Tree planner's Export) carry the two new rows like any other.

## New rows (Printer and filament)

| Row | Setting | Planner | Empty |
|---|---|---|---|
| **Pressure advance** | `pa` (K) | `opts.pressureAdvance`: `M900 K.. L1000 M10 ; NSO pressure advance` at the first layer, before its first line - over the printer's own flow dynamics calibration | nothing written: the printer's own |
| **Max fan** | `fanMax` (%) | `fanCap()` on the cooling: `fan_min_speed`, `fan_max_speed`, `overhang_fan_speed` held under it | the filament's own fan |
| **Fan test** | `fanTest` `[start, step, every]` | `opts.fanTest`: every layer from the filament's first fan layer at the band's fan, overhang and bridge fan too, no stop-start smoothing; `; NSO fan test: 50 % from z 2` | off |
| **PA test** | `paTest` `[start, step, every]` | `opts.paTest`: an `M900` at each band after the first layer, `; NSO PA test: K 0.01 from z 0.2`; no dialed-in K while it runs | off |

**Flow squares.** A piece whose name starts `Flow ratio test <n> %` prints with (1 + n/100) times the extrusion the flow ratio gives
(`objectFlowOf`, the planner's `opts.objectFlow`: the E of every line of that object). The readout says `flow squares N`.

An untouched card writes none of it (`print:slice`: the same G-code byte for byte).

## Held by

- `npm run print:calibrate` (62, Node): the models are closed shells; each test's plan, rows and bands; hardened steel; the range refusal;
  each result; the store; the advice (PETG's 40 - 90 %); and six slices through `build()`: the tower (its bridge, 230 then 225), the fan test's
  M106s, the PA test's M900s, a dialed-in K before the first line, the fan cap on PETG, the squares at 0.9 and 1.1 of a plain square's
  extrusion. The markup.
- `npm run print:calibrate-drive` (23, the page): the section, hardened steel, the tower on the plate and sliced, Save, another filament and
  back, a spool, the flow squares sliced and saved, Done testing, no page error. Screenshots in `tools/calibrate-out/`.

## Not printed yet

None of the five has been printed from NSO yet; the starting numbers are the usual ones, not the owner's. What prints have to say: whether
Bambu's firmware takes `M900 K` mid-print on both printers as Orca's PA towers assume (`L1000 M10` is Orca's Bambu form), and whether the
tower's 8 mm bands give the hotend time to settle (an M104 takes 10 - 12 s to swing 5 C, about one layer).
