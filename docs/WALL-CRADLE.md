# Wall cradle — a tilted carrier that hangs in a wall plate's slots, with sliding comb teeth

`nso_wallcradle.js` (headless, on the Manifold kernel), `app-wallcradle.js` (the panel), the **Cradle** part of the **Wall
mount** card. Two cradles, a left and a right, hang in the plate under the ends of a box - a filament changer - and hold it
leaning forward, off the wall, with no shelf. Made to the locked plate's pattern (docs/WALL-PLATE.md) and to the Hook
part's fit (docs/WALL-HOOK.md): the same neck, tab, catch and click, so what a test hook proved carries over.

```
node tools/nso_wallcradle_test.js           the cradle hung in a plate mesh, its comb slid in its tracks, the fields, refusals
node tools/nso_wallcradle_drive_check.js    the Cradle part in the app: a pair previewed, the Hook part's fit, fields, Add / Undo
```

## The pieces

| | |
|---|---|
| **Cradle right / left** | one piece each, **Thick** across the wall, printed lying on its **outer face**. Mirror images |
| **Cradle tooth** | `Teeth` per cradle, all alike: a short ridge on one dovetail keel. Printed on its outer face |

Nothing needs support: the cradle is one outline with its hooks on the bed face; a tooth is its ridge and one short post.

## The cradle, from the side

- **Back** on the plate, from just above the top slot to below the lowest hook. **Hooks** (default 5: a 220 plate's height)
  go in every slot down **one column** - every second row on a staggered plate, 46 mm apart on the 32 x 23 one. They are
  as thick as the slot allows (the Hook part's blade) and sit on the cradle's outer face.
- **Deck** level from the back out to **Stand-off** (room for a lid and cables behind the box), then the **Arm** falls
  forward at **Tilt** for **Arm** mm. **Rear fin** square to the arm behind the box; **Front lip** at its lower end (0 = none).
- **Strut** along the bottom, **Post** at the front, **Web** diagonals between arm and strut: a truss. With few hooks the
  strut drops so there is still a truss under the arm's lower end.

Hang it like a hook: held Catch high, straight in, then down - all the hooks at once. Only the top hook has the click.

## The comb

The box's end wall has ribs running up it (on an AMS 2 Pro about every 75 mm); a solid ridge cannot go up inside it. The
comb is a row of **Teeth**, each its own piece: a ridge **High** x **Thick** that fits between two ribs - **Pitch** less
**Gap** long, the gap being the room left for a rib - on one dovetail keel. The first rib (or the corner the first tooth
starts after) is **From top** down the arm. The ribs bear on the teeth's ends: that is what keeps a leaning box from
sliding down the arm.

The arm has one dovetail track across its top per tooth (10 wide at the top, 15 at the bottom, 4.5 deep - they are in the
outline, so they print as plain walls). A tooth slides in from either side and can sit anywhere across the cradle: travel =
Thick − **Keel**. That is what lets it meet the box's wall wherever the plate's slot columns put the cradle. **Fit** is snug
(0.1) so it stays put; nothing else locks it. If the ribs turn out closer or wider than set, only the teeth are reprinted -
unless Pitch moves a track by more than a tooth can absorb.

Each tooth needs Pitch of arm: two fit the default 200 arm; three need 243, which is over a 256 bed with an 18° tilt.

## Load

The hooks' necks carry the weight in the slots; the top hooks' tabs hold the pull; the back's foot pushes on the plate.
All of it goes into the **plate**, between its corner screws - not straight into a strip.

## Known limits

- A tooth is held across the cradle by its fit alone.
- One column of hooks, on the outer face. The cradle's inner part only leans on the plate.
- The box's own shape is not modelled: Arm, the fins and the comb's pitch are set by hand.
- As long as the arm reaches and as tall as the back: the defaults are 223 x 223 on the bed - a P1S, not an A1 mini.
