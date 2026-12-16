# Wall cradle — a tilted carrier that hangs in a wall plate's slots: two halves and a centre spine with a comb

`nso_wallcradle.js` (headless, on the Manifold kernel), `app-wallcradle.js` (the panel), the **Cradle** part of the **Wall
mount** card. Two cradles hang in the plate under the ends of a box - a filament changer - and hold it leaning forward,
off the wall, with no shelf. Made to the locked plate's pattern (docs/WALL-PLATE.md) and to the Hook part's fit
(docs/WALL-HOOK.md): the same neck, tab, catch and click, so what a test hook proved carries over.

```
node tools/nso_wallcradle_test.js           a cradle put together and hung in a plate mesh, the ribs, the fields, refusals
node tools/nso_wallcradle_drive_check.js    the Cradle part in the app: a pair previewed, the Hook part's fit, fields, Add / Undo
```

## The pieces - three to a cradle, all flat, none needs support

| | |
|---|---|
| **Cradle half A** | the frame's outline, half the cradle thick, printed lying on its **outer face**: hooks on the bed, pegs on top |
| **Cradle half B** | A's mirror image, with sockets where A has pegs |
| **Cradle spine** | a plate one hook-blade thick: a strip down the back with hooks, a rail along the deck and arm, the comb's teeth |

Press the spine onto half A's pegs, close half B over it. The two cradles of a pair are alike - there is no left and right.

**Why halves.** A hook only prints clean on the bed face, so one piece can only be hooked down one edge - it hangs
lopsided. Two halves, each with its hooks on its bed face, put hooks on **both edges**. The spine is flat, so its hooks
print as part of its outline: it hooks the column of slots **between**, and it puts the comb **dead centre**.

**How thick.** The plate decides: the two edges' hooks are **Span** slot pitches apart, and the cradle is that plus one
blade. On the 32 x 23 staggered plate Span 1 is **36.7 mm** over three columns of slots (the edges' hooks in every second
row, the spine's in the rows between: 5 + 4 + 5 with Hooks 5). Span 2 is 68.7. There is nothing in between - a hook has to
be over a slot. Span 0 picks the smallest that is 30 mm or more (on a plain grid an even one, so that a column falls in
the middle).

## The cradle, from the side

- **Back** on the plate, from just above the top slot to below the lowest hook. **Hooks** (default 5: a 220 plate's
  height) go in every slot down a column - 46 mm apart on the 32 x 23 plate.
- **Deck** level from the back out to **Stand-off** (room for a lid and cables behind the box), then the **Arm** falls
  forward at **Tilt** for **Arm** mm. No stop behind the box by default - **Rear fin** and **Front lip** are there if
  wanted (0 = none).
- **Strut** along the bottom, **Post** at the front, **Web** diagonals between arm and strut: a truss. With few hooks the
  strut drops so there is still a truss under the arm's lower end.

Hang it like a hook: held Catch high, straight in, then down - all the hooks at once. Only the halves' top hooks click.

## The spine and its comb

The halves leave a pocket between them (half in each, **Fit** clear all round): down the back, along the top 8 mm of the
deck and arm, open above the arm. The spine lies in it. Three pegs on half A go through it into half B - two under the
teeth, one in the deck by the top hooks - so it cannot slide along the arm, lift or lean; the pocket's floor is under it.
Two more pegs along the strut line the halves up. Pegs are 5 mm in 5.3 sockets: a drop of glue if they are loose.

The box's end wall has ribs running up it (on an AMS 2 Pro about every 75 mm); a solid ridge cannot go up inside it. The
comb is the spine's top edge: **Teeth** standing **High** above the arm, each **Pitch** less **Gap** long, the gap being
the room for a rib. The first rib is **From top** down the arm from its top end (35 on the AMS 2 Pro). The ribs bear on
the teeth's ends: that is what keeps a leaning box from sliding down the arm. A tooth is a blade (4.7) thick.

If the ribs turn out closer or wider than set, only the spine is reprinted. **Comb** off leaves the spine without teeth.

Each tooth needs Pitch of arm: two fit the default 200 arm; three need 266, which is over a 256 bed.

## Load

The hooks' necks carry the weight in the slots; the top hooks' tabs hold the pull; the back's foot pushes on the plate.
All of it goes into the **plate**, between its corner screws - not straight into a strip. The halves' ten hooks are part of
the frame; the spine's four are tied to it by the three pegs (and the spine cannot sink in its pocket).

## Known limits

- The comb is fixed dead centre: it meets the box's wall by where the cradle hangs, to the plate's 16 mm column step, and
  by the box's own play.
- Pitch, From top and the wall's depth are measured by hand; the box's own shape is not modelled.
- The halves are held together by the pegs, the plate and the load - no screws, no snap. Glue is the lock.
- As long as the arm reaches and as tall as the back: the defaults are 223 x 207 on the bed - a P1S, not an A1 mini.
