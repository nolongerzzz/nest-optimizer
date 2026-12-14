## Wall plate (Wall mount > Plate; was Generate > Wall plate until 2026-12-13)
New card: a pegboard plate for Skådis-style hooks. Shape (rectangle, circle, hexagon, L, imported SVG / DXF outline),
size, round / square corners and front edge, thickness; body Solid / Shell (1 mm face + rims) / Open (rims + honeycomb, no
face); slot pattern (Skadense 10 x 20, Skådis 40 x 20 stagger, custom) with Rows / Cols kept from the middle; screws
(4 corners, + sides, none; countersink; standoff posts); Modular tiles that fit the P1S / A1 mini bed, seams on slot centre
lines. A map draws the layout live: click a slot off / on, click a screw to drop it, Shift+click to add one. Preview on
the plate; Add to plate = new pieces, one Undo; they print front face down.
Engine `nso_wallplate.js` (headless, Manifold kernel via NSO_CSG.load), card `app-wallplate.js`, docs/WALL-PLATE.md.
Gates: `npm run wallplate` (testSteps, ~6 s, every body x shape closed edge for edge), `npm run wallplate:drive`
(driveSteps). Paint scope: none (new pieces only).
