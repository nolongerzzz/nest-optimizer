# Router

Run a router bit along the edges of a flat face: pick a bit, click a face, click the edges, set the depth, see the cut, Apply.
Every cut is kept as an **operation** on the piece and stays editable. This is the first step toward driving CNC machines from
NSO, so the operation record, not the mesh, is what the Router is built around.

- `nso_router_bits.js` - the bit library. **Data only.**
- `nso_router.js` - headless: bit profiles, face picking, paths, the cutter solid, the operation list and its replay. Runs under node.
- `app-router.js` - the card, the face and edges drawn on the piece, the live preview, Apply / Undo, the list.
- Checks: `npm run router` (`tools/nso_router_test.js`, headless) and `npm run wire:router`
  (`tools/nso_wire_router_test.js`, the real page driven only by real clicks, drags and keys on the card and the
  canvas; `--shot` writes `tools/router-out/*.png`).

Step 1 of the build order: the bit library, flat-face picking, and edge profiling along a face's boundary edges.

## Using it

Open **Router** on the bar with a piece selected.

1. **Pick a bit.** Each is drawn as its silhouette (orange when picked, the bearing as an outline under it); hover for its sizes.
2. **Click a flat face** of the piece. It is tinted yellow and its edges are drawn white. A curved surface is refused:
   *flat faces only for now*.
3. **Click the edges** the bit runs along (orange when picked; click again to drop one). **All edges** picks the whole face.
4. **Depth** - how far the tip goes below the face. The preview follows: the piece shows the cut, and the cutter is a
   translucent orange ghost. Nothing on the plate has changed yet and there is no Undo step.
5. **Apply** cuts it: one Undo step. **Cancel** or Escape puts the preview away.

**The selected cut.** After Apply the cut just made stays **selected**: its surface on the piece is tinted orange (flat
or curved), its path is drawn orange, its row in the list is lit, and the card says *Editing cut n*. The controls keep
driving it, and every change is one Undo step:

- **a bit** swaps the cut's bit at once.
- **Depth** previews while it is dragged and updates the cut on release.
- **an edge**: the face the cut was made on is drawn white, with the cut's own edges orange. Click an edge to add it to
  the cut or drop it. A cut keeps one edge at least; ✕ in the list removes a cut.

