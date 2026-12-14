## Wall mount card (left column, between Sculpt and Assemble) - plate, strip, foot, bracket, rail
One card for every wall-mounted part (`app-wallmount.js`): a Part picker (tiles) over two panels - the Wall plate panel
(`#menu-wallplate`, app-wallplate.js, unchanged inside) and the strip system's panel (`#menu-wallstrip`, app-wallstrip.js). The panels
are <details> with hidden summaries; the picker opens the one the part lives in, so each module's own "every <details> above me is
open" still gates its preview. Both left Generate. A new part = a tile, a PARTS entry, a panel (or a `data-ws-part` group).

The strip system (nso_wallstrip.js, docs/WALL-STRIPS.md), one spec, four parts, each previewed and added alone (`make(.., { only })`)
or as a set: STRIP - tapes to the wall (40 wide for a 1 1/2 in hook-and-loop roll), cut to bed-size pieces that lock with a capped
dovetail, two columns of pilot holes for the plates' screws (defaults fit the 250 x 220 plate: pitch 17, spread 17, strips 251
apart); optional Tab below / Socket above when it stands alone. FOOT - now its own part (TPU), with a strip's socket in its top.
BRACKET - hooks on over the plates (lip on the strip top, tab in a pocket behind the strip's front), and its leg ends in a heel that
takes the plates' own lower corner screws (Leg 220 for a 220 plate). RAIL - header between two strips, pressed in from the front.

Gates: `npm run wallstrip` (testSteps), `npm run wallstrip:drive`, `npm run wallplate:drive` (driveSteps).
Shell: the column is 19 slabs. Full size needs a window 800 px tall (6 px above G-scope there, the full group gap from 806);
the compact column now starts under 800 (was 760). tools/nso_shell_v3_test.js, nso_card_regroup_drive.js, nso_leave_tool_test.js,
nso_ui_shell_drive_check.js and nso_topbar_accordion_test.js list the new slab (two of them were also missing Lathe and Router).
Paint scope: none (new pieces only). Not done: no shelf board piece; the plate engine is untouched.
