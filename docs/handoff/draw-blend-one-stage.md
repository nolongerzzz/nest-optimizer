## Blend: round / fillet picked edges or float a seam - Mate, Bridge and Blend as tabs of one stage (2026-12-19)

The owner's flow: merge, bridge, blend. New `app-draw-blend.js`: a Blend tab on the Assemble editor (mode `blend`,
asPlaced) with Round edges (NSO_MeshEdges.lines drawn on the clicked piece, picks, NSO_MeshEdges.run with fills first and
outside edges re-found on the filleted piece; seal and NSO_Repair piercing guards) and Float a seam (NSO_FoamGun.float
between two clicked points, in the piece's raw frame); commits through the editor's commitShare, undo `blendReplace`.
`app-draw-gusset.js` is now a tab (Bridge) instead of a solo mode. Draw card: `btn-draw-blend`. Check: `draw:blend`.