**Selecting a cut.** Click its surface on the piece (a chamfer's bevel, a roundover's or cove's curve) or its row in the
list. Only a click on an **uncut** flat face starts a new cut, as does **New cut**. **Escape** or **Done** deselects.

**Cuts on this piece** lists every cut in the order it is made. **●/○** parks a cut (kept, cutting nothing), **↑ ↓**
reorder, **✕** removes; each is one Undo step. The dot turns orange when a cut reaches no material and red when it could
not be made (hover the row for why).

A cut's surface is found from its cutter: Manifold keeps the cutter's vertices, so the faces a cut leaves lie on the
cutter's surface (`NSO_routerOpAt`, `NSO_routerCutTris`). A cut's face is found again on the mesh as it was just before
that cut (`NSO_routerFaceOfOp`), which is how its edges can be re-picked.

**Undo** puts the triangles back by reference, and the cuts come back with them: the operation list is kept against the
mesh it made, so the Router always shows the cuts that made the piece as it is now. If anything else changes the piece, the
Router starts again from that mesh, with no cuts.

A painted piece is refused, as the Lathe refuses one: a cut rebuilds the surface and keeps none of the paint.

## The operation

```
op = { id, on, name, order,
       bit, bitDef,            the bit's id, and a copy of it (a bit dropped from the library still replays)
       depth,                  mm, the tip below the face
       offset: 'bearing',      along an edge the bearing rides the side: the axis is bearingRadius out from it
       target: { kind: 'face', origin, n, u, v },        the face's plane in the piece's raw frame (Z up, mm)
       path:   { kind: 'edge', chains: [{ pts: [[a, b], ...], closed, runOut: [start, end] }] } }
```

The path is in the face's own 2D workspace (u, v), with the material on its left. `runOut` says the path runs on past that
end because the face turns away there (a convex corner), so the profile runs out through the end face as it does off the
end of a board; at an end that is not convex the bit stops and leaves its own round there.

The record holds machining intent in plain numbers - which bit, which plane, which path, how deep - and nothing about
triangles. That is what lets the same records become toolpaths and G-code later, and lets a solid kernel replace the mesh
step, without the data model or the card changing. The piece's `routerOps` is the current list.

The list is kept for the session. It is **not yet written into a saved project or 3MF**; that is a separate step.

## The cutter, exactly

A router bit is a solid of revolution. Moving along a straight segment, the material it sweeps is the extrusion of its
meridian section (the profile and its mirror) along the segment. That holds for any profile, convex or concave (roundover,
cove), because the widest point across the direction of travel is always the radius itself. At a corner the bit pivots, so
the bit, revolved, is what it sweeps there. The cutter is therefore

    union( extrude(meridian) along each segment,  revolve(profile) at each corner and stopped end )

which Manifold (`NSO_CSG`, the kernel Crop and Join already use) builds exactly and watertight. There are no height slices
and no terracing.

With a bearing, the axis runs `bearingRadius` out from the edge. On the piece's side, a bit of radius `r(h) - bearingRadius`
swept along the edge itself cuts exactly the same material, along straight runs and round convex corners. So that is
what gets built, while the record keeps the bit and the bearing, which is what a toolpath needs. Above its cutting length
the cutter carries on at its top radius, and it stands 1 mm proud of the face so that no boolean is coplanar.

The cut is `NSO_subtractSoups(piece, cutter)`. It runs in the boolean worker for a big piece, and a cut that removes
nothing is reported as reaching no material rather than as a change.

**Measured** (`npm run router`, `npm run wire:router`) on a 40 x 20 x 10 box:

- A 3 mm chamfer removes exactly 4.5 mm² × the edge length.
- An R4 roundover removes (1 - π/4)·R²·L to within 1% (the arc's facets), and every vertex left in the corner lies on the
  R4 arc, tangent to both faces.
- Both results have no open and no non-manifold edge, and slice in `NSO_Slicer` with no open section chain.

## Bits

Each bit is one entry in `nso_router_bits.js`: `id`, `name`, `kind`, `diameter`, `cutLength`, `bearingRadius`, a starting
`depth`, and `profile`. The profile is `[h, r]` points from the tip up, where an entry `{ to: [h, r], center: [h, r] }` is an
arc, so a roundover is one arc rather than sixteen numbers. The five that ship:

| bit | size | along an edge |
|---|---|---|
| Straight | Ø6, no bearing | a 3 mm rabbet, as deep as the depth |
| Chamfer / V | 45°, bearing r 3 | a bevel as wide as it is deep (to 8 mm) |
| Roundover | R4, bearing r 3 | a full quarter-round at 4 mm deep |
| Cove | R4, bearing r 3 | a concave quarter-round hollow |
| Ball nose | Ø6, no bearing | a quarter-round groove centred on the edge |

To add a bit, add an entry. `NSO_routerCheckBit` checks it (the profile must climb), and `NSO_routerAddBit(def)` keeps one
in the browser without touching the file.

## The kernel loads from the repo

`NSO_CSG_URL` is now `vendor/manifold/manifold.js` (manifold-3d 3.5.3, the version the app has always pinned), resolved
next to `nso_csg.js` in the page and, in the boolean worker, from the list of engine files the worker is handed. Every
boolean (Router, Crop, Join, Subtract...) therefore works in the desktop app with no network. If the local copy cannot be
loaded, `NSO_CSG.load()` falls back to jsDelivr once. three.js itself still comes from its CDN, as before.

## Limits in Step 1

- Flat faces only, and only a face's boundary edges as paths. Grooves, pockets, drawn paths and offsets are Step 2.
- Edge profiling is exact along convex edges, the normal case of a bearing riding the side of a piece. Where a path turns
  into the face (a concave corner of an L-shaped face), the cut at that corner approximates what a bearing would allow.
- The shank is not modelled.

## Lathe integration (Steps 3-4, planned)

Both tools share this bit library and this operation format, with no copies. Turning cuts (grooves, beads, coves, tapers)
become an entry in the Lathe's own list, `{ kind: 'bit', bit, z, depth }`. They are applied to the Lathe's r(z) profile as
`min(profile, bit)` before the revolve, so there is no 3D boolean and the profile stays a lathe profile. Indexed cuts and
spirals make the piece no longer round, so they are Router operations on the turned result, with
`target: { kind: 'lathe', axis, ... }`, kept after the Lathe's turning steps in one list on the part.
