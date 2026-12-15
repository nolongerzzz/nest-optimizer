## Wall mount: the plate library, the locked plate, Import 3MF
The Wall mount card keeps saved plates (localStorage `nso.wallmount.plates.v1`) and LOCKS one: its PATTERN - plate size and
thickness, slot width and length, pitches, stagger, every slot's middle, screws, posts - is what other parts are made to fit.
`window.nsoWallMount.pattern()` returns `{ name, locked, pattern }` (the locked plate, else the Plate part as it stands); the strips'
Fit the plate reads it. Hang-on parts (hooks, shelves, holders) are NOT built yet - they should read the same call.
Save card plate = the Plate part's spec + `NSO_WallPattern.fromLayout`. Import 3MF = nso-3mf-read.js + `NSO_WallPattern.measure(soup)`
(new headless module nso_wallpattern.js): five cuts through the plate's thickness, a hole counts if it shows in all five at its
smallest size, round = screw, else slot; any orientation. Open in card = the saved spec, or `toSpec(pattern, NSO_WallPlate)` for a
measured plate (it reports whether the card's layout reproduces every slot).
Known: a pattern's left/right is the card drawing's (plate face down, from above), i.e. mirrored against the plate seen on the wall;
that is how nso_wallplate.js has always made plates, and only shows on a plate that is not symmetric.
Gates: `npm run wallpattern` (testSteps), `npm run wallmount:drive` (driveSteps). Paint scope: none.
