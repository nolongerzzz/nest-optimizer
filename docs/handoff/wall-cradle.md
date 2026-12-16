## Wall mount: the Cradle part (a tilted carrier for a filament changer, on the plate's slots)
New part tile Cradle: nso_wallcradle.js (headless) + app-wallcradle.js (panel `#menu-wallcradle`), docs/WALL-CRADLE.md. A left and
a right cradle (mirror images, each one outline `Thick` deep printed on its outer face) hang in the plate by `Hooks` hooks down one
slot column - the Hook part's neck / tab / catch / click, read from `nsoWallHook.spec()` - and hold a box leaning `Tilt` degrees,
`Stand-off` off the plate: back, level deck, sloping arm, bottom strut, front post, zig-zag webs, a rear fin, an optional front lip.
The comb is a row of separate TEETH (2026-12-15: the box's end wall has ribs every ~75 mm, so a solid ridge cannot go up inside it):
each a short ridge on one dovetail keel, Pitch less Gap long, sitting between two ribs - the ribs bear on the teeth's ends and stop
the box sliding. One dovetail track across the arm's top per tooth, so a tooth slides to anywhere across the cradle. Nothing needs support. Parts carry `origin` and `shift` so a test
can put them back in their own frame. Load goes into the plate, not a strip.
Gates: `npm run wallcradle` (testSteps: hung in a plate mesh - five hooks clear going in and seated, held; the comb clear across its
travel and held by its dovetails), `npm run wallcradle:drive` (driveSteps). Paint scope: none.
Not done: the box (AMS 2 Pro) is not modelled - arm length, fins and comb are fields; no lock on the comb beyond its fit.
