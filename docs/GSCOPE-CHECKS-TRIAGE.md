# G-scope checks: triage (2026-12-05)

The G-scope family is 34 CI steps. They cost about **2,190 s** a CI run: **41 s** in
Node, and **2,149 s** in the browser (`driveSteps`). The times are the weights in
`tools/test-weights.json`. On 2026-12-05, 13 of them failed. In 12 the app had changed
on purpose and the check had not (commit be5aa82 has the list); the 13th handed a
200,000-move document back to Node. None had found a bug.

Steps 1, 2 and the routes half of 3 below are done (2026-12-08), and the watch checks are suspended. The rest is a
proposal for the owner to decide check by check. The aim is to keep what protects **preview**: the plate's slice in G-scope, the
parser behind it, and the files it reads and writes.

## The three calls

- **Keep.** It protects something that has broken before, or that is hard to see by eye.
- **Guard.** Shrink it to a few fast asserts on one rule that must not break, in Node
  where the rule allows it. A guard names the rule, not the screen: no lists of ids,
  labels or row names, which change with every redesign.
- **Retire.** It repeats another check, or only describes how a past design looked.
  Its doc keeps the behaviour; `git log` keeps the check.

## The table

| Step | Now (s) | Call | Why |
|---|---|---|---|
| `gcode:lines` | 1 | Keep | The parser against hand-built and real Bambu slices. Preview stands on it. Add a Play guard here (below). |
| `gcode:zfilter` | 1 | Keep | Hand-measured numbers from real slices. |
| `gcode:scope` | 2 | Keep | Box and layer selection, the export triangles, the axis map. |
| `gcode3mf:test` | 3 | Keep | The `.gcode.3mf` NSO writes, held to a Bambu reference byte for byte. |
| `gcode:solid` | 32 | Keep | Export as solid: every shell through the mesh checker. |
| `compare:diff` | 1 | Kept, **moved** to `testSteps` | Node only (Compare's numbers); was listed as a browser step. |
| `gscope:measure` | 2 | Kept, **moved** to `testSteps` | Node only (Measure's numbers); was listed as a browser step. |
| `gcode:lines-build` | 2 | **Retired** | Proved a one-time rewrite matched the old code. The old code is gone. |
| `gcode:gscope-slice` | 13 | **Keep** | Slice on the plate shows the Print card's slice, made with the card's settings; a Print card change reaches the next Slice. The core of preview. |
| `gcode:gscope-slice-view` | 27 | **Keep** | The Normal / Slice round trip on the plate's slice. |
| `gscope:bed-plates` | 9 | **Keep** | Each bed's Preview lands on its own G-scope plate. |
| `gscope:close-keep` | 12 | Keep | Close keeps the plates (an owner request). |
| `gscope:native-menu` | 6 | Keep | Already guard-sized. |
| `gcode:scope-drive` | 38 | **Folded** into `gscope:routes` | These three each import every file kind, isolate and export, and check the triangles. One guard does it once: each kind lands in the right place, the plate is untouched, Export to plate and Export as STL give the same triangles. About 40 s for all three. |
| `gcode:scope-overlay` | 29 | **Folded** into `gscope:routes` | |
| `gcode:gscope` | 47 | **Folded** into `gscope:routes` | |
| `gscope:shell` | 16 | Guard: **layout** | 171 checks, mostly ids, labels and row lists: all four of its failures were redesigns. Keep only: nothing overlaps, nothing spills, every control on each side can be clicked, at 1280 x 800 and 1024 x 720. |
| `gcode:scope-legend` | 15 | Guard: **layout** | The same layout rules at six window sizes. Folds into the one layout guard. |
| `gscope:select` | 94 | Guard | Section 10 (an NSO slice's support rows in the Features list) is slicer-facing: keep it as a guard. The hover clock (1b) is a real race, worth a small guard. Retire the rest (card ids, modes). |
| `gscope:take` | 51 | Guard | Keep: a piece dragged to plate 2 is a copy, and Close / reopen keeps the plates. Retire the card-freshness lists. |
| `gcode:solid-drive` | 60 | Guard | One end-to-end run: the Export as solid button puts a piece on the plate that passes `mesh_validate.py --gate`. `gcode:solid` already covers the volumes. |
| `gscope:compare` | 21 | Guard | Side by side, Overlay and Clear on one pair of slices. |
| `gscope:compare-island` | 191 | Guard, in Node if possible | A real bug (a click took the whole plate). The rule is the island split, which needs no browser. |
| `gscope:compare-heads` | 152 | Guard, in Node if possible | A real bug (a head split from its supports). The rule is the head map (`pieceHeads`), which needs no browser. |
| `gcode:gscope-one-list` | 75 | Retire | `gscope-slice-view` already checks one Features list and no detector rows. |
| `gcode:gscope-normalcam` | 86 | Retire | Camera feel: zoom, orbit, pan limits. Covered by eye and by `zoom:drive-*`. |
| `gcode:gscope-cornercam` | 27 | Retire | The box corner handle's drag feel. |
| `gcode:gscope-zoom-levels` | 140 | Retire | Wheel zoom toward the cursor uses `dollyAbout`, which `zoom:drive-near` and `zoom:drive-far` already check on the main viewport. |
| `gcode:gscope-zoom-rest` | 140 | Retire | As above. |
| `gscope:speed-orbit` | 208 | **Out of CI**, by hand | Frame-rate gates on a shared runner are noise. Keep the script for a perf question. |
| `gscope:speed-drag-small` | 50 | **Out of CI**, by hand | As above. |
| `gscope:speed-drag-file` | 579 | **Out of CI**, by hand | As above: the single heaviest G-scope step. |
| `gcode:gscope-watch` | 23 | **Suspended** | The live watch following into G-scope. Out of CI while the watch is little used; the feature and script stay. docs/TESTING.md says how to bring it back. |
| `gcode:gscope-watch-actions` | 37 | **Suspended** | As above. |

`gcode:fixture` (makes the ground-truth fixture) and the parent scripts `gscope:speed`,
`gscope:speed-drag` and `gcode:gscope-zoom` are tools, not steps.

## What it comes to

| | Steps now | s now | Steps after | s after |
|---|---|---|---|---|
| Keep | 12 | 109 | 12 | 109 |
| Guard (11 steps become 8) | 11 | 714 | 8 | about 170 (estimate) |
| Retire, or by hand | 9 | 1,307 | 0 | 0 |
| Suspended (the watch) | 2 | 60 | 0 | 0 |
| **Total** | **34** | **2,190** | **20** | **about 280** |

Most of the saving is the speed steps (837 s), the two zoom steps (280 s) and Compare's
island and heads checks (343 s, before they become Node guards).

## New guards worth adding

- **Play** (in `gcode:lines`, Node). The parser's motions: on a real Bambu slice, a layer
  has its travels, retractions, unretractions and wipes, with feed rates; nothing after
  the file's last printing move except its wipe, retraction and first Z move. Then the
  timeline: its times add up, and every move's start meets the previous one's end.
- **Preview after a Print card change.** `gscope-slice` already does this for Wall loops.
  The printer and filament rows are what is changing most now. One check that a changed
  printer or filament reaches the next preview would cover it.

## Order to do it in

1. **Done (2026-12-08).** `compare:diff` and `gscope:measure` moved to `testSteps`; the
   speed steps out of `driveSteps` (scripts kept, run by hand); `gcode:lines-build`
   retired; the two watch checks suspended. CI's browser list is about 900 s lighter (3 s of it now in Node).
2. **Done (2026-12-08).** The Play guard is `gcode:lines` section 8 (Node; Play's timeline
   moved into nso-gcode-lines.js to make that possible). The printer/filament guard is
   `gcode:gscope-slice` section 9. Writing it found a bug: a plate sliced in G-scope before
   the Print card was first opened left Nozzle at 0.4 alone. Fixed in app-print.js.
3. **Routes: done (2026-12-08).** `gscope:routes` (23 checks, ~11 s here) replaces
   `gcode:scope-drive`, `gcode:scope-overlay` and `gcode:gscope` (114 s in CI). **Layout:
   done (2026-12-17)**, after the owner's drive and the rework it led to (preview mode, the
   toolpath bar in the head, Print settings, web tools under the slider, Watch beside the
   Features list): `gscope:layout` (33 checks, ~20 s here) - at 1280, 1440 and 1920 wide,
   full G-scope on a slice and preview mode from the Print card, nothing over the view covers
   anything else and all of it is inside the window.
4. Compare's island and heads checks as Node guards.
5. Retire the camera and zoom checks. (The watch checks: suspended, step 1.)

Each step is one commit, and `tools/test-weights.json` drops the steps that go.
