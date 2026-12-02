# Lathe

Turn a round piece. The Lathe is the Pottery Wheel's old **Edit on wheel** button, taken out of the Wheel and made a tool
of its own on the bar, with **no limit on pulls** and each pull shaped on its own.

- `nso_lathe.js` — headless: the recipe, the build, the description. Runs under node.
- `app-lathe.js` — the card, the live preview, the balls on the piece, the session and Undo.
- The geometry is the Wheel's (`app-wheel.js`): `NSO_wheelRelathe` reads the piece, `NSO_wheelPull` /
  `NSO_wheelPullClamped` cut each pull, `NSO_wheelTrim`, `NSO_wheelExtendRim`, the wall gate and the revolve.
  The Lathe carries no copy of any of it, and refuses by name if `app-wheel.js` is not loaded.
- Checks: `npm run lathe` (`tools/nso_lathe_test.js`, headless) and `npm run wire:lathe`
  (`tools/nso_wire_lathe_test.js`, the real page; `--shot` writes `tools/lathe-out/card.png`).

## Using it

Open **Lathe** on the bar with a piece selected. If the piece is a solid of revolution (stood upright) it goes on the Lathe:
read from its mesh, or — if the Lathe turned it before and nothing else has touched it since — with every pull it had
(`m.latheMemo`, believed only while `memo.soup === m.rawTris`; not saved with a project). Selecting another piece while the
card is open puts that one on instead. A piece that is not round, has an overhang, or has a hole through its axis is refused
in words (the Wheel's reasons), and the card has nothing to edit. **Nothing on the plate changes until something on the card moves.**

| control | does |
|---|---|
| **+ Add pull** | a new pull just after the selected one. **Double-click the piece** for a pull at that height |
| the list | every pull, in the order it is cut. Click a row to edit it. **●/○** parks it (kept, cutting nothing); **⧉** duplicates it; **↑ ↓** move it in the order; **✕** removes it. The dot turns orange when a pull was held back by a limit, red when it could not cut at all (hover the row's numbers for why) |
| name | call a pull what it is ("Collar", "Neck") — blank is *Pull n* |
| **At** | where, as a % of the piece's height (0 foot, 100 rim), on the piece as it is when this pull's turn comes |
| **Amount** | mm out (+) or in (−) at the centre |
| **Reach** | how far it fades out either side, % of the height |
| **Flat** | a flat top: the full Amount held this far either side of the centre — a band, a collar |
| **Lean** | the reach moves above (up) or below (down) the centre — a low belly, a shoulder |
| **Shape** | **Smooth** (the Wheel's cosine), **Round** (biweight, fuller), **Bell** (Gaussian), **Bead** (half-round: a bead out, a cove in), **V** (straight flanks: a groove, a ridge) |
| **Wall** | on a vessel: **Follow** (the inside moves with the outside, the wall keeps its thickness), **Outside** (only the outside moves — the wall thickens or thins there), **Rebuild** (the inside is rebuilt from the new outside at the piece's wall). Off on a solid |
| **Keep** | **Height** (default: the piece stays as tall as it is, material comes and goes — a lathe) or **Clay** (the Wheel's rule: the volume is conserved and the height gives) |
| **Trim** | mm off the base, a flat foot; stops short of the cavity floor |
| **Rim +** | height added at the rim by Extend; needs a straight band of wall and says so when there is none |
| **Facets** | flats round the axis (96 is the Wheel's) |
| **Reset all** | every pull, the trim and the rim off — the very mesh the Lathe read goes back. One Undo |

Each pull that cuts wears a **yellow ball** on the piece (the selected one bigger, its reach drawn as rings: the centre,
the ends of the flat top, the ends of the reach). Drag a ball **out / in** for the Amount, **up / down** for At.

**Live, then Set.** Dragging a slider or a ball previews on the piece itself (a throwaway geometry; the piece is untouched,
no Undo step). Letting go is Set: one Undo step (`latheReplace`). The buttons Set at once. A change that leaves the shape as it
was (a pull added at 0 mm, one moved while it cuts nothing, a name) keeps the recipe and makes no Undo step. Escape puts a
preview away; shutting the card does too.

**The Lathe's step lives in the piece's one history**, shared with the Router (docs/HISTORY.md). It is always first, and
any Router cuts come after it and are cut again when a pull is set. Undo puts the history back with the mesh. A turn of the
piece turns the step's frame (the balls are hidden on a piece no longer upright; the sliders still work). Another tool that
rewrites the mesh bakes the steps in, and the status line says so.

**A limit is not a refusal.** A pull that would take the wall under the nozzle floor (`NSO_Thickness.floorFor`) — or, in
Keep clay, need clay there is not — is held to as much as fits (bisection, `NSO_wheelPullClamped`) and the read-out says
by how much and why. Pulls are cut in list order, each on the piece as the ones before it left it.

## The shaped pull

`NSO_wheelPull` takes three more options for a single pull (`z`, `dr`): `flat` (mm either side of `z` at the full `dr`),
`taperLo` and `taperHi` (the reach below and above). Given any of them, the displacement is

    d(z) = dr                              |z − z0| ≤ flat
    d(z) = dr · f((|z − z0| − flat) / t)   t = taperLo below, taperHi above; 0 past the reach

with `f` from `NSO_wheelFalloff`, which gained `bell`, `bead` and `vee` beside `cosine` and `biweight`. Without them the pull
takes its old path unchanged, so the Wheel's pulls are what they were (`npm run wheel`: 300 gates). `NSO_wheelPullClamped`
now passes every option through to the pulls it tries. The Wheel's build also accepts more than four pulls in `recipe.more`,
though its card still shows four chips.

`Lean` maps to the two reaches as `taperLo = reach · (1 − 0.9 · lean)`, `taperHi = reach · (1 + 0.9 · lean)` — never all the
way to 0, which would be a cliff.

## Out of scope

The Lathe does not throw: no ball, Flatten, Open or Lip — those make a piece and stay on the Wheel. It holds a profile `r(z)`,
so (as on the Wheel) no overhangs, no re-entrant forms, nothing that is not round about the vertical.
