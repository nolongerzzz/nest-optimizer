## Wall strips card (Generate > Wall strips)
New card under Wall plate: printed uprights for the wall plates. A strip tapes to the wall (flat back, 40 wide for a 1 1/2 in
hook-and-loop roll), stands on the desk on a foot that takes the load, and is cut into pieces that fit the bed (P1S / A1 mini /
custom) and lock end to end with a capped dovetail - no screw: the tongue slides in from the wall side, the cap in front and the
wall behind keep it there. Two columns of blind pilot holes up the front take the wall plates' screws; seams sit between rows so
a joint costs no screw point. Fit Wall plate reads the Wall plate card's layout and sets Pitch / Spread (defaults fit the
250 x 220 plate, screws 8 in: pitch 17, spread 17, strips 251 apart, plates stacked every 221). A shelf bracket (its own piece, printed on its side) hooks on OVER the plates: lip on the strip's top end, leg in front of
the plates (strip depth + standoff + plate + 0.3 off the wall), a tab under the lip in a pocket behind 5 mm of the strip's front -
no screw; with a bracket the hole rows are counted down from the top so the plates' top edge is level with the strip's. A header
rail (printed front face down) drops into sockets in the strips' sides from the front and lies over their floors: its tape holds
the tops to the wall. Pilot holes along the arm take a shelf board.
Side + front drawing follows every keystroke; preview on the plate; Add to plate = new pieces, Sets times over, one Undo.
Engine `nso_wallstrip.js` (headless, Manifold kernel via NSO_CSG.load), card `app-wallstrip.js`, docs/WALL-STRIPS.md.
Gates: `npm run wallstrip` (testSteps, ~1 s: every piece closed, the two pieces put together do not overlap and are held every
way but back toward the wall; the bracket on the wall clears strip and plates and its tab is held by the cap; the rail holds both strips), `npm run wallstrip:drive` (driveSteps). Paint scope: none (new pieces only).
Not done: no change to nso_wallplate.js (the strips fit the plate, not the other way); no shelf board piece.
