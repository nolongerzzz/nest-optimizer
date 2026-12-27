# G-scope Stack edit: click a line, edit its stack of layers (2026-12-26)

The owner: "click on this green rectilinear line for example, an editor window pops up, and gives me the options of swapping out
pattern, change the start/direction it prints.. speed/line width.. Etc.. to customize stacks of layers, not just whole pieces. More of
an engineering/layer stack testing utility."

Stack edit is the click-to-open front of Layer edit. Its edits are the plate's layer edits (the same list Layer edit shows, the same
`nso_layer_edits` in the slice): a stack is sliced again by the Print card with the edit in, nothing is drawn by hand.

## Where

All G-scope tools (not the Preview), main card, **Stack edit**, on the plate's own slice. A sliced file that was imported has no model
behind it and cannot be sliced again; it has Line edit.

## Using it

- Press **Stack edit**, then **click a line**. A window opens by it, named for the line's type, with the line's layer, speed and width.
- **Layers**: the stack the edit covers. It opens on **This run** - the layers up and down from the click that have this line type.
  **This layer**, **Slider's range**, or any two layer numbers.
- **Speed and flow**: a share of what the slicer gave. **Only <type> lines** keeps them to the clicked line type; off, every line of
  the stack.
- **Fill of these layers**: all sparse or all solid, the sparse pattern, the solid pattern (the surfaces' too, wave scales, herringbone
  and chevron among them), sparse density, line direction, the infill's line width, and **Fill starts where I clicked**.
- **Apply and slice** slices the plate again and stays on the stack. A stack's edit is found again by its layers and its line type: the
  boxes show it, and the button reads **Change and slice**. **Reset** then **Remove and slice** takes it away.
- The plate's edits on these layers are listed under the buttons, each with its own remove.
- **Escape** closes the window; again, it disarms Stack edit. The window is dragged by its head.

## A wave test

While a Calibrate **Waves** piece is on the plate (its slice is the one open), the window has a **Wave test** group at the top: the Waves
card's own boxes, mirrored, in four groups - **Wave** (the fronts: speed, acceleration, fan, spacing, flow, the cap), **Floors** (the
floor layers, a pattern for each), **Cascade**, **Above** (what is built over the floors). The window opens on the group of the line that
was clicked: a front on Wave, a solid line on Floors, anything else on Above.

A value changed here is changed in the Waves card's box (they are the same setting). **Rebuild and slice** makes the test again from
them, slices it, and comes back to the same line. The stack's own rows below still work on a wave test, as on any slice.

## The levels inside a layer

A wave's ties, its floors and a cascade's strips are laid above the wave but stay in the wave's layer, so the slider and Play run them
in the order they print. That also means the slider cannot part them: the wave and what is built with it are one layer.

When the slider's top layer holds lines at more than one height, the bar has a level row under its readout: **down / up** step through
the heights, **Only** shows that level alone (one sheet, its top and its underside), **Up to** that level and everything under it, **All**
the whole layer again. The bar and Play then run what is shown, in print order. It is a filter on what is drawn of that one layer; the
file is not touched. (`app-microscope.js`: `subLevels`, `subIn`, `subSet`.)

## Rules

- Several edits can hold one layer: each setting comes from the last listed edit that sets it (until this, the last edit holding a layer
  stood alone). Speed and flow are looked up line type by line type.
- Flow is 50 to 150 %, speed 5 to 300 %, infill width 0.2 to 1.2 mm. Speed is applied before the filament's volumetric limit and the
  cooling slowdown, as Layer edit's.
- Lightning and adaptive cubic are not offered for a stack: they are grown over the whole part.
- The edits are the plate's, not a saved recipe: they ride in the slice and its export, and are gone with the plate.

## Code

- `app-microscope.js` - the `st` block (the window; `ST_WAVE`, `stWave*`: the wave test's group), `leditWhat` (how an edit reads).
- `app-calibrate.js` - the Waves test (`cal-waves-*` boxes, `NSO_Calibrate.card.putOnPlate('waves')`): what Rebuild calls.
- `app-print.js` - `cleanLayerEdits` (the list, cleaned), `nso_layer_edits`.
- `nso_slicer.js` - `layerEditAt` (the merge), the stack's patterns and width at each layer.
- `nso-print-planner.js` - `layerEditsOf`, `layerEditSpeed`, `layerEditFlow`.
- Test: `npm run gscope:stack-edit`.
