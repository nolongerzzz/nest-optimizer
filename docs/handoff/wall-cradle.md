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

### 2026-12-16: two halves and a centre spine (replaces the one-piece cradle and its sliding teeth)
Asked for: hooks on both edges (one edge hung lopsided), the comb dead centre in a lengthwise track, no lip behind the box, first
rib at 35. A cradle is now THREE flat pieces: `Cradle half A` / `Cradle half B` (mirror images, each on its outer face with its hooks
on the bed; A has five pegs, B the sockets) and `Cradle spine` (a blade-thick plate in a pocket between the halves: a back strip with
hooks in the MIDDLE slot column, a rail RAIL = 8 deep along deck and arm, the comb's teeth above the arm). Thickness is no longer a
field: `span` slot pitches between the edges' hooks + a blade (36.7 on a 32 stagger; 0 = auto). `make: 'pair' | 'one'` replaces
`side` (no left / right any more). Gone: `thick`, `keel`, `combT`, `side`, `P.tracks`, the `Cradle tooth` pieces. `rearFin` defaults
to 0, `combBack` to 35. `plan().spine` = { body, teeth, hooks, mid, t, ... }; `plan().comb` is the spine when it has teeth, else null.
STORE key `nso.wallcradle.v3`. The test puts the three pieces together (B un-mirrored and turned over) before hanging them.
Not done: nothing locks the halves but pegs (glue); the spine's hooks reach the halves only through three pegs.

### 2026-12-16 (later): back to one solid cradle, three columns of hooks, a slide-on comb (replaces the halves and spine)
Asked for: one solid piece, a real third column of tabs, a more solid comb sliding onto the top; supports are fine if hidden.
Two pieces a cradle: `Cradle` (kind 'cradle', T = span x px + blade, three hook columns `plan().cols` [{name, c0, c1, rows, over}]:
bed face clean, middle and top face over air with their bed-side face trimmed `supFit`) and `Cradle comb` (kind 'comb', `combT`
thick, rail CH = 5 deep, two L keys KS/KD/KF/KL = 5/6/3/6). The comb drops in `slide` = KL + fit up the arm and slides down to lock;
its pocket is `plan().comb.cuts` (t, h) / `cutPts` (a, b), extruded combT + 2 fit about T / 2. `armT` default 16 (14.25 needed).
Gone: halves, spine, pegs, `plan().spine`. STORE `nso.wallcradle.v4`. The test puts the comb on (drop, slide, lock) then hangs it.
2026-12-16: after a printed comb was tried in the AMS 2 Pro (the middle gap fit exactly, the outer ends tight): `endTrim` (1) off the first tooth's start and the last tooth's end, `lead` (1.5) chamfer on every tooth's top corners. `plan().comb.ribs` still reports where the ribs and end walls are.
2026-12-16 (printed): the end-wall pinch is a fillet inside each AMS end wall - End trim is the knob. A printed slice of hooks went on tight and was hard to release: the click is now on the bed-face column's top hook only (`plan().cols[i].click`); tune Fit / Grip / Click on the Hook part.
