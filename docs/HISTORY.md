# One history per piece

The Lathe and the Router keep their work in **one ordered history on the piece**: a base mesh and the steps that,
replayed from it, make the piece. Both cards read and write this one history; neither keeps a list of its own.

- `nso_history.js`: headless. The format, the replay, the rigid carry. Runs under node.
- `app-history.js`: the page side. Keeps the history on the piece, commits it with the mesh, carries it through a
  turn, and bakes it when another tool rewrites the mesh.
- Checks: `npm run history` (`tools/nso_history_test.js`, headless) and `npm run wire:history`
  (`tools/nso_wire_history_test.js`, the real page, driven by real clicks, drags and keys).

## The history

```
m.history = {
  v      1                     the format version (a saved project carries it)
  base   the mesh the history starts from (raw frame, Z up, mm)
  steps  [ { kind: 'lathe',  piece, recipe, frame },     at most one, always first
           { kind: 'router', op }, ... ]                 the Router's cuts, in order
  soup   the mesh the history made - the piece's own mesh while the history holds
  baked  { by, steps, words }  when another tool baked the steps in (see below)
}
```

**Replay** turns the base by the Lathe step (`NSO_latheBuild`, revolved, placed by `frame`), then cuts every Router
op in order (`NSO_routerBuild`). The Lathe step comes first because a cut made after turning is made on the turned
piece, and an indexed cut makes the piece no longer round.

**The Lathe step's frame** (`{ R, t }`, raw = R p + t) places the turned piece where the piece was. When the Lathe
reads a piece, the frame is the axis it was read at, so the turned piece no longer jumps to the origin. A pose bake
turns the frame with the piece.

A history object is never edited in place. Every change makes a new one, so an Undo entry holding the old one holds
exactly what the piece had.

## Lathe and Router together

- **Lathe on a piece with Router cuts.** The Lathe reads its profile from the history's base, the mesh before any
  cut. Setting a pull turns it and then cuts every Router cut again on the new turning (async, the kernel). The
  preview while dragging is the turning alone; the card says the cuts are kept.
- **Router on a turned piece.** Cuts are made on the turned piece (the base turned by the Lathe step). Editing a cut
  replays the turning and every cut.
- **A cut whose material moved** (B3). Each Router op keeps what it last removed (`op.removed`). Suppose a replay
  leaves the op itself unchanged but changes that volume by more than 5%, as when a Lathe pull moves the surface under
  it. The op then carries `drift: { was, now }`. Its row in the Router's list gets a warning dot and a hover note
  ("This cut now removes … - it removed … before a change under it"). The flag stays until the cut is edited.

## Undo, Redo

`pushUndo` puts the piece's history on every Undo entry that names a piece (`entry.prevHistory`), and Undo puts it
back once, for every kind of entry (`undoLastStep` wraps the branches). So Undo always restores the history together
with the mesh, whichever tool made the step. Redo's plate snapshot copies every field of the piece, the history
included.

## A turn keeps the history (B1)

A rigid turn of the mesh is not an edit, so it turns the history with the soup, as `nsoTurnMaskPlanes` does for paint
(`nsoHistoryTurn`, `NSO_historyCarry`). The base, every Router op's face frame (origin, n, u, v) and the Lathe step's
frame are all turned. Afterwards `history.soup` is the new mesh and every step is still editable. The two places that
rewrite `rawTris` as a pure rigid turn both do this:

- `nsoBakePlacedPose`: Rotate 90°, Tip, Flip, Roll, Stand, the rotate handles, Cut-plate's pose bake.
- `rotateActiveModelY`: the Cut card's yaw.

`nsoPoseHome` (the checks' "back to as loaded") puts back the history it found there along with the mesh.

## Another tool rewrites the mesh: the history is baked (B2)

The check is central: a piece with a history has its `rawTris` watched, and setting it schedules a check that runs
once the setting code has finished (a microtask), so it never depends on a card being open. If the history no longer
made the mesh, it is **baked**: the mesh becomes the new base, the steps are no longer editable, and the status line
says so in one line, naming the tool from the Undo entry on top. For example: *"Mirror rewrote history box: 1 Router
cut is baked in and no longer editable (Undo brings it back)"*. Undo of that tool restores the old mesh and its history.

`nsoHistoryCurrent(m)` is what a save asks for: the history only if it made the piece's mesh as it is now.

**Could become replayable steps later** instead of baking: Scale (uniform or per axis), Mirror, and Move/Rotate of the
mesh itself. Each is a pure transform of the whole mesh, so it replays exactly and cheaply. Mirror needs the frame
handedness rule (flip v, reverse each chain) that a turn does not. Not built.

## Memory

While there are no steps, `base` is the piece's own mesh (no copy). Once there are steps it is a second mesh: 36 bytes
a triangle, so about 36 MB for a 1-million-triangle piece. Undo entries share it by reference and never copy it. A turn
makes one turned copy. Every edit replays every step: the Lathe's revolve is cheap, while each Router cut is one boolean,
run in the worker for a big piece.
