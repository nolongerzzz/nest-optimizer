# Stack: bulk parts through the build height

Optimize's **Stack** row (`app-nest.js`; engine `nso_stack.js`): the nested plate printed again on top of
itself, with a break-away separator between tiers. `npm run stack:test` (headless, sliced), `npm run
stack:drive` (the page, and the G-code it exports).

## One seam, 0.2 mm layers and a 0.2 mm Z gap

| what | mm |
| --- | --- |
| tier 1's top surface | |
| air, the Z gap | 0.2 |
| separator: feet, interface, interface | 3 x 0.2 |
| air, the Z gap | 0.2 |
| tier 2's first layer, printed as a bridge | |

## Z gap

The break point, and it differs by filament. The **Z gap** row (shown with Stack on; 0.05 - 1 mm) is the air over and under
every separator. Empty, it follows the Print card's support Top / Bottom Z distance, shown greyed.

It prints as typed, not rounded to layers: tiers stand on whole layers, and the separator between them is cut in three layers
of its own (`ob.slabLayers` in `nso_slicer.js`, `slabGrid`), 0.15 mm or thicker. The slicer measures the gap from the layers
that really print over and under it. `stack:test` holds 0.10 - 0.33 to 0.005 mm; `stack:drive` reads 0.27 back from the
exported G-code.

Slice refuses a stack when the layer height has changed since it was built, or when its gap followed the Print card and the
card's distance has changed: press Optimize again.

## What can be stacked

A piece whose flat underside lies over its flat top (up to 1.5 mm past it: a bevelled edge passes). Domes,
open cups and points are refused by name and stay one high. Each piece climbs by its own height, so on a
mixed plate the low ones go higher. Pieces of one height within 2 mm share one sheet.

## On the plate

Copies are pieces of their own (`m.nsoStack`), separators are support pieces (`m.nsoSupport.stack`, amber).
One Undo. Optimize again takes the stack off and rebuilds it. Lock every piece and Stack keeps your own
arrangement. Held to 600 pieces / 3 million triangles.

## Supports on the Print card

Leave Supports unticked. The separators are not supports the card built, so its Slice button neither takes them off (unticked)
nor builds trees up through the tiers (ticked). Overhangs on a stacked plate get no supports of their own. Slice refuses a piece
in the air over another with nothing between: set down, it would print inside it.

## What lets go

The first print (2027-01-03: three 8 mm discs, PETG Basic, A1 mini, Z gap 0.33) had to be pried apart, the separator welded to
every face. Its G-code: the separator's lowest layer was a solid sheet, 100 % of the disc under it, laid in the air. Nothing held
those lines up, so they sagged the 0.33 mm and stuck; and the fan ran at 36 - 50 %. Since then (`slabFeet` in `nso_slicer.js`):

- the lowest layer is **feet**: single strands at most 2.5 mm apart (about 17 % of the face), 30 mm/s, a nozzle's own strand thick,
  across the lines of the layer over them, which spans from foot to foot;
- no loop round the feet, so a blade goes in at the edge;
- **full fan** on the separator and the first layer over it (ABS, ASA, PC and PA keep to their overhang fan).

Not printed yet. If it still grips under, the feet can go further apart; over, a bigger Z gap or Top interface spacing. If the
underside over it droops, a smaller Z gap.

The plain 3MF export carries the separators as solid sheets for Studio to slice: Studio would round the gap to its own layers and
print them solid. Use the sliced .gcode.3mf.
