# G-scope Line edit: hand edits to a slice's lines (2026-12-20)

The owner: "Sometimes I feel like the slicer is stupid, and I need to be able to manipulate what it draws in a custom way... build
an easy to use full-scale editor into g-scope."

Line edit is a manual editor for the G-code the Print card has just sliced. You pick lines the slicer drew and change them by hand.

## What it is, and what it is not

Every edit is one a person could make in a text editor on the lines that are already in the file: change a feed rate, scale an
extrusion amount, add a fan command, shift coordinates, cut lines out, paste a block of lines somewhere else on the same layer.

It does **not** draw new lines, fill areas, re-route, re-order on its own, or optimise anything. Nothing is computed from the model:
the editor never sees the mesh. The only lines it writes that were not in the file are the plain joins a hand edit needs to stay
printable (retract, lift, travel, lower, prime), copied from the values the file itself uses. Keep it that way: a tool that generates
or optimises a tool path is a different thing, and the owner has asked for it to stay out until the patent questions are settled.

## Where

All G-scope tools (not the Preview), main card, **Line edit**. On a slice the Print card made, Apply hands the edited file back to
the card. On a sliced file imported into G-scope, Apply reopens the edited file and Download saves it.

## Using it

- Put the layer slider's top on the layer to edit. Only lines of that layer can be picked.
- **Click** a line to pick it; **Shift-click** adds or removes one; **Esc** or Unpick clears. A picked line is drawn white, with a
  green dot at its start and an orange dot at its end.
- **Drag a picked line** to move it. **Drag a dot** to put that end somewhere else (the dot wins when a press is on both).
- In the box: **Speed %**, **Flow %**, **Fan %** (Set), **Move by** X/Y, **First / Earlier / Later / Last** (when the line is laid
  on its layer), **Reverse** (lay it from its other end), **Delete**.
- Edits wait in a list (amber on the layer, red for deleted); each has an x to drop it. **Apply** writes them into the file.
- **Undo** takes the last Apply back out; **Revert** returns the file as it was sliced. **Download** saves the edited file.

After Apply on the card's slice, the Print card's file is the edited one: Send and Save use it, and the card's profile line says "lines edited by hand
(G-scope)".

## Rules

- A "line" is one continuous run of extrusion, from a prime to the next travel.
- Re-ordering stays inside one layer and one object. The file's start, its layer changes and its end are never moved.
- A wipe that follows a moved, re-ended or re-ordered line is replaced by a plain retract in place, since the wipe's path no longer
  fits.
- Every line outside an edit stays byte for byte as the slicer wrote it. Deleted lines stay in the file as comments
  (`; NSO_EDIT deleted:`), and each join the editor writes is marked `; NSO_EDIT`.
- Files with absolute extrusion take Speed and Fan only.
- Edits live in the sliced file, not in the print's settings: **a re-slice starts again from the slicer's lines**. Undo and Revert
  last as long as the file stays open in G-scope.
- The file header's time and filament estimates are not recalculated.

## Code

- `nso-gcode-edit.js` - the engine (`NSO_GcodeEdit`: `runs`, `apply`), pure text in, text out; browser and Node.
- `app-microscope.js` - the `xe` block: picking, dragging, the overlay, Apply/Undo/Revert, the 3MF repack.
- `app-print.js` - `card.setEdited(bytes, n)`.
- Tests: `npm run gcode:edit` (every edit on a sliced box, replayed through a small printer simulator: primed and at layer height on
  every extruding move) and `npm run gscope:line-edit` (the tool driven by mouse in the browser).
