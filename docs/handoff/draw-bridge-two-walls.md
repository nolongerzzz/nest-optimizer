## Draw: Bridge two walls - two clicks on the stage, the corner between them filled or a ribbon across it (2026-12-19)

For corners of upright pieces the bird's-eye Draw editor cannot reach (the owner's pipe-clip straddle). New
`app-draw-gusset.js`: a solo mode on the Assemble stage (`drawgusset`, pieces as they stand), button `btn-draw-gusset`
on the Draw card. Two picked points and their faces' normals give the bridge's plane (depth along n1 x n2, or n1 x AB);
the piece(s) are cut there (`NSO_Slicer.sliceMesh`) and `NSO_Sketch.bridge` (new) fills the corner on the cut - a Fill
area closed by a guide from point to point, or a ribbon between it and a second guide Thickness behind - then it is
extruded through the depth the two walls share (insets; 0.02 past the ends) and welded: one piece by toolShare /
commitShare with Check & repair's tidy, two by union + NSO_connectCommit. Checks: `sketch:test` (bridge), `draw:gusset`.
