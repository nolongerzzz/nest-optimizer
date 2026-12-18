## Wall bar (2026-12-17)

**Asked for:** with the AMS on two cradles the 5 mm shell plates bend; the user proposed velcroed header bars with tabs that
hook into the plate's top row instead of screws, and a backer for the bottom. "Build them both."

**Built:** `nso_wallbar.js` (plan / make; pattern frame: z = 0 the plate's front, +z to the wall; tabs keyed by WALL-VIEW x,
`-x`, rounded 0.1; `tabs: null` = every candidate), `app-wallbar.js` (STORE `nso.wallbar.v1`, a clickable front view), the
**Bar** tile (eighth, after Cradle) and `#menu-wallbar` in index.html, `tools/nso_wallbar_test.js`,
`tools/nso_wallbar_drive_check.js`, docs/WALL-BAR.md. One part does both: Tabs on at the top, off at the bottom (a backer).

**Shape:** a block, front BACK = 0.2 behind the plate, depth stripD + standoff - 0.2 (20.8), length plate w - strip w - 1
(209). Tab = the Hook part's (NSO_WallHook.plan) neck + tab mirrored: stem y [slot top - seat - neck, slot top - seat], z
[-grip, front + 1]; catch z [-grip - tab, -grip], up to slot top - seat + catch. The plate drops `catch` onto them.
Pockets behind every covered non-tab slot: slot + fit, down by catch - seat, `tab + grip + 0.8` deep. Output turned half a
turn about y (not mirrored) onto its back; `origin` + `shift` undo it (the test's `back()`).

**Not done:** tabs in more than one row; a hollow bar.

**2026-12-18, the rail does it too:** `nso_wallstrip.js` rail spec gains `tab`, `tabs`, `pad`, `pocketFit`; `make(.., { pattern,
hook })` builds them via `railPlate(P, pattern, hook)` (NSO_WallBar.plan for the rail's band, `dy` plate y -> rail y,
`topPlateTop` from the top screw row) and turns them half a turn about y onto the rail; the rail then prints on its back.
Parts from `make` now carry `origin` + `shift`. app-wallstrip.js passes the locked pattern and the Hook spec
(`makeOpts`), draws `#ws-rail-map` and toggles `rail.tabs` (`nsoWallStrip.toggleRailTab`). Without a pattern nothing changes.

