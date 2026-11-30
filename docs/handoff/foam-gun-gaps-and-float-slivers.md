## Float leaves no slivers; the GUN's gaps glow and fill in one hold (foam-gun-gaps, 2026-11-30)
The owner floated the centre hole of a coax wall plate shut and was left with 157 slivers round the
hole and along the hex boss, each a separate click-and-hold for the GUN. Two changes, both in
`nso_foam_gun.js` with their UI in `app-foam.js`; full description in docs/FOAM-GUN.md §2, §6, §7.
- **Float (and the GUN) on walls that slant across the slabs.** Each slab's foam was its middle's
  outline, so a wall slanting across the slabs left the wide end's wedge at every slab - a
  staircase of slivers (a plain round hole floated across: genus 38). Each slab now also holds
  its pocket read just inside both its ends (`slabArea`, kept inside the held outline at all three
  heights), the wedge past the pocket's last slab is filled (`beyond`), a run of same-shape slabs
  holds all their outlines (not the first one's), and sealed voids under 0.001 mm³ are dropped
  after the weld (`dropSpecks`). Float across a round or a turned hex hole now fills exactly the hole.
- **Float fills only the air the edge spans.** The straight edge's hull, across a hole through a
  hex boss hanging behind a plate's skin, ran from the boss's foot to the skin and held wedges of
  the open back; Float filled them as steps beside the boss (176 mm³ outside a 318 mm³ hole on a
  model of the coax plate) - the source of the slivers. Only dip parts that reach the edge are
  kept now (`dipAt`); gate 14.
- **GAPS.** `scan` finds every gap (holes in each slab's section and pockets behind a 0.2 mm mouth,
  chained across slabs) with a seed, centre, volume, width, thin flag (< 1 mm) and outline;
  `sprayMany` fills a list of them in one union and one Undo. Both run in slices and stop when stale.
  The GUN scans on arming and after every set; every gap glows (dots through the piece, sliver
  outlines); a tap on a dot picks it, Pick all slivers / Clear picks / Fill picked in the panel, and
  with anything picked a hold fills every pick; a hold on a dot fills that gap too (sealed voids
  included). A press on a dot is always the gaps', never the single spray's. Taps are told from
  holds by the events' own timestamps, and nothing ghosts or computes until a press has outlasted
  a tap. Undo puts the gun away (as before); if the piece changes under an armed gun it is rescanned.
- **Files.** `nso_foam_gun.js` (sectionAtZ, gapsCached, slabArea, beyond, prismsOf, dropSpecks,
  scan, sprayMany, chunked; aimAt takes `aim.seed`), `app-foam.js` (GAPS section; gunDown / gunUp /
  gunHover / gunTick / gunPrepare / gunCancel hooks; `nsoFoamGun.gaps / rescan / pick /
  pickAllSlivers / clearPicks / fillPicked / dotAt`), `index.html` (the GUN panel's three buttons
  and `#foam-gun-gaps`), `styles.css`.
- **Checks.** `foam:test` (gun test 95 -> 129 after the merge with the countersink Float fix: gates 12 Float across holes, 13 scan / sprayMany, 14 Float across the coax hole),
  `foam:drive` 110 (section 18: real taps, a real hold, a hold on a sealed void's dot). The owner's coax plate:
  157 slivers filled in one hold, one shell, `mesh_validate.py --gate` PASS.
- **Not done.** No box-select of dots; scan and bulk fill take seconds on hundreds of slabs (sliced,
  not instant); `testStepWeights` `foam:drive` not re-measured.
