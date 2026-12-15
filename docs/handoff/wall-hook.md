## Wall mount: the Hook part (the first hang-on part, and the slot fit test)
New part tile Hook on the Wall mount card: nso_wallhook.js (headless) + app-wallhook.js (panel `#menu-wallhook`), docs/WALL-HOOK.md.
A blade as thick as the slot less Fit each side, printed on its side: spine on the plate's front, neck through the slot, a tab
behind the plate that ends Catch lower than the neck (push in held Catch high, drop), a click bump on the tab, an optional peg in the
next slot down the same column, an arm with an upturned tip. Made to `nsoWallMount.pattern()` - the locked plate, else the Plate part;
app-wallmount.js now fires `nso-wallmount-plate` on window when the library or lock changes and the hook remakes itself.
nso_wallpattern.js patterns gained `slot.round` (half-circle ends: the blade seats above the slot's bottom) and `collar` (a shell
plate's wall round each slot: the click snaps under it). Plates saved before this lack both - re-save / re-import to get the click placed.
Gates: `npm run wallhook` (testSteps: the hook is put in a plate mesh - clear going in and seated, held forward / down / sideways),
`npm run wallhook:drive` (driveSteps). Paint scope: none. Not done: multi-blade parts (shelves, holders).
