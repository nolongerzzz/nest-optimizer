# Calibrate: dialing a filament in, per printer (2026-12-01)

`app-calibrate.js` (the panel), `index.html` `#print-mode-cal` / `#cal-panel` (the Print card's second mode, at its top),
`nso-print-planner.js` (the fan test, the PA test, the dialed-in K, the flow squares), `app-print.js` (the rows, the fan cap).

The owner: print quality does not stay the same from one filament or printer to the next. PETG's layer bonding comes and goes through a
print. A PLA Glow on a hardened steel nozzle failed six test plates in the first few layers. Moving the flow ratio did not change things the
same way twice. They suspected flow ratio and print speed. What they asked for: *a calibration tab in the print card, with tests that could be
printed and dialed in for each filament and printer, to resolve each area of issue.*

## What was going on (before any test)

- **PETG's fan swings layer to layer.** ELEGOO PETG's cooling (Studio's Generic PETG) runs the part fan at 40 % on a layer that takes 30 s or
  more, rising to 90 % on a layer under 12 s, and at 90 % on any overhang past 10 %. A part whose cross-section changes gets
  different cooling at different heights, so its layers bond more at some heights than others. That fits "comes and goes throughout layers".
  The section spells this out for whatever filament is picked, and the Cooling test finds a cap (**Max fan**).
- **Flow ratio only works under the max flow.** When a line asks the hotend for more than it can melt, the line comes out thin whatever the flow ratio
  says. Fast, long moves suffer; slow ones look right. So a flow-ratio change seems to act differently each time. Max flow has to be found
  first, and the flow ratio under it.
- **Hardened steel conducts heat less well** than the stock stainless nozzle. The same filament wants more heat and melts less per second
  through it. Glow and other filled filaments are also thicker in the melt. The tower starts hotter for hardened steel, and the section suggests
  starting there when first layers fail.

## Print / Calibrate: the card's two modes (2026-12-01, the owner's second pass)

The owner, after the first version: *"move this to the top of the print card as its own toggle. It's big enough that it deserves its own
space, and right there when you enter the card so it doesn't get mixed into the print controls."* And: *"I selected first layers fail, and
it wants me to print an entire tower ... make it a little more beginner friendly: a filament selected, and quick short prints to get things
off on the right foot with temp / flow / cooling, before going into What's wrong?"*

**The switch** (`#print-mode-print`, `#print-mode-cal`) is the first thing in the Print card, remembered (`nso.print.mode`). In Calibrate
the card shows, top to bottom: the switch, the Printer and Nozzle rows (`.cal-keep-top`), the panel (`#cal-panel`), and the slice rows -
Slice, Preview, Export, Save as, Send to printer, the readout (`.cal-keep`). Every other row and section of the card is hidden (CSS
`order` and `.is-cal`), not removed: Print brings them back as they were.

**The panel**

| | |
|---|---|
| Filament | `#cal-filament`: the Print side's Filament row, picked from here (one choice) |
| Spool | free text (PLA Glow, ELEGOO PETG black ...), remembered per filament; each name keeps its own numbers |
| Nozzle is | Stainless (stock) / Hardened steel, kept per printer |
| For ... / Dialed in | the combination, and what is saved for it; **Use these**, **Forget** |
| **Dial in** (open) | every test, in five sections (below); the next to lock is marked Next; the sections stay folded until opened (2026-12-19, the owner: "keep all of the test tabs closed inside dial in by default") - a symptom picked still opens its tests |
| **What's wrong?** | a symptom marks its tests and opens their sections |
| About this filament and nozzle | the fan's swing in words, hardened steel, filled spools, the order |
| Done testing | every test row off |

Every test has **Put on plate** and **Slice** side by side (Slice is the card's; the panel says when it is done and what it made), what to
look for, and its result as a **list to pick from** - the bands or squares it printed, or for the first layer what it can look like - then
**Save**. A test that has been saved is marked done with what was picked. Putting a test on the plate takes the earlier test pieces off
(each its own Undo); other pieces stay, and the panel says they print too.

## Dial in (2026-12-08)

The owner's layout: one **Dial in** fold, its sections in this order, each test where what it settles lives.

| Section | Tests |
|---|---|
| **Temp** | Nozzle temperature: quick, then the full tower - Bed temperature - Cooling fan: quick, then the full staircase - Cooling fan: first layers |
| **Flow** | Flow ratio: quick, then full - Max flow - First layer flow - Elephant foot - Top surface flow |
| **Pressure advance** | Tower - Lines |
| **Retraction** | Pillars - Cones (not built yet) |
| **Special tests** | Waves - Wave stair - Step-back limit - Torture test |
| **Reference tests** | Fuzzy skin wall - Walls and infill grid: charts to print once and keep; nothing in them is ticked or locked (2026-12-30) |

**Profile now** (2026-12-20, the owner: "Apply this to all of the calibrate tests"): under each test's description, a line with what the setting it dials in is now - the card's row, else the filament's, else the profile's (PA: the filament's pressure_advance; top surface flow 1; first layer flow 100 %; no fan cap: the filament's fan as high as it swings; fuzzy skin off: its numbers when on) - in the words its lock would use, so Start and Stop can be set round it. The Waves test shows its own in its fields' placeholders; the Wave stair and the torture test lock nothing and show none.

The four verified-default tests are unchanged (nozzle temperature, flow ratio, first layer flow, cooling fan - the quick ones); the
tests numbered as the page shows them (tools/nso_calibrate_markup.js).

### The tests added 2026-12-08

| Test | Prints | Picks | Saves (with the filament, on this printer) |
|---|---|---|---|
| **Cooling fan: first layers** | 25 mm tiles 2 mm tall, each its own fan on the layers the filament keeps its fan off (the **Fan-off layers** row; PLA 1, PETG 3), tagged; Start / Step / Stop | the most fan that keeps the corners down and the first layer one sheet | **First layers fan** (Studio's `first_x_layer_fan_speed`; `close_fan_the_first_x_layers` is Fan-off layers) |
| **Elephant foot** | 20 mm blocks 5 mm tall, each with its first layer pulled in by its own amount (0 to 0.25 by 0.05), tagged (.05 = 0.05 mm) | the block whose bottom edge measures the same as 2 mm up, across the sides without the tab | **Elephant foot** (Studio's `elefant_foot_compensation`; the P1S template's 0.15, the A1 mini's 0) |
| **Bed temperature** | ONE value a print: a 50 mm single-layer pad at the Bed box's temperature, tagged | every print made is kept; tick the best | **Bed temp** |
| **Walls and infill grid** | (the owner, 2026-12-30, a sketch, "for testing different TPU Shores") 25 blocks, 20 mm square and 20 tall: a row each wall loops 1 to 5 (1 at the back), a column each infill density, five from **Infill from** (10) to **Infill to** (50), 0 to 99; gyroid; **Top layers** 0, open on top, so the infill shows and no skin stiffens the squeeze; **Block size** (no bigger than the bed has room for five rows of) and **Block height**. Each block a part of its own (`printOver`: walls, density, pattern, topLayers), its tab `walls/density`. The bottom layers are the card's | squeezed by hand; one grid a filament, kept | nothing: a reference |
| **Waves** | ONE value of each wave lever a print (the owner: "stepping clouds the reading"): the wide band (Width, 40 mm unless typed: 10 to 160), a 6 mm post 5 mm tall and the band one layer, Reach out (30) and 40 wide; waves on, cap on, outline off, tie ON and the floor's perimeter ON, 0.35 / 0.15 on PLA and PETG alike - where every print starts since 2026-12-19 (the owner: "Tie above as it grows is the default mode we need to build from"; Floor fill before walls and Floor along the waves removed from the test), **Built above** (mm of ordinary part over the floors, walls, infill and a top, to see how it holds on the tied floor) - its first **Eased layers** (3) laid over the band from the post out at **Eased speed** (30 mm/s) at most: the first 2-floor print with 3 mm above (2026-12-20, PLA) held through the floors, then "It lifted when the infill pattern went down. It's too fast, and starts at the lip like before" - the sparse zigzag ran corner to corner at full speed, starting 24 mm out; on an eased layer it is broken into its lines, each from its end nearer the post, the lines out from the post (NSO's wave_overhang_ease_layers / wave_overhang_ease_speed, the Print card's rows under Floor wall loops) (a checkbox, **Tie above as it grows**, 2026-12-18: the owner's "building the wave and stepping up to lay the floor in one sequence" - after each front the nozzle climbs a staircase, a step a floor layer - the first floor over the joint two fronts back, each next floor two fronts further back - then comes down for the next front, so every floor is built with the band instead of over a finished band (2026-12-18, "we need multi level tie, only"; the floors stay inside the part: a band with no layers over it ties nothing). One sweep from the back edge (2026-12-18, "a gap at the back edge of the pillar ... then dropping back to draw some infill"): where the band runs off one straight edge, the post's top is in the sweep too - a strand along the back edge closes the gap the phased strands left, and every floor runs as one sheet from the back edge to the tip, nothing drawn on the post afterwards; the short climbs and drops between strands go without a retract and hop; first print (2026-12-19, PLA, A1 mini, 4 mm/s, fan 60, 0.33 / 0.14, one floor tied): the band came off the post flat to its 30 mm tip, no lift at the tip or the corners - the owner: "This is the direction forward with waves"; at fan 100 (the next print) the edges came straighter, a ripple left only along one side near the post from the first steps up; and strong - it held under pressure and resisted breaking or bending at the junction with the post (the owner, 2026-12-19); the two-floor print (fan 100) came out with a clean underside and straight edges, its top slightly skewed; **Floor perimeter** (a checkbox with Tie, 2026-12-19, the owner: "Doesn't the perimeter go on last once the floor is complete? ... I don't want to mess with the wave perimeter, just the floor above it"): the wave stays edge to edge, the tied floors stop one wall short of the edge, and the floor's own layer lays an outer wall round them after the sweep - with Floor layers 1 the layers above go back to regular walls and infill, so the outside wall is clean from there up; the first print with it (2026-12-19, PLA, 0.35 / 0.15, one floor, perimeter): flat and clean, the front edge crisp, but along the back edge, where each front climbs to its tie, "It oozes out just before it jumps, and wipes right there as it's laying the upper step" - the climb was unretracted (only the drop was); every climb is retracted now; the next print (2026-12-19) better, the back edge "pulling up a bit" and the floor's wall falling off in a few places: each climb now steps off first - on 1 mm past the strand's end, off the part, then up, so the soft end is not tugged up on the nozzle's tip - and the floor's lines run a quarter wall under the floor's wall, so the wall laid last overlaps their ends; and the floor's wall begins mid-way along the post's back edge, on solid wall, not on the pillar's corner where the aligned seam put it (the owner: the corner "hanging off"); at the tip the fronts stop up to a spacing short of the edge, so the floor's wall hung its outer side past the last one (0.16 mm at 20 mm out, 0.26 at 30 - the owner: "I'm concerned about this difference on the very tip of the lip"): a strand on the tip's own line now, filled to the gap it closes, as the back edge's; print the same values with and without it and compare in the kept prints). Starts: PETG 4 mm/s, 300, fan 35 (A1 mini) / 60 (P1S), 0.35 / 0.15; PLA 0.33 / 0.14, fan 100 (60 until 2026-12-19: the tied PLA bands came straighter at 100). **Floor pattern** (2026-12-20, the owner: "I need to test Hilbert-curve floors and other patterns"): the floor layers' fill in its own pattern - the profile's solid infill (default), rectilinear, monotonic, monotonic line, concentric, archimedean chords, hilbert curve, octagram spiral (NSO's wave_overhang_floor_pattern, the Print card's row under Floor wall loops); untied floors only - a tied floor is laid in the sweep with the band, strands along the fronts, since a curve wandering over the band would cross where it has not grown yet. **Its floor** (the owner, 2026-12-08: "a floor option that can be dialed in ... find a max clean wave+floor combo"): floor layers (2), floor fan, fill and wall speed, wall loops, fill first, along the waves, wall dash and gap - the piece one layer plus the floor layers thick. **The profile's own, shown** (2026-12-20, the owner: "actually display the current profile setting number ... a reference point to adjust from"): a field on "the profile's" (temperature 0, floor fan -1, floor fill and wall speed 0, floor walls -1, cap speed 0) is left empty, its placeholder in grey the number it stands for now - the card's row, else the filament's or the profile's (the floor fan a range when it swings with the layer time; the cap speed the wave speed's); empty prints as the profile's, a number typed in is the test's own. Once clean, Reach goes out until it is not: the last clean print is the one to lock | every print made is kept with its values; tick the best | every wave and floor lever, put in the rows whenever the filament is picked; the reach for the Wave stair |
| **Wave stair** | a floating staircase (the owner's "wave final boss"), at the card's wave settings - the Waves winner, its reach the steps'. **Straight**: a 6 mm post, 2 mm steps Reach out, each on a 6 mm pillar on the end of the step below, Rise apart. **Round**: rings Reach wide round a 12 mm post, each on a 6 mm ring wall on the edge of the one below. **Spiral**: 45° treads round a 10 mm column, each Rise over the last, held by the column alone (8 is a turn). **Open treads** (the owner's model staircase): two 2 mm saw-tooth stringers stood up 30 mm apart, the treads across between them, each laid as waves from one stringer to the other (Wave instead of bridges on) | nothing: it holds or it does not | - |
| **Step-back limit** | (2026-12-20, the owner: "Build a step-back limit test to find out how many layers we can step ... so the entire lip grows with the wave"; "make the step-back test not a wave test"; then, of the slabs, "This one takes an hour and a half ... a quicker method of test ... a hard number verified through a print, where the limit is for the A1 mini") the toolhead's clearance alone, on solid ground. **Stairs** (the default, about 20 minutes): one piece of four small stairs, one toward the front, right, back and left of the nozzle, all built together a level at a time; after each level the nozzle comes down to the foot of each and runs along it, dry (a *dip*). See [Step-back limit: the stairs](#step-back-limit-the-stairs-2026-12-20). **Slabs** (about an hour for five): the sweep itself - slabs side by side, 24 x 24 mm, each a 1 mm solid base and over it one sweep (nso_slicer.js stepSweepPaths): every row laid, then the nozzle up a layer for each level, WAVE_TIE_LAG (2) rows further back each. Start 2, Step 2, Stop 20 (up to 30); Speed 20 mm/s (the dip's; the slabs' lines') | Stairs: the lowest strip with a mark on it - a scuff, a smear, a melted groove, a rail bent or broken - on any of the four; the limit is the strip before it. Slabs: the first slab with nozzle marks is past the limit | Floor layers (wave_overhang_floor_layers; its cap 10 -> 30) |
| **Torture test** | NSO's own all-in-one (the owner, 2026-12-08: "come up with something based on what you see in these tests ... pair with some of the 'what's wrong?' questions"), built in app-calibrate.js (`TORTURE`), no one's file: on an 84 x 58 mm base, overhang wedges 30 / 45 / 60 / 70° from upright (tagged), bridges 10 / 20 / 30 mm (tagged), five 15 mm spikes, a stepped dome and pins 1 - 3 mm, six fingers 0.2 - 0.6 mm apart, a sharp-cornered 12 x 20 x 20 block. Or one module alone on its own base: What's wrong? picks it - strings (spikes), overhangs droop or curl (wedges), bridges sag (bridges), small details melt (dome and pins), too tight / gaps close (fingers), ripples after corners (block) | nothing: read module by module, each failure pointing to the test that settles it | - |

Elephant foot compensation is now the slicer's (`nso_slicer.js` buildLayers: a part's first layer offset in, not on a raft); the plate
info's footprint gives it back, as Studio's does.

## Quick start (the quick tests)

| # | Print | About (A1 mini, with the warm-up) | Read by picking | Saves |
|---|---|---|---|---|
| 1 | **First layer flow**: ten 25 mm squares in two rows of five, one first layer each, 90 - 110 % in front and 115 - 135 % behind, each tagged | 14 min | the square that is one smooth, closed sheet: its tag | `firstFlow` = the tag |
| 2 | **Temperature**: the tower, three 5 mm bands, 5 C apart from the filament's own + 5 (+10 on hardened steel) | 20 min | the coolest band that bridges flat and does not split | nozzle, first layer with it |
| 3 | **Flow ratio**: three 20 mm squares, 2 mm tall, at 5 % less, the same and 5 % more ratio, each tagged (PLA: 0.93 / 0.98 / 1.03) | 14 min | the smoothest, closed top: its tag | `flowRatio` = the tag |
| 4 | **Cooling**: the box, three 5 mm bands, 40 / 70 / 100 % fan (PETG and TPU 20 / 50 / 80) | 20 min | the most fan that did not split | fan cap |

The times are the slicer's own estimates (the A1 mini's start is about 6 of them).

### First layer flow, flow ratio, top surface flow: once each (the owner, 2026-12-29)

Lock them in that order; none needs doing again.

- A first layer lock keeps the flow ratio it was printed at (`firstFlowRatioByPlate`). Set the flow ratio afterwards and the first layer
  gets the same filament as before (`firstLayerK` in `app-print.js`).
- A test square prints the value on its tag, whatever the rows hold when it is sliced; the flow ratio squares ignore a top surface flow
  locked earlier.
- Lock needs a printed plate (bed, first layer, flow, top), and saves a bed or first layer value to the plate the test was put on.

### First layer flow, and the tags (the owner, 2026-12-02)

*"Make this a first-layer flow test, with tagged markings that match the flow input settings so there's no confusion, and can be referenced
during printing and off the plate. Really only interested in findings that can be adjusted through print settings. The printer already does
vibration and leveling calibration."* So the first version's five identical squares at the middle and corners, read by outcome (gaps, lifting,
no stick, uneven - each moving the bed, the first layer's temperature or the flow, or saying to wash the plate), are gone.

- **The setting**: **First layer flow** (Printer and filament, %, `firstFlow`; empty is 100): the first layer's extrusion only, on top of
  the flow ratio (the planner's `opts.firstLayerFlow`). A first layer is squished onto the plate and the rest onto plastic; one ratio does not
  suit both. Bambu Studio has no such key: it is NSO's, written into the G-code's E values, not the file's settings.
- **The squares**: one first layer each (the template's `initial_layer_print_height`), at whole per cents from 10 % under the row's value to
  35 % over it by 5 (100 the first time: 90 ... 135; 105 after picking 105: 95 ... 142), never over 150 and none twice. Five to a row, the
  lowest in front (the printer's front, -y), the rows 6 mm apart.
- **Why two rows** (the owner's first print, PLA Glow on hardened steel, A1 mini, 2026-12-02): 90 - 110 all printed and tagged cleanly, but
  even 110 let light through between its lines in a patch - the answer is over 110. The front row is the first version's five; the back
  row goes on up, so one plate covers a filament that wants a little less as well as one that wants a lot more. Each square prints at exactly its value: its name carries its share of the row
  (`First layer flow test -4.76 % (100)`, read by `objectFlowOf` as for the flow ratio squares) and the row's own first layer flow applies on
  top.
- **The tags**: every square has a 9 mm tab in front of it (the printer's front, -y), one first layer like the square, carrying its value in
  raised digits, 0.4 mm high (the two layers after); since 2026-12-18 in the stroke font (see The stroke font below). The tab is the square's own piece, so the value stays with
  it off the plate. The numbers are the row's own: the tag that looked best is the number typed into First layer flow, and the list offers
  exactly those. The Flow ratio squares (quick and full) carry their ratio the same way, on a 0.6 mm tab (`0.93`), at two decimals: the
  ratio saved is the tag's.
- The digits read left to right from the front of the printer. Seen from behind the plate (as in some camera views) they read upside down.

| # | Test | Model | Rows it sets | Result saves |
|---|---|---|---|---|
| 1 | Temperature | two 8 x 10 mm posts, a 14 mm bridge over them, every 8 mm band | Nozzle temp = start, Temp step, every 8 mm | `nozzleTemp`, and `firstTemp` as far over it as the filament's own first layer is |
| 2 | Max flow | a 100 x 14 mm hollow bar (1.2 mm walls, 0.6 mm floor) | Flow test `start, step, 3` | `maxFlow` = the last clean band less 10 % |
| 3 | Pressure advance | a 40 mm hollow square tower | PA test `start, step, 2`, Pressure advance emptied | `pa` |
| 4 | Flow ratio | 20 mm squares 3 mm tall, each tagged with its ratio (two decimals) and named for its share (`Flow ratio test -5.1 % (0.93)`) | none (the names carry it) | `flowRatio` = the picked tag |
| 5 | Cooling | a 60 x 12 mm hollow box | Fan test `start, step, 5`, Max fan emptied | `fanMax` |

Starting numbers: the tower at the filament's nozzle + 10 C (+ 20 on hardened steel), -5 a band down towards the bottom of its range,
refused in words past either end. Max flow from 60 % of the filament's own. K from 0 (step 0.005 PLA, 0.01 PETG, 0.02 TPU). Squares -10
to +10 % by 5. Fan from 0 % by 10 for PETG and TPU, from 20 % for the rest.

**Nozzle is** is also what the file says: hardened steel writes `nozzle_type = hardened_steel` into the slice (docs/FILAMENTS.md "Bambu's own
filaments"), and the Print side's note says when a filament (Bambu PLA Glow) asks for a harder nozzle than the one set.

### The towers' tags (2026-12-02)

The owner, with the Temperature tower on the plate: *"no temp tagging on the model levels"*. Every band of the temperature tower and the
cooling box now carries its value raised on the front face (the printer's front, -y), in the same font as the flat tags (the 3 x 5 pixel font until 2026-12-18, the stroke font since):
`faceTag()`, each pixel `tagPx(band)` = (band - 0.6) / 5 mm, at most 1.2 (0.88 mm at the quick tests' 5 mm bands), standing 0.6 mm out
of the face, centred in its band (none crosses a band's edge). The tower's posts are widened to fit three digits (38 mm wide at 5 mm
bands; the bridge's gap is still 14 mm); the cooling box's fan % sits at the left end of its front wall. The pressure advance tower (2 mm
bands) and the max flow bar (3 mm) are too short for a readable digit. The owner: *"can we use a dot marking system? Anything to remove
confusion once off the plate for inspection."* So each of their bands carries **its number in tally marks** (`tallied()`), counted from the
plate up: a dash (3.6 mm) for every five, then a dot (1.2 mm) for each one more - band 7 is a dash and two dots - 1.2 mm tall, 0.6 proud,
centred in its band. The PA tower's are in the middle of its front face (the four corners it is read by stay clean); the max flow bar's
on its back face (the front long side and its corners stay clean). The panel's ticks and band list name each band by its number:
`3 \u00b7 K 0.01`, `7 \u00b7 17 mm\u00b3/s`.

### One solid, no ledges (2026-12-02)

The owner, on the cooling box in the viewport: white patches over its labels - *"possibly overhangs that want support?"* Two things were
true. The labels were blocks pressed against the wall, each row's underside a flat ledge 0.6 mm proud: the supports card outlines faces that
hang (faint white, `OUTLINE.on`), and it outlined every ledge. And the models were boxes stacked on and against each other: they sliced
right (the slicer's Positive fill unions them), but the app's own mesh checker (`nso-defects.js`) failed them - the cooling box with 137
non-manifold edges and 498 piercing pairs in 9 shells.

- Every test model is built of closed **shells** (`out.shells`), and `solidify()` merges them into **one solid** with the app's boolean
  kernel (`nso_csg.js` `NSO_CSG`: Manifold's union) before Put on plate, Narrow down or Widen puts it down. With no kernel the parts go
  down as they are, said.
- A label on a wall is a **column** of pixels at a time (`wallBlock`), sunk 0.2 mm into the wall, its underside at **45 degrees**: nothing
  under it hangs, and no block stands on another (a sloped underside meeting a block's top along a line was the last pair the checker
  caught). The tally marks are the same blocks.
- Merged, every model is one closed solid with no touching or piercing pairs, and the checker passes it - but the first layer squares, one
  0.2 mm layer by design (its 0.42 mm wall rule), and the temperature tower keeps its six bridge undersides, which are the test.

### The seam's rib (2026-12-02)

The owner's PA tower showed a spotty seam up its front: the slicer starts each wall loop at its most hidden corner (Studio's
seam_position aligned), and on the test pieces those were the ones being read - the PA tower's front-right corner, and the inside
corners where the tally marks and the labels meet the wall (a seam's blip on every mark). Each test piece now has a rib up its back,
1.6 mm wide and 1.2 mm proud (`seamRib`): its two inside corners beat every other corner, layer after layer, so the seam stays in a
corner (a seam started mid-wall leaves a string - the owner) and off everything read. The PA tower, the max flow bar and the cooling
box have one; the temperature tower one behind each post (below the bridge the posts are loops of their own). The bridge layer still
starts its loop where it is held, at the gap's edge, once a band - that is the slicer's seamOffOverhang, on purpose. Held by
`print:calibrate` 6 (every outer wall loop of the PA tower starts on the rib).

## Rounds, locking, and a verified default (2026-12-02)

The owner, with the second first-layer plate (Bambu PLA Glow, hardened steel, A1 mini): *"110, 115, 120 are the finalists. What I'd like is
the app to ask which are best, and produce a second set with choices to pick a final winner. The winner gets locked and taken into the next
calibration phase. Goal is to take a filament through any tests needed to secure a verified printable default setting. After that the
'what's going wrong?' should be able to snipe individual issues off going forward."*

**Every test is read the same way.** Under it, every square or band of its plate as tagged, to tick: the finalists.

- **Narrow down** (two or more ticked, or one at an end of the plate): `narrow()` makes the next round - the finalists' span in the finest
  step that keeps it to ten values (first layer flow by 1 %, temperature by 1 C, flow ratio by 0.01, fan by 5 %, max flow by 0.5, K by
  0.001). Two or more finalists bracket the answer: the round stays between them. A single finalist at an end of the plate reaches two
  of its steps past it (the answer may lie beyond) - the owner's round 2 (2026-12-02) had 110 and 112 ticked, 110 the plate's lowest, and the
  first version reached past it to 106 ... 112; now 110, 111, 112. The line under the ticks says what the next plate will be before Narrow
  down is pressed. Held to the setting's range
  (a temperature round against the filament's top slides down whole: a tower's bands are even). It goes on the plate at once, the earlier
  round taken off. 110 / 115 / 120 -> 110, 112, 114, 116, 118, 120. Finalists already as close as the test prints: lock one.
- **Can't call it: widen** (nothing ticked; the owner's quick tower of 2026-12-02 at 230 / 225 / 220, no band failing: *"I can't call it on
  this one"*): when no band fails, the plate found no edge. `widen()` puts a wider round on the plate - the plate's span again on each side,
  on its own grid (its values stay in it), as many of its steps at a time as keep it to ten values, held to the setting's range: 230 / 225 /
  220 -> 240, 235, 230, 225, 220, 215, 210. The bands then show where it gets worse at each end, and the winner is between. The line under
  the ticks says what it would put down; a plate already at both ends of the range says so.
- **Every one ticked** (three or more: the owner's widened tower, 240 ... 210, "solid and clean on every level"): the window is wider than
  the plate; the line under the ticks says to lock the middle (225), which leaves the most margin either way.
- **Lock winner** (one ticked): saved for the combination, into the rows, the test marked locked (with its round), and every later print
  starts from it. **Unlock** opens it again (the value stays in the rows until another is locked).
- **The round on the plate is kept** with the combination (the record's `progress`), so a reload while the plate prints still reads the
  plate that was printed.

**The dial-in** (`DIAL`): the Dial in group's four, in order - temperature, flow ratio, first layer flow, cooling (the owner's order, 2026-12-04: every flow is read at the locked temperature, and first layer flow is a share of the flow ratio; it was first layer flow first). The next one is marked; the
line under the record says how many are locked and which is next. A setting's quick and full tests are one (`catOf`: locking the full Flow
ratio locks the dial-in's flow ratio). **All four locked: a verified default** for the printer, nozzle, filament and spool (`verified`, with
its date) - every print of it starts there, and What's wrong? is for what is left.

The record: `locked: { first | temp | flow | fan | maxflow | pa: { value, label, words, round, test, at } }`, `progress: { test id: { round,
params } }`, `verified`.

## Top surface, an optional fifth (2026-12-02)

The owner found Bambu Studio's dev-mode **Top surface flow ratio** (`top_solid_infill_flow_ratio`) and **Initial layer flow ratio**
(`initial_layer_flow_ratio`), both 1 in every template and in their slices: *"Might be interesting to test different rates on the top
surface"*, as an optional last step - *"a good final tuning if/when needed ... if the top surface is the final straw without breaking anything
else."*

- **Top surface flow** (Printer and filament; a ratio on top of the flow ratio, empty 1): the top surface's extrusion only (the planner's
  `opts.topSurfaceFlow`, its `Top surface` lines), written into the file as `top_solid_infill_flow_ratio`.
- **First layer flow** is Studio's Initial layer flow ratio: 110 % is now also written as `initial_layer_flow_ratio = 1.1`, so the file reads
  as Studio's would. Either key in a Studio project is read by the planner when the card sets none.
- **Calibrate, Dial in, 5 Top surface (optional)**: four 20 mm squares, 2 mm tall, each tagged with its value (0.95, 1.00, 1.05, 1.10 of the
  flow ratio around the row's value), only their top surface at it (`Top surface flow test +5 % (1.05)`, the planner's `objectTopFlow`);
  rounds like the others (by 0.01). Not one of the four a verified default needs: the verified line names it as optional until it is locked,
  then lists it.

## Profile (PLA) is Bambu PLA Basic (2026-12-02)

The owner: "everything that has been tuned on Profile (PLA) is Bambu PLA Basic ... transfer any present defaults ... and delete the
profile PLA from the list". The Filament list no longer offers Profile (PLA) - on the A1 mini that wrote Bambu's Generic PLA preset; Bambu
PLA Basic writes Bambu's own, so Studio and the AMS read the spool right. Bambu PLA Basic is picked in its place, and a saved setting, a
preset or a reset to the template that names 'profile' shows Bambu PLA Basic (app-print.js `listedFilament`; the engine's own default stays
the template's filament, which the slice checks hold against Studio). A calibration record under 'profile' moves to the same printer,
nozzle and spool's Bambu PLA Basic record on the first read (`migrate`): Basic's own fields and locks win, the profile's fill what it
lacks; the spool named for it moves too. Held by `print:calibrate` 4.

## Cooling steps (2026-12-02)

The owner's PETG: "there's no way I can break this with my hands, regardless of any fan speed change ... the problem I was having with PETG
before, is layers peeling on flat surfaces" (a monitor riser in PETG Matte: its big top torn and scarred, the first top layers lifting off the
sparse infill). The cooling test was a box whose walls were read by snapping them. It is now a staircase (Cooling and the quick Cooling
both): step k stands (k + 1) bands tall, so its top shell - over the part's own sparse infill, as on a big part - prints at band k's fan, and
its fan % stands on its front in its own band. Read by the tops: curled, lifted, scarred lines are too much fan; soft and sagging between the
infill lines too little. Steps 24 mm wide (narrower to fit eight on the A1 mini), 30 deep; the seam's rib up the back of the tallest. Held
by `print:calibrate` 2 (a top at the end of every band; the PETG full test fits the bed) and by slicing: the quick PETG test's tops print
at 20, 50 and 80 %.

### Cooling tiles (2026-12-08)

The owner, PETG Matte ("very touchy ... riding fine lines"): taller tiles, one fan a tile, to judge how well the layers hold. Cooling's
**Shape: Steps | Tiles** (quick and full). Tiles: one 25 mm square a fan speed, 6 mm tall, its fan % stamped on top, each its own part
with its own Fan (`printOver.partFan`, the Print card's Fan row as that part's own). Every layer prints each tile at its own fan from the
layer the filament first runs it (PETG: the 4th); the layer fan is not sent between. Read by snapping / bending: the tile whose layers
hold best and whose walls are still clean wins. The fan changes at every tile change, so each tile's first second of a layer runs at
the one before's (the fan's spin-up). Bed temperature is the plate's. Our slicer only: Studio has no fan per object, so the tiles'
3MF for Studio prints them all at the plate's fan. Held by `print:calibrate` 6 (the tiles' plan, their slice tile by tile, a part's own
over the plate's) and `print:calibrate-drive` (Shape Tiles on the plate, sliced each at its own).

## A test for Studio (2026-12-03)

The owner's MakerWorld PETG temperature tower slices in Bambu Studio with its steps: `Metadata/custom_gcode_per_layer.xml`, one `<layer
top_z type="4" extruder="1" color="" extra gcode>` a band ("Custom" on Studio's layer slider; the format is bbs_3mf.cpp's own, matched
against that file). The plate's 3MF export (Export > .3mf) now carries a calibration test's bands the same way (`studioLayerCodes`,
app-print.js; `layerGcode` in nso-3mf.js build3MF), so the same test slices in Studio with the same steps for a side by side: temperature
steps `M104`, the cooling steps `M106` (from the layer the fan comes on - set Studio's fan min and max equal, or it sends its own), pressure
advance `M900 K.. L1000 M10`. Each band from the first layer whose bottom is at or past k x band (the planner's rule). The max flow test
changes speeds, which no G-code line can - its file carries no bands, and says so. Open the 3MF in Studio as a project. Held by
`print:calibrate-drive` (the quick cooling steps for PETG: 0.8 / 5.2 / 10.2 mm, M106 S51 / S128 / S204, in Studio's form).

## Calibration that travels (2026-12-02)

The records lived in the browser alone (its localStorage): another browser, the desktop app (its own origin, its own storage) or a cleared
cache started empty, and the owner is about to move the A1 mini to the desktop app's LAN mode, where Bambu's cloud and its slices are gone.
- **Saved on this browser** (Calibrate panel): every combination in words - its values, its locks, a round on the plate - and **Bring
  here** for each other one: its values and locks laid over the combination the panel is on (`store.bring`), the source left where it was.
- **Export** downloads every record, the spools and the nozzle materials as `nso-calibration-<date>.json`; **Import** takes such a file,
  or a `.gcode.3mf` NSO sliced. A combination the browser lacks is added; one it has keeps whichever was saved later, with every lock
  either holds (`store.take`).
- **A print file carries its calibration**: a slice made with a combination dialed in writes its record into the `.gcode.3mf` as
  `Metadata/nso_calibration.json` (`nsoCalibrationNow` -> the slice job -> the packager's `extraFiles`). Studio and the printer pass it by.
Held by `print:calibrate-drive` (export, import into an emptied browser, the sliced file's part and its import).

## The record

`localStorage['nso.calibration.v1']`: `{ "printer|nozzle|material|filament|spool": { nozzleTemp, firstTemp, maxFlow, flowRatio, pa, fanMax,
bedTemp, firstFlow, done: { test id: what was picked }, updated } }`. The spool is compared in lower case with its spaces collapsed. **It fills the rows wherever the filament's own values
would**: `app-print.js` `showFilamentRows` asks `nsoCalibrationRows()` after laying the filament's values in. So picking the filament, Profile
values, or a nozzle or spool change in the section all bring it back. A number typed in a row still wins, and so does a saved setting that
holds one. The record stays in this browser; saved settings (Tree planner's Export) carry the two new rows like any other.

## New rows (Printer and filament)

| Row | Setting | Planner | Empty |
|---|---|---|---|
| **First layer flow** | `firstFlow` (%) | `opts.firstLayerFlow`: the first layer's E times it | 100: the flow ratio alone |
| **Pressure advance** | `pa` (K) | `opts.pressureAdvance`: `M900 K.. L1000 M10 ; NSO pressure advance` at the first layer, before its first line - over the printer's own flow dynamics calibration | nothing written: the printer's own |
| **Max fan** | `fanMax` (%) | `fanCap()` on the cooling: `fan_min_speed`, `fan_max_speed`, `overhang_fan_speed` held under it | the filament's own fan |
| **Fan test** | `fanTest` `[start, step, every]` | `opts.fanTest`: every layer from the filament's first fan layer at the band's fan, overhang and bridge fan too, no stop-start smoothing; `; NSO fan test: 50 % from z 2` | off |
| **PA test** | `paTest` `[start, step, every]` | `opts.paTest`: an `M900` at each band after the first layer, `; NSO PA test: K 0.01 from z 0.2`; no dialed-in K while it runs | off |

**Flow squares.** A piece whose name starts `Flow ratio test <n> %` prints with (1 + n/100) times the extrusion the flow ratio gives
(`objectFlowOf`, the planner's `opts.objectFlow`: the E of every line of that object). The readout says `flow squares N`.

An untouched card writes none of it (`print:slice`: the same G-code byte for byte).

## Held by

- `npm run print:calibrate` (175, Node): the quick start (the first layer flow squares, their tags and values, a second run around a value
  set, the three-band prints, their words and times on the page - `node tools/nso_calibrate_markup.js` writes those from the code), first
  layer flow in the planner (the first layer's E alone), the models are closed shells; each test's plan, rows and bands; hardened steel; the range refusal;
  each result; the store; the advice (PETG's 40 - 90 %); and six slices through `build()`: the tower (its bridge, 230 then 225), the fan test's
  M106s, the PA test's M900s, a dialed-in K before the first line, the fan cap on PETG, the squares at 0.9 and 1.1 of a plain square's
  extrusion. The markup.
- `npm run print:calibrate-drive` (53, the page): the switch and what it hides, "The first layers fail" marking the first layer flow print,
  its tag in front of its square and reading left to right, its own Slice, the picked tag in First layer flow and a second run around it,
  the short tower replacing it and read from a list, the filament picked in the
  panel, a spool's record coming back, a full test, Done testing, the mode remembered, no page error. Screenshots in `tools/calibrate-out/`.

## Not printed yet

None of the five has been printed from NSO yet; the starting numbers are the usual ones, not the owner's. What prints have to say: whether
Bambu's firmware takes `M900 K` mid-print on both printers as Orca's PA towers assume (`L1000 M10` is Orca's Bambu form), and whether the
tower's 8 mm bands give the hotend time to settle (an M104 takes 10 - 12 s to swing 5 C, about one layer).

**The winner stays ticked** (the owner, 2026-12-04: "for ease of visual reading while scanning down the card"): a locked test with no new round
on the plate shows its winner's chip ticked, fixed and marked green (added to the list when the next plate's values do not hold it); it is not
one of the picks Narrow down and Lock read. Put on plate starts a new round and the chips are the new plate's. Held by `print:calibrate-drive`.

**Stamped tags** (the owner's JAYO PETG - Clear, 2026-12-04: raised digits in clear plastic vanish). Calibrate > **Tags**, kept per filament:
Raised (digits 0.4 mm on a 0.6 mm tab, as before) or Stamped - the digits sunk 0.6 mm into a 1.2 mm tab, three solid layers under each
(`stampedTab`: a floor slab, and over it every cell of the tab but the digits' pixels, merged into one solid). A filament whose name says
clear, transparent or translucent starts Stamped. The recess's edges catch the light, and a marker rubbed over it stays in the digits and
wipes off the flat. The flow tests' tabs (flow ratio, first layer flow, top surface); the towers' face labels and tally marks are still raised.
Held by `print:calibrate` 2d2 and `print:filament-add`.

**Five flow squares** (the owner, 2026-12-04: "I'd like the flow ratios to start at .9/.95/1/1.05/1.1 - if I try to narrow between .9 and 1.1 it
makes me print 8 squares instead of 5"). The quick Flow ratio test puts five 20 mm squares in a row at 0.90, 0.95, 1.00, 1.05 and 1.10 on any
filament (it was three, 5 % either side of the filament's ratio). A narrowed round of flow ratio or top surface (`ROUND_RULES` maxN 5) is five
values at most, evenly between the finalists to the hundredth (0.95 / 1.05 -> 0.95, 0.98, 1.00, 1.02, 1.05). Held by `print:calibrate` 2.

**The first layer test is one layer, tab and all** (the owner, 2026-12-04: "would it work without a built-up tab? lots of extra
filament/time going into just the tab, while the layers are long finished"). Its tab is the square's own 0.2 mm layer, the number cut through
it as a dot matrix (`dotTab`): each pixel of the 3 x 5 font a 0.9 mm square hole, 1.5 mm apart, the 0.6 mm bars between them keeping every
bit joined (the middle of a 0 or an 8 cannot drop out as a stencil's would). On the plate the holes show the bed; held to the light they
shine; a marker fills them. Whatever the Tags setting. The print is one layer (it was three, or six with stamped tabs). Held by
`print:calibrate` 2d2 / 6 and `print:calibrate-drive` (the "90" read from its holes).

## 6. Retraction (2026-12-04)

Two towers 32 mm apart (the left as wide as its tally, 12.8 mm for 8 bands; the right 8 mm), bands of 4 mm, the retraction length stepped band by band (the card's **Retraction test** row: start, step,
every; the planner sets each layer's retraction and marks `; NSO retraction test: <mm> from z <z>`). PLA starts at 0.2 by 0.2, PETG 0.4 by
0.2, TPU 0 by 0.1, 8 bands. Read: the shortest band with no strings across the gap and a clean start where the nozzle arrives. The result
fills the Retraction length row. Studio's file cannot carry the bands (no G-code line changes a Bambu retraction).

## The test's steps, seen before printing (2026-12-05)

The owner: NSO's temperature tower opened in Studio showed none of its steps (a MakerWorld tower shows each as "Custom" on the layer slider),
and "would love to be able to see the custom changes marked on the layers of the g-scope slidebar with a plain english note of what it does,
so I could verify the test is valid before sending to studio and printing".
- **G-scope**: a flag beside the layer slider at every setting change the G-code makes (nso-gcode-lines.js `eventOf`, parsed.events):
  NSO's calibration bands (temperature, fan, pressure advance, max flow, retraction), its bridge / wave temperatures and pauses, and any
  Studio CUSTOM_GCODE (M104 / M106 / M900 / M220 / M221 / pause). The value on the flag ("230°", "50%", "K0.02"), the note in words and the
  line on hover; a click puts the slider's top on that layer (app-microscope.js `syncZEvents`).
- **Studio**: a sliced `.gcode.3mf` carries the steps as Studio's own marks, `Metadata/custom_gcode_per_layer.xml` (the planner's
  `toGcode3mf`), each its tagged line (a max flow band's is a comment: shown, nothing printed).
Held by `print:calibrate-drive` (the quick tower: 230 / 225 / 220 at 0.4 / 5.2 / 10.2 mm, in the file and on the slider).

**The max flow bar's wall is two lines** (the owner's bar, 2026-12-06): at 1.2 mm a third of it was gap infill between the wall's two loops,
and gap lines are thin - at 32 mm3/s they asked 891 mm/s of the A1 mini's 500, so they ran at half the band's flow and blurred where the
band fails. `MAXFLOW_WALL` 0.84: one line each face, nothing between (sliced: no gap infill but 88 short lines where the tally marks join).

**The retraction test is two round pins** (the owner's MakerWorld stringing test, 2026-12-06: "a clearer reading on any gaps/stringing"): 6 mm
pins 34 mm apart on a 1 mm base, the retraction stepped band by band as before; every layer retracts, crosses the gap and starts again (sliced:
every crossing retracted). The bands' tallies on a fin off the left pin, facing front; the seam on a rib at each pin's back. Read it against a
dark background. Held by `print:calibrate` 2.

**The max flow test is a ring** (the owner, 2026-12-07: "just having corners threw the whole test off, as it was speeding up and slowing down
too much to gain momentum" - a MakerWorld volumetric flow ring read the A1 mini's PETG at once, losing grip at about 21 mm3/s, twice). A
stadium ring 150 x 100 mm (`stadiumRing`), no corner anywhere: two straights and two wide round ends. Its wall two lines (`MAXFLOW_WALL`),
25 bands of 1 mm, a flow step each (1 mm3/s; 0.5 under a 6 mm3/s filament), from 60 % of the filament's max flow. The flow written every
five bands on a fin off the left end (four lines thick: no infill), where the ring's seam goes too; G-scope's slider and Studio's marks
name every band. Sliced on the A1 mini, the ring's outer wall climbs from 112 to 451 mm/s, every band at its flow under the printer's 500;
only the fin's digits' thin lines ask for more and print slower. Held by `print:calibrate` 2.

**...and then a racetrack on the diagonal** (the owner, 2026-12-07: "we need to make this test designed to break ... the straight runs are
only about 53 mm ... held all the way through"). The ring's round ends were most of each lap, and each a run of short segments the printer
took well under the band's speed. Now a racetrack 30 mm wide, as long as the bed's diagonal allows (straights of 177 mm on the A1 mini,
285 mm on the P1S), tight round ends where alone it slows; at 450 mm/s the nozzle is up to speed in about 20 mm, so the straights hold the
band's flow and the band past the hotend breaks. Merged straight, then turned 45 degrees (a piece's `turn`, `turnSoup`: merged turned, the
fin met the ring in slivers). Squeeze the straights: it splits at the first band past the hotend.

**The track on the other diagonal, and the no-print area** (the owner, 2026-12-07: "the track will not print on the P1S, as it encroaches the
no print zone on the front of the plate"). The P1S keeps an 18 x 28 mm corner at the front left (bed_exclude_area, its wiper); the track ran
corner to corner through it. It now runs front-right to back-left (`turn` -45), clear on both printers, and Slice refuses a piece that
reaches into a printer's no-print area, by name (app-print.js `inExcludeArea`; held by `print:slice` 3b). The A1 mini's PETG broke in the
20 - 21 mm3/s band on the track, as on the MakerWorld ring.

**No band past the printer's top speed** (the owner's P1S track, PLA Basic, 2026-12-07: "sounds like it topped out on speed about half
way"). The track ran 18 - 42 mm3/s at 0.2 mm; a 0.42 mm wall line carries about 0.072 mm3 a mm, so 42 mm3/s asked 580 mm/s of a 500 mm/s
printer, and every band from 37 up printed at the same 500 mm/s - six bands of no test. Now the planner works out the speed every flow band
asks of its runs (lines over 5 mm - not a gap fill's crumb) and a band past `machine_max_speed_x`/`_y` says so on its `; NSO flow test:` line
(`- needs 552 mm/s, past the printer's 500: not a test`) and in the readout (`stats.flowTest[i].over`, `.needs`); G-scope's flag names it.
Calibrate's max flow test stops its default range at the flow a wall line carries at the printer's top speed at the card's layer height, 5 %
kept back (about 35.8 mm3/s at 0.2 mm), and its words say so. For more, thicker layers. Held by `print:slice` (Flow test "30, 20, 4"),
`print:calibrate` and `gcode:lines`.

**Its own layer and line, from usable to breaking** (the owner, 2026-12-13, a 0.2 nozzle on the A1 mini: "I'd like all of the max flow tests
to start at a usable number, and work up to a number that will potentially break the track ... some of them reach top speed early"). At the
card's 0.1 mm / 0.22 line the printer's top speed carried only 13.3 mm3/s, and the five-band minimum put the range at 13 - 17, past it. The test
now prints at the nozzle's thickest layer (its `max_layer_height`, at most 0.7 x the nozzle) and a line 1.5 x the nozzle (`maxflowGeom`):
0.14 / 0.30 on a 0.2 (about 25 mm3/s on the A1 mini's diagonal), 0.28 / 0.60 on a 0.4 (71.8 along an axis, 101.6 on the A1 mini's diagonal).
Layer height and Outer wall line width are test rows, back as the card had them for the next test, Lock or Done testing. The range: from
60 % of the filament's max flow to 2.5 x it, never past the top, a flow step apart (wider - by halves of it - where 25 bands would not reach);
a band is whole layers near 1 mm (0.98 at 0.14, 1.12 at 0.28) and the card's layer list counts the test's layers. Every band runs faster than
the one under it.

**One wall, and a horseshoe** (the owner, 2026-12-07: four P1S runs of the two-line track held from 7 to 38 mm3/s; MakerWorld's one-wall
"Max Flow Rate PLA" track tore at layer 33 on the first try - 352 mm/s of a 0.42 mm line, about 26 mm3/s - and "I can hear every single ramp
up"). Past the hotend each line comes out thin; two thin lines side by side prop each other up, one has nothing to lean on and tears. The
wall is now one line: the card's outer wall width + 0.005 mm (`MAXFLOW_WALL` 0.42 where it has none; see below - first + 0.02, which
clears the mesh checker's 0.42 mm thin-wall rule but sat on the slicer's one-line limit), the fin four lines (`MAXFLOW_FIN` 1.68) to carry its numbers. Calibrate >
Max flow > **Shape**: Racetrack (the diagonal, 15 mm round ends, where alone it slows - at 5000 mm/s2 about 270 mm/s) or **Horseshoe**
(`horseshoeLine`, after MakerWorld's: one closed loop 170 x 154 mm with a slot from the right, straights of 54 - 95 mm and no bend under
25 mm, so it holds its speed all the way round; full size on the P1S, scaled to the A1 mini's bed, clear of the P1S's no-print corner
without turning; its wall `pathRing`, the centre line offset half the wall each side). Both are test pieces Put on plate takes off
again (`TEST_PIECE`, which had also missed the retraction pins). Held by `print:calibrate` (the horseshoe's size, its tightest bend, one
solid through the checker) and `print:calibrate-drive` (Shape Horseshoe on the plate, with a brim, sliced).

**The horseshoe's bends flow** (the owner, 2026-12-08, PETG Matte on the P1S: "lots of little bends making it slower than the other track
around bends ... it doesn't flow smoothly around"). A one-line wall is a thin wall: its line is traced on a raster (nso_slicer.js
`medialPaths`), and a 170 mm island makes that raster coarse (0.08 mm, not a bead / 20) and its simplification 0.16 mm - the bends came out
in 3 - 8 mm chords turning 8 deg each, and the printer slowed at every one. A coarse raster's line is now put back on the wall's true
centre (`recentre`: every 0.5 mm, the middle of the outline's two sides) and simplified to 0.01 mm as a wall loop is: turns of about 2 deg
every 1.4 mm (MakerWorld's track: 2.8 deg every 0.7 mm). A fine raster (a part under about 63 x 63 mm) is as it was; the Bambu
comparisons (`slicer:bambu`) are unchanged. Held by `print:calibrate` 6 (the horseshoe sliced: median turn under 3.5 deg; 8.1 before).

**...and in one piece** (the same day: "I also see ours jumping back and forth to different places on the track"). The wall was the line
width + 0.02 (0.440 mm), 0.001 under the slicer's one-line limit (1.05 lines, 0.441). The section's outline is simplified to 0.012 mm,
and on a curve's inside that widens the band by up to as much: stretches of up to 60 mm read as two-line wall on a third of the layers,
were printed as loops of their own, and the line came out in three overlapping pieces joined by 140 mm travels. The wall is now the line
width + 0.005 (0.425 mm): still over the mesh checker's 0.42, 0.016 clear of the limit. Every layer: the fin, then one unbroken loop
(the horseshoe and the racetrack, A1 mini and P1S). Held by `print:calibrate` 6 (every layer's loop over 600 mm unbroken on the A1 mini;
ten split layers in the first ninety at + 0.02).

**The fin's numbers fit it** (the owner, 2026-12-08: max flow from 16 by 1.1 - "21.5", "32.5" wider than the 9 mm fin, the last digit
in the air past its end). `faceTag` takes the face's width: a number too wide is drawn smaller about its centre, and the point is one
column, not three. Held by `print:calibrate` (16 by 1.1, horseshoe and racetrack: nothing past the fin's end; 2.2 mm before).

**A brim on both sides** (the owner's A1 mini horseshoe, 2026-12-08: "Your brim broke :( ... it's one-sided"). The brim was round the
part's outside only (Bambu's outer_only), and a one-line wall had nothing holding its inside edge. The Print card's Brim has **every part,
inside too** (`both`, Bambu's `outer_and_inner`: each hole brimmed inward from its edge, the same loops, gap and width as outside - a
project's outer_and_inner, read as outer before, is now that), and the max flow test's own brim is it (Calibrate's Brim Auto or On).
The horseshoe's brim on the A1 mini: 7.1 m of line outside only, 13.8 m both sides, the nearest 0.56 mm from the wall line either side.
Held by `print:calibrate` 6 (the test's brim both sides, about twice the outside one) and `print:calibrate-drive` (Brim Auto and Shape
Horseshoe put it on the row).

**Brim for the tests** (the owner, 2026-12-07: the max flow track popped off the P1S plate twice). Calibrate > **Brim**, kept per printer:
Auto (the default: a test that needs one gets it - the max flow track's 0.84 mm wall, 25 mm tall on a 250 mm track, has `brim: 'outer'`;
every other test leaves the Print card's Brim as it is), On (every test piece), Off (none). Set as a test is put on the plate. Held by
`print:calibrate-drive`.

**The PA tower at speed** (the owner's PETG on the A1 mini, 2026-12-07: several PA towers in PETG showed nothing, while the P1S's PLA
tower read at once; MakerWorld's adaptive PA chevrons and Bambu's own flow dynamics calibration didn't help either). Bambu's PETG presets
for the A1 mini keep a layer at least 12 s (PLA on the P1S: 4 s); the tower's 40 mm cup is about half a metre of path a layer, so its
walls crawled near 40 mm/s - too slow for pressure to build, so no K looked different. Now a PA test's layers (after the first) print every
line at one speed - `PA_TEST_FLOW` (90 %) of the filament's max flow over the line's bead, no faster than the printer goes - and the
layer's time does not slow them (`keep`, as the flow test). PETG Basic on the mini at Bambu's 13 mm3/s: 165 mm/s; at a locked 18: about
230. Each band's `; NSO PA test:` line says the speed (`, lines at 165 mm/s`), as does its G-scope flag - which had never shown: the note
sits on the `M900` line, and the reader only looked for it at a line's start (fixed). Calibrate's words say to lock Max flow first. Held
by `print:calibrate` (the PETG tower on the mini: one outer wall speed, 90 % of the max flow, every band marked) and `gcode:lines`.


## Start / Stop / Step, and the horseshoe's fin on the inner bend (2026-12-08)

The owner: "only thing I'd change, is a stop point. Start/Stop/Step should suffice. Not really sure what bands does". Every full test's
row is **Start, Stop, Step** (was Start, Step, Bands): the bands are as many as fit from Start to Stop a Step apart (`rangeOf`), 2 to 30.
Stop under Start steps down, whatever the Step's sign (the temperature tower: 230 to 210 by 5); the Step shows as a size. A test's
default shows as its own Stop (`stopOf`). Held by `print:calibrate-drive` (20 to 30 by 2: the horseshoe 20-30, six bands; the full flow
squares -10 to 0 by 5, three).

"On the original horseshoe, the seam is on the inside bend of the horseshoe, where there is no long stretch. I think that's where our tag
should fit in, so the back wall is left uninterrupted while racing." The horseshoe's fin now stands into the slot from the slot's round
end (its apex), numbers facing front; the left wall is one straight run again, and the loop begins and ends at the fin - its seam on the
inner bend, as MakerWorld's. Nothing sticks off the outside, so the horseshoe sits centred (no shift for the fin). Held by
`print:calibrate` (16 by 1.1: every number on the fin).

## No fin on max flow: read the layer (2026-12-08)

The owner: "there's not really an accurate way to read the fin in correlation to the track at present... Do we even need the fin there
on this one?" and then "The fin on the racetrack is the exact same readout on this one, so I guess eliminate that one too. The layer
reading will be sufficient, and accurate." Both max flow shapes are now the wall alone - one unbroken loop every layer, no seam stop at
a tag. The card lists the bands by layer as the printer counts them (1 the first): at 0.2 mm, "layers 1-5: 16 mm³/s", "layers 6-10: ...",
each 1 mm band five layers (`layersOf`; a 0.28 mm profile gives 1-3, 4-7, ...). Note the layer the line breaks at on the printer's screen
or Studio's slider, find it in the list, take the last clean band; 10 % under it is saved. Held by `print:calibrate`: the shapes' soup is
the ring's alone, and in the real slice every band's flow change lands on the first layer the card lists for it.

**The seam back on the slot's round end** (the owner, 2026-12-08, the finless horseshoe on the P1S: "The seam, is yet again in one of the
longer walls. Slowing down the whole print ... That's the only place it can be"). With the fin gone the one-line wall began wherever its
centreline did - the long back straight - and every lap stopped there. The slicer now places a closed thin-wall ring's seam as it places a
wall loop's (`placeSeam`, the ring taken as its own outline): an inward bend first, else the tightest round, its turn measured 45 mm either
side so the middle of a smooth bend wins. The horseshoe's only inward bend is the slot's round end - its seam at the apex, where the fin was
and MakerWorld's seam is (within 3 mm, both printers); the racetrack's at the tip of a round end. Held by `print:calibrate` (every layer's
lap starts within 4 mm of the slot's apex).

**The top on the diagonal** (the owner's A1 mini, PETG Basic, 2026-12-08: the horseshoe 20 - 46 "topped out half to two thirds of the
way" and welded solid; the racetrack ran on and broke at layer 103 - "This turned out to be a good test on the mini!"). The A1 mini is
Cartesian (`printer_structure` i3): its 500 mm/s is each axis's, so the horseshoe's straights (along X and Y) topped out at 35.8 mm3/s
while the racetrack's, on the diagonal, can go to 707 mm/s - 50.7 mm3/s at 0.2 mm. The card's top (`maxflowTop(ctx, diagonal)`) and the
planner's "past the printer's" flag (`S.perAxis`: a run's speed along X or Y on its longest stretch) now count that, on an i3 only; a
CoreXY (the P1S) keeps the plain top - its diagonal is one motor's, and its track topped out near 36 on 2026-12-07. Held by
`print:calibrate` (30 to 50 by 4 on the A1 mini: the racetrack never past the top, the horseshoe from 38).

## Pressure advance: 5 mm bands, and the line test (2026-12-09)

The owner, two PETG towers of 2 mm bands side by side: "I think our PA tower needs to have more space between steps, so the changes are
more clear ... I'd like to add one of these line tests as a follow-up to our tower. Fairly easy to read when it's not clear." (Bambu
Studio's line test had read PETG Basic on the A1 mini at about 0.04, in agreement with its chevron.)

**The tower's bands are 5 mm** (25 layers a K at 0.2 mm), ten bands 50 mm - MakerWorld's tower's height; PLA's default 0 to 0.054 by 0.006.

**Pressure advance lines** (`paline`, after the tower on the card; base `pa` - it shares the tower's rounds and its lock). Bambu Studio's
layout, read from the owner's sliced `Pressure_Advance-Line_Test.gcode.3mf`: one line a K, 3.5 mm apart, the lowest in front, each 80 mm -
20 slow, 40 fast, 20 slow - one layer on the plate, an `M400` and `M900` before each, and a pad beside them with every other line's K raised
a layer on it. Studio's fast half was the filament's max flow at its 0.6 x 0.2 line (134 mm/s at 15 mm3/s), its slow 33 mm/s. Here each
line is a piece of its own, one wall line wide (the card's outer wall + 0.005, a single thin-wall line), named "PA line K0.032"; app-print
`objectPAOf` hands the planner `objectPA` and the planner (`paLineSpeeds`) runs its middle half at 90 % of the max flow - as the tower - its
quarters at a quarter of that (`PA_LINE_SLOW`), at the outer wall's acceleration, held (no layer-time slowing); once the lines are down the
dialed-in K (or the filament's `pressure_advance`) goes back for the pad. Its default range is the tower's follow-up: K 0.02 either side
of the K the card has, a line every 0.002 (21 lines); with none, PLA 0 - 0.058 by 0.002, PETG 0 - 0.1 by 0.004, TPU 0 - 0.2 by 0.01.
Read: the line that keeps one width through both speed changes - too little K swells where it slows, too much thins or breaks before it.
Held by `print:calibrate` (sliced on the A1 mini: each line's K, ~80 mm, half fast, quarters at a quarter, one acceleration, K handed back).

**Fixes after the first plate** (the owner, 2026-12-09, G-scope: "the line test needs all of the other lines added in"; and "it would be
clearer on the tower, if the tally sat in line with g-code modifier. Up to the tally is one reading. above the tally is the next").
- The lines were built where they lie and each put at [0, 0] - the plate centres every piece on itself, so all 21 printed as one line
  through the pad. Each line and the pad are now built about their own middles and placed by `at`; `print:calibrate` places them as the
  plate does and holds the lines 3.5 mm apart.
- A line's fast half is no faster than the outer wall's speed: the A1 mini's PETG max flow (35 mm3/s) asked 301 mm/s of a first-layer line.
- Every tally (`tallied`: the PA tower, the retraction pins' fin) stands at its band's top, its upper edge on the layer the next value begins.

### A test's rows don't outlive it (2026-12-09)

Reported: locked settings didn't seem to hold from test to test; the matte PLA's top and bottom layers bonded differently from print to print, and the PA tower's bottom layer came out starved.

- Putting a test on the plate wrote its own rows (temperature tower's nozzle temperature, bed pad's bed temperature, PA tower's K, the fan, retraction and wave rows) and they stayed for whatever test came next. Locked values were only re-applied on Lock or when the printer or filament changed. Now each Put first puts back every row an earlier test changed (as it was before the first test touched it), then the combination's locked values, then the test's own rows.
- The PA tower no longer empties the dialed-in K, and a PA test's first layer gets an M900 at the locked K (the filament's K without one). Before, layer 1 printed at whatever K the printer last had, often the top band of the previous tower.

### PA lines on a pad (2026-12-09)

On the A1 mini's textured sheet the lines were hard to read: a first-layer bead pressed into the texture hides its swell and thinning. Each line now sits on a three-layer pad (first layer + two), one strip of it per line object, so the strips butt into one plate that lifts off whole. The planner gives a line object its K and slow/fast/slow speeds on its top layer only; the pad layers print like any part at the locked K. The numbers' pad is as thick, its tags one layer above it, level with the lines.

### Retraction: cones, and the retraction bands wired (2026-12-10)

Reported: PETG strings only on very slim columns and cones; asked for a few cone options to cover different applications and hone each filament in.

- **Retraction: cones** (`retcone`, base `retract`: shares the pillars' lock). After a locked length it runs a fine round, 0.2 mm either side, a band every 0.1 mm, five 4 mm bands; without one, the pillars' range. The bands are up the height, tallied on a fin left of the cones. Shape:
  - **Cones**: two 10 mm cones with 2 mm tips, 34 mm apart. For parts that end in points.
  - **Needles**: two 4 mm spikes with 1 mm tips, 15 mm apart. For fine details such as antennae, pins and text.
  - **Cluster**: five 8 mm cones with 1.5 mm tips in a ring, 14 mm apart. For many small parts, with short hops in every direction.
- **Bug fixed:** `retractTest` (and `retractLen`) were never in `ROW_OF`, so putting the retraction pillars on the plate never filled the Retraction test row. Every band printed at the filament's one length, whatever the fin's marks said. Both are now wired, and the drive check slices the needles and counts the bands in the file.
- `PA line` and the cone pieces were also missing from `TEST_PIECE`, so they weren't cleared off the plate when the next test went on. Both are now listed.

### Fan tiles: the fan changes on the way, off the parts (2026-12-10)

Reported: "move the cooling tiles away from each other, so the fan can adjust during the move, instead of right over the pieces." The tiles go down fast, so each tile's fan needs to be in place when its first line starts.

- The cooling tiles and the first-layers fan tiles are now 20 mm apart (`TILE.gap`, was 6), with as many per row as the bed takes (`tileAt`).
- The planner now sends a part's own fan (`objectFan` or `objectFirstFan`) before the travel to that part, not on arrival over it (`fanAhead`). For a change of a tenth or more, the head also stops partway, over open plate, for 1.5 s per full change, at most 1 s. The stop is at the middle of the longest stretch of the travel that stays outside every part's outline on that layer (`clearMid`), at the travel's lift height; with no 4 mm stretch it doesn't stop. This covers travels within a layer and the layer change on both printers (P1S: after the lift, before the hook). With 20 / 50 / 80 % tiles that is 0.45 s, 0.45 s and 0.9 s a layer. Not before a filament change.
- `stats.partFanWaits` counts the stops.

### Quick temperature: Start / Stop and a cone cluster (2026-12-10)

The cone clusters showed the A1 mini's PETG Matte hairy only at the tips, and the P1S's PETG stringing at every retraction length. The owner asked for the temperature-banded cluster as a Shape option on the quick temperature test ("Tower or cluster covers both bases"), with Start and Stop to test both ends.

- `qtemp` is `ranged`: the card's Start, Step and Stop set its bands, like the full tests. Other quick tests still ignore the fields.
- Its Shape picks either **Tower** (the short tower, as before) or **Cluster**: the retraction test's five-cone ring (`coneLayout('cluster')`), banded by temperature, 5 mm a band, at the locked retraction. Temperatures outside the filament's range are refused, as with the tower. The piece is named "Temperature cluster A-B".
- To read the cluster, take the coolest band with no hairs between the cones and sharp tips, then snap a cone there: it should break across, not peel apart along its layers.

### Temperature tests: past the filament's top, and its range on the card (2026-12-10)

The owner: "The bottom of the filament range is fine, it's the top range I'm interested in finding", and "list the filament's suggested temp range on the temp test above the start/stop inputs, so I'm not shooting in the dark."

- The temperature tower and cluster (full and quick) may now band past the filament's stated top, up to the hotend's limit (`HOTEND_MAX` 300 °C, both printers' stock hotends). The plan's words say which bands are past it (`tempLimits`). Bands under the filament's bottom, or past 300 °C, are still refused. The planner's own check on temperature steps (`HOTEND_MAX_C`) allows the same. The Narrow down / Widen rounds still keep to the stated range; for the top end, set Start and Stop.
- Over both tests' Start and Stop, a line gives the filament's stated range, its own temperature and the hotend's limit (`rangeWords`), refreshed with the filament.

### Clarity: glass (2026-12-10)

Requested: "ready for Clarity test to be added to special test section", for JAYO Clear on the P1S's Cool Plate.

- **Clarity: glass** (`clarity`, base `flow`: it shares the flow ratio's lock). Solid 20 × 20 mm blocks, 6 mm thick (`CLARITY.thick`), each with its own flow over the locked flow ratio. The blocks are named "Clarity block +N %", and `CAL_FLOW_NAME` gives each its own flow. The default is +0 to +12 % in steps of 3 (five blocks), set with Start, Step and Stop. A winner locks as the filament's flow ratio (locked × (1 + N/100)).
- The glass print goes into the rows on Put: 100 % infill, lines pattern, Walls (default 1) and Speed (default 50 %), the last two from the card (`extra` fields, read by `paramsOf`). The next test puts them back.
- The words name the plate; on anything but a smooth plate (Cool, High Temp / Smooth PEI, SuperTack, Engineering) they warn that the texture clouds the bottom. `context()` now carries `plateType`.
- To read it, hold each block over printed text and up to a light. Pick the block the text reads clearest through. Moisture fogs every block alike, so dry the spool first.
- Aligned infill (added the same day, at the owner's request: "we need the aligned infill for it to work"): a new sparse pattern, **aligned rectilinear** (Studio's `alignedrectilinear`), with rectilinear's lines and every layer at one angle. At 100 % density NSO aligns the part's solid layers too (internal solid, top and bottom surfaces), so a clear part is lines in one direction from the plate up; Studio aligns only the sparse infill, as NSO does under 100 %. The clarity blocks use it. Its config round-trips as `sparse_infill_pattern = alignedrectilinear`.

### Flow tests from Start to Stop, two-layer first-layer fan, and the order of locks (2026-12-10)

The owner: "allow all of the flow tests to have a start and stop point too. Can't seem to ever land on the numbers I want to test without extra numbers I don't need on the plate. Most tests are ranging from 90-120%"; "make the first layer cooling test only throw down 2 layers. The third layer is where most things start going a different direction, so I want that layer picked up in the cooling test with the tiles"; and an order of locks for any filament, "They all build and support the next lock until you get to special tests."

- **Flow tests from Start to Stop.** Quick flow ratio, first layer flow and top surface flow are now `ranged`, with Start, Step and Stop on their cards, like the full flow ratio. On all four the numbers are the values themselves, in per cent (`pct` params, `pctValues`). For example, Start 90, Step 5, Stop 120 gives squares at 0.90 … 1.20, whatever the ratio is now. Each test caps at ten squares and keeps to its setting's range (flow ratio 0.80 to 1.20, first layer 50 to 150 %, top surface 0.50 to 1.50). Defaults: quick flow 90 to 110; full flow 10 under to 10 over the ratio now; first layer flow 10 under to 35 over the one now; top surface 5 under to 10 over. Narrow down and Widen still print their own values.
- **First layers fan: two layers.** The tiles are the first layer plus one (first layer height + layer height). The tag numbers are cut through the tab, so nothing prints past those two layers. Both layers print at the tile's fan, because Put sets the Fan-off layers row (`fanOff`, `close_fan_the_first_x_layers`) to 2. The winner locks both the fan and Fan-off layers 2 (`FIRST_FAN_LAYERS`).
- **Cooling tiles from the third layer.** The cooling tiles also set Fan-off layers to 2. Each tile's own fan therefore starts on layer 3, over the first two layers at the first-layers fan. That shows how the layers over the open infill lie.
- **The order of locks** (`DIAL`, the card's "Dial-in: N of 11 locked. Next: …"):
  1. bed temperature
  2. nozzle temperature: quick
  3. first layer flow
  4. first layers fan
  5. flow ratio: full
  6. cooling: quick
  7. max flow
  8. top surface flow (no longer optional)
  9. pressure advance
  10. retraction
  11. waves

  With all eleven locked, the combination is a verified default. Records locked under the old four are no longer verified.
- **Quick temperature defaults** now follow that order. The test defaults to the Cluster, from the filament's own temperature (5 °C more on hardened steel) up to 10 °C past its stated top, coolest at the bottom, 5 °C a band. Narrow down and Widen may also go to 10 °C past the top (`TEMP_OVER`).

### PA tower: every corner the same (2026-12-11)

The owner, of a PLA and a clear PETG tower: "maybe 1-2 of the 4 corners on levels looking good. Spin more to confirm, and it gets screwy. Think we might need more time between modifiers for it to have a chance to show clearly."

Slicing the tower turned up three things besides K that made one corner differ from the next:

- **Gap infill at the corners.** The 1.2 mm wall sliced as an outside loop and an inside loop with gap infill between them. That gap infill started and stopped at every corner, with a 0.9 mm-wide dab in each. Each corner got its own blob, in its own order. The wall is now exactly two lines (`paWall`: the line width plus one line spacing, 0.80 mm for 0.42 mm lines at 0.2 mm layers), with nothing between them. The planner's only gap infill left is at the back rib, the tally marks and the first layer.
- **The inside loop's seam was on a corner** (back left). A second rib inside the back wall now takes it, so both loops start at the back's middle and every corner is passed at speed, with no stop.
- **No wait between layers.** A Layer time field (a Cool wait after every layer, so the corners away from the A1 mini's fan could set) was added and taken out the next day. The owner: "Scratch the pausing between layers. That's not the way.. If the infill was the problem, I want to let it run. If it's still convoluted, the answer is longer stretches between tallies." The tower runs straight through.
- **Band** is on the card (default 5 mm, 25 layers): taller bands give the corners longer stretches at each K.
- Lock, and Done testing, now put back every row a test set (`restoreHeld`), such as the clarity blocks' glass print. Before, only the band rows went back; the rest stayed until the next Put.

### Retraction cones: one straight seam each (2026-12-11)

The owner, with the retraction cluster open in Studio's preview: "Can we clean up the seams on the retraction cluster.. This looks like it would cloud the reading towards the top."

- The cones were round (48 sides), so every point scored the same for the aligned seam. Each layer's seam went to the point nearest the one below, so it drifted a little every layer and stepped round the cone: up to 142° off the side facing out, across all 94 outer-wall loops of the slicer's run.
- Each cone in `coneLayout` (cones, needles, cluster, and the quick temperature test's cluster) is now a teardrop: round apart from one 90° vertical edge that sticks out r (√2 − 1), 0.41 mm at a cone's 1 mm tip. That edge is the sharpest corner of the loop, so the seam placer takes it on every layer. It faces outward from the group, away from the gaps where strings are read. Every outer-wall loop on every cone now starts within 0.3° of it, as one straight line (`coneZ`'s `edge`; unit test "one straight seam a cone"). The torture test's cones are still round.

### Plate on the Calibrate card; the bed locked per plate (2026-12-11)

The owner: "Can we add a plate type selection to the calibrate tab. It's the one thing I keep going back to print tab to change. Have cool plates for both printers now, and would like to simplify plate temp testing going forward."

- **Plate** sits on the Calibrate card after Nozzle is. It is the same choice as the Print card's Plate row, with the printer's own plates: picking it on either side sets both. Like the Print card's, it puts that plate's bed temperature in the Bed row.
- **The bed is locked per plate.** Bed temperature's winner is saved under the plate the card is set to (`bedByPlate`, with `bedPlate` in the result). Locking 40 °C on the Cool Plate leaves the Textured PEI's 65 °C as it was. Picking a plate puts its own locked bed in the row (`recordRows(rec, plate)`). A plate with none keeps the filament's own bed temperature for that plate, and the dial-in shows Bed temperature as not locked there (`lockedFor`). Unlock clears only the current plate's. A record from before this, with one bed temperature and no plate, still applies on any plate.
- The words name the plate: "Locked: bed 40 °C on the Cool Plate"; the record lists each plate's.
- Found on the way: after a reload, the Print card's Plate list held only Textured PEI until its settings were redrawn. When the printer's template arrived after rows had been changed, it filled Nozzle and Quality but not Plate. It now fills Plate too (`plateRow` in `fromTemplate`). Calibrate's list is copied again whenever it is opened.
- **Several good bed temperatures a plate** (added the same day: "For the plates, I need to lock multiple temps that work so I don't get stuck on one temp"). Bed temperature's Lock is now **Lock the good ones** (`multiLock`). Every print ticked is kept as good on the current plate, added to any kept there before (`bedOkByPlate`). The middle of them goes in the Bed row. Under the lock, a button for each good temperature puts it in the row and keeps it as the plate's choice (`useGoodBed`), until another is pressed. The lock's words list them: "bed 40 °C on the Cool Plate (good: 35, 40, 45 °C)". Unlock clears the plate's choice and its good list.

## A plate the filament's preset has no temperature for (2026-12-11)

Bambu's PETG presets give the Cool Plate 0 °C ("not made for it"). Picking the Cool Plate with PETG put 0 in the Bed row, so the heater was off and the
planner refused the slice. The owner's cool plates take PETG, but only at 65 °C or more on the P1S. Now, when the plate's own temperature is 0, the
Bed row and the bed test start from the filament's Smooth PEI temperature (else its Textured PEI one): 70 °C for PETG. The bed test's words say so.
A temperature locked on that plate still wins, as before.

## The owner's cool plates and their makers' ranges (2026-12-11)

"It's nice to have ranges in view for reference when tuning." The P1S's Cool Plate is a BIQU Glacier (PLA 45–55 °C, PETG 60–70 °C); the A1 mini's
is a TMYPN (PLA 30–50 °C, PETG 50–70 °C) - `COOL_PLATES` in app-calibrate.js. On the Cool Plate the bed test shows the printer's plate and both
ranges (`cal-bed-range`). With no bed locked on that plate, the bed test and the Bed row start in the middle of the range for the filament: Glacier
PLA 50 / PETG 65, TMYPN PLA 40 / PETG 60. This replaces Bambu's Cool Plate presets (made for Bambu's own plate: PLA 35, PETG 0). A temperature
locked on the plate still wins; TPU, with no range stated, keeps its preset's.

## First layer flow a plate (2026-12-11)

"I'm getting gaps on the clear using cold plate, which was very solid before on the textured." The textured surface hides plastic a smooth plate
shows, so the first layer flow is locked per plate now, as the bed is: `firstFlowByPlate { plate: % }`. The lock and the record name the plate;
another plate's lock isn't carried over, and its test is open. A first layer flow locked before plates were kept apart stays, under `'*'`, for any
plate with none of its own ("locked before plates were kept apart"). Unlock takes away this plate's only. The Studio preset notes list each plate's.

## Wall speeds: outer and inner (2026-12-16)

"I'd like to add calibration tests for inner/outer wall speeds, so we can find where quality starts to drift exactly." The owner's answers:
both shapes, a Shape choice; two separate tests, each with its own lock; the lock fills new Print card rows.

- **The Print card's Speed rows** now hold **Outer wall speed** and **Inner wall speed** (`outer_wall_speed` / `inner_wall_speed`,
  `EXTRA_ROWS` in app-print.js). They start at the profile's own values (the A1 mini's 200 / 300 mm/s), and the file carries them only when they
  are moved off it. A lock puts the winner there for this printer, nozzle, filament and spool (`RECORD_ROWS.outerSpeed` / `innerSpeed`). The
  Studio preset notes list them as process settings (they are not filament keys).
- **The test rows** are **Outer wall speed test** and **Inner wall speed test**: start, step, every (mm/s, mm), as the PA test row. In the
  planner (`wallTests`, nso-print-planner.js), every layer after the first prints that wall at start + step × (its band). It is never faster
  than the printer's top speed or the filament's max flow over the wall's bead, the cap every other line has. A band past either is held
  there; the G-code comment says so (`; NSO outer wall speed test: 180 mm/s from z 20 - held at 162 mm/s ...`), and so do the stats (`held`)
  and the readout. Everything else on a test layer prints at its own speed, with no slowing for the layer's time. With that slowing, the
  square's inner walls ran at 41 mm/s on the A1 mini and got slower each band as the outer wall sped up, so two things changed at once.
- **The towers** (Calibrate > Wall speed, `wallSpeedTest` in app-calibrate.js): **Square** is a 40 mm box, read for ringing after the corners
  and wobble along the straights. **Round** is a 50 mm cylinder with no corners, read for an even curve, the speed held all the way round.
  - Each wall is four lines: an outer and an inner wall on each side (2 × outer + 2 × inner widths, less 3 × h (1 - π/4)). The PA tower's
    two-line wall is two *outer* walls, the outside's and the hole's, with no inner wall to test.
  - Each has a seam rib at the back and tally marks on the front. On the cylinder each mark is set into the curve at its own outer end
    (`talliedRound`). One flat face for all of them stood the widest out 1.3 mm, a ledge the planner slowed the outer wall for.
  - The bands run from half the row's speed up to the most the wall can reach, about ten bands of 5 mm. The reach is the lowest of: the
    printer's top speed; the filament's max flow over the wall's bead; on the square, what the wall's acceleration reaches up a 38 mm side and
    back down (√(a × 38)). The card's words say which one it is.
  - Read the outer face from the bottom. The last clean band's speed is locked as it is, with no margin taken off: the drift point is the
    reading.
- Not in the dial-in order (`DIAL`), so a filament locked before stays a verified default. Lock Max flow and Pressure advance first.

## Fuzzy skin card (2026-12-17)

"Also would like a fuzzy-skin calibration card type test. One printable card with different fuzzy settings in square swatches throughout
the card." The owner's answers: a grid of thickness × point distance; raised blocks.

- NSO had no fuzzy skin, so it was built first (docs/SLICER.md "Fuzzy skin"), with Studio's rows on the Print card under **Fuzzy skin**:
  - **Fuzzy skin**: None / Contour / Contour and hole / All walls;
  - **thickness** and **point distance**;
  - **Apply fuzzy skin to first layer**.

  They start at the profile's values (none, 0.3, 0.8, off) and can be set per part (`PART_KEYS`).
- **The card** (`fuzzyTest`, Calibrate > Surface):
  - A 1.6 mm card with a 15 mm block in a window for each swatch, standing 5 mm over the card. Each block is a part of its own, with its own
    fuzzy skin: Contour, its row's thickness, its column's point distance, not the first layer.
  - Rows go front to back by thickness; Thickness from / step / to sets them, 0.1–0.4 to start. Columns go left to right by point distance;
    Points from / step / to sets them, 0.2–1.1 to start. That is at most five of each.
  - The row values are raised on the left margin and the column values on the front margin. The card itself is smooth.
  - Each window is half its row's thickness bigger than its block on every side. The fuzz on the block's card-high layers then reaches the
    card's window wall at its peaks and bonds there, instead of being pressed a whole thickness into it all the way round.
- **Reading and locking:** each swatch is a pick, labelled "thickness / point distance". Locking one writes both numbers into the Fuzzy
  skin rows, for this printer, nozzle, filament and spool. Fuzzy skin itself stays off: you turn it on for the parts you want rough. There
  are no rounds (the grid is the round). The Studio notes list the pair as process settings.

## Widen: down / Widen: up, and test pieces that stacked (2026-12-17)

The owner, on the outer wall speed tower: "Wall speed test (put on plate) leaves the old test on plate and puts a new one right over it ...
I'd like Can't call it: widen to be turned into Widen: Up / Widen: Down ... Widening from 100-300 gives me 25 as a lower option.. then covers
100-475 in 75 increments. I'd like it to stick with the same scale being used, and stay closer to the end ranges originally set."

- **Stacking:** Put on plate takes earlier test pieces off by their names (`TEST_PIECE`). The wall speed towers and the fuzzy card were not
  on that list, so each Put on plate, Narrow down or Widen added another tower on top of the last. They are on the list now.
- **Widen: down / Widen: up** replace the one Can't call it button, on every test with rounds (`widen(test, ctx, plate, dir)`).
  - The next round goes one way from the plate's end. It has as many values as the plate, at the plate's own step, and starts at that end:
    the end is printed again, to read the new bands against. For example, 100–300 by 25: down is 100, 75, 50, 25; up is 300, 325 ... (nine).
  - It stops at the setting's range, and the card says so when one way is already at the end. For the wall speeds, the top of the range is
    the most the wall can reach on the tower (`wallSpeedTop`). Past that, every band prints alike.
  - The old button spread the plate's whole span again on each side, in a coarser step.
- **A round keeps the plate's extras:** a narrowed or widened round keeps the plate's band height and shape (`plateParams` handed to
  `narrow` / `widen`). Before, the owner's 10 mm bands went back to the default 5.

## The wall speed tower sized for the layer time (2026-12-18)

The owner's 40 mm outer wall speed tower came off with both front corners twisted like a rope, the full height. The G-code was the same
every layer and the fan steady at 80 %: the layers were too quick. A test layer is not slowed for its time (the band's speed is the test),
and at 100 - 159 mm/s a 40 mm tower's four wall loops went by in about 4 s against the filament's 8 s (`slow_down_layer_time`) - each
layer laid on corners still soft from the last. The owner: "Why don't we just make the tests layers take 8 seconds, rather than adding a
pause in because the test itself creates the problem?" - and, of a bigger tower or two side by side, "One bigger tower."

`wallSpeedSize` (app-calibrate.js) makes the tower as big as its fastest band needs for a layer of the filament's own layer time: the
layer's wall length (square 8 (a - T), round 2 pi (a - T) for a tower a across with a T-thick wall: two loops outside, two round the hole)
over the speeds the walls print at - the tested wall at the fastest band's (held to `wallSpeedTop` at that size), the other at its own row,
held the same way - counted with no slowing into the corners, so a little over, not under. Never smaller than the stock 40 mm square or
50 mm cylinder (slow bands, or a filament with layer slowing off); never more than the plate takes (150 mm, or the bed less 40 mm), and
then the card says what the fastest band's layer takes and that a Cool wait of the filament's time on the Print card makes up the rest.
The cylinder's facets grow in number with it, as wide as the stock cylinder's (96 over 137 mm put the tallies across 4.5 mm flats, and
the merged solid's checker found a piercing pair). The owner's A1 mini tower, 100 - 300 by 25, the top held at 159 mm/s by 12 mm³/s:
82 mm square, every band's layer 8.5 s or more, about 60 g. With a 21 mm³/s filament the same range is about 136 mm.

## The fuzzy skin wall, and the noise types (2026-12-18)

Fuzzy skin is a wall's alone - the flat card's blocks showed it only round their sides, their tops smooth. The owner, with a photo of a
printed card: "make the fuzzy skin test a vertical wall with fuzzy tiles that pop out of the side ... It has a couple different styles of
skin". The styles are Studio's own (`fuzzy_skin_noise_type`: Classic, Perlin, Billow, Ridged Multifractal, Voronoi, with
`fuzzy_skin_scale`, `fuzzy_skin_octaves`, `fuzzy_skin_persistence` - the owner's Studio writes them all), so the slicer builds them
(SLICER.md, Fuzzy skin) and the Print card has the rows. The owner chose rows of scale and thickness together, as the photo's, and the
wall in place of the flat card.

`fuzzyTest` / `fuzzyWall` (app-calibrate.js): a 3.2 mm wall on a 44 mm foot, a 12 mm tile a swatch - a column each noise type, three
letters over it (BIL, PER, RID, VOR, CLA), a row each thickness from the bottom up with its feature size growing as the square of the row
(six to 3.6: 0.1, 0.4, 0.9, 1.6, 2.5, 3.6 - the photo's), "F3.6 T0.6" under the row. Each tile is a part of its own (printOver: Contour,
its type, size and thickness, the card's point distance), through a window in the wall (half the thickness wider each side), flush with
its back, 2 mm out of its front with a 45 deg underside; its top slopes up to the back at 45 deg, under the wall's band, so no flat ceiling
hangs over a window. Built facing -y and turned to face -x, the A1 mini's bed swinging it edge on. Fields: thickness from / step / to (eight
rows at most), the top row's feature size, the point distance (the Print card's to begin with). A pick is a tile; Lock writes the noise
type, thickness and feature size rows (`recordRows` passes the noise type, the one word a record holds). Octaves and persistence are the
Print card's.

The lettering is the stroke font (below), 1.1 mm a unit; a whole name at that is wider than a column: three letters. "F" for Studio's
feature size. The default wall is 84 x 121 mm.

Engraved (the owner, the wall printed: "Markings are a little hard to read, but the surfaces came out nice" - "Yes, engrave the labels"):
a raised wall line stands out no further than it is wide less the checker's 0.42, so the 0.64 mm lines of the row labels stood 0.2 mm
proud, BIL ... 0.4. Every wall tag (`faceTag`: this wall, the temperature tower's bands, the cooling boxes') is now cut 0.6 mm into its
face (`engraveWall`), its lines 0.9 of a unit (0.75 - 1.1 mm), at least 0.75 mm a unit. Each groove's top leans 45 deg down into the wall
(`leanMesh` flipped), so no ceiling hangs: a level line's groove is a wedge, a standing one full depth. The grooves are closed over in 2D
(grown 0.25, shrunk back, round) so no sliver of wall under 0.5 mm stays between two - an acute corner's tip, a W's inner points - and a
leaned outline that crosses itself falls back to a straight cut. The 4 is drawn open (its closed counter, engraved, was a sliver) and the
3's middle bar a little shorter (closed over, its upper bowl sealed). A tag keeps 1.05 mm over a sloped ceiling under it, 0.45 under a
window or top over it and over the bed. On the fuzzy wall the rows go to 19.3 mm apart for it (the row labels 0.75 mm a unit); the
wall is 84 x 124.5 mm. The tallies stay raised.

Compacted (the owner, 2026-12-18: "Tighter margins between the rows ... as compact as possible without shrinking tile size"): the rows
18.6 mm apart, not 21 - between two rows only the tile's 45 deg top (2 + 3.2 mm) and 1.2 mm of band over it at the back, the row's label
on the band's face at 0.8 mm a unit (3.8 mm tall, 0.2 mm over the middle: centred, its foot 0.35 mm off the window's ceiling read thin); 4
mm between the columns, not 6; the base 5 mm and the head 9. The tiles are 12 mm as before. Each tile is held at its own height on the
plate (liftY, as a bridged piece): seated on the bed, as every test piece had been, all 30 dropped into the bottom row's windows.

## The stroke font (2026-12-18)

The owner: "Are we stuck with blocky font for all of our tests? ... would it hurt to add some cleaner letters and digits going forward?",
then "let's switch everything to stroke font". Every tag a test model carries - the towers' and cooling steps' wall tags, the flow
squares' tabs, the PA line numbers, the torture test's, the fuzzy wall's - is drawn in lines (STROKE, app-calibrate.js): each glyph a few
polylines on a 2 x 4 grid (0-9, + - . / and A-Z, with real diagonals: 2 4 7 K M N V W X Y Z), laid in the 3 x 5 unit box the pixel font
had, a unit between glyphs, the point one unit wide - so every tag keeps the size and place it had. A line is bars, its bends bevelled,
its free ends squared off (strokeOutline). Flat lines are 0.72 of a unit (0.86 mm at the tabs' 1.2 mm), never under 0.45; on a wall 0.8
(0.62 - 1 mm). The tallies stay as they were, and so does the dot tab (the first layer test's holes are a dot matrix by design: a stroke
cut through one layer would drop the middle of a 0).

How it merges. A tag's pieces (bars, bevels) overlap; merged as dozens of 3D shells they left the slivers, pinched edges and spikes the
app's checker fails. So `out.texts` marks where each tag's shells sit in the soup, and solidify() merges a tag's outlines in 2D (Manifold's
CrossSection, Clipper2), cleans the rings (no repeated point, spike or point on a straight run: cleanRings), and stands the one outline
up as one solid. It reads the plane and the depth off the shells themselves, so a soup turned in place (the fuzzy wall) merges right.

- Flat: straight up.
- On a wall (strokeWall, leanMesh): built whole, no boolean in it - straight to just short of the wall's face, then the outline with
  every edge facing down moved up as far as the tag stands out, each corner where two moved lines (or a moved and a kept one) now meet.
  The undersides lean 45 deg, the tops stay level, an inside corner under a bar (a 7's, a Z's) comes out cut clean along the line below
  it, and every face is flat. An edge the lean would turn over shrinks to a point, as a straight skeleton's. A level line keeps sw - d of
  its height at the front, so the tag stands sw - 0.47 mm out (0.2 - 0.5 mm; the pixel tags stood 0.6): the checker's 0.42 mm wall.
- Stamped (clear filament): the lines are shells wound inward - solidify() takes them out of the 1.2 mm tab, 0.6 deep; an unmerged
  slicer's Positive fill rule reads them as empty all the same.

The PA line numbers' pad runs 1.5 mm past the first and last lines: the first K (6 mm tall over a 3.5 mm line) hung off its end.
tools/nso_calibrate_test.js 2f2 puts every glyph through the checker, on a wall and flat, at the tags' units (0.6, 0.88, 1.1, 1.2).

## Small perimeters (2026-12-18)

The owner: "I'd like to now move to some small perimeter tests" - a speed sweep at a fixed threshold, the swatches pins and holes.

Studio slows a wall loop no longer than a circle of `small_perimeter_threshold`'s radius (a loop of 2 pi r or less) to
`small_perimeter_speed`, a share of that wall's own speed. Bambu ships 50 % with the threshold at 0, which is off. The planner did this
for the plate already (`nso-print-planner.js`, the Print card's Small perimeters row); it now takes a part's own as well:
`objectSmallPerim` (app-print.js `objectSmallPerimOf`, from a piece's `printOver.smallPerimSpeed` / `smallPerimR`, both in `PART_KEYS`).

`smallPerimTest` (app-calibrate.js), in the Wall speed section after the inner wall: a swatch a speed (25 - 100 % by 15 to begin with),
each a 1.2 mm slab with five pins standing on it and a block behind them with five holes through it, both 2, 3, 4, 6 and 8 mm across, 8 mm
tall, its value on the tab in front. The threshold is held at 5 mm (`SMALLP.r`), so every pin and hole slows (loops under 10 mm across) and
the block's outside does not: it prints at the wall's speed on every swatch, a control. Sliced on the A1 mini's PLA profile the 25 % swatch
lays its pins and holes at 50 mm/s outer and 75 inner (a quarter of 200 and 300); the 100 % swatch at the wall's own, the max flow's cap.
Read in raking light: round and smooth with the seam a dot is right, a pin leaning, wobbly or blobbed or a hole gone oval or rough is too
fast; the fastest swatch as good as the slowest is the one. Lock writes the Small perimeters rows (speed, and up to 5 mm).

## Step-back limit: the stairs (2026-12-20)

The owner, of the slabs: "This one takes an hour and a half. What can we do about finding results in a quicker method of test. Looking for a
hard number verified through a print, where the limit is for the A1 mini."

**What the number is.** The tie lays each level `WAVE_TIE_LAG` (2) rows behind the one under it, so while the nozzle is down on the newest
row a stair stands behind it - level *m*'s nearest line 2*m* + 1 rows back (odd levels half a row more, over the joints), 0.2 mm higher each -
and behind the stair the ground the sweep has already covered, as many levels high. The limit is the most levels at which nothing on the
toolhead - the nozzle's cone, the heater's sock, a duct - touches any of that. It is a fact of the toolhead's shape, so it holds for a
printer and nozzle, not a filament.

**Why the slabs were slow.** The sweep lays every level on every row, and a slab reads one count. But whether the toolhead touches is the
same whenever the stair was laid, so the stair can be built whole, a level at a time, and read after each.

**The piece** (app-calibrate.js `stepStairs`; nso_slicer.js `stepProbePaths`, NSO's `nso_step_sweep_probe`):

- **Four stairs in one piece**, 50 mm out from the middle toward the front, right, back and left, each rising toward the bed's edge with
  its foot toward the middle. A toolhead is not the same all round and a wave grows whichever way its part asks: the number has to hold
  on every side.
- **Each stair is strips side by side**, one for each value from Start to Stop (2, 4 ... 20), 2 mm wide, the lowest at one end, in groups
  of five with a 1 mm slot between to count by. Strip *N* stops at *N* levels. Its top stays as it was when its last level went down and
  every later dip runs the whole toolhead over it - so **a strip is marked if and only if that many levels touch**. (A plain stair cannot
  be read this way: a touch at level 6, 15 mm back, is buried under the levels laid there after it.)
- **Behind the stair, rails**: one line every 4 mm out to some 29 mm, each strip's as tall as the strip - the ground already covered.
- **Built together**: level *m* of all four, then a **dip** at the foot of each - down 15 mm clear of the piece, along the foot at Speed
  and 15 mm out the other side, laying nothing - then level *m* + 1. Nothing on the plate is ever taller than the level being read, so the
  first touch anywhere is one layer deep; the stair's lines go down at an ordinary solid line's pace.
- A 0.4 mm base and the layer the nozzle dips to; nothing is laid over the stairs after.

**Reading it.** Find the lowest strip with a mark - a scuff, a smear, a groove melted in, a rail bent or broken - on any of the four stairs.
The limit is the strip before it: tick it and Lock, or tick it and the marked one and Narrow down for the levels between. Nothing marked:
Wider up. A knock or a scrape heard as the nozzle comes down is the same reading, and the print can be stopped there: what has been built
already holds it. Which stair is marked says which side of the nozzle is the tight one.

**Sliced** (print:slice): 80 dips at the foot, each level's nearest line where the sweep leaves it on all four sides, every level before its
dip, no travel through anything built; 21 minutes for 2 to 20 levels on four sides, against 58 for the slabs' 2 to 10 on one.

**Slabs** stay as the second Method - the sweep itself, fresh lines and all - for a last look at the number the stairs gave.

## Waves: Build above as it goes (2026-12-20)

The owner: "the stepped wave worked to hold the wave band straight, but it's still pulling up immediately when anything goes on top ...
print this entire built up wave in a stepped ... as-it-goes way from wave to top surface, infill and all", with "hilbert curve floors".

**Build above as it goes** (Waves test tick; the Print card's row of the same name; `wave_overhang_build_up`). The layers over the band
are sliced as ever - walls, solid infill, sparse infill, top - and then laid *with* the wave instead of after it:

- every **Build step** mm the waves grow (2), the nozzle climbs through the layers above and lays a strip of each, then comes down for
  the next fronts;
- each layer's strip stands **Step back** mm (0.6) behind the one below: the slope the nozzle comes down beside. This is the nozzle
  clearance - the Step-back limit test says what a nozzle clears;
- **Build layers**: how many layers up are built this way (0: all of them, to the top or the next wave layer).

The lip grows out at its full thickness; nothing is laid on a finished thin sheet. Every bead is flat, at its own layer's height - only
the order is new - so a pattern needs no special handling: lines that cross a strip's edge are cut there, and since each layer's strips
stand back from the last, the cuts of one layer lie over whole bead on the next.

- **Floor pattern** becomes every built layer's solid infill and top (Hilbert curve for the owner's first test), not the floor layers'
  alone. Sparse infill stays the profile's.
- **Tie above** is independent: with it on, the tied floors (Floor layers) stay strands laid in the sweep, and the building starts on the
  layers over them. Off, the first layer over the waves is built in strips too.
- **No crumbs** (the owner's first built print, 2026-12-20: "struggling to lay the Hilbert curve ... jumping around laying globs" - the
  strips had cut Bambu's diagonal Hilbert curve into 4455 pieces, half under 2 mm, with 5337 retractions in the one layer). On a built
  layer the curve is turned square to the waves, every built layer on one pitch, and Build step is rounded to whole blocks of four of its
  lines (about 1.6 mm), each layer's blocks set on its own strips: a strip is whole blocks of curve. A run under 1 mm joins its
  neighbour. A climb's pieces are laid nearest-first along the strip, and piece to piece at one height is a bare step, no retraction
  (sparse infill to sparse infill up to 12 mm); only a change of height retracts.
- **Leaving the lip.** When the lip is done the nozzle stands on its top, above the wave layer. The lift to the next layer starts from that top, and every layer change clears it until the layers reach it (2026-12-20: the lift used to spiral down to the wave layer's hop and cross the lip).
- **Down only after the travel.** From the top of one strip to the foot of the next (the last strips, laid after the waves are done, with no front between) the nozzle used to come straight down where it stood, up to 2.2 mm into the lip it had just laid, before travelling (the owner's 60 mm lip, 2026-12-20: "a hard bounce ... like it's a spring board"). It now travels at height and comes down at the next line's start.
- **Off the wave, up.** From a front's end to the strip behind it the nozzle steps off past the edge and rises clear before it travels. With a Floor fan set, the floor lines counted as wave strands and that step was made 0.2 mm over the fronts just laid, about 3 mm back across them (the owner's 60 mm lip, 2026-12-20: glossy flattened wedges in from the edge about every 9 mm, where three or four climbs in a row leave from the same edge).
- **One fan.** From the first front to the end of the lip the fan stays at the wave's (Wave fan). Before 2026-12-20 each built strip took the layer's own fan (30% on the owner's print), over fronts laid seconds before, and the underside sagged.
- **Head start** (mm, 0 by default): how far the waves run ahead before anything is built on them. At 0 a strip is built as soon as the waves have passed it; at 6 the nearest built line stays 6 mm behind the wave's leading edge (the owner, 2026-12-20: "the wave doesn't need immediate trailing to fly straight and flat"). What is left when the waves are done is built at the end.
- **A head start for each floor** (the owner, 2026-12-25: "add a head start option for any of the floors, so that we can space any of them as far back as they need to go"). `Head start` is Floor 1's, behind the wave; under it is a box for each floor after it, `Floor 2 head start` and on: how far that floor stays behind the floor below it (`wave_overhang_floor_leads`, "20, 0, 5" for Floors 2, 3 and 4). Everything above moves back with it. Empty, or less than `Step back`: Step back, which is the nozzle's room. The boxes are on the card with `Cascade` ticked, and not for a floor tied by `Tie as it grows`: that one goes down with the wave, whatever the head start.
- **Sparse infill retracts** on any step over 1 mm between built pieces (2026-12-20: unretracted steps up to 12 mm strung across the open cells, and the owner suspected strings dragged onto the wave). It costs retractions: about 2100 in the wave layer on the 30 mm test piece, against about 500 before.
- **Sparse infill along the fronts.** (Since 2026-12-29 only with `Lines along the wave` picked: see The cascade follows the Infill pattern.) On the layers built with the waves the sparse infill is straight lines parallel to the ledge, at the profile's density, every layer on the same lines, so each line lies whole in one strip. The profile's pattern crossed the strips and was cut into 2 mm strokes with a retraction and a hop at each (the owner, 2026-12-20: "this little mini stroke jumping"). On the 30 mm test piece: 122 strokes of 38 mm against 2382 of 2 mm, about 600 retractions in the wave layer against 2100. It applies to the whole of those layers of that part, not only over the lip. The layer bridging over the infill is still cut per strip.
- **Motif floors** (2026-12-22). `Floor pattern` also offers NSO's own wave scales, herringbone and chevron (docs/SLICER.md "Motif fills"), with `Pattern size` beside it (4 mm: a scale's radius, twice a plank's width, one chevron leg; 1 to 30) - kept with each print and named in it. Over the waves the scales and the chevron point the way the waves grow. Untied floors, or built above as it goes, as every Floor pattern.
- **The top along the fronts.** The top surface of what is built with the waves is straight lines parallel to the ledge, each whole in one strip, whatever the Floor pattern (2026-12-20: the Hilbert top was grooved along the curve's block boundaries and cut by the strips). The floors under it keep the Floor pattern.
- **Side walls outward.** A wall running out along the lip is cut a strip long at every climb. Each piece is laid outward, starting at the end of the last strip's piece - never from its far end, over nothing (2026-12-20: a bead at every start along the lip's side edges).
- **Eased layers / Eased speed** slow it down: with Build above ticked, every line over the band on the first Eased layers after the
  floors - walls and fill alike, whatever the pattern - goes at Eased speed at most (the owner: "speed is our enemy until we get up a few
  layers"). Since 2026-12-25 it covers everything from the first floor up: the lines over the post as well (the owner: a round's climbs ended
  in the post at 270 mm/s, came straight back to the wave and globbed on its seam). Over the waves the floors keep their own Floor
  speeds; above the last eased layer the part's speeds return. It works at Floor layers 0 too. The strips are already laid out from the post, so nothing is re-ordered.
- Only what is within 10 mm of the waves is built with them; the rest of each layer prints in its own turn, beside a slope the other way.
- **A small post is built whole.** If nothing of the layers above is further than 20 mm behind the waves, all of it is built with them and no ledge is left behind (2026-12-20: on the 6 mm post the 10 mm limit and its slope left a ledge under a millimetre wide on the upper layers, laid later a layer at a time). The 10 mm limit and its slope apply only to a part that goes on further back.
- **No stroke on its own.** A strip's wall pieces at the lip's side edges are laid before the layer's fill when they are beside the nozzle, the fill carries the nozzle across to the other edge's, and the step up to the next layer of the strip (a few mm on) is not retracted; a sparse infill line steps to the wall beside it unretracted too (sparse line to sparse line still only 1 mm). 2026-12-21, the 30 mm lip at 0.8 mm retraction: loose along the underside's side edges and hairs down both sides - 244 wall strokes of 1.6 to 3.2 mm, 0.07 to 0.1 mm of filament each, every one between a full retraction and a hop either side. On the same piece: retractions in the wave layer 521 to 215, such strokes 74 to 2.
- **Watch band lines (a tick box, off by default; 2026-12-29, the owner's sketch: "something like a watch band ... a straight wave line followed by another one that runs a short wall, then a wave line, and closes itself into the wall line, and repeat").** `Watch band lines` in the Waves test and on the Print card (`wave_overhang_links`; `nso_slicer.js` `wavePaths`, `waveLinks`): the wave's fronts go down in pairs. The first is a plain line stopped one spacing short of the edge at both ends; the second is one stroke round it - a short wall out along the edge from the corner of the pair before (half a spacing out from it, at its bead's face), the line across, a short wall back down the far edge. Every plain line's ends are boxed in, and the short walls, pair on pair, make one wall down each side of the band as it grows. Only where every front is one straight line, all parallel and over the air from end to end (a straight band); any other wave is plain lines. The cap's rows on the post, the tied floors, the turns' slow stretch and the coast are as before; the last front, with none to box it in, is a plain line to the edge.
- **Coast at the turns (a lever, off by default).** `Coast` in the Waves test and `Coast at the turns` on the Print card (`wave_overhang_coast`, mm): each front's last this many mm are laid with next to no filament fed, so the pressure in the nozzle runs out into the line's end. At full flow to the edge, a dead stop and the turn back, it pushed a pile out at the corner that the next front squeezed up (the owner watching, 2026-12-21: "squished up as the wave came to make the turn. Not from above"). Start at 0.3 to 0.5.
- **A full head start: the whole wave, then the same stepped build.** With `Head start` longer than the reach no strip is laid while the wave grows. When the last front is down, the strips are laid as they would have been as it went: one at a time from the post out, each climbed through its layers, then the remainder past the tip a layer at a time. A shorter head start is unchanged: its last strips are still laid a layer at a time.
- **Eased up to: a speed ramp, not a switch (a lever, off by default).** `Eased up to` in the Waves test and on the Print card (`wave_overhang_ease_to`, mm/s): the first eased layer is capped at `Eased speed`, each after it faster by the same step, the last at this value; the layers over them run at the profile's speeds. 0, a value no higher than `Eased speed`, or a single eased layer: every eased layer at `Eased speed`, as before.
- **The cascade follows the Infill pattern (2026-12-29).** The cascade's own layers took lines along the fronts (rings on a round piece) whatever `Infill pattern` said; the owner, on curved spokes that began four layers up: "I don't want bars as my only cascade option", "Follow my pattern". Now they take the pattern picked, cut at the strips; the lines and rings are there by picking `Lines along the wave`. Lily pad and sawtooth keep their own strips. The pieces of a strip lie side by side, up one and down the next, with a bare step of 4 mm at most between - nothing retracted, no hop (`WAVE_BUILD_STEP_OVER_MM`) - and each layer's joints are `Step back` from the ones below. Joining the pieces into one stroke was not done: the crossings are more plastic than the spokes (38 mm against 28 mm a 2 mm strip), bars again. A scrap under 1 mm at a strip's edge stays with the earlier strip. On a 35 x 40 mm P1S band, four cascade layers at 15 %: retractions at the infill there 20 for curved spokes, 18 gyroid, 22 rectilinear; over 100 for grid, 3D honeycomb, honeycomb, cubic, adaptive cubic and lightning, whose pieces are far apart.
- **Round waves: rings, and Spokes (2026-12-24).** The cascade's infill follows the wave as rings on a round piece (`waveRingFill`), each whole in one strip; straight lines were cut to stubs there. `Infill pattern` Spokes (`waveInfillSpokes`, `waveSpokeFill`) runs out from the post in the layers laid whole: curved 25 degrees off straight out and forking each time the way round doubles; side by side in a slow S on a straight piece. `Spokes: sawtooth` (`waveInfillTeeth`) runs them straight out in 3 mm teeth at 45 degrees, round and straight alike; every line's teeth turn at the same distance out, so they nest. Round is told by what holds the wave: no one edge 30 % of it (`waveBuildFrame`'s `round`).
- **Sawtooth in the cascade (2026-12-25).** With `Infill pattern` `Spokes: sawtooth` the cascade's own layers are teeth too, in place of the bars or rings (`sawOf`, `waveSawFill`; the owner: "lay down in place of those bars like the lily pad does"). There they run across the wave - side to side, or right round a round post - because teeth out along it would be cut to a stub by every strip; the strips take the teeth's shape as they do the lily pad's veins, so each zigzag is one stroke; the teeth flatten at the tip or rim, so its wall is whole. Nothing in them runs straight out from the post to the tip. The layers after the cascade are the teeth out along the wave, across the ones below. Without the cascade it is as it was.
- **Lily pad (2026-12-24).** `Infill pattern` Lily pad (`waveInfillLeaf`, `leafOf`, `waveLeafFill`): a stem from the post to the tip (eight round a round post) and veins curving off it. In the cascade the strips themselves take the veins' shape - `D(x, y)`, how far out the wave must be before a point is built - for every layer, walls and tops too, so a vein is whole in its strip and nothing is laid under a layer that stands; `Step back` is multiplied by how steep that shape is. A vein and its piece of the stem are one stroke (the owner, 2026-12-25: "every jump leaves a string pulled up along every rib and the main vein"): in along the vein on one side, back and forth along the stem for the length of its strip, out along the vein on the other side; round a round post, on into the next stem's, right round. So that every strip has a vein, the climbs come a whole vein apart: the nearest to `Build step`, one at least (about 3 mm at 15 % infill). On the owner's 60 mm band the jumps at the stem went from 528 to 29. Every cascade layer is veins, standing on each other; after the cascade, veins and ties (lines along the wave, rings) take turns.
- **The wall order of tied floors (2026-12-24).** With two or more `wave` floors, a floor's own outer wall was laid after the ring of the floor above it, a bead away and 0.2 mm higher: the nozzle brushed it at the rim and the pillar. `tiedWallsFirst` lays each such loop whole just before that ring, and once: on some sizes (a 26 mm test disc; not 30 or 60 mm rounds) the ring the ties leave at the rim gave the same wall twice. Along a straight lip, where the floors' lines end at the side walls while the wave still grows, the order is as it was.
- **The second tied floor a row further back (2026-12-24).** The first floor rubbed on the second: laid as bricks, every even floor stood 2.5 rows (0.88 mm) from the line being laid under it, every odd one 3.5 (1.23 mm). `tieLag(j)` puts every second floor one more row back: 1.23 mm at every floor. (The Step-back limit test keeps its own even stair of 2 rows.)
- **Bridge layer pattern (2026-12-24).** On the Waves card: the first solid layer over the infill of `Build above`, straight lines by default (`waveBridgePattern`, `wave_overhang_bridge_pattern`; only over a wave). `Infill` 100 now makes every layer above the floors a top layer, so there is no bridge layer.
- **Ironing cards (`ironflat`, `ironcurve`, 2026-12-24).** One card, a tile (or, curved, a nonplanar dome) for each ironing setting: flow across, spacing down, the rows again for each speed. Tiles are parts of their own (`printOver`), so `ironFlow` and `ironSpeed` ride on the ironing paths (`path.ironFlow`, `path.ironSpeed`) - plate-wide before. The domes stand in round windows: a flat foot touching a curve makes `nonplanarPrep` take both for one stretch, too tall to curve. The winner is one number (`ironCode`) and fills the Print card's Ironing rows, not the Ironing type; both tests share those rows.
- **The cascade's climb is per printer (2026-12-24).** 10 layers on the P1S, 18 on the A1 mini (`waveMaxClimbOf` in the planner, `CASCADE_CLIMB` on the Waves card). Locking the Step-back limit keeps the number and sets no row; it used to set the wave Floor layers.
- **Print locked (2026-12-24).** Beside every test's Unlock: the test's own piece at the locked value alone (`lockedParams` tries the test's `values`, `value`, then Start with 1, 2 or 3 bands, and keeps the smallest plan with the locked value among its bands - a tower prints two). `lockedOnly` on the params: the round, its ticks and the lock are not touched. A test's pieces must match `TEST_PIECE` to be taken off by the next one; `print:calibrate` checks every test's.
- **Nonplanar domes (`npdome`, 2026-12-24).** `Top surface pattern` and `Pattern under the top` are the card's own; a pattern with no one direction is laid whole on a curved layer, not cut into strokes. A dome for each slope from Start to Stop - a cap of a sphere on a 3 mm disc, `Width` across, the slope its steepest at the rim (`domeSoup`) - in a grid, gentlest first. Its plan's `direct` turns nonplanar layers on with the angle limit a degree over the steepest dome and the height limit just over the tallest rise; `Curved layers` and `Speed` are the card's. A dome whose curve would rise more than `DOME_MAX_RISE` (4 mm) is left off and the words say so. The winner locks the Print card's nonplanar angle.
- **Two caps from the P1S Step-back stairs (2026-12-24).** The Step-back limit test goes no higher than 20 levels (`STEP_MAX_LEVELS`): at 22 to 24 the toolhead's body reached the strips and its front cover came off. The cascade climbs no more than 10 layers at a time (`WAVE_BUILD_MAX_CLIMB` in the slicer, `CASCADE_MAX_CLIMB` on the Waves card): a phase at most 10 layers; with no phases, the floors plus Cascade Layers at most 10, the rest in their own turn. The Waves card's note says when a value is cut.
- **The Waves test slices from its own card (2026-12-23).** Its plan carries `direct`: every wave setting plus its own print settings (Layer height, Walls, Top layers, Bottom layers, Infill, Infill pattern - fields on the Waves card). `NSO_Print.card.setTestOverride({ ids, settings })` holds them and `readSettings()` lays them over the rows while one of the test's pieces is on the plate - not through `ROW_OF`, the rows or what they hold. The filament and the printer stay the card's. Top layers are exact (`topThick` 0). The rows are still filled as before, as a mirror. The "Printed so far" list, its ticks and Lock are not shown on the Waves card (`historyOff`).
- **Cascade, Cascade Layers, Phased Layers (the names since 2026-12-22).** `Build as it goes` is `Cascade`; `Build layers` is `Cascade Layers` and counts the layers AFTER the floors - with the cascade on the floors always go down with the wave, 0 is the floors only (it was: from the wave, 0 all); `Build phase` is `Phased Layers`, counted from the first layer over the wave. The config keys are unchanged (`wave_overhang_build_up`, `_build_layers`, `_build_phase`).
- **Wave walls, Wave wall speed (`wave_overhang_wall_loops`, 0 none; `wave_overhang_wall_speed`, mm/s, 0 the wave's; 2026-12-27).** The owner: "I want to try printing a wave, with a super slow wall at the end", then "a number of walls option". Walls round the wave layer itself, laid after the last front, the innermost first and the outer one at the edge, a wave spacing apart, each one stroke from the post round the free edges and back, with the wave's fan and acceleration; the wave's flow over the air, a layer's gap filled on the post. Every strand of the wave, on the post and over the air, ends on one line (2026-12-28: on the post they stopped 0.33 mm further in, and the wave stepped out at the ledge): with one wall at its middle, so their round ends are level with its face; with two or more 0.2 mm past the innermost's middle, inside the outer's. The ends lie under the innermost, and they are spaced a hair closer so the last lands about 0.3 mm from the wall's middle at the tip. (Until later on 2026-12-27 they stopped a quarter wall under its edge, as a floor's do, and missed it: 0.3 mm of clear gap in the owner's photos of both prints - a strand hung in the air ends some 0.17 mm short of its path.) Not laid with a cascade begun while the wave grows: nothing could get back down to the edge; the card says so. (With tied floors since 2026-12-28, below.) With `Head start` the whole `Reach` the order is wave, walls, cascade (the owner, 2026-12-27); the slicer checks that no strip is due before the last front, else no walls. The Waves card's only, and Stack edit's Wave group.
- **Floor walls last (`wave_overhang_floor_fill_first`, off; back on the Waves card 2026-12-27).** Each floor's fill from the post out, then its walls, the outer one last, begun on the post where the wave ended. Off: the walls first. The owner: "an inner/outer order lever so the walls can print first or last". A tied floor's wall is always last; a cascade lays both in strips.
- **A hollow wave (2026-12-27).** `Infill` 0 on the Waves card: the wave, its floors, and over them walls alone; `Top layers` 0 leaves it open. The post under the wave is printed solid (`wave_overhang_post_solid`) - empty, the wave's first lines were laid across a 5 mm hole - and `Bottom layers` does not count up from the wave.
- **Wave walls with floors tied on (2026-12-28).** The owner: "a tie as it grows option to work with wave/floor walls last ... a single wave band with a wall, or two wave bands with walls". The wave and its tied floors go down in one sweep, the nozzle then comes back down and lays the wave's walls, then each floor's own layer lays its walls from the inside out. For the nozzle (its flat tip is about 1 mm across) to get round a layer below them, the tied floors stop 0.85 mm or more clear of the innermost wave wall, and each floor up as far again from the walls under it; the strip is filled with walls: 3 on the first floor, 5 on the second, 7 on the third with one wave wall, one more each with two. How many floors are tied is, as before, how many from Floor 1 up are set to Wave lines. Floor perimeter and Floor walls do not change those walls. Off a corner or a round post with two floors or more tied, the post's own fill is laid close beside the second floor (straight lips have no such fill).
- **Bottom layers past the floors (2026-12-28).** `Bottom layers` counts up from the plate, and over the air from the wave: the wave, then the floors. Where those are fewer, the layers after them are solid too - 3 with the wave and one floor is one more - and laid in the `Pattern above the floors`, from the post out (the owner, on a diagonal sheet over one tied floor: "I'd like it to default to whatever is selected for pattern above floors if the bottom layers and wave/floor layers are less"). They were always the solid infill's rectilinear. Bottom layers no more than the wave and the floors: none. The card's note counts them. With `Infill` 0 there are none.
- **One top layer, laid once (2026-12-28).** With `Top layers` 1 the top lies straight on the sparse infill, and was laid twice at the same height: the bridge layer in its pattern, then a rectilinear top surface over it (the owner: "another layer of rectilinear sneaking in on the top layer"). Over a wave it is now the bridge layer alone, in the `Bridge layer pattern`, out to the walls. A plain part with one top layer had the same double; there it is the top surface alone.
- **A floor's walls start on the post (2026-12-27).** On the floor layers over a wave, not tied and not in a cascade, every wall begins at the point of it nearest where the wave ended, if that is on the post (after Wave walls it is the post's back corner), else nearest the post's middle (a disc's rim, never over its post: where the wave ended). The aligned seam took the tip's corner: the owner, "it jumps out into danger zone (tip of lip) to start the floor layer".
- **Phased Layers: phases that overlap.** (`wave_overhang_build_phase`; 0 is off; since 2026-12-25 - before, a phase waited for the one under it to reach the tip, and its walls were laid whole after its fill.) The cascade's layers are built N at a time, and the next phase starts at the post while the last still grows out: deep at the post, thin at the tip. The first phase goes down with the wave, every `Build step`. A later one follows as far behind as the toolhead needs: what stands more than the printer's climb (18 layers on the A1 mini, 10 on the P1S) over the nozzle is kept the profile's `extruder_clearance_max_radius` away from it (73 mm, 68 mm) - for a straight wave growing to the right, the pillar on the left, 30 mm on the A1 mini and 28 mm on the P1S: the toolhead's left is measured, about 26 mm and 19 mm - and the strips' curve more with a lily pad or sawtooth. Later phases go down in strips of about 10 mm (20 until 2026-12-26, the owner: "the second phase needs to follow closer so there's less of a thin plateau" - with the 30 mm, was 35, the shelf between two phases on the 150 mm band is about 11 mm, 14 at the most, was 19 and 28); when the wave is done they run on to the tip. Every layer's walls are laid with its fill, strip by strip: laid whole after an 18 layer phase, the nozzle ran beside a stack 3 mm over it. `Cascade Layers` must be more than one phase's for a second. The phases stop 3 mm under the profile's `extruder_clearance_height_to_rod`; over a part that goes on more than 20 mm behind the waves they are one climb. Two phases on the 150 mm band: `Build above` 6.6, `Cascade Layers` 33, `Phased Layers` 18, 3 floors. A lily pad cascade's ribs go 0.2 mm further into the walls than the infill's usual overlap (2026-12-26, the owner: the ribs' ends at the wall "somewhat happy and loose").
- **Straight-line top: the one switch for the built top.** Ticked (the default), the top layer of what is built with the waves is straight lines along the fronts, whatever the pattern; unticked, it keeps the pattern asked for. No other setting decides it - not `Build layers`, not a name in `Floor by floor`.
- **Floor by floor: a pattern for each floor.** One text field (`wave_overhang_floor_patterns`), first floor first: `wave, wave, hilbert`. `wave` is a floor tied to the wave in its sweep, strands along the fronts, while every floor under it is `wave` too; after another pattern it is straight lines along the fronts, untied. The other names are the Floor pattern list's (`hilbert`, `rectilinear`, `monotonic`, `concentric`, `chords`, `octagram`, `scales`, `herringbone`, `chevron`, `profile`). A number after `wave` is that tied floor's own speed, mm/s (`wave, wave 8, wave 12`); none is the waves' speed. With `Build above as it goes` the tied floors are laid with the wave and the build starts over them, so `wave, wave` with the build on is two tied floors and everything above in strips. The list is the count of floors and its leading waves the count tied: `Floor layers`, `Tie above` and `Floor pattern` are ignored while it holds anything. With `Build above as it goes`, each built layer takes its entry and the layers past the list the Floor pattern.
- **Back to the wave with a clean tip.** The last line of each stop, before the nozzle goes back down to the wave, is wiped 2 mm back along itself as it retracts, level at the line's own height. The strips' pieces otherwise take no wipe, and the nozzle lifted straight off the hot top with a thread on it (the owner watching, 2026-12-21: the glob "coming down ... from top line to wave", riding the nozzle along the new front and squeezed off at the turn, just inside the far edge).
- **And that return is short.** The top's lines of a stop alternate so that the last one ends on the side the wave goes on from: the way back down is the few mm to the tip, not a travel across the whole lip with the filament drawn back (the owner's 30 mm wide lip, 2026-12-21: 17 returns of 18 from the far side).
- **Up from the wave a bare step.** When the wave stops for the strips, the nozzle lifts straight up where the front ended, clear of the fronts just laid, steps back along the edge to the first strip a few mm behind and comes down at its start, with no retraction. It used to retract at the front's end, hop, and push the filament back on the lip's edge 4 mm behind, at every stop (the owner, 2026-12-21: "the hops dropping little turds along the wave"). Only a first strip within 6 mm; further back it retracts as before.
- **No lift 5 mm in from the edge.** A strip's wall pieces are laid before its fill only when they are within 3.5 mm of the nozzle, nearer than the 4 mm a step may cross unretracted. At 5 mm the fill was left 5 mm short of the far edge at every layer of every strip for a retraction and a hop to the wall there: on the owner's P1S 60 x 60 lip (2026-12-21) about 40 a layer in the solid layers under the top, in a row along each side edge ("tiny bumps of poor retraction, not quite covered up").
- **The top from the back outward.** In each strip the top surface's lines are laid from the one nearest the post outward, each beside the last. They used to go nearest the nozzle first, which was the strip's outer edge: the first line lay with nothing beside it and the last was squeezed between its own strip and the one before, a ridge along the top at every strip (the owner's 60 and 100 mm lips, 2026-12-21).
- **The last strips a layer at a time.** What is left to lay when the waves are done (the strips within the head start and the slope of the tip) goes on layer by layer across all of it, not strip by strip with every layer of a 1.6 mm strip laid straight onto the last. 2026-12-21, the P1S 30 mm lip: a line of pits across the top two thirds out, the top matte from there to the tip - where those strips begin; the top itself one pass at one temperature, speed and fan.
- **Round a corner, round a post.** The Waves test's **Shape** (2026-12-21): Straight, Round (a 12 mm round post, the band a disc Reach out all round), Outside corner (a 10 mm square post, the band Reach out on two sides and round the corner), Inside corner (an L-shaped post, the Reach-square notch filled); the other fields stay as typed when it changes, Width is the straight band's alone. Two things the straight band never met: how far the wave has grown is now its NEAREST point with no front still to come nearer (a front round an outside corner is 1.4 times as far out at its corner as along its sides - by the furthest point the strips were laid on air and the last fronts driven through them), and a hop over built strips goes straight up before it travels (up along the travel it climbed through what stood round the post).
- **Back to the wave on the last front.** Coming back from a strip, the nozzle comes down on the last front laid, 2 mm in from its end, the filament is pushed back there, and it steps out to the new front's start at 20 mm/s. 2026-12-21, the 60 x 60 lips: globs following the leading edge - what was pushed back standing still at the new front's start, out past the wave's edge over nothing, and what hung from the nozzle after the travel. On the sheet it is under the strips still to come; the nearest standing strip is a step back behind that front.
- The wave layer's block in the G-code holds all of it; the layers it emptied have no block. The print's last lift and the end routine
  clear the top of what was built (and of tied floors, which they did not before).

Code: `waveBuildUp` in `nso_slicer.js` (the cut and the order), `path.waveLift` / `item.build` in `nso-print-planner.js` (the heights, a
retraction at every change of height, hops over what is built). Guards: `print:slice` (the band replayed on a height map: every bead on
the layer under it, none beside a taller one), `print:calibrate-drive`.

## Waves: cap depth and cap speed (2026-12-19)

The owner, on the wave band built above: "The wave originally started right at the edge of the pillar ... I ended up just pushing it back
all the way to start at the back of the pillar, so it was bonded better to hold weight. Now that we're able to get a few floors laid cleanly..
I'd like to start pushing it back out towards the edge, in a way that makes sense to allow the print to speed up on the pillar portion of
the print but still keep it from breaking at that ledge."

Two Waves fields, and the Print card rows under Wave cap over the post (NSO keys, in `PART_KEYS`):

- **Cap depth** (`wave_overhang_cap_depth`, mm; 0 the whole post, as before): the cap is cut to the part of the post within that distance of
  the ledge (nso_slicer.js, WAVE CAP). The post behind it goes back into the wave layer's own region: walls and fill at the profile's speed,
  laid before the sweep, so the cap's strands start against solid, finished post. The tied floors cover the cap strip and the band only; on
  the floor layers the rest of the post prints as an ordinary layer too.
- **Cap speed** (`wave_overhang_cap_speed`, mm/s; 0 the wave's): the cap's rows ramp from this speed at the back row down to the wave speed
  at the ledge, in a straight line, and the floor beads tied over each row ride at that row's speed. The band itself stays at the wave speed.

Sliced (A1 mini PLA, the band 30 out, 2 floors, 4 mm/s): cap depth 2 and cap speed 20 - the post's back 4 mm laid as walls and sparse fill,
the cap from 2 mm behind the ledge at 20, 17, 14, 12, 9, 7, 4 mm/s, the band at 4; the test 6 minutes shorter on its 6 mm post (more on a
deeper pillar). The way to use it: step Cap depth down from the post's full depth a print at a time while the ledge holds, then raise Cap
speed while it still holds.

THE STRANDS' STARTS TIED AS IT GROWS (2026-12-28). With Wave walls and a tied floor, the floor's lines stopped about 1.1 mm short of the
wall, and V-shaped pinches ran along one edge. With ties on the fronts are all laid the same way, and the pinched edge is where they start: a
print turned 180 degrees on the plate took its pinches with it. On that side (both sides with two tied floors, whose fronts are laid to and fro), if it is a straight edge, the first tied floor now runs out to it,
the wave wall and that floor's inner walls stop at its corners, and only its outer wall runs along it. The other edges are as before.

THE CASCADE NEVER BREAKS OFF PART WAY ALONG A LINE (2026-12-29). A front slowed at its turns is several pieces end to end; a strip was
built between two of them, and the line was taken up again with a blob 2 mm in from the edge (the owner's print).

## A test prints what it says

The rule (2026-12-29): a test's labels are what its G-code does, or the card says why before the slice. `npm run print:calibrate-labels`
slices the tests in the real page with a foaming-TPU preset and reads every band and piece back. Not read by it: fuzzy skin, clarity,
ironing, waves, wave stair, step-back limit, nonplanar domes, torture.

- Small perimeters: the shares offered are those the filament's max flow lets print apart.
- Flow ratio, quick: around the filament's own ratio where that is under 0.90 or over 1.10.
- Temperature tower: no band under the filament's lowest.
- Wall speed: two bands or more past the reach are refused.

## Pick and Lock only: Narrow down and Widen removed (2026-12-30)

The owner: *"Not really feeling the whole narrow down/widen function too much. Almost would rather have input flexibility on all tests so we
can put exactly what needs to be on the plate for each test without any extras or bottlenecks"*; and on where rows such as 0.16, 0.38, 0.47
came from: *"both narrow down, and just having a set piece amount with an odd start stop"*. They kept *"pick a band"*.

- **Gone:** the Narrow down, Widen: down and Widen: up buttons on every test, `narrow()`, `widen()`, `ROUND_RULES`, and the line that said
  what the next round would be. Also gone with it: *"Every one passed: the middle ... tick it alone and Lock"*, a rule the tests' own
  reading texts contradicted.
- **Stays:** tick one band, Lock. A plate is what Start, Step and Stop say. A closer look is a second plate with a smaller Step typed in;
  the line under the ticks says so when more than one is ticked. `plan()` still takes a list of `values` (the locked value's own print, and
  any round saved before this).
- **Walls and infill grid** has Infill from, Infill step, Infill to: a column each Step, none past To (5 to 50 by 10 is 5, 15, 25, 35, 45).
  Blocks shrink to 18 mm to fit the columns asked for (a tab narrower than that is narrower than its numbers); columns that still do not
  fit are named in the panel.
- **Small perimeters** defaults sit on fives (they were reach - 5 steps: 6, 22, 38 ...).
- `print:calibrate-drive` runs to its end again (178): its filament list names the three Siraya TPU Air presets, and its small perimeters
  swatches are the ones the max flow reaches.

## One test a setting; the Flow section's order (2026-12-30)

The owner: *"Need to reorder the Flow section, so it's easier to flow through... 1 Flow ratio test. Get rid of the "full" version. The quick
is sufficient. New order goes: Flow ratio, First Layer, Top Surface, Max Flow, Elephant Foot."*

- The card's Flow section is Flow ratio (`qflow`), First layer flow, Top surface flow, Max flow, Elephant foot.
- `Flow ratio: full` (`flow`) is off the card (`RETIRED`). It stays in `TEST_BY_ID` as what `qflow` is built on: the plan, the lock's
  category (`flow`) and any record kept under it are unchanged, so a ratio locked with the old full test is still locked.
- The dial-in's flow ratio step is `qflow`.

## The Temp section's order; Cooling: full part rebuilt (2026-12-30)

The owner: *"same thing with Temp section.. 1 nozzle temp test. 1 cooling fan test. Order I think that makes sense.. Nozzle temp, Cooling:
First Layers, Cooling: Full Part, Bed Temp (optional)"*; and on the full-part test: *"What I've noticed tells the most, is how a bridge layer
goes down over sparse infill. I'd like to set up the tiles far enough apart so there's no fan mixing, and lay a few layers of sparse,
followed by a few layers of solid, on repeat. I'm thinking that alone will be the most telling for cooling you can get."*

- **Temp section:** Nozzle temperature (`qtemp`), Cooling: first layers (`firstfan`), Cooling: full part (`fan`), Bed temperature (optional)
  (`bed`). `Nozzle temperature: full tower` (`temp`) is `RETIRED` like the full flow ratio: `qtemp`'s Tower shape is still its plan.
  `Cooling fan: quick` (`qfan`) and the staircase are gone.
- **Cooling: full part** (`coolingStacks`): 25 mm tiles, one part fan each (`printOver.partFan`), Start / Step / Stop in %, and four boxes:
  Sparse layers (5), Solid layers (3), Repeats (3), Gap (30 mm). A tile is a solid group, then sparse and solid, Repeats times; the last
  group is its top. Tiles that do not fit the bed at the Gap are named in the panel. It locks `fanMax` as before (category `fan`).
- **Solid layers at intervals** is a part's own slicer option, set only by this test (no row on the card, like the step sweep's):
  `solidEvery` / `solidRun` (`nso_solid_every_layers`, `nso_solid_run_layers`; nso_slicer.js `o.solidEveryLayers`). Above the bottom shell,
  that many sparse layers, then that many solid, again and again. Each group's first layer lies on sparse infill, so the slicer prints it as
  the Bridge it is (`bridgeInner`), at the tile's own fan.
- **Read from the G-code** (`print:calibrate-labels`): every layer past the second at the tile's fan, bridges included, and the layers in
  the order the card says - solid, then (5 sparse, a bridge, 2 solid) three times.
- **The dial-in follows the card top to bottom:** temperature, first layers fan, cooling, flow ratio, first layer flow, top surface, max
  flow, pressure advance, retraction, waves - ten steps. The bed is optional and no longer one of them.

## An Overhangs section; Special below Reference (2026-12-30)

The owner: *"I want to make an Overhangs section to put waves in ... Thinking Just Waves and wave Stair move. Stick the Special section
below the new Reference Tests."* The card's sections, top to bottom: Temp, Flow, Pressure advance, Wall speed, Retraction, Overhangs (Waves,
Wave stair), Reference tests, Special tests (Step-back limit, Nonplanar domes, the two Ironing tests, Torture test, Clarity). The printer's
own overhang-limit and support Z-gap tests are still to be designed into Overhangs.

## One pressure advance test: Tower or Lines (2026-12-30)

The owner: *"1- Pressure Advance Test. Toggle option of tower or lines."* `pa` is titled Pressure advance and has a Shape box (Tower,
Lines). Lines is the plan of the test that was Pressure advance: lines (`paline`, now `RETIRED`: off the card, still in `TEST_BY_ID`), with
its own default range; changing the Shape puts that shape's own Start, Step and Stop in the boxes (`shapeResets`). Band is the tower's
alone. Both lock the same K, as they did; the reading text says they are read at different speeds and need not agree to the last digit.

## One retraction test: Pillars, Cones, Needles, Cluster (2026-12-30)

The owner: *"1- Retraction test. Put the pillars into the dropdown of the cones test so any version can be put on the plate from the one
test."* `retract` is titled Retraction and has a Shape box; the three cone layouts are the plan of the test that was Retraction: cones
(`retcone`, now `RETIRED`). One default range for every shape, the filament's own (PLA 0.2 to 1.6, PETG 0.4 to 1.8, TPU 0 to 0.7): the
cones' old default, 0.2 mm either side of the row's length, could show five bad lengths and lock one.

**A set a length (2026-12-31).** On the three cone shapes each length was a band of height, and the cone is slimmer the higher it goes:
strings near the tip were the tip or the length, no telling which. The owner: *"Proceed with the cone sets per length."* `coneSets` puts one
whole set on the plate for each length (`coneSet`: a 1 mm base, the cones 20 mm tall, a tab with the length), 4 mm apart, in as many columns
as the bed takes; sets that do not fit are named in the panel. Each set carries its length as the part's own (`printOver.retractLen`, in
`PART_KEYS`; app-print.js `objectRetractOf` -> the planner's `objectRetract`): every path retracts and primes at its own object's length, so
all the hops between a set's cones are at that set's, and the one hop that leaves a set for the next is at the next set's. No band row.
Pillars are banded up the height as before - they are the same width all the way up. `print:calibrate-labels` reads every hop inside each
set from the G-code: all at the set's length, none at 0 mm.

## The support distances: top Z, bottom Z, XY (2026-12-31)

The owner: *"For the Overhangs section, Need a test or tests to dial in Top Z distance, Bottom Z distance, and Support/object xy
distance"*; then: tree supports, free numbers, and *"make them 10mm above the shelf, as 5 is tight to pull with fingers if it's
snug/fused."*

- **Three tests in Overhangs**, one piece (`supportC`): a 2 mm slab, a wall at the back, a 20 x 15 mm shelf whose underside is 10 mm over
  the slab; a tree support under the shelf, standing on the slab, beside the wall. The slab reaches 8 mm past the shelf all round: with
  less, the tree goes round the slab's edge to the plate (measured), and there is no bottom distance to read.
- **A piece a value** (`supportPlan`): Start / Step / Stop, each piece's tab its value, the value the part's own (`printOver.supTopZ`,
  `supBottomZ` or `supXy`, in `PART_KEYS`). The other two distances are the Supports rows' for every piece. Defaults: top 0.1 to 0.4 by
  0.05, bottom the same, XY 0.2 to 0.8 by 0.1. Each locks its own Supports row.
- **Supports are on for these tests** (`plan.supports`; every other test still turns them off): rows Tree, May rest on the part, supports
  on their own layers, Exact gap, Z-overrides-XY off, the Supports card in Auto. Slice builds them (Calibrate's Slice waits for the build).
- **How a piece's value reaches its support:** app-print.js `supportDistancesFromHosts` gives each support object its host's
  `supportGapMm` / `supportBottomGapMm` / `supportXyMm` (nso_slicer.js `P.gapMm`, `P.botGapMm`, `P.xyMm`, merged in `columnRule`); the
  tree builder gets the part's own foot gap and keep-off (app-supports-card.js `ownOpts`: `flowKnobs.bottomGapMm`, `xyMm`, `keepMm`), and
  the build's signature carries them (`ownSig`).
- **The bottom distance did not print true** before this: the support's own layer grid was anchored at its tops only, so the first layer
  over the slab began wherever the grid fell (asked 0.2, printed 0.13; asked 0.15, printed 0.41). With Exact gap on, the grid now has an
  anchor the bottom distance over each face the support stands on (`P.footZ`, `supportGrid`), and the slicer's bottom rule is always
  handed over. A twig keeps the bottom distance too (`blockedTwig`). With Exact gap off nothing changes.
- **Free numbers:** top and bottom print to the dot with Exact gap and own layers on. XY is never rounded; the least it prints is 0.2 mm
  (0.05, 0.1 and 0.15 all printed 0.2), so the test's range starts there. Under 0.7 mm the tree's body is built right up to the wall
  (`keepMm` 0) and the slicer's distance cuts it; left at its usual 0.4 keep, a trunk asked for 0.2 stood 0.36 off.
- **Checked from the G-code** (`npm run print:calibrate-supports`, in the page): every piece's support top under its shelf, foot over its
  slab and nearest bead to its wall, against its tab - all three tests, seven pieces each, exact; the other two distances the same on
  every piece; every support landing on its part.

**The top Z piece has no slab, and no piece has a tab (2026-12-31).** The owner, with the plate cut at 2.2 mm: *"This is all we need for
the top Z test. A little too much plastic if we're not getting a 3 test in one model.. The labels can go right on top of the pieces."*
`supportC(text, style, noSlab)`: for `supTopZ` the wall and the shelf alone on the plate, the shelf's underside 10 mm up, its tree on the
plate (May rest on the part off). Every piece's value is raised on its shelf's top (`faceTagFlat`), the front tab gone. The bottom Z and
XY pieces keep their slab for now.

**The bottom Z piece trimmed (2026-12-31).** The owner, with the slab cut back to the shelf: *"Bottom Z just needs a little trimming of
the excess fat"*, and of the tree going round it: *"That's because of a rule that tells it to hit the slab first if it can."* The slab is
the shelf's own footprint and 3 mm in front (`supportC(text, style, 'bottom')`, `SUPC.lip`). On a slab that size the tree went partly to
the plate (the planner takes the plate's way down wherever it has one), so a part with its own bottom distance is planned the part first
(`flowKnobs.restFirst` -> nso_support_flow.js `o.restFirst`: no branch looks for the plate's own way down). Nothing else uses it.

**The XY piece is a pocket (2026-12-31).** The owner, with a box cut open at the front and underneath: *"for the xy distance, I'm thinking
a something like this would really find the sweet spot."* `supportC(text, style, 'xy')`: a 2 mm roof on three 3 mm walls 10 mm tall, 20 x
15 mm inside, open at the front and underneath, on the plate - the tree boxed in by a wall on three sides, so how it pulls out is the
reading. No slab on it (May rest on the part off); the wide slab is gone from every piece (`SUPC.margin` removed). Read from the G-code:
the support's nearest bead to the left, right and back walls, each the value on the piece, 0.2 to 0.8.

## Slice becomes Preview; Waves at the bottom of Overhangs (2026-12-31)

The owner: *"Would it be a problem to make the Slice button for each test, become a preview button once sliced? Then when/if an input
changes, it returns to the slice button option.. the card would stay exactly where it was left upon preview and return. Right now I'm
having to scroll down to bottom for preview, then back up to make alterations."*

- A test's Slice button says **Preview** while that test is the one on the plate (`C.plateTest`, set by Put on plate), the slice is fresh
  (`NSO_Print.card.fresh()`), nothing is building, and the test's own boxes are as they were when it was put on (`inputSig`). Pressed
  then, it presses the card's own Preview (`#btn-sup-slice`): G-scope opens, nothing is sliced.
- It is **Slice** again when a box of the test changes, a Print card row or the plate changes, or another test goes on the plate
  (`syncSliceButtons`, looked at twice a second in Calibrate). A box put back to its value is Preview again.
- Slice still slices the plate as it stands: a changed box reaches the plate with Put on plate, as before.
- Overhangs' order: Wave stair, the three Support tests, Waves (*"place the waves test at the bottom of the overhangs section"*).

**Slice is off while the piece is behind its boxes (2026-12-31).** The owner: *"when making alterations to inputs after a slice/preview..
the slice button needs to be disabled/greyed until put on plate is used. we can add a small redline noting the need to update piece on
plate before slice."* For the test on the plate, a box that differs from when it was put on (`boxesAhead`) greys its Slice button and shows
a red line under it - "A box changed: Put on plate to update the piece before slicing." Put on plate (or the box put back) clears both.
Tests that are not on the plate are untouched.

**Put on plate never changes a test's own boxes (2026-12-31).** The owner, the nozzle temperature test greyed with its red line after one
press: *"Ooops.. Clicked put on plate once, and that is all."* Reproduced: a box holding a value the card never saw typed (a browser puts
a form's values back after a reload - Stop at 265) built the plate, and the card then refilled the "untyped" box with its default (250):
the box and the plate disagreed, so Slice greyed. `putOnPlate` now keeps the boxes as they were when the plate was built (`keepBoxes`:
a box the card changed during the put is put back and marked typed), and takes the Slice button's signature after that.

**The wait shown at the test (2026-12-31).** The owner, the card's sweeping bar ringed at its foot: *"Can we add one of these little status
waves where the redline goes, just below put on plate/slice. After hitting slice there can be a long delay until preview button shows
up."* While the plate's supports build or it slices, the test on the plate carries the card's own bar (`.sup-progress.is-indeterminate`)
and its stage line ("Slicing 1 object - 4 s", copied from `#slice-stage`) under its two buttons (`syncWait`, `#cal-<id>-wait`). Gone when
the slice is done and the button says Preview. The card's own bar at the foot is unchanged.

## Z offset and Shrinkage (2026-12-31)

The owner: *"I'd like to add a few more quality tests. Z-Offset test (40mm flat disc). Shrinkage test (20mmX40mmX10mm piece) 2-10mmX20mmX10mm
tall pillars connected as the base, and by a wave band at the top."* Then: *"New rows. Your proposed location in flow is good. Shrinkage
will be measured by calipers, and noted for shrinkage compensation when needed. If you can do a set of discs each with their own z offset,
that'd be great as well. I wasn't sure if it could be done or needed to be a g-code command for the whole plate. Groups always preferred."*

**Two new Print card rows** (beside Elephant foot):

- **Z offset** (`slice-set-z-offset`, `zOffset`, `nso_z_offset`; mm, -0.5 to 0.5, 0 none): every Z the print's body moves to is written that
  much higher (+) or lower (-). No printer command: the heights themselves (nso-print-planner.js `zLine`, in the writer's `put`); the start
  and end blocks, the layer comments and the clock are as without it. A part can have its own (`PART_KEYS`, `objectZOffsetOf` ->
  `opts.objectZOffset`): going to a part with another offset the head travels at the higher of the two and is set to the part's own height
  only there, before its first plastic, with a `; NSO Z offset: ...` comment. Never under 0.02 mm.
- **Shrinkage** (`slice-set-shrink`, `shrink`, `nso_xy_shrinkage`; %, 90 to 110, 100 none): what a length comes out at, as Studio's
  filament Shrinkage reads. Every part is grown by 100 / it in X and Y about its own middle before slicing (`shrinkScale` in `build`; its
  supports and brim about their part's middle). Z is not touched.

**Z offset test** (`zoff`, top of Flow): 40 mm discs one first layer thick, a tab in front with the value raised on it, each with its own
`printOver.zOffset`. -0.08 to +0.08 by 0.02 to begin with; Start, Step and Stop as every test. As many as the plate holds (nine on the A1
mini, twenty on the P1S), the rest named as not on the plate. Never lower than the first layer less 0.06 mm. Tick one, Lock: the Z offset
row.

**Shrinkage test** (`shrink`, end of Flow): one piece 40 x 20 x 10 mm - two pillars 10 x 20 mm standing 20 mm apart, a 1 mm strip along
the bottom, a 2 mm band across the top laid as waves (the rows Wave overhangs and Waves on bridges on). Printed at Shrinkage 100 whatever
the row holds, so the reading is the filament's own. **Measured, not ticked** (`measure`): two boxes under it, Measured length (drawn 40)
and Measured width (drawn 20); the line under them says what they come to (both together; one alone if only one is filled), and Lock puts
it in the Shrinkage row. The two boxes are readings, not the piece's boxes: typing in them does not grey Slice.

Checked by `npm run print:calibrate-quality` (tools/nso_calibrate_quality_check.mjs): in the real page, every line of each disc at its
layer's height plus the offset on its tab; the row at 0.05 moves a whole print and leaves the start and end blocks alone; the piece 40 x 20
over its walls and 10 tall, its band's first layer waves; the row at 99 grows it to 40.40 x 20.20; the boxes and Lock.

**The arrows step by the test's own step (2027-01-01).** The owner: *"when clicking up on the start input boxes, it jumps from .1 where it
starts to 1 with a single uptick."* The Start, Step and Stop boxes were `step="any"`, which a browser's arrows take as 1. Each test's boxes
now carry its own `step` (set when the card starts): the support tests 0.05 mm, elephant foot and Z offset 0.01, temperatures 5. Any value
can still be typed.

**The top Z piece half as wide (2027-01-01).** The owner, the plate at 1 h 11 on the A1 mini in PETG: *"takes kind of long to print.
thinking the test can be chopped down a bit further.. Enough to hold the labels. 10mm could probably work instead of 20."* The top Z
piece is 10 mm wide (`SUPC.wTop`; the bottom Z piece and the XY pocket keep 20), its value on top without the leading 0 (.15 is 0.15 mm)
so it still reads at about 8 x 4.4 mm. Seven pieces on the default profile: 43 min and 8.5 g, from 1 h 00 and 15.5 g.
Its shelf's underside is laid as the slicer lays any underside over supports: Bridge lines and overhang walls (nso_slicer.js).

**The undersides over supports laid straight (2027-01-01).** The owner, the top Z pieces beside a wave: *"the lines are also slightly
angled as opposed to just straight to the piece"*, then *"Straighten the lines."* The angle was the column rule's 3.6 degrees (Studio
02.09's bridge over supports). A fifth Interface angle on the Supports card, **Straight 0°** (`supportInterfaceAngle: 'straight'`,
nso_slicer.js): a part's bridge over its supports along X, the support's top layer square to it, a quarter turn a layer down. The three
support tests set it (`rows.ifaceAngle`, put back after the test as every test row); the card's own default is still 3.6° (Studio 2.9).
Checked in `print:calibrate-supports`: the shelf's first layer's bridge lines 0.00 degrees off X on all three tests, the distances as before.

## Bridge flow (2027-01-01)

The owner, the support tests' undersides rough and ropey beside a wave: *"What do you think about building a bridge flow test? Thinking 9
square perimiters with 40mm openings. Each piece steps .1 increments in bridge flow. Looking for the most uniform joined lines on the
underside."* Then: *"1. We can do 30x30's 2. Looking like we're going to need to go above 1 for the results I'm seeing on other tests and
bambu docs. Maybe keep .5 as the floor, and bump the cap up to 1.75 3. 5mm height is good. 4. Speed 10mm/s"*.

- **The test** (`bridgeflow`, Overhangs, above Waves): frames 36 mm square - 3 mm walls 5 mm tall round a 30 mm opening, a 1 mm roof
  bridged across it, the value raised on top (`bridgeFrame`, `BRIDGEF`). 0.8 to 1.6 by 0.1 to begin with (nine, what an A1 mini holds);
  Start, Step and Stop free, held to 0.5 ... 1.75. No supports.
- **Each frame its own bridge flow**: `printOver.bridgeFlow` (`PART_KEYS`) -> `objectBridgeFlowOf` -> the planner's `opts.objectBridgeFlow`
  (`beadOf`'s `ownBridgeFlow`): that part's Bridge lines alone.
- **10 mm/s**: the test puts the Bridge speed row to 10 for its print (`rows.bridgeSpeed`), put back after as every test row. Lock writes
  the flow alone, to the Bridge flow row.
- **The Bridge flow row** now takes 0.5 to 1.75 (was to 1.5).

Checked in `npm run print:calibrate-quality`: each frame's bridge lines over its opening carry its own flow's plastic (0.8 ... 1.6 of the
1.0 frame's to three places), every one at F600; Lock puts the ticked value in the row.

## Cooling tiles, a tile at a time (2027-01-01)

The owner: *"I'd like to reorder the cooling test, so it stays on each piece longer. It's currently printing a single layer of sparse,
which goes down really fast, and jumping to the next piece ... the fan doesn't stay on the piece for long enough before jumping ... each
piece should get it's full sparse print layers before switching to the next one."* Then: *"these things could probably print one tile at
a time, as long as the order is front of plate rows to back. It's the back end of the hotend that had the step back marking around layer
10 if I recall. Everything else was 20 layers safe on the mini, so we marked 18 for the cascade cap."*

- **The order** (`nso-print-planner.js` `visitRuns`, `opts.visitLayers`): the first layers (the filament's fan-off layers) a layer at a
  time across the plate as before; from there a tile at a time, 18 layers a visit (`COOL.visit`), the front row first and left to right
  in each row; then the next 18 the same way. No tile stands more than 17 layers over the layer being laid, and never a taller one behind
  the nozzle.
- **Who asks**: each tile's `printOver.visitLayers` (`PART_KEYS`) -> `visitLayersOf` - only when every part on the plate asks, and the
  plate has no supports, one filament, no vase.
- **In the file** each visit's layer is a layer of its own (a 27-layer plate of four tiles: 2 + 4 x 25 = 102 layers; heights go up and
  come back down). Going to a lower tile the head lifts clear of the one it leaves, crosses, then comes down (`plane.visitFrom`,
  `st.builtZ`).
- **The fan** changes on the way to the next tile, with the stop off the tiles as before - now once a visit, not once a layer.
- **The slowdown**: a layer is one tile now, so the filament's minimum layer time slows a tile's layers where four tiles to a layer did
  not (PLA Basic, A1 mini: sparse infill about 90 mm/s).

Checked in `npm run print:calibrate-quality` (order, every layer laid once, heights, the crossings) and `tools/nso_calibrate_test.js`
(fans and stops).

**2027-01-02, the cap to 2**: the owner's PLA frames, *"1.7 was the first good bridge flow test on pla.. might need to extend the limit up a touch to cover the high end"* - the Bridge flow row and the test's values now run 0.5 to 2 (were to 1.75).
