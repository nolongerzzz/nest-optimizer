# Wall cradle — a tilted carrier that hangs in a wall plate's slots: one solid piece and a slide-on comb

`nso_wallcradle.js` (headless, on the Manifold kernel), `app-wallcradle.js` (the panel), the **Cradle** part of the **Wall
mount** card. Two cradles hang in the plate under the ends of a box - a filament changer - and hold it leaning forward,
off the wall, with no shelf. Made to the locked plate's pattern (docs/WALL-PLATE.md) and to the Hook part's fit
(docs/WALL-HOOK.md): the same neck, tab, catch and click, so what a test hook proved carries over.

```
node tools/nso_wallcradle_test.js           the comb put on and locked, the cradle hung in a plate mesh, the ribs, fields, refusals
node tools/nso_wallcradle_drive_check.js    the Cradle part in the app: a pair previewed, the Hook part's fit, fields, Add / Undo
```

## The pieces - two to a cradle, a cradle and its comb fit one bed

| | |
|---|---|
| **Cradle** | one solid, printed lying on one outer face: the side outline extruded the cradle's thickness |
| **Cradle comb** | one flat piece, printed lying on its side: a rail, teeth above it, two keys below |

**How thick.** The plate decides: the outer columns of hooks are **Span** slot pitches apart and the cradle is that plus
one blade. On the 32 x 23 staggered plate Span 1 is **36.7 mm** (Span 2 is 68.7; nothing between - a hook has to be over a
slot). Span 0 picks the smallest that is 30 mm or more (on a plain grid an even one, so a column falls in the middle).

**Three columns of hooks.** Down each outer face, and down the middle (on a stagger, in the rows between): 5 + 4 + 5 with
Hooks 5. The bed-face column prints clean. The middle and top-face columns print over air: **support them** (tree supports
from the build plate reach them; they are behind the plate, nothing shows). Their face over the support is trimmed
**Trim** (0.1) so support scars do not tighten them in the slot.

## The cradle, from the side

- **Back** on the plate, from just above the top slot to below the lowest hook. **Hooks** (default 5: a 220 plate's
  height) in every slot down a column - 46 mm apart on the 32 x 23 plate.
- **Deck** level from the back out to **Stand-off** (room for a lid and cables behind the box), then the **Arm** (16 thick,
  to take the comb's channel and keys) falls forward at **Tilt** for **Arm** mm. No stop behind the box - **Rear fin** and
  **Front lip** are there if wanted (0 = none).
- **Strut** along the bottom, **Post** at the front, **Web** diagonals between arm and strut: a truss.

Hang it like a hook: held Catch high, straight in, then down - all the hooks at once. Only the bed-face column's top hook
clicks: with three clicks a printed cradle was hard to lift back off a light plate (2026-12-16). Fourteen hooks bind more
than one: if it goes on tight, ease the Hook part (Fit, Grip, Click) - the cradle uses its settings.

## The comb

The box's end wall has ribs running up it (on an AMS 2 Pro about every 75 mm); a solid ridge cannot go up inside it. The
comb is **Thick** (6) across, dead centre on the arm: a rail 5 deep in a channel along the arm's top, **Teeth** standing
**High** above it, each **Pitch** less **Gap** long (the gap is the room for a rib), the first rib **From top** (35) down
the arm. Under the rail, two L-shaped keys whose feet point down the arm.

**End trim** (1) comes off the outer end of the first tooth and of the last: on the AMS 2 Pro the end walls there were
tighter than the ribs between (printed and tried, 2026-12-16): there is a small round just inside each end wall, where
it meets the side wall, and the end teeth pinch on it. Trim past its radius. **Lead-in** (1.5) chamfers every top corner of the teeth so the
ribs find their gaps as the box comes down, instead of having to be lowered exactly square.

Putting it on: drop it straight into the channel 6.25 mm up the arm from home, then slide it down. The feet go under
ledges in the arm (it cannot lift); the rail's front end and the keys' stems meet the ends of their pockets (it cannot go
further down). The ribs push the teeth down the arm - into the lock - so with the box on it stays locked; it comes off
only slid back up with the box off. **Fit** (0.25) is the clearance all round it.

The comb's pocket is a cavity in the middle of the cradle, so its ceiling prints as a short bridge - hidden under the comb;
support it if the printer sags there. If the ribs turn out closer or wider than set, only the comb is reprinted.

Each tooth needs Pitch of arm: two fit the default 200 arm; three need 267, which is over a 256 bed.

## Load

The hooks' necks carry the weight in the slots; the top hooks' tabs hold the pull; the back's foot pushes on the plate.
All of it goes into the **plate**, between its corner screws - not straight into a strip.

## Known limits

- The comb is fixed dead centre: it meets the box's wall by where the cradle hangs (to the plate's 16 mm column step) and
  by the box's own play.
- Nothing holds the comb from sliding back up the arm but friction - nothing pushes it that way.
- Pitch, From top and the wall's depth are measured by hand; the box's own shape is not modelled.
- 223 x 207 on the bed - a P1S, not an A1 mini.
