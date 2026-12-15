# Wall hook — a hook that drops into a wall plate's slot and clicks in

`nso_wallhook.js` (headless, on the Manifold kernel), `app-wallhook.js` (the panel), the **Hook** part of the **Wall mount**
card. It is made to a plate's pattern (docs/WALL-PLATE.md, "The plate library and the locked plate"): the locked plate's,
or the Plate part's as it stands. It is also the fit test for every hang-on part to come - its neck, tab and click are the
numbers a shelf or holder reuses.

```
node tools/nso_wallhook_test.js           the hook made to a measured plate and PUT IN that plate: clear going in and seated, held, the click
node tools/nso_wallhook_drive_check.js    the Hook part in the app: preview, a locked plate remakes it, fields, Add / Count / Undo
```

## The hook

A **blade**: one side outline, as thick as the slot is wide less Fit each side. It prints **lying on its side** - no
supports, and the layers run along the hook.

| | |
|---|---|
| **Fit** | clearance each side of the blade in the slot, and above the neck |
| **Grip** | clearance between the plate and the tab behind it |
| **Catch** | how far the hook drops once it is in: the tab ends this much lower than the neck |
| **Tab** | the tab's thickness behind the plate - it has to fit the room the posts leave |
| **Click** | the bump on the tab: mm of squeeze. 0 = none |
| **Second slot** | a plain peg in the next slot down the same column (two rows down on a staggered plate), against swinging |
| **Reach / Tip / Arm / Spine** | the arm out from the spine's foot, its upturned end (0 = a straight peg), their thickness, the bar on the plate's front |

## How it seats

- A round-ended slot is narrower at its very bottom than the blade is thick, so the blade **seats** a little above it
  (1.56 mm in a 5.1 slot with a 4.7 blade), on the round itself - it centres. The straight length left is the slot's
  length less twice that.
- **In:** hold the hook Catch high, push it straight in, let it drop. The neck (the straight length less Catch and Fit)
  rests on the slot; the tab is behind the plate, under the slot.
- **Held:** a load pulls the top forward; the tab holds on the plate's back while the spine's foot pushes on its front.
- **Click:** on a shell plate the bump sits just under the wall round the slot and snaps past it on the way down - it has to
  be pushed back over to lift the hook out. Catch must be long enough to reach under that wall (the readout says how long).
  On a solid plate there is nothing to snap behind: the bump rubs on the back.

## Known limits

- One blade, one or two slots in one column. Wider things - shelves, holders - need two blades tied together; not built.
- The plate in the drawing is cut solid; a shell plate's hollow is not drawn.
- A plate with no posts gives no room figure: the readout says how much the tab needs behind the plate.
