# Stack: bulk parts through the build height

Optimize's **Stack** row (`app-nest.js`; engine `nso_stack.js`): the nested plate printed again on top of
itself, with a break-away separator between tiers. `npm run stack:test` (headless, sliced), `npm run
stack:drive` (the page, and the G-code it exports).

## One seam, 0.2 mm layers

| what | layers |
| --- | --- |
| tier 1's top surface | |
| air (Print card, Bottom Z distance) | 1 |
| separator: support, interface, interface | 3 |
| air (Print card, Top Z distance) | 1 |
| tier 2's first layer, printed as a bridge | |

1.0 mm a seam. The gaps are the Print card's, rounded up to whole layers (PETG's 0.33 mm is two), and every
tier starts on a layer boundary. A stack is built for one layer height: Slice refuses it at another, or with
wider support gaps than it was built with, and says to press Optimize again.

## What can be stacked

A piece whose flat underside lies over its flat top (up to 1.5 mm past it: a bevelled edge passes). Domes,
open cups and points are refused by name and stay one high. Each piece climbs by its own height, so on a
mixed plate the low ones go higher. Pieces of one height within 2 mm share one sheet.

## On the plate

Copies are pieces of their own (`m.nsoStack`), separators are support pieces (`m.nsoSupport.stack`, amber).
One Undo. Optimize again takes the stack off and rebuilds it. Lock every piece and Stack keeps your own
arrangement. Held to 600 pieces / 3 million triangles.

## Not proven yet

The seam is checked in G-code, not in plastic. Release depends on filament: if tiers fuse, raise the Top and
Bottom Z distance one layer; if the underside droops, lower them. The 3MF export carries the separators as
solid sheets for Studio to slice; how Studio prints them has not been checked.
