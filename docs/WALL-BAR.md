# Wall bar — a block behind a plate: tabs that hold its top, or a backer under its bottom

`nso_wallbar.js` (headless, on the Manifold kernel), `app-wallbar.js` (the panel), the **Bar** part of the **Wall mount**
card. Made to the locked plate's pattern (docs/WALL-PLATE.md), the Hook part's fit (docs/WALL-HOOK.md) and the strips'
depth and width (docs/WALL-STRIPS.md).

```
node tools/nso_wallbar_test.js           the plate put on a tab bar, a cradle hung over the tab bar and over a backer, fields, refusals
node tools/nso_wallbar_drive_check.js    the Bar part in the app: preview for the locked plate, the tab picker, fields, Add / Undo
```

## Why

A plate is screwed to its strips at its corners. A cradle (docs/WALL-CRADLE.md) hung in the middle of it pulls the plate's
top forward and pushes its bottom back, and a shell plate bends (found 2026-12-17, with the AMS on two cradles). A bar
velcroed to the wall behind the plate takes both, without a screw and without changing the plate.

## Bar or rail

Where the top plate sits between strips with a **header rail**, the rail itself carries the pad and tabs (Rail part,
*Tabs for the plate*, docs/WALL-STRIPS.md) - use the Bar there only as the backer under the plate's bottom, or for a plate
with no rail above it.

## What it is

A block **Length** x **High** x **Depth**, its back flat for velcro (40 high takes 1.5 inch velcro). It goes between the
strips (Length 0 = the plate's width less a strip's) and fills the gap behind the plate (Depth 0 = the strips' depth and the
plate's posts, less 0.2): its front sits 0.2 behind the plate's back, so the plate pushed back lands on it.

- **Tabs** (At Top): each comes forward out of the bar through a slot and turns **up** in front of the face, over the slot's
  top end - the Hook part's neck and tab turned round, so the plate hangs on the bar the way a hook hangs on the plate. The
  plate cannot come forward (the catches), go back (the bar) or down (the tabs).
- **Backer** (At Bottom, Tabs off): the same block; the plate's bottom pushes on it.
- **Pockets**: behind every other slot it covers, as deep as a hook's tab and as far down as its catch reaches, so any hook
  - a cradle's three columns too - still goes in, drops and hangs. Screw posts get a hole.

**Picking the tabs.** The drawing is the plate from the front with the bar behind it. Ringed slots (the highest row that lies
inside the bar) can take a tab; click one to give it a tab (amber) or take it away. All / None. **Leave the slots a cradle's
top hooks use without a tab** - they would be in its way. **Mirrored pair** makes a second bar with the tabs mirrored, for the
plate on the other side of the box.

## Putting it up

1. Velcro the tab bar to the wall where the plate's top will be, and a backer where its bottom will be.
2. Hold the plate 5.5 mm (the Hook part's Catch) higher than it will hang, push it back over the tabs - they go through their
   slots - and let it drop. The slots' top ends come down on the tabs; the catches rise in front of the face.
3. The corner screws.

## Printing

On its back (the velcro side). The pockets open upward; the tabs stand up, and each catch sticks out 5.5 mm sideways at
the top - give it a little support (it is behind the plate's face, under the box). A backer needs none.

## Known limits

- Tabs only in one row: the highest that lies inside the bar.
- The bar is a solid block (175 cm³ at 209 x 40 x 20.8); the slicer's infill makes it light.
- The pockets are behind every slot the bar covers, used or not.
