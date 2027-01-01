/*
 * NSO in-house slicer - real layer-by-layer slicing, for reverse-engineering
 * and internal iteration.
 * ----------------------------------------------------------------------------
 *
 * READ docs/SLICER.md FIRST. It carries the library audit (Task 1), the
 * measurement every rule below is taken from, and the validation against real
 * Bambu Studio slices - agreement AND disagreement.
 *
 * A genuine slicer whose layers, walls, infill and overhang calls can be read
 * line by line in G-scope, and measured against a real slice.
 *
 * THE PIPELINE, and who does each step
 *
 *   1. layers     slicePlanes()     - print_z / slice_z per layer, the
 *                                     classic scheme (slice at mid-layer).
 *   2. sections   sliceMesh()       - EXACT triangle/plane intersection, in
 *                                     this file. Segments are chained by the
 *                                     mesh EDGE they cross, not by float
 *                                     proximity, so a closed mesh yields
 *                                     closed loops with no tolerance at all;
 *                                     orientation comes from each triangle's
 *                                     winding. A mesh that is not closed is
 *                                     still sliced: its open chains are joined
 *                                     end to end within `gapCloseMm` and the
 *                                     count is reported, never hidden.
 *   3. regions    Clipper2          - the loops are filled with the Positive
 *                                     rule and every offset / union /
 *                                     difference / intersection after that is
 *                                     Clipper2 (Boost licence), reached
 *                                     through the manifold-3d build this repo
 *                                     already vendors (vendor/manifold/,
 *                                     Apache-2.0), as `wasm.CrossSection`.
 *   4. walls      perimeters()      - offset inward by MEASURED line widths.
 *   4b. thin      thinWalls()       - Detect thin wall: a piece under 1.05 x
 *                                     the bead is ONE pass down its medial
 *                                     centreline (medialPaths), at the bead's
 *                                     width; the rest gets its walls as ever.
 *   4c. arachne   arachneWalls()    - wallGenerator 'arachne': thin parts get
 *                                     walls fitted to their thickness, beads
 *                                     of variable count and width.
 *   5. shells     classify()        - top / bottom solid layers by region
 *                                     booleans against the layers above and
 *                                     below; bridges; sparse interior.
 *   6. infill     scanFill() +      - genuine scanline clipping of a line
 *                 connect()           family against the region, then a
 *                                     zig-zag connection along the boundary.
 *                                     'grid' is two families per layer,
 *                                     'zigzag' / 'lines' one family alternating.
 *   7. overhang   overhangs()       - per-layer geometry: this layer's section
 *                                     minus the layer below grown by the
 *                                     printable step h / tan(threshold). It
 *                                     shares nothing with
 *                                     NSO_SupportAim.detectOverhangs (facet
 *                                     normals + a downward ray), which is the
 *                                     point: the two can be compared.
 *   7b. supports  typeSupports()    - an object passed with role 'support' is
 *                                     printed as support, the way Bambu prints
 *                                     its own: every line of it is Support,
 *                                     Support transition or Support interface,
 *                                     never a wall or infill. Which layer is
 *                                     which is read off the geometry: where its
 *                                     top lies within gap + one layer under the
 *                                     host's underside, its top 2 layers are the
 *                                     interface and the 2 below the transition.
 *                                     The host's overhang regions are credited
 *                                     with what those tops cover.
 *   8. G-code     toGcode()         - Bambu-style tags (; CHANGE_LAYER,
 *                                     ; Z_HEIGHT, ; LAYER_HEIGHT, ; FEATURE),
 *                                     E from the stadium flow model that
 *                                     nso-gcode-lines.js inverts, so the
 *                                     result goes through parseGcode() and into
 *                                     G-scope exactly as an imported
 *                                     .gcode.3mf does.
 *
 * FRAME. Soups are the app's raw convention: 9 floats per triangle, Z up,
 * millimetres. Objects are dropped onto the plate together (one shift, their
 * relative placement kept) unless `dropToPlate: false`.
 *
 * OBJECTS. { name, soup, gapCloseMm?, role?, key?, hostKey?, detectThinWall? }. role is 'part'
 * (the default) or 'support'; a support names the part it holds by that
 * part's key (hostKey). With no support among them the slice is exactly what
 * it was before roles existed. detectThinWall (Detect thin wall, classic
 * walls) defaults to on for a support - every NSO support carries
 * detect_thin_wall = 1 - and to opts.detectThinWall (off) for a part.
 *
 * API
 *   CONSTANTS                          the measured defaults, each with its source
 *   defaultsFor(nozzleMm, opts)        -> full options for a nozzle
 *   slicePlanes(zMin, zMax, opts)      -> [{ index, printZ, sliceZ, h }]
 *   sliceMesh(soup, planes, opts)      -> per-plane { loops, openChains, ... } (pure JS)
 *   geometry(wasm)                     -> the Clipper2 adapter (arena-managed)
 *   sliceObjects(objects, opts, wasm)  -> { ok, reason, layers, objects, overhang, gcode, report }
 *   run(objects, opts)                 -> Promise of the same, loading the kernel itself
 *   toGcode(result, opts)              -> string
 *   scanFill(polys, angleRad, spacing, phase) -> segments (pure JS)
 *   thinWalls(g, region, opts)         -> the thin pieces' centre passes, or null (Detect thin wall)
 *   medialPaths(polys, w, restPolys)   -> a thin piece's centreline as paths (pure JS)
 *   arachneWalls(g, region, h, opts, above) -> perimeters()' shape plus the variable middle beads (Arachne)
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NSO_Slicer = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  // ===========================================================================
  // Task 6 - the measured constants, each cited to where it was measured.
  // ===========================================================================
  //
  // Nothing here is a generic slicer default. A value is either measured off a
  // real file in this repo (and re-measured by a check on every run), or it is
  // a figure this repo already locked in and cites. `source` says which.

  var LINE_RATIO = 1.05;

  var CONSTANTS = {
    // --- line widths ---------------------------------------------------------
    wallWidth: {
      ratio: LINE_RATIO,
      at04: 0.42, at06: 0.63,
      source: 'nso_thickness.js floorFor(): one extrusion line = 1.05 x nozzle - ' +
              '0.42 mm at a 0.4 nozzle, 0.63 mm at 0.6 (tools/nso_wall_thickness_test.js pins both; ' +
              'docs/WALL-THICKNESS.md, docs/SKIN-CROSSHATCH-PITCH.md)'
    },
    // What real Bambu Studio set and printed at the 0.6 nozzle, for comparison.
    bambuLine06: {
      settingMm: 0.62, recoveredMm: 0.609,
      source: 'fixtures/3mf/tabletop.gcode.3mf and supportwithinsupport.gcode.3mf, the user\'s ' +
              'own Bambu slices: line_width = 0.62 in the config block; 0.609 mm is the width ' +
              'recovered from each wall move\'s own E (nso-gcode-lines.js widthFromExtrusion). ' +
              'tools/nso_slicer_bambu_check.js re-measures both'
    },
    // --- the classic perimeter / infill geometry, measured on a real slice ---
    // All four were measured on supportwithinsupport.gcode.3mf's lower block,
    // whose 30.000 x 30.000 mm footprint is known independently of the
    // toolpath (Metadata/plate_1.json bbox_objects). docs/SLICER.md, section 3.
    perimeterRule: {
      outerInsetIsHalfWidth: true,        // measured 0.3096 mm at w 0.62 (w/2 = 0.310)
      spacingIsStadium: true,             // measured 0.556 mm = w - h(1 - pi/4) = 0.5556
      infillInsetOfSpacing: 0.85,         // measured 0.472 mm = 0.85 x 0.5556 (infill_wall_overlap 15%)
      gridSpacingPerFamily: '2 x spacing / density',   // measured 7.408 mm at 15 %
      source: 'fixtures/3mf/supportwithinsupport.gcode.3mf, layers 1-22 (docs/SLICER.md section 3)'
    },
    // --- support: when a layer needs holding up ------------------------------
    supportThresholdDeg: {
      bambu: 30, nsoAim: 45,
      source: 'support_threshold_angle = 30 in both real Bambu slices\' config blocks; 45 is ' +
              'NSO_SupportAim.ANGLE_DEFAULT_DEG, which that file itself marks "stated, not measured"'
    },
    // --- the tree's own measured taper law -----------------------------------
    treeTaper: {
      tipDiameterMm: 2, angleDeg: 5,
      measured: { interceptMm: 1.97, slope: 0.172, r2: 0.988, slices: 1824, rmsMm: 0.085 },
      baseFlareMm: 1.35,
      source: 'docs/SUPPORT-TREE-SHAPE.md Finding 1, re-derived by npm run tree:shape from ' +
              'fixtures/3mf/tabletop.gcode.3mf: eqD = 1.97 + 0.172 x depth below the interface ' +
              '(r2 0.988); built as d = 2 + 2 tan 5 deg x depth (nso_support_tree.js TIP_DIAMETER_MM, ' +
              'DIAMETER_ANGLE_DEG)'
    },
    treeWall: {
      lines: 1, fromDiameterMm: 2.2,
      source: 'docs/SUPPORT-TREE-SHAPE.md Finding 2: every tree slice 2.2 mm and wider is a tube ' +
              'with ONE support line of wall (0.62 mm median against a 0.61 mm line)'
    },
    // --- where the support meets the piece -----------------------------------
    supportGap: {
      designMm: 0.18, measuredMm: 0.182,
      source: 'nso_support_interface.js GAP_MM (Seat (support) -0.18); 0.1820 mm is the tape ' +
              'artifact\'s closest approach, measured three ways from the 3MF\'s own vertices ' +
              '(commit 131c524, tools/nso_tri_distance.js). At 0.2 mm layers it leaves one empty ' +
              'layer between interface and piece'
    },
    interfaceStrand: {
      nso: { widthMm: 0.42, pitchMm: 1.2, layers: 2 },
      bambuMeasured: { widthMm: 0.61, pitchMm: 1.09, layers: 2 },
      source: 'NSO: nso_support_interface.js / nso_crosshatch.js (0.42 mm lines at 1.2 mm, one ' +
              'direction per layer, two layers). Bambu: tabletop.gcode.3mf support interface, ' +
              'strand 0.61 mm (tools/gcode-test/gcode-zfilter-check.js) at a 1.09 mm pitch ' +
              '(docs/SUPPORT-TREE.md section 1, npm run tree:reference)'
    },
    // --- a support object's own layers, read off its geometry ---------------
    supportSheet: {
      interfaceLayers: 2, transitionLayers: 2, closeMm: 0.5, stairLayers: 1, stairRunMm: 2, stairCoverShare: 0.9,
      source: 'nso_support_interface.js sheet(): SHEET_ROLES transition, transition, interface, ' +
              'interface - two one-direction transition layers under two interface layers, open ' +
              'lines at 0.84 mm (0.40 line + 0.44 channel since supports-print-1). closeMm is STATED, not measured: a ' +
              'closing that shuts channels up to 1.0 mm, so a sheet layer of lines reads as the ' +
              'footprint it holds (finish()\'s 1.2 mm patches leave 0.78 mm)'
    },
    // --- thin walls: Classic walls with Detect thin wall on -----------------
    thinWall: {
      ratio: 1.05, minMm: 0.13, supportsOn: true,
      source: 'ratio STATED, not measured: an island is a thin wall when nothing of it but corner / ' +
              'junction specks survives shrinking by half of 1.05 x the bead (0.441 mm at 0.42) - so NSO\'s ' +
              '0.40 sheet (0.95 bead, printed in one pass by Bambu Studio, classic walls + Detect thin wall, ' +
              'the owner\'s breakaway print 2026-10-20) and its 0.43 one are both one centre pass, and a wall ' +
              'of 1.05 bead or more keeps its loops. Drawn at the bead\'s own width: Bambu\'s thin wall measured ' +
              'E/mm 0.0307 = its outer wall\'s. minMm STATED: classic walls with thin walls on print a wall from ' +
              '0.13 mm up as one pass (PR #256\'s reading of Bambu Studio\'s behaviour); narrower is nothing. supportsOn: every NSO support object carries detect_thin_wall = 1 ' +
              '(nso_support_interface.js SHEET.slicerSettings), so a support is sliced with it on'
    },
    // --- a support is hollow: the export's own overrides ---------------------
    supportWalls: {
      loops: 1, sparseDensity: 0, topShellLayers: 0, bottomShellLayers: 1,
      source: 'the two overrides every NSO support object carries in the Bambu project export (nso_support_interface.js SHEET.slicerSettings: ' +
              'wall_loops = 1, sparse_infill_density = 0%; docs/handoff/supports-no-infill.md) - a support is sliced with them on, as thinWall.supportsOn. Its shells: none on top (a ' +
              'trunk that narrows going up has a hair-thin top ring on every layer, which this slicer fills and Bambu does not: the trunk read as filled) and the first layer ' +
              'solid underneath (the pad), the one layer under a branch that leans out a bridge; no sparse island or narrow strip is printed solid (a trunk is a wall round a ' +
              'hollow, whatever its size)'
    },
    // --- the flow model, shared with the importer ----------------------------
    flow: {
      filamentDiameterMm: 1.75,
      source: 'stadium cross-section A = h(w - h) + pi h^2 / 4, the exact model ' +
              'nso-gcode-lines.js inverts to read a width back out of E'
    }
  };

  // The Bambu settings of the two real slices this repo holds, for the
  // settings a real print profile carries that the constants above do not.
  // Every value is copied from their config blocks (both files agree).
  var BAMBU_PROFILE_06 = {
    nozzleMm: 0.6, layerMm: 0.3, firstLayerMm: 0.3, lineWidthMm: 0.62,
    wallLoops: 2, topShellLayers: 3, bottomShellLayers: 3, topShellThicknessMm: 0.8,
    sparseDensity: 0.15, sparsePattern: 'grid', solidPattern: 'zigzag', infillDirectionDeg: 45,
    infillWallOverlap: 0.15, sliceClosingRadiusMm: 0.049, resolutionMm: 0.012, supportThresholdDeg: 30,
    onlyOneWallTop: true, minSparseAreaMm2: 15, detectThinWall: false
  };

  /** A pattern by the name Bambu Studio's list gives it: this slicer's zigzag is its Rectilinear. */
  function patternLabel(p) { return p === 'zigzag' ? 'rectilinear' : p === 'archimedeanchords' ? 'archimedean chords' : p === 'hilbertcurve' ? 'hilbert curve' : p === 'octagramspiral' ? 'octagram spiral' : p === '3dhoneycomb' ? '3D honeycomb' : p === 'adaptivecubic' ? 'adaptive cubic' : p === 'wavescales' ? 'wave scales' : p; }

  function wallWidthFor(nozzle) {
    var d = (typeof nozzle === 'number' && nozzle > 0) ? nozzle : 0.4;
    return Math.round(d * LINE_RATIO * 1e6) / 1e6;
  }

  /** Line spacing of a stadium bead: w - h (1 - pi/4). Measured, see CONSTANTS. */
  function spacingOf(w, h) { return w - h * (1 - Math.PI / 4); }

  /** Cross-section area of a stadium bead - nso-gcode-lines.js areaFromWidth. */
  function beadArea(w, h) { return h * (w - h) + Math.PI * h * h / 4; }

  /**
   * Full options for a nozzle. Walls and infill take the repo's measured line
   * width for that nozzle (0.42 / 0.63); everything else defaults to the
   * settings of the real Bambu profile above, so a comparison against a real
   * slice is like for like. Any field can be overridden.
   */
  function defaultsFor(nozzleMm, over) {
    var n = (typeof nozzleMm === 'number' && nozzleMm > 0) ? nozzleMm : 0.4;
    var w = wallWidthFor(n);
    var o = {
      nozzleMm: n,
      layerMm: Math.round(n * 0.5 * 1e6) / 1e6,
      firstLayerMm: null,                  // null -> layerMm
      outerWallWidthMm: w,
      innerWallWidthMm: w,
      infillWidthMm: w,
      supportWidthMm: null,                // a support's plate (its interface and transition lines): support_line_width; null -> the infill's
      topWidthMm: null,                    // the top surface's line (top_surface_line_width); null -> the infill's
      solidWidthMm: null,                  // the internal solid infill's line (internal_solid_infill_line_width); null -> the infill's
      firstLayerWidthMm: null,             // layer 0's walls (initial_layer_line_width, 0.5 in Bambu's profiles); null -> as any layer
      firstLayerInfillWidthMm: null,       // layer 0's fill (initial_layer_infill_line_width); null -> as any layer
      topDensity: 1,                       // top_surface_density: the top's lines spacing / density apart
      gridOriginMm: null,                  // [x, y]: where the G-code's origin is in the slicer's frame (a monotonic line fill's grid); null -> [0, 0]
      bottomDensity: 1,                    // bottom_surface_density
      wallLoops: BAMBU_PROFILE_06.wallLoops,
      topShellLayers: BAMBU_PROFILE_06.topShellLayers,
      bottomShellLayers: BAMBU_PROFILE_06.bottomShellLayers,
      topShellThicknessMm: BAMBU_PROFILE_06.topShellThicknessMm,
      bottomShellThicknessMm: 0,
      sparseDensity: BAMBU_PROFILE_06.sparseDensity,
      sparsePattern: BAMBU_PROFILE_06.sparsePattern,   // 'grid' | 'zigzag' (Bambu's Rectilinear; 'rectilinear' is taken for it) | 'alignedrectilinear' (every layer one way) | 'lines' | 'concentric' | 'archimedeanchords' | '3dhoneycomb' | 'gyroid' | 'cubic' | 'adaptivecubic' | 'honeycomb' | 'lightning'
      solidPattern: BAMBU_PROFILE_06.solidPattern,     // 'zigzag' | 'monotonic' | 'monotonicline' | 'lines' | 'concentric' | 'archimedeanchords' | 'hilbertcurve' | 'octagramspiral' | 'wavescales' | 'herringbone' | 'chevron' (motifFill): the internal solid infill, and the surfaces unless they say
      topPattern: null,                    // the top surface's own pattern ('concentric'); null -> solidPattern
      bottomPattern: null,                 // the first layer's own pattern ('concentric'); null -> solidPattern
      infillDirectionDeg: BAMBU_PROFILE_06.infillDirectionDeg,
      infillWallOverlap: BAMBU_PROFILE_06.infillWallOverlap,
      sliceClosingRadiusMm: BAMBU_PROFILE_06.sliceClosingRadiusMm,
      resolutionMm: BAMBU_PROFILE_06.resolutionMm,
      supportThresholdDeg: CONSTANTS.supportThresholdDeg.bambu,
      overhangMinAreaMm2: null,            // null -> one line width squared
      overhangEdgeFrac: 1,                 // a wall is Overhang wall when this share of its width hangs past the layer below: 1, the whole line (Bambu's: the six support heads' overhang length 44 / 41 / 103 / 83 mm against its 44 / 40 / 95 / 84); 0.5 is its centre, the rule before; null the same
      overhangSubMm: 0.2,                  // a wall edge is judged along its length at this step, not at its midpoint alone: a corner's ledge a few tenths of a mm long is an overhang wall (Bambu's, measured on the six support heads); 0/null: the midpoint only
      onlyOneWallTop: BAMBU_PROFILE_06.onlyOneWallTop,
      topWallMergeMm: null,                // null -> 2 x outer wall width (measured fit)
      topWallKeepMm: null,                 // null -> merge + 0.985 x (w / 0.62) (measured fit)
      narrowSparseMm: null,                // null -> 1.7 x infill spacing (bracketed by two real slices)
      minSparseAreaMm2: BAMBU_PROFILE_06.minSparseAreaMm2,
      sparseAnchorMaxMm: 20,
      sparseWallRuns: false,               // the grid's line ends joined along the walls, every pocket against a wall closed (anchorAlongOutline): NSO's prints (app-print.js slicerOptions); off, Studio's own joins (connect)
      // Detect thin wall (classic walls): an island under the thin width is
      // printed as one centre pass. Off, as in both real profiles
      // (detect_thin_wall = 0); a support object is sliced with it on
      // (CONSTANTS.thinWall.supportsOn), and an object can say either way.
      detectThinWall: BAMBU_PROFILE_06.detectThinWall,
      // The wall generator (Bambu's wall_generator): 'classic', or 'arachne' - variable-width walls fitted to the part's thickness
      // (arachneWalls). Classic unless asked, as both real profiles. The six Arachne levers are Studio's, with its defaults; the four
      // given as a fraction are of the nozzle's diameter, as Studio's percentages are.
      wallGenerator: 'classic',
      gapFill: true,                       // Studio's Gap infill: a strip no wall loop or infill covers is one centreline as wide as its room (perimeters / gapPaths); false: left empty, as before 2026-11-20
      wallTransitionAngleDeg: 10,          // wall_transition_angle: a wedge opening wider than this gets no middle bead
      wallTransitionFilterMargin: 0.25,    // wall_transition_filter_deviation: a bead's width changes only when the room moves more than this
      wallTransitionLength: 1,             // wall_transition_length: the length a bead's width follows the room over
      wallDistributionCount: 1,            // wall_distribution_count: the innermost walls a side that share the variation
      minBeadWidth: 0.85,                  // min_bead_width: a narrower bead is printed this wide
      minFeatureSize: 0.25,                // min_feature_size: a thinner feature is not printed
      thinWallMm: null,                    // null -> CONSTANTS.thinWall.ratio x outer wall width
      // An open section chain (a hole in the mesh) is closed by a straight
      // chord when its ends are this close; wider, it is dropped and counted.
      // STATED, not measured - a robustness choice for damaged input.
      gapCloseMm: 2,
      // A support object (role 'support') holds its host where its top lies
      // within this gap + one layer under the host's underside.
      supportGapMm: CONSTANTS.supportGap.designMm,
      // A brim round a part's first layer (Bambu's brim_type / brim_width /
      // brim_object_gap: auto_brim, 5, 0.1 in the A1 mini and P1S profiles).
      // 'none' | 'auto' | 'outer'. Auto brims a part that is tall for its foot
      // (height over the root of its first layer's area at least
      // brimAutoRatio): the stem of a chalice, a tower. The brim stays
      // brimSupportGapMm off the first layer of every other object (a support's
      // pad): it meets the pad and does not join it. Off unless asked.
      brimType: 'none',
      brimWidthMm: 5,
      brimObjectGapMm: 0.1,
      brimLineWidthMm: null,               // null -> 1.25 x the nozzle (Bambu's first-layer line, 0.5 mm at 0.4)
      brimAutoRatio: 2,
      brimSupportGapMm: 0.02,
      supportGapExact: false,              // true: the support's top stands the gap to the dot under the part (its own layers end there), not rounded up to part layers
      supportLayerMaxMm: 0,                // 0 = supports are cut on the part's layers; 0.28 = on their own (Bambu's independent_support_layer_height): see sliceObjects
      supportInterfaceLayers: null,        // null -> CONSTANTS.supportSheet.interfaceLayers (2); a sheet of more says so
      supportInterfaceRule: null,          // 'column': the interface read off the part's layers column by column (columnRule; docs/SUPPORT-GATE.md); null: the sheet typing
      supportInterfaceSpacingMm: null,     // the gap between interface lines (Bambu's support_interface_spacing; the print planner reads the profile's): null -> the dense sheet's line + 0.04
      supportAngleDeg: 0,                  // Bambu's support_angle: the 'profile' stack's first layer turns this + 90
      seamOffOverhang: true,               // a wall loop cut by an overhang begins at a piece on the layer below, not at one hanging over air; false: where its seam fell
      seamAligned: true,                   // each wall loop starts at its most hidden corner, in line with the seams below (Studio's seam_position aligned); false: where its polygon began
      spiralMode: false,                   // SPIRAL VASE (Studio's spiral_mode): the bottom shells, then one outer wall that climbs without a seam (sliceObjects' spiral pass)
      seamPosition: 'aligned',             // Studio's seam_position: 'aligned' (above), 'nearest' (the most hidden corner nearest the last loop's start, not lined up), 'back' (the rear-most corner), 'random'
      waveOverhangs: false,                // open air that no bridge holds grown out from its held edge a front at a time, not supported (waveZoneOf)
      waveInsteadOfBridges: false,         // ...open air a bridge would hold too (Unlayered's wave_overhangs_instead_of_bridges)
      elephantFootMm: 0,                                          // the first layer's outline pulled in this far (Studio's elefant_foot_compensation)
      fuzzySkin: 'none', fuzzySkinThicknessMm: 0.3, fuzzySkinPointDistMm: 0.8, fuzzySkinFirstLayer: false,
      fuzzySkinNoise: 'classic', fuzzySkinScale: 1, fuzzySkinOctaves: 4, fuzzySkinPersistence: 0.5,   // Studio's fuzzy_skin_noise_type and its noise's scale / octaves / persistence   // Studio's fuzzy skin (fuzzySkinPass): none / external / all / allwalls
      waveSpacingMm: 0.35, waveFlowMm3: 0.15, waveSpeedMm: 4, waveFanPct: 100,   // the fronts (the Unlayered Slicer's defaults, WAVE_MIN_LINES)
      stepSweepLevels: 0, stepSweepAtMm: 0, stepSweepSpeedMm: 20, stepSweepProbe: false, waveFloorLayers: 2, waveLinks: false, waveFloorPattern: null, waveFloorPatterns: '', waveFloorLeads: '', waveWallLoops: 0, waveWallSpeedMm: 0, wavePostSolid: false, patternSizeMm: 4, waveEaseLayers: 3, waveEaseSpeedMm: 30, waveEaseToMm: 0, waveBuildPhase: 0, waveClearMm: 75, waveClearLeftMm: 0, waveClearRodMm: 25, waveBuildTopLines: true, waveBridgePattern: null, waveInfillAll: false, waveInfillSpokes: false, waveInfillTeeth: false, waveInfillLeaf: false, waveFloorSpeedMm: 0, waveFloorWallSpeedMm: 0, waveFloorFanPct: -1, waveFloorFillFirst: false, waveOutline: true, waveFloorWallLoops: -1, waveFloorAlongWaves: false, waveFloorWallDashMm: 0, waveFloorWallGapMm: 0, waveCap: false, waveCapDepthMm: 0, waveCapSpeedMm: 0, waveBuildUp: false, waveBuildStepMm: 2, waveBuildBackMm: 0.6, waveBuildLeadMm: 0, waveBuildLayers: 0, waveFloorGridMm: 0, waveFloorRibPct: 100, waveFloorOuterDeg: 45, waveOneSide: true, waveSpeedStepMm: 0, waveSpeedEveryMm: 5, waveCoastMm: 0, waveTurnMm: 0, waveTurnSpeedMm: 2, waveTie: false,   // the layers over them (waveFloorPaths; 0 / -1: the profile's)
      ironingType: 'no ironing', ironingPattern: 'zig-zag', ironingSpacingMm: 0.15, ironingInsetMm: 0, ironingAngleDeg: -1, ironingAngleFixed: false, ironingDirectionDeg: null, ironingFlow: null, ironingSpeedMm: null,   // Studio's / Orca's ironing (IRONING)
      nonplanarLayers: false,              // a gently curved top printed as curved layers that follow it (nonplanarPrep; Unlayered's nonplanar_layers)
      nonplanarMaxAngleDeg: 12, nonplanarMaxHeightMm: 5, nonplanarLayerCount: 0,   // ...a top no steeper than this, rising no more than this; 0 layers: the top shell's
      seamAwayFromOverhang: false,         // Studio's seam_placement_away_from_overhangs: a loop's seam kept off a stretch the layer below does not hold
      seamEmbeddedHeadroomMm: 0,           // Studio's seam_embedded_headroom: a colour region's outer wall begins where at least this much of it runs on hidden inside the piece (at the joint with another filament); 0 off
      bridgeFirst: false,                  // a layer's open-air bridges laid before its walls (a soft filament's: the walls first, the nozzle rides a hanging wall down); false: walls first, as Studio
      shortFillMm: 0,                      // an open fill piece shorter than this (mm) is dropped: each is a travel, prime and retraction of its own (NO CRUMBS); 0 keeps all, as Studio does (a filament's choice: CR-TPU 1)
      islandOrder: true,                   // a layer's separate islands print one after the other, each whole (islandOrder), as Studio's do; false: every island's inner walls, then every outer wall, then the fill
      bridgeFitSpacing: true,              // an open-air bridge's lines evened out to fill its gap wall to wall (Bambu's adjust_solid_spacing); false: the global grid
      bridgeAnchorMm: 1,                   // an open-air bridge reaches this far onto the solid fill beside its gap, so its lines end on the layer below (bridgeReach); 0: they stop at the gap
      overhangSpanMinMm: 2,                // a hanging wall this long, a line width or more from the layer below on both sides, is printed as a bridge (spanPieces); 0: never
      bridgeAngleDeg: 0,                   // Bambu's bridge_angle: every Bridge laid at it (0: auto - over a support, Studio 02.09's 3.6 under the 'profile' / 'studio36' angles)
      supportInterfaceAngle: 'bridge',     // the column rule's stack angles (the app slices with the card's, 'profile' by default - app-print.js slicerOptions): 'profile' Bambu's own rule off the profile's support_angle / bridge_angle (its first layer at support_angle + 90, its top square to the bridge at bridge_angle - 0: Studio's 3.6 - one turn a layer down; the owner's 2x supp_ref at 20 / 45: 110, then 45 / 135 to a top at 135); 'bridge' its top square to the part's bridge over it; 'studio36' Studio 02.09's own (90, then 93.6 / 3.6 up to a top at 93.6, the part's bridges over supports at 3.6 - the owner's P1S print released clean); 'crosshatch' 110, then 45 / 135
      supportXyMm: 0.35,                   // the column rule's xy distance to the part at a support layer's own height (Bambu's support_object_xy_distance)
      /* BAMBU'S ADVANCED SUPPORT ROWS (docs/SUPPORT-ADVANCED.md). Each default is what this slicer did before the row existed. */
      supportBottomGapMm: null,            // support_bottom_z_distance: a support's layer keeps this far over a top face of the part under it (null: the support's mesh as built)
      supportZOverridesXy: false,          // top_z_overrides_xy_distance: under an overhang the support comes in to COLUMN_Z_OVER_XY_MM of the wall beside it, not the xy distance - the top distance decides
      supportInterfacePattern: 'default',  // support_interface_pattern: 'default' (the angle rule above) | 'rectilinear' (one direction) | 'rectilinear_interlaced' (a quarter turn a layer) | 'grid' (both, each layer) | 'concentric'
      supportBasePattern: 'default',       // support_base_pattern: 'default' (a line across each ring under a stack) | 'hollow' (walls alone) | 'rectilinear' | 'rectilinear-grid' (lines through the whole tree)
      supportBaseSpacingMm: 2.5,           // support_base_pattern_spacing: the base pattern's lines this far apart
      supportSeamStagger: true,            // a support's wall loops start at a different place round the ring each layer (false: where each polygon begins - stacked)
      supportWallLoops: -1,                // tree_support_wall_count: -1 (or 0) automatic - one; else that many
      supportFirstLayerDensity: 1,         // raft_first_layer_density: a support's first layer filled this dense (1: solid)
      supportFirstLayerGapMm: null,        // support_object_first_layer_gap: a support's first layer this far from the part's (null: as built)
      supportExpansionMm: 0,               // support_expansion: the stack reaches this much further past an overhang's edge (or less far, negative)
      weldMm: 1e-4,
      dropToPlate: true,
      filamentDiameterMm: CONSTANTS.flow.filamentDiameterMm,
      emitGcode: true
    };
    if (over) Object.keys(over).forEach(function (k) { if (over[k] !== undefined) o[k] = over[k]; });
    /* rectilinear is Bambu's name for these lines (its profile's value: zig-zag): one name inside */
    ['sparsePattern', 'solidPattern', 'topPattern', 'bottomPattern'].forEach(function (k) { if (o[k] === 'rectilinear' || o[k] === 'zig-zag') o[k] = 'zigzag'; });
    if (!(o.firstLayerMm > 0)) o.firstLayerMm = o.layerMm;
    return o;
  }

  // ===========================================================================
  // Task 2 - layers and exact sections (pure JS)
  // ===========================================================================

  /**
   * The layer stack: print_z is the top of each layer (what the nozzle prints
   * at, and what ; Z_HEIGHT carries), slice_z the plane its section is cut on,
   * half a layer down - the classic scheme. Layers run while the slice plane is
   * still inside the part.
   */
  function slicePlanes(zMin, zMax, opts) {
    var h0 = opts.firstLayerMm, h = opts.layerMm;
    var out = [];
    var top = zMax - zMin;
    var pz = h0, hh = h0;
    for (var i = 0; ; i++) {
      var sz = pz - hh / 2;
      if (!(sz < top - 1e-9)) break;
      out.push({ index: i, printZ: zMin + pz, sliceZ: zMin + sz, h: hh });
      hh = h; pz += h;
      if (i > 200000) break;                     // a guard, not a limit anyone meets
    }
    return out;
  }

  /**
   * Index a soup: vertices welded within `q` mm, first representative wins -
   * the rule tools/mesh_validate.py applies, at the repo's one weld tolerance
   * (1e-4 mm, nso_thickness.js WELD_TOL). A grid of cell `q` and its 27
   * neighbours, so two points either side of a cell boundary still weld.
   */
  function indexSoup(soup, q) {
    var n = Math.floor(soup.length / 9), nIn = n * 3;
    /* the grid is an open-addressed table of cells keyed by their three integer coordinates (a string key per lookup was most of a big part's
       slice); each cell's points are a list in the order they were added, searched in the same order as before - the same V and T */
    var cap = 1; while (cap < nIn * 2) cap <<= 1;
    var mask = cap - 1;
    var kx = new Int32Array(cap), ky = new Int32Array(cap), kz = new Int32Array(cap), head = new Int32Array(cap).fill(-1), tail = new Int32Array(cap);
    var next = new Int32Array(Math.max(1, nIn));
    var V = new Float64Array(Math.max(3, nIn * 3)), nv = 0, T = new Int32Array(n * 3);
    var inv = 1 / q, q2 = q * q;
    function slot(cx, cy, cz) {
      var h = (Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663) ^ Math.imul(cz, 83492791)) & mask;
      while (head[h] >= 0 && (kx[h] !== cx || ky[h] !== cy || kz[h] !== cz)) h = (h + 1) & mask;
      return h;
    }
    for (var i = 0; i < nIn; i++) {
      var x = soup[i * 3], y = soup[i * 3 + 1], z = soup[i * 3 + 2];
      var cx = Math.floor(x * inv), cy = Math.floor(y * inv), cz = Math.floor(z * inv);
      var id = -1;
      for (var a = -1; a <= 1 && id < 0; a++) {
        for (var b = -1; b <= 1 && id < 0; b++) {
          for (var c = -1; c <= 1 && id < 0; c++) {
            var hs = slot(cx + a, cy + b, cz + c);
            for (var k = head[hs]; k >= 0; k = next[k]) {
              var j = k * 3, dx = V[j] - x, dy = V[j + 1] - y, dz = V[j + 2] - z;
              if (dx * dx + dy * dy + dz * dz <= q2) { id = k; break; }
            }
          }
        }
      }
      if (id < 0) {
        id = nv++;
        V[id * 3] = x; V[id * 3 + 1] = y; V[id * 3 + 2] = z;
        next[id] = -1;
        var h0 = slot(cx, cy, cz);
        if (head[h0] < 0) { head[h0] = id; tail[h0] = id; kx[h0] = cx; ky[h0] = cy; kz[h0] = cz; } else { next[tail[h0]] = id; tail[h0] = id; }
      }
      T[i] = id;
    }
    return { V: V.slice(0, nv * 3), T: T, nv: nv, nt: n };
  }

  /**
   * Exact sections of one mesh at every plane.
   *
   * Symbolic perturbation: a vertex exactly ON a plane counts as above it, so
   * every triangle crosses a plane in 0 or 2 edges and a face lying in the
   * plane contributes nothing. A crossing point is keyed by its EDGE (the
   * sorted vertex pair) and computed from the edge's sorted end points, so the
   * two triangles sharing an edge produce bit-identical points and the chain
   * closes by key, never by distance.
   *
   * Orientation: walking a triangle's edges in winding order, the section
   * segment runs from the edge that crosses DOWN to the edge that crosses UP.
   * For an outward-wound closed mesh that makes outer loops counter-clockwise
   * and holes clockwise - asserted on a tube by tools/nso_slicer_test.js.
   */
  /**
   * A soup welded once (indexSoup) with each triangle's z range: what
   * sliceMesh reads, kept so a mesh cut again and again at heights of its own
   * (makeP's exactAt: the support typing asks one height at a time, hundreds of
   * times a plate) is not welded again for every cut. Same V / T, same bytes.
   */
  function prepSoup(soup, q) {
    var M = indexSoup(soup, q), V = M.V, T = M.T;
    var lo = new Float64Array(M.nt), hi = new Float64Array(M.nt), live = new Uint8Array(M.nt), degenerate = 0;
    for (var t = 0; t < M.nt; t++) {
      var a = T[t * 3], b = T[t * 3 + 1], c = T[t * 3 + 2];
      if (a === b || b === c || a === c) { degenerate++; continue; }
      var za = V[a * 3 + 2], zb = V[b * 3 + 2], zc = V[c * 3 + 2];
      live[t] = 1; lo[t] = Math.min(za, zb, zc); hi[t] = Math.max(za, zb, zc);
    }
    return { soup: soup, q: q, M: M, lo: lo, hi: hi, live: live, degenerate: degenerate };
  }

  function sliceMesh(soup, planes, opts, pre) {
    var q = opts && opts.weldMm > 0 ? opts.weldMm : 1e-4;
    var gapClose = opts && opts.gapCloseMm != null ? opts.gapCloseMm : 2;
    if (!pre || pre.soup !== soup || pre.q !== q) pre = prepSoup(soup, q);
    var M = pre.M, V = M.V, T = M.T, nv = M.nv, LO = pre.lo, HI = pre.hi, LIVE = pre.live;
    var zs = planes.map(function (p) { return p.sliceZ; });
    var buckets = planes.map(function () { return []; });
    var degenerate = pre.degenerate;
    for (var t = 0; t < M.nt; t++) {
      if (!LIVE[t]) continue;
      // planes with lo < z <= hi can be crossed (vertex on the plane = above)
      var i0 = firstAbove(zs, LO[t]), i1 = firstAbove(zs, HI[t]) - 1;
      for (var k = i0; k <= i1; k++) buckets[k].push(t);
    }

    var out = [];
    for (var pi = 0; pi < planes.length; pi++) {
      out.push(sectionAt(V, T, nv, buckets[pi], zs[pi], gapClose));
    }
    return { sections: out, vertices: nv, triangles: M.nt, degenerate: degenerate };
  }

  /** First index with arr[i] > v (arr ascending). */
  function firstAbove(arr, v) {
    var lo = 0, hi = arr.length;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (arr[mid] <= v) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  function sectionAt(V, T, nv, tris, z0, gapClose) {
    var segStart = [], segEnd = [], ptOfKey = new Map();
    function crossing(i, j) {
      var lo = i < j ? i : j, hi = i < j ? j : i;
      var key = lo * nv + hi;
      if (!ptOfKey.has(key)) {
        var z1 = V[lo * 3 + 2], z2 = V[hi * 3 + 2];
        var s = (z0 - z1) / (z2 - z1);
        ptOfKey.set(key, [V[lo * 3] + (V[hi * 3] - V[lo * 3]) * s,
                          V[lo * 3 + 1] + (V[hi * 3 + 1] - V[lo * 3 + 1]) * s]);
      }
      return key;
    }
    for (var n = 0; n < tris.length; n++) {
      var t = tris[n];
      var v = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]];
      var above = [V[v[0] * 3 + 2] >= z0, V[v[1] * 3 + 2] >= z0, V[v[2] * 3 + 2] >= z0];
      if (above[0] === above[1] && above[1] === above[2]) continue;
      var up = -1, down = -1;
      for (var e = 0; e < 3; e++) {
        var f = (e + 1) % 3;
        if (!above[e] && above[f]) up = e;
        else if (above[e] && !above[f]) down = e;
      }
      segStart.push(crossing(v[down], v[(down + 1) % 3]));
      segEnd.push(crossing(v[up], v[(up + 1) % 3]));
    }

    // Chain by edge key. A non-manifold edge can start more than one segment,
    // so each key holds a list.
    var byStart = new Map();
    for (var s = 0; s < segStart.length; s++) {
      var lst = byStart.get(segStart[s]);
      if (!lst) { lst = []; byStart.set(segStart[s], lst); }
      lst.push(s);
    }
    var used = new Uint8Array(segStart.length);
    var loops = [], chains = [];
    for (var s0 = 0; s0 < segStart.length; s0++) {
      if (used[s0]) continue;
      // An open chain met from its middle is stitched to its head below
      // (joinChains, exact end-to-start first).
      var first = s0;
      var guard = 0;
      var chainKeys = [segStart[s0]];
      used[s0] = 1;
      var cur = s0, closed = false;
      while (guard++ < 1e7) {
        var endKey = segEnd[cur];
        if (endKey === segStart[first]) { closed = true; break; }
        var nexts = byStart.get(endKey), nx = -1;
        if (nexts) for (var q2 = 0; q2 < nexts.length; q2++) if (!used[nexts[q2]]) { nx = nexts[q2]; break; }
        if (nx < 0) { chainKeys.push(endKey); break; }
        chainKeys.push(endKey);
        used[nx] = 1;
        cur = nx;
      }
      var pts = chainKeys.map(function (k) { return ptOfKey.get(k); });
      if (closed) loops.push(dedupe(pts));
      else chains.push(pts);
    }

    // An open chain can be the tail of another open chain found from its
    // middle: stitch exact end-to-start matches first, then close the gaps.
    var openCount = chains.length, stitched = 0, closedByGap = 0, dropped = 0;
    if (chains.length) {
      var res = joinChains(chains, gapClose);
      stitched = res.stitched; closedByGap = res.closed; dropped = res.dropped;
      res.loops.forEach(function (l) { loops.push(dedupe(l)); });
    }
    loops = loops.filter(function (l) { return l.length >= 3; });
    return { z: z0, loops: loops, openChains: openCount, stitched: stitched,
             closedByGap: closedByGap, droppedChains: dropped, segments: segStart.length };
  }

  function dedupe(pts) {
    var out = [];
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i], q = out[out.length - 1];
      if (q && Math.abs(q[0] - p[0]) < 1e-9 && Math.abs(q[1] - p[1]) < 1e-9) continue;
      out.push(p);
    }
    if (out.length > 1) {
      var a = out[0], b = out[out.length - 1];
      if (Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9) out.pop();
    }
    return out;
  }

  /** Greedy end-to-start joining of open chains within `tol`; what cannot close is dropped. */
  function joinChains(chains, tol) {
    var live = chains.map(function (c) { return c.slice(); });
    var loops = [], stitched = 0, closed = 0;
    var d2 = function (a, b) { var dx = a[0] - b[0], dy = a[1] - b[1]; return dx * dx + dy * dy; };
    var tol2 = tol * tol;
    var changed = true;
    while (changed) {
      changed = false;
      for (var i = 0; i < live.length; i++) {
        var c = live[i];
        if (!c) continue;
        var end = c[c.length - 1];
        if (c.length >= 3 && d2(end, c[0]) <= tol2) { loops.push(c); live[i] = null; closed++; changed = true; continue; }
        var best = -1, bd = tol2;
        for (var j = 0; j < live.length; j++) {
          if (j === i || !live[j]) continue;
          var dd = d2(end, live[j][0]);
          if (dd <= bd) { bd = dd; best = j; }
        }
        if (best >= 0) {
          live[i] = c.concat(bd === 0 ? live[best].slice(1) : live[best]);
          live[best] = null;
          stitched++;
          changed = true;
        }
      }
    }
    var dropped = live.filter(Boolean).length;
    return { loops: loops, stitched: stitched, closed: closed, dropped: dropped };
  }

  /** A closed ring started at the point on it nearest q (put in when it falls between two of its points): the spiral vase's next loop
   *  starts where the one below started, so the line runs straight on. */
  function ringFrom(pts, q) {
    var n = pts.length, best = Infinity, bi = 0, bp = pts[0];
    for (var k = 0; k < n; k++) {
      var a = pts[k], b = pts[(k + 1) % n], ex = b[0] - a[0], ey = b[1] - a[1], l2 = ex * ex + ey * ey;
      var t = l2 > 0 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * ex + (q[1] - a[1]) * ey) / l2)) : 0;
      var px = a[0] + ex * t, py = a[1] + ey * t, d = (px - q[0]) * (px - q[0]) + (py - q[1]) * (py - q[1]);
      if (d < best) { best = d; bi = k; bp = [px, py]; }
    }
    var out = [bp];
    for (var j = 1; j <= n; j++) {
      var p = pts[(bi + j) % n], l = out[out.length - 1];
      if (Math.hypot(p[0] - l[0], p[1] - l[1]) > 1e-6) out.push(p);
    }
    while (out.length > 1 && Math.hypot(out[out.length - 1][0] - bp[0], out[out.length - 1][1] - bp[1]) <= 1e-6) out.pop();
    return out;
  }

  function signedArea(poly) {
    var a = 0;
    for (var i = 0, n = poly.length; i < n; i++) {
      var p = poly[i], q = poly[(i + 1) % n];
      a += p[0] * q[1] - q[0] * p[1];
    }
    return a / 2;
  }

  // ===========================================================================
  // Task 1 - the geometry backend: Clipper2 through manifold's CrossSection
  // ===========================================================================

  /**
   * Every CrossSection made during one slice goes into an arena and is freed
   * with it - WASM objects are not garbage collected.
   *
   * Two binding facts the adapter exists for, both found by probing
   * vendor/manifold/manifold.js 3.5.3:
   *   - `new CrossSection([])` throws (its polygons2vec reads polygons[0]),
   *     so an empty section is built from one degenerate triangle;
   *   - a polygon list whose FIRST polygon has fewer than 3 points is taken
   *     for a single polygon of points, so short polygons are filtered out
   *     before they reach it.
   */
  function geometry(wasm) {
    if (!wasm || !wasm.CrossSection) throw new Error('geometry(): the manifold-3d kernel (with CrossSection) is not loaded');
    var CS = wasm.CrossSection;
    var arena = [];
    function keep(x) { arena.push(x); return x; }
    /* THE OPERATIONS ARE KEPT BY THEIR INPUTS. A section is never changed once made, so an operation asked again of the same sections (by identity)
       and the same numbers returns what it returned the first time - the same object, the same bytes. The support typing asks the host's layers
       the same unions, offsets and cuts for every support layer and every support on it (supp_ref_2x: most of its typing). Cleared by free(). */
    var ids = new WeakMap(), nextId = 0, opMemo = new Map();
    function idOf(x) { var v = ids.get(x); if (v == null) { v = ++nextId; ids.set(x, v); } return v; }
    function memo(key, make) { var r = opMemo.get(key); if (r === undefined) { r = make(); opMemo.set(key, r); } return r; }
    var EMPTY_POLY = [[[0, 0], [0, 0], [0, 0]]];
    function clean(polys) {
      return (polys || []).filter(function (p) { return p && p.length >= 3; });
    }
    var g = {
      empty: function () { return keep(new CS(EMPTY_POLY, 'Positive')); },
      of: function (polys, rule) {
        var c = clean(polys);
        return keep(new CS(c.length ? c : EMPTY_POLY, rule || 'Positive'));
      },
      offset: function (cs, d, join, miter) {
        if (cs.isEmpty()) return cs;
        return memo('o' + idOf(cs) + ',' + d + ',' + (join || 'Miter') + ',' + (miter || 3), function () { return keep(cs.offset(d, join || 'Miter', miter || 3, 0)); });
      },
      union: function (a, b) { return memo('u' + idOf(a) + ',' + idOf(b), function () { return keep(a.add(b)); }); },
      unionAll: function (list) {
        var l = list.filter(function (x) { return x && !x.isEmpty(); });
        if (!l.length) return g.empty();
        if (l.length === 1) return l[0];
        return memo('U' + l.map(idOf).join(','), function () { return keep(CS.union(l)); });
      },
      diff: function (a, b) { return b.isEmpty() ? a : memo('d' + idOf(a) + ',' + idOf(b), function () { return keep(a.subtract(b)); }); },
      inter: function (a, b) { return memo('i' + idOf(a) + ',' + idOf(b), function () { return keep(a.intersect(b)); }); },
      simplify: function (cs, eps) { return cs.isEmpty() || !(eps > 0) ? cs : keep(cs.simplify(eps)); },
      area: function (cs) { return cs.area(); },
      isEmpty: function (cs) { return cs.isEmpty(); },
      polys: function (cs) { return cs.isEmpty() ? [] : cs.toPolygons(); },
      parts: function (cs) {
        if (cs.isEmpty()) return [];
        var d = cs.decompose();
        d.forEach(keep);
        return d;
      },
      /** Drop islands smaller than minArea. */
      dropSmall: function (cs, minArea) {
        if (cs.isEmpty() || !(minArea > 0)) return cs;
        return memo('s' + idOf(cs) + ',' + minArea, function () {
          var parts = g.parts(cs).filter(function (p) { return p.area() >= minArea; });
          return g.unionAll(parts);
        });
      },
      free: function () {
        for (var i = 0; i < arena.length; i++) { try { arena[i].delete(); } catch (e) { /* freed */ } }
        arena.length = 0;
        opMemo.clear();
      },
      arenaSize: function () { return arena.length; }
    };
    return g;
  }

  // ===========================================================================
  // Task 4 - scanline infill (pure JS)
  // ===========================================================================

  /* How far past a bridge line's end the layer below is looked for, mm (freeBridgeAngle): from just past the end to past two walls,
     since a bridge's fill ends inside the walls that stand on what holds it. */
  var BRIDGE_REACH_MM = [0.3, 0.8, 1.5];

  /**
   * One family of parallel lines at `angle`, `spacing` apart, clipped to the
   * region (polygons with holes, as Clipper hands them back: outer CCW, holes
   * CW, non-self-intersecting). Lines sit at phase + k * spacing in the rotated
   * frame, a GLOBAL grid, so a family lands on the same lines on every layer.
   * Crossings are half-open in y (y0 <= y < y1), so a line through a vertex is
   * counted once. Returns [{ a:[x,y], b:[x,y], line:k }] ordered by line, then
   * along it.
   */
  function scanFill(polys, angle, spacing, phase) {
    if (!(spacing > 0) || !polys.length) return [];
    var c = Math.cos(angle), s = Math.sin(angle);
    var edges = [];
    var yMin = Infinity, yMax = -Infinity;
    polys.forEach(function (poly, pk) {
      var n = poly.length;
      for (var i = 0; i < n; i++) {
        var p = poly[i], q = poly[(i + 1) % n];
        // rotate by -angle
        var x0 = p[0] * c + p[1] * s, y0 = -p[0] * s + p[1] * c;
        var x1 = q[0] * c + q[1] * s, y1 = -q[0] * s + q[1] * c;
        if (y0 === y1) continue;
        var lo = Math.min(y0, y1), hi = Math.max(y0, y1);
        edges.push({ ylo: lo, yhi: hi, x0: x0, y0: y0, x1: x1, y1: y1, p: pk, e: i });
        if (lo < yMin) yMin = lo;
        if (hi > yMax) yMax = hi;
      }
    });
    if (!edges.length) return [];
    edges.sort(function (e1, e2) { return e1.ylo - e2.ylo; });
    var ph = phase || 0;
    var k0 = Math.ceil((yMin - ph) / spacing), k1 = Math.floor((yMax - ph) / spacing);
    var out = [];
    var active = [], ei = 0;
    for (var k = k0; k <= k1; k++) {
      var y = ph + k * spacing;
      while (ei < edges.length && edges[ei].ylo <= y) active.push(edges[ei++]);
      active = active.filter(function (e) { return e.yhi > y; });
      var xs = [];
      for (var a = 0; a < active.length; a++) {
        var e = active[a];
        if (e.ylo <= y && y < e.yhi) xs.push({ x: e.x0 + (e.x1 - e.x0) * (y - e.y0) / (e.y1 - e.y0), h: { p: e.p, e: e.e, t: (y - e.y0) / (e.y1 - e.y0) } });
      }
      xs.sort(function (u, v) { return u.x - v.x; });
      for (var j = 0; j + 1 < xs.length; j += 2) {
        if (xs[j + 1].x - xs[j].x < 1e-6) continue;
        out.push({
          a: [xs[j].x * c - y * s, xs[j].x * s + y * c],
          b: [xs[j + 1].x * c - y * s, xs[j + 1].x * s + y * c],
          ha: xs[j].h, hb: xs[j + 1].h,      /* where each end lies on the outline ({ p: polygon, e: edge, t: along it }) */
          line: k
        });
      }
    }
    return out;
  }

  /**
   * A layer's separate islands, each printed whole before the next.
   *
   * The walls are built a depth at a time and the fill after them, so a layer of
   * two islands ran inner wall, inner wall, outer wall, outer wall, fill, fill:
   * five crossings of the gap a layer where one will do, and every crossing is a
   * retraction and a chance of a string (the owner's TPU string test, 2026-11-14:
   * two 5 mm cones, strung across from where the layers get small). Bambu Studio
   * finishes an island - its walls and its fill - and then goes to the next (its
   * Generic TPU slice of the temperature tower, layer by layer).
   *
   * The paths keep their order inside an island; the islands follow each other
   * nearest first, from the one nearest `from` - where the layer below ended, so
   * a layer starts on the island the nozzle is already over - or, with no
   * `from`, the one the layer started on. A layer of one island is left as it
   * is. Returns where the layer ends.
   */
  function islandOrder(g, L, region, from) {
    var endOf = function (paths) {
      if (!paths.length) return from || null;
      var lp = paths[paths.length - 1];
      return lp.closed ? lp.pts[0] : lp.pts[lp.pts.length - 1];
    };
    if (!L || L.paths.length < 2 || !region || g.isEmpty(region)) return endOf(L ? L.paths : []);
    /* (the stairs and dips of the Step-back limit - stepProbePaths - are built together, a level across every island at a time: they keep
       their own order, after the layer's own paths, island by island) */
    var probe = L.paths.filter(function (p) { return p.stepProbe; });
    if (probe.length) {
      L.paths = L.paths.filter(function (p) { return !p.stepProbe; });
      islandOrder(g, L, region, from);
      L.paths = L.paths.concat(probe);
      return endOf(L.paths);
    }
    var parts = g.parts(region);
    if (parts.length < 2) return endOf(L.paths);
    var ins = parts.map(function (pc) { return insideIndex(g.polys(pc)); });
    var groups = parts.map(function () { return []; }), last = -1;
    var of = function (p) {
      var pts = p.pts, tries = [pts[0], pts[pts.length >> 1], pts[pts.length - 1]];
      for (var t = 0; t < tries.length; t++) for (var k = 0; k < ins.length; k++) if (ins[k](tries[t][0], tries[t][1])) return k;
      return -1;
    };
    for (var q = 0; q < L.paths.length; q++) {
      var k = of(L.paths[q]);
      if (k < 0) k = last < 0 ? 0 : last;                  /* on no island's inside (a point on an edge): with the path before it */
      groups[k].push(L.paths[q]); last = k;
    }
    groups = groups.filter(function (gr) { return gr.length; });
    if (groups.length < 2) return endOf(L.paths);
    var first = 0, fd = Infinity;
    for (var f = 0; f < groups.length; f++) {
      if (!from) { if (groups[f][0] === L.paths[0]) first = f; continue; }
      var fs = groups[f][0].pts[0], dd = Math.hypot(fs[0] - from[0], fs[1] - from[1]);
      if (dd < fd) { fd = dd; first = f; }
    }
    var out = [], cur = groups.splice(first, 1)[0];
    while (cur) {
      out = out.concat(cur);
      var end = endOf(cur);
      var best = -1, bd = Infinity;
      for (var n = 0; n < groups.length; n++) {
        var st = groups[n][0].pts[0], d = Math.hypot(st[0] - end[0], st[1] - end[1]);
        if (d < bd) { bd = d; best = n; }
      }
      cur = best < 0 ? null : groups.splice(best, 1)[0];
    }
    L.paths = out;
    return endOf(out);
  }

  /** Even-odd point in polygon set. */
  /**
   * inside(polys, x, y) for many points against the same polygons: each edge filed under the horizontal bands it spans, so a point is tested
   * against the edges of its band only. An edge that does not span the point's y never toggles the crossing count, and the edges that do are tested
   * by inside's own expression, so every answer is inside's.
   */
  function insideIndex(polys) {
    var ex = [], ymin = Infinity, ymax = -Infinity;
    for (var p = 0; p < polys.length; p++) {
      var poly = polys[p];
      for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        var yi = poly[i][1], yj = poly[j][1];
        if (yi === yj) continue;                       /* (yi > y) !== (yj > y) is never true */
        ex.push(poly[i][0], yi, poly[j][0], yj);
        if (yi < ymin) ymin = yi; if (yi > ymax) ymax = yi; if (yj < ymin) ymin = yj; if (yj > ymax) ymax = yj;
      }
    }
    var ne = ex.length / 4;
    if (!ne) return function () { return false; };
    var nb = Math.max(1, Math.min(4096, Math.ceil(ne / 4))), bh = (ymax - ymin) / nb || 1;
    var band = function (y) { var b = Math.floor((y - ymin) / bh); return b < 0 ? 0 : b >= nb ? nb - 1 : b; };
    var lists = [];
    for (var b = 0; b < nb; b++) lists.push([]);
    for (var e = 0; e < ne; e++) {
      var y0 = ex[e * 4 + 1], y1 = ex[e * 4 + 3], b0 = band(Math.min(y0, y1)), b1 = band(Math.max(y0, y1));
      for (var bb = b0; bb <= b1; bb++) lists[bb].push(e);
    }
    return function (x, y) {
      if (!(y >= ymin && y < ymax)) return false;
      var L = lists[band(y)], inn = false;
      for (var k = 0; k < L.length; k++) {
        var e4 = L[k] * 4, xi = ex[e4], yi = ex[e4 + 1], xj = ex[e4 + 2], yj = ex[e4 + 3];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inn = !inn;
      }
      return inn;
    };
  }

  function inside(polys, x, y) {
    var inn = false;
    for (var p = 0; p < polys.length; p++) {
      var poly = polys[p];
      for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        var xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inn = !inn;
      }
    }
    return inn;
  }

  /**
   * Connect scan segments into paths: from the end of the current path, go to
   * the NEAREST free segment end - of any family - when the connector is short
   * (<= maxLen) and runs inside the printable area (its midpoint is tested
   * against `hull`, the region grown to the beads' outer edge, and it may not
   * cut across that outline - a hole it would jump). Otherwise
   * travel, and start a new path at the nearest free end.
   *
   * With one family (solid infill) the nearest end is the next line's, so this
   * is a zig-zag. With the grid's two families it walks the lattice the way
   * the real slice does: supportwithinsupport's sparse layers join a 45 deg
   * line to the nearest 135 deg line along the boundary, with anchors of
   * 2.22 / 4.11 / 6.37 mm, never the 10.48 mm hop to the next line of the same
   * family (docs/SLICER.md section 3). 'lines' passes maxLen 0: never joined.
   */
  /* Bambu's zig-zag down a narrow ribbon: the strokes taken in order along it, each starting on the side the last one ended (its connector runs along that edge, a line's pitch long),
     not the nearest end (which strings the strokes all one way with a short cross-over between). */
  function serpentine(segs, axisAng, maxLen) {
    var ca = Math.cos(axisAng), sa = Math.sin(axisAng), paths = [], path = null, prev = null;
    var tOf = function (p) { return p[0] * ca + p[1] * sa; }, nOf = function (p) { return -p[0] * sa + p[1] * ca; };
    var list = segs.slice().sort(function (u, v) { return (tOf(u.a) + tOf(u.b)) - (tOf(v.a) + tOf(v.b)); });
    list.forEach(function (sg) {
      var s0 = sg.a, s1 = sg.b;
      if (prev) { if (Math.abs(nOf(sg.b) - nOf(prev)) < Math.abs(nOf(sg.a) - nOf(prev))) { s0 = sg.b; s1 = sg.a; } }
      else if (nOf(s0) < nOf(s1)) { var tmp = s0; s0 = s1; s1 = tmp; }
      var dx = prev ? s0[0] - prev[0] : 0, dy = prev ? s0[1] - prev[1] : 0;
      if (path && Math.hypot(dx, dy) <= maxLen) path.pts.push(s0, s1);
      else { path = { closed: false, pts: [s0, s1] }; paths.push(path); }
      prev = s1;
    });
    return paths;
  }
  /** A closed ring smoothed along its length: resampled every 0.12 mm and averaged over a Gaussian window of sigma mm (a loop that follows a dome's section, which the union of the part's layers
   *  makes a scallop 0.1 mm deep every millimetre, is the polygon Bambu's mesh section is). A ring shorter than 6 sigma is left. */
  function smoothRing(ring, sigma) {
    var n = ring.length, step = 0.12, L = 0, i, seg = [];
    for (i = 0; i < n; i++) { var a = ring[i], b = ring[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]); seg.push(l); L += l; }
    if (L < 6 * sigma + 1e-6) return ring;
    var m = Math.max(8, Math.round(L / step)), ds = L / m, pts = [], k = 0, acc = 0;
    for (i = 0; i < m; i++) {
      var t = i * ds;
      while (acc + seg[k] < t - 1e-12 && k < n - 1) { acc += seg[k]; k++; }
      var a2 = ring[k], b2 = ring[(k + 1) % n], u = seg[k] > 0 ? (t - acc) / seg[k] : 0;
      pts.push([a2[0] + (b2[0] - a2[0]) * u, a2[1] + (b2[1] - a2[1]) * u]);
    }
    var half = Math.ceil(3 * sigma / ds), wts = [], ws = 0;
    for (i = -half; i <= half; i++) { var wv = Math.exp(-0.5 * (i * ds / sigma) * (i * ds / sigma)); wts.push(wv); ws += wv; }
    var out = [];
    for (i = 0; i < m; i++) {
      var sx = 0, sy = 0;
      for (var q = -half; q <= half; q++) { var p = pts[((i + q) % m + m) % m], wq = wts[q + half]; sx += p[0] * wq; sy += p[1] * wq; }
      out.push([sx / ws, sy / ws]);
    }
    var closed = out.concat([out[0]]), keep = simplifyIdx(closed, 0.01), res = [];            /* the moves are as long as Bambu's, not one per 0.12 mm */
    keep.forEach(function (ix) { if (ix < out.length) res.push(out[ix]); });
    return res.length >= 3 ? res : out;
  }

  /* Does the straight move p -> q cross the outline of polys (an edge cut through, not touched at an end)? A connector whose midpoint is inside can
     still cut across a hole: on the owner's Gulf logo an 18 mm sparse connector jumped the G's counter at 0.8, open to the top (2026-11-23). */
  function crossesOutline(polys, p, q) {
    var x0 = Math.min(p[0], q[0]), x1 = Math.max(p[0], q[0]), y0 = Math.min(p[1], q[1]), y1 = Math.max(p[1], q[1]);
    var dx = q[0] - p[0], dy = q[1] - p[1], E = 1e-9;
    for (var k = 0; k < polys.length; k++) {
      var P = polys[k], n = P.length;
      for (var i = 0; i < n; i++) {
        var a = P[i], b = P[(i + 1) % n];
        if (Math.max(a[0], b[0]) < x0 || Math.min(a[0], b[0]) > x1 || Math.max(a[1], b[1]) < y0 || Math.min(a[1], b[1]) > y1) continue;
        var ex = b[0] - a[0], ey = b[1] - a[1], den = dx * ey - dy * ex;
        if (Math.abs(den) < E) continue;
        var t = ((a[0] - p[0]) * ey - (a[1] - p[1]) * ex) / den, u = ((a[0] - p[0]) * dy - (a[1] - p[1]) * dx) / den;
        if (t > 1e-6 && t < 1 - 1e-6 && u >= 0 && u <= 1) return true;
      }
    }
    return false;
  }

  /* WHERE A LOOP STARTS (Studio's SeamPlacer, seam_position aligned - in short). Every loop has a seam: its start, the seam gap left where it
     ends, a wipe and a prime beside it. NSO began each loop wherever its polygon began - on the owner's Gulf logo the rim's inner wall began
     half way down its smooth right side, and the seam showed there as a break with a grey fleck in the white (2026-11-23); Studio's began in the
     concave corner where the rim meets the white band. Each vertex is scored by the turn of the loop round it (taken ~a millimetre either
     side, so a curve made of many short edges is one smooth turn): a concave corner (the material's inside angle over 180) is best, a sharp
     convex one next, a straight or gently curving stretch worst - Studio's compute_angle_penalty. To that is added a little for the distance
     from the nearest seam on the layer below, so seams line up layer on layer, and a loop with no corner keeps its seam where the one below was. */
  /* a closed loop begun at the vertex nearest a point that moves round it by the golden section of its length a layer: no two layers near each
     other begin at the same place, and the loop's points and direction are unchanged */
  /* a closed loop begun at the point of it nearest p (put in on its edge, or the vertex within a quarter mm): points and direction unchanged */
  function startNear(pts, p) {
    var n = pts.length, best = -1, bd = Infinity, bq = null;
    if (n < 3) return pts;
    for (var k = 0; k < n; k++) {
      var a = pts[k], b = pts[(k + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
      var t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0, q = [a[0] + dx * t, a[1] + dy * t];
      var d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (d < bd) { bd = d; best = k; bq = q; }
    }
    var a0 = pts[best], b0 = pts[(best + 1) % n];
    if (Math.hypot(bq[0] - b0[0], bq[1] - b0[1]) < 0.25) return pts.slice(best + 1).concat(pts.slice(0, best + 1));
    if (Math.hypot(bq[0] - a0[0], bq[1] - a0[1]) < 0.25) return pts.slice(best).concat(pts.slice(0, best));
    return [bq].concat(pts.slice(best + 1), pts.slice(0, best + 1));
  }
  /* the middle of a region: the area-weighted centre of its largest piece */
  function heldCentre(g, reg) {
    if (!reg || g.isEmpty(reg)) return null;
    var best = null, ba = 0;
    g.polys(reg).forEach(function (pl) {
      var ring = pl && pl[0] && typeof pl[0][0] === 'number' ? pl : pl && pl[0], A = 0, cx = 0, cy = 0;
      if (!ring || ring.length < 3) return;
      for (var k = 0; k < ring.length; k++) { var u = ring[k], v = ring[(k + 1) % ring.length], c = u[0] * v[1] - v[0] * u[1]; A += c; cx += (u[0] + v[0]) * c; cy += (u[1] + v[1]) * c; }
      if (Math.abs(A) > ba) { ba = Math.abs(A); best = [cx / (3 * A), cy / (3 * A)]; }
    });
    return best;
  }
  function staggerStart(pts, layer) {
    var n = pts.length;
    if (n < 4) return pts;
    var cum = [0], k;
    for (k = 1; k <= n; k++) cum.push(cum[k - 1] + Math.hypot(pts[k % n][0] - pts[k - 1][0], pts[k % n][1] - pts[k - 1][1]));
    var f = (layer * 0.6180339887) % 1, want = f * cum[n], best = 0;
    for (k = 1; k < n; k++) if (Math.abs(cum[k] - want) < Math.abs(cum[best] - want)) best = k;
    return best ? pts.slice(best).concat(pts.slice(0, best)) : pts;
  }
  /* SEAM POSITION (Studio's seam_position; docs/SLICER.md "Seam position and scarf joints"). opts: { mode ('aligned' | 'nearest' | 'back' |
     'random'), held (fn(x, y): the layer below holds that point - a seam placed away from overhangs keeps off any other), salt (a number for
     random: the layer and the loop) }. Aligned and nearest score corners as below (nearest by the distance to `prev` - the last loop's start on
     this layer - instead of the layer below's seams); back takes the most hidden corner of the rear-most stretch (within a line width of the
     loop's highest Y); random a place round the loop that changes every layer. */
  /** Whether a closed wall loop runs round a hole: the point a little inside its own outline (on the side its signed area puts the inside)
   *  is not in the loop's material (polys). */
  function loopIsHole(pts, polys, w) {
    var n = pts.length, a2 = 0, i, le = 0, ll = -1;
    if (n < 3) return false;
    for (i = 0; i < n; i++) {
      var p = pts[i], q = pts[(i + 1) % n], l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      a2 += p[0] * q[1] - q[0] * p[1];
      if (l > ll) { ll = l; le = i; }
    }
    if (!(ll > 0)) return false;
    var a = pts[le], b = pts[(le + 1) % n], ex = (b[0] - a[0]) / ll, ey = (b[1] - a[1]) / ll, d = Math.min(w / 4, ll / 2) * (a2 > 0 ? 1 : -1);
    /* the left of a counter-clockwise ring is its inside */
    return !inside(polys, (a[0] + b[0]) / 2 - ey * d, (a[1] + b[1]) / 2 + ex * d);
  }
  function placeSeam(pts, polys, prev, w, opts) {
    var n = pts.length;
    if (n < 3) return pts;
    opts = opts || {};
    if (opts.mode === 'random') {
      var held0 = opts.held, salt = opts.salt || 0, tries = 0, k0;
      do {
        var hsh = Math.sin((salt + tries * 7.13) * 12.9898) * 43758.5453;
        k0 = Math.floor((hsh - Math.floor(hsh)) * n) % n;
        tries++;
      } while (held0 && tries < 8 && !held0(pts[k0][0], pts[k0][1]));
      return k0 ? pts.slice(k0).concat(pts.slice(0, k0)) : pts;
    }
    var cum = [0], i;
    for (i = 1; i <= n; i++) cum.push(cum[i - 1] + Math.hypot(pts[i % n][0] - pts[i - 1][0], pts[i % n][1] - pts[i - 1][1]));
    var total = cum[n];
    if (!(total > 4 * w)) return pts;
    /* which side the material is on: left of the longest edge, or right */
    var le = 0, ll = -1;
    for (i = 0; i < n; i++) { var l0 = cum[i + 1] - cum[i]; if (l0 > ll) { ll = l0; le = i; } }
    var a0 = pts[le], b0 = pts[(le + 1) % n], ex = (b0[0] - a0[0]) / ll, ey = (b0[1] - a0[1]) / ll;
    var probe = Math.min(w / 2, ll / 2), side = inside(polys, (a0[0] + b0[0]) / 2 - ey * probe, (a0[1] + b0[1]) / 2 + ex * probe) ? 1 : -1;
    var r = Math.min(opts.reach > 0 ? opts.reach : Math.max(0.5, 2 * w), total / 6);      /* opts.reach: the turn taken over more (a smooth bend's middle) */
    var at = function (d) {                                     /* the point d along the loop from pts[0] (d may wrap) */
      d = ((d % total) + total) % total;
      var lo = 0, hi = n;
      while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (cum[mid] <= d) lo = mid; else hi = mid; }
      var p = pts[lo], q = pts[(lo + 1) % n], seg = cum[lo + 1] - cum[lo], u = seg > 0 ? (d - cum[lo]) / seg : 0;
      return [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u];
    };
    /* EMBEDDED HEADROOM (opts.hidden, opts.headroom): only a vertex the next `headroom` mm of the loop runs on from all hidden (sampled every
       0.25 mm) may take the seam, when the loop has any - the unsteady first millimetres after a filament change stay inside the piece */
    var embedOk = null;
    if (opts.hidden && opts.headroom > 0 && total > opts.headroom) {
      var stepMm = 0.25, ns = Math.ceil(total / stepMm), vis = [0];
      for (var si = 0; si < ns; si++) { var sp = at(si * stepMm); vis.push(vis[si] + (opts.hidden(sp[0], sp[1]) ? 0 : 1)); }
      var visBetween = function (d0, d1) {                      /* visible samples in [d0, d1] (d1 may pass the loop's end) */
        var a0 = Math.floor(d0 / stepMm), a1 = Math.ceil(d1 / stepMm);
        var cnt = function (k) { return Math.floor(k / ns) * vis[ns] + vis[k % ns]; };
        return cnt(a1 + 1) - cnt(a0);
      };
      embedOk = [];
      var anyOk = false;
      for (i = 0; i < n; i++) { embedOk.push(visBetween(cum[i], cum[i] + opts.headroom) === 0); anyOk = anyOk || embedOk[i]; }
      if (!anyOk) embedOk = null;
    }
    var yTop = -Infinity;
    if (opts.mode === 'back') for (i = 0; i < n; i++) if (pts[i][1] > yTop) yTop = pts[i][1];
    var best = 0, bestScore = Infinity;
    for (i = 0; i < n; i++) {
      if (embedOk && !embedOk[i]) continue;
      if (opts.mode === 'back' && !embedOk && pts[i][1] < yTop - w) continue;
      var v = pts[i], bk = at(cum[i] - r), fw = at(cum[i] + r);
      var ux = v[0] - bk[0], uy = v[1] - bk[1], vx = fw[0] - v[0], vy = fw[1] - v[1];
      var th = side * Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);       /* > 0 convex, < 0 concave */
      var pen = Math.exp(-th * th * 1.5) + 1 / (2 + Math.exp(-th));
      var dmin = 10;
      for (var k = 0; k < prev.length; k++) { var dd = Math.hypot(prev[k][0] - v[0], prev[k][1] - v[1]); if (dd < dmin) dmin = dd; }
      var score = pen + 0.02 * dmin + (opts.held && !opts.held(v[0], v[1]) ? 10 : 0);
      if (score < bestScore - 1e-9) { bestScore = score; best = i; }
    }
    return best ? pts.slice(best).concat(pts.slice(0, best)) : pts;
  }

  /* MONOTONIC AND MONOTONIC LINE (Studio's FillMonotonic / FillMonotonicLineWGapFill, FillRectilinear.cpp; docs/SLICER.md "Monotonic").
     A monotonic fill lays its lines in order across the piece, each next to the one before - never a line laid with a gap beside it that a later
     line fills from the other side (the ridge and the shine change where two sweeps meet). The piece is cut into monotonic regions: runs of
     scan lines where each line's segment has one neighbour on the line before and one on the line after; a region is laid only once every region
     it touches on its near side is down, the nearest such region next, and inside a region the lines go there and back.
       'monotonic'      the lines of a region joined into one zig-zag (the connector laid along the edge) - Studio's bottom surface default
       'monotonicline'  every line on its own: from one to the next is a move, nothing laid along the edge (path.glide when the two are within
                        3 line widths - Studio's extrusion_entities_append_paths_with_wipe joins those without a retraction) - Studio's top default
     segs: scanFill's segments of one piece -> [{ pts, glide? }] in print order. from: where the nozzle is. */
  function monotonicRuns(segs, w, join, from, edge) {
    if (!segs.length) return [];
    var byLine = {}, lines = [];
    segs.forEach(function (sg) { (byLine[sg.line] || (byLine[sg.line] = [], lines.push(sg.line), byLine[sg.line])).push(sg); });
    lines.sort(function (a, b) { return a - b; });
    /* the segments of a line, in order along it (a scan line's segments all run the same way: a is the low end) */
    var dirX = segs[0].b[0] - segs[0].a[0], dirY = segs[0].b[1] - segs[0].a[1], dl = Math.hypot(dirX, dirY) || 1; dirX /= dl; dirY /= dl;
    var t = function (p) { return p[0] * dirX + p[1] * dirY; };
    lines.forEach(function (k) { byLine[k].forEach(function (sg) { sg.t0 = Math.min(t(sg.a), t(sg.b)); sg.t1 = Math.max(t(sg.a), t(sg.b)); }); byLine[k].sort(function (u, v) { return u.t0 - v.t0; }); });
    /* two segments of neighbouring lines are joined when they overlap along the lines or come within 3 line widths (Studio links them round the
       outline, connect_monotonic_regions; a thin band at a slant has its lines side by side without overlapping - the Gulf logo's rim) */
    var tol = 3 * w;
    var touch = function (u, v) { return u.t0 <= v.t1 + tol && v.t0 <= u.t1 + tol; };
    /* neighbours on the next line and the line before */
    lines.forEach(function (k, li) {
      var nxt = li + 1 < lines.length && lines[li + 1] === k + 1 ? byLine[k + 1] : [];
      byLine[k].forEach(function (sg) { sg.right = nxt.filter(function (q) { return touch(sg, q); }); sg.left = sg.left || []; sg.right.forEach(function (q) { (q.left = q.left || []).push(sg); }); });
    });
    /* regions: from a segment, on while it has one neighbour ahead and that one has one behind */
    var regions = [];
    lines.forEach(function (k) {
      byLine[k].forEach(function (sg) {
        if (sg.region != null) return;
        var R = { segs: [], before: [], done: false, id: regions.length };
        regions.push(R);
        var cur = sg;
        while (true) {
          cur.region = R.id; R.segs.push(cur);
          if (cur.right.length !== 1 || cur.right[0].left.length !== 1 || cur.right[0].region != null) break;
          cur = cur.right[0];
        }
      });
    });
    /* a region waits for every region its first segment touches on the line before */
    regions.forEach(function (R) { (R.segs[0].left || []).forEach(function (q) { if (R.before.indexOf(q.region) < 0 && q.region !== R.id) R.before.push(q.region); }); });
    var out = [], here = from, left = regions.length, d2 = function (p, q) { var dx = p[0] - q[0], dy = p[1] - q[1]; return dx * dx + dy * dy; };
    var lastEnd = null, run = null;
    while (left > 0) {
      var best = null, bd = Infinity, bflip = false;
      regions.forEach(function (R) {
        if (R.done || R.before.some(function (b) { return !regions[b].done; })) return;
        var f = R.segs[0], da = here ? d2(here, f.a) : 0, db = here ? d2(here, f.b) : 0;
        if (da < bd) { bd = da; best = R; bflip = false; }
        if (db < bd) { bd = db; best = R; bflip = true; }
      });
      if (!best) best = regions.filter(function (R) { return !R.done; })[0];       /* a cycle (cannot be in a monotone decomposition): break it */
      best.done = true; left--;
      var flip = bflip;
      best.segs.forEach(function (sg) {
        var p0 = flip ? sg.b : sg.a, p1 = flip ? sg.a : sg.b;
        var near = lastEnd && d2(lastEnd, p0) <= join * join;
        if (join > 0 && run && near) run.pts.push(p0, p1);                         /* 'monotonic': the connector laid */
        else {
          run = { pts: [p0, p1] };
          /* to the next line without a stop: within 3 line widths (Studio's join), or - a 'monotonic' fill, whose regions Studio joins round the
             outline - any move under TOP_GLIDE_MM that stays inside the piece */
          if (lastEnd && (d2(lastEnd, p0) <= 9 * w * w ||
              (join > 0 && edge && d2(lastEnd, p0) <= TOP_GLIDE_MM * TOP_GLIDE_MM && inside(edge, (lastEnd[0] + p0[0]) / 2, (lastEnd[1] + p0[1]) / 2) && !crossesOutline(edge, lastEnd, p0)))) run.glide = true;
          out.push(run);
        }
        if (join <= 0) run = null;
        lastEnd = p1; flip = !flip;
      });
      here = lastEnd;
    }
    return out;
  }

  /* A TOP SURFACE, ONE RUN A PIECE WHERE IT CAN BE (the owner's Gulf logo, 2026-11-23). Every place a top run stops is a retraction, a wipe, a lift
     and a prime on the finished face - a mark. The layer's top was filled as one lot, the nearest free line next: the nozzle came into a letter
     part way along its lines, swept to one end and had to come back for the rest - the l (a plain rectangle) in two runs, the f in five. Now
     each piece of the top is filled on its own, the nearest piece next, and begun at whichever of its two outermost lines is nearer: a plain
     shape is one zig-zag from end to end. (Ending a run on a long line, tried first, only moved the wipe from the corner into the middle of the
     letter, a scar across it - the owner's next print.) */
  function topRuns(g, cs, angle, spacing, join, hull, L) {
    var lastOf = function (pa) { return pa.closed ? pa.pts[0] : pa.pts[pa.pts.length - 1]; };
    var here = L.paths.length ? lastOf(L.paths[L.paths.length - 1]) : null;
    var pieces = g.parts(cs).map(function (pc) { var sg = scanFill(g.polys(pc), angle, spacing, 0); sg.edge = g.polys(g.offset(pc, spacing / 2)); return sg; }).filter(function (sg) { return sg.length; });
    var out = [];
    while (pieces.length) {
      var bi = 0, bp = null, bd = Infinity;
      pieces.forEach(function (sg, k) {
        [sg[0].a, sg[0].b, sg[sg.length - 1].a, sg[sg.length - 1].b].forEach(function (p) {
          var d = here ? Math.hypot(p[0] - here[0], p[1] - here[1]) : 0;
          if (d < bd) { bd = d; bi = k; bp = p; }
        });
      });
      var runs = connect(pieces[bi], join, hull, bp), edge = pieces[bi].edge;
      pieces.splice(bi, 1);
      /* a piece that still takes more than one run (a concave one: the G, the f) goes from run to run inside itself without a stop - a short move
         that crosses no edge of the piece, at the layer's height, nothing retracted (path.glide; Studio's top goes from line to line the same way) */
      runs.forEach(function (r, k) {
        if (k) { var a = runs[k - 1].pts[runs[k - 1].pts.length - 1], b = r.pts[0];
          if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= TOP_GLIDE_MM && inside(edge, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2) && !crossesOutline(edge, a, b)) r.glide = true; }
        out.push(r);
      });
      if (runs.length) here = runs[runs.length - 1].pts[runs[runs.length - 1].pts.length - 1];
    }
    return out;
  }

  function connect(segs, maxLen, hull, startAt) {
    var n = segs.length;
    if (!n) return [];
    var used = new Uint8Array(n);
    var paths = [];
    var cur = startAt || segs[0].a;
    var d2 = function (p, q) { var dx = p[0] - q[0], dy = p[1] - q[1]; return dx * dx + dy * dy; };
    var left = n;
    var path = null;
    var maxLen2 = maxLen * maxLen;
    while (left > 0) {
      var best = -1, bd = Infinity, flip = false;
      for (var i = 0; i < n; i++) {
        if (used[i]) continue;
        var da = d2(cur, segs[i].a), db = d2(cur, segs[i].b);
        if (da < bd) { bd = da; best = i; flip = false; }
        if (db < bd) { bd = db; best = i; flip = true; }
      }
      var sg = segs[best];
      var s0 = flip ? sg.b : sg.a, s1 = flip ? sg.a : sg.b;
      var join = path && bd <= maxLen2 &&
        (!hull || (inside(hull, (cur[0] + s0[0]) / 2, (cur[1] + s0[1]) / 2) && (bd < 1 || !crossesOutline(hull, cur, s0))));
      if (join) path.pts.push(s0, s1);
      else { path = { closed: false, pts: [s0, s1] }; paths.push(path); }
      used[best] = 1; left--;
      cur = s1;
    }
    return paths;
  }

  // ===========================================================================
  // Concentric fill - rings that follow the region's outline
  // ===========================================================================

  /* Measured on a real Bambu Studio 02.09 slice (concentric.gcode.3mf: ten flat shapes, A1 mini, 0.4 nozzle, 0.2 layers, every surface and the
     solid infill concentric; docs/SLICER.md "Concentric"):
       - the outermost ring lies half a line spacing inside the fill region, each next one a whole spacing further in (0.377 at 0.42 / 0.2, 0.457
         at the first layer's 0.5): every ring but the innermost has the nominal width;
       - the middle takes up what the spacing does not divide: the beads across the region are its width over the spacing, rounded, and the last
         one or two share the remainder - an even count ends in a ring wider or narrower than the rest (0.354 - 0.63 against 0.42 / 0.5), an odd
         count in one line down the middle (0.55 - 0.69);
       - the rings print from the middle outward, each starting beside the last one's start (the seams in a row). */
  var CONCENTRIC_DOT_MM = 0.1;        // a middle with no length (a disc's) is a dot this long: the reference's is 0.11
  var CONCENTRIC_WIDTH_STEP_MM = 0.04; // a middle line's width follows the room along it in steps (the reference's: 0.556, 0.600, 0.643, 0.686)

  /** How deep a piece is: the largest inset that leaves something of it, within (0, hi]. */
  function insetDepth(g, cs, hi) {
    var lo = 0;
    for (var k = 0; k < 14; k++) {
      var mid = (lo + hi) / 2;
      if (g.isEmpty(g.offset(cs, -mid))) hi = mid; else lo = mid;
    }
    return lo;
  }

  /** Distance from a point to the outline of polys. */
  function outlineDistance(polys, x, y) {
    var best = Infinity;
    for (var k = 0; k < polys.length; k++) {
      var P = polys[k], n = P.length;
      for (var i = 0; i < n; i++) {
        var a = P[i], b = P[(i + 1) % n];
        var dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
        var t = l2 > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2)) : 0;
        var d = Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
        if (d < best) best = d;
      }
    }
    return best;
  }

  /** A closed ring turned to start at its point nearest `at` (a new vertex where that falls inside an edge). */
  function ringFrom(pts, at) {
    var n = pts.length, best = Infinity, bi = 0, bt = 0;
    for (var i = 0; i < n; i++) {
      var a = pts[i], b = pts[(i + 1) % n];
      var dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
      var t = l2 > 0 ? Math.max(0, Math.min(1, ((at[0] - a[0]) * dx + (at[1] - a[1]) * dy) / l2)) : 0;
      var d = Math.hypot(at[0] - a[0] - t * dx, at[1] - a[1] - t * dy);
      if (d < best) { best = d; bi = i; bt = t; }
    }
    var out = [], a0 = pts[bi], b0 = pts[(bi + 1) % n];
    if (bt > 1e-6 && bt < 1 - 1e-6) out.push([a0[0] + bt * (b0[0] - a0[0]), a0[1] + bt * (b0[1] - a0[1])]);
    else if (bt <= 1e-6) bi = (bi + n - 1) % n;
    for (var k = 1; k <= n; k++) out.push(pts[(bi + k) % n]);
    return out;
  }

  /**
   * A region filled with rings parallel to its outline -> [{ closed, pts, width }], in print order (from each middle outward).
   *   w, h      the line's width and the layer's height
   *   pitch     ring to ring; the bead spacing for a solid fill, wider for a sparse one
   *   solid     the middle shares out the remainder (above); a sparse fill's rings stop where the next does not fit
   *   startAt   where the nozzle comes from, for the first seam
   */
  function concentricFill(g, cs, w, h, pitch, solid, startAt) {
    if (g.isEmpty(cs)) return [];
    var s = spacingOf(w, h), fat = w - s, out = [];
    var rings = function (c, inset, width) {
      g.polys(g.offset(c, -inset)).forEach(function (pl) { if (pl.length > 2) out.push({ closed: true, pts: pl, width: width }); });
    };
    /* one line down the middle of a piece 2r across at its widest, as wide as the room along it */
    var middle = function (c, r) {
      var polys = g.polys(c), wMid = 2 * r + fat;
      var med = medialPaths(polys, wMid, []);
      if (!med) {
        var core = g.polys(g.offset(c, -r * 0.98))[0] || polys[0], cx = 0, cy = 0;
        core.forEach(function (q) { cx += q[0] / core.length; cy += q[1] / core.length; });
        out.push({ closed: false, pts: [[cx - CONCENTRIC_DOT_MM / 2, cy], [cx + CONCENTRIC_DOT_MM / 2, cy]], width: wMid });
        return;
      }
      med.forEach(function (pa) {
        var pts = pa.closed ? pa.pts.concat([pa.pts[0]]) : pa.pts, run = null;
        for (var i = 0; i + 1 < pts.length; i++) {
          var a = pts[i], b = pts[i + 1], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (2 * w)));
          for (var k = 0; k < n; k++) {
            var p0 = [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n], p1 = [a[0] + (b[0] - a[0]) * (k + 1) / n, a[1] + (b[1] - a[1]) * (k + 1) / n];
            var room = 2 * outlineDistance(polys, (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2);
            var wk = room < 0.5 * s ? 0 : Math.round((Math.min(room, 2 * r) + fat) / CONCENTRIC_WIDTH_STEP_MM) * CONCENTRIC_WIDTH_STEP_MM;
            if (Math.abs(wk - wMid) < CONCENTRIC_WIDTH_STEP_MM) wk = wMid;
            if (run && run.width === wk) run.pts.push(p1);
            else { run = wk > 0 ? { closed: false, pts: [p0, p1], width: wk } : null; if (run) out.push(run); }
          }
        }
      });
    };
    /* the beads across a middle x spacings wide: a pair of rings takes up to 2.75 before a line goes between them (the reference's hexagon top
       keeps two at 2.50; its rectangle's first layer has two at 1.70) */
    var beads = function (x) { return x < 0.5 ? 0 : x < 1.5 ? 1 : x < 2.75 ? 2 : x < 3.5 ? 3 : 4; };
    /* a piece less than a spacing deep: nothing, a line, or one ring of its own width */
    var last = function (c, r) {
      var n = beads(2 * r / s);
      if (n === 1) middle(c, r);
      else if (n >= 2) rings(c, r / 2, r + fat);
    };
    var fill = function (c) {
      if (solid && g.isEmpty(g.offset(c, -2 * s))) {
        var r = insetDepth(g, c, 2 * s);
        if (beads(2 * r / s) <= 2) { last(c, r); return; }
        g.parts(g.offset(c, -s)).forEach(function (d) { last(d, insetDepth(g, d, s)); });
        rings(c, s / 2, w);
        return;
      }
      var ring = g.offset(c, -s / 2);
      if (g.isEmpty(ring)) return;
      g.parts(g.offset(c, -pitch)).forEach(fill);
      rings(c, s / 2, w);
    };
    g.parts(cs).forEach(fill);
    var cur = startAt || null;
    out.forEach(function (p) {
      if (p.closed) { if (cur) p.pts = ringFrom(p.pts, cur); cur = p.pts[0]; }
      else {
        var e = p.pts[p.pts.length - 1];
        if (cur && Math.hypot(e[0] - cur[0], e[1] - cur[1]) < Math.hypot(p.pts[0][0] - cur[0], p.pts[0][1] - cur[1])) p.pts.reverse();
        cur = p.pts[p.pts.length - 1];
      }
    });
    return out;
  }

  // ===========================================================================
  // Archimedean chords - one spiral, cut to the region
  // ===========================================================================

  /* Measured on a real Bambu Studio 02.09 slice (archimedeanchords.gcode.3mf: the ten shapes of the concentric plate, 9.8 mm tall, every pattern
     Archimedean chords; docs/SLICER.md "Archimedean chords"):
       - one spiral a fill: from its centre a straight stroke one pitch long at 135 degrees, then counter-clockwise outward, a pitch further out
         with every turn - the same on every layer (it is not turned with the layer);
       - the pitch is the bead spacing in a solid fill (0.377 at 0.42 / 0.2) and the spacing over the density in a sparse one (2.713 at 0.45, 15 %);
       - a solid fill's centre is the middle of the region's box in the frame turned 45 degrees (the infill direction); a sparse fill's is the
         middle of the object's own box, so every sparse layer lies on the one below;
       - the spiral is cut where it leaves the region; in a sparse fill the cut ends are joined along the walls. */
  var SPIRAL_START_DEG = 135;
  var SPIRAL_SAG_MM = 0.01;           // the spiral as a polyline: no further than this from the true curve

  /** The middle of polys' bounding box in the frame turned by angle (rad). */
  function turnedBoxCentre(polys, angle) {
    var c = Math.cos(angle), s = Math.sin(angle), u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    polys.forEach(function (P) { P.forEach(function (q) {
      var u = q[0] * c + q[1] * s, v = -q[0] * s + q[1] * c;
      if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
    }); });
    var um = (u0 + u1) / 2, vm = (v0 + v1) / 2;
    return [um * c - vm * s, um * s + vm * c];
  }

  /**
   * An open polyline cut to the inside of polys (even-odd) -> its pieces in the line's own order:
   * [{ pts, a, b }], a / b where the piece starts / ends on the outline ({ p: polygon, e: edge, t: along it }) or null (the line's own end).
   */
  function clipLine(pts, polys) {
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, ne = 0;
    polys.forEach(function (P) { ne += P.length; P.forEach(function (q) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; }); });
    if (!ne || pts.length < 2) return [];
    /* the outline's edges on a grid, so a segment meets only the edges near it */
    var cell = Math.max(0.5, Math.sqrt((x1 - x0) * (y1 - y0) / Math.max(1, ne)) * 2), nx = Math.max(1, Math.ceil((x1 - x0) / cell)), ny = Math.max(1, Math.ceil((y1 - y0) / cell));
    var grid = new Map(), cx = function (x) { var i = Math.floor((x - x0) / cell); return i < 0 ? 0 : i >= nx ? nx - 1 : i; }, cy = function (y) { var j = Math.floor((y - y0) / cell); return j < 0 ? 0 : j >= ny ? ny - 1 : j; };
    var E = [];
    polys.forEach(function (P, pi) {
      for (var e = 0; e < P.length; e++) {
        var a = P[e], b = P[(e + 1) % P.length], id = E.length;
        E.push({ p: pi, e: e, a: a, b: b });
        for (var i = cx(Math.min(a[0], b[0])); i <= cx(Math.max(a[0], b[0])); i++) for (var j = cy(Math.min(a[1], b[1])); j <= cy(Math.max(a[1], b[1])); j++) {
          var k = j * nx + i, l = grid.get(k);
          if (!l) grid.set(k, l = []);
          l.push(id);
        }
      }
    });
    var isIn = insideIndex(polys), seen = new Int32Array(E.length).fill(-1), out = [], cur = null;
    for (var n = 0; n + 1 < pts.length; n++) {
      var A = pts[n], B = pts[n + 1], dx = B[0] - A[0], dy = B[1] - A[1];
      if (Math.max(A[0], B[0]) < x0 || Math.min(A[0], B[0]) > x1 || Math.max(A[1], B[1]) < y0 || Math.min(A[1], B[1]) > y1) { if (cur) { out.push(cur); cur = null; } continue; }
      var cuts = [];
      for (var i2 = cx(Math.min(A[0], B[0])); i2 <= cx(Math.max(A[0], B[0])); i2++) for (var j2 = cy(Math.min(A[1], B[1])); j2 <= cy(Math.max(A[1], B[1])); j2++) {
        var l2 = grid.get(j2 * nx + i2);
        if (!l2) continue;
        for (var q = 0; q < l2.length; q++) {
          var id2 = l2[q];
          if (seen[id2] === n) continue;
          seen[id2] = n;
          var ed = E[id2], ex = ed.b[0] - ed.a[0], ey = ed.b[1] - ed.a[1], den = dx * ey - dy * ex;
          if (Math.abs(den) < 1e-14) continue;
          var t = ((ed.a[0] - A[0]) * ey - (ed.a[1] - A[1]) * ex) / den, u = ((ed.a[0] - A[0]) * dy - (ed.a[1] - A[1]) * dx) / den;
          if (t > 0 && t < 1 && u >= 0 && u < 1) cuts.push({ t: t, p: ed.p, e: ed.e, u: u });
        }
      }
      cuts.sort(function (c1, c2) { return c1.t - c2.t; });
      var t0 = 0, h0 = null;
      for (var c = 0; c <= cuts.length; c++) {
        var t1 = c < cuts.length ? cuts[c].t : 1, h1 = c < cuts.length ? cuts[c] : null;
        if (t1 - t0 > 1e-12) {
          var tm = (t0 + t1) / 2;
          if (isIn(A[0] + dx * tm, A[1] + dy * tm)) {
            if (!cur) cur = { pts: [[A[0] + dx * t0, A[1] + dy * t0]], a: h0 ? { p: h0.p, e: h0.e, t: h0.u } : null, b: null };
            cur.pts.push([A[0] + dx * t1, A[1] + dy * t1]);
            cur.b = h1 ? { p: h1.p, e: h1.e, t: h1.u } : null;
          } else if (cur) { out.push(cur); cur = null; }
        }
        t0 = t1; h0 = h1;
      }
    }
    if (cur) out.push(cur);
    return out;
  }

  /**
   * A polygon's outline as a track: where a hit lies along it, and the points passed walking it.
   *   pos(h)            mm from vertex 0 to the hit { e, t }
   *   walk(h, dir, d)   the points from the hit on, d mm the way dir (+1 with the vertices, -1 against), the hit itself left out
   */
  function outlineTrack(P) {
    var n = P.length, cum = [0];
    for (var i = 0; i < n; i++) cum.push(cum[i] + Math.hypot(P[(i + 1) % n][0] - P[i][0], P[(i + 1) % n][1] - P[i][1]));
    var total = cum[n];
    var at = function (pos) {
      pos = ((pos % total) + total) % total;
      var lo = 0, hi = n - 1;
      while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (cum[mid] <= pos) lo = mid; else hi = mid - 1; }
      var l = cum[lo + 1] - cum[lo], t = l > 0 ? (pos - cum[lo]) / l : 0, a = P[lo], b = P[(lo + 1) % n];
      return { e: lo, pt: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] };
    };
    return {
      total: total,
      pos: function (h) { return cum[h.e] + h.t * (cum[h.e + 1] - cum[h.e]); },
      walk: function (h, dir, d) {
        var p0 = cum[h.e] + h.t * (cum[h.e + 1] - cum[h.e]), end = at(p0 + dir * d), out = [], e = h.e, guard = 0;
        if (dir > 0) { while (e !== end.e && guard++ <= n) { e = (e + 1) % n; out.push(P[e]); } }
        else { while (e !== end.e && guard++ <= n) { out.push(P[e]); e = (e - 1 + n) % n; } }
        if (h.e === end.e && d > cum[h.e + 1] - cum[h.e]) return out;      /* all the way round: not asked for */
        out.push(end.pt);
        return out;
      }
    };
  }

  /**
   * A region filled with one Archimedean spiral about `centre` -> [{ closed: false, pts }], from the middle outward.
   *   pitch    turn to turn
   *   linkMm   where the spiral leaves the region and comes back, the two cut ends are joined along the outline, the shorter way round, when
   *            that is no longer than this and no earlier join already runs there (0: never)
   *   hookMm   two ends left unjoined each turn this far along the outline towards the other (Bambu's infill anchor: 4 spacings); 0: none
   *   octagram the spiral of eight-pointed stars in place of the round one (below)
   */
  function spiralFill(polys, centre, pitch, linkMm, hookMm, octagram) {
    if (!polys.length || !(pitch > 0)) return [];
    var R = 0;
    polys.forEach(function (P) { P.forEach(function (q) { var d = Math.hypot(q[0] - centre[0], q[1] - centre[1]); if (d > R) R = d; }); });
    var a0 = SPIRAL_START_DEG * Math.PI / 180, line = [centre.slice()];
    if (octagram) {
      /* THE OCTAGRAM SPIRAL (octagramspiral.gcode: Bambu's, read off the circle's solid layer in spacings from the centre). Ring n is an
         eight-pointed star: its sides lie n spacings from the centre's axes (so ring to ring is one spacing), its points n (1 + sqrt 2) out,
         its notches n sqrt 2 out on the axes. From the centre the first stroke goes to (-1, 1) - 135 degrees, as the round spiral's - and each
         ring ends on the +Y axis, from where the line steps out to the next ring's first corner. The same on every layer. */
      var q2 = Math.SQRT2, at = function (x, y) { line.push([centre[0] + x * pitch, centre[1] + y * pitch]); };
      for (var n = 1; ; n++) {
        var k = n * (1 + q2), m = n * q2;
        if (n > 1) at(-n, (n - 1) * q2 + n);
        at(-n, n); at(-k, n); at(-m, 0); at(-k, -n); at(-n, -n); at(-n, -k); at(0, -m); at(n, -k); at(n, -n); at(k, -n); at(m, 0); at(k, n); at(n, n); at(n, k); at(0, m);
        if (n * pitch > R + pitch) break;                                         /* the star's sides are past the region's furthest point */
      }
    } else for (var phi = 0; ;) {
      var r = pitch * (1 + phi / (2 * Math.PI));
      line.push([centre[0] + r * Math.cos(a0 + phi), centre[1] + r * Math.sin(a0 + phi)]);
      if (r > R + pitch) break;
      phi += Math.min(0.35, Math.sqrt(8 * SPIRAL_SAG_MM / r));
    }
    var tracks = polys.map(function () { return null; }), used = polys.map(function () { return []; });
    var track = function (p) { return tracks[p] || (tracks[p] = outlineTrack(polys[p])); };
    /* how far the outline is free from pos the way dir, up to want */
    var freeFrom = function (p, pos, dir, want) {
      var T = track(p), best = want;
      used[p].forEach(function (iv) {
        var d0 = (((dir > 0 ? iv[0] - pos : pos - iv[1]) % T.total) + T.total) % T.total;      /* to the stretch's near end */
        var inside = ((((pos - iv[0]) % T.total) + T.total) % T.total) < iv[1] - iv[0] - 1e-9;
        if (inside) best = 0; else if (d0 < best) best = d0;
      });
      return best;
    };
    var take = function (p, pos, dir, len) { used[p].push(dir > 0 ? [pos, pos + len] : [pos - len, pos]); };
    var out = [], path = null, last = null;
    clipLine(line, polys).forEach(function (pc) {
      if (pathLength(pc.pts, false) < pitch / 8 && pc.a && pc.b) return;       /* a nick at a corner */
      var joined = false;
      if (path && last.b && pc.a && last.b.p === pc.a.p && (linkMm > 0 || hookMm > 0)) {
        var p = pc.a.p, T = track(p), pf = T.pos(last.b), pt = T.pos(pc.a);
        var fw = (((pt - pf) % T.total) + T.total) % T.total, dir = fw <= T.total - fw ? 1 : -1, len = dir > 0 ? fw : T.total - fw;
        if (len <= linkMm && freeFrom(p, pf, dir, len) >= len - 1e-9) {
          var way = T.walk(last.b, dir, len);
          way.pop();                                                             /* the far end is the next piece's first point */
          path.pts = path.pts.concat(way, pc.pts);
          take(p, pf, dir, len);
          joined = true;
        } else if (hookMm > 0) {
          var h1 = Math.min(freeFrom(p, pf, dir, hookMm), len / 2), h2 = Math.min(freeFrom(p, pt, -dir, hookMm), len / 2);
          if (h1 > hookMm / 4) { path.pts = path.pts.concat(T.walk(last.b, dir, h1)); take(p, pf, dir, h1); }
          if (h2 > hookMm / 4) { pc = { pts: T.walk(pc.a, -dir, h2).reverse().concat(pc.pts), a: pc.a, b: pc.b }; take(p, pt, -dir, h2); }
        }
      }
      if (!joined) { path = { closed: false, pts: pc.pts }; out.push(path); }
      last = pc;
    });
    return out;
  }

  // ===========================================================================
  // Hilbert curve - one space-filling line, cut to the region
  // ===========================================================================

  /* Measured on a real Bambu Studio 02.09 slice (hilbertcurve_3dhoneycomb.gcode.3mf: the concentric plate's shapes, every surface and the solid
     infill Hilbert curve; docs/SLICER.md "Hilbert curve"):
       - the curve runs on a square grid one bead spacing apart (0.377 at 0.42 / 0.2), turned 135 degrees: every stroke lies at 45 or 135;
       - it is the plain Hilbert curve of the smallest power of two that covers the region (128 across on every shape of the plate), its first
         corner at the low corner of the region's box in that frame - Bambu's region, which lies 0.85 x half the difference of the wall's spacing
         and the fill's outside this slicer's (0.013 mm at 0.45 / 0.42: the concentric rings' measure, found again in the grid's phase);
       - the same on every layer; cut where it leaves the region. */
  var HILBERT_FRAME_DEG = 135;

  /** The d-th point of the Hilbert curve on an n x n grid (n a power of two): from (0, 0) to (n - 1, 0). */
  function hilbertPoint(n, d) {
    var x = 0, y = 0, t = d;
    for (var sN = 1; sN < n; sN *= 2) {
      var rx = 1 & (t / 2), ry = 1 & (t ^ rx);
      if (ry === 0) {
        if (rx === 1) { x = sN - 1 - x; y = sN - 1 - y; }
        var tmp = x; x = y; y = tmp;
      }
      x += sN * rx; y += sN * ry;
      t = Math.floor(t / 4);
    }
    return [x, y];
  }

  /**
   * A region filled with the Hilbert curve -> [{ closed: false, pts }], in the curve's order.
   *   step     grid line to grid line
   *   linkMm   cut ends are joined along the outline when that is no longer than this (0: never)
   *   edgeMm   the first grid lines lie this far outside the region's box (above)
   */
  /*   frame    { a, yAt }: the grid turned to angle a (rad) instead, and its blocks of four lines starting at yAt along the frame's Y - the
   *            layers built above a wave as it goes (waveBuildUp): their strips' edges fall between blocks, so a strip is whole blocks */
  function hilbertFill(polys, step, linkMm, edgeMm, frame) {
    if (!polys.length || !(step > 0)) return [];
    var a = frame ? frame.a : HILBERT_FRAME_DEG * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a);
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    polys.forEach(function (P) { P.forEach(function (q) {
      var X = q[0] * c + q[1] * sn, Y = -q[0] * sn + q[1] * c;
      if (X < x0) x0 = X; if (X > x1) x1 = X; if (Y < y0) y0 = Y; if (Y > y1) y1 = Y;
    }); });
    var need = Math.ceil(Math.max(x1 - x0, y1 - y0) / step) + 1, n = 2;
    while (n < need) n *= 2;
    if (n > 4096) return [];                                   /* 16 million strokes: not a fill */
    x0 -= edgeMm || 0; y0 -= edgeMm || 0;
    if (frame) {                                               /* a block's first line half a step past yAt, some whole blocks under the box */
      y0 = frame.yAt + step / 2 + Math.floor((y0 - frame.yAt - step / 2) / (4 * step)) * 4 * step;
      need = Math.ceil(Math.max(x1 - x0, y1 - y0) / step) + 1; n = 2;
      while (n < need) n *= 2;
      if (n > 4096) return [];
    }
    var ox = x0, oy = y0;
    /* the curve, straight runs as one stroke; only the part of it that can reach the box is made */
    var cols = Math.ceil((x1 - x0) / step) + 1, rows = Math.ceil((y1 - y0) / step) + 1;
    var pieces = [], line = null, prev = null;
    var visit = function (X, Y, size, d0) {
      /* a quadrant wholly off the box is skipped: the line breaks there */
      if (X >= cols || Y >= rows) { line = null; return; }
      if (size === 1) {
        var pt = hilbertPoint(n, d0);
        if (!line) { line = [pt]; pieces.push(line); }
        else if (line.length >= 2 && (line[line.length - 2][0] === pt[0] && prev[0] === pt[0] || line[line.length - 2][1] === pt[1] && prev[1] === pt[1])) line[line.length - 1] = pt;
        else line.push(pt);
        prev = pt;
        return;
      }
      var h = size / 2, q = h * h;
      for (var k = 0; k < 4; k++) { var cnr = hilbertPoint(n, d0 + k * q); visit(Math.floor(cnr[0] / h) * h, Math.floor(cnr[1] / h) * h, h, d0 + k * q); }
    };
    visit(0, 0, n, 0);
    var out = [], path = null, last = null, tracks = polys.map(function () { return null; });
    pieces.forEach(function (ln) {
      if (ln.length < 2) return;
      var world = ln.map(function (g2) { var X = ox + g2[0] * step, Y = oy + g2[1] * step; return [X * c - Y * sn, X * sn + Y * c]; });
      clipLine(world, polys).forEach(function (pc) {
        var joined = false;
        if (path && linkMm > 0 && last.b && pc.a && last.b.p === pc.a.p) {
          var T = tracks[pc.a.p] || (tracks[pc.a.p] = outlineTrack(polys[pc.a.p])), pf = T.pos(last.b), pt2 = T.pos(pc.a);
          var fw = (((pt2 - pf) % T.total) + T.total) % T.total, dir = fw <= T.total - fw ? 1 : -1, len = dir > 0 ? fw : T.total - fw;
          if (len <= linkMm) { var way = T.walk(last.b, dir, len); way.pop(); path.pts = path.pts.concat(way, pc.pts); joined = true; }
        }
        if (!joined) { path = { closed: false, pts: pc.pts }; out.push(path); }
        last = pc;
      });
    });
    return out;
  }

  // ===========================================================================
  // Motif fills - wave scales, herringbone, chevron: NSO's own, no Studio pattern behind them
  // ===========================================================================

  /* Three solid fills drawn as a motif repeated over the plate (the owner, 2026-12-22: "custom infill/layer patterns ... made available for
     the wave tests" - a seigaiha print and a herringbone / chevron chart). Every line one bead spacing from the next, so each is a solid layer:
       - wavescales   rows of round scales, each row half a radius up from the last and a radius along; a scale is the half rings about its
                      centre, one spacing apart, cut where the scales of the rows in front lie over it. Laid ring to ring, there and back;
       - herringbone  planks HERRINGBONE_ASPECT widths long, each at a right angle to the next, stepping up a staircase; a plank is the lines
                      along it, there and back as one stroke;
       - chevron      lines that turn a right angle every `size` mm, each nested in the last.
     sizeMm: the scale's radius / twice a plank's width / one leg of the chevron across. The motif sits on the plate's own grid (origin), so
     every layer's - and every strip's of a layer built above a wave - is the one drawing, cut to the region. */
  /*   - fishbone     a spine of FISH_SPINE lines up the middle, from what holds the wave to its tip, and ribs off both its sides at 45 degrees, swept
                      back: arrowheads pointing at the tip, so at the tip's corners the ribs run ACROSS the corner, not into it (the owner's
                      sketch, 2026-12-24, against the corners curling up). Not a repeated motif: one drawing a piece, mid its middle. */
  var MOTIF_PATTERNS = { wavescales: 1, herringbone: 1, chevron: 1, fishbone: 1 };
  var FISH_SPINE = 3;                 // lines side by side in a fishbone's spine
  var MOTIF_SAG_MM = 0.01;            // a ring as a polyline: no further than this from the true arc
  var MOTIF_LAP = 0.3;                // a scale's rings run this much of a spacing short of touching the scale in front (bead edge to bead edge: 0.5)
  var HERRINGBONE_ASPECT = 3;         // a plank's length in widths
  var MOTIF_MAX_CELLS = 250000;       // more motifs than this over a region: not a fill

  /**
   * polys filled with a motif -> [{ closed: false, pts }] in laying order.
   *   s       bead spacing;  sizeMm  the motif's size (above);  angle  the frame's turn (rad);  origin  the plate's grid origin [x, y]
   *   linkMm  two strokes whose ends are no further apart than this are one, when the join stays inside
   *   startAt where the nozzle is: the nearest stroke goes first
   *   half    the drawing moved half a motif along the frame's X (a scale's radius, a chevron's leg): over a wave every layer points the
   *           way the waves grow, and every other layer is laid so - its lines across those of the layer under it, not on them
   */
  /*   grow    over a wave: the angle of the frame whose +Y the waves grow along (waveBuildFrame's a). The strokes are then laid out along it,
   *           never nearest first - chevron line by line, herringbone plank by plank in bands a plank's width deep, each plank begun at its
   *           end nearer what holds the wave (the owner, 2026-12-22: "super important for the waves to grow, as the bottom band is highly
   *           fragile to just the wrong touch"). null: nearest first from startAt */
  /*   mid     fishbone: where its spine runs, across the frame (waveBuildFrame's mid); null: the middle of the region */
  function motifFill(polys, kind, s, sizeMm, angle, origin, linkMm, startAt, half, grow, mid) {
    if (!polys.length || !(s > 0) || !MOTIF_PATTERNS[kind]) return [];
    var c = Math.cos(angle), sn = Math.sin(angle), og = origin || [0, 0], ox = og[0] * c + og[1] * sn, oy = -og[0] * sn + og[1] * c;
    var size = sizeMm > 0 ? sizeMm : 4, groups = [], mod = function (a, n) { return ((a % n) + n) % n; };
    if (half) ox += kind === 'wavescales' ? Math.max(2, Math.round(size / s)) * s : kind === 'chevron' ? Math.max(2 * s, size) : 0;
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    polys.forEach(function (P) { P.forEach(function (q) {
      var X = q[0] * c + q[1] * sn - ox, Y = -q[0] * sn + q[1] * c - oy;
      if (X < x0) x0 = X; if (X > x1) x1 = X; if (Y < y0) y0 = Y; if (Y > y1) y1 = Y;
    }); });
    if (!(x1 > x0) || !(y1 > y0)) return [];
    if (kind === 'wavescales') {
      var N = Math.max(2, Math.round(size / s)), R = N * s, Rc = R + MOTIF_LAP * s, Rc2 = Rc * Rc, half = R / 2;
      if ((x1 - x0 + 2 * R) * (y1 - y0 + R) / (R * R) > MOTIF_MAX_CELLS) return [];
      /* a point of a scale in row j is covered when a scale of a row in front (below) lies over it */
      var hidden = function (px, py, j) {
        for (var dj = 1; dj <= 4; dj++) {
          var jj = j - dj, cy = jj * half, dy = py - cy;
          if (dy > Rc) break;
          var odd = mod(jj, 2), ii = Math.round((px / R - odd) / 2);
          for (var di = -1; di <= 1; di++) { var dx = px - (2 * (ii + di) + odd) * R; if (dx * dx + dy * dy < Rc2) return true; }
        }
        return false;
      };
      for (var j = Math.ceil((y0 - R) / half); j * half <= y1; j++) {
        var oddJ = mod(j, 2), row = [];
        for (var i = Math.ceil(((x0 - R) / R - oddJ) / 2); (2 * i + oddJ) * R <= x1 + R; i++) {
          var cx = (2 * i + oddJ) * R, cyJ = j * half, lines = [];
          for (var k = 0; k < N; k++) {
            var r = R - s / 2 - k * s, n = Math.max(4, Math.ceil(Math.PI / Math.min(0.3, Math.sqrt(8 * MOTIF_SAG_MM / r))));
            var at = function (th) { return [cx + r * Math.cos(th), cyJ + r * Math.sin(th)]; };
            var vis = function (th) { var p = at(th); return !hidden(p[0], p[1], j); };
            /* where the ring goes under a scale in front, to a thousandth of a step */
            var edge = function (tv, th) { for (var b = 0; b < 12; b++) { var tm = (tv + th) / 2; if (vis(tm)) tv = tm; else th = tm; } return tv; };
            var run = null, runs = [], was = false;
            for (var q = 0; q <= n; q++) {
              var th = Math.PI * q / n, v = vis(th);
              if (v && !was) { run = q ? [at(edge(th, Math.PI * (q - 1) / n))] : []; runs.push(run); }
              if (v) run.push(at(th));
              else if (was) run.push(at(edge(Math.PI * (q - 1) / n, th)));
              was = v;
            }
            if (k % 2) { runs.reverse(); runs.forEach(function (rn) { rn.reverse(); }); }
            runs.forEach(function (rn) { if (rn.length > 1) lines.push(rn); });
          }
          lines.reverse();                                                        /* from the scale's middle out to its rim */
          if (lines.length) row.push(lines);
        }
        if (mod(j, 2)) row.reverse();
        row.forEach(function (gp) { groups.push(gp); });
      }
    } else if (kind === 'herringbone') {
      var m = Math.max(2, Math.round(size / 2 / s)), W = m * s, K = HERRINGBONE_ASPECT, len = K * W;
      if ((x1 - x0 + 2 * len) * (y1 - y0 + 2 * len) / (W * len) > MOTIF_MAX_CELLS) return [];
      /* on the squares W across: the square (u, v) starts a plank along X where u + v is a multiple of 2 K, one along Y K further on */
      for (var v2 = Math.floor(y0 / W) - K; v2 * W <= y1; v2++) for (var u = Math.floor(x0 / W) - K; u * W <= x1; u++) {
        var t = mod(u + v2, 2 * K);
        if (t !== 0 && t !== K) continue;
        var ln = [];
        for (var jl = 0; jl < m; jl++) {
          var off = (jl + 0.5) * s, lo = s / 2, hi = len - s / 2, e0 = jl % 2 ? hi : lo, e1 = jl % 2 ? lo : hi;
          if (t === 0) ln.push([u * W + e0, v2 * W + off], [u * W + e1, v2 * W + off]);
          else ln.push([u * W + off, v2 * W + e0], [u * W + off, v2 * W + e1]);
        }
        groups.push([ln]);
      }
      if (grow != null) {
        /* out along the growth: its direction in this frame, the planks in bands W deep along it, each band there and back along the fronts */
        var gx = -Math.sin(grow - angle), gy = Math.cos(grow - angle), pj = function (q) { return q[0] * gx + q[1] * gy; }, sd = function (q) { return q[0] * gy - q[1] * gx; };
        groups.forEach(function (gp) {
          var ln = gp[0], cxm = (ln[0][0] + ln[ln.length - 1][0]) / 2, cym = (ln[0][1] + ln[ln.length - 1][1]) / 2, lo = Infinity;
          ln.forEach(function (q) { var v = pj(q); if (v < lo) lo = v; });
          if (pj(ln[0]) > pj(ln[ln.length - 1])) ln.reverse();
          gp.band = Math.floor(lo / W + 1e-6); gp.side = sd([cxm, cym]);
        });
        groups.sort(function (p1, p2) { return p1.band - p2.band || (((p1.band % 2) + 2) % 2 ? p2.side - p1.side : p1.side - p2.side); });
      }
    } else if (kind === 'fishbone') {
      var xm = mid != null ? mid - ox : (x0 + x1) / 2, pf = s * Math.SQRT2, hw = FISH_SPINE * s / 2, reach = Math.max(x1 - xm, xm - x0) + s, y0f = half ? pf / 2 : 0;
      if ((y1 - y0 + reach) / pf > MOTIF_MAX_CELLS) return [];
      /* the spine, each line the other way to the last; then the ribs a pair at a time from what holds the wave out: in along one, over the
         spine, out along the other - and the next pair back */
      for (var fs = 0; fs < FISH_SPINE; fs++) { var fx = xm - hw + (fs + 0.5) * s, sp = [[fx, y0 - s], [fx, y1 + s]]; if (fs % 2) sp.reverse(); groups.push([sp]); }
      for (var fn = Math.ceil((y0 - y0f) / pf); fn * pf + y0f - reach <= y1; fn++) {
        var fy = fn * pf + y0f, rL = [[xm - reach, fy - reach], [xm - hw, fy - hw]], rR = [[xm + hw, fy - hw], [xm + reach, fy - reach]];
        var pair = mod(fn, 2) ? [rR.reverse(), rL.reverse()] : [rL, rR];
        pair[1].brk = true;                                        /* (over the spine by a step, laying nothing on it) */
        groups.push([pair[0]], [pair[1]]);
      }
    } else {
      var A = Math.max(2 * s, size), p = s * Math.SQRT2, i0 = Math.floor(x0 / A), i1 = Math.ceil(x1 / A);
      if ((y1 - y0 + A) / p * (i1 - i0 + 1) > MOTIF_MAX_CELLS) return [];
      for (var nl = Math.ceil((y0 - A) / p); nl * p <= y1; nl++) {
        var zz = [];
        for (var ia = i0; ia <= i1; ia++) zz.push([ia * A, nl * p + (mod(ia, 2) ? A : 0)]);
        if (mod(nl, 2)) zz.reverse();
        groups.push([zz]);
      }
    }
    /* to the plate, cut to the region, and each stroke joined to the last where that is a short step inside it */
    var link2 = linkMm > 0 ? linkMm * linkMm : 0, paths = [], path = null;
    /* two of a fishbone's ribs that end side by side on the region's edge: the turn between them runs along it, neither in nor out - a retraction
       and a blob at every rib's end without it. In when a point a hair to one side of its middle is, and that side only */
    var alongEdge = function (e, b, d2) {
      if (d2 > 9 * s * s) return false;
      var l = Math.sqrt(d2), nx = -(b[1] - e[1]) / l * 0.02, ny = (b[0] - e[0]) / l * 0.02, mx = (e[0] + b[0]) / 2, my = (e[1] + b[1]) / 2;
      return inside(polys, mx + nx, my + ny) !== inside(polys, mx - nx, my - ny);
    };
    groups.forEach(function (gp) {
      gp.forEach(function (ln) {
        var world = ln.map(function (q) { var X = q[0] + ox, Y = q[1] + oy; return [X * c - Y * sn, X * sn + Y * c]; });
        clipLine(world, polys).forEach(function (pc) {
          if (pathLength(pc.pts, false) < s / 4) return;                        /* a nick at the region's edge */
          var hop = ln.brk; if (hop) { path = null; ln.brk = false; }
          var e = path ? path.pts[path.pts.length - 1] : null, b = pc.pts[0];
          if (e) { var dx = b[0] - e[0], dy = b[1] - e[1], d2 = dx * dx + dy * dy; }
          if (e && d2 <= link2 && (d2 < 1e-12 || (kind === 'fishbone' && alongEdge(e, b, d2)) || (inside(polys, (e[0] + b[0]) / 2, (e[1] + b[1]) / 2) && !crossesOutline(polys, e, b)))) path.pts = path.pts.concat(d2 < 1e-12 ? pc.pts.slice(1) : pc.pts);
          else { path = { closed: false, pts: pc.pts }; if (hop) path.glide = true; paths.push(path); }   /* (glide: over the spine with no retraction) */
        });
      });
    });
    /* WAVE SCALES ARE LAID SCALE BY SCALE, ROW BY ROW along the frame's +Y - over a wave, out from what holds it - each from its middle out to
       its rim (the owner, 2026-12-22: nearest-first "jumping out to them and coming back to fill the gaps between" - "wave by wave") */
    if (kind === 'wavescales' || grow != null) return paths;
    /* ...and laid nearest first from where the nozzle is, a stroke from whichever end is nearer */
    var out = [], cur = startAt || (paths.length ? paths[0].pts[0] : null), used = new Uint8Array(paths.length);
    for (var left = paths.length; left > 0; left--) {
      var best = -1, bd = Infinity, flip = false;
      for (var w = 0; w < paths.length; w++) {
        if (used[w]) continue;
        var pp = paths[w].pts, a0 = pp[0], b0 = pp[pp.length - 1];
        var da = (a0[0] - cur[0]) * (a0[0] - cur[0]) + (a0[1] - cur[1]) * (a0[1] - cur[1]), db = (b0[0] - cur[0]) * (b0[0] - cur[0]) + (b0[1] - cur[1]) * (b0[1] - cur[1]);
        if (da < bd) { bd = da; best = w; flip = false; }
        if (db < bd) { bd = db; best = w; flip = true; }
      }
      used[best] = 1;
      if (flip) paths[best].pts.reverse();
      out.push(paths[best]);
      cur = paths[best].pts[paths[best].pts.length - 1];
    }
    return out;
  }

  // ===========================================================================
  // 3D honeycomb - wavy lines whose waves and direction change with height
  // ===========================================================================

  /* Measured on a real Bambu Studio 02.09 slice (hilbertcurve_3dhoneycomb.gcode.3mf: sparse infill 3D honeycomb, 15 %, 0.45 wide, 0.2 layers,
     over 210 layers; docs/SLICER.md "3D honeycomb"). In the frame turned 45 degrees (the infill direction), about the middle of the object's box:
       - a layer is one family of lines D = 3.579 apart, the middle one through the centre; each line is a square wave with slanted flanks:
         flats D - 2|a| long, a to one side of the line then a to the other, joined by flanks at 45 degrees to the line (so along X or Y on
         the plate); the wave is 2 D long, and next-door lines are mirror images, so they close in on each other and part again: the cells;
       - a, the flats' distance from the line, goes from + D/4 to - D/4 in 10 layers and back in the next 10, a twentieth of D a layer (0.179):
         the lines are straight every 10th layer; going down the lines run along the frame's first axis, coming back up along its second;
       - + D/4 falls on layer 5 (z 1.0), 25, 45...: a quarter of the 20 layers up from the plate.
     D = (1 + sqrt(3)/2) / sqrt(2) x the spacing over the density is fitted to this slice and stated, not known (3.5802 against the measured
     3.5788).
     THE WAVE'S HEIGHT IS A LENGTH, NOT A COUNT OF LAYERS (2026-11-19). The lines are straight every H mm, H = 0.5585 x D (2.000 mm here): a
     second real slice, the owner's anti-vibration feet (bambu_arachne.gcode.3mf: Studio 02.09, 3D honeycomb 10 %, 0.45 / 0.2, no walls, no
     shells), has D 5.369 and its lines straight at z 3.0, 6.0, 9.0 ... - every 15 layers, H = 0.5588 x D again. The rule this replaced, a
     quarter of whole layers rounded up (D / 4h: 4.47 -> 5 here), gave 7 there, straight every 14 layers, and drifted a layer every wave.
     So the wave runs on the print height itself: a quarter is H / 2h layers, 5 here and 7.5 there. */
  var HONEYCOMB3D_SCALE = (1 + Math.sqrt(3) / 2) / Math.SQRT2;
  /* H against the spacing over the density: 2.000 mm at 0.45 / 0.2, 15 % (the first slice) - and so exactly 3.000 at 10 % (the second) */
  var HONEYCOMB3D_HALF = 2 * 0.15 / (0.45 - 0.2 * (1 - Math.PI / 4));

  /** The 3D honeycomb's numbers for a layer: { D, a, family, quarter } - line spacing, the flats' signed distance from their line, 0 (lines along the
   *  frame's first axis) or 1, and the quarter wave in layers. */
  function honeycomb3dAt(spacing, density, layerH, printZ) {
    var D = HONEYCOMB3D_SCALE * spacing / density, H = HONEYCOMB3D_HALF * spacing / density, Q = H / (2 * layerH);
    /* v counts quarter waves from + D/4 (half a straight-to-straight up from the plate): 0 - 2 the frame's first family, 2 - 4 its second */
    var v = (((2 * printZ / H - 1) % 4) + 4) % 4;
    if (Math.abs(v - Math.round(v)) < 1e-6) v = Math.round(v) % 4;      /* a layer on a turning point is on it, not a hair either side */
    return v < 2 ? { D: D, a: D / 4 * (1 - v), family: 0, quarter: Q } : { D: D, a: D / 4 * (-1 + (v - 2)), family: 1, quarter: Q };
  }

  /**
   * A region filled with one layer of the 3D honeycomb -> [{ closed: false, pts }].
   *   centre   the lattice's middle (the object's box's)
   *   angle    the frame (rad): the infill direction
   *   cell     honeycomb3dAt()'s { D, a, family }
   *   linkMm   a line's end is joined to the next line's along the outline when that is no longer than this
   */
  function honeycomb3dFill(polys, centre, angle, cell, linkMm) {
    if (!polys.length || !(cell.D > 0)) return [];
    var c = Math.cos(angle), sn = Math.sin(angle), D = cell.D, T = 2 * D, a = cell.a, A = Math.abs(a), fam = cell.family;
    /* the frame: p along the lines, q across them, from the centre */
    var toPQ = function (pt) { var u = (pt[0] - centre[0]) * c + (pt[1] - centre[1]) * sn, v = -(pt[0] - centre[0]) * sn + (pt[1] - centre[1]) * c; return fam ? [v, u] : [u, v]; };
    var toXY = function (pp, qq) { var u = fam ? qq : pp, v = fam ? pp : qq; return [centre[0] + u * c - v * sn, centre[1] + u * sn + v * c]; };
    var p0 = Infinity, p1 = -Infinity, q0 = Infinity, q1 = -Infinity;
    polys.forEach(function (P) { P.forEach(function (pt) { var r = toPQ(pt); if (r[0] < p0) p0 = r[0]; if (r[0] > p1) p1 = r[0]; if (r[1] < q0) q0 = r[1]; if (r[1] > q1) q1 = r[1]; }); });
    var pieces = [];
    for (var k = Math.ceil((q0 - A) / D); k <= Math.floor((q1 + A) / D); k++) {
      var sg = (k % 2 === 0 ? 1 : -1) * a, line = [];
      if (A < 1e-9) line = [toXY(p0 - 1, k * D), toXY(p1 + 1, k * D)];
      else {
        for (var m = Math.floor((p0 - 1) / T); m <= Math.ceil((p1 + 1) / T); m++) {
          var b = m * T;
          line.push(toXY(b - T / 2 + A, k * D + sg), toXY(b - A, k * D + sg), toXY(b + A, k * D - sg), toXY(b + T / 2 - A, k * D - sg));
        }
      }
      var cut = clipLine(line, polys);
      if ((k % 2 + 2) % 2 === 1) cut = cut.reverse().map(function (pc) { return { pts: pc.pts.slice().reverse(), a: pc.b, b: pc.a }; });   /* there and back */
      pieces = pieces.concat(cut);
    }
    return chainAlongOutline(polys, pieces, linkMm);
  }

  // ===========================================================================
  // Gyroid - the layer's cut through the gyroid surface
  // ===========================================================================

  /* Measured on a real Bambu Studio 02.09 slice (OctogramSpiral_Gyroid.gcode.3mf: sparse infill gyroid, 15 %, 0.45 wide, 0.2 layers, 210 layers;
     docs/SLICER.md "Gyroid"). The lines of every layer lie on the gyroid
         cos X sin Y + cos Y sin Z + cos Z sin X = 0,    X, Y, Z = 2 pi / wavelength x (x, y, z)
     with x and y measured from the middle of the object's own box and z the layer's top from the plate: 145 000 points of four shapes over all
     210 layers lie on it within 0.03 mm, at one wavelength for all three axes, 6.988. That is 2 pi / 2.44 x the spacing over the density
     (6.9881 at 0.407 / 15 %): the factor is fitted to this one slice.
     A layer is cut as y(x) where |sin Z| >= |cos Z| - wavy lines along X, half a wavelength apart - and as x(y) elsewhere: the lines turn from
     one axis to the other every eighth of a wavelength up. */
  var GYROID_SCALE = 2 * Math.PI / 2.44;
  var GYROID_STEPS = 48;              // points a wavelength along a line (0.15 mm at 15 %)

  /**
   * A region filled with one layer of the gyroid -> [{ closed: false, pts }].
   *   centre   the surface's origin in the plane (the middle of the object's box)
   *   lam      the wavelength
   *   z        the layer's height
   *   linkMm   a line's end is joined to the next line's along the outline when that is no longer than this
   */
  function gyroidFill(polys, centre, lam, z, linkMm) {
    if (!polys.length || !(lam > 0)) return [];
    var k = 2 * Math.PI / lam, sz = Math.sin(k * z), cz = Math.cos(k * z), alongX = Math.abs(sz) >= Math.abs(cz);
    /* p runs along the lines, q across them, both in radians from the centre; the surface in (p, q): A(p) sin q' form below */
    var p0 = Infinity, p1 = -Infinity, q0 = Infinity, q1 = -Infinity;
    polys.forEach(function (P) { P.forEach(function (pt) {
      var X = k * (pt[0] - centre[0]), Y = k * (pt[1] - centre[1]), pp = alongX ? X : Y, qq = alongX ? Y : X;
      if (pp < p0) p0 = pp; if (pp > p1) p1 = pp; if (qq < q0) q0 = qq; if (qq > q1) q1 = qq;
    }); });
    var dp = 2 * Math.PI / GYROID_STEPS, n = Math.ceil((p1 - p0) / dp) + 2, base = [[], []], prevAng = null, turns = 0;
    for (var i = 0; i <= n; i++) {
      var pv = p0 - dp + i * dp, R, ang, rhs;
      if (alongX) { R = Math.hypot(Math.cos(pv), sz); ang = Math.atan2(sz, Math.cos(pv)); rhs = -cz * Math.sin(pv); }     /* cos X sin Y + sin Z cos Y = - cos Z sin X */
      else { R = Math.hypot(cz, Math.sin(pv)); ang = Math.atan2(Math.sin(pv), cz); rhs = -sz * Math.cos(pv); }            /* cos Z sin X + sin Y cos X = - sin Z cos Y */
      /* the angle followed along the line, without its jumps of a whole turn */
      if (prevAng !== null) { if (ang + turns - prevAng > Math.PI) turns -= 2 * Math.PI; else if (ang + turns - prevAng < -Math.PI) turns += 2 * Math.PI; }
      prevAng = ang + turns;
      var as = Math.asin(Math.max(-1, Math.min(1, rhs / R)));
      base[0].push([pv, as - prevAng]);
      base[1].push([pv, Math.PI - as - prevAng]);
    }
    var toXY = function (pv2, qv) { return alongX ? [centre[0] + pv2 / k, centre[1] + qv / k] : [centre[0] + qv / k, centre[1] + pv2 / k]; };
    /* every line that can reach the region: each of the two, a whole wavelength apart, in the order they lie */
    var lines = [];
    base.forEach(function (b) {
      var lo = Infinity, hi = -Infinity;
      b.forEach(function (pt) { if (pt[1] < lo) lo = pt[1]; if (pt[1] > hi) hi = pt[1]; });
      for (var m = Math.ceil((q0 - hi) / (2 * Math.PI)); m <= Math.floor((q1 - lo) / (2 * Math.PI)); m++) lines.push({ mid: (lo + hi) / 2 + m * 2 * Math.PI, shift: m * 2 * Math.PI, b: b });
    });
    lines.sort(function (l1, l2) { return l1.mid - l2.mid; });
    var pieces = [];
    lines.forEach(function (ln, li) {
      var cut = clipLine(ln.b.map(function (pt) { return toXY(pt[0], pt[1] + ln.shift); }), polys);
      if (li % 2 === 1) cut = cut.reverse().map(function (pc) { return { pts: pc.pts.slice().reverse(), a: pc.b, b: pc.a }; });   /* there and back */
      pieces = pieces.concat(cut);
    });
    return chainAlongOutline(polys, pieces, linkMm);
  }

  // ===========================================================================
  // Cubic, adaptive cubic and honeycomb - straight lines
  // ===========================================================================

  /* CUBIC and ADAPTIVE CUBIC, measured on real Bambu Studio 02.09 slices (cubic_sparse.gcode.3mf, Adaptivecubic_sparse.gcode.3mf: 15 %, 0.45
     wide, 0.2 layers; docs/SLICER.md "Cubic", "Adaptive cubic"). A layer is three families of straight lines 60 degrees apart; each family
     slides sideways by the layer height over sqrt 2 a layer, the first and third one way, the second the other: the lines are the cut through
     three sets of planes at right angles to each other - cubes standing on a corner.
       - cubic: the families at 45, 105 and 165 degrees (the infill direction and on), 3 spacings over the density apart (8.141), all three
         through the middle of the object's box at the plate (z 0);
       - adaptive cubic: the families at 0, 60 and 120 degrees, 11.023 apart - cubes 9.000 on edge, which is 3 x the line's WIDTH over the density
         (0.45 / 15 %; fitted to this one slice) - all three through the middle of the object's box in the cubes' own frame, in all three
         directions (a prism's: its middle in plan, at half its height). Bambu's cubes grow coarser deep inside a large part; none of the
         reference's parts (24 - 39 mm) is large enough to show it, so that is not measured and not done: every cell is the finest. */
  var CUBIC_SIGNS = [-1, 1, -1];

  /**
   * A region filled with one layer of three line families -> [{ closed: false, pts }].
   *   angle0   the first family's direction (rad); the others 60 and 120 degrees on
   *   pitch    line to line in a family
   *   at       [d0, d1, d2]: where one line of each family lies - its signed distance from the origin along the family's normal (-sin, cos)
   *   linkMm   a line's end is joined to the next line's along the outline when that is no longer than this
   */
  function linesFill(polys, angle0, pitch, at, linkMm) {
    if (!polys.length || !(pitch > 0)) return [];
    var pieces = [];
    for (var f = 0; f < 3; f++) {
      var an = angle0 + f * Math.PI / 3, dx = Math.cos(an), dy = Math.sin(an), nx = -dy, ny = dx;
      var t0 = Infinity, t1 = -Infinity, d0 = Infinity, d1 = -Infinity;
      polys.forEach(function (P) { P.forEach(function (q) { var t = q[0] * dx + q[1] * dy, d = q[0] * nx + q[1] * ny; if (t < t0) t0 = t; if (t > t1) t1 = t; if (d < d0) d0 = d; if (d > d1) d1 = d; }); });
      var row = 0;
      for (var m = Math.ceil((d0 - at[f]) / pitch); m <= Math.floor((d1 - at[f]) / pitch); m++, row++) {
        var d = at[f] + m * pitch;
        var cut = clipLine([[(t0 - 1) * dx + d * nx, (t0 - 1) * dy + d * ny], [(t1 + 1) * dx + d * nx, (t1 + 1) * dy + d * ny]], polys);
        if (row % 2 === 1) cut = cut.reverse().map(function (pc) { return { pts: pc.pts.slice().reverse(), a: pc.b, b: pc.a }; });
        pieces = pieces.concat(cut);
      }
    }
    return chainAlongOutline(polys, pieces, linkMm);
  }

  /** Where the cubic's three families lie on the layer at z, about `centre` (the middle of the object's box, at the plate). */
  function cubicAt(centre, angle0, z) {
    return CUBIC_SIGNS.map(function (sg, f) { var an = angle0 + f * Math.PI / 3; return -centre[0] * Math.sin(an) + centre[1] * Math.cos(an) + sg * z / Math.SQRT2; });
  }

  /**
   * The adaptive cubic's lattice for an object: { pitch, at(z) }. The cubes' three axes are the planes' normals; the lattice has a corner at
   * the middle of the object's box along each of them. pts: the object's points as flat x, y, z (z as printed).
   */
  function adaptiveCubicLattice(pts, edge) {
    var k = Math.sqrt(1.5), mids = CUBIC_SIGNS.map(function (sg, f) {
      var an = f * Math.PI / 3, ax = -Math.sin(an) / k, ay = Math.cos(an) / k, az = -sg / Math.SQRT2 / k, lo = Infinity, hi = -Infinity;
      for (var i = 0; i + 2 < pts.length; i += 3) { var t = pts[i] * ax + pts[i + 1] * ay + pts[i + 2] * az; if (t < lo) lo = t; if (t > hi) hi = t; }
      return (lo + hi) / 2;
    });
    return { pitch: edge * k, at: function (z) { return CUBIC_SIGNS.map(function (sg, f) { return k * mids[f] + sg * z / Math.SQRT2; }); } };
  }

  /* HONEYCOMB, measured on a real Bambu Studio 02.09 slice (honeycomb_sparse.gcode.3mf: 15 %, 0.45 wide; docs/SLICER.md "Honeycomb"). One
     lattice of regular hexagons for the whole object: two spacings over the density across the flats (5.427), a pair of edges along 135
     degrees (the infill direction and a quarter turn), the others at 75 and 15. A layer draws it as zigzag lines along one of the three edge
     directions - 135 on the first sparse layer of the reference (layer 4), 75 on the next, 15 on the third, and round again: where two
     zigzags meet they run side by side a spacing apart (the doubled walls), each half a spacing off the hexagons' true edge. A hexagon's
     middle lies (W, a) from the middle of the object's box, W the spacing over the density and a the hexagon's side (2 W / sqrt 3): read off
     ten shapes, the same on each - but one density, so that it scales with W is stated, not measured. */
  /**
   * A region filled with one layer of the honeycomb -> [{ closed: false, pts }].
   *   centre   the middle of the object's box
   *   angle    the infill direction (rad)
   *   turn     0, 1 or 2: which of the three edge directions this layer's zigzags follow (the layer's index modulo 3)
   *   W        the spacing over the density;  spacing  the bead's
   */
  function honeycombFill(polys, centre, angle, turn, W, spacing, linkMm) {
    if (!polys.length || !(W > 0)) return [];
    var a = 2 * W / Math.sqrt(3), fa = angle - turn * Math.PI / 3, c = Math.cos(fa), sn = Math.sin(fa);
    /* the layer's frame: q across the zigzags, p along them, from a hexagon's middle */
    var hx = centre[0] + W, hy = centre[1] + a;
    var toQP = function (pt) { return [(pt[0] - hx) * c + (pt[1] - hy) * sn, -(pt[0] - hx) * sn + (pt[1] - hy) * c]; };
    var toXY = function (q, pp) { return [hx + q * c - pp * sn, hy + q * sn + pp * c]; };
    var q0 = Infinity, q1 = -Infinity, p0 = Infinity, p1 = -Infinity;
    polys.forEach(function (P) { P.forEach(function (pt) { var r = toQP(pt); if (r[0] < q0) q0 = r[0]; if (r[0] > q1) q1 = r[0]; if (r[1] < p0) p0 = r[1]; if (r[1] > p1) p1 = r[1]; }); });
    var half = a / 2 + spacing / (2 * Math.sqrt(3)), pieces = [], row = 0;
    /* column m: the hexagons' edges along p at q = m W, centred 3 a apart - at the middle's own height on odd columns, 1.5 a off on even ones */
    for (var m = Math.floor(q0 / W) - 1; m <= Math.ceil(q1 / W); m++, row++) {
      var cm = (((m % 2) + 2) % 2 === 1) ? 0 : 1.5 * a, line = [];
      for (var k = Math.floor((p0 - cm) / (3 * a)) - 1; k <= Math.ceil((p1 - cm) / (3 * a)) + 1; k++) {
        var cc = cm + 3 * a * k;
        line.push(toXY(m * W + spacing / 2, cc - half), toXY(m * W + spacing / 2, cc + half), toXY((m + 1) * W - spacing / 2, cc + 1.5 * a - half), toXY((m + 1) * W - spacing / 2, cc + 1.5 * a + half));
      }
      var cut = clipLine(line, polys);
      if (row % 2 === 1) cut = cut.reverse().map(function (pc) { return { pts: pc.pts.slice().reverse(), a: pc.b, b: pc.a }; });
      pieces = pieces.concat(cut);
    }
    return chainAlongOutline(polys, pieces, linkMm);
  }

  // ===========================================================================
  // Lightning - only what holds the roofs up
  // ===========================================================================

  /* LIGHTNING, against a real Bambu Studio 02.09 slice (Lightning_sparse.gcode.3mf: the plate's ten shapes, 35.8 - 43.6 mm tall, 15 %, 0.45 wide;
     docs/SLICER.md "Lightning"). Bambu grows trees: the sparse layers are empty from the bottom shell up to 39 - 89 layers under the top shell,
     then branches rooted on the walls reach further in with every layer, until on the last layer under the top they lie about sqrt 2 spacings
     over the density apart (the length laid over the area inside the walls is 0.247 - 0.268 on all ten shapes; 0.261 = 1 / (sqrt 2 x 2.713)).
     Bambu's own procedure cannot be read off a slice; these trees are this slicer's (THE TREES, below), held to the reference's measures
     (tools/nso_slicer_test.js): the first branch within a few layers of where Bambu's is, as dense under the top less what the walls hold
     themselves, and 0.4 - 0.85 x the plastic over the whole object. (Until 2026-12-28 combs were laid in their place: straight stubs from
     two walls along the infill direction, each a layer height shorter than the one over it.) */
  var LIGHTNING_SPREAD = Math.SQRT2;  // the roof's branches' spacing, in spacings over the density (Bambu's measure)
  var LIGHTNING_REACH = 0.55;         // a place under a roof is held when a branch or a wall is within this much of that spacing
  var LIGHTNING_WALL = 0.3;           // ...a wall within this much (the top's lines end on a wall; they lie on a branch)
  var LIGHTNING_KINK = 0.2;           // a branch longer than a spacing and a half is laid in spacing-long legs, each joint this much of a spacing to one side then the other
  var LIGHTNING_NEAR = 1.3;           // a new branch goes to a branch sooner than to a wall: while the branch is no further than this many times the wall
  var LIGHTNING_TIE = 1;              // on a roof's or a floor's own layer a tip is tied on to another tree or the wall within this many spacings
  var LIGHTNING_RIB_MM = 2;           // ...and are gone this far up at the latest
  var LIGHTNING_RIB = 2;              // the ribs up from a floor lose this many layer heights a layer at their tips (nothing overhangs going up)
  var LIGHTNING_ROOT = 2;             // a tree whose foot the wall has left is led back to it when that is within this many spacings
  function dirOf(o) { return o.infillDirectionDeg * Math.PI / 180; }

  /* THE TREES (the owner, 2026-12-28, a wave band with 5 mm built above: "Can we build a better functioning Lightning infill than this?" - the
     combs this slicer laid until then were eleven fins side by side, every one along the infill direction whichever wall was nearer, none
     joined to another). A tree is nodes { x, y, kids }, its root on the wall. From the top of the object down, on every layer:
       - PRUNE   each twig loses a layer height at its tip (45 degrees: the reference's square has its last branch 57 layers - 11.4 mm - under
                 the top, for 11.5 mm from wall to middle); a twig used up takes the rest from the branch it grew on;
       - FIT     where the walls are not where they were, what the layer no longer holds is cut off, and a foot left standing clear of the
                 wall is led back to it;
       - GROW    under a roof - sparse infill with none over it - the place furthest from every wall and branch is joined to the nearest of
                 them by a straight branch, again and again, until nowhere is further than LIGHTNING_REACH spacings from one. The deepest
                 place goes first, so the first branch is a trunk to the nearest wall and the rest come off it: fewer feet, each tree braced
                 by its own branches, every branch from the wall or the branch nearest it;
       - LAID    a tree at a time: its trunk from the wall out to its furthest tip, then each branch from its joint outward.
     BOTH SURFACES (the owner, 2026-12-28: "a Lightning that would serve both surfaces ... upgrade the current Lightning to cover all the
     bases"; the goal a light wave that does not buckle): the same again from the bottom up - RIBS grown on every floor (sparse infill with
     none under it), where the trees' own branches do not already lie; nothing overhangs going up, so a rib loses LIGHTNING_RIB layer heights
     a layer and is gone LIGHTNING_RIB_MM up at the latest. And on a roof's or a floor's own layer the tips are TIED on to the next tree or
     the wall (lightningTies), so each surface lies on a web; a long branch is KINKED (lightningGrow), so no trunk stands as a straight fin. */
  function lightningNode(x, y) { return { x: x, y: y, kids: [] }; }
  /** Each node's far: the longest way on from it to a tip. */
  function lightningFar(n) {
    var f = 0;
    for (var k = 0; k < n.kids.length; k++) { var c = n.kids[k], v = Math.hypot(c.x - n.x, c.y - n.y) + lightningFar(c); if (v > f) f = v; }
    return (n.far = f);
  }
  /** cut mm off every tip of n's tree. -> -1 while n still has branches, else what is still to come off the branch n ends. */
  function lightningPrune(n, cut) {
    if (!n.kids.length) return cut;
    var keep = [], left = Infinity;
    n.kids.forEach(function (c) {
      var r = lightningPrune(c, cut);
      if (r < 0) { keep.push(c); return; }
      var len = Math.hypot(c.x - n.x, c.y - n.y);
      if (len > r + 1e-9) { var t = r / len; c.x += (n.x - c.x) * t; c.y += (n.y - c.y) * t; keep.push(c); }
      else if (r - len < left) left = r - len;
    });
    n.kids = keep;
    return keep.length ? -1 : left;
  }
  /** The nearest point of polys' outline to (x, y): { d, x, y }. */
  function lightningWall(polys, x, y) {
    var best = { d: Infinity, x: x, y: y };
    for (var p = 0; p < polys.length; p++) for (var P = polys[p], i = 0, j = P.length - 1; i < P.length; j = i++) {
      var ax = P[j][0], ay = P[j][1], dx = P[i][0] - ax, dy = P[i][1] - ay, L2 = dx * dx + dy * dy;
      var t = L2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)) : 0, qx = ax + dx * t, qy = ay + dy * t, d = Math.hypot(x - qx, y - qy);
      if (d < best.d) best = { d: d, x: qx, y: qy };
    }
    return best;
  }
  /** The trees as this layer's region holds them: what lies outside cut off, a branch that comes back in a tree of its own from the wall. */
  function lightningFit(trees, polys, rootMax) {
    var isIn = insideIndex(polys), out = [];
    var walk = function (a, na) {
      a.kids.forEach(function (b) {
        var nb = null;
        if (na && isIn(b.x, b.y) && !crossesOutline(polys, [a.x, a.y], [b.x, b.y])) { nb = lightningNode(b.x, b.y); na.kids.push(nb); }
        else clipLine([[a.x, a.y], [b.x, b.y]], polys).forEach(function (pc) {
          var s = pc.pts[0], e = pc.pts[pc.pts.length - 1], fromA = !pc.a && na, toB = !pc.b;
          if (fromA && toB) { nb = lightningNode(b.x, b.y); na.kids.push(nb); }
          else if (fromA) na.kids.push(lightningNode(e[0], e[1]));
          else { var r = lightningNode(s[0], s[1]), k = lightningNode(e[0], e[1]); r.kids.push(k); out.push(r); if (toB) nb = k; }
        });
        walk(b, nb);
      });
    };
    trees.forEach(function (r) { var nr = isIn(r.x, r.y) ? lightningNode(r.x, r.y) : null; if (nr) out.push(nr); walk(r, nr); });
    return out.filter(function (r) { return r.kids.length; }).map(function (r) {
      var wl = lightningWall(polys, r.x, r.y);
      if (wl.d < 0.02 || wl.d > rootMax || crossesOutline(polys, [r.x, r.y], [wl.x + (r.x - wl.x) * 1e-3, wl.y + (r.y - wl.y) * 1e-3])) return r;
      var foot = lightningNode(wl.x, wl.y); foot.kids.push(r); return foot;
    });
  }
  /** New branches under a roof (GROW, above): trees gains them. step: the places looked at lie this far apart, on the plate's own lattice. */
  function lightningGrow(trees, polys, roof, step, reach, wallReach, c, sn, centre, pitch, held) {
    var inRoof = insideIndex(roof), inAll = insideIndex(polys), x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    var ox = centre[0] * c + centre[1] * sn, oy = -centre[0] * sn + centre[1] * c;
    roof.forEach(function (P) { P.forEach(function (q) { var X = q[0] * c + q[1] * sn - ox, Y = -q[0] * sn + q[1] * c - oy; if (X < x0) x0 = X; if (X > x1) x1 = X; if (Y < y0) y0 = Y; if (Y > y1) y1 = Y; }); });
    if (!(x1 >= x0) || (x1 - x0) * (y1 - y0) / (step * step) > 4e6) return;
    var segs = [];
    var gather = function (n) { n.kids.forEach(function (k) { segs.push([n, k]); gather(k); }); };
    trees.forEach(gather);
    var toSeg = function (x, y, sg) {
      var a = sg[0], b = sg[1], dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy, t = L2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / L2)) : 0;
      return { d: Math.hypot(x - a.x - dx * t, y - a.y - dy * t), t: t, x: a.x + dx * t, y: a.y + dy * t };
    };
    var pts = [];
    for (var iy = Math.ceil(y0 / step); iy * step <= y1; iy++) for (var ix = Math.ceil(x0 / step); ix * step <= x1; ix++) {
      var X = ix * step + ox, Y = iy * step + oy, x = X * c - Y * sn, y = X * sn + Y * c;
      if (!inRoof(x, y)) continue;
      /* (a wall holds less far than a branch: its distance counts for reach / wallReach as much) */
      var d = lightningWall(polys, x, y).d * reach / wallReach;
      for (var k = 0; k < segs.length && d > 0; k++) { var ds = toSeg(x, y, segs[k]).d; if (ds < d) d = ds; }
      /* (what the other trees have on this layer holds too: a rib is not grown under a branch that is already there) */
      for (var k2 = 0; held && k2 < held.length && d > 0; k2++) { var dh = toSeg(x, y, held[k2]).d; if (dh < d) d = dh; }
      if (d > reach) pts.push({ x: x, y: y, d: d });
    }
    while (pts.length) {
      var bi = 0;
      for (var q = 1; q < pts.length; q++) if (pts[q].d > pts[bi].d + 1e-9) bi = q;
      var P = pts[bi];
      if (!(P.d > reach)) break;
      /* to the nearest branch, when the way there is clear - else to the nearest wall, which always is */
      var wl = lightningWall(polys, P.x, P.y), best = null, bs = -1;
      for (var s2 = 0; s2 < segs.length; s2++) { var hit = toSeg(P.x, P.y, segs[s2]); if (!best || hit.d < best.d) { best = hit; bs = s2; } }
      var N = lightningNode(P.x, P.y), from;
      if (best && best.d < LIGHTNING_NEAR * wl.d && !crossesOutline(polys, [P.x, P.y], [best.x, best.y])) {
        var a = segs[bs][0], b = segs[bs][1], len = Math.hypot(b.x - a.x, b.y - a.y);
        if (best.t * len < 0.05) from = a;
        else if ((1 - best.t) * len < 0.05) from = b;
        else { from = lightningNode(best.x, best.y); a.kids[a.kids.indexOf(b)] = from; from.kids.push(b); segs[bs] = [a, from]; segs.push([from, b]); }
      } else { from = lightningNode(wl.x, wl.y); trees.push(from); }
      /* A LONG BRANCH IS KINKED (the owner's print beside Bambu's, 2026-12-28: the long trunks stood as single straight fins): legs a spacing
         long, each joint to one side then the other, where that keeps inside the walls */
      var chain = [from], bl = Math.hypot(N.x - from.x, N.y - from.y), legs = Math.round(bl / pitch);
      if (bl > 1.5 * pitch && legs >= 2) {
        var ux = (N.x - from.x) / bl, uy = (N.y - from.y) / bl, amp = LIGHTNING_KINK * pitch, okK = true, prev = from;
        for (var kk = 1; kk < legs && okK; kk++) {
          var sgn = kk % 2 ? 1 : -1, J = lightningNode(from.x + ux * bl * kk / legs - uy * amp * sgn, from.y + uy * bl * kk / legs + ux * amp * sgn);
          if (!inAll(J.x, J.y) || crossesOutline(polys, [prev.x, prev.y], [J.x, J.y])) okK = false; else { chain.push(J); prev = J; }
        }
        if (!okK || crossesOutline(polys, [prev.x, prev.y], [N.x, N.y])) chain = [from];
      }
      chain.push(N);
      for (var cc = 1; cc < chain.length; cc++) {
        chain[cc - 1].kids.push(chain[cc]);
        var sg = [chain[cc - 1], chain[cc]]; segs.push(sg);
        pts.forEach(function (o2) { var dn = toSeg(o2.x, o2.y, sg).d; if (dn < o2.d) o2.d = dn; });
      }
      pts = pts.filter(function (o2) { return o2.d > reach; });
    }
  }
  /** THE WEB (the owner's print beside Bambu's: its trees met under the top, these stood apart): on a roof's or a floor's own layer each tip
   *  inside `area` is tied on, straight ahead or to a side, to the nearest of another tree or the wall within maxLen - one layer only, a
   *  short bridge from tip to branch. -> [[a, b]...] */
  function lightningTies(trees, polys, area, maxLen, w) {
    var inArea = insideIndex(area), segs = [], tips = [], out = [];
    var gather = function (n, a, id) { n.kids.forEach(function (k) { segs.push({ a: n, b: k, id: id }); gather(k, n, id); }); if (a && !n.kids.length) tips.push({ n: n, a: a, id: id }); };
    trees.forEach(function (r, id) { gather(r, null, id); });
    tips.forEach(function (tp) {
      var x = tp.n.x, y = tp.n.y, fx = x - tp.a.x, fy = y - tp.a.y;
      if (Math.hypot(fx, fy) <= w || !inArea(x, y) || out.some(function (tie) { return Math.hypot(tie[1][0] - x, tie[1][1] - y) < 0.3; })) return;
      var wl = lightningWall(polys, x, y), best = wl.d <= maxLen && (wl.x - x) * fx + (wl.y - y) * fy > 0 ? { d: wl.d, x: wl.x, y: wl.y } : null;
      segs.forEach(function (sg) {
        if (sg.id === tp.id) return;
        var dx = sg.b.x - sg.a.x, dy = sg.b.y - sg.a.y, L2 = dx * dx + dy * dy, u = L2 > 0 ? Math.max(0, Math.min(1, ((x - sg.a.x) * dx + (y - sg.a.y) * dy) / L2)) : 0;
        var qx = sg.a.x + dx * u, qy = sg.a.y + dy * u, d = Math.hypot(x - qx, y - qy);
        if (d <= maxLen && (!best || d < best.d) && (qx - x) * fx + (qy - y) * fy > 0) best = { d: d, x: qx, y: qy };
      });
      if (best && best.d > 0.3 && !crossesOutline(polys, [x, y], [x + (best.x - x) * 0.999, y + (best.y - y) * 0.999])) out.push([[x, y], [best.x, best.y]]);
    });
    return out;
  }
  /** The trees as paths, in laying order from `at`: each trunk from the wall to its furthest tip, then its branches from their joints. */
  function lightningPaths(trees, w, at) {
    var out = [], left = trees.slice(), cur = at;
    left.forEach(lightningFar);
    var lay = function (pts, n) {
      var later = [];
      while (n.kids.length) {
        var m = n.kids[0];
        n.kids.forEach(function (k) { if (Math.hypot(k.x - n.x, k.y - n.y) + k.far > Math.hypot(m.x - n.x, m.y - n.y) + m.far) m = k; });
        n.kids.forEach(function (k) { if (k !== m) later.push([n, k]); });
        pts.push([m.x, m.y]); n = m;
      }
      if (pathLength(pts, false) > w) out.push({ closed: false, pts: pts });
      later.forEach(function (jk) { lay([[jk[0].x, jk[0].y], [jk[1].x, jk[1].y]], jk[1]); });
    };
    while (left.length) {
      var bi = 0, bd = Infinity;
      if (cur) left.forEach(function (r, k) { var d = (r.x - cur[0]) * (r.x - cur[0]) + (r.y - cur[1]) * (r.y - cur[1]); if (d < bd) { bd = d; bi = k; } });
      var r = left.splice(bi, 1)[0], n0 = out.length;
      lay([[r.x, r.y]], r);
      if (out.length > n0) { var lp = out[out.length - 1].pts; cur = lp[lp.length - 1]; }
    }
    return out;
  }
  /**
   * A layer's fill laid from `at` ([x, y]): its fill paths (sparse, solid, top, bottom - their slots in the layer's order kept, the walls
   * where they were) reordered nearest-first from the point, each open one laid from its nearer end. Returns where the first starts, or null.
   */
  var START_FILL = { 'Sparse infill': 1, 'Internal solid infill': 1, 'Top surface': 1, 'Bottom surface': 1 };
  function fillFrom(paths, at) {
    var slots = [];
    paths.forEach(function (pa, k) { if (START_FILL[pa.feature] && pa.pts && pa.pts.length > 1) slots.push(k); });
    if (!slots.length) return null;
    var left = slots.map(function (k) { return paths[k]; }), out = [], cur = [+at[0], +at[1]];
    var d2 = function (p) { var dx = p[0] - cur[0], dy = p[1] - cur[1]; return dx * dx + dy * dy; };
    while (left.length) {
      var bi = 0, bd = Infinity, rev = false;
      left.forEach(function (pa, k) {
        var a = d2(pa.pts[0]), b = pa.closed ? Infinity : d2(pa.pts[pa.pts.length - 1]);
        if (a < bd) { bd = a; bi = k; rev = false; }
        if (b < bd) { bd = b; bi = k; rev = true; }
      });
      var pick = left.splice(bi, 1)[0];
      if (rev) pick = Object.assign({}, pick, { pts: pick.pts.slice().reverse() });
      out.push(pick);
      var end = pick.closed ? pick.pts[0] : pick.pts[pick.pts.length - 1];
      cur = [end[0], end[1]];
    }
    slots.forEach(function (k, j) { paths[k] = out[j]; });
    return [out[0].pts[0][0], out[0].pts[0][1]];
  }
  /** The layer edits (o.layerEdits) a layer at print Z `z` falls in, as one: each setting from the last listed edit that sets it - or null.
   *  (Until 2026-12-26 the last edit holding the layer stood alone; the stack editor lays several on one stack - a pattern here, a speed there.) */
  function layerEditAt(edits, z) {
    var hit = null;
    for (var k = 0; k < edits.length; k++) {
      var e = edits[k];
      if (!e || !(z >= e.fromZ - 1e-4 && z <= e.toZ + 1e-4)) continue;
      if (!hit) hit = {};
      for (var f in e) if (e[f] != null && f !== 'feature' && f !== 'speedPct' && f !== 'flowPct') hit[f] = e[f];   /* (speed and flow are the planner's, line type by line type) */
    }
    return hit;
  }
  /* A stack edit's patterns: the sparse ones that need nothing from the layers around them (lightning and adaptive cubic are grown over the
     whole part), and the solid ones the surfaces take */
  var EDIT_SPARSE = { grid: 1, zigzag: 1, alignedrectilinear: 1, lines: 1, concentric: 1, archimedeanchords: 1, '3dhoneycomb': 1, gyroid: 1, cubic: 1, honeycomb: 1 };
  var EDIT_SOLID = { zigzag: 1, monotonic: 1, monotonicline: 1, lines: 1, concentric: 1, archimedeanchords: 1, hilbertcurve: 1, octagramspiral: 1, wavescales: 1, herringbone: 1, chevron: 1 };

  /**
   * Lightning for one object: adds each layer's 'Sparse infill' paths to layers[i].paths.
   *   sparseAt   the layers' sparse regions (CrossSections; undefined where a layer has none)
   *   PL         the layers' planes ({ h })
   *   centre     the middle of the object's box: one scan line passes through it
   */
  function lightningFill(g, layers, sparseAt, PL, centre, angle, o) {
    /* the lattice the roofs are looked over on: a quarter turn off the infill direction's diagonal, so the solid lines over the branches
       (laid along the infill direction) cross the lattice's rows and columns at 45 degrees */
    var th = angle - Math.PI / 4, c = Math.cos(th), sn = Math.sin(th), trees = [], lastPolys = null;
    var same = function (A, B) {
      if (!B || A.length !== B.length) return false;
      for (var p = 0; p < A.length; p++) { if (A[p].length !== B[p].length) return false; for (var q = 0; q < A[p].length; q++) if (Math.abs(A[p][q][0] - B[p][q][0]) > 1e-7 || Math.abs(A[p][q][1] - B[p][q][1]) > 1e-7) return false; }
      return true;
    };
    /* one pass: the trees down from the roofs (dir -1), or the ribs up from the floors (dir +1, the trees' branches on each layer held) */
    var laid = [];
    var pass = function (dir) {
      trees = []; lastPolys = null;
      var ribCut = 0;
      for (var i = dir < 0 ? layers.length - 1 : 0; i >= 0 && i < layers.length; i += dir) {
        var sp = sparseAt[i];
        if (!sp || g.isEmpty(sp)) { trees = []; lastPolys = null; continue; }
        var h = PL[i].h, w = o.infillWidthMm, pitch = LIGHTNING_SPREAD * spacingOf(w, h) / Math.min(1, o.sparseDensity), polys = g.polys(sp);
        if (trees.length) {
          trees = trees.filter(function (r) { lightningPrune(r, dir < 0 ? h : Math.max(LIGHTNING_RIB * h, ribCut * h)); return r.kids.length; });
          if (!same(polys, lastPolys)) trees = lightningFit(trees, polys, LIGHTNING_ROOT * pitch);
        }
        lastPolys = polys;
        /* the roof: this layer's sparse infill with no sparse infill over it; the floor: with none under it */
        var next = sparseAt[i - dir], face = next && !g.isEmpty(next) ? g.diff(sp, next) : sp, ties = [];
        var held = dir > 0 && laid[i] ? laid[i] : null;
        if (!g.isEmpty(face)) {
          var facePolys = g.polys(face);
          lightningGrow(trees, polys, facePolys, pitch / 4, LIGHTNING_REACH * pitch, LIGHTNING_WALL * pitch, c, sn, centre, pitch, held);
          ties = LIGHTNING_TIE > 0 ? lightningTies(trees, polys, facePolys, LIGHTNING_TIE * pitch, w) : [];
          /* (the ribs are gone LIGHTNING_RIB_MM up at the latest: the longest loses its whole length over that height) */
          if (dir > 0) trees.forEach(function (r) { var f = lightningFar(r) / LIGHTNING_RIB_MM; if (f > ribCut) ribCut = f; });
        }
        var L = layers[i], lastP = L.paths.length ? L.paths[L.paths.length - 1] : null;
        var strokes = lightningPaths(trees, w, lastP && lastP.pts && lastP.pts.length ? (lastP.closed ? lastP.pts[0] : lastP.pts[lastP.pts.length - 1]) : null);
        ties.forEach(function (tie) { strokes.push({ pts: tie }); });
        strokes.forEach(function (pa) {
          L.paths.push({ feature: 'Sparse infill', width: w, closed: false, pts: pa.pts });
          if (dir < 0) { var hl = laid[i] || (laid[i] = []); for (var q = 1; q < pa.pts.length; q++) hl.push([{ x: pa.pts[q - 1][0], y: pa.pts[q - 1][1] }, { x: pa.pts[q][0], y: pa.pts[q][1] }]); }
        });
      }
    };
    pass(-1);
    pass(1);
  }

  /**
   * Pieces of clipLine's, in order, as paths: one piece's end joined to the next one's start along the outline, the shorter way round, when
   * both lie on the same polygon, that way is no longer than linkMm and no earlier join already runs along any of it (a stretch of wall is
   * traced once).
   */
  function chainAlongOutline(polys, pieces, linkMm) {
    var out = [], path = null, last = null, tracks = polys.map(function () { return null; }), used = polys.map(function () { return []; });
    pieces.forEach(function (pc) {
      var joined = false;
      if (path && linkMm > 0 && last.b && pc.a && last.b.p === pc.a.p) {
        var pi = pc.a.p, Tr = tracks[pi] || (tracks[pi] = outlineTrack(polys[pi])), pf = Tr.pos(last.b), pt2 = Tr.pos(pc.a);
        var fw = (((pt2 - pf) % Tr.total) + Tr.total) % Tr.total, dir = fw <= Tr.total - fw ? 1 : -1, len = dir > 0 ? fw : Tr.total - fw;
        var from = dir > 0 ? pf : pt2;                                         /* the stretch, as [from, from + len) going with the vertices */
        var free = len <= linkMm && !used[pi].some(function (iv) {
          var gap = (((iv[0] - from) % Tr.total) + Tr.total) % Tr.total;        /* from this stretch's start on to the other's */
          return gap < len - 1e-9 || gap + iv[1] > Tr.total + 1e-9;             /* it starts inside this one, or wraps round onto it */
        });
        if (free) { var way = Tr.walk(last.b, dir, len); way.pop(); path.pts = path.pts.concat(way, pc.pts); used[pi].push([from, len]); joined = true; }
      }
      if (!joined) { path = { closed: false, pts: pc.pts }; out.push(path); }
      last = pc;
    });
    return out;
  }

  /**
   * THE GRID'S LINES RUN WALL TO WALL (the owner, 2026-12-13, the elephant foot blocks on the 0.2 nozzle: "the layer, following the infill
   * pattern, stopping just at the side of the inner-outer wall" - the grid is laid on the plate's own lattice, so where a block stands decides
   * where its diamonds meet the wall: on the left column's right sides the two families met the wall in V points, half diamonds up to 1.47 mm
   * deep left open against it, and the first solid layer's turns there dropped into them). Each line's end is joined to its neighbour's
   * along the infill's own outline - where the lines end now, 15 % into the wall's bead, nothing further onto the wall - so the line runs on
   * from wall to wall, and a pocket against the wall is closed by the infill itself (no gap fill).
   *   segs     scanFill's, both families ({ a, b, ha, hb }: ha / hb where each end lies on the outline)
   *   maxMm    a run along the outline no longer than this (sparse_infill_anchor_max)
   * Along each outline the ends are taken in order and paired neighbour with neighbour, the pairing of the two (every other gap, starting
   * at the first or at the second) that runs along more of the wall - so two ends that meet at one point (a V) are not paired with each
   * other, each runs on to the next line instead. Joined all round, the lines and runs close in loops: a loop is printed from the middle of
   * one of its lines back to it, every run along the wall kept. -> [{ closed: false, pts }], each started nearest where the last one ended.
   */
  /*
   * FUZZY SKIN (Studio's fuzzy_skin, fuzzy_skin_thickness, fuzzy_skin_point_distance, fuzzy_skin_first_layer - its classic displacement; the
   * owner, 2026-12-17, for Calibrate's fuzzy card). A part's walls re-drawn through points a random 3/4 to 5/4 of the point distance apart,
   * each pushed off the line by a random amount up to the thickness either way - Studio's (PrusaSlicer's) fuzzy_polygon. Which walls:
   * 'external' the outer wall round the part's outside, 'all' its holes' outer walls too, 'allwalls' every wall. Not the first layer unless
   * asked (it has to lie flat on the plate), not a hanging wall, not a vase's spiral. Each part its own (P.partOver: the card's swatches).
   * The randomness is seeded by the layer and the loop, so the same plate slices to the same file.
   */
  function fuzzyRand(seed) {
    var a = seed >>> 0;
    return function () { a = (a + 0x6D2B79F5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  /*
   * THE NOISE TYPES (Studio's fuzzy_skin_noise_type; the owner, 2026-12-18, a card of Billow / Perlin / Ridged / Voronoi / Classic): classic
   * is a random push at each point; the others push each point by a noise field read at the point's x, y and the layer's z - so neighbouring
   * points and layers move together and the wall shows a texture rather than grain. libnoise's modules, as Studio builds them: frequency
   * 1 / scale (mm), each octave at twice the frequency and `persistence` times the amplitude. Perlin: the octaves' gradient noise summed.
   * Billow: each octave folded (2 |n| - 1), lumps. Ridged: libnoise's ridged multifractal (1 - |n|, squared, each octave weighted by the
   * last), sharp crests. Voronoi: space cut into cells round jittered seeds, each cell one height - flat facets with steps between. The push is
   * the noise (held to -1 ... 1) times the thickness.
   */
  function fuzzyNoise(type, scale, octaves, persistence, seed) {
    var perm = new Uint8Array(512), rnd = fuzzyRand(seed || 1), i, j, t;
    for (i = 0; i < 256; i++) perm[i] = i;
    for (i = 255; i > 0; i--) { j = Math.floor(rnd() * (i + 1)); t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
    for (i = 0; i < 256; i++) perm[i + 256] = perm[i];
    var fade = function (u) { return u * u * u * (u * (u * 6 - 15) + 10); };
    var grad = function (h, x, y, z) { h &= 15; var u = h < 8 ? x : y, v = h < 4 ? y : (h === 12 || h === 14 ? x : z); return ((h & 1) ? -u : u) + ((h & 2) ? -v : v); };
    /* improved Perlin gradient noise, about -1 ... 1 */
    function gn(x, y, z) {
      var X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z); x -= X; y -= Y; z -= Z; X &= 255; Y &= 255; Z &= 255;
      var u = fade(x), v = fade(y), w = fade(z), A = perm[X] + Y, AA = perm[A] + Z, AB = perm[A + 1] + Z, B = perm[X + 1] + Y, BA = perm[B] + Z, BB = perm[B + 1] + Z;
      var l = function (a, b, f) { return a + f * (b - a); };
      return l(l(l(grad(perm[AA], x, y, z), grad(perm[BA], x - 1, y, z), u), l(grad(perm[AB], x, y - 1, z), grad(perm[BB], x - 1, y - 1, z), u), v),
               l(l(grad(perm[AA + 1], x, y, z - 1), grad(perm[BA + 1], x - 1, y, z - 1), u), l(grad(perm[AB + 1], x, y - 1, z - 1), grad(perm[BB + 1], x - 1, y - 1, z - 1), u), v), w);
    }
    /* a cell's own value, -1 ... 1 */
    var cellVal = function (X, Y, Z) { var n = Math.imul(X, 1619) + Math.imul(Y, 31337) + Math.imul(Z, 6971) + Math.imul(seed | 0, 1013); n = (n >> 13) ^ n; n = (Math.imul(n, Math.imul(Math.imul(n, n), 60493) + 19990303) + 1376312589) & 0x7fffffff; return 1 - n / 1073741824; };
    var f0 = 1 / Math.max(0.01, scale), oct = Math.max(1, Math.min(10, Math.round(octaves) || 1)), pers = persistence;
    var clamp1 = function (v) { return v < -1 ? -1 : v > 1 ? 1 : v; };
    if (type === 'perlin' || type === 'billow') return function (x, y, z) {
      var v = 0, a = 1, f = f0;
      for (var o = 0; o < oct; o++) { var n = gn(x * f + o * 31.7, y * f + o * 17.3, z * f + o * 11.1); v += (type === 'billow' ? 2 * Math.abs(n) - 1 : n) * a; a *= pers; f *= 2; }
      return clamp1(type === 'billow' ? v + 0.5 : v);
    };
    if (type === 'ridgedmulti') return function (x, y, z) {
      var v = 0, wgt = 1, f = f0, sw = 1;
      for (var o = 0; o < oct; o++) {
        var sg = 1 - Math.abs(gn(x * f + o * 31.7, y * f + o * 17.3, z * f + o * 11.1)); sg *= sg; sg *= wgt;
        wgt = Math.max(0, Math.min(1, sg * 2)); v += sg * sw; sw /= 2; f *= 2;
      }
      return clamp1(v * 1.25 - 1);
    };
    if (type === 'voronoi') return function (x, y, z) {
      x *= f0; y *= f0; z *= f0;
      var X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), best = Infinity, bv = 0;
      for (var dz = -2; dz <= 2; dz++) for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) {
        var cx = X + dx, cy = Y + dy, cz = Z + dz;
        var px = cx + (cellVal(cx, cy, cz) + 1) / 2, py = cy + (cellVal(cx, cy, cz + 7919) + 1) / 2, pz = cz + (cellVal(cx, cy, cz + 104729) + 1) / 2;
        var d = (px - x) * (px - x) + (py - y) * (py - y) + (pz - z) * (pz - z);
        if (d < best) { best = d; bv = cellVal(Math.floor(px), Math.floor(py), Math.floor(pz)); }
      }
      return bv;
    };
    return null;
  }
  /* field: null for classic (a random push), else fuzzyNoise's - read at the point and z */
  function fuzzyPath(pts, closed, thick, dist, rnd, field, z) {
    var minD = dist * 3 / 4, range = dist / 2, n = pts.length, left = rnd() * minD / 2;
    var push = function (x, y) { return field ? field(x, y, z) * thick : rnd() * thick * 2 - thick; };
    var out = [pts[0]];
    var segs = closed ? n : n - 1;
    for (var k = 0; k < segs; k++) {
      var p0 = pts[k], p1 = pts[(k + 1) % n], dx = p1[0] - p0[0], dy = p1[1] - p0[1], len = Math.hypot(dx, dy);
      if (len < 1e-9) continue;
      var nx = -dy / len, ny = dx / len, last = -Infinity, d;
      for (d = left; d < len; d += minD + rnd() * range) {
        var bx = p0[0] + dx * d / len, by = p0[1] + dy * d / len, r = push(bx, by);
        out.push([bx + nx * r, by + ny * r]);
        last = d;
      }
      left = last === -Infinity ? left - len : d - len;
    }
    if (!closed) out.push(pts[n - 1]);
    return out.length >= (closed ? 3 : 2) ? out : pts;
  }
  function fuzzySkinPass(perObject, oPlate) {
    perObject.forEach(function (P, pi) {
      if (P.role !== 'part') return;
      var o = P.partOver ? Object.assign({}, oPlate, P.partOver) : oPlate;
      var mode = o.fuzzySkin, thick = +o.fuzzySkinThicknessMm, dist = +o.fuzzySkinPointDistMm;
      if (!(mode === 'external' || mode === 'all' || mode === 'allwalls') || !(thick > 0) || !(dist > 0)) return;
      var field = fuzzyNoise(o.fuzzySkinNoise, +o.fuzzySkinScale || 1, +o.fuzzySkinOctaves || 4, o.fuzzySkinPersistence != null ? +o.fuzzySkinPersistence : 0.5, 1);
      P.layers.forEach(function (L, li) {
        if (L.spiral || (li === 0 && !o.fuzzySkinFirstLayer)) return;
        L.paths.forEach(function (p, k) {
          var on = p.feature === 'Outer wall' ? (mode !== 'external' || !p.hole) : p.feature === 'Inner wall' && mode === 'allwalls';
          if (!on || p.thinWall || p.variable || !p.pts || p.pts.length < 2) return;
          p.pts = fuzzyPath(p.pts, p.closed !== false, thick, Math.max(0.05, dist), fuzzyRand((pi + 1) * 1000003 + li * 7919 + k * 104729), field, L.printZ);
          p.fuzzy = true;
        });
      });
    });
  }

  function anchorAlongOutline(polys, segs, maxMm, startAt) {
    var n = segs.length;
    if (!n) return [];
    var tracks = [], trackOf = function (pi) { return tracks[pi] || (tracks[pi] = outlineTrack(polys[pi])); };
    var byPoly = new Map();
    segs.forEach(function (sg, k) {
      [[sg.ha, 0], [sg.hb, 1]].forEach(function (q) {
        var h = q[0]; if (!h || !polys[h.p]) return;
        var l = byPoly.get(h.p); if (!l) byPoly.set(h.p, l = []);
        l.push({ seg: k, end: q[1], h: h, pos: trackOf(h.p).pos(h) });
      });
    });
    var link = [];                                         /* link[2k + end] = { to: 2j + end2, h, dir, len } */
    byPoly.forEach(function (E, pi) {
      var m = E.length, T = trackOf(pi).total;
      if (m < 2) return;
      E.sort(function (u, v) { return u.pos - v.pos; });
      var gap = function (k) { var g2 = E[(k + 1) % m].pos - E[k].pos; return g2 < 0 ? g2 + T : g2; };
      /* the pairing that runs along the most of the wall, wall by wall: neighbours paired, no end twice - the heaviest set of gaps no two
         side by side round the outline (each run no longer than maxMm), by a pass along it with the first gap left out and one with it in */
      var wt = function (k) { var g3 = gap(k); return g3 <= maxMm && g3 > 1e-9 ? g3 : 0; };
      var pick = function (lo, hi) {                         /* gaps lo..hi in a row, none two adjacent: the heaviest set */
        var best = [0], j;
        for (j = 1; j <= hi - lo + 1; j++) best.push(Math.max(best[j - 1], (j > 1 ? best[j - 2] : 0) + wt(lo + j - 1)));
        var out = []; j = hi - lo + 1;
        while (j > 0) { if (best[j] === best[j - 1]) j--; else { out.push(lo + j - 1); j -= 2; } }
        return { w: best[hi - lo + 1], ks: out };
      };
      var cand;
      if (m === 2) cand = wt(0) >= wt(1) ? [0] : [1];
      else {
        var p0 = pick(1, m - 1), p1 = m > 3 ? pick(2, m - 2) : { w: 0, ks: [] };
        cand = p1.w + wt(0) > p0.w ? p1.ks.concat([0]) : p0.ks;
      }
      cand = cand.filter(function (k) { return wt(k) > 0; });
      cand.forEach(function (k3) {
        var A = E[k3], B = E[(k3 + 1) % m], ia = 2 * A.seg + A.end, ib = 2 * B.seg + B.end;
        if (link[ia] || link[ib] || A.seg === B.seg) return;
        var len = gap(k3);
        link[ia] = { to: ib, h: A.h, dir: 1, len: len, p: pi };
        link[ib] = { to: ia, h: B.h, dir: -1, len: len, p: pi };
      });
    });
    /* each chain from a free end: the segment, the run along the outline, the next segment */
    var ptOf = function (x) { var sg = segs[x >> 1]; return (x & 1) ? sg.b : sg.a; };
    var used = new Uint8Array(n), chains = [];
    var mid = function (k) { var sg = segs[k]; return [(sg.a[0] + sg.b[0]) / 2, (sg.a[1] + sg.b[1]) / 2]; };
    var runTo = function (pts, L2) { var way = trackOf(L2.p).walk(L2.h, L2.dir, L2.len); way.pop(); for (var w = 0; w < way.length; w++) pts.push(way[w]); };
    /* from free end x along the chain to its other free end */
    var walkFrom = function (x) {
      var pts = [], cur = x;
      for (;;) {
        var k = cur >> 1, other = cur ^ 1;
        used[k] = 1;
        pts.push(ptOf(cur), ptOf(other));
        var L2 = link[other];
        if (!L2 || used[L2.to >> 1]) break;
        runTo(pts, L2);
        cur = L2.to;
      }
      return pts;
    };
    /* round a loop: from the middle of line k0 to its b, along the chain, back in at its a to the middle */
    var walkLoop = function (k0) {
      used[k0] = 1;
      var pts = [mid(k0), ptOf(2 * k0 + 1)], L2 = link[2 * k0 + 1];
      while (L2) {
        runTo(pts, L2);
        var y = L2.to, j = y >> 1;
        if (j === k0) { pts.push(ptOf(2 * k0), mid(k0)); break; }
        if (used[j]) break;
        used[j] = 1;
        pts.push(ptOf(y), ptOf(y ^ 1));
        L2 = link[y ^ 1];
      }
      return pts;
    };
    var ends = [];
    for (var k4 = 0; k4 < n; k4++) { if (!link[2 * k4]) ends.push(2 * k4); if (!link[2 * k4 + 1]) ends.push(2 * k4 + 1); }
    var here = startAt || segs[0].a, d2 = function (p, q) { var dx = p[0] - q[0], dy = p[1] - q[1]; return dx * dx + dy * dy; };
    for (;;) {
      var bi = -1, bd = Infinity;
      for (var e2 = 0; e2 < ends.length; e2++) { if (used[ends[e2] >> 1]) continue; var dd = d2(here, ptOf(ends[e2])); if (dd < bd) { bd = dd; bi = ends[e2]; } }
      var lp = -1;
      if (bi < 0) {                                        /* no free end left: the loops, each from the middle of its nearest line */
        for (var k5 = 0; k5 < n; k5++) { if (used[k5]) continue; var dm = d2(here, mid(k5)); if (dm < bd) { bd = dm; lp = k5; } }
        if (lp < 0) break;
      }
      var pts = lp >= 0 ? walkLoop(lp) : walkFrom(bi);
      chains.push({ closed: false, pts: pts });
      here = pts[pts.length - 1];
    }
    return chains;
  }

  // ===========================================================================
  // Tasks 3-5 - one object, all layers
  // ===========================================================================

  function loopsOf(g, cs) {
    return g.polys(cs).map(function (p) { return { closed: true, pts: p }; });
  }

  /**
   * Walls for one layer region. Loop 0 (the outer wall) is the region shrunk
   * by half the outer line width; loop 1 is loop 0 shrunk by half of each
   * spacing; every later loop by one inner spacing. Spacing is the stadium
   * spacing w - h(1 - pi/4). All three rules were measured on a real Bambu
   * slice (CONSTANTS.perimeterRule). A loop that offsets to nothing is where
   * the part is too thin for it - the region gets fewer walls there, exactly
   * as a thin rib does in the real file.
   *
   * `above` (the next layer's section), when onlyOneWallTop is on: loops after
   * the first are dropped over the part of the layer left exposed on top
   * (Bambu's top_one_wall_type) - the measured fit is described inside.
   */
  function perimeters(g, region, h, o, above) {
    /* NO WALLS (wall_loops = 0): the infill runs out to half its own line from the outline - measured 0.225 at the 0.45 sparse line on the owner's
       anti-vibration feet (bambu_arachne.gcode.3mf: 3D honeycomb, no wall, no shell) */
    if (!(o.wallLoops >= 1)) return { loops: [], wallCount: 0, infillRegion: g.offset(region, -o.infillWidthMm / 2) };
    var we = o.outerWallWidthMm, wi = o.innerWallWidthMm;
    var se = spacingOf(we, h), si = spacingOf(wi, h);
    var keepIn = 1 - o.infillWallOverlap;
    var loops = [];
    var cur = g.offset(region, -we / 2);
    var lastSpacing = se, count = 0, keep = null;
    if (!g.isEmpty(cur)) {
      loops.push({ depth: 0, cs: cur });
      count = 1;
      var from = cur;
      if (above) {
        // One wall on top surfaces (Bambu top_one_wall_type = all top, set in
        // both real slices). Measured black-box on supportwithinsupport's
        // z 8.1 layer: the part of the layer left exposed by the layer above -
        // after that layer is grown by topWallMergeMm, which merges the 1.125 mm
        // gaps between its 13 ribs - loses its extra walls, and so does
        // everything within topWallKeepMm of it. At 2 w and 2 w + 0.985 mm
        // (w 0.62) the inner loop lands on Bambu's at 75.204 / 79.260 to 1 um.
        var merge = o.topWallMergeMm != null ? o.topWallMergeMm : 2 * we;
        var keepD = o.topWallKeepMm != null ? o.topWallKeepMm : merge + 0.985 * we / 0.62;
        var exposed = g.diff(cur, g.offset(above, merge));
        if (!g.isEmpty(exposed)) {
          keep = g.diff(cur, g.offset(exposed, keepD));
          from = keep;
        }
      }
      /* GAP FILL (o.gapFill, Studio's Classic): an inner loop is laid only where its two sides stand apart - its centres' region opened by
         GAP_LOOP_MIN of a spacing; where they would lie on each other the loop is dropped and the strip is gap infill (the walls tester: a
         1.4 mm tube's inner loop, 0.196 between its sides, dropped for a 0.62 gap line; a 1.6 mm tube's, 0.396, kept) */
      /* (an opening that takes nothing away keeps the loop as it was: its outline, and so its seam, unmoved) */
      var openLoop = function (x) {
        if (!o.gapFill || g.isEmpty(x)) return x;
        var y = g.offset(g.offset(x, -GAP_LOOP_MIN * si / 2), GAP_LOOP_MIN * si / 2);
        return Math.abs(g.area(y) - g.area(x)) < 1e-6 ? x : y;
      };
      var next = openLoop(g.offset(from, -(se / 2 + si / 2)));
      for (var k = 1; k < o.wallLoops && !g.isEmpty(next); k++) {
        loops.push({ depth: k, cs: next });
        cur = next; lastSpacing = si; count = k + 1;
        next = openLoop(g.offset(cur, -si));
      }
    }
    // Infill boundary (bead CENTRES): the innermost loop moved in by the
    // measured 0.85 x spacing (infill_wall_overlap 15 %).
    var innerEdge = count ? g.offset(cur, -lastSpacing * keepIn) : g.empty();
    if (keep && count >= 1) {
      // Where the extra walls were dropped, the (top) infill runs out to the
      // outer wall, and stops 0.85 spacing short of the inner loop that runs
      // along the kept part's edge.
      var outerOnly = g.diff(g.offset(loops[0].cs, -se * keepIn), g.offset(keep, -si * (1 - keepIn)));
      innerEdge = count > 1 ? g.union(innerEdge, outerOnly) : outerOnly;
    }
    /* GAP INFILL: the infill goes only where its region is at least one infill line across (opened by half a line: the walls tester's 2.4 mm L
       keeps its 0.50 core sparse, the 1.4 mm tube's 0.34 core is a gap line); what no loop and no infill covers is gap infill - one line down
       each strip's middle, as wide as the room plus the bead overlap (drawn by the caller, gapPaths) */
    var gaps = null;
    /* (a piece too thin for any loop is all gap: the same whether or not another island on the layer has loops) */
    if (o.gapFill && !keep) {
      var okFill = g.offset(g.offset(innerEdge, -o.infillWidthMm / 2), o.infillWidthMm / 2);
      if (Math.abs(g.area(okFill) - g.area(innerEdge)) < 1e-6) okFill = innerEdge;       /* nothing too narrow: the region as it was */
      innerEdge = okFill;
      var bands = loops.map(function (lp, i) { var sp = i === 0 ? se : si; return g.diff(g.offset(lp.cs, sp / 2), g.offset(lp.cs, -sp / 2)); });
      var covered = g.unionAll(bands.concat([g.offset(okFill, lastSpacing * keepIn)]));
      var minGap = ofNozzle(o, o.minFeatureSize, 0.25);
      gaps = g.diff(g.offset(region, -(we - se) / 2), covered);
      gaps = g.offset(g.offset(gaps, -minGap / 2), minGap / 2);
      if (g.isEmpty(gaps)) gaps = null;
    }
    return { loops: loops, wallCount: count, infillRegion: innerEdge, gaps: gaps };
  }

  /* An inner loop is kept where its centres' region is at least this share of a spacing across - FITTED between the walls tester's tubes:
     0.196 between an inner loop's sides is dropped, 0.396 kept (0.48 .. 0.97 of the 0.407 spacing); the middle of that bracket. */
  var GAP_LOOP_MIN = 0.72;

  /**
   * Gap infill for a layer: one centreline down each strip of `gaps`, as wide as the room there plus the bead overlap (Studio's: a 1.0 mm tube's
   * strip 0.22, a 1.2 mm L's 0.42, a 2.0 mm L's middle 0.42), never narrower than the minimum feature size -> [{ feature, width, closed, pts }].
   */
  function gapPaths(g, gaps, region, h, o) {
    if (!gaps || g.isEmpty(gaps)) return [];
    var fat = o.innerWallWidthMm - spacingOf(o.innerWallWidthMm, h), out = [], piece = g.polys(region), minGap = ofNozzle(o, o.minFeatureSize, 0.25);
    g.parts(gaps).forEach(function (gp) {
      var polys = g.polys(gp), med = medialPaths(polys, o.innerWallWidthMm, []);
      if (!med) return;
      med.forEach(function (pa) {
        variableRuns(pa, polys, piece, fat, o, false, minGap).forEach(function (r) { out.push({ feature: 'Gap infill', width: r.width, closed: false, pts: r.pts, gap: true }); });
      });
    });
    return out;
  }

  // ===========================================================================
  // Thin walls - Classic walls with Detect thin wall on (one centre pass)
  // ===========================================================================
  //
  // Bambu Studio with the classic wall generator and Detect thin wall on
  // prints a modelled wall narrower than its bead as ONE pass down the wall's
  // middle, at the bead's own width: NSO's 0.40 mm support sheet printed that
  // way (one pass per line, E/mm 0.0307 = the outer wall's; the owner's
  // breakaway print, 2026-10-20 - docs/SLICER.md section 6). Without it the
  // classic inset (w/2) keeps nothing of such a wall, or a sliver drawn out
  // and back. This is Classic semantics, not Arachne: one fixed width, no
  // variable bead.
  //
  // WHAT IS THIN. The layer region shrunk by half the thin width
  // (CONSTANTS.thinWall: 1.05 x the bead, STATED) and grown back is what
  // holds a wall of its own - less the specks a corner or a junction of thin
  // walls leaves (an L of a 0.40 strip keeps a 0.47 mm circle, a T a 0.50
  // one: under half a bead across). The rest of the region, opened by
  // CONSTANTS.thinWall.minMm (0.13: narrower is nothing, as before), is thin;
  // a piece of it with a centreline a bead long or more is printed as that
  // centreline and nothing else, and comes out of the region. Everything
  // else keeps the wall / infill treatment it always had, and a layer with
  // no such piece is sliced exactly as before. A thin piece
  // that meets a walled part (a sheet line against a trunk) runs on into it
  // to the part's outer wall.
  //
  // THE CENTRELINE (medialPaths, pure JS): the island is rasterised at
  // THIN_PX pixels a bead, thinned to a one-pixel skeleton (Zhang-Suen, a
  // textbook method), traced into a graph of chains between ends and
  // junctions, its spurs (a chain from a junction to an end shorter than a
  // bead: the medial axis's prongs into corners and line ends) pruned, each
  // chain straightened (a corner the raster rounds put back where its two
  // fitted lines cross), and the graph drawn as the fewest paths that draw
  // every chain once (an Euler trail per pair of odd nodes). A closed thin
  // loop is one closed path; a serpentine joined to it at one point
  // continues it - the loop, then the serpentine, no travel between. A free
  // end is placed half the local width short of the piece's edge, so the
  // bead ends flush.

  var THIN_PX = 20;                 // pixels a bead (0.021 mm at 0.42): centreline within half of one
  var THIN_MAX_PX = 4e6;            // a larger island is rasterised coarser, never more pixels than this

  /**
   * The thin pieces of a layer region and their centre passes, or null when
   * there is none (the caller then slices the region exactly as before).
   * -> { rest: the region less those pieces (walls and infill as ever), paths: [{ closed, pts }], pieces }
   */
  function thinWalls(g, region, o) {
    var w = o.outerWallWidthMm;
    var tw = o.thinWallMm > 0 ? o.thinWallMm : CONSTANTS.thinWall.ratio * w;
    // what holds a wall of its own: the region shrunk by half the thin width,
    // less the specks a corner or junction of thin walls leaves, grown back
    var core = g.parts(g.offset(region, -tw / 2)).filter(function (c) {
      var b = c.bounds();
      return Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1]) >= w / 2;
    });
    var body = g.offset(g.unionAll(core), tw / 2);
    var rest0 = g.inter(region, body);
    // the rest, opened by the thinnest wall printed (CONSTANTS.thinWall.minMm:
    // narrower is nothing - and so is a sliver along a curved edge the
    // opening did not quite give back), piece by piece
    var thin = g.diff(region, body);
    if (g.isEmpty(thin)) return null;
    var tmin = CONSTANTS.thinWall.minMm;
    thin = g.offset(g.offset(thin, -tmin / 2), tmin / 2);
    var restPolys = g.isEmpty(rest0) ? [] : g.polys(g.offset(rest0, w / 20));
    var keep = [], paths = [];
    g.parts(thin).forEach(function (pc) {
      if (!(pc.area() >= w * w / 4)) return;
      var mine = medialPaths(g.polys(pc), w, restPolys);
      if (!mine) return;
      keep.push(pc);
      paths = paths.concat(mine);
    });
    if (!keep.length) return null;
    return { rest: g.diff(region, g.unionAll(keep)), paths: paths, pieces: keep.length };
  }

  /**
   * The medial centreline of one thin piece (polygons with holes, as Clipper
   * hands them back), as extrusion paths: [{ closed, pts }]. null when it has
   * none a bead long (a blob, not a wall: it keeps the classic treatment).
   * restPolys: the walled part beside it, slightly grown - an end that meets
   * it runs on into it.
   */
  function medialPaths(polys, w, restPolys) {
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    polys.forEach(function (P) { P.forEach(function (q) {
      if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0];
      if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1];
    }); });
    if (!(x1 > x0 && y1 > y0)) return null;
    var p = Math.max(w / THIN_PX, Math.sqrt((x1 - x0) * (y1 - y0) / THIN_MAX_PX));
    var nx = Math.ceil((x1 - x0) / p) + 5, ny = Math.ceil((y1 - y0) / p) + 5;
    var ox = x0 - 2 * p, oy = y0 - 2 * p;
    var img = new Uint8Array(nx * ny);
    var edges = [], bnd = [];
    polys.forEach(function (P) {
      for (var i = 0; i < P.length; i++) {
        var a = P[i], b = P[(i + 1) % P.length];
        bnd.push(a, b);
        if (a[1] !== b[1]) edges.push(a, b);
      }
    });
    // pixel centres inside, even-odd (Clipper's polygons do not overlap)
    var xs = [];
    for (var j = 0; j < ny; j++) {
      var y = oy + (j + 0.5) * p;
      xs.length = 0;
      for (var e = 0; e < edges.length; e += 2) {
        var A = edges[e], B = edges[e + 1];
        if ((A[1] <= y) !== (B[1] <= y)) xs.push(A[0] + (y - A[1]) * (B[0] - A[0]) / (B[1] - A[1]));
      }
      xs.sort(function (u, v) { return u - v; });
      for (var t = 0; t + 1 < xs.length; t += 2) {
        var i0 = Math.max(0, Math.ceil((xs[t] - ox) / p - 0.5)), i1 = Math.min(nx - 1, Math.floor((xs[t + 1] - ox) / p - 0.5));
        for (var i = i0; i <= i1; i++) img[j * nx + i] = 1;
      }
    }
    thinImage(img, nx, ny);
    var G = skeletonGraph(img, nx, ny, function (k) { return [ox + (k % nx + 0.5) * p, oy + (Math.floor(k / nx) + 0.5) * p]; });
    pruneSpurs(G, w);
    if (!G.edges.some(function (ed) { return ed; })) return null;
    G.edges.forEach(function (ed) { ed.pts = straighten(ed, G, w, 2 * p); });
    var paths = eulerPaths(G);
    var total = 0;
    /* A big island is rastered coarser (p over a bead / 20) and its line simplified to 2 p: on the owner's max flow horseshoe (170 x 154 mm,
       p 0.08) a 50 mm bend came out in 3 - 8 mm chords, 6 deg corners the printer slowed at, one after another (2026-12-08: "lots of little
       bends ... it doesn't flow smoothly around"). There the line is put back on the true centre, between the outline's two sides, every
       0.5 mm, and simplified to 0.01 mm as a wall loop is: chords under 1 deg on that bend. A fine raster is left as it was. */
    if (p > 1.5 * w / THIN_PX) paths.forEach(function (pa) { pa.pts = recentre(pa.pts, pa.closed, bnd, w); });
    paths.forEach(function (pa) {
      trimEnds(pa, bnd, w, restPolys || []);
      total += pathLength(pa.pts, pa.closed);
    });
    if (!(total >= w)) return null;
    return paths.map(function (pa) { return { closed: pa.closed, pts: pa.pts }; });
  }

  /**
   * A thin piece's centreline, from its raster trace (pts) back onto the outline's own geometry: the trace densified to 0.5 mm, each point
   * moved to the middle of the nearest outline point and the nearest one on the other side of it (both within 1.5 beads; a point with no
   * other side - an end - stays), then simplified to 0.01 mm. bnd: the outline's segments as point pairs.
   */
  function recentre(pts, closed, bnd, w) {
    if (!pts || pts.length < 2) return pts;
    var cell = w, R = 1.5 * w, grid = new Map();
    var key = function (i, j) { return i * 1000003 + j; };
    for (var e = 0; e < bnd.length; e += 2) {
      var A = bnd[e], B = bnd[e + 1];
      var i0 = Math.floor(Math.min(A[0], B[0]) / cell), i1 = Math.floor(Math.max(A[0], B[0]) / cell);
      var j0 = Math.floor(Math.min(A[1], B[1]) / cell), j1 = Math.floor(Math.max(A[1], B[1]) / cell);
      for (var ii = i0; ii <= i1; ii++) for (var jj = j0; jj <= j1; jj++) { var k = key(ii, jj); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(e); }
    }
    var near = function (q) {
      var out = [], seen = {}, ci = Math.floor(q[0] / cell), cj = Math.floor(q[1] / cell), n = Math.ceil(R / cell);
      for (var ii = ci - n; ii <= ci + n; ii++) for (var jj = cj - n; jj <= cj + n; jj++) {
        var l = grid.get(key(ii, jj)); if (!l) continue;
        for (var t = 0; t < l.length; t++) {
          var e = l[t]; if (seen[e]) continue; seen[e] = 1;
          var A = bnd[e], B = bnd[e + 1], dx = B[0] - A[0], dy = B[1] - A[1], L2 = dx * dx + dy * dy;
          var u = L2 > 1e-18 ? Math.max(0, Math.min(1, ((q[0] - A[0]) * dx + (q[1] - A[1]) * dy) / L2)) : 0;
          var c = [A[0] + dx * u, A[1] + dy * u], d = Math.hypot(c[0] - q[0], c[1] - q[1]);
          if (d <= R) out.push({ c: c, d: d, e: e });
        }
      }
      return out;
    };
    var dense = [], m = pts.length, last = closed ? m : m - 1;
    for (var i = 0; i < last; i++) {
      var a = pts[i], b = pts[(i + 1) % m], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5));
      for (var k = 0; k < n; k++) dense.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
    }
    if (!closed) dense.push(pts[m - 1]);
    var moved = dense.map(function (q, ix) {
      if (!closed && (ix === 0 || ix === dense.length - 1)) return q;
      var cs = near(q); if (!cs.length) return q;
      var a = cs[0]; cs.forEach(function (c) { if (c.d < a.d) a = c; });
      var vx = a.c[0] - q[0], vy = a.c[1] - q[1], b = null;
      /* A TRACE POINT ON A FACE, OR PAST IT (the owner's 0.2 mm nozzle track, 2026-12-13: a 0.225 mm wall three pixels across, "a few bumps
         in the track in the back, that act like a second seam"): from there "the other side" of its nearest point is no direction at all, or
         the same face - and the point stayed on the face, a 0.11 mm dent every layer. The piece is on the left of every outline edge
         (Manifold: outers counter-clockwise, holes clockwise), so the way across is that edge's left normal: the other face is the nearest
         point that way */
      var EA = bnd[a.e], EB = bnd[a.e + 1], ex = EB[0] - EA[0], ey = EB[1] - EA[1], el = Math.hypot(ex, ey);
      if (el > 1e-12 && (a.d < w / 20 || ex * (q[1] - EA[1]) - ey * (q[0] - EA[0]) < 0)) {
        var nx = -ey / el, ny = ex / el;
        cs.forEach(function (c) { if ((c.c[0] - a.c[0]) * nx + (c.c[1] - a.c[1]) * ny > w / 20 && (!b || c.d < b.d)) b = c; });
      } else {
        cs.forEach(function (c) { if ((c.c[0] - q[0]) * vx + (c.c[1] - q[1]) * vy < 0 && (!b || c.d < b.d)) b = c; });
      }
      if (!b) return q;
      var mid = [(a.c[0] + b.c[0]) / 2, (a.c[1] + b.c[1]) / 2];
      /* ...as far as a bead (not half: a point on a face of a wall a bead wide is half a bead and a hair from its middle, and stayed) */
      return Math.hypot(mid[0] - q[0], mid[1] - q[1]) <= w ? mid : q;
    });
    var seq = closed ? moved.concat([moved[0]]) : moved, keep = simplifyIdx(seq, 0.01), res = [];
    keep.forEach(function (ix) { if (ix < moved.length) res.push(moved[ix]); });
    return res.length >= (closed ? 3 : 2) ? res : pts;
  }

  /** Zhang-Suen thinning, in place: one-pixel-wide, 8-connected skeleton. */
  function thinImage(img, nx, ny) {
    var live = [];
    for (var k = 0; k < img.length; k++) if (img[k]) live.push(k);
    var N = [-nx, -nx + 1, 1, nx + 1, nx, nx - 1, -1, -nx - 1];      // P2..P9, clockwise from north
    var nb = new Array(8);
    for (var changed = true; changed;) {
      changed = false;
      for (var step = 0; step < 2; step++) {
        var del = [];
        for (var q = 0; q < live.length; q++) {
          var c = live[q];
          if (!img[c]) continue;
          var Bn = 0;
          for (var d = 0; d < 8; d++) { nb[d] = img[c + N[d]]; Bn += nb[d]; }
          if (Bn < 2 || Bn > 6) continue;
          var An = 0;
          for (var d2 = 0; d2 < 8; d2++) if (!nb[d2] && nb[(d2 + 1) % 8]) An++;
          if (An !== 1) continue;
          if (step === 0 ? (nb[0] && nb[2] && nb[4]) || (nb[2] && nb[4] && nb[6])
                         : (nb[0] && nb[2] && nb[6]) || (nb[0] && nb[4] && nb[6])) continue;
          del.push(c);
        }
        for (var r = 0; r < del.length; r++) img[del[r]] = 0;
        if (del.length) changed = true;
      }
      live = live.filter(function (k2) { return img[k2]; });
    }
    // a 2 x 2 block thinning leaves: drop its simple pixels (one 8-transition)
    for (var again = true; again;) {
      again = false;
      for (var s = 0; s < live.length; s++) {
        var c2 = live[s];
        if (!img[c2] || !(img[c2 + 1] && img[c2 + nx] && img[c2 + nx + 1])) continue;
        [c2, c2 + 1, c2 + nx, c2 + nx + 1].some(function (m) {
          var b = N.map(function (o2) { return img[m + o2]; });
          var tr = 0;
          for (var d3 = 0; d3 < 8; d3++) if (!b[d3] && b[(d3 + 1) % 8]) tr++;
          if (tr === 1) { img[m] = 0; again = true; return true; }
          return false;
        });
      }
      live = live.filter(function (k3) { return img[k3]; });
    }
  }

  /**
   * The skeleton as a graph: nodes where it ends or branches, edges the pixel
   * chains between them (mm points, node to node). A diagonal step is taken
   * only where no 4-neighbour of both pixels is on (a staircase is a line).
   * Junction pixels next to each other are one node.
   */
  function skeletonGraph(img, nx, ny, at) {
    var N8 = [-nx, 1, nx, -1, -nx + 1, nx + 1, nx - 1, -nx - 1];
    function nbrs(k) {
      var out = [];
      for (var d = 0; d < 8; d++) {
        var m = k + N8[d];
        if (!img[m]) continue;
        if (d >= 4) {                    // diagonal: skip it when a shared 4-neighbour is on
          var dx = (m % nx) - (k % nx), dy = Math.floor(m / nx) - Math.floor(k / nx);
          if (img[k + dx] || img[k + dy * nx]) continue;
        }
        out.push(m);
      }
      return out;
    }
    var pix = [];
    for (var k = 0; k < img.length; k++) if (img[k]) pix.push(k);
    var deg = new Map();
    pix.forEach(function (k2) { deg.set(k2, nbrs(k2).length); });
    // nodes: every pixel that is not a plain chain pixel, adjacent ones merged
    var nodeOf = new Map(), nodes = [];
    pix.forEach(function (k3) {
      if (deg.get(k3) === 2 || nodeOf.has(k3)) return;
      var id = nodes.length, members = [], stack = [k3];
      nodeOf.set(k3, id);
      while (stack.length) {
        var c = stack.pop();
        members.push(c);
        nbrs(c).forEach(function (m) { if (deg.get(m) !== 2 && !nodeOf.has(m) && deg.get(c) > 2 && deg.get(m) > 2) { nodeOf.set(m, id); stack.push(m); } });
      }
      var sx = 0, sy = 0;
      members.forEach(function (m) { var q = at(m); sx += q[0]; sy += q[1]; });
      nodes.push({ pt: [sx / members.length, sy / members.length], deg: 0 });
    });
    var edges = [], seen = new Set();
    function walk(startNode, from, first) {
      var pts = [nodes[startNode].pt], prev = from, cur = first;
      if (seen.has(Math.min(from, first) + ',' + Math.max(from, first))) return;
      for (var guard = 0; guard < img.length; guard++) {
        seen.add(Math.min(prev, cur) + ',' + Math.max(prev, cur));
        if (nodeOf.has(cur)) {
          pts.push(nodes[nodeOf.get(cur)].pt);
          edges.push({ a: startNode, b: nodeOf.get(cur), pts: pts });
          return;
        }
        pts.push(at(cur));
        var nx2 = nbrs(cur).filter(function (m) { return m !== prev; });
        if (nx2.length !== 1) return;                  // cannot happen on a chain pixel; dropped if it does
        prev = cur; cur = nx2[0];
      }
    }
    nodeOf.forEach(function (id, k4) {
      nbrs(k4).forEach(function (m) { if (nodeOf.get(m) !== id) walk(id, k4, m); });
    });
    // what is left is closed rings with no node: one node on each
    pix.forEach(function (k5) {
      if (nodeOf.has(k5)) return;
      var nb = nbrs(k5);
      if (seen.has(Math.min(k5, nb[0]) + ',' + Math.max(k5, nb[0]))) return;
      var id = nodes.length;
      nodes.push({ pt: at(k5), deg: 0 });
      nodeOf.set(k5, id);
      walk(id, k5, nb[0]);
    });
    return { nodes: nodes, edges: edges };
  }

  function nodeDegrees(G) {
    G.nodes.forEach(function (nd) { nd.deg = 0; });
    G.edges.forEach(function (ed) { if (ed) { G.nodes[ed.a].deg++; G.nodes[ed.b].deg++; } });
  }

  /**
   * Drop the spurs - chains from a junction to a free end shorter than a
   * bead (the medial axis's prongs into a corner, or the fork at a line's
   * end) - and pieces shorter than a bead standing alone; then join the
   * chains through every node left with two.
   */
  function pruneSpurs(G, w) {
    for (var round = 0; round < 4; round++) {
      nodeDegrees(G);
      var cut = false;
      G.edges.forEach(function (ed, i) {
        if (!ed || ed.a === ed.b) return;
        var da = G.nodes[ed.a].deg, db = G.nodes[ed.b].deg;
        var spur = (da === 1 && db >= 3) || (db === 1 && da >= 3) || (da === 1 && db === 1);
        if (spur && pathLength(ed.pts, false) < w) { G.edges[i] = null; cut = true; }
      });
      nodeDegrees(G);
      // join through nodes of degree 2
      G.nodes.forEach(function (nd, id) {
        if (nd.deg !== 2) return;
        var two = [];
        G.edges.forEach(function (ed, i) { if (ed && (ed.a === id || ed.b === id)) two.push(i); });
        if (two.length !== 2) return;                          // a ring through this node alone
        var e1 = G.edges[two[0]], e2 = G.edges[two[1]];
        var p1 = e1.b === id ? e1.pts : e1.pts.slice().reverse(), s1 = e1.b === id ? e1.a : e1.b;
        var p2 = e2.a === id ? e2.pts : e2.pts.slice().reverse(), s2 = e2.a === id ? e2.b : e2.a;
        G.edges[two[0]] = { a: s1, b: s2, pts: p1.concat(p2.slice(1)) };
        G.edges[two[1]] = null;
        cut = true;
      });
      if (!cut) break;
    }
    G.edges = G.edges.filter(Boolean);
    nodeDegrees(G);
  }

  /** Douglas-Peucker to `eps`, ends kept: the indices kept. */
  function simplifyIdx(pts, eps) {
    if (pts.length < 3) return pts.map(function (q, i) { return i; });
    var keep = new Uint8Array(pts.length);
    keep[0] = keep[pts.length - 1] = 1;
    var stack = [[0, pts.length - 1]];
    while (stack.length) {
      var s = stack.pop(), a = pts[s[0]], b = pts[s[1]];
      var dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy), best = -1, bd = eps;
      for (var i = s[0] + 1; i < s[1]; i++) {
        var q = pts[i];
        var d = L > 1e-12 ? Math.abs((q[0] - a[0]) * dy - (q[1] - a[1]) * dx) / L : Math.hypot(q[0] - a[0], q[1] - a[1]);
        if (d > bd) { bd = d; best = i; }
      }
      if (best > 0) { keep[best] = 1; stack.push([s[0], best], [best, s[1]]); }
    }
    var out = [];
    for (var k = 0; k < pts.length; k++) if (keep[k]) out.push(k);
    return out;
  }

  /** The least-squares line through points: { c: centroid, d: unit direction } (null under 3). */
  function fitLine(pts) {
    if (pts.length < 3) return null;
    var cx = 0, cy = 0;
    pts.forEach(function (q) { cx += q[0]; cy += q[1]; });
    cx /= pts.length; cy /= pts.length;
    var sxx = 0, syy = 0, sxy = 0;
    pts.forEach(function (q) { var dx = q[0] - cx, dy = q[1] - cy; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; });
    var th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    return { c: [cx, cy], d: [Math.cos(th), Math.sin(th)] };
  }

  function crossLines(A, B) {
    var den = A.d[0] * B.d[1] - A.d[1] * B.d[0];
    if (Math.abs(den) < 0.2) return null;                  // under ~12 deg between them: no corner
    var t = ((B.c[0] - A.c[0]) * B.d[1] - (B.c[1] - A.c[1]) * B.d[0]) / den;
    return [A.c[0] + A.d[0] * t, A.c[1] + A.d[1] * t];
  }

  /**
   * One chain of skeleton pixels as a polyline. Its corners are found on a
   * coarse simplification (Douglas-Peucker to a quarter bead: the raster
   * rounds a corner by about that much): a vertex turning 15 deg or more,
   * with the vertices after it joined by segments under 3/4 bead, is one
   * corner when the lines either side of it turn 30 deg or more - and it is
   * put where its two lines cross: each line fitted (least squares) to the
   * chain's pixels along it, less the stretch near either end where the
   * raster rounds, when that lies within half a bead of where the raster
   * put the corner. Between corners, the pixels are simplified to `eps`. A
   * ring with no junction on it starts in the middle of its longest line, so
   * no corner sits on its seam. Nodes never move.
   */
  function straighten(ed, G, w, eps) {
    var raw = ed.pts;
    if (ed.a === ed.b && G.nodes[ed.a].deg === 2 && raw.length > 8) {
      var first = simplifyIdx(raw, w / 4), bi = 0, bl = -1;
      for (var q0 = 0; q0 + 1 < first.length; q0++) {
        var l0 = Math.hypot(raw[first[q0 + 1]][0] - raw[first[q0]][0], raw[first[q0 + 1]][1] - raw[first[q0]][1]);
        if (l0 > bl) { bl = l0; bi = (first[q0] + first[q0 + 1]) >> 1; }
      }
      raw = raw.slice(bi, raw.length - 1).concat(raw.slice(0, bi + 1));
      G.nodes[ed.a].pt = raw[0];
    }
    var C = simplifyIdx(raw, w / 4);
    var P = function (k) { return raw[C[k]]; };
    var segLen = function (k) { return Math.hypot(P(k + 1)[0] - P(k)[0], P(k + 1)[1] - P(k)[1]); };
    var turn = function (k) {
      var a = P(k - 1), b = P(k), c = P(k + 1);
      var u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - b[0], c[1] - b[1]];
      return Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]));
    };
    // the line along coarse segment k: its pixels, less a stretch at each end
    var lineOf = function (k) {
      var L = segLen(k), cut = Math.min(0.6 * w, 0.3 * L), a = P(k), b = P(k + 1), pts = [];
      for (var j = C[k]; j <= C[k + 1]; j++) {
        var q = raw[j];
        if (Math.hypot(q[0] - a[0], q[1] - a[1]) >= cut && Math.hypot(q[0] - b[0], q[1] - b[1]) >= cut) pts.push(q);
      }
      return fitLine(pts);
    };
    // anchors: the ends, and each corner (a group of turns) as one point
    var anchors = [{ i: 0, pt: raw[0], corner: false }];
    var dirOf = function (k) { return Math.atan2(P(k + 1)[1] - P(k)[1], P(k + 1)[0] - P(k)[0]); };
    for (var k = 1; k + 1 < C.length; k++) {
      if (turn(k) < Math.PI / 12) continue;
      var k1 = k;
      while (k1 + 2 < C.length && segLen(k1) < 0.75 * w) k1++;
      var tot = Math.abs(((dirOf(k1) - dirOf(k - 1)) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI);
      if (tot < Math.PI / 6) { k = k1; continue; }
      var A = lineOf(k - 1), B = lineOf(k1), X = A && B ? crossLines(A, B) : null;
      var mid = P((k + k1) >> 1);
      if (!X || Math.hypot(X[0] - mid[0], X[1] - mid[1]) > w / 2) X = k === k1 ? P(k) : null;
      if (X) anchors.push({ i: C[k], j: C[k1], pt: X, corner: true });
      else for (var kk = k; kk <= k1; kk++) anchors.push({ i: C[kk], j: C[kk], pt: P(kk), corner: false });
      k = k1;
    }
    anchors.push({ i: raw.length - 1, pt: raw[raw.length - 1], corner: false });
    // between anchors: the pixels, off the rounded corners, simplified
    var out = [anchors[0].pt];
    for (var t = 0; t + 1 < anchors.length; t++) {
      var A0 = anchors[t], B0 = anchors[t + 1];
      var from = A0.j != null ? A0.j : A0.i, to = B0.i;
      var sub = [A0.pt];
      for (var j2 = from + 1; j2 < to; j2++) {
        var q2 = raw[j2];
        if (A0.corner && Math.hypot(q2[0] - A0.pt[0], q2[1] - A0.pt[1]) < 0.6 * w) continue;
        if (B0.corner && Math.hypot(q2[0] - B0.pt[0], q2[1] - B0.pt[1]) < 0.6 * w) continue;
        sub.push(q2);
      }
      sub.push(B0.pt);
      simplifyIdx(sub, eps).slice(1).forEach(function (m) { out.push(sub[m]); });
    }
    return out;
  }

  function pathLength(pts, closed) {
    var l = 0;
    for (var i = 0; i + 1 < pts.length; i++) l += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    if (closed && pts.length > 2) l += Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]);
    return l;
  }

  /**
   * The fewest paths that draw every chain once. Per connected piece: its
   * odd nodes paired nearest first by stand-in edges, one Euler circuit
   * (Hierholzer), cut at the stand-ins. A piece with no odd node is one
   * closed path. A path starts at its end with the more chains, so a loop
   * with a serpentine joined to it is drawn loop first. Each path carries
   * which of its points are nodes (`fixed`).
   */
  function eulerPaths(G) {
    var E = G.edges.map(function (ed) { return { a: ed.a, b: ed.b, pts: ed.pts, real: true }; });
    var adj = G.nodes.map(function () { return []; });
    E.forEach(function (ed, i) { adj[ed.a].push(i); if (ed.b !== ed.a) adj[ed.b].push(i); });
    var comp = G.nodes.map(function () { return -1; }), nc = 0;
    G.nodes.forEach(function (nd, s) {
      if (comp[s] >= 0 || !adj[s].length) return;
      var st = [s]; comp[s] = nc;
      while (st.length) {
        var v = st.pop();
        adj[v].forEach(function (i) { var u = E[i].a === v ? E[i].b : E[i].a; if (comp[u] < 0) { comp[u] = nc; st.push(u); } });
      }
      nc++;
    });
    var out = [];
    for (var c = 0; c < nc; c++) {
      var mine = [];
      G.nodes.forEach(function (nd, v) { if (comp[v] === c) mine.push(v); });
      var odd = mine.filter(function (v) { return G.nodes[v].deg % 2 === 1; });
      var open = odd.length > 0;
      while (odd.length) {                               // nearest pairs
        var a = odd.shift(), bi = 0, bd = Infinity;
        odd.forEach(function (b, i) {
          var d = Math.hypot(G.nodes[a].pt[0] - G.nodes[b].pt[0], G.nodes[a].pt[1] - G.nodes[b].pt[1]);
          if (d < bd) { bd = d; bi = i; }
        });
        var b2 = odd.splice(bi, 1)[0];
        E.push({ a: a, b: b2, pts: [G.nodes[a].pt, G.nodes[b2].pt], real: false });
        adj[a].push(E.length - 1); adj[b2].push(E.length - 1);
      }
      var start = mine.reduce(function (m, v) { return G.nodes[v].deg > G.nodes[m].deg ? v : m; }, mine[0]);
      // Hierholzer: the circuit as (node, edge taken into it)
      var used = new Uint8Array(E.length), ptr = {}, stack = [{ v: start, e: -1 }], circ = [];
      while (stack.length) {
        var top = stack[stack.length - 1], l = adj[top.v], k = ptr[top.v] || 0;
        while (k < l.length && used[l[k]]) k++;
        ptr[top.v] = k;
        if (k < l.length) {
          var ei = l[k]; used[ei] = 1;
          stack.push({ v: E[ei].a === top.v ? E[ei].b : E[ei].a, e: ei });
        } else circ.push(stack.pop());
      }
      circ.reverse();                                      // circ[0] = start, circ[i].e leads circ[i-1] -> circ[i]
      var steps = [];
      for (var q = 1; q < circ.length; q++) steps.push({ from: circ[q - 1].v, to: circ[q].v, e: circ[q].e });
      if (open) {                                          // begin right after a stand-in, cut at each
        var r0 = steps.findIndex(function (st2) { return !E[st2.e].real; });
        steps = steps.slice(r0 + 1).concat(steps.slice(0, r0 + 1));
      }
      var runs = [], run = [];
      steps.forEach(function (st3) {
        if (E[st3.e].real) run.push(st3); else { if (run.length) runs.push(run); run = []; }
      });
      if (run.length) runs.push(run);
      runs.forEach(function (rn) {
        var s0 = rn[0].from, s1 = rn[rn.length - 1].to;
        if (open && G.nodes[s1].deg > G.nodes[s0].deg) {
          rn = rn.slice().reverse().map(function (st4) { return { from: st4.to, to: st4.from, e: st4.e }; });
        }
        var pts = [], fixed = [];
        rn.forEach(function (st5, i) {
          var ed = E[st5.e];
          var seg = ed.a === st5.from ? ed.pts : ed.pts.slice().reverse();
          for (var m = i === 0 ? 0 : 1; m < seg.length; m++) { pts.push(seg[m]); fixed.push(m === 0 || m === seg.length - 1); }
        });
        var closed = !open && rn.length && rn[0].from === rn[rn.length - 1].to;
        if (closed) { pts.pop(); fixed.pop(); }
        out.push({ closed: !!closed, pts: pts, fixed: fixed, endDeg: [G.nodes[rn[0].from].deg, G.nodes[rn[rn.length - 1].to].deg] });
      });
    }
    return out;
  }

  /** Distance from q along unit dir to the first boundary edge it meets (Infinity if none). */
  function rayToEdges(q, dir, edges) {
    var best = Infinity;
    for (var e = 0; e < edges.length; e += 2) {
      var A = edges[e], B = edges[e + 1];
      var sx = B[0] - A[0], sy = B[1] - A[1], den = dir[0] * sy - dir[1] * sx;
      if (Math.abs(den) < 1e-12) continue;
      var t = ((A[0] - q[0]) * sy - (A[1] - q[1]) * sx) / den;
      var u = ((A[0] - q[0]) * dir[1] - (A[1] - q[1]) * dir[0]) / den;
      if (t > 0 && u >= 0 && u <= 1 && t < best) best = t;
    }
    return best;
  }
  function distToEdges(q, edges) {
    var best = Infinity;
    for (var e = 0; e < edges.length; e += 2) {
      var A = edges[e], B = edges[e + 1], dx = B[0] - A[0], dy = B[1] - A[1], L2 = dx * dx + dy * dy;
      var t = L2 > 0 ? Math.max(0, Math.min(1, ((q[0] - A[0]) * dx + (q[1] - A[1]) * dy) / L2)) : 0;
      var d = Math.hypot(q[0] - A[0] - t * dx, q[1] - A[1] - t * dy);
      if (d < best) best = d;
    }
    return best;
  }

  /**
   * A free end, flush: on the line of its last segment, half the local width
   * short of the island's edge ahead (the local width read one bead back).
   */
  function trimEnds(pa, all, w, restPolys) {
    if (pa.closed || pa.pts.length < 2) return;
    var P = pa.pts, n = P.length, ends = [null, null];
    [0, 1].forEach(function (side) {
      if (pa.endDeg[side] !== 1) return;
      var e = side === 0 ? P[0] : P[n - 1], f = side === 0 ? P[1] : P[n - 2];
      var L = Math.hypot(e[0] - f[0], e[1] - f[1]);
      if (!(L > 1e-9)) return;
      var dir = [(e[0] - f[0]) / L, (e[1] - f[1]) / L];
      var back = Math.min(L / 2, w);
      var half = distToEdges([e[0] - dir[0] * back, e[1] - dir[1] * back], all);
      var ahead = rayToEdges(f, dir, all);
      if (!isFinite(ahead) || !isFinite(half)) return;
      var hit = [f[0] + dir[0] * ahead, f[1] + dir[1] * ahead];
      // an end that meets a walled part runs on into it, to its outer wall's centre
      var t = restPolys.length && inside(restPolys, hit[0], hit[1]) ? ahead + w / 2 : Math.max(L / 2, ahead - half);
      ends[side] = [f[0] + dir[0] * t, f[1] + dir[1] * t];
    });
    // both ends from the points as traced (a two-point path's ends are each other's)
    if (ends[0]) P[0] = ends[0];
    if (ends[1]) P[n - 1] = ends[1];
  }

  // ===========================================================================
  // Arachne - variable-width walls (wallGenerator: 'arachne')
  // ===========================================================================
  //
  // Bambu Studio's other wall generator. Classic lays every wall at one fixed
  // width, offset by one spacing, so a part whose thickness is not a whole
  // number of beads gets a gap down its middle (or nothing at all under one
  // bead). Arachne fits the walls to the thickness: it varies the beads' count
  // and width so a thin feature is filled wall to wall.
  //
  // This is NSO's own construction, written here from the behaviour and the
  // six settings Studio shows - not a port of CuraEngine's or Studio's Arachne
  // (both AGPL; see section 1 of docs/SLICER.md). docs/SLICER.md "Arachne".
  //
  //   THICK AND THIN. The region opened by the depth N classic walls and a
  //   spacing of fill need (N x spacing + spacing / 2: the half-thickness) is
  //   the thick part; it gets exactly the classic walls and fill. What the
  //   opening takes off (ribs, fins, necks, a thin part whole) is thin, and is
  //   all walls.
  //   A THIN PIECE. Its thickness T is twice its deepest inset. The beads
  //   across it: n = round((T - fat) / spacing), at least one. The outermost
  //   ones keep the nominal width; the innermost wallDistributionCount a side
  //   (and a middle bead when n is odd) share what is left equally: their
  //   width is (T - fat - fixed spacings) / their count + fat. They are laid as
  //   insets of the piece, edge to edge.
  //   THE MIDDLE. What those loops leave of the piece - a middle bead's room,
  //   and the taper where a piece narrows under its deepest - is drawn down
  //   its centreline (medialPaths), each stretch as wide as the room there:
  //     - narrower than minFeatureSize: not printed;
  //     - narrower than minBeadWidth: printed at minBeadWidth;
  //     - the width follows the room averaged over wallTransitionLength, and
  //       changes only when it moves by more than wallTransitionFilterMargin;
  //     - between loops (a middle bead), a stretch where the room opens wider
  //       than a wedge of wallTransitionAngleDeg is left out: no centre bead
  //       fills a wedge's widening gap.
  //   A support or a brim keeps the classic generator: its export says
  //   wall_generator = classic. Detect thin wall has no work under Arachne.

  var ARACHNE_STEP_MM = 0.1;          // a variable bead's width is read along its centreline at this step
  /* Studio's thresholds for a middle wall, x the inner wall's line - FITTED to the walls tester (Erik's benchmark, Studio 02.09 at 0.42 / 0.45),
     bracketed, not known: a middle of 0.70 mm stays one wall and 0.79 splits (0.70 / 0.45 = 1.56 .. 1.76); 0.25 is no middle and 0.45 is one
     (0.55 .. 0.99). The middle of each bracket. */
  var ARACHNE_SPLIT = 1.65, ARACHNE_ADD = 0.75;

  /**
   * The room across a piece at a point near its centreline: to the nearest edge, plus on through the point to the edge across. Not twice the
   * nearest: the raster centreline (medialPaths) can sit half a pixel off the middle.
   */
  function roomAt(edges, q) {
    var best = Infinity, nx = 0, ny = 0;
    for (var e = 0; e < edges.length; e += 2) {
      var A = edges[e], B = edges[e + 1], dx = B[0] - A[0], dy = B[1] - A[1], L2 = dx * dx + dy * dy;
      var t = L2 > 0 ? Math.max(0, Math.min(1, ((q[0] - A[0]) * dx + (q[1] - A[1]) * dy) / L2)) : 0;
      var px = A[0] + t * dx, py = A[1] + t * dy, d = Math.hypot(q[0] - px, q[1] - py);
      if (d < best) { best = d; nx = px; ny = py; }
    }
    if (!(best > 1e-9) || !isFinite(best)) return 0;
    var across = rayToEdges(q, [(q[0] - nx) / best, (q[1] - ny) / best], edges);
    return isFinite(across) ? best + Math.min(across, 3 * best + 1) : 2 * best;
  }

  /** The fraction lever (of the nozzle) as mm. */
  function ofNozzle(o, v, d) { return (v != null && isFinite(v) ? v : d) * o.nozzleMm; }

  /**
   * A centreline as runs of one width each: [{ pts, width, outer }]. polys the room it runs down, piece the outline of the thin piece it is
   * in, fat the bead's overlap: a step whose room is bounded by beads takes it on (a bead between beads), one bounded by the piece's own
   * outline does not, and is that stretch's outer wall. centreFill: the piece has loops (the angle rule applies between them).
   */
  function variableRuns(pa, polys, piece, fat, o, centreFill, floorMm) {
    var pts = pa.closed ? pa.pts.concat([pa.pts[0]]) : pa.pts;
    /* Minimum wall width is a share of the inner wall's line, not the nozzle: Studio widens the walls tester's 0.20 mm tube to 0.38 = 85 % of
       its 0.45 inner wall (of the 0.4 nozzle it would be 0.34). The minimum feature size stays the nozzle's, as Studio states it. */
    var minFeat = ofNozzle(o, o.minFeatureSize, 0.25), minBead = floorMm != null ? floorMm : (o.minBeadWidth != null && isFinite(o.minBeadWidth) ? o.minBeadWidth : 0.85) * o.innerWallWidthMm;
    var margin = ofNozzle(o, o.wallTransitionFilterMargin, 0.25), tLen = ofNozzle(o, o.wallTransitionLength, 1);
    var wMax = 2 * o.innerWallWidthMm, angle = o.wallTransitionAngleDeg != null ? o.wallTransitionAngleDeg : 10;
    /* the path cut into short steps, the room at each step's middle */
    var edges = [];
    polys.forEach(function (P) { for (var e = 0; e < P.length; e++) edges.push(P[e], P[(e + 1) % P.length]); });
    var pEdges = [];
    piece.forEach(function (P) { for (var e = 0; e < P.length; e++) pEdges.push(P[e], P[(e + 1) % P.length]); });
    var seg = [];
    for (var i = 0; i + 1 < pts.length; i++) {
      var a = pts[i], b = pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L / ARACHNE_STEP_MM));
      for (var k = 0; k < n; k++) {
        var p0 = [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n], p1 = [a[0] + (b[0] - a[0]) * (k + 1) / n, a[1] + (b[1] - a[1]) * (k + 1) / n];
        var mid = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2], room = roomAt(edges, mid);
        seg.push({ a: p0, b: p1, len: L / n, room: room, outer: distToEdges(mid, pEdges) <= room / 2 + 0.02 });
      }
    }
    if (!seg.length) return [];
    var at = [], acc = 0;
    seg.forEach(function (s) { at.push(acc + s.len / 2); acc += s.len; });
    var total = acc;
    /* the room averaged over the transition length (a closed path wraps round) */
    var smooth = seg.map(function (s, i) {
      var sum = 0, wsum = 0;
      for (var j = 0; j < seg.length; j++) {
        var dd = Math.abs(at[j] - at[i]);
        if (pa.closed) dd = Math.min(dd, total - dd);
        if (dd <= tLen / 2) { sum += seg[j].room * seg[j].len; wsum += seg[j].len; }
      }
      return wsum > 0 ? sum / wsum : s.room;
    });
    /* the width each step asks for; the bead starts at their median (not at an end, where the room tapers) */
    var want = seg.map(function (s, i) {
      var r = smooth[i], wv = 0;
      if (s.room >= minFeat && r >= minFeat) {
        wv = Math.max(minBead, Math.min(wMax, r + (s.outer ? 0 : fat)));
        /* a wedge between loops: the room opening faster than the angle allows (read over the transition length, away from an open end) */
        if (centreFill && !s.outer && angle > 0) {
          var i0 = i, i1 = i;
          while (i0 > 0 && at[i] - at[i0 - 1] <= tLen / 2) i0--;
          while (i1 + 1 < seg.length && at[i1 + 1] - at[i] <= tLen / 2) i1++;
          var span = at[i1] - at[i0], nearEnd = !pa.closed && (at[i] < ARACHNE_STEP_MM || total - at[i] < ARACHNE_STEP_MM);
          if (span > 0 && !nearEnd) {
            var opening = 2 * Math.atan(Math.abs(seg[i1].room - seg[i0].room) / span / 2) * 180 / Math.PI;
            if (opening > angle) wv = 0;
          }
        }
      }
      return wv;
    });
    var live = want.filter(function (v) { return v > 0; }).sort(function (x, y) { return x - y; });
    var cur = live.length ? Math.round(live[live.length >> 1] * 1000) / 1000 : null, runs = [], run = null;
    seg.forEach(function (s, i) {
      var wv = want[i];
      if (wv > 0) {
        if (Math.abs(wv - cur) > margin) cur = Math.round(wv * 1000) / 1000;
        wv = cur;
      }
      if (run && run.width === wv && run.outer === s.outer) run.pts.push(s.b);
      else { run = { width: wv, outer: s.outer, pts: [s.a, s.b] }; runs.push(run); }
    });
    /* A RUN'S STEPS JOINED where they lie in line: the room is read every ARACHNE_STEP_MM, but a straight run of one width is one move. The
       owner's max flow bar (2026-12-05): its 1.2 mm cup wall's middle gap laid as 0.1 mm moves - 2,200 a layer, 9 MB of G-code - each a
       segment the printer must plan, at 117 mm/s over a thousand a second */
    runs.forEach(function (r) { r.pts = inLine(r.pts); });
    return runs.filter(function (r) { return r.width > 0 && pathLength(r.pts, false) >= minFeat; });
  }
  function inLine(pts) {
    if (pts.length < 3) return pts;
    var out = [pts[0]];
    for (var i = 1; i + 1 < pts.length; i++) {
      var a = out[out.length - 1], b = pts[i], c = pts[i + 1], dx = c[0] - a[0], dy = c[1] - a[1], L = Math.hypot(dx, dy);
      if (L > 1e-9 && Math.abs((b[0] - a[0]) * dy - (b[1] - a[1]) * dx) / L < 0.002 && (b[0] - a[0]) * dx + (b[1] - a[1]) * dy > 0) continue;
      out.push(b);
    }
    out.push(pts[pts.length - 1]);
    return out;
  }

  /**
   * Arachne walls for one layer region, in perimeters()' shape - { loops: [{ depth, cs, width }], wallCount, infillRegion } - and `extra`, the
   * variable middle beads ([{ feature, width, closed, pts }]). The thick part's loops and infill region are perimeters()' own.
   */
  function arachneWalls(g, region, h, o, above) {
    var we = o.outerWallWidthMm, wi = o.innerWallWidthMm, s = spacingOf(wi, h), fat = wi - s;
    if (!(o.wallLoops >= 1)) { var none = perimeters(g, region, h, o, above); none.extra = []; none.thinPieces = 0; none.variableBeads = 0; return none; }   /* no walls: nothing to fit */
    var N = Math.round(o.wallLoops), d = Math.max(1, Math.min(N, Math.round(o.wallDistributionCount || 1)));
    var minFeat = ofNozzle(o, o.minFeatureSize, 0.25), minBead = (o.minBeadWidth != null && isFinite(o.minBeadWidth) ? o.minBeadWidth : 0.85) * wi;   /* as variableRuns: of the inner wall's line */
    var rho = N * s + s / 2;
    var thickCore = g.offset(region, -rho);
    var thick = g.isEmpty(thickCore) ? g.empty() : g.inter(region, g.offset(thickCore, rho));
    var thin = g.diff(region, thick);
    thin = g.offset(g.offset(thin, -minFeat / 2), minFeat / 2);
    /* nothing thin: the classic walls of the region itself, byte for byte */
    if (g.isEmpty(thin)) thick = region;
    var per = perimeters(g, thick, h, o, above);
    per.loops.forEach(function (lp) { lp.width = lp.depth === 0 ? we : wi; });
    var extra = [], pieces = 0, beads = 0;
    g.parts(thin).forEach(function (pc) {
      if (!(pc.area() >= minFeat * minFeat)) return;
      var Tdeep = 2 * insetDepth(g, pc, rho + s);
      if (Tdeep < minFeat) return;
      pieces++;
      /* MEASURED ON A REAL ARACHNE SLICE (2026-11-20: Erik's wall-thickness benchmark, the owner's walls-tester_arachne.gcode.3mf, Studio
         02.09, 2 walls 0.42 / 0.45; docs/SLICER.md "Arachne"):
           - the piece's thickness is its typical one, twice its area over its outline (exact for a tube or a strip), not its deepest point:
             an L's corner is deeper than its legs, and set a count its legs do not have (a 0.8 mm L came out as two 0.50 beads, Studio's 0.42);
           - the beads across: its thickness less one overlap, over the inner wall's spacing, rounded - never more than two a wall loop
             (a 2 mm L at 2 walls: four; 1.55 mm: four; 1.17: three; 0.79: two; 0.59: one - every count of the 13 thin samples Studio's);
           - Wall distribution count 1: only the middle varies - the middle bead of an odd count, the innermost pair of an even one; every
             bead outside them keeps its own width (a 1.39 mm tube: 0.42, 0.64, 0.42 - Studio's to the hundredth);
           - the beads overlap as any wall's do: two across a 0.79 mm tube are (0.79 + overlap) / 2 = 0.42 each, Studio's */
      /* the thickness: a piece with no hole has the area and outline of a rectangle of its thickness and length (exactly so for a strip or an
         L), one with holes those of a ring (2 x area / outline: a tube's exactly) - never more than its deepest point */
      var perim = 0, rings = g.polys(pc);
      rings.forEach(function (q) { perim += pathLength(q, true); });
      var Ar = pc.area(), Tm = rings.length === 1 ? (perim - Math.sqrt(Math.max(0, perim * perim - 16 * Ar))) / 4 : 2 * Ar / perim;
      var T = perim > 0 && Tm > 0 ? Math.min(Tdeep, Tm) : Tdeep;
      /* THE COUNT, as Studio's (the walls tester's 0.2 - 1.6 mm tubes and 0.4 - 2.0 mm L legs, its digits' 0.7 mm strokes): nominal walls a side
         from the outside in, as many as leave a middle wall of at least ARACHNE_ADD x the inner wall's line (1.0 mm: two walls, no middle -
         1.2 mm: three); that middle is one wall up to ARACHNE_SPLIT x the line, then a pair (a 0.7 mm stroke: one; a 0.8 mm tube: two; 1.4: three
         with a 0.64 middle; 1.6: four). Never more than two a wall loop. */
      var spAt = function (k) { return k === 0 ? we - fat : wi - fat; };
      var pairs = 0, used = 0;
      while (2 * (pairs + 1) + 1 <= 2 * N && T - 2 * (used + spAt(pairs)) >= ARACHNE_ADD * wi) { used += spAt(pairs); pairs++; }
      var middle = T - 2 * used;
      var n = Math.max(1, Math.min(2 * N, middle > ARACHNE_SPLIT * wi ? 2 * pairs + 2 : 2 * pairs + 1)), side = Math.floor(n / 2);
      var V = Math.min(n, 2 * d - (n % 2)), fixed = (n - V) / 2, fixedSum = 0;
      for (var kf = 0; kf < fixed; kf++) fixedSum += spAt(kf);
      var sp = (T - fat - 2 * fixedSum) / V;
      var c = fat / 2, prev = 0, bands = [];
      for (var k = 0; k < side; k++) {
        var spk = k < fixed ? spAt(k) : sp;
        c += (prev + spk) / 2; prev = spk;
        /* a loop only where its two sides stand apart: where the piece narrows they would lie on each other (a sliver drawn out and back);
           there the middle bead takes the room instead - the count drops by one, the width follows */
        var cs = g.offset(g.offset(g.offset(pc, -c), -spk / 4), spk / 4);
        if (g.isEmpty(cs)) break;
        var width = k < fixed ? (k === 0 ? we : wi) : spk + fat;
        per.loops.push({ depth: k, cs: cs, width: width, variable: k >= fixed });
        bands.push(g.diff(g.offset(cs, spk / 2), g.offset(cs, -spk / 2)));
        beads++;
      }
      if (bands.length > per.wallCount) per.wallCount = bands.length;
      /* the middle: what the loops leave of the piece, down its centreline at the room's width */
      var rest = bands.length ? g.diff(pc, g.unionAll(bands)) : pc, piecePolys = g.polys(pc);
      rest = g.offset(g.offset(rest, -minFeat / 2), minFeat / 2);
      g.parts(rest).forEach(function (rp) {
        var polys = g.polys(rp);
        var med = medialPaths(polys, wi, []);
        if (!med) {
          /* NO CENTRELINE A BEAD LONG (a dot: the walls tester's 0.8 mm decimal points): one short bead across its long way, Studio's 0.42 */
          if (bands.length || !(rp.area() >= minBead * minBead)) return;
          var bx = rp.bounds(), lx = bx.max[0] - bx.min[0], ly = bx.max[1] - bx.min[1], cx = (bx.min[0] + bx.max[0]) / 2, cy = (bx.min[1] + bx.max[1]) / 2;
          var half = Math.max(0.05, (Math.max(lx, ly) - we) / 2), dw = Math.max(minBead, Math.min(we, Math.min(lx, ly)));
          extra.push({ feature: 'Outer wall', width: dw, closed: false, pts: lx >= ly ? [[cx - half, cy], [cx + half, cy]] : [[cx, cy - half], [cx, cy + half]], variable: true });
          beads++;
          return;
        }
        med.forEach(function (pa) {
          variableRuns(pa, polys, piecePolys, fat, o, bands.length > 0).forEach(function (r) {
            extra.push({ feature: r.outer ? 'Outer wall' : 'Inner wall', width: r.width, closed: false, pts: r.pts, variable: true });
            beads++;
          });
        });
      });
      if (!per.wallCount) per.wallCount = 1;
    });
    /* the loops inner first is the caller's (by depth, deepest first) */
    per.loops.sort(function (a, b) { return a.depth - b.depth; });
    per.extra = extra;
    per.thinPieces = pieces;
    per.variableBeads = beads;
    return per;
  }

  /* A PATTERN FOR EACH FLOOR (o.waveFloorPatterns, NSO's wave_overhang_floor_patterns; the owner, 2026-12-22: "gonna need that other
     pattern-per layer list, as I'd like to try wave-wave hilbert etc"): the floors over a wave named one by one, first floor first -
     "wave, wave, hilbert". "wave": the floor tied to the wave in its sweep, strands along the fronts - while every floor under it is one
     too; after another pattern, straight lines along the fronts, untied. The rest: the floor's fill in that pattern. The list is the count
     of floors, and - with Tie above on - its leading waves the count tied; an empty list leaves Floor layers and Floor pattern as they are */
  var FLOOR_LIST_NAMES = { wave: 'wave', waves: 'wave', tie: 'wave', tied: 'wave', profile: 'profile', zigzag: 'zigzag', rectilinear: 'zigzag', rect: 'zigzag', lines: 'zigzag',
    monotonic: 'monotonic', monotonicline: 'monotonicline', concentric: 'concentric', archimedeanchords: 'archimedeanchords', chords: 'archimedeanchords',
    hilbertcurve: 'hilbertcurve', hilbert: 'hilbertcurve', octagramspiral: 'octagramspiral', octagram: 'octagramspiral',
    wavescales: 'wavescales', scales: 'wavescales', herringbone: 'herringbone', chevron: 'chevron', fishbone: 'fishbone' };
  /* (a number after "wave" is that tied floor's own speed, mm/s - "wave, wave 8, wave 12": the owner, 2026-12-22, "tie as many in as
     needed, and if possible speed a few up if the print allows"; none: the waves' speed) */
  function floorPatternList(v) {
    var out = [], re = /([a-z]+)\s*(\d+(?:\.\d+)?)?/g, m, src = Array.isArray(v) ? v.join(', ') : String(v || '');
    out.speeds = [];
    while ((m = re.exec(src.toLowerCase())) && out.length < 30) { var nme = FLOOR_LIST_NAMES[m[1]]; if (nme) { out.push(nme); out.speeds.push(nme === 'wave' && +m[2] > 0 ? Math.min(300, +m[2]) : 0); } }
    return out;
  }

  function sliceObjects(objects, opts, wasm) {
    var o = defaultsFor(opts && opts.nozzleMm, opts);
    var fpl = floorPatternList(o.waveFloorPatterns);
    var cascadeAfter = o.waveCascadeLayers;
    /* (the tie is Tie above's to give: unticked, a "wave" floor is lines along the fronts in its own layer - the owner, 2026-12-22: "no mystery settings") */
    if (fpl.length) { var fpT = 0; while (o.waveTie && fpT < fpl.length && fpl[fpT] === 'wave') fpT++; o = Object.assign({}, o, { _floorPats: fpl, _tieSpeeds: fpl.speeds, _tieCount: fpT, waveFloorLayers: fpl.length, waveTie: fpT > 0 }); }
    /* CASCADE LAYERS COUNT FROM THE FLOORS (o.waveCascadeLayers, NSO's wave_overhang_build_layers; the owner, 2026-12-22: "How many layers
       in the cascade should follow the floors? ... 0 means floors only"): with the cascade on, the floors always go down with the wave,
       and this many layers after them. No floors and none after: nothing to cascade. (null: waveBuildLayers as given - from the wave, 0 all) */
    if (o.waveBuildUp && cascadeAfter != null) {
      var cascN = (o.waveFloorLayers >= 0 ? Math.round(o.waveFloorLayers) : 2) + Math.max(0, Math.round(cascadeAfter));
      o = Object.assign({}, o, { waveBuildLayers: cascN, waveBuildUp: cascN > 0 });
    }
    /* THE CASCADE CLIMBS NO MORE THAN WAVE_BUILD_MAX_CLIMB LAYERS AT A TIME (the owner's P1S, the Step-back stairs, 2026-12-24: the back of the
       toolhead marks what stands 10 levels over the nozzle, the left 12 - "cap the cascade at 10"): a phase that many layers at most; with
       no phases, that many layers over the wave built with it - the rest in their own turn */
    if (o.waveBuildUp) {
      var climb = o.waveMaxClimb > 0 ? Math.round(o.waveMaxClimb) : WAVE_BUILD_MAX_CLIMB;   /* (the printer's own: nso-print-planner.js waveMaxClimbOf) */
      if (o.waveBuildPhase > climb) o = Object.assign({}, o, { waveBuildPhase: climb });
      else if (!(o.waveBuildPhase > 0) && !(o.waveBuildLayers > 0 && o.waveBuildLayers <= climb)) o = Object.assign({}, o, { waveBuildLayers: climb });
    }
    /* SPIRAL VASE (o.spiralMode, Studio's spiral_mode): one wall, no infill, no top - as Studio forces them; the bottom shells stay the
       profile's. Above them each layer is the one outer wall, laid as a spiral (the pass before the result; the planner climbs it) */
    if (o.spiralMode) o = Object.assign({}, o, { wallLoops: 1, sparseDensity: 0, topShellLayers: 0, topShellThicknessMm: 0 });
    var t0 = Date.now();
    var objs = (objects || []).filter(function (ob) { return ob && ob.soup && ob.soup.length >= 9; });
    if (!objs.length) return { ok: false, reason: 'nothing to slice - no object has any triangles' };

    // one shared frame: drop everything onto the plate together
    var zMin = Infinity, zMax = -Infinity;
    objs.forEach(function (ob) {
      for (var i = 2; i < ob.soup.length; i += 3) {
        if (ob.soup[i] < zMin) zMin = ob.soup[i];
        if (ob.soup[i] > zMax) zMax = ob.soup[i];
      }
    });
    /* A RAFT (o.raftLayers; Bambu's raft_layers) lifts the whole plate: the parts and supports stand on its top, raftContactMm over it, and
       their first layer is an ordinary one (Bambu: 2.9 + 0.1 + 0.2 with 10 raft layers, 2.3 + 0.1 + 0.16 with 8) */
    var rp = raftPlan(o);
    if (rp) objs = objs.filter(function (ob) { return ob.role !== 'brim'; });        /* a raft is the plate's hold: no brim with it */
    var shiftZ = (o.dropToPlate ? -zMin : 0) + (rp ? rp.lift : 0);
    var planes = slicePlanes(zMin, zMax, rp ? Object.assign({}, o, { firstLayerMm: o.layerMm }) : o).map(function (p) {
      return { index: p.index, printZ: p.printZ + shiftZ, sliceZ: p.sliceZ, h: p.h };
    });
    if (!planes.length) return { ok: false, reason: 'the part is thinner than one layer' };

    var g = geometry(wasm);
    try {
      /* a shell thickness adds layers to a count of one or more, never to none: Studio's 0 top layers with top_shell_thickness 1 prints no top
         (the owner's anti-vibration feet, bambu_arachne.gcode.3mf: every line of every layer Sparse infill) */
      var T = o.topShellLayers > 0 ? Math.max(o.topShellLayers, Math.ceil((o.topShellThicknessMm || 0) / o.layerMm - 1e-9)) : 0;
      var B = o.bottomShellLayers > 0 ? Math.max(o.bottomShellLayers, Math.ceil((o.bottomShellThicknessMm || 0) / o.layerMm - 1e-9)) : 0;
      var Tplate = T, Bplate = B;
      var closeR = o.sliceClosingRadiusMm > 0 ? o.sliceClosingRadiusMm : 0;
      var th = o.supportThresholdDeg * Math.PI / 180;
      var minOver = o.overhangMinAreaMm2 != null ? o.overhangMinAreaMm2 : o.outerWallWidthMm * o.outerWallWidthMm;

      /* an object cut on the planes `pl` (the shared ones, or - a support, when supportLayerMaxMm is on - its own) */
      /* a support's section with its small holes filled (under 2 mm2): the Negative Sphere's apex is a ring of support 0.4 wide round a 1.2 mm hole (the support
         mesh is hollow there) and Bambu prints a disc on it - the ring alone is eaten by the wall's inset and the apex loses its top layer */
      function fillSmallHoles(cs) {
        if (g.isEmpty(cs)) return cs;
        var any = false, keep = g.polys(cs).filter(function (Pl) {
          var a2 = 0;
          for (var q = 0; q < Pl.length; q++) { var u = Pl[q], v = Pl[(q + 1) % Pl.length]; a2 += u[0] * v[1] - v[0] * u[1]; }
          if (a2 < 0 && -a2 / 2 < SUPPORT_HOLE_FILL_MM2) { any = true; return false; }
          return true;
        });
        return any ? g.of(keep, 'Positive') : cs;
      }
      function makeP(ob, oi, pl) {
        // Per-object override: a piece the user flagged non-solid is sliced
        // with gapCloseMm 0 - its open edges are the design, not a hole to
        // chord shut (the caller reads the flag; this module never infers it).
        var smOpts = ob.gapCloseMm != null ? { weldMm: o.weldMm, gapCloseMm: ob.gapCloseMm } : o;
        var pre = ob.soup && ob.soup.length ? prepSoup(ob.soup, smOpts && smOpts.weldMm > 0 ? smOpts.weldMm : 1e-4) : null;   /* welded once: the layers and every exact cut read it */
        var sm = sliceMesh(ob.soup, pl, smOpts, pre);
        var flipped = false;
        var total = 0;
        sm.sections.forEach(function (sec) { sec.loops.forEach(function (l) { total += signedArea(l); }); });
        if (total < 0) {                      // wound inside out: every loop reversed
          flipped = true;
          sm.sections.forEach(function (sec) { sec.loops.forEach(function (l) { l.reverse(); }); });
        }
        var S = sm.sections.map(function (sec) {
          var cs = g.of(sec.loops, 'Positive');
          if (closeR > 0 && !g.isEmpty(cs)) cs = g.offset(g.offset(cs, closeR, 'Miter'), -closeR, 'Miter');
          // Bambu's `resolution` (0.012 mm in both real slices): the section is
          // simplified to that deviation - it also drops the collinear points a
          // quad face split into two triangles leaves in every loop.
          cs = g.simplify(cs, o.resolutionMm);
          return ob.role === 'support' ? fillSmallHoles(cs) : cs;
        });
        /* the part cut at heights of its own choosing (soup frame, ascending sliceZ): the same section, orientation and closing as its layers - for the
           support typing's exact reach (typeSupports, byDepth) */
        /* kept by the height itself (the same float, so the same bytes): every support on this part asks it for the same layer heights */
        var exMemo = new Map();
        var exactAt = function (zsl) {
          var miss = [], asked = new Set();
          zsl.forEach(function (z) { if (!exMemo.has(z) && !asked.has(z)) { asked.add(z); miss.push(z); } });
          if (miss.length) {
            var sm2 = sliceMesh(ob.soup, miss.map(function (z) { return { sliceZ: z }; }), smOpts, pre);
            sm2.sections.forEach(function (sec, i) {
              if (flipped) sec.loops.forEach(function (l) { l.reverse(); });
              var cs = g.of(sec.loops, 'Positive');
              if (closeR > 0 && !g.isEmpty(cs)) cs = g.offset(g.offset(cs, closeR, 'Miter'), -closeR, 'Miter');
              exMemo.set(miss[i], g.simplify(cs, o.resolutionMm));
            });
          }
          return zsl.map(function (z) { return exMemo.get(z); });
        };
        return { name: ob.name || ('object ' + (oi + 1)), id: oi, mesh: sm, S: S, flipped: flipped, exactAt: exactAt, soupOk: !!(ob.soup && ob.soup.length), soup: ob.soup && ob.soup.length ? ob.soup : null,
                 nonSolid: ob.gapCloseMm === 0,
                 role: ob.role === 'support' ? 'support' : ob.role === 'brim' ? 'brim' : 'part', key: ob.key, hostKey: ob.hostKey,
                 /* A SUPPORT'S OWN TOP GAP (ob.supportGapMm): over the slice's supportGapMm for this support alone - a gap ladder on one plate
                    (the owner's first CR-TPU support test, 2026-11-25: one shelf per gap) */
                 gapMm: ob.role === 'support' && ob.supportGapMm > 0 ? +ob.supportGapMm : null,
                 /* ...its own bottom distance and xy distance (ob.supportBottomGapMm, ob.supportXyMm: Calibrate's support tests, a piece a value) */
                 botGapMm: ob.role === 'support' && ob.supportBottomGapMm >= 0 ? +ob.supportBottomGapMm : null,
                 /* A SLAB OF ITS OWN LAYERS (ob.slabLayers; a stack's separator, nso_stack.js): cut in that many equal layers from its mesh's own bottom to
                    its own top, whatever the parts' grid is - so its gaps are the ones it was built with, to the dot, not whole part layers */
                 slab: ob.role === 'support' && ob.slabLayers > 0 ? Math.round(ob.slabLayers) : 0, nozzleMm: o.nozzleMm,
                 xyMm: ob.role === 'support' && ob.supportXyMm >= 0 ? +ob.supportXyMm : null,
                 /* ...and its own interface (ob.supportOptions: supportInterfaceSpacingMm, supportInterfacePattern), over the slice's */
                 optOver: ob.role === 'support' && ob.supportOptions ? (function (so) { var out = {};
                   if (so.supportInterfaceSpacingMm != null && isFinite(+so.supportInterfaceSpacingMm)) out.supportInterfaceSpacingMm = +so.supportInterfaceSpacingMm;
                   if (typeof so.supportInterfacePattern === 'string') out.supportInterfacePattern = so.supportInterfacePattern;
                   return Object.keys(out).length ? out : null; })(ob.supportOptions) : null,
                 thin: ob.detectThinWall != null ? !!ob.detectThinWall
                   : (ob.role === 'support' ? CONSTANTS.thinWall.supportsOn : !!o.detectThinWall),
                 /* A PART'S OWN SETTINGS (ob.sliceOver: the Print card's Object scope, over the plate's - app-print.js objectOptions): the
                    slicer's options this part alone differs in, its layers built with them (buildLayers) */
                 partOver: ob.role !== 'support' && ob.role !== 'brim' && ob.sliceOver && typeof ob.sliceOver === 'object' && Object.keys(ob.sliceOver).length ? ob.sliceOver : null,
                 layers: [], planes: pl === planes ? null : pl };
      }
      var perObject = objs.map(function (ob, oi) { return makeP(ob, oi, planes); });
      /* COLOURS ON ONE LAYER (docs/MULTICOLOR.md; nso_paint_segment.js): a painted piece is split, layer by layer, into one region a
         filament, as Studio splits it, and each region is sliced as a part of its own - its own walls round it, its own fill - while what is
         a top or a bottom is still the whole piece's (P.Sfull). The regions come back together as one object, each path with its slot. */
      var PSEG = root && root.NSO_PaintSegment, PNT = root && root.NSO_Paint;
      if (PSEG && PNT) {
        var split = [];
        perObject.forEach(function (P, oi) {
          var ob = objs[oi];
          if (P.role !== 'part' || !ob.paint || !PNT.fits(ob.paint, ob.soup.length)) { split.push(P); return; }
          var seg = PSEG.segment(g, ob.soup, ob.paint, PNT.decode, planes, P.S, {
            topLayers: o.topColorPenetrationLayers != null ? o.topColorPenetrationLayers : T,
            bottomLayers: o.bottomColorPenetrationLayers != null ? o.bottomColorPenetrationLayers : B,
            wallWidthMm: o.outerWallWidthMm, layerMm: o.layerMm, ownFilament: ob.paint.ext && ob.paint.ext[0] || 1 });
          var slots = {};
          seg.forEach(function (byS) { Object.keys(byS).forEach(function (k) { slots[k] = 1; }); });
          Object.keys(slots).map(Number).sort(function (a, b) { return a - b; }).forEach(function (sl) {
            split.push(Object.assign({}, P, { S: seg.map(function (byS) { return byS[sl] || g.empty(); }), Sfull: P.S, slot: sl, colourOf: P, layers: [] }));
          });
        });
        perObject = split;
      }

      // Layers, object by object.
      var oPlate = o;
      var buildLayers = function (P) {
        /* a part's own settings (P.partOver) over the plate's: everything below reads this part's o, its shells counted with them */
        var o = P.partOver ? Object.assign({}, oPlate, P.partOver) : oPlate;
        var T = o === oPlate ? Tplate : o.topShellLayers > 0 ? Math.max(o.topShellLayers, Math.ceil((o.topShellThicknessMm || 0) / o.layerMm - 1e-9)) : 0;
        var B = o === oPlate ? Bplate : o.bottomShellLayers > 0 ? Math.max(o.bottomShellLayers, Math.ceil((o.bottomShellThicknessMm || 0) / o.layerMm - 1e-9)) : 0;
        var PL = P.planes || planes;
        var S = P.S, n = PL.length;
        var sparsePrev = g.empty();
        var waveFloor = null;                                     /* the floor layers over this part's last waves (waveFloorPaths) */
        var lightningAt = null;                                   /* lightning: each layer's sparse region, by layer */
        /* A SUPPORT IS HOLLOW, as its export says (SHEET.slicerSettings: wall_loops 1, sparse_infill_density 0%) and as Bambu's own tree is: one wall
           round the trunk and no filler inside it. The shells (the first layers, the top under a sheet) stay the profile's. */
        /* ...and no gap infill: a support's slice was fitted on Bambu's support slices as it was (its sheets are thin walls, its trunks one loop) */
        var oS = P.role === 'support' ? Object.assign({}, o, { wallLoops: o.supportWallLoops >= 1 ? Math.round(o.supportWallLoops) : CONSTANTS.supportWalls.loops, sparseDensity: CONSTANTS.supportWalls.sparseDensity, narrowSparseMm: 0, minSparseAreaMm2: 0, gapFill: false }) : o;
        var TT = P.role === 'support' ? CONSTANTS.supportWalls.topShellLayers : T, BB = P.role === 'support' ? CONSTANTS.supportWalls.bottomShellLayers : B;
        if (P.role === 'brim') {
          /* a brim built with the supports (brimFor): one layer, its section printed as the brim's own loops, nothing else */
          for (var bi = 0; bi < n; bi++) {
            var BL = { index: bi, printZ: PL[bi].printZ, h: PL[bi].h, paths: [], areaMm2: g.area(S[bi]), wallCount: 0 };
            if (bi === 0 && !g.isEmpty(S[0])) { BL.paths = brimLoops(g, S[0], o, PL[0].h); BL.brimLoops = BL.paths.length; }
            P.layers.push(BL);
          }
          return;
        }
        /* LAYER EDITS (o.layerEdits, NSO's nso_layer_edits; the owner, 2026-12-19: "turn a layer of solid infill into sparse infill, or
           change the direction of line path of a layer, so I can experiment"): a part's layers whose Z falls in an edit's range fill as it
           says - all solid or all sparse (top, bottom and bridges too), at its own sparse density, its lines at its own angle. The walls stay. */
        var oBase = o, oSBase = oS, lEdits = P.role === 'part' && o.layerEdits && o.layerEdits.length ? o.layerEdits : null;
        for (var i = 0; i < n; i++) {
          o = oBase; oS = oSBase;
          var builtAlong = null;                                   /* ...and its frame whatever the pattern: the top's lines along the fronts */
          var builtFrame = null;                                   /* a layer built above a wave as it goes: its Hilbert frame (below) */
          var motifFrame = null;                                   /* a floor or built layer over a wave: which way its waves grow ({ a, k }: motifFill) */
          var lEdit = lEdits ? layerEditAt(lEdits, PL[i].printZ) : null;
          var lEditA = lEdit && lEdit.angleDeg != null && isFinite(lEdit.angleDeg) ? lEdit.angleDeg * Math.PI / 180 : null;
          if (lEdit && lEdit.density > 0) { o = Object.assign({}, o, { sparseDensity: lEdit.density }); oS = Object.assign({}, oS, { sparseDensity: lEdit.density }); }
          /* THE STACK EDITOR'S (2026-12-26: "click on this green rectilinear line ... swapping out pattern ... line width ... to customize stacks of
             layers, not just whole pieces"): these layers' sparse pattern, their solid pattern (the surfaces' too), their infill's line width */
          if (lEdit && (lEdit.sparsePattern || lEdit.solidPattern || lEdit.widthMm > 0)) {
            var lOver = {};
            if (EDIT_SPARSE[lEdit.sparsePattern]) lOver.sparsePattern = lEdit.sparsePattern;
            if (EDIT_SOLID[lEdit.solidPattern]) { lOver.solidPattern = lEdit.solidPattern; lOver.topPattern = null; lOver.bottomPattern = null; }
            if (lEdit.widthMm > 0) { lOver.infillWidthMm = lEdit.widthMm; lOver.solidWidthMm = null; lOver.topWidthMm = null; }
            o = Object.assign({}, o, lOver); oS = Object.assign({}, oS, lOver);
          }
          var h = PL[i].h;
          var region = P.Snp ? P.Snp[i] : S[i];          /* under a curved top (nonplanarPrep): the flat layers stop where the curved ones begin */
          /* (the layer over waves tied above: what the ties laid is this layer's already - o.waveTie) */
          var tieSeam = null, rimTied = null, rimLoops = 0, atStarts = null;
          if (P._waveTied && P._waveTied.length) {
            atStarts = P._waveOpenSides || null; P._waveOpenSides = null;          /* (the first tied floor's layer only) */
            var tL = P._waveTied.shift(), rimN = P._waveRimWalls && P._waveRimWalls.length ? P._waveRimWalls.shift() : 0;
            /* (a wave with its own walls: the strip its tied floors left round the edge is this layer's walls, that many, and its fill what the ties left) */
            if (tL && !g.isEmpty(region)) { if (rimN) { rimTied = tL; rimLoops = rimN; } else region = g.diff(region, tL); tieSeam = P._waveSeamAt || null; }
          }
          /* A FLOOR'S WALLS START ON THE POST, WHERE THE WAVE ENDED (waveFloor.seamAt; the owner, 2026-12-27: "It could start where the tool is (back
             side of pillar) but it jumps out into danger zone (tip of lip) to start the floor layer" - the aligned seam took the tip's corner).
             A cascade lays its walls in strips, each begun in its own place */
          var floorSeam = !tieSeam && !o.waveBuildUp && waveFloor && waveFloor.left > 0 && P.role === 'part' ? waveFloor.seamAt : null;
          /* ELEPHANT FOOT COMPENSATION (Studio's elefant_foot_compensation; the owner, 2026-12-08: "the first layer slightly smaller than the
             next"): a part's first layer pulled in all round - its outline in, its holes out - so the squash that spreads it lands on the wall
             above. Each part its own (Calibrate's elephant foot tiles) */
          if (i === 0 && P.role === 'part' && o.elephantFootMm > 0 && !(+o.raftLayers > 0) && !g.isEmpty(region)) region = g.offset(region, -o.elephantFootMm);
          var L = { index: i, printZ: PL[i].printZ, h: h, paths: [], areaMm2: g.area(region) };
          P.layers.push(L);
          if (g.isEmpty(region)) { L.wallCount = 0; sparsePrev = g.empty(); continue; }

          var SF = P.Sfull || S;                       /* a colour's region: what is above and below it is the whole piece */
          /* the band a layer's walls fill (outer wall plus the inner ones, to their inner edge), for ensure vertical shell thickness above */
          var wallBandOf = function (j) {
            var C = P._wallBands || (P._wallBands = []);
            if (C[j] !== undefined) return C[j];
            var sj = SF[j];
            if (!sj || g.isEmpty(sj)) return (C[j] = null);
            var band = oW.outerWallWidthMm + Math.max(0, (oS.wallLoops || 1) - 1) * spacingOf(oW.innerWallWidthMm, PL[j].h);
            return (C[j] = g.diff(sj, g.offset(sj, -band)));
          };
          var above = i + 1 < n ? SF[i + 1] : g.empty();
          var below = i > 0 ? SF[i - 1] : null;
          // Detect thin wall: the thin islands come out of the region and
          // print as their centre passes; with none, the region is as it was
          /* Arachne (o.wallGenerator): a part's walls fit to its thickness, thin features included - no Detect thin wall pass. A support and a
             brim keep the classic generator their export names. */
          var arachne = o.wallGenerator === 'arachne' && P.role === 'part';
          /* THE FIRST LAYER'S WIDTHS (Studio's initial_layer_line_width / initial_layer_infill_line_width: 0.5 at 0.4): a part's walls and fill on
             layer 0 at their own width; null - the layer's widths as on any other */
          var oW = oS;
          if (i === 0 && P.role === 'part' && (o.firstLayerWidthMm > 0 || o.firstLayerInfillWidthMm > 0)) {
            oW = Object.assign({}, oS);
            if (o.firstLayerWidthMm > 0) { oW.outerWallWidthMm = o.firstLayerWidthMm; oW.innerWallWidthMm = o.firstLayerWidthMm; }
            if (o.firstLayerInfillWidthMm > 0) { oW.infillWidthMm = o.firstLayerInfillWidthMm; oW.topWidthMm = null; oW.solidWidthMm = null; }
          }
          /* WAVE OVERHANGS (waveZoneOf): the air grown as waves is out of this layer's walls and fill - the walls stop at the held edge */
          var waveZone = null, waveCap = null, regionFull = region;
          if (o.waveOverhangs && P.role === 'part' && below && !g.isEmpty(below)) {
            waveZone = waveZoneOf(g, region, below, oW.outerWallWidthMm, spacingOf(oW.infillWidthMm, h), !!o.waveInsteadOfBridges);
            if (waveZone) region = g.diff(region, waveZone);
            /* WAVE CAP (o.waveCap): the part of the layer the shelf grows from is laid as waves too - one sheet over the post's top and out over
               the air, its joint to the post the whole top, not one strand along its edge (the owner, 2026-12-04: the floor melted that thin
               joint and the shelf dropped like a drawbridge) */
            if (waveZone && o.waveCap) {
              var capW = oW.outerWallWidthMm;
              waveCap = g.unionAll(g.parts(region).filter(function (pc) { return !g.isEmpty(g.inter(g.offset(pc, capW), waveZone)); }));
              /* CAP DEPTH (o.waveCapDepthMm, NSO's wave_overhang_cap_depth; the owner, 2026-12-19: "start pushing it back out towards the
                 edge, in a way that makes sense to allow the print to speed up on the pillar portion of the print but still keep it from
                 breaking at that ledge"): the cap only so far back from the ledge - the post behind it is an ordinary layer, its walls and
                 fill at the profile's speed, laid before the sweep; the sweep starts against it. 0: the whole post's top */
              /* ...or, by a layer edit's WAVES START (waveFrom [x, y], G-scope's Layer edit; the owner, 2026-12-20: "I want to change some of
                 what's over the pillar. Shorten where the waves lay down"): the cap as deep as that point is from the ledge. The edit is the wave
                 layer's, or one on a floor layer over it (the ties are drawn up there). */
              var capDepth = o.waveCapDepthMm > 0 ? o.waveCapDepthMm : 0;
              if (waveCap && lEdits) {
                var wFrom = lEdit && lEdit.waveFrom ? lEdit.waveFrom : null;
                for (var wf = 1; !wFrom && wf <= 4 && i + wf < n; wf++) { var eUp = layerEditAt(lEdits, PL[i + wf].printZ); if (eUp && eUp.waveFrom) wFrom = eUp.waveFrom; }
                if (wFrom) {
                  var dLedge = Infinity;
                  g.polys(waveZone).forEach(function (pl) {
                    for (var q = 0; q < pl.length; q++) {
                      var A = pl[q], B = pl[(q + 1) % pl.length], ux = B[0] - A[0], uy = B[1] - A[1], uu = ux * ux + uy * uy;
                      var tt = uu > 0 ? Math.max(0, Math.min(1, ((wFrom[0] - A[0]) * ux + (wFrom[1] - A[1]) * uy) / uu)) : 0;
                      dLedge = Math.min(dLedge, Math.hypot(wFrom[0] - A[0] - tt * ux, wFrom[1] - A[1] - tt * uy));
                    }
                  });
                  if (isFinite(dLedge)) capDepth = Math.max(capW, dLedge);
                }
              }
              if (waveCap && capDepth > 0) {
                var capStrip = g.inter(waveCap, g.offset(waveZone, capDepth));
                capStrip = g.unionAll(g.parts(capStrip).filter(function (pc) { return g.area(pc) > capW * capW; }));
                if (!g.isEmpty(capStrip)) waveCap = capStrip;
              }
              if (g.isEmpty(waveCap)) waveCap = null; else region = g.diff(region, waveCap);
            }
          }
          /* FLOOR WALL LOOPS (o.waveFloorWallLoops; -1 the profile's): the floor layers over waves laid with fewer walls - each loop round the
             free sheet shrinks along it and draws the sheet up (the owner's 30 mm PETG lip, 2026-12-04: with the outline gone, the floor's
             two loops still lifted it); 0: none, the fill out to the edge */
          if (waveFloor && waveFloor.left > 0 && !waveZone && o.waveFloorWallLoops >= 0 && P.role === 'part') oW = Object.assign({}, oW, { wallLoops: Math.round(o.waveFloorWallLoops) });
          if (rimLoops) oW = Object.assign({}, oW, { wallLoops: rimLoops });
          var thin = P.thin && !arachne ? thinWalls(g, region, oW) : null;
          /* a support has one loop and no top shell: the one-wall-on-top rule has no loop to drop there, and left to run it kept the fill out from under
             whatever stands on the layer - a pad with a pocket between its trunks printed hollow under every trunk, their second layer over air */
          var per = arachne ? arachneWalls(g, region, h, oW, oS.onlyOneWallTop && !rimLoops ? above : null)
            : perimeters(g, thin ? thin.rest : region, h, oW, oS.onlyOneWallTop && !rimLoops && P.role !== 'support' ? above : null);
          if (arachne) {
            L.variableBeads = per.variableBeads;
            per.extra.forEach(function (pa) { L.paths.push(pa); });     /* the middle beads first: inner walls first, outer last */
          }
          L.wallCount = per.wallCount;
          L.wallLoopsByDepth = per.loops.map(function (lp) { return g.polys(lp.cs).length; });

          // --- overhang (Task 5): this section outside the one below, grown
          // by the printable step h / tan(threshold)
          var step = h / Math.tan(th);
          var over = below ? g.diff(region, g.offset(below, step)) : g.empty();
          over = g.dropSmall(over, minOver);
          L.overhangCs = over;
          L.overhangMm2 = g.area(over);
          var belowPolys = below ? g.polys(below) : null, belowIn = belowPolys ? insideIndex(belowPolys) : null;

          /* ALIGNED SEAMS (o.seamAligned, Studio's seam_position aligned): each loop starts at its most hidden corner, in line with the seams below */
          var seamOn = o.seamAligned !== false && P.role === 'part', seamsPrev = P._seamsPrev || [], seamsNow = [];
          var seamMode = ({ nearest: 1, back: 1, random: 1 })[o.seamPosition] ? o.seamPosition : 'aligned', loopNo = 0;
          /* (seam placement away from overhangs: a point the layer below holds - on the first layer, all of them) */
          var seamHeld = o.seamAwayFromOverhang && belowIn ? function (x, y) { return belowIn(x, y); } : null;
          /* EMBEDDED SEAM HEADROOM (o.seamEmbeddedHeadroomMm, Studio's seam_embedded_headroom): a colour's region of a painted piece (P.Sfull) has
             walls at the joint with the next colour - inside the piece, never seen. A point of a wall is hidden there when it is more than 1.5 outer
             line widths inside the whole piece's outline. */
          var seamHidden = null;
          if (seamOn && P.Sfull && o.seamEmbeddedHeadroomMm > 0) {
            var deep = g.offset(SF[i], -1.5 * oW.outerWallWidthMm), deepPolys = g.isEmpty(deep) ? [] : g.polys(deep);
            if (deepPolys.length) seamHidden = insideIndex(deepPolys);
          }
          var frontEnd = null;                                     /* (where the last inner wall cut at the front ended) */
          per.loops.slice().reverse().forEach(function (lp) {     // inner walls first, outer last
            var feat = lp.depth === 0 ? 'Outer wall' : 'Inner wall';
            var w = lp.width || (lp.depth === 0 ? oW.outerWallWidthMm : oW.innerWallWidthMm);
            var lpPolys = seamOn || P.role === 'part' ? g.polys(lp.cs) : null;
            var loopPaths = loopsOf(g, lp.cs);
            /* (over ties run out to the strands' starts: the inner walls stop at its corners, each begun at the end nearer where the last left off) */
            if (rimTied && atStarts && lp.depth > 0) loopPaths = loopPaths.reduce(function (all, loop) {
              var pieces = openAtSides(loop.pts, 5, atStarts);
              if (!pieces) return all.concat([loop]);
              return all.concat(pieces.map(function (pts) {
                var far = function (q) { return Math.hypot(q[0] - frontEnd[0], q[1] - frontEnd[1]); };
                if (frontEnd && far(pts[pts.length - 1]) < far(pts[0])) pts = pts.slice().reverse();
                frontEnd = pts[pts.length - 1];
                return { closed: false, pts: pts };
              }));
            }, []);
            loopPaths.forEach(function (path) {
              /* a loop round a hole (the scarf joint's Contour / Contour and hole: the planner reads path.hole) */
              var isHole = P.role === 'part' && lpPolys ? loopIsHole(path.pts, lpPolys, w) : false;
              if (seamOn && path.closed !== false) {
                var prevFor = seamMode === 'aligned' ? seamsPrev : seamMode === 'nearest' ? seamsNow.slice(-1) : [];
                path.pts = placeSeam(path.pts, lpPolys, prevFor, w, { mode: seamMode, held: seamHeld, salt: i * 131 + (loopNo++),
                  hidden: lp.depth === 0 ? seamHidden : null, headroom: o.seamEmbeddedHeadroomMm });
                /* THE TIED FLOOR'S PERIMETER STARTS OVER THE POST (the owner, 2026-12-19: the pillar's corner "hanging off" - the aligned seam took the
                   corner, where the wave layer's first strand starts too): its outer wall begins at the point of it nearest the middle of what holds
                   the wave - on solid wall, clear of the corners */
                if (tieSeam && (lp.depth === 0 || rimLoops) && path.closed !== false) path.pts = startNear(path.pts, tieSeam);
                if (floorSeam && path.closed !== false) path.pts = startNear(path.pts, floorSeam);
                seamsNow.push(path.pts[0]);
              }
              /* A SUPPORT'S RINGS START ROUND THE RING, A NEW PLACE EVERY LAYER (o.supportSeamStagger). A tree's trunk is one wall: started at the
                 same point every layer, each ring's thin beginning (the nozzle has just travelled; TPU most of all) stacks into a slit up the
                 trunk - the owner's TPU trunks printed split open. Nothing of a support is seen, so its seam is spread, not hidden. */
              else if (P.role === 'support' && o.supportSeamStagger !== false && path.closed !== false) path.pts = staggerStart(path.pts, i);
              var seq = [];
              /* (a wall cut open for the ties stays open: splitOverhang takes a loop, and would close it across the ties) */
              if (path.closed === false) seq.push({ feature: feat, width: w, closed: false, pts: path.pts });
              else splitOverhang(path, belowPolys, i, w, o.overhangEdgeFrac, o.overhangSubMm, belowIn).forEach(function (piece) {
                if (!piece.over) { var pw = { feature: feat, width: w, closed: piece.closed, pts: piece.pts }; if (isHole) pw.hole = true; seq.push(pw); return; }
                /* a hanging wall that is a line width or more from the layer below on both sides is a bridge of its own (path.span) */
                spanPieces(piece, belowIn, w, o.overhangSpanMinMm).forEach(function (sp) {
                  var pa = { feature: 'Overhang wall', width: w, closed: sp.closed, pts: sp.pts };
                  if (sp.span) pa.span = true;
                  seq.push(pa);
                });
              });
              /* A LOOP STARTS WHERE IT IS HELD (o.seamOffOverhang): a loop cut into pieces is the same loop, so it may begin at any of them.
                 Begun at a piece that hangs - the seam fell on a corner of the gap - its first line is laid into the air from a start that
                 rests on nothing, and pulled along: the owner's CR-TPU roof threw its back walls off the back edge, both loops starting at the
                 gap's corner with a 15.7 mm hanging run (2026-11-15), where the front walls, entered from the block beside the gap, held. */
              /* Only a run that hangs from end to end (span) moves the start - a wall that only partly hangs is laid on its own edge, and
                 moving its start put a CR-TPU prime and wipe on the slanting lip face (the owner's next print). And the loop is not begun at
                 the far end of the held pieces but a short lead-in before the run: the held piece before it is cut LEAD_IN_MM from its end
                 and the loop begins there, so the nozzle starts on the layer below, close to where the old start was, and comes into the
                 run already laying - not across the roof to a prime at the gap's far corner. */
              if (o.seamOffOverhang !== false && seq.length > 1 && seq[0].span) {
                var lastP = seq[seq.length - 1];
                if (lastP.feature !== 'Overhang wall' && lastP.pts.length > 1) {
                  var cut = cutFromEnd(lastP.pts, SEAM_LEAD_IN_MM);
                  var lead = Object.assign({}, lastP, { pts: cut.tail }), rest = Object.assign({}, lastP, { pts: cut.head });
                  seq = [lead].concat(seq.slice(0, seq.length - 1), cut.head.length > 1 ? [rest] : []);
                } else {
                  var k0 = -1;
                  for (var sk = 1; sk < seq.length; sk++) if (seq[sk].feature !== 'Overhang wall') { k0 = sk; break; }
                  if (k0 > 0) seq = seq.slice(k0).concat(seq.slice(0, k0));
                }
              }
              seq.forEach(function (pa) { L.paths.push(pa); });
            });
          });

          if (seamOn) P._seamsPrev = seamsNow;
          /* gap infill after the walls, as Studio prints it */
          if (per.gaps) {
            var gp = gapPaths(g, per.gaps, region, h, o);
            /* a gap line that runs right round (its ends a line apart) is a loop too: it begins at the walls' seam, not where it fell (the Gulf
               logo's rim: a gap ring between its two walls began and ended half way down the smooth side, a break and a fleck there) */
            if (seamOn) gp.forEach(function (pa) {
              var q = pa.pts, m = q.length;
              if (m < 4 || Math.hypot(q[0][0] - q[m - 1][0], q[0][1] - q[m - 1][1]) > 1.5 * pa.width) return;
              var ring = q.slice(), nearPrev = seamsNow.concat(seamsPrev);
              var rot = placeSeam(ring, [ring], nearPrev, pa.width);
              if (rot !== ring) pa.pts = rot;
            });
            gp.forEach(function (pa) { L.paths.push(pa); }); L.gapPaths = gp.length;
          }
          if (thin) {
            /* A THIN RING BEGINS AT ITS MOST HIDDEN BEND (the owner, 2026-12-08, the max flow horseshoe: "The seam, is yet again in one of the
               longer walls. Slowing down the whole print" - its one-line wall began wherever the centreline did, on the long back straight,
               and every lap stopped there). Placed as the walls' seams are, the ring taken as its own outline: an inward bend first (the
               horseshoe's slot end, where MakerWorld's seam is), else the tightest round, in line with the layer below's. Its turn taken 45 mm either side (capped at a sixth of the ring), past half the bend, so a smooth bend's middle wins - its apex. */
            var thinPrev = P._thinSeams || [], thinNow = [];
            thin.paths.forEach(function (pa) {
              var q = pa.pts;
              if (seamOn && pa.closed && q.length >= 4) { q = placeSeam(q, [q], thinPrev.concat(thinNow), oW.outerWallWidthMm, { mode: seamMode, reach: 45 }); thinNow.push(q[0]); }
              /* (the tied floor's perimeter is a ring a wall wide - a thin ring: begun over the post too, as above) */
              if ((tieSeam || floorSeam) && pa.closed && q.length >= 3) q = startNear(q, tieSeam || floorSeam);
              L.paths.push({ feature: 'Outer wall', width: oW.outerWallWidthMm, closed: pa.closed, pts: q, thinWall: true });
            });
            if (seamOn) P._thinSeams = thinNow;
            L.thinWalls = thin.paths.length;
            if (!L.wallCount) L.wallCount = 1;
          }

          // --- shells (top / bottom solid) and sparse
          var inner = per.infillRegion;
          if (rimTied) inner = g.diff(inner, g.offset(rimTied, oW.outerWallWidthMm * (0.5 - TIE_RIM_OVERLAP)));
          var cover = null;
          for (var k = 1; k <= TT; k++) {
            var up = i + k < n ? SF[i + k] : g.empty();
            cover = cover ? g.inter(cover, up) : up;
          }
          for (var kb = 1; kb <= BB; kb++) {
            var dn = i - kb >= 0 ? SF[i - kb] : g.empty();
            cover = cover ? g.inter(cover, dn) : dn;
          }
          if (!cover) cover = region;
          var solid = g.diff(inner, cover);
          var sparse = g.inter(inner, cover);
          /* SOLID LAYERS AT INTERVALS (o.solidEveryLayers; the owner, 2026-12-30, on what tells the most about cooling: "how a bridge layer goes
             down over sparse infill ... lay a few layers of sparse, followed by a few layers of solid, on repeat"): above the bottom shell, that
             many sparse layers, then o.solidRunLayers solid ones, again and again. Each group's first layer lies on sparse infill and prints
             as the bridge it is (bridgeInner, below) */
          if (o.solidEveryLayers > 0 && P.role === 'part' && i >= BB && !g.isEmpty(sparse)) {
            var cycN = o.solidEveryLayers + Math.max(1, o.solidRunLayers || 1);
            if ((i - BB) % cycN >= o.solidEveryLayers) { solid = g.union(solid, sparse); sparse = g.empty(); }
          }
          /* THE FLOOR AS A GRID (o.waveFloorGridMm): this floor layer's room over the waves - and a little back over the post, where its ribs
             start - for waveFloorPaths to lay its spaced lines in */
          if (waveFloor && waveFloor.left > 0 && !waveZone && o.waveFloorGridMm > 0 && waveFloor.zoneCs) {
            waveFloor.gridRoom = g.inter(inner, g.offset(waveFloor.zoneCs, WAVE_GRID_ANCHOR_MM));
            waveFloor.w = oW.infillWidthMm;
          }
          /* A FLOOR OVER WAVES IS SOLID: the floor layers are the sheet's thickness while it is thin, and one past the bottom shell was sparse
             (the owner's 3-floor 30 mm lip, 2026-12-04: its third floor a 15 % grid over a one-strand sheet) */
          if (waveFloor && waveFloor.left > 0 && !waveZone && waveFloor.zoneCs && !g.isEmpty(sparse)) {
            /* ...and over the WAVE CAP too (the owner's four floors, 2026-12-22: "the floors skipped a whole section of the wave, never came
               back" - the cap's 2.5 mm at the post's edge is wave like the rest, and the floors over it were the profile's sparse infill) */
            var flz = g.inter(sparse, waveFloor.solidCs || waveFloor.zoneCs);
            if (g.area(flz) > 1e-6) { solid = g.union(solid, flz); sparse = g.diff(sparse, flz); }
          }
          /* ENSURE VERTICAL SHELL THICKNESS (Studio's ensure_vertical_shell_thickness, on in every Bambu process). A wall that starts on this
             part's own interior - a step rising out of a flat top - stood on sparse infill: the owner's PETG cooling steps (2026-12-03) tore
             along every step's back edge, the next step's outer wall laid over 15 % infill and the top's edge beside it held by nothing. As
             Studio, for the top shell's layers under it, the band each wall of a layer above will stand on is solid where it would be sparse. */
          if (o.ensureVerticalShell !== false && P.role === 'part' && TT > 0 && !g.isEmpty(sparse)) {
            var shellUp = null;
            for (var ku = 1; ku <= TT && i + ku < n; ku++) {
              var rg = wallBandOf(i + ku);
              if (rg && !g.isEmpty(rg)) shellUp = shellUp ? g.union(shellUp, rg) : rg;
            }
            /* ...a wall that starts well inside this layer - a step rising out of a flat top - not one a little inside its edge: a slope's
               walls step in a fraction of a band a layer, and the solid under them made a slope's shell thick where Studio's is not (a painted
               P1S model's tower lengths went 15 % over Studio's). Inside this layer's own wall band by as much again. */
            if (shellUp) shellUp = g.inter(shellUp, g.offset(SF[i], -2 * (oW.outerWallWidthMm + Math.max(0, (oS.wallLoops || 1) - 1) * spacingOf(oW.innerWallWidthMm, h))));
            if (shellUp && !g.isEmpty(shellUp)) {
              var vsh = g.inter(sparse, shellUp);
              if (g.area(vsh) > 1e-6) { solid = g.union(solid, vsh); sparse = g.diff(sparse, vsh); }
            }
          }
          // A sparse strip too narrow to hold infill is printed solid. The width
          // is bracketed by the two real slices: 0.875 mm strips (under
          // supportwithinsupport's ribs) came out solid, 1.0 mm strips (over the
          // tabletop's leg arms) came out sparse; 1.7 x spacing = 0.944 mm at
          // 0.62 / 0.3 sits inside that bracket (docs/SLICER.md section 3).
          var narrowR = (oS.narrowSparseMm != null ? oS.narrowSparseMm : 1.7 * spacingOf(oW.infillWidthMm, h)) / 2;
          if (narrowR > 0 && !g.isEmpty(sparse)) {
            var opened = g.offset(g.offset(sparse, -narrowR), narrowR);
            var narrow = g.diff(sparse, opened);
            /* ...only where it borders solid infill (2026-11-20). The strips this rule was fitted on lie between solid regions (under the ribs,
               between top surfaces); a strip between WALLS - the core of a thin-walled part - stays sparse in Studio down to 0.515 mm between
               the infill lines' centres (Erik's wall-thickness benchmark, the owner's walls-tester slices: three L legs, 1.31 / 0.91 / 0.52
               mm strips, all sparse, Arachne and Classic alike) */
            if (g.area(narrow) > 1e-6 && !g.isEmpty(solid)) {
              var touch = g.inter(narrow, g.offset(solid, spacingOf(oW.infillWidthMm, h)));
              narrow = g.unionAll(g.parts(narrow).filter(function (pc) { return !g.isEmpty(g.inter(pc, touch)); }));
            } else narrow = g.empty();
            if (g.area(narrow) > 1e-6) { solid = g.union(solid, narrow); sparse = g.diff(sparse, narrow); }
          }
          // a sparse island too small to hold infill is printed solid
          if (oS.minSparseAreaMm2 > 0) {
            var small = g.unionAll(g.parts(sparse).filter(function (p) { return p.area() < oS.minSparseAreaMm2; }));
            if (!g.isEmpty(small)) { solid = g.union(solid, small); sparse = g.diff(sparse, small); }
          }
          if (lEdit && lEdit.fill === 'sparse') { sparse = g.union(sparse, solid); solid = g.empty(); }
          else if (lEdit && lEdit.fill === 'solid') { solid = g.union(solid, sparse); sparse = g.empty(); }
          /* A HOLLOW WAVE (o.wavePostSolid: the Waves test with Infill 0; the owner, 2026-12-27: "a hollow wave.. ie.. wave/floor/s and outer walls
             stacked up"): the post under the wave solid all the same - empty, the wave's first lines were laid across a hole */
          if (o.wavePostSolid && P.role === 'part' && !P._waveFrame && !waveZone) { solid = g.union(solid, sparse); sparse = g.empty(); }
          if (lEdit) L.edited = { fill: lEdit.fill || null, density: lEdit.density > 0 ? lEdit.density : null, angleDeg: lEditA != null ? lEdit.angleDeg : null };
          var top = g.inter(solid, g.diff(region, above));
          var bottomOpen = below ? g.inter(solid, g.diff(region, below)) : solid;
          // internal bridge: solid laid straight onto the previous layer's sparse
          var bridgeInner = below ? g.inter(g.diff(solid, bottomOpen), sparsePrev) : g.empty();
          var wInfB = oW.infillWidthMm;
          // An internal bridge needs room to be one: over strips narrower than
          // two lines (the tabletop's 1.0 mm leg arms) Bambu printed plain
          // solid infill, over the 27 mm field under supportwithinsupport's
          // lid a bridge. Opened by one line width.
          if (!g.isEmpty(bridgeInner)) bridgeInner = g.offset(g.offset(bridgeInner, -wInfB), wInfB);
          var topOnly = g.diff(top, bottomOpen), ironTop = topOnly;
          /* ONE LAYER, LAID ONCE (the owner, 2026-12-28, Top layers 1: "another layer of rectilinear sneaking in on the top layer"): with one top
             layer the top lies straight on the sparse infill, so it was both the bridge over it and the top surface - 2402 mm of fishbone and
             2720 mm of rectilinear at the same height. Over a wave it is the bridge layer, in its pattern, taking the whole of the top it is part
             of (the rim over the walls below too); on any other part it is the top surface, as Studio's bridges are never its top */
          if (P.role === 'part' && !g.isEmpty(bridgeInner) && g.area(g.inter(bridgeInner, topOnly)) > 1e-6) {
            if (P._waveFrame && !waveZone) {
              var asBridge = g.parts(topOnly).filter(function (pc) { return g.area(g.inter(pc, bridgeInner)) > 1e-6; });
              asBridge = g.unionAll(asBridge);
              bridgeInner = g.union(bridgeInner, asBridge);
              topOnly = g.diff(topOnly, asBridge);
            } else bridgeInner = g.diff(bridgeInner, topOnly);
          }
          var internal = g.diff(g.diff(g.diff(solid, top), bottomOpen), bridgeInner);
          // Solid strips left between top surfaces narrower than the narrow
          // width (supportwithinsupport z 8.1: 0.875 mm under each rib) print
          // as part of the top surface, as they did in the real slice.
          if (!g.isEmpty(topOnly) && !g.isEmpty(internal) && narrowR > 0) {
            var intNarrow = g.diff(internal, g.offset(g.offset(internal, -narrowR), narrowR));
            if (g.area(intNarrow) > 1e-6) { topOnly = g.union(topOnly, intNarrow); ironTop = g.union(ironTop, intNarrow); internal = g.diff(internal, intNarrow); }
          }
          /* A BRIDGE REACHES ONTO WHAT HOLDS IT (the owner's TPU tower, 2026-11-15: the roof's lines dropped into the window). The open-air region
             is the layer's solid minus the layer below, so its lines stopped at the gap's edge - 12 of the roof's 40 line ends on nothing at all,
             the rest on no more than 0.05 mm. Bambu Studio carries a bridge on into the solid fill beside the gap: on the owner's Studio slice of
             the same tower every roof line end lies 0.55 to 2.2 mm over the layer below (fixtures/print-planner/a1mini-0.4/
             studio-generic-tpu-tower.gcode.3mf, z 9.354 / 19.304 / 29.453 / 39.403). So each open-air piece wide enough to be a bridge (two lines
             across: the slivers along a sloping wall are not) grows o.bridgeAnchorMm into this layer's fill that is not top surface - solid or
             sparse, as Studio's does - and that ground is laid as part of the bridge, in its direction, not as solid or sparse infill. The direction is still chosen on the gap itself. */
          var bridgePieces = null;
          if (i > 0 && below && o.bridgeAnchorMm > 0 && !g.isEmpty(bottomOpen)) {
            var room = g.diff(g.union(solid, sparse), top), claimed = g.empty(), rawParts = g.parts(bottomOpen);
            bridgePieces = rawParts.map(function (pc, k) {
              var core = g.offset(g.offset(pc, -wInfB), wInfB);
              if (g.isEmpty(core)) return { raw: pc, fill: pc };
              var others = g.unionAll(rawParts.filter(function (q, j) { return j !== k; }));
              var grown = g.diff(g.diff(g.inter(g.offset(pc, o.bridgeAnchorMm), g.union(room, pc)), others), claimed);
              claimed = g.union(claimed, g.diff(grown, pc));
              return { raw: pc, fill: grown };
            });
            if (!g.isEmpty(claimed)) { internal = g.diff(internal, claimed); bridgeInner = g.diff(bridgeInner, claimed); sparse = g.diff(sparse, claimed); }
            else bridgePieces = null;
          }
          L.areas = {
            solid: g.area(solid), sparse: g.area(sparse), top: g.area(topOnly),
            bottom: g.area(bottomOpen), bridge: g.area(bridgeInner), internal: g.area(internal)
          };

          var wInf = oW.infillWidthMm, sInf = spacingOf(wInf, h);
          var dirA = lEditA != null ? lEditA : (o.infillDirectionDeg) * Math.PI / 180;
          var solidAngle = (i % 2 === 0) || lEditA != null ? dirA : dirA + Math.PI / 2;
          /* ALIGNED (the owner, 2026-12-10, the clarity blocks: "we need the aligned infill for it to work"): a part at 100 % in Aligned
             rectilinear is one solid - its solid layers too run the one way, so a clear part is lines in one direction from the plate up (Studio's
             aligns its sparse infill only; under 100 % so is NSO's) */
          if (o.sparsePattern === 'alignedrectilinear' && o.sparseDensity >= 1) solidAngle = dirA;
          /* FLOOR FILL ALONG THE WAVES (o.waveFloorAlongWaves): the floor layers' solid lines laid parallel to the wave fronts - across the shelf,
             like a second wave. A line along the shelf shrinks along it and draws the free end up (the owner's 30 mm PETG lip, 2026-12-04: every
             floor at 45 deg - half along it - and every wall loop added to the bow); a line across it shrinks across, and stiffens without pulling. */
          /* (this floor's own entry in the list of patterns, if there is a list) */
          var fpHere = o._floorPats && waveFloor && waveFloor.left > 0 && !waveZone ? o._floorPats[waveFloor.layerNo || 0] : null;
          if ((o.waveFloorAlongWaves || fpHere === 'wave') && waveFloor && waveFloor.left > 0 && !waveZone && waveFloor.angle != null) solidAngle = waveFloor.angle;
          if (lEditA != null) solidAngle = lEditA;                 /* a layer edit's angle: this layer's lines that way, solid and sparse */
          var hull = g.polys(g.offset(inner, wInf / 2 + 1e-4));
          var solidJoin = o.solidPattern === 'lines' ? 0 : 3 * sInf;
          /* A concentric fill's room. The fill region bounds bead CENTRES (perimeters: 0.85 x the wall's spacing in from the last loop); the rings
             are laid from the beads' outer edge, and the reference's outermost ring lies 0.85 x the mean of the wall's spacing and its own from the
             last loop (0.333 at 0.45 / 0.42, 0.388 at the first layer's 0.5 / 0.5). So the region grows by the difference plus half a spacing -
             along the walls only: where a piece borders another fill of the same layer it keeps its edge. */
          function ringRoom(cs, onTop, sF) {
            /* a top surface under one wall (onlyOneWallTop) lies along the outer wall, everything else along the last inner one */
            var wWall = oS.wallLoops > 1 && !(onTop && oS.onlyOneWallTop) ? oW.innerWallWidthMm : oW.outerWallWidthMm;
            if (!(sF > 0)) sF = sInf;
            var grow = sF / 2 + (1 - o.infillWallOverlap) * (spacingOf(wWall, h) - sF) / 2;
            return g.union(cs, g.inter(g.offset(cs, grow), g.diff(g.offset(inner, grow), inner)));
          }
          function solidFill(cs, feat, pattern) {
            if (g.isEmpty(cs)) return;
            /* EACH FEATURE AT ITS OWN WIDTH (Studio's top_surface_line_width, internal_solid_infill_line_width; the first layer's infill width on
               layer 0): null - the infill's, as before. A top or bottom surface at a density under 100 % (top_surface_density /
               bottom_surface_density) has its lines that much further apart, as Studio's spacing / density. */
            var wInf = feat === 'Top surface' && oW.topWidthMm > 0 ? oW.topWidthMm : feat === 'Internal solid infill' && oW.solidWidthMm > 0 ? oW.solidWidthMm : oW.infillWidthMm;
            var sInf = spacingOf(wInf, h), solidJoin = o.solidPattern === 'lines' ? 0 : 3 * sInf;
            var hull = g.polys(g.offset(inner, wInf / 2 + 1e-4));
            var dens = feat === 'Top surface' && o.topDensity > 0 && o.topDensity < 1 ? o.topDensity : feat === 'Bottom surface' && o.bottomDensity > 0 && o.bottomDensity < 1 ? o.bottomDensity : 1;
            /* THE TOP OF WHAT IS BUILT ABOVE A WAVE AS IT GOES: straight lines along the waves' fronts, each whole in one strip - not the floors'
               pattern (the owner's print, 2026-12-20: the Hilbert top grooved along the curve's block boundaries, and cut by the strips) */
            if (feat === 'Top surface' && builtAlong) {
              g.parts(cs).forEach(function (pc) {
                connect(scanFill(g.polys(pc), builtAlong.a, sInf / dens, builtAlong.ledgeY + sInf / 2), 0, hull).forEach(function (pth) {
                  L.paths.push({ feature: feat, width: wInf, closed: false, pts: pth.pts });
                });
              });
              return;
            }
            if (pattern === 'monotonic' || pattern === 'monotonicline') {
              var line = pattern === 'monotonicline', sM = sInf / dens, room = cs;
              if (line) {
                /* Studio lays a monotonic line fill in the area with no wall overlap (no_overlap_expolygons): to the wall's inner edge, half its spacing
                   from its centre, the lines' centres 0.05 of their own spacing short of it (INFILL_OVERLAP_OVER_SPACING 0.45) - 0.207 from the outer
                   wall's centre on the owner's Gulf logo, where NSO's fill region (bead centres, 0.85 x the wall's spacing in) stops at 0.320 */
                var wWl = oS.wallLoops > 1 && !(feat === 'Top surface' && oS.onlyOneWallTop) ? oW.innerWallWidthMm : oW.outerWallWidthMm, sWl = spacingOf(wWl, h);
                var dOut = (1 - o.infillWallOverlap) * sWl - sWl / 2 - 0.05 * sInf;
                if (dOut > 1e-6) room = g.union(cs, g.inter(g.offset(cs, dOut), g.diff(g.offset(inner, dOut), inner)));
              }
              var lastOf = function (pa) { return pa.closed ? pa.pts[0] : pa.pts[pa.pts.length - 1]; };
              var here = L.paths.length ? lastOf(L.paths[L.paths.length - 1]) : null;
              /* the lines of a monotonic line fill sit half a spacing off the plate's grid (every Studio top measured: Gulf logo, PETG Supporttest) */
              var ph = 0;
              if (line) { var og = o.gridOriginMm || [0, 0]; ph = sM / 2 + (-og[0] * Math.sin(solidAngle) + og[1] * Math.cos(solidAngle)); }
              /* a line is laid only where its scan line crosses the piece shrunk by a further 0.45 spacing (Studio's ExPolygonWithOffset: the line
                 runs to the outer offset, but only a line that meets the inner one is a line) - the corner's stub of a stroke is not laid */
              var pieces = g.parts(room).map(function (pc) {
                var sg = scanFill(g.polys(pc), solidAngle, sM, ph), core = scanFill(g.polys(g.offset(pc, -0.45 * sM)), solidAngle, sM, ph), byK = {};
                core.forEach(function (q) { (byK[q.line] || (byK[q.line] = [])).push(q); });
                var ca = Math.cos(solidAngle), sa = Math.sin(solidAngle), tt = function (p) { return p[0] * ca + p[1] * sa; };
                if (core.length) sg = sg.filter(function (q) {                    /* (a piece with no core at all - a sliver - keeps its lines) */
                  var lo = Math.min(tt(q.a), tt(q.b)), hi = Math.max(tt(q.a), tt(q.b));
                  return (byK[q.line] || []).some(function (c) { var l2 = Math.min(tt(c.a), tt(c.b)), h2 = Math.max(tt(c.a), tt(c.b)); return l2 <= hi && lo <= h2; });
                });
                sg.cs = pc; return sg;
              }).filter(function (sg) { return sg.length; });
              var laid = [], firstNew = L.paths.length;
              while (pieces.length) {
                var bi = 0, bd = Infinity;
                pieces.forEach(function (sg, k) { [sg[0].a, sg[0].b, sg[sg.length - 1].a, sg[sg.length - 1].b].forEach(function (p) { var d = here ? Math.hypot(p[0] - here[0], p[1] - here[1]) : 0; if (d < bd) { bd = d; bi = k; } }); });
                var runs = monotonicRuns(pieces[bi], wInf, line ? 0 : 3 * sM, here, line ? null : g.polys(g.offset(pieces[bi].cs, sM / 2)));
                laid.push(pieces[bi].cs);
                pieces.splice(bi, 1);
                runs.forEach(function (r) { var pa = { feature: feat, width: wInf, closed: false, pts: r.pts }; if (r.glide) pa.glide = true; L.paths.push(pa); });
                if (runs.length) { var lr = runs[runs.length - 1].pts; here = lr[lr.length - 1]; }
              }
              /* ...and what its lines leave of the area is gap fill (Studio's FillMonotonicLineWGapFill: the unfilled strips 0.2 - 2 spacings wide,
                 down their middles) - the top's 111 mm of Gap infill on the Gulf logo that NSO had none of */
              /* ...and on a monotonic BOTTOM too (the owner's stars, 2026-12-02: the first layer's lines stopped short of the walls at every tip,
                 the strips left open on the plate - where the top, a monotonic line fill, had them filled - and those tips lifted) */
              if ((line || (feat === 'Bottom surface' && o.bottomGapFill !== false)) && dens >= 1 && o.gapFill !== false) {
                /* what the lines cover: each a band one spacing wide (Studio's polygons_covered_by_spacing) */
                var quads = [];
                L.paths.forEach(function (pa) {
                  if (pa.feature !== feat || pa.closed) return;
                  for (var q = 1; q < pa.pts.length; q++) {
                    var A = pa.pts[q - 1], B = pa.pts[q], dx = B[0] - A[0], dy = B[1] - A[1], ln = Math.hypot(dx, dy);
                    if (ln < 1e-6) continue;
                    var ux = dx / ln * sM / 2, uy = dy / ln * sM / 2;
                    quads.push([[A[0] - ux + uy, A[1] - uy - ux], [B[0] + ux + uy, B[1] + uy - ux], [B[0] + ux - uy, B[1] + uy + ux], [A[0] - ux - uy, A[1] - uy + ux]]);
                  }
                });
                if (quads.length) {
                  var covered = g.of(quads, 'NonZero');
                  var area = g.offset(room, 0.05 * sM), un = g.diff(area, covered), mn = 0.2 * sM, mx = 2 * sM;
                  var gaps = g.diff(g.offset(g.offset(un, -mn / 2), mn / 2), g.offset(g.offset(un, -mx / 2), mx / 2 + 1e-4));
                  var gp = g.isEmpty(gaps) ? [] : gapPaths(g, gaps, gaps, h, Object.assign({}, o, { innerWallWidthMm: wInf }));
                  /* WOVEN IN (Studio's plan_monotonic_route): after each line, a gap piece that starts within 3 line widths of where the nozzle is
                     goes next, stepped to without a stop - so the gaps fill on the way and the lines stay joined (the Gulf logo's rim: line, 0.08 mm
                     step, gap, line); what is left goes after the lines, nearest first */
                  if (gp.length) {
                    var tail = L.paths.splice(firstNew), lim2 = 9 * wInf * wInf, used = gp.map(function () { return false; });
                    var dd = function (p, q) { var dx = p[0] - q[0], dy = p[1] - q[1]; return dx * dx + dy * dy; };
                    var weave = function (at) {
                      for (;;) {
                        var bk = -1, bdd = lim2, flip = false;
                        gp.forEach(function (q, k) { if (used[k]) return; var a = dd(at, q.pts[0]), b = dd(at, q.pts[q.pts.length - 1]); if (a < bdd) { bdd = a; bk = k; flip = false; } if (b < bdd) { bdd = b; bk = k; flip = true; } });
                        if (bk < 0) return at;
                        used[bk] = true;
                        var q = gp[bk]; if (flip) q.pts = q.pts.slice().reverse();
                        q.glide = true; L.paths.push(q); at = q.pts[q.pts.length - 1];
                      }
                    };
                    tail.forEach(function (pa, k) {
                      if (k && pa.glide !== true) { /* a line the nozzle came to from afar: its gaps on the way */ }
                      L.paths.push(pa);
                      var end = weave(pa.pts[pa.pts.length - 1]);
                      var nx = tail[k + 1];
                      if (nx && end !== pa.pts[pa.pts.length - 1]) nx.glide = dd(end, nx.pts[0]) <= lim2 ? true : nx.glide && false;
                    });
                    var at2 = L.paths.length ? L.paths[L.paths.length - 1].pts[L.paths[L.paths.length - 1].pts.length - 1] : null;
                    for (;;) {
                      var bk2 = -1, bd2 = Infinity, fl2 = false;
                      gp.forEach(function (q, k) { if (used[k]) return; var a = at2 ? dd(at2, q.pts[0]) : 0, b = at2 ? dd(at2, q.pts[q.pts.length - 1]) : 0; if (a < bd2) { bd2 = a; bk2 = k; fl2 = false; } if (b < bd2) { bd2 = b; bk2 = k; fl2 = true; } });
                      if (bk2 < 0) break;
                      used[bk2] = true;
                      var q2 = gp[bk2]; if (fl2) q2.pts = q2.pts.slice().reverse();
                      if (at2 && bd2 <= lim2) q2.glide = true;
                      L.paths.push(q2); at2 = q2.pts[q2.pts.length - 1];
                    }
                  }
                }
              }
              return;
            }
            if (pattern === 'hilbertcurve') {
              g.parts(cs).forEach(function (pc) {
                /* (built above a wave as it goes: the curve square to the waves, every built layer on one pitch, its blocks on that layer's strips) */
                var hf = builtFrame, hp = sInf;
                if (hf) { hp = hf.ref.pitch || (hf.ref.pitch = sInf); if (!(hf.ref.leaf && !hf.ref.leaf.saw)) hf.ref.stepEff = Math.max(1, Math.round(hf.ref.want / (4 * hp))) * 4 * hp; }
                hilbertFill(g.polys(pc), hp, solidJoin, (1 - o.infillWallOverlap) * (spacingOf(oS.wallLoops > 1 && !(feat === 'Top surface' && oS.onlyOneWallTop) ? o.innerWallWidthMm : o.outerWallWidthMm, h) - sInf) / 2, hf ? { a: hf.ref.a, yAt: hf.ref.ledgeY - hf.ref.behind(hf.k) } : null).forEach(function (pth) {
                  L.paths.push({ feature: feat, width: wInf, closed: false, pts: pth.pts });
                });
              });
              return;
            }
            if (pattern === 'archimedeanchords' || pattern === 'octagramspiral') {
              /* one spiral a piece, about the middle of its box in the infill direction's frame */
              g.parts(cs).forEach(function (pc) {
                var pp = g.polys(pc);
                spiralFill(pp, turnedBoxCentre(pp, dirA), sInf, solidJoin, 0, pattern === 'octagramspiral').forEach(function (pth) {
                  L.paths.push({ feature: feat, width: wInf, closed: false, pts: pth.pts });
                });
              });
              return;
            }
            if (MOTIF_PATTERNS[pattern]) {
              /* a motif (motifFill): on a 45 degree layer the scales upright, the chevron's lines along X, the planks along the diagonals */
              /* ...OVER A WAVE the scales and the chevron point the way the waves grow, on every layer (the owner, 2026-12-22: "turned 90 degrees
                 so they point where they're going on these waves"), every other layer half a motif along (motifFill's half) */
              var lastM = L.paths.length ? L.paths[L.paths.length - 1] : null, mf = pattern !== 'herringbone' ? motifFrame : null;
              /* ...and all three are laid out along the growth, never nearest first (motifFill's grow) */
              motifFill(g.polys(cs), pattern, sInf / dens, o.patternSizeMm, mf ? mf.a : pattern === 'herringbone' ? solidAngle : solidAngle - Math.PI / 4, o.gridOriginMm, 3 * sInf / dens,
                        lastM ? (lastM.closed ? lastM.pts[0] : lastM.pts[lastM.pts.length - 1]) : null, mf ? mf.k % 2 === 0 : false, motifFrame ? motifFrame.a : null, mf ? mf.mid : null).forEach(function (pth) {
                var mp = { feature: feat, width: wInf, closed: false, pts: pth.pts, motif: true }; if (pth.glide) mp.glide = true; L.paths.push(mp);
              });
              return;
            }
            if (pattern === 'concentric') {
              var lastP = L.paths.length ? L.paths[L.paths.length - 1] : null;
              concentricFill(g, ringRoom(cs, feat === 'Top surface', sInf), wInf, h, sInf, true, lastP ? (lastP.closed ? lastP.pts[0] : lastP.pts[lastP.pts.length - 1]) : null).forEach(function (pth) {
                L.paths.push({ feature: feat, width: pth.width, closed: pth.closed, pts: pth.pts });
              });
              return;
            }
            var polys = g.polys(cs);
            /* AN OPEN-AIR BRIDGE FILLS ITS GAP WALL TO WALL (the owner's TPU tower, 2026-11-15: a line missing along the roof's front wall).
               The lines sit on a global grid, so across an 8.1 mm gap the first fell 0.35 mm in from the region's edge and a strip 0.25 mm wide
               was left open along the wall. Bambu evens out a solid fill's spacing to the width it fills (adjust_solid_spacing): on its slice
               of the same tower the roof is 22 lines, 85.9 to 94.1, the outer two on the walls. So a bridge piece gets its own spacing - the
               width across the lines over the nearest whole number of spacings - and a line on each edge. */
            if (feat === 'Bridge' && fitBridge) {
              var ca = Math.cos(solidAngle), sa = Math.sin(solidAngle), EPS_FIT = 0.01;
              g.parts(cs).forEach(function (pc) {
                var pp = g.polys(pc), lo = Infinity, hi = -Infinity;
                /* a sliver along a sloping wall (narrower than two lines: bridgePieces' test) keeps the grid, as it always has */
                if (g.isEmpty(g.offset(g.offset(pc, -wInf), wInf))) {
                  connect(scanFill(pp, solidAngle, sInf, 0), solidJoin, hull).forEach(function (pth) { L.paths.push({ feature: feat, width: wInf, closed: false, pts: pth.pts }); });
                  return;
                }
                pp.forEach(function (pl) { pl.forEach(function (q) { var yr = -q[0] * sa + q[1] * ca; if (yr < lo) lo = yr; if (yr > hi) hi = yr; }); });
                var wd = hi - lo - 2 * EPS_FIT;
                if (!(wd > 0)) return;
                var nGap = Math.max(1, Math.round(wd / sInf)), sp = wd / nGap;
                connect(scanFill(pp, solidAngle, sp, lo + EPS_FIT), solidJoin, hull).forEach(function (pth) {
                  L.paths.push({ feature: feat, width: wInf, closed: false, pts: pth.pts });
                });
              });
              return;
            }
            /* a support's first layer at its own density (Bambu's Initial layer density): the lines that much further apart */
            var sFill = P.role === 'support' && i === 0 && o.supportFirstLayerDensity > 0 && o.supportFirstLayerDensity < 1 ? sInf / Math.max(0.2, o.supportFirstLayerDensity) : sInf / dens;
            if (feat === 'Top surface') { topRuns(g, cs, solidAngle, sFill, solidJoin, hull, L).forEach(function (pth) { var pa = { feature: feat, width: wInf, closed: false, pts: pth.pts }; if (pth.glide) pa.glide = true; L.paths.push(pa); }); return; }
            connect(scanFill(polys, solidAngle, sFill, 0), sFill > sInf ? 3 * sFill : solidJoin, hull).forEach(function (pth) {
              L.paths.push({ feature: feat, width: wInf, closed: false, pts: pth.pts });
            });
          }
          /* a bridge's angle: the profile's bridge_angle (Bambu lays every bridge at it); else, under the column rule's 3.6 angles (Studio 02.09,
             bridge_angle 0), a part's bridge over its supports at 3.6, the supports' top square to it */
          var bridgeAt = null;
          if (o.bridgeAngleDeg) bridgeAt = o.bridgeAngleDeg * Math.PI / 180;
          /* STRAIGHT (the owner, 2027-01-01, the top Z pieces' undersides: "the lines are also slightly angled as opposed to just straight to
             the piece" ... "Straighten the lines"): 'straight' - a part's bridge over its supports along X, the supports' top square to it */
          else if (o.supportInterfaceAngle === 'straight' && o.supportInterfaceRule === 'column' && P.role === 'part' && objs.some(function (ob) { return ob.role === 'support'; })) bridgeAt = 0;
          else if ((o.supportInterfaceAngle === 'studio36' || o.supportInterfaceAngle === 'profile') && o.supportInterfaceRule === 'column' && P.role === 'part' && objs.some(function (ob) { return ob.role === 'support'; })) bridgeAt = STUDIO36_DEG * Math.PI / 180;
          var sa0 = solidAngle;
          /* A FREE BRIDGE IS LAID ACROSS ITS GAP (docs/SLICER.md "A free bridge's direction"). A bridge line holds only if both its ends
             rest on the layer below; laid at the solid infill's 45 / 135 over a slot open on its long sides, most lines begin and end in the
             air and hang in loops (the owner's CR-TPU tower level, 2026-11-14: a 30 x 8 mm roof between two pillars, NSO's lines 8 - 11 mm
             long at 45 degrees where Studio's run 31 mm from pillar to pillar). So each piece of bridge is laid at the direction that holds
             the most of it: every 5 degrees is tried, a line counted when a point a little past each end is over the layer below, and of
             the directions that hold as much as the best (within 2 %), the one with the shortest lines. A piece the layer's own angle holds
             whole is left at it; one nothing holds (a cantilever) too. o.bridgeAngleAuto === false: the layer's angle, always. */
          function freeBridgeAngle(pc) {
            if (!belowIn || o.bridgeAngleAuto === false) return null;
            var pp = g.polys(pc);
            if (!pp.length) return null;
            var held = function (p, ux, uy) {
              for (var q = 0; q < BRIDGE_REACH_MM.length; q++) if (belowIn(p[0] + ux * BRIDGE_REACH_MM[q], p[1] + uy * BRIDGE_REACH_MM[q])) return true;
              return false;
            };
            var score = function (ang) {
              var both = 0, all = 0, n = 0;
              scanFill(pp, ang, sInf, 0).forEach(function (sg) {
                var dx = sg.b[0] - sg.a[0], dy = sg.b[1] - sg.a[1], len = Math.hypot(dx, dy);
                if (!(len > 1e-6)) return;
                all += len;
                if (held(sg.a, -dx / len, -dy / len) && held(sg.b, dx / len, dy / len)) { both += len; n++; }
              });
              return { both: both, all: all, mean: n ? both / n : Infinity };
            };
            var base = score(solidAngle);
            if (!(base.all > 0) || base.both >= 0.98 * base.all) return null;
            /* by the share of the lines held, not their length: the same area is the same length of line at any angle, give or take a line
               of the scan's phase - which, compared in millimetres, favoured a slant (the test's slot: 49.6 mm at 175 degrees, 48.0 at 0, all of
               both held) */
            var frac = function (sc) { return sc.all > 0 ? sc.both / sc.all : 0; };
            var tries = [], most = 0;
            for (var deg = 0; deg < 180; deg += 5) { var sc = score(deg * Math.PI / 180); sc.ang = deg * Math.PI / 180; tries.push(sc); if (frac(sc) > most) most = frac(sc); }
            if (!(most > 0) || most <= frac(base) * 1.05) return null;
            /* among the angles that hold (nearly) the most, the one that crosses the gap the short way: the piece's extent along the lines.
               It was the mean length of the scan's lines, which the scan's phase moves by a line more or less: on the owner's TPU tower the
               2.4 x 9.6 mm slot over the cone went at 10 degrees (mean 2.6 against 0 degrees' 2.6, a line apart) - every line slanted across
               the slot, and the first and last starting and ending in mid-air (2026-11-15). The extent is the geometry's own: 2.4 at 0
               degrees, 4.0 at 10. */
            var extentAt = function (ang) {
              var c = Math.cos(ang), s2 = Math.sin(ang), lo = Infinity, hi = -Infinity;
              pp.forEach(function (pl) { pl.forEach(function (q) { var u = q[0] * c + q[1] * s2; if (u < lo) lo = u; if (u > hi) hi = u; }); });
              return hi - lo;
            };
            var pick = null;
            tries.forEach(function (sc) {
              if (!(frac(sc) >= most - 0.02)) return;
              sc.extent = extentAt(sc.ang);
              if (!pick || sc.extent < pick.extent - 1e-6) pick = sc;
            });
            return pick ? pick.ang : null;
          }
          var freeFrom = L.paths.length, fitBridge = o.bridgeFitSpacing !== false;
          var bridgeAll = bridgePieces ? g.unionAll(bridgePieces.map(function (bp) { return bp.fill; })) : bottomOpen;
          if (i > 0 && bridgeAt != null) { solidAngle = bridgeAt; solidFill(bridgeAll, 'Bridge'); solidAngle = sa0; }
          else if (i > 0 && !g.isEmpty(bottomOpen)) {
            var bParts = bridgePieces ? bridgePieces.map(function (bp) { return bp.raw; }) : g.parts(bottomOpen), bAngles = bParts.map(freeBridgeAngle);
            if (!bAngles.some(function (a) { return a != null; })) solidFill(bridgeAll, 'Bridge');   /* every piece at the layer's angle: one fill, as it always was */
            else {
              bParts.forEach(function (pc, bi) {
                if (bAngles[bi] != null) { solidAngle = bAngles[bi]; L.bridgeAngles = (L.bridgeAngles || []).concat([Math.round(bAngles[bi] * 180 / Math.PI)]); }
                solidFill(bridgePieces ? bridgePieces[bi].fill : pc, 'Bridge');   /* a bridge is straight lines, whatever the pattern */
                solidAngle = sa0;
              });
            }
          }
          else solidFill(bottomOpen, i === 0 ? 'Bottom surface' : 'Bridge', i === 0 ? (o.bottomPattern || o.solidPattern) : null);   /* a bridge is straight lines, whatever the pattern */
          /* these are the bridges over open air (path.free): the ones over sparse infill, next, are held every few millimetres */
          if (i > 0) for (var fp = freeFrom; fp < L.paths.length; fp++) if (L.paths[fp].feature === 'Bridge') L.paths[fp].free = true;
          fitBridge = false;                                   /* the bridges over sparse infill (next) and the rest keep the global grid */
          if (o.bridgeAngleDeg) solidAngle = bridgeAt;
          /* THE BRIDGE LAYER OVER SPARSE INFILL IN A PATTERN PICKED (o.waveBridgePattern, NSO's wave_overhang_bridge_pattern; the owner, 2026-12-24:
             "still trying to figure out where this rectilinear pattern keeps coming from" ... "add the bridge layer choice"): over a wave, a
             part's first solid layer on its infill in this pattern; null: straight lines, as every other bridge */
          var brPat = o.waveBridgePattern && P._waveFrame && P.role === 'part' && !waveZone ? o.waveBridgePattern : null;
          if (brPat) {
            motifFrame = P._waveFrame.a != null ? { a: P._waveFrame.a, k: i - P._waveFrame.i, mid: P._waveFrame.mid } : null;
            builtFrame = brPat === 'hilbertcurve' && o.waveBuildUp && P._builtOver && P._builtOver.a != null ? { ref: P._builtOver, k: i - P._builtOver.i } : null;
          }
          solidFill(bridgeInner, 'Bridge', brPat);
          motifFrame = null; builtFrame = null;
          solidAngle = sa0;
          /* ...with BUILD ABOVE AS IT GOES (o.waveBuildUp) the floor's pattern is every built layer's over the waves - its solid infill and its top
             (the owner, 2026-12-20: "hilbert curve floors with build above as it goes") - not the floor layers' alone */
          var fpBuilt = o._floorPats && P._builtOver ? o._floorPats[i - P._builtOver.i - 1] : null;      /* (a list of patterns: each built layer its own, the layers past the list the Floor pattern's) */
          fpBuilt = fpBuilt == null || fpBuilt === 'wave' ? o.waveFloorPattern : fpBuilt === 'profile' ? null : fpBuilt;
          var builtPat = o.waveBuildUp && P._builtOver && !waveZone && fpBuilt && P.role === 'part' ? fpBuilt : null;
          builtAlong = o.waveBuildUp && P._builtOver && P._builtOver.a != null && !waveZone && P.role === 'part' && o.waveBuildTopLines !== false ? P._builtOver : null;   /* (o.waveBuildTopLines, the one switch for it: the owner, 2026-12-22, "can we just add a top surface check box to eliminate the confusion") */
          builtFrame = builtPat === 'hilbertcurve' && P._builtOver.a != null ? { ref: P._builtOver, k: i - P._builtOver.i } : null;
          var overWave = P._waveFrame && P._waveFrame.a != null && P.role === 'part' ? { a: P._waveFrame.a, k: i - P._waveFrame.i, mid: P._waveFrame.mid } : null;
          /* (a floor named in the list keeps its pattern where it is the part's top too - the owner's slice, 2026-12-22: "wave, chevron,
             herringbone" on a band three floors thick, its third floor the top's monotonic lines) */
          var fpTop = fpHere && fpHere !== 'profile' ? (fpHere === 'wave' ? 'zigzag' : fpHere) : null;
          /* (a floor that is the part's top points the way the waves grow too: its chevron, scales and fishbone lay a quarter turn off, 2026-12-24) */
          motifFrame = fpTop || builtPat ? overWave : null;
          solidFill(topOnly, 'Top surface', fpTop || builtPat || o.topPattern || o.solidPattern);
          /* THE FLOOR'S OWN PATTERN (o.waveFloorPattern, NSO's wave_overhang_floor_pattern; the owner, 2026-12-20: "I need to test Hilbert-curve
             floors and other patterns"): the floor layers over waves - untied; a tied floor is laid in the sweep, strands along the fronts - in
             their own pattern; null: the solid infill's */
          var floorPat = fpHere ? (fpHere === 'wave' ? 'zigzag' : fpHere === 'profile' ? null : fpHere) : waveFloor && waveFloor.left > 0 && !waveZone && o.waveFloorPattern && !o._floorPats ? o.waveFloorPattern : null;
          /* BOTTOM LAYERS PAST THE FLOORS (the owner, 2026-12-28, a diagonal sheet over one tied floor: "I'd like it to default to whatever is
             selected for pattern above floors if the bottom layers and wave/floor layers are less"): the bottom shell counts up from the wave,
             and what of it the wave and its floors do not fill is solid - in the pattern above the floors, pointing the way the waves grow */
          if (!floorPat && !builtPat && o.waveFloorPattern && overWave && !waveZone && overWave.k > 0 && overWave.k < BB && !(waveFloor && waveFloor.left > 0)) floorPat = o.waveFloorPattern;
          motifFrame = floorPat || builtPat ? overWave : null;
          solidFill(internal, 'Internal solid infill', floorPat || builtPat || o.solidPattern);
          motifFrame = null;

          /* a spiral and a 3D honeycomb are laid about the middle of the object's own box on every layer, so each layer's lines lie on the last one's */
          if (!P.boxCentre && !g.isEmpty(sparse) && ({ archimedeanchords: 1, '3dhoneycomb': 1, gyroid: 1, cubic: 1, adaptivecubic: 1, honeycomb: 1 })[o.sparsePattern]) {
            var bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
            S.forEach(function (sec) { if (g.isEmpty(sec)) return; var bb = sec.bounds(); bx0 = Math.min(bx0, bb.min[0]); by0 = Math.min(by0, bb.min[1]); bx1 = Math.max(bx1, bb.max[0]); by1 = Math.max(by1, bb.max[1]); });
            P.boxCentre = [(bx0 + bx1) / 2, (by0 + by1) / 2];
          }
          var dens = Math.min(1, oS.sparseDensity);
          var lineFill = null;
          if (!g.isEmpty(sparse) && dens > 0) {
            if (o.sparsePattern === 'cubic') lineFill = linesFill(g.polys(sparse), dirA, 3 * sInf / dens, cubicAt(P.boxCentre, dirA, PL[i].printZ), o.sparseAnchorMaxMm);
            else if (o.sparsePattern === 'adaptivecubic') {
              if (!P.cubes) {
                /* the object's points as printed: its triangles' corners, or - a section with no mesh behind it - its layers' outlines */
                var pts3 = [];
                if (P.soup) for (var q3 = 0; q3 + 2 < P.soup.length; q3 += 3) pts3.push(P.soup[q3], P.soup[q3 + 1], P.soup[q3 + 2] + shiftZ);
                else S.forEach(function (sec, li) { g.polys(sec).forEach(function (pl) { pl.forEach(function (pt) { pts3.push(pt[0], pt[1], PL[li].printZ - PL[li].h, pt[0], pt[1], PL[li].printZ); }); }); });
                P.cubes = adaptiveCubicLattice(pts3, 3 * wInf / dens);
              }
              lineFill = linesFill(g.polys(sparse), 0, P.cubes.pitch, P.cubes.at(PL[i].printZ), o.sparseAnchorMaxMm);
            } else if (o.sparsePattern === 'lightning') {
              /* laid when the whole object's layers are known, from the top down (lightningFill) */
              if (!P.boxCentre) { var lb = region.bounds(); P.boxCentre = [(lb.min[0] + lb.max[0]) / 2, (lb.min[1] + lb.max[1]) / 2]; }
              (lightningAt || (lightningAt = []))[i] = sparse;
              lineFill = [];
            } else if (o.sparsePattern === 'honeycomb') lineFill = honeycombFill(g.polys(sparse), P.boxCentre, dirA, i % 3, sInf / dens, sInf, o.sparseAnchorMaxMm);
          }
          /* THE CASCADE FOLLOWS THE PATTERN PICKED (the owner, 2026-12-29, curved spokes over four layers of bars: "I don't want bars as my only
             cascade option" ... "Follow my pattern"): the lines below only where they are what was picked (o.waveInfillAll); any other pattern
             is cut at the strips, its pieces laid side by side with a bare step between (waveBuildUp's WAVE_BUILD_STEP_OVER_MM), no
             retraction and no hop - the "mini stroke jumping" that brought the lines in.
             BUILT ABOVE A WAVE AS IT GOES: the sparse infill straight lines ALONG the waves' fronts, one family, every layer on the same lines
             (a global grid from the ledge) - each line lies whole in one strip. The profile's pattern crosses the strips, and they cut it into
             pieces a strip wide: 2 mm strokes, a retraction and a hop at each (the owner, 2026-12-20: "this little mini stroke jumping that's
             causing the remaining issues"). The same density: the lines sInf / density apart. */
          /* ...ONLY THE LAYERS THE CASCADE BUILDS (the owner, 2026-12-24, a 50 % gyroid drawn as these lines to the top: "limit it to the cascade
             only layers ... make it a choice in the infill patterns in case I decide to use it all the way up"): the layers past the
             cascade's are laid whole, in their own turn - the pattern chosen. o.waveInfillAll: the lines on every layer over the wave. */
          var inCascade = !!P._builtOver && (o.waveInfillAll || !(o.waveBuildLayers > 0) || i - P._builtOver.i <= o.waveBuildLayers);
          /* LILY PAD (o.waveInfillLeaf): the cascade's layers all veins, one on another - ribs standing on the floors; in the layers after it,
             laid whole, veins on one and what ties them - rings, or lines along the fronts - on the next */
          var leafOn = o.waveInfillLeaf && P._waveFrame && P._waveFrame.leaf && !waveZone && P.role === 'part' && !g.isEmpty(sparse) && dens > 0;
          if (leafOn) {
            var lf = P._waveFrame, lk = i - lf.i, inB = !!o.waveBuildUp && inCascade;
            lineFill = inB || lk % 2 ? waveLeafFill(g.polys(sparse), lf, inB ? lk : 0, o)
              : lf.round ? waveRingFill(g, g.polys(sparse), lf, sInf / dens, lk, o) : connect(scanFill(g.polys(sparse), lf.a, sInf / dens, lf.ledgeY + 0.123), 0, hull);
          } else if (o.waveBuildUp && P._builtOver && P._builtOver.leaf && P._builtOver.leaf.saw && inCascade && !waveZone && P.role === 'part' && !g.isEmpty(sparse) && dens > 0)
            /* SAWTOOTH: the cascade's own teeth, across it (sawOf); the layers after it are the teeth out along it, over them */
            lineFill = waveSawFill(g.polys(sparse), P._builtOver, i - P._builtOver.i);
          else if (o.waveInfillAll && o.waveBuildUp && P._builtOver && P._builtOver.a != null && inCascade && !waveZone && P.role === 'part' && !g.isEmpty(sparse) && dens > 0)
            /* ...on a ROUND wave, rings that follow it (the owner, 2026-12-24, a 40 mm disc: "as opposed to the lines all going horizontal across
               one plane ... add the rings inside the cascade"): straight lines crossed every ring-shaped strip and were cut to stubs */
            lineFill = P._builtOver.round ? waveRingFill(g, g.polys(sparse), P._builtOver, sInf / dens, i - P._builtOver.i, o)
              : connect(scanFill(g.polys(sparse), P._builtOver.a, sInf / dens, P._builtOver.ledgeY + 0.123), 0, hull);
          /* SPOKES over a wave (o.waveInfillSpokes): curved ones in the cascade too, a strip's length at a time */
          else if (o.waveInfillSpokes && P._waveFrame && P._waveFrame.a != null && !waveZone && P.role === 'part' && !g.isEmpty(sparse) && dens > 0)
            lineFill = waveSpokeFill(g.polys(sparse), P._waveFrame, sInf / dens, wInf, !!o.waveInfillTeeth);
          if (lineFill) {
            lineFill.forEach(function (pth) { L.paths.push({ feature: 'Sparse infill', width: wInf, closed: false, pts: pth.pts }); });
          } else if (!g.isEmpty(sparse) && oS.sparseDensity > 0 && o.sparsePattern === 'gyroid') {
            gyroidFill(g.polys(sparse), P.boxCentre, GYROID_SCALE * sInf / Math.min(1, oS.sparseDensity), PL[i].printZ, o.sparseAnchorMaxMm).forEach(function (pth) {
              L.paths.push({ feature: 'Sparse infill', width: wInf, closed: false, pts: pth.pts });
            });
          } else if (!g.isEmpty(sparse) && oS.sparseDensity > 0 && o.sparsePattern === '3dhoneycomb') {
            honeycomb3dFill(g.polys(sparse), P.boxCentre, dirA, honeycomb3dAt(sInf, Math.min(1, oS.sparseDensity), o.layerMm, PL[i].printZ), o.sparseAnchorMaxMm).forEach(function (pth) {
              L.paths.push({ feature: 'Sparse infill', width: wInf, closed: false, pts: pth.pts });
            });
          } else if (!g.isEmpty(sparse) && oS.sparseDensity > 0 && o.sparsePattern === 'archimedeanchords') {
            spiralFill(g.polys(sparse), P.boxCentre, sInf / Math.min(1, oS.sparseDensity), o.sparseAnchorMaxMm, 4 * sInf).forEach(function (pth) {
              L.paths.push({ feature: 'Sparse infill', width: wInf, closed: false, pts: pth.pts });
            });
          } else if (!g.isEmpty(sparse) && oS.sparseDensity > 0 && o.sparsePattern === 'concentric') {
            /* sparse rings: the first along the walls, the rest a spacing over the density apart (stated: the reference has no sparse layer) */
            var lastS = L.paths.length ? L.paths[L.paths.length - 1] : null;
            concentricFill(g, ringRoom(sparse), wInf, h, sInf / Math.min(1, oS.sparseDensity), false, lastS ? (lastS.closed ? lastS.pts[0] : lastS.pts[lastS.pts.length - 1]) : null).forEach(function (pth) {
              L.paths.push({ feature: 'Sparse infill', width: pth.width, closed: pth.closed, pts: pth.pts });
            });
          } else if (!g.isEmpty(sparse) && oS.sparseDensity > 0) {
            var sp = g.polys(sparse);
            var fams, lineSp;
            if (o.sparsePattern === 'grid') {
              lineSp = 2 * sInf / o.sparseDensity;
              fams = [dirA, dirA + Math.PI / 2];
            } else if (o.sparsePattern === 'alignedrectilinear') {
              /* Aligned rectilinear (Studio's): rectilinear's lines, joined at their ends, every layer at the one angle */
              lineSp = sInf / o.sparseDensity;
              fams = [dirA];
            } else {
              lineSp = sInf / o.sparseDensity;
              fams = [(i % 2 === 0) || lEditA != null ? dirA : dirA + Math.PI / 2];
            }
            var join = o.sparsePattern === 'lines' ? 0 : o.sparseAnchorMaxMm;
            var pool = [];
            fams.forEach(function (ang) { pool = pool.concat(scanFill(sp, ang, lineSp, 0)); });
            /* the grid's ends joined along the outline, wall to wall (anchorAlongOutline) */
            (o.sparsePattern === 'grid' && o.sparseWallRuns && join > 0 ? anchorAlongOutline(sp, pool, join) : connect(pool, join, hull)).forEach(function (pth) {
              L.paths.push({ feature: 'Sparse infill', width: wInf, closed: false, pts: pth.pts });
            });
          }
          /* the floor layers over waves laid on an earlier layer (before this layer's own waves, which start a floor of their own) */
          if (waveFloor && waveFloor.left > 0 && !waveZone) {
            waveFloor.layerNo = (waveFloor.layerNo || 0) + 1;
            waveFloorPaths(L.paths, waveFloor, o, g);
            if (o.waveEaseLayers > 0) waveEaseAll(L.paths, o.waveEaseSpeedMm);     /* (the floor's lines over the post: its floor speeds are for those over the waves) */
            L.waveFloor = true;
            waveFloor.left--;
          }
          /* THE EASED LAYERS (o.waveEaseLayers / waveEaseSpeedMm, NSO's wave_overhang_ease_layers / _speed): the first layers over the floors -
             the part going on up, sparse infill and all - laid over the band from the post out and slowly. The owner's tied 2-floor PLA band
             (2026-12-20): the floors held, then "It lifted when the infill pattern went down. It's too fast, and starts at the lip like
             before": a fill line started at the tip and pulled at full speed drags the thin lip up off the post's side. */
          else if (waveFloor && waveFloor.ease > 0 && !waveZone && P.role === 'part') {
            /* A RAMP, NOT A SWITCH (o.waveEaseToMm, NSO's wave_overhang_ease_to; the owner, 2026-12-21: "do we have speed ramping, or just a
               switch from one speed to another?"): the first eased layer at the eased speed, each after it faster by the same step, the last
               at this - then the part's own speeds. 0 (or no more than the eased speed, or one eased layer): every eased layer alike */
            var easeN = Math.max(0, Math.round(o.waveEaseLayers || 0)), easeJ = easeN - waveFloor.ease;
            var easeV = o.waveEaseToMm > o.waveEaseSpeedMm && o.waveEaseSpeedMm > 0 && easeN > 1 ? +(o.waveEaseSpeedMm + (o.waveEaseToMm - o.waveEaseSpeedMm) * easeJ / (easeN - 1)).toFixed(2) : o.waveEaseSpeedMm;
            waveEasePaths(L.paths, waveFloor, easeV === o.waveEaseSpeedMm ? o : Object.assign({}, o, { waveEaseSpeedMm: easeV }));
            waveEaseAll(L.paths, easeV);
            L.waveEase = true; L.waveEaseSpeed = easeV;
            waveFloor.ease--;
          }
          /* THE STEP SWEEP ON SOLID GROUND (o.stepSweepLevels, NSO's nso_step_sweep_levels: Calibrate's Step-back limit; the owner, 2026-12-20:
             "make the step-back test not a wave test"): on the first layer of a part over o.stepSweepAtMm, the tie's stepping alone - no waves -
             on a solid slab: each row of ordinary solid line laid, then the nozzle climbs a level for each layer over it, WAVE_TIE_LAG rows
             further back each, as the tie above waves does. The layers swept over leave what it laid; their outer walls go round it after.
             How many levels the nozzle can climb behind a fresh line before its tip or cone touches what it just laid is the test's reading */
          if (o.stepSweepLevels > 0 && P.role === 'part' && !P._stepDone && !waveZone && i > 0 && PL[i].printZ > (o.stepSweepAtMm || 0) + 1e-6) {
            P._stepDone = true;
            var stepUp = [];
            for (var su = 1; su <= Math.round(o.stepSweepLevels) && i + su < n; su++) { var rS = P.Snp ? P.Snp[i + su] : S[i + su]; if (!rS || g.isEmpty(rS)) break; stepUp.push(rS); }
            /* THE STAIR AND DIP (o.stepSweepProbe: the test's quick reading): the stair built level by level over the layer as it is laid, the
               nozzle back down to the foot after each; the layers over it lay nothing more */
            var spb = o.stepSweepProbe && stepUp.length ? stepProbePaths(g, region, stepUp, oW.outerWallWidthMm, h, o) : null;
            if (spb && spb.paths.length) {
              L.paths = L.paths.concat(spb.paths);
              P._waveTied = spb.tied.slice(); P._waveSeamAt = heldCentre(g, region);
              L.stepSweep = { levels: stepUp.length, probe: true, dips: spb.dips, stairs: spb.stairs };
            }
            var ssw = spb ? { paths: [] } : stepSweepPaths(g, region, stepUp, oW.outerWallWidthMm, h, o);
            if (ssw.paths.length) {
              var keepW = L.paths.filter(function (pa) { return pa.feature === 'Outer wall'; });
              L.paths = ssw.paths.concat(keepW);
              P._waveTied = ssw.tied.slice(); P._waveSeamAt = heldCentre(g, region);
              L.stepSweep = { levels: stepUp.length, rows: ssw.rows };
            }
          }
          if (waveZone) {
            /* (tied above: one level a floor layer, each kept inside the layer it is laid on) */
            var flT = o.waveFloorLayers >= 0 ? Math.round(o.waveFloorLayers) : 2, tieAbove = [];
            if (o.waveTie) for (var ta = 1; ta <= (o._floorPats ? o._tieCount : Math.max(1, flT)) && i + ta < n; ta++) { var rA = P.Snp ? P.Snp[i + ta] : S[i + ta]; if (!rA || g.isEmpty(rA)) break; tieAbove.push(rA); }
            var oT = o.waveTie ? Object.assign({}, o, { _tieAbove: tieAbove }) : o;
            var layWave = function (oX) { return wavePaths(g, waveZone, regionFull, below, oW.outerWallWidthMm, h, tieAbove.length || !o.waveTie ? oX : Object.assign({}, oX, { waveTie: false }), waveCap); };
            var wv = layWave(oT);
            /* WALLS ROUND THE WAVE, THEN THE CASCADE (the owner, 2026-12-27: "if the wave has a full head start, and wave walls on..plus cascade
               ticked.. the order allows the wave walls to go down after the wave, and before any cascade begins stacking"): only when the
               cascade's Head start covers the whole wave, so that no strip is due before the last front (waveBuildUp's own count: each
               front's nearest point, in the strips' shape). Else no walls: the wave edge to edge */
            if (wv.wall && o.waveBuildUp && i + 1 < n) {
              var wF = waveBuildFrame(g.polys(waveZone), g.polys(below), i, o), wLeaf = o.waveInfillLeaf ? leafOf(wF, g.polys(waveZone), o, h) : o.waveInfillSpokes && o.waveInfillTeeth ? sawOf(wF, g.polys(waveZone), o, h) : null;
              var wBelow = g.polys(below), wInZ = insideIndex(g.polys(waveZone)), wD = wLeaf ? wLeaf.D : function (x, y) { return wInZ(x, y) ? polysDist(wBelow, x, y) : 0; };
              var wGrown = wv.paths.reduce(function (m, pa) {
                if (pa.waveWall || pa.waveLift > 0) return m;
                var dm = Infinity;
                for (var wq = 1; wq < pa.pts.length; wq++) for (var wA = pa.pts[wq - 1], wB = pa.pts[wq], wn = Math.max(1, Math.ceil(Math.hypot(wB[0] - wA[0], wB[1] - wA[1]))), wm = 0; wm <= wn; wm++)
                  dm = Math.min(dm, wD(wA[0] + (wB[0] - wA[0]) * wm / wn, wA[1] + (wB[1] - wA[1]) * wm / wn));
                return dm < Infinity ? Math.max(m, dm) : m;
              }, -Infinity);
              if (!(o.waveBuildLeadMm > 0 && wGrown < o.waveBuildLeadMm - 1e-3)) wv = layWave(Object.assign({}, oT, { _waveWallOff: true }));
            }
            wv.paths.forEach(function (pa) { L.paths.push(pa); });
            if (wv.tied) { P._waveTied = wv.tied.slice(); P._waveSeamAt = heldCentre(g, below); P._waveRimWalls = (wv.rimWalls || []).slice(); P._waveOpenSides = wv.openSides || null; }
            L.wave = { mm2: +g.area(waveZone).toFixed(2), fronts: wv.fronts, paths: wv.paths.length };
            P._waveFrame = waveBuildFrame(g.polys(waveZone), g.polys(below), i, o);
            if (o.waveInfillLeaf) P._waveFrame.leaf = leafOf(P._waveFrame, g.polys(waveZone), o, h);
            else if (o.waveBuildUp && o.waveInfillSpokes && o.waveInfillTeeth) P._waveFrame.leaf = sawOf(P._waveFrame, g.polys(waveZone), o, h);   /* which way these waves grow: the motifs over them point there */
            if (o.waveBuildUp) {
              P._builtOver = waveBuildFrame(g.polys(waveZone), g.polys(below), i, o);
              P._builtOver.leaf = P._waveFrame.leaf;
              /* (lily pad: the strips as wide as whole ribs, the nearest to the step asked for and one rib at least - a rib in every strip, its piece of
                 the stem as long as the strip: waveLeafFill) */
              if (P._builtOver.leaf && !P._builtOver.leaf.saw) P._waveFrame.stepEff = P._builtOver.stepEff = Math.max(1, Math.round(P._builtOver.want / P._builtOver.leaf.pitch)) * P._builtOver.leaf.pitch;
              L._waveBuild = { zone: g.polys(waveZone), below: g.polys(below), ref: P._builtOver };
            }   /* for waveBuildUp, once every layer is laid out */
            var fl = o.waveFloorLayers >= 0 ? Math.round(o.waveFloorLayers) : 2;
            var wAng = wv.angle, wEnd = wv.paths.length ? wv.paths[wv.paths.length - 1].pts : null;
            wEnd = wEnd ? wEnd[wEnd.length - 1] : null;
            /* (a wall that never comes over the post, a disc's round a round one: where the wave ended all the same - no other place on it is safer) */
            var onHeld = insideIndex(g.polys(below)), rimHeld = g.polys(g.offset(regionFull, -oW.outerWallWidthMm / 2)).some(function (pl) { return pl.some(function (q) { return onHeld(q[0], q[1]); }); });
            waveFloor = fl > 0 || (o.waveBuildUp && o.waveEaseLayers > 0) ? { zoneIn: insideIndex(g.polys(g.offset(waveZone, oW.outerWallWidthMm))), zoneCs: g.offset(waveZone, oW.outerWallWidthMm), solidCs: g.offset(waveCap ? g.union(waveZone, waveCap) : waveZone, oW.outerWallWidthMm), seed: g.polys(below), seamAt: wEnd && (!rimHeld || onHeld(wEnd[0], wEnd[1])) ? wEnd : heldCentre(g, below), left: fl, ease: Math.max(0, Math.round(o.waveEaseLayers || 0)), angle: wAng } : null;
          }
          /* IRONING (Studio's ironing_type, _pattern, _spacing, _inset, _flow; Orca's ironing_angle, _angle_fixed): after the layer, the nozzle goes
             over its top surface again, close lines, a trickle of plastic, pressing the ridges flat. On a curved top (nonplanarPrep's stack) the
             lines follow the surface like the top's own. */
          if (P.role === 'part' && o.ironingType && o.ironingType !== 'no ironing') {
            var lastSolid = true;
            for (var ia = i + 1; ia < n; ia++) if (!g.isEmpty(SF[ia])) { lastSolid = false; break; }
            var ironArea = o.ironingType === 'solid' ? g.union(ironTop, internal) : o.ironingType === 'topmost' ? (lastSolid ? ironTop : g.empty()) : ironTop;
            var ironSp = o.ironingSpacingMm > 0 ? o.ironingSpacingMm : 0.15;
            if (!g.isEmpty(ironArea) && o.ironingInsetMm > 0) ironArea = g.offset(ironArea, -o.ironingInsetMm);
            if (!g.isEmpty(ironArea) && g.area(ironArea) > ironSp * ironSp) {
              var ironAng = o.ironingAngleDeg != null && o.ironingAngleDeg >= 0 ? (o.ironingAngleFixed ? 0 : solidAngle) + o.ironingAngleDeg * Math.PI / 180
                : o.ironingDirectionDeg != null && isFinite(o.ironingDirectionDeg) ? o.ironingDirectionDeg * Math.PI / 180 : solidAngle + Math.PI / 4;
              var ironPaths = [];
              if (o.ironingPattern === 'concentric') {
                for (var id = 0, ic = ironArea; id < IRON_MAX_RINGS && !g.isEmpty(ic); id++, ic = g.offset(ironArea, -id * ironSp))
                  loopsOf(g, ic).forEach(function (pa) { ironPaths.push({ pts: pa.pts, closed: true }); });
              } else {
                var ironHull = g.polys(g.offset(ironArea, ironSp + 1e-4));
                connect(scanFill(g.polys(ironArea), ironAng, ironSp, 0), 3 * ironSp, ironHull).forEach(function (pa) { ironPaths.push({ pts: pa.pts, closed: false }); });
              }
              ironPaths.forEach(function (pa) { if (pa.pts.length > 1) L.paths.push({ feature: 'Ironing', width: ironSp, closed: pa.closed, pts: pa.pts, iron: true,
                ironFlow: o.ironingFlow, ironSpeed: o.ironingSpeedMm }); });   /* (this part's own: Calibrate's ironing tiles, each its flow and speed) */
              L.ironing = ironPaths.length;
            }
          }
          sparsePrev = sparse;
          L.sparseCs = sparse;                                     /* where a travel need not retract (the planner: Studio's reduce_infill_retraction) */
        }
        o = oBase; oS = oSBase;
        /* ...a layer edit's START (startAt [x, y], the owner 2026-12-19: the wave floor's infill "starts on the tip of the lip, pulling it back
           immediately"): the layer's fill begins at the line end nearest the point and goes on to the nearest next, so it can start on held
           ground and work out to the tip */
        if (lEdits) P.layers.forEach(function (LL) { var e = layerEditAt(lEdits, LL.printZ); if (e && e.startAt) LL.startedAt = fillFrom(LL.paths, e.startAt); });
        if (lightningAt) lightningFill(g, P.layers, lightningAt, PL, P.boxCentre, dirOf(o), o);
        /* NO CRUMBS (o.shortFillMm; a filament's choice, CR-TPU's 1 mm - Studio keeps every piece): an open fill piece shorter than this is dropped. Each piece is its own travel, prime and retraction,
           and a 0.03 mm corner of solid infill got the whole 1.5 mm prime, then a retraction, at the tip of a CR-TPU roof - the owner saw whole
           lines hang off that tip (2026-11-15). A piece that short fills nothing a neighbour does not. Walls and closed loops always stay. */
        if (P.role === 'part' && o.shortFillMm > 0) P.layers.forEach(function (L) {
          L.paths = L.paths.filter(function (p) {
            if (p.closed || !FILL_FEATURES[p.feature]) return true;
            for (var k = 1, len = 0; k < p.pts.length; k++) { len += Math.hypot(p.pts[k][0] - p.pts[k - 1][0], p.pts[k][1] - p.pts[k - 1][1]); if (len >= o.shortFillMm) return true; }
            return false;
          });
        });
        /* BRIDGES BEFORE THE WALLS (o.bridgeFirst; a filament's choice, docs/FILAMENTS.md): on a layer with an open-air bridge, its lines are laid
           first and the walls after them. Walls first, the bridge's first line runs alongside a wall that hangs over the gap, and the nozzle's
           face rides over it: the owner watched it bend a CR-TPU lip down and the bridge weld it there (2026-11-15). Laid first, the bridge is
           anchored on what holds it and touches nothing; the hanging wall is then laid against a sheet that does not give. Only the open-air
           bridges move (path.free), and only on a part. */
        if (P.role === 'part' && o.bridgeFirst) P.layers.forEach(function (L) {
          if (!L.paths.some(function (p) { return p.feature === 'Bridge' && p.free; })) return;
          L.paths = L.paths.filter(function (p) { return p.feature === 'Bridge' && p.free; }).concat(L.paths.filter(function (p) { return !(p.feature === 'Bridge' && p.free); }));
        });
        if (P.role === 'part' && o.islandOrder) { var endAt = null; P.layers.forEach(function (L, li) { endAt = islandOrder(g, L, S[li], endAt); }); }
        if (P.role === 'part' && (o.waveTie || o._floorPats)) tiedWallsFirst(P.layers);
        if (P.role === 'part' && o.waveBuildUp) waveBuildUp(P.layers, o);
      };
      var colRule = function (P) { if (P.role === 'support' && o.supportInterfaceRule === 'column') columnRule(g, P, perObject, planes, o); };
      /* claims (columnRule: one stack, one owner) in the pass whose sections print: the shared grid's when the supports keep it, else the own grids'
         below - the shared pass then finds each support's tops with the whole stack over it, so every support's grid runs up to the stack (with the
         claims there, the second support's grid stopped under its tips and the stack laid on another grid: 140 layers more, a gap under the sheet) */
      var slabs = perObject.some(function (P) { return P.slab; });
      var ownPass = slabs || o.supportLayerMaxMm > 0 && perObject.some(function (P) { return P.role === 'support'; });
      perObject._colClaim = ownPass ? null : [];
      /* a support's first layer stands its first-layer gap off the part's (Bambu's Support/object first layer gap) - on the shared grid and on a
         support's own (below) */
      var firstGap = function (P) {
        if (!(o.supportFirstLayerGapMm != null && o.supportFirstLayerGapMm >= 0) || P.role !== 'support' || !P.S[0] || g.isEmpty(P.S[0])) return;
        var first = [];
        perObject.forEach(function (Q) { if (Q.role === 'part' && (P.hostKey == null || Q.key === P.hostKey) && Q.S[0] && !g.isEmpty(Q.S[0])) first.push(Q.S[0]); });
        if (first.length) P.S[0] = g.diff(P.S[0], g.offset(g.unionAll(first), o.supportFirstLayerGapMm));
      };
      perObject.forEach(firstGap);
      /* NONPLANAR LAYERS (o.nonplanarLayers): a part's gently curved top is cut out of its flat layers and printed as layers that follow it */
      var npK = o.nonplanarLayerCount > 0 ? Math.min(20, Math.round(o.nonplanarLayerCount)) : T;
      if (o.nonplanarLayers && npK > 0) perObject.forEach(function (P) {
        if (P.role === 'part' && !P.colourOf && !P.planes && P.soup) nonplanarPrep(g, P, planes, o, npK, shiftZ);
      });
      perObject.forEach(function (P) { colRule(P); buildLayers(P); });
      /* ...and its curved layers: the curved region as a stack of flat ones (all solid, the top one a top surface), each then laid on the surface */
      perObject.forEach(function (P) {
        if (!P.np) return;
        var NP = P.np, hh = o.layerMm, stack = [], fake = [];
        for (var s = 0; s <= NP.K; s++) { stack.push(NP.F); fake.push({ index: s, printZ: (s + 1) * hh, h: hh, sliceZ: 0 }); }
        var P2 = Object.assign({}, P, { S: stack, Snp: null, np: null, planes: fake, layers: [], _seamsPrev: undefined, _thinSeams: undefined, _wallBands: undefined });
        buildLayers(P2);
        P.npLayers = [];
        /* the flat layers' top under the curved region, point by point (the highest flat layer whose region holds it): the curved layer laid on
           it is as thick as the gap there, not one layer - the flat layers stop on their own grid, so the gap runs from half a layer to one and a
           half; the owner's second NSO dome (2026-12-04) had its first curved layer at 0.03 - 0.07 over most of the top with a full layer's
           plastic, and its top came out rough */
        var flatIdx = [];
        for (var fi = P.layers.length - 1; fi >= 0; fi--) {
          var Rg = P.Snp ? P.Snp[fi] : P.S[fi];
          if (!Rg || g.isEmpty(Rg) || P.layers[fi].printZ < NP.zFrom - NP.K * hh - 3 * hh) continue;
          flatIdx.push({ z: P.layers[fi].printZ, inside: insideIndex(g.polys(g.inter(Rg, g.offset(NP.F, hh)))) });
        }
        var flatTopAt = function (x, y) { for (var q = 0; q < flatIdx.length; q++) if (flatIdx[q].inside(x, y)) return flatIdx[q].z; return null; };
        for (var s2 = 1; s2 <= NP.K; s2++) {
          var j = NP.K - s2, Ls = P2.layers[s2], top = -Infinity, paths = [];
          var curve = function (pa, pts) {
            var dense = [pts[0]];
            for (var q = 1; q < pts.length; q++) {
              var A = pts[q - 1], B = pts[q], n = Math.max(1, Math.ceil(Math.hypot(B[0] - A[0], B[1] - A[1]) / NP_SEG_MM));
              for (var r = 1; r <= n; r++) dense.push([A[0] + (B[0] - A[0]) * r / n, A[1] + (B[1] - A[1]) * r / n]);
            }
            var zs = dense.map(function (p) { var z = NP.heightAt(p[0], p[1]) - j * hh; if (z > top) top = z; return z; });
            var np2 = Object.assign({}, pa, { closed: false, pts: dense, zs: zs, np: true });
            if (j === NP.K - 1) np2.ef = dense.map(function (p, q) {
              var ft = flatTopAt(p[0], p[1]);
              return ft == null ? 1 : Math.max(NP_EF_MIN, Math.min(NP_EF_MAX, (zs[q] - ft) / hh));
            });
            return np2;
          };
          /* FILL LAID UPHILL. A curved fill line laid beside one already there, but lower, has the nozzle's flat face ride over that line's top
             and smear it (11 deg at 0.4 mm apart: 0.08 mm into it) - the owner's NSO domes (2026-12-04) were rough exactly where each layer's
             fill swept down the slope to the rim, front left. So the fill is cut into its straight strokes, and they are laid from the low
             side up to the highest stroke and then from the far side up to it again - every stroke beside one lower than itself. */
          var fills = [], others = [], irons = [];
          (Ls.paths || []).forEach(function (pa) { (pa.iron ? irons : FILL_FEATURES[pa.feature] && !pa.closed && pa.pts.length > 1 ? fills : others).push(pa); });
          /* ...and the walls from the outside in: the outer wall first, the inner ones beside it - on a dome, each laid beside a lower one */
          others.sort(function (a, b) { return (a.feature === 'Outer wall' ? 0 : 1) - (b.feature === 'Outer wall' ? 0 : 1); });
          others.forEach(function (pa) { paths.push(curve(pa, pa.closed ? pa.pts.concat([pa.pts[0]]) : pa.pts)); });
          var byFeat = {};
          fills.forEach(function (pa) { (byFeat[pa.feature] || (byFeat[pa.feature] = [])).push(pa); });
          Object.keys(byFeat).forEach(function (ft) {
            var group = byFeat[ft], ang = null, longest = 0;
            group.forEach(function (pa) { for (var q = 1; q < pa.pts.length; q++) { var dx = pa.pts[q][0] - pa.pts[q - 1][0], dy = pa.pts[q][1] - pa.pts[q - 1][1], l = Math.hypot(dx, dy); if (l > longest) { longest = l; ang = Math.atan2(dy, dx); } } });
            var ca = Math.cos(ang), sa = Math.sin(ang), strokes = [];
            /* ONLY STRAIGHT LINES ARE CUT INTO STROKES: a Hilbert curve, a spiral, a chevron has no one direction - cut so, every stretch off the
               longest line's would be dropped as a turn and most of the layer left out (the domes' own pattern choice, 2026-12-24). Those are
               laid whole, in the order the pattern has them. */
            var alongL = 0, allL = 0;
            group.forEach(function (pa) { for (var q = 1; q < pa.pts.length; q++) { var ex = pa.pts[q][0] - pa.pts[q - 1][0], ey = pa.pts[q][1] - pa.pts[q - 1][1], el = Math.hypot(ex, ey); allL += el; if (el > 1e-6 && Math.abs(ex * sa - ey * ca) / el <= NP_STROKE_SIN) alongL += el; } });
            if (alongL < NP_STRAIGHT_SHARE * allL) { group.forEach(function (pa) { paths.push(curve(pa, pa.pts)); }); return; }
            group.forEach(function (pa) {
              for (var q = 1; q < pa.pts.length; q++) {
                var A = pa.pts[q - 1], B = pa.pts[q], dx = B[0] - A[0], dy = B[1] - A[1], l = Math.hypot(dx, dy);
                if (!(l > 1e-6) || Math.abs(dx * sa - dy * ca) / l > NP_STROKE_SIN) continue;     /* a turn along the edge: the step between strokes */
                var c = curve(Object.assign({}, pa, { glide: false }), [A, B]), mz = 0;
                c.zs.forEach(function (z) { mz += z; });
                c.t = -(A[0] + B[0]) / 2 * sa + (A[1] + B[1]) / 2 * ca; c.mz = mz / c.zs.length;
                strokes.push(c);
              }
            });
            if (!strokes.length) return;
            strokes.sort(function (a, b) { return a.t - b.t; });
            var pk = 0; strokes.forEach(function (st, k) { if (st.mz > strokes[pk].mz) pk = k; });
            var order = strokes.slice(0, pk + 1).concat(strokes.slice(pk + 1).reverse()), here = paths.length ? paths[paths.length - 1].pts[paths[paths.length - 1].pts.length - 1] : null;
            order.forEach(function (st) {
              /* each stroke from its end nearer where the nozzle is: a step, not a crossing */
              if (here && Math.hypot(st.pts[st.pts.length - 1][0] - here[0], st.pts[st.pts.length - 1][1] - here[1]) < Math.hypot(st.pts[0][0] - here[0], st.pts[0][1] - here[1])) {
                st.pts.reverse(); st.zs.reverse(); if (st.ef) st.ef.reverse();
              }
              delete st.t; delete st.mz;
              paths.push(st); here = st.pts[st.pts.length - 1];
            });
          });
          /* ...and the ironing last, over the finished top, on the surface */
          irons.forEach(function (pa) { paths.push(curve(pa, pa.closed ? pa.pts.concat([pa.pts[0]]) : pa.pts)); });
          if (!paths.length) continue;
          P.npLayers.push({ index: -1, printZ: +(top + 0.0005).toFixed(4), h: hh, paths: paths, areaMm2: g.area(NP.F), wallCount: Ls.wallCount || 0,
                            areas: Ls.areas || null, nonplanar: { shell: j, top: +top.toFixed(3) }, sectionPolys: g.polys(NP.F) });
        }
      });

      /* THE SUPPORT'S OWN LAYERS (o.supportLayerMaxMm; Bambu's independent_support_layer_height). A support is not cut on the part's 0.2 grid: its layers run
         from the first layer up to each top of its sheets (where it meets the part) in the fewest equal steps of at most supportLayerMaxMm - 0.2755 mm on a
         flat sheet, so the plate's 2 + 3 layers are 1.38 mm thick, not 1.0 - and the grid is the part's again where a stair's tops follow each other
         closer than that. The tops are found by typing the supports once on the shared grid; each support is then cut again on its own. */
      var ownGrids = false;
      if (ownPass) {
        if (o.supportLayerMaxMm > 0) typeSupports(g, perObject, planes, o, minOver);
        perObject._colClaim = [];
        perObject.forEach(function (P, k) {
          if (P.role !== 'support') return;
          var own = P.slab ? slabGrid(g, P, perObject, planes, shiftZ) : o.supportLayerMaxMm > 0 ? supportGrid(P, planes, o.supportLayerMaxMm, shiftZ) : null;
          /* (a support left on the shared grid beside a slab: its stack laid again, now with the claims) */
          if (!own) { if (slabs && !(o.supportLayerMaxMm > 0)) { colRule(P); P.layers = []; buildLayers(P); } return; }
          var P2 = makeP(objs[k], k, own);
          if (!P.slab) firstGap(P2);             /* (a slab's first layer is not on the bed) */
          var claims = perObject._colClaim;
          perObject[k] = P2;
          perObject._colClaim = claims;
          if (P2.slab) slabType(g, P2, o); else colRule(P2);
          buildLayers(P2);
          ownGrids = true;
        });
      }


      /* THE SUPPORT AS IT PRINTS (o.columnStackOnly): each support's sections on its own grid after the column rule (S: the whole of it, I / T: its
         interface and transition), as hole-free pieces in the soup's frame - the supports card draws the support from them, so the generator shows
         what the slice prints (the rule lays the interface only when slicing: the generator showed a bare tree) */
      /* ...and with the whole slice (o.columnStacks): the supports card's Generate slices the plate once, draws its supports from this and keeps
         the slice itself for Preview - one slice, not one to draw and another to print */
      var stacks = null;
      if (o.columnStackOnly || o.columnStacks) {
        stacks = perObject.filter(function (P) { return P.role === 'support' && P.col; }).map(function (P) {
          var SPp = P.planes || planes, layers = [];
          SPp.forEach(function (pl, i) {
            var I = P.col.I[i], Tt = P.col.T[i], Sx = P.S[i];
            var hasI = I && !g.isEmpty(I), hasT = Tt && !g.isEmpty(Tt), hasS = Sx && !g.isEmpty(Sx);
            if (!hasI && !hasT && !hasS) return;
            /* S: the layer's whole support as it prints (the tree cut where it is blocked, the stack, the cups), I / T its interface and transition */
            /* printed: the layer has lines (a piece too small for one is cut but not printed) */
            var Lp = P.layers && P.layers[i], printed = !!(Lp && Lp.paths && Lp.paths.length);
            layers.push({ z0: pl.printZ - pl.h - shiftZ, z1: pl.printZ - shiftZ, printed: printed, I: hasI ? holeFree(g, I) : [], T: hasT ? holeFree(g, Tt) : [], S: hasS ? holeFree(g, Sx) : [] });
          });
          return { key: P.key, name: P.name, layers: layers };
        });
        if (o.columnStackOnly) return { ok: true, shiftZ: shiftZ, stacks: stacks };
      }

      if (!rp) addBrims(g, perObject, planes, o);
      var raftOb = rp ? addRaft(g, perObject, o, rp) : null;

      // --- overhang regions in 3D, per object: layer islands linked upward
      // --- conflicts: two objects printing into the same place on one layer.
      // Beads reach exactly to the section outline (the outer wall sits half
      // a line inside it), so two objects' printed beads overlap on a layer
      // exactly where their sections do. Layers are numbered from 1, the way
      // Bambu Studio numbers them in its own messages.
      var conflicts = [];
      for (var ci = 0; ci < planes.length; ci++) {
        for (var a = 0; a < perObject.length; a++) {
          for (var b = a + 1; b < perObject.length; b++) {
            if (perObject[a].planes || perObject[b].planes) continue;         // on different grids: below
            if (perObject[a].colourOf && perObject[a].colourOf === perObject[b].colourOf) continue;   /* two colours of one piece meet, never overlap */
            var Sa = perObject[a].S[ci], Sb = perObject[b].S[ci];
            if (g.isEmpty(Sa) || g.isEmpty(Sb)) continue;
            var ov = g.inter(Sa, Sb);
            var ar = g.area(ov);
            if (ar > 1e-6) {
              conflicts.push({ layer: ci + 1, index: ci, printZ: planes[ci].printZ, a: perObject[a].name,
                               b: perObject[b].name, areaMm2: ar, polys: g.polys(ov) });
            }
          }
        }
      }

      if (ownGrids) {
        /* a support on its own grid against a part: its layer, and the part's layer that holds the height of its middle */
        perObject.forEach(function (Ps) {
          if (!Ps.planes) return;
          perObject.forEach(function (Pq) {
            if (Pq === Ps || Pq.planes) return;
            Ps.S.forEach(function (Sa, i) {
              if (g.isEmpty(Sa)) return;
              var zm = Ps.planes[i].printZ - Ps.planes[i].h / 2, k = -1;
              for (var q = 0; q < planes.length; q++) if (planes[q].printZ - planes[q].h <= zm + 1e-9 && zm <= planes[q].printZ + 1e-9) { k = q; break; }
              if (k < 0 || g.isEmpty(Pq.S[k])) return;
              var ov = g.inter(Sa, Pq.S[k]), ar = g.area(ov);
              if (ar > 1e-6) conflicts.push({ layer: i + 1, index: i, printZ: Ps.planes[i].printZ, a: Ps.name, b: Pq.name, areaMm2: ar, polys: g.polys(ov) });
            });
          });
        });
      }
      /* SPIRAL VASE (o.spiralMode; docs/SLICER.md "Spiral vase"). Above a part's bottom shells every layer whose section has one outside outline
         (its holes ignored) is that outline's outer wall alone, one closed loop marked spiral: the planner lays it climbing from the layer below to its own
         height, so the wall is one continuous line with no seam. Each loop starts at the point nearest where the one below started (it ends
         there too), so the line runs straight on from layer to layer. The first such loop is spiralFirst: it starts on the flat bottom, its
         flow growing from nothing as it climbs. A layer of two islands is printed as an ordinary layer and the spiral starts again over it. Not on a painted piece (its colours are walls of their own). */
      if (o.spiralMode) perObject.forEach(function (P) {
        if (P.role !== 'part' || P.colourOf) return;
        var w = o.outerWallWidthMm, firstL = -1, dir = 0, prevStart = null, k;
        for (k = 0; k < P.layers.length; k++) if (P.layers[k].paths.length) { firstL = k; break; }
        if (firstL < 0) return;
        /* the turn the part's own outer walls run */
        P.layers.some(function (L) { return L.paths.some(function (p) { if (p.feature === 'Outer wall' && p.closed && !p.hole && p.pts.length > 2) { dir = signedArea(p.pts) >= 0 ? 1 : -1; return true; } return false; }); });
        if (!dir) dir = 1;
        var Bs = Math.max(1, B);
        var spiralLayers = 0;
        for (k = firstL + Bs; k < P.layers.length; k++) {
          var L = P.layers[k], cs = P.S[L.index];
          if (!cs || g.isEmpty(cs)) { prevStart = null; continue; }
          /* HOLES IGNORED (the owner, 2026-12-17: "so open ended cylinders spiral too"): only the section's outside outlines count - a tube's
             bore, a cup's inside are not walls of the vase; the outline is the one outer edge, filled */
          var outers = g.polys(cs).filter(function (q) { return q.length >= 3 && signedArea(q) > 0; });
          if (outers.length !== 1) { prevStart = null; continue; }
          var ring = g.polys(g.offset(g.of(outers, 'Positive'), -w / 2)).filter(function (q) { return signedArea(q) > 0; });
          if (ring.length !== 1 || ring[0].length < 3) { prevStart = null; continue; }
          var pts = ring[0].map(function (q) { return [q[0], q[1]]; });
          if ((signedArea(pts) >= 0 ? 1 : -1) !== dir) pts.reverse();
          /* where it starts: on from the loop below, else where this layer's own outer wall had its seam */
          var from = prevStart;
          if (!from) L.paths.some(function (p) { if (p.feature === 'Outer wall' && p.closed && !p.hole && p.pts.length) { from = p.pts[0]; return true; } return false; });
          if (from) pts = ringFrom(pts, from);
          L.paths = [{ feature: 'Outer wall', width: w, closed: true, pts: pts, spiral: true, spiralFirst: !prevStart }];
          L.spiral = true;
          prevStart = pts[0];
          spiralLayers++;
        }
        P.spiralLayers = spiralLayers;
      });
      fuzzySkinPass(perObject, o);
      var linkMm = o.layerMm / Math.tan(th) + o.outerWallWidthMm;
      var withSupports = perObject.some(function (P) { return P.role === 'support'; });
      if (withSupports) typeSupports(g, perObject, planes, o, minOver);
      var overhang = perObject.map(function (P) {
        return overhangRegions(g, P, planes, linkMm, withSupports && P.role === 'part' ? coverFor(g, P, perObject, planes, o, minOver) : null);
      });

      var result = {
        ok: true,
        reason: '',
        options: o,
        planes: planes,
        shiftZ: shiftZ,
        conflicts: conflicts,
        objects: perObject.map(function (P, oi) {
          var wc = {};
          P.layers.forEach(function (L) { if (L.areaMm2 > 0) wc[L.wallCount] = (wc[L.wallCount] || 0) + 1; });
          var st = { openChains: 0, stitched: 0, closedByGap: 0, droppedChains: 0 };
          P.mesh.sections.forEach(function (s) {
            st.openChains += s.openChains; st.stitched += s.stitched;
            st.closedByGap += s.closedByGap; st.droppedChains += s.droppedChains;
          });
          return {
            id: P.id, name: P.name, flipped: P.flipped, nonSolid: P.nonSolid, role: P.role, slab: P.slab || undefined,
            /* a part with curved layers is on a grid of its own: the shared one and, after it, each curved layer at its highest point */
            planes: P.npLayers && P.npLayers.length ? planes.concat(P.npLayers.map(function (L) { return { printZ: L.printZ, h: L.h, nonplanar: true }; })) : P.planes || null,
            nonplanar: P.np ? { layers: P.npLayers.length, zones: P.np.zones, mm2: +g.area(P.np.F).toFixed(1) } : undefined,
            key: P.key, hostKey: P.hostKey,       /* the caller's own: G-scope groups a support with the head it holds */
            spiralLayers: P.spiralLayers || undefined,   /* spiral vase: how many of its layers are one climbing wall */
            partOver: P.partOver || undefined,    /* its own settings (the card's Object scope): the slicer options it was built with over the plate's */
            support: P.sheet || null,
            triangles: P.mesh.triangles, degenerate: P.mesh.degenerate,
            sectionStats: st,
            wallCountHistogram: wc,
            layers: P.layers.map(function (L) {
              return {
                index: L.index, printZ: L.printZ, h: L.h, areaMm2: L.areaMm2,
                wallCount: L.wallCount || 0, wallLoopsByDepth: L.wallLoopsByDepth || [], thinWalls: L.thinWalls || 0, variableBeads: L.variableBeads || 0,
                areas: L.areas || null, overhangMm2: L.overhangMm2 || 0,
                overhangPolys: L.overhangCs ? g.polys(L.overhangCs) : [],
                sectionPolys: g.polys(P.S[L.index]),
                sparsePolys: P.role === 'part' ? (L.sparseCs && !g.isEmpty(L.sparseCs) ? g.polys(L.sparseCs) : []) : undefined,
                paths: L.paths
              };
            }).concat(P.npLayers || []),
            overhang: overhang[oi]
          };
        }),
        ms: 0
      };
      /* a painted piece's colour regions are one object again: each layer's paths, colour after colour, each with its slot */
      if (perObject.some(function (P) { return P.colourOf; })) {
        var merged = [], byParent = new Map();
        result.objects.forEach(function (ro, k) {
          var P = perObject[k];
          if (!P.colourOf) { merged.push(ro); return; }
          ro.layers.forEach(function (L) { L.paths.forEach(function (pa) { pa.slot = P.slot; }); L.slots = L.paths.length ? [P.slot] : []; });
          var M = byParent.get(P.colourOf);
          if (!M) {
            M = Object.assign({}, ro, { segmented: true, slots: [P.slot] });
            M.layers = ro.layers.map(function (L, li) { return Object.assign({}, L, { sectionPolys: g.polys(P.Sfull[L.index]) }); });
            byParent.set(P.colourOf, M); merged.push(M);
            return;
          }
          M.slots.push(P.slot);
          ro.layers.forEach(function (L, li) {
            var T0 = M.layers[li];
            T0.paths = T0.paths.concat(L.paths);
            T0.areaMm2 += L.areaMm2;
            T0.wallCount = Math.max(T0.wallCount, L.wallCount);
            if (L.paths.length) T0.slots = T0.slots.concat([P.slot]);
            T0.overhangPolys = T0.overhangPolys.concat(L.overhangPolys);
            if (T0.sparsePolys && L.sparsePolys) T0.sparsePolys = T0.sparsePolys.concat(L.sparsePolys);
          });
        });
        result.objects = merged;
      }
      if (stacks) result.stacks = stacks;
      if (raftOb) { result.objects.push(raftOb); result.raft = { layers: rp.N, base: rp.nB, interface: rp.nI, topMm: rp.top, liftMm: rp.lift }; }
      result.ms = Date.now() - t0;
      result.report = describe(result);
      if (o.emitGcode) result.gcode = toGcode(result);
      return result;
    } finally {
      g.free();
    }
  }

  /**
   * A brim region's loops, printed as Bambu prints its brim: the region shrunk
   * half a line, then a first-layer spacing at a time, every loop a path of
   * feature 'Brim' - the outer boundary's loops first (outermost first), then
   * the hole's. A ring 4.9 mm wide gives 5 + 5 = 10 loops.
   */
  function brimLoops(g, cs, o, h) {
    var w = o.brimLineWidthMm > 0 ? o.brimLineWidthMm : o.nozzleMm * 1.25, sp = spacingOf(w, h), outer = [], inner = [];
    for (var k = 0; k < 64; k++) {
      var c = g.offset(cs, -(w / 2 + k * sp), 'Round');
      if (g.isEmpty(c)) break;
      g.polys(c).forEach(function (pl) { (signedArea(pl) > 0 ? outer : inner).push({ feature: 'Brim', width: w, closed: true, pts: pl }); });
    }
    return outer.concat(inner.reverse());
  }

  /** Does this part want a brim? 'outer' every part, 'both' every part inside its holes too (Bambu's outer_and_inner); 'auto' one tall for its foot. */
  function brimWanted(o, heightMm, footMm2) {
    if (!o.brimType || o.brimType === 'none') return false;
    return o.brimType === 'outer' || o.brimType === 'both' || heightMm / Math.sqrt(Math.max(footMm2, 1e-6)) >= o.brimAutoRatio;
  }

  /**
   * THE BRIM AS A SOLID, for the supports card: the brim a part wants (brimWanted;
   * `over` carries brimType 'auto' | 'outer' and the rest of the brim options) as one
   * layer of material round its foot, built to be placed on the plate with the part's
   * supports and sliced as role 'brim'. soup: the part (z up, anywhere), `avoid`: the
   * soups it must stay off (the supports already built: their pads, other pieces);
   * a brim stays brimSupportGapMm off each one's first layer. zPlate: the z the first
   * layer stands on (the part's lowest point by default). Returns { ok, needed,
   * soup (the ring's prism, one first layer thick), polys, areaMm2, loops } - needed
   * false when the part stands on a wide foot.
   */
  function brimFor(soup, over, wasm, avoid, zPlate) {
    var o = defaultsFor(over && over.nozzleMm, over);
    if (!(o.brimWidthMm > 0)) return { ok: true, needed: false, reason: 'brim width 0' };
    var g = geometry(wasm);
    try {
      var zMin = Infinity, zMax = -Infinity;
      for (var i = 2; i < soup.length; i += 3) { if (soup[i] < zMin) zMin = soup[i]; if (soup[i] > zMax) zMax = soup[i]; }
      var planes = slicePlanes(zMin, zMax, o);
      if (!planes.length) return { ok: true, needed: false, reason: 'no first layer' };
      function section0(sp) {
        var sm = sliceMesh(sp, [{ index: 0, printZ: planes[0].printZ, sliceZ: planes[0].sliceZ - zMin + (function () { var m = Infinity; for (var q = 2; q < sp.length; q += 3) if (sp[q] < m) m = sp[q]; return m; })(), h: planes[0].h }], o);
        var tot = 0;
        sm.sections.forEach(function (sec) { sec.loops.forEach(function (l) { tot += signedArea(l); }); });
        if (tot < 0) sm.sections.forEach(function (sec) { sec.loops.forEach(function (l) { l.reverse(); }); });
        var cs = g.of(sm.sections[0].loops, 'Positive');
        return g.simplify(o.sliceClosingRadiusMm > 0 && !g.isEmpty(cs) ? g.offset(g.offset(cs, o.sliceClosingRadiusMm, 'Miter'), -o.sliceClosingRadiusMm, 'Miter') : cs, o.resolutionMm);
      }
      var S0 = section0(soup);
      if (g.isEmpty(S0)) return { ok: true, needed: false, reason: 'the part has no first layer' };
      var outers = g.polys(S0).filter(function (p) { return signedArea(p) > 0; });
      if (!(zMax - zMin > (o.firstLayerMm || 0.2) + 1e-6)) return { ok: true, needed: false, reason: 'one layer: nothing stands on it' };
      if (!brimWanted(o, zMax - zMin, g.area(S0))) return { ok: true, needed: false, reason: 'stands on a wide foot' };
      var w = o.brimLineWidthMm > 0 ? o.brimLineWidthMm : o.nozzleMm * 1.25, gap = Math.max(0, o.brimObjectGapMm || 0);
      var region = g.of(outers, 'Positive');
      var ring = g.diff(g.offset(region, o.brimWidthMm, 'Round'), g.offset(region, gap, 'Round'));
      var av = [];
      (avoid || []).forEach(function (sp) {
        if (!sp || sp.length < 9) return;
        var lo = Infinity;
        for (var q = 2; q < sp.length; q += 3) if (sp[q] < lo) lo = sp[q];
        /* an avoided soup is cut where the first layer is: at the plate, not at its own lowest point (a part that does not stand on it has none) */
        if (zPlate != null && lo > zPlate + planes[0].h) return;
        var c = section0(sp);
        if (!g.isEmpty(c)) av.push(c);
      });
      if (av.length) ring = g.diff(ring, g.offset(g.unionAll(av), o.brimSupportGapMm != null ? o.brimSupportGapMm : 0.02, 'Round'));
      ring = g.dropSmall(ring, 1);
      if (g.isEmpty(ring)) return { ok: true, needed: true, soup: new Float32Array(0), polys: [], areaMm2: 0, loops: 0, reason: 'no room for a brim' };
      var z0 = zPlate != null ? zPlate : zMin, h = planes[0].h;
      var polys = g.polys(ring), prism = new wasm.CrossSection(polys, 'Positive').extrude(h);
      var mesh = prism.getMesh(), np = mesh.numProp, V = mesh.vertProperties, Tv = mesh.triVerts, out = new Float32Array(Tv.length * 3);
      for (var t = 0; t < Tv.length; t++) {
        out[t * 3] = V[Tv[t] * np]; out[t * 3 + 1] = V[Tv[t] * np + 1]; out[t * 3 + 2] = V[Tv[t] * np + 2] + z0;
      }
      try { prism.delete(); } catch (e) { /* freed */ }
      return { ok: true, needed: true, soup: out, polys: polys, areaMm2: g.area(ring), loops: brimLoops(g, ring, o, h).length };
    } finally {
      g.free();
    }
  }

  /**
   * THE BRIM. Round the first layer of a part (outer boundary only): loops
   * stepped one first-layer spacing apart from brimObjectGapMm out to
   * brimWidthMm (Bambu's six test heads: 10 loops of 0.5 mm line at 0.457
   * spacing, the first 0.1 mm off the wall, the outermost printed first). Each
   * loop is cut where it would come within half a line of another object's first
   * layer - the support's pad - so brim and pad touch at the edges and never
   * join; a run shorter than a millimetre is dropped. Printed before everything
   * else on the first layer, as feature 'Brim'.
   */
  /* THE RAFT (Bambu's raft, read off its own slices: fixtures/supports/supp_ref_raft.gcode.3mf, 10 layers under the six heads' trees, and
     raft_circle.gcode.3mf, 8 under a 50 mm disc with no support). Its own system between the plate and the first layer of everything on it,
     whatever that is - a part, a support or both. N layers: the top half (rounded up) interface, the rest base, Prusa's split (1: one interface,
     2: 1 + 1, 3: 1 + 2, 10: 5 + 5). The first at the first layer's height, the rest 0.75 x the nozzle (0.3 at 0.4: z 0.2, 0.5, 0.8 ...). Features
     as Bambu writes them: base Support, interface Support interface. The region: the first layer of everything, grown raft_expansion (1.5) under
     the top layer and 0.5 more under the others (the circle: 1.5 and 2.0 past the disc), the first layer RAFT.firstExtraMm more again (the circle's
     solid first layer, 2.9 - 3.4). Lines: the first layer solid along Y, the base along X at support_base_pattern_spacing (2.5 -> 2.86 apart),
     the interface at support_interface_spacing (0.1 -> 0.45 apart along Y under a tree; 0.5 -> 0.89 apart, 45 / 135 in turn, under a part alone),
     each layer one zig-zag joined along its edge. A support's first layer has a layer of its own under it on the raft's top, raftContactMm thick
     (Bambu's 0.1 layer at 3.0 under each trunk). */
  var RAFT = { layerOfNozzle: 0.75, baseExtraMm: 0.5, firstExtraMm: 1.0 };
  function raftPlan(o) {
    var N = Math.max(0, Math.min(50, Math.round(+o.raftLayers || 0)));
    if (!N) return null;
    var nI = Math.ceil(N / 2), nB = N - nI, h1 = Math.max(o.layerMm, RAFT.layerOfNozzle * o.nozzleMm), z = 0, layers = [];
    for (var k = 0; k < N; k++) {
      var h = k === 0 ? o.firstLayerMm : h1;
      z = Math.round((z + h) * 1e6) / 1e6;
      layers.push({ printZ: z, h: h, kind: k < nB ? 'base' : 'interface', iface: k - nB });
    }
    var gap = o.raftContactMm != null && o.raftContactMm >= 0 ? +o.raftContactMm : 0.1;
    return { N: N, nB: nB, nI: nI, layers: layers, top: z, gap: gap, lift: Math.round((z + gap) * 1e6) / 1e6 };
  }
  function addRaft(g, perObject, o, rp) {
    var feet = [], supFeet = [];
    perObject.forEach(function (P) {
      var S0 = P.S && P.S[0];
      if (!S0 || g.isEmpty(S0)) return;
      feet.push(S0);
      if (P.role === 'support') supFeet.push(S0);
    });
    if (!feet.length) return null;
    var F = g.unionAll(feet), w = o.supportWidthMm > 0 ? o.supportWidthMm : o.infillWidthMm;
    var exp = o.raftExpansionMm != null ? +o.raftExpansionMm : 1.5, withSup = supFeet.length > 0;
    var baseSp = o.raftBaseSpacingMm != null ? +o.raftBaseSpacingMm : 2.5, ifSp = o.raftInterfaceSpacingMm != null ? +o.raftInterfaceSpacingMm : 0.5;
    var planesR = [], layers = [];
    function fill(region, ang, pitch, feature, h, out) {
      var inner = g.offset(region, -w / 2);
      if (g.isEmpty(inner)) return;
      var segs = scanFill(g.polys(inner), ang, pitch, 0);
      if (segs.length) connect(segs, pitch + 2 * w + 1, g.polys(g.offset(region, 1e-3))).forEach(function (pth) {
        out.push({ feature: feature, width: w, closed: false, pts: pth.pts, raft: true, overhangMm: 0, overhangRuns: [] });
      });
    }
    rp.layers.forEach(function (rl, k) {
      var top = k === rp.N - 1, grow = exp + (rp.N > 1 && !top ? RAFT.baseExtraMm : 0) + (rp.N > 1 && k === 0 ? RAFT.firstExtraMm : 0);
      var R = g.offset(F, grow, 'Round'), out = [], sp = spacingOf(w, rl.h);
      if (rl.kind === 'base') {
        if (k === 0) fill(R, Math.PI / 2, w, 'Support', rl.h, out);
        else fill(R, 0, baseSp + sp, 'Support', rl.h, out);
      } else {
        var ang = withSup ? Math.PI / 2 : (rl.iface % 2 ? 3 : 1) * Math.PI / 4;
        fill(R, ang, ifSp + sp, 'Support interface', rl.h, out);
      }
      planesR.push({ index: k, printZ: rp.layers[k].printZ, sliceZ: null, h: rl.h });
      layers.push({ index: k, printZ: rl.printZ, h: rl.h, areaMm2: g.area(R), wallCount: 0, wallLoopsByDepth: [], thinWalls: 0, areas: null, overhangMm2: 0,
                    overhangPolys: [], sectionPolys: g.polys(R), paths: out });
    });
    if (withSup && rp.gap > 1e-6) {
      /* under each support's first layer, a layer that closes the contact gap (it stands on the raft, as Bambu's trunk does) */
      var Sg = g.unionAll(supFeet), out2 = [];
      g.polys(Sg).forEach(function (pl) { if (pl.length > 2) out2.push({ feature: 'Support', width: w, closed: true, pts: pl.map(function (q) { return q; }), raft: true, overhangMm: 0, overhangRuns: [] }); });
      var inS = g.offset(Sg, -w / 2);
      if (!g.isEmpty(inS)) fill(inS, Math.PI / 2, 2 * w, 'Support', rp.gap, out2);
      planesR.push({ index: rp.N, printZ: rp.lift, sliceZ: null, h: rp.gap });
      layers.push({ index: rp.N, printZ: rp.lift, h: rp.gap, areaMm2: g.area(Sg), wallCount: 0, wallLoopsByDepth: [], thinWalls: 0, areas: null, overhangMm2: 0,
                    overhangPolys: [], sectionPolys: g.polys(Sg), paths: out2 });
    }
    return { id: 'raft', name: 'Raft', flipped: false, nonSolid: false, role: 'raft', planes: planesR, support: null, triangles: 0, degenerate: 0,
             sectionStats: { openChains: 0, stitched: 0, closedByGap: 0, droppedChains: 0 }, wallCountHistogram: {}, layers: layers, overhang: [] };
  }

  function addBrims(g, perObject, planes, o) {
    if (!o.brimType || o.brimType === 'none' || !(o.brimWidthMm > 0)) return;
    var w = o.brimLineWidthMm > 0 ? o.brimLineWidthMm : o.nozzleMm * 1.25, gap = Math.max(0, o.brimObjectGapMm || 0);
    var sp = spacingOf(w, planes[0].h), N = Math.floor((o.brimWidthMm - gap - w) / sp + 1e-9) + 1;
    if (N < 1) return;
    perObject.forEach(function (P) {
      if (P.role !== 'part' || !P.layers.length) return;
      /* a part on supports: its brim is the supports card's (Brim round the foot, a brim object of its own) or none - never the auto brim
         round its trunks' feet (the owner: Brim round the foot off is no brim) */
      if (perObject.some(function (Q) { return (Q.role === 'brim' || Q.role === 'support') && Q.hostKey != null && Q.hostKey === P.key; })) return;
      var S0 = P.S[0];
      if (!S0 || g.isEmpty(S0)) return;
      var outers = g.polys(S0).filter(function (p) { return signedArea(p) > 0; });
      if (!outers.length) return;
      var top = 0;
      P.layers.forEach(function (L) { if (L.areaMm2 > 0 && L.printZ > top) top = L.printZ; });
      /* ONE LAYER STANDS ON NOTHING (the owner, 2026-12-08: a brim round the bed temperature pad - "only going on standing items"): a part
         no taller than its first layer has nothing for a brim to hold up - none, whatever the brim type */
      if (!(top > planes[0].printZ + 1e-6)) return;
      if (!brimWanted(o, top, g.area(S0))) return;
      var region = g.of(outers, 'Positive');
      var others = [];
      perObject.forEach(function (Q) { if (Q !== P && Q.S[0] && !g.isEmpty(Q.S[0])) others.push(Q.S[0]); });
      var forb = others.length ? g.polys(g.offset(g.unionAll(others), w / 2 + (o.brimSupportGapMm || 0))) : [];
      var out = [];
      /* 'both' (Bambu's outer_and_inner): the holes too, each brimmed inward from its edge - a one-line wall held on both sides (the owner's
         max flow horseshoe on the A1 mini, 2026-12-08: "Your brim broke ... it's one-sided") */
      var holes = o.brimType === 'both' ? g.polys(S0).filter(function (p) { return signedArea(p) < 0; }).map(function (p) { return p.slice().reverse(); }) : [];
      var rings = [];
      for (var k = N - 1; k >= 0; k--) {                          // the outermost first
        rings.push(g.polys(g.offset(region, gap + w / 2 + k * sp, 'Round')));
        holes.forEach(function (hp) {                          // in a hole: the furthest from the wall first, as outside
          rings[rings.length - 1] = rings[rings.length - 1].concat(g.polys(g.offset(g.of([hp], 'Positive'), -(gap + w / 2 + k * sp), 'Round')));
        });
      }
      rings.forEach(function (ringLoops) {
        ringLoops.forEach(function (loop) {
          if (signedArea(loop) <= 0) return;                  // a pinched-off pocket is not brimmed
          var pts = [], flags = [], STEP = 0.2, m = loop.length;
          for (var i = 0; i < m; i++) {
            var a = loop[i], b = loop[(i + 1) % m], len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(len / STEP));
            for (var t = 0; t < n; t++) {
              var x = a[0] + (b[0] - a[0]) * t / n, y = a[1] + (b[1] - a[1]) * t / n;
              pts.push([x, y]); flags.push(forb.length ? inside(forb, x, y) : false);
            }
          }
          var first = flags.indexOf(true);
          if (first < 0) { out.push({ feature: 'Brim', width: w, closed: true, pts: loop }); return; }
          var runs = [], cur = null, np = pts.length;
          for (var j = 1; j <= np; j++) {
            var idx = (first + j) % np;
            if (!flags[idx]) { if (!cur) { cur = []; runs.push(cur); } cur.push(pts[idx]); } else cur = null;
          }
          runs.forEach(function (r) {
            if (r.length * STEP >= 1) out.push({ feature: 'Brim', width: w, closed: false, pts: r });
          });
        });
      });
      var L0 = P.layers[0];
      L0.paths = out.concat(L0.paths);
      L0.brimLoops = N;
    });
  }

  /**
   * Split a wall loop into runs over material (below it) and over air. A run
   * is over air when its edges' midpoints fall outside the layer below's
   * section. The first layer is never an overhang.
   */
  /**
   * A HANGING WALL THAT SPANS (docs/SLICER.md "A wall over a gap"). An Overhang wall is a wall whose whole width hangs. Bambu prints it two
   * ways (the owner's Studio slice of the CR-TPU tower, measured move by move against the layer below): one that hugs the layer below - its
   * centre 0.42 to 0.5 mm from the nearest line of that layer - at overhang_4_4_speed (10 mm/s), and one further out than that - the walls
   * of a roof between two pillars, 29 mm in one move - at the bridge's speed. NSO printed both at 10 mm/s, and over a gap a soft filament
   * laid that slowly hangs (the first line of the owner's roof). So a hanging piece is cut where it leaves the layer below by a line width
   * on both sides: those runs carry span: true, with their points on a straight line dropped (one move, not one every overhangSubMm), and
   * the planner prints them as a bridge. A run under `minMm` is not worth a change of speed. Nothing spans: the piece comes back as it was.
   */
  /* the lead-in a loop is begun with before a run that hangs over a gap (seamOffOverhang), mm along the held wall before it */
  var SEAM_LEAD_IN_MM = 3;
  /* the longest move from one top run to the next inside the same piece that is made without a stop (topRuns: path.glide) */
  var TOP_GLIDE_MM = 15;
  function pathLen(pts) { var L = 0; for (var q = 1; q < pts.length; q++) L += Math.hypot(pts[q][0] - pts[q - 1][0], pts[q][1] - pts[q - 1][1]); return L; }
  var WAVE_BUILD_MAX_CLIMB = 10;   /* layers the cascade climbs over the wave at a time (above) */
  var WAVE_GRID_ANCHOR_MM = 2;   /* mm a grid floor's ribs reach back over the post from the waves' edge: each starts on held ground */
  var FILL_FEATURES = { 'Sparse infill': 1, 'Internal solid infill': 1, 'Solid infill': 1, 'Top surface': 1, 'Bottom surface': 1, 'Bridge': 1 };
  /** A polyline cut `mm` from its end: { head, tail }, sharing the cut point (the whole line is the tail when it is shorter). */
  function cutFromEnd(pts, mm) {
    var acc = 0;
    for (var i = pts.length - 1; i > 0; i--) {
      var a = pts[i - 1], b = pts[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (acc + l >= mm) {
        var t = (mm - acc) / l, c = [b[0] + (a[0] - b[0]) * t, b[1] + (a[1] - b[1]) * t];
        return { head: pts.slice(0, i).concat([c]), tail: [c].concat(pts.slice(i)) };
      }
      acc += l;
    }
    return { head: [pts[0]], tail: pts.slice() };
  }

  /* WAVE OVERHANGS (o.waveOverhangs; the owner, 2026-12-03: "It's said to allow up to 90 degree overhangs to print without supports").
     The idea of the WaveOverhangs project (waveoverhangs.com; Arc Overhangs before it): a cantilever over open air is not bridged or
     supported but grown out from the edge that holds it, a front at a time - each line laid one spacing out from the last, alongside it,
     so it is held at its side by a line that has already set, never hung between two ends. NSO's own: the fronts are offsets of the layer
     below, clipped to the open air; the walls of that layer stop at the held edge (they would hang over the air) and the air's own outline
     is traced last, round the fronts' ends. One layer of it; the layers over it are this part's bottom shell as over any bridge. */
  /* THE UNLAYERED SLICER'S DEFAULTS (the owner's file of 2026-12-03, Support_Test_Model_0.20mm_50_PLA: Unlayered Slicer 0.1.10, an Orca
     fork - its WAVE_OVERHANG_CONFIG header): fronts 0.35 apart, each a heavy strand of 0.15 mm^3 a mm (about twice a 0.42 line's) laid at
     2 mm/s under the fan at 100 %, a wave no narrower than 0.7 mm. Its fronts are the same as NSO's - offsets of the held layer, clipped,
     each its own run - and its outline is traced too (outer_perimeters 1). The keys are its own (wave_overhang_*), read by the planner. */
  var WAVE_TIE_LAG = 2;            // a tie above (o.waveTie) goes over the joint this many fronts behind the newest: clear of the nozzle laying the next
  /* HOW MANY FRONTS BACK A TIED FLOOR IS LAID, floor j: WAVE_TIE_LAG a floor, and one more at every second floor (the owner, 2026-12-24, his print
     and file: "it's the first floor above the wave, rubbing on the second ... stick the second floor tie an extra row behind"). The floors are
     laid as bricks - odd ones over the joints, half a row back, even ones over the rows - so an even floor stood 2.5 rows from the line being
     laid under it (0.88 mm at 0.35: the nozzle's flat tip and half a bead) where an odd one stands 3.5 (1.23 mm). Now each stands 3.5 */
  function tieLag(j) { return j * WAVE_TIE_LAG + Math.floor(j / 2); }
  var WAVE_WALL_GAP = 0.235, WAVE_WALL_OVER = 0.2;   /* a wall round the wave: the fronts' room ends this far in from its middle (the last front lands about 0.3 off it), with two walls or more their ends run this far past its middle, with one to its middle (wavePaths) */
  var TIE_RIM_OVERLAP = 0.25;      // the tied floor's lines run this much of a wall under the floor's own wall, laid last over their ends
  var WAVE_MIN_LINES = 2;          // a piece of air narrower than this many lines is a sloping wall's sliver: the overhang walls have it (Unlayered: 0.7 mm)
  var WAVE_BRIDGE_HOLD = 0.5;      // a piece a bridge holds at both ends for this share of its lines or more stays a bridge (unless o.waveInsteadOfBridges)
  var WAVE_FIRST = 0.35;           // the first front's centre this share of a line out from the held edge: it overlaps the edge, anchored
  var WAVE_MAX_FRONTS = 600;
  function pathLenW(pts) { var L = 0; for (var q = 1; q < pts.length; q++) L += Math.hypot(pts[q][0] - pts[q - 1][0], pts[q][1] - pts[q - 1][1]); return L; }
  /* a polyline cut d mm along it: what comes before and after, each with the cut point */
  function cutAlong(pts, d) {
    for (var q = 1; q < pts.length; q++) {
      var sl = Math.hypot(pts[q][0] - pts[q - 1][0], pts[q][1] - pts[q - 1][1]);
      if (sl >= d && sl > 0) {
        var t = d / sl, c = [pts[q - 1][0] + (pts[q][0] - pts[q - 1][0]) * t, pts[q - 1][1] + (pts[q][1] - pts[q - 1][1]) * t];
        return { before: pts.slice(0, q).concat([c]), after: [c].concat(pts.slice(q)) };
      }
      d -= sl;
    }
    return { before: pts.slice(), after: [pts[pts.length - 1], pts[pts.length - 1]] };
  }
  function midAlong(pts) {
    var half = pathLenW(pts) / 2;
    for (var q = 1; q < pts.length; q++) {
      var sl = Math.hypot(pts[q][0] - pts[q - 1][0], pts[q][1] - pts[q - 1][1]);
      if (sl >= half && sl > 0) { var t = half / sl; return [pts[q - 1][0] + (pts[q][0] - pts[q - 1][0]) * t, pts[q - 1][1] + (pts[q][1] - pts[q - 1][1]) * t]; }
      half -= sl;
    }
    return pts[pts.length - 1];
  }
  function ptSeg(p, a, b) { var dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy, t = L2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2)) : 0; return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); }

  /** The pieces of a layer's open air that are grown as waves: wide enough, touching the layer below, and not a bridge. */
  /* NONPLANAR LAYERS (o.nonplanarLayers; Unlayered's nonplanar_layers). The part's top, seen from above, is mapped on a grid: each cell's
     highest face and how steep it is. A connected stretch of cells no steeper than nonplanarMaxAngleDeg, with some slope in it and rising no
     more than nonplanarMaxHeightMm, is a curved top. Its K top layers become curved: the flat layers under it stop K layers under the surface
     (each cut back to the section K layers higher), and K curved layers lie on it, each one layer under the last - printed after the flat
     layers under them. Sets P.np { K, F (the curved region), zones, heightAt(x, y): the surface's height in the print's frame } and P.Snp. */
  var IRON_MAX_RINGS = 400;                    /* concentric ironing: at most this many rings */
  var NP_SEG_MM = 0.8;                         /* a curved line's points no further apart than this: its height follows the surface between them */
  var NP_MIN_SLOPE_DEG = 0.5;
  var NP_STRAIGHT_SHARE = 0.75;               /* a curved layer's fill is straight lines when this much of its length runs one way */
  var NP_STROKE_SIN = 0.09;                   /* a fill segment within about 5 deg of the fill's direction is one of its strokes; others are its turns */
  var NP_EF_MIN = 0.4, NP_EF_MAX = 2;           /* the first curved layer's plastic follows its gap to the flat layers, within these (x one layer's) */                  /* a stretch flatter than this everywhere is a flat top: printed flat */
  function nonplanarPrep(g, P, planes, o, K, shiftZ) {
    var soup = P.soup, maxTan = Math.tan(Math.max(0.5, Math.min(60, o.nonplanarMaxAngleDeg)) * Math.PI / 180), minTan = Math.tan(NP_MIN_SLOPE_DEG * Math.PI / 180);
    var tris = [], x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (var t = 0; t + 8 < soup.length; t += 9) {
      var ax = soup[t], ay = soup[t + 1], az = soup[t + 2], bx = soup[t + 3], by = soup[t + 4], bz = soup[t + 5], cx = soup[t + 6], cy = soup[t + 7], cz = soup[t + 8];
      var nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay), ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az), nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (P.flipped) { nx = -nx; ny = -ny; nz = -nz; }
      var nl = Math.hypot(nx, ny, nz);
      if (!(nl > 0) || nz / nl < 1e-3) continue;                         /* faces looking up only: the top of a column is one */
      var tr = { ax: ax, ay: ay, az: az, bx: bx, by: by, cx: cx, cy: cy, nx: nx, ny: ny, nz: nz, tan: Math.hypot(nx, ny) / nz,
                 x0: Math.min(ax, bx, cx), x1: Math.max(ax, bx, cx), y0: Math.min(ay, by, cy), y1: Math.max(ay, by, cy) };
      tris.push(tr);
      if (tr.x0 < x0) x0 = tr.x0; if (tr.x1 > x1) x1 = tr.x1; if (tr.y0 < y0) y0 = tr.y0; if (tr.y1 > y1) y1 = tr.y1;
    }
    if (!tris.length) return;
    var inTri = function (tr, x, y) {
      var d1 = (x - tr.bx) * (tr.ay - tr.by) - (tr.ax - tr.bx) * (y - tr.by), d2 = (x - tr.cx) * (tr.by - tr.cy) - (tr.bx - tr.cx) * (y - tr.cy), d3 = (x - tr.ax) * (tr.cy - tr.ay) - (tr.cx - tr.ax) * (y - tr.ay);
      var e = -1e-9;
      return (d1 >= e && d2 >= e && d3 >= e) || (d1 <= -e && d2 <= -e && d3 <= -e);
    };
    var zOn = function (tr, x, y) { return tr.az - (tr.nx * (x - tr.ax) + tr.ny * (y - tr.ay)) / tr.nz; };
    /* the faces by a coarse grid, for the surface's height at a point */
    var B = 2, bnx = Math.max(1, Math.ceil((x1 - x0) / B) + 1), bny = Math.max(1, Math.ceil((y1 - y0) / B) + 1), bucket = new Array(bnx * bny);
    tris.forEach(function (tr) {
      for (var i = Math.floor((tr.x0 - x0) / B); i <= Math.floor((tr.x1 - x0) / B); i++)
        for (var j = Math.floor((tr.y0 - y0) / B); j <= Math.floor((tr.y1 - y0) / B); j++) (bucket[j * bnx + i] || (bucket[j * bnx + i] = [])).push(tr);
    });
    var topAt = function (x, y) {
      var i = Math.floor((x - x0) / B), j = Math.floor((y - y0) / B), best = null;
      if (i < 0 || j < 0 || i >= bnx || j >= bny) return null;
      (bucket[j * bnx + i] || []).forEach(function (tr) {
        if (x < tr.x0 - 1e-9 || x > tr.x1 + 1e-9 || y < tr.y0 - 1e-9 || y > tr.y1 + 1e-9 || !inTri(tr, x, y)) return;
        var z = zOn(tr, x, y);
        if (!best || z > best.z) best = { z: z, tan: tr.tan };
      });
      return best;
    };
    /* the map */
    var c = Math.max(0.25, Math.max(x1 - x0, y1 - y0) / 320), nx2 = Math.max(1, Math.ceil((x1 - x0) / c)), ny2 = Math.max(1, Math.ceil((y1 - y0) / c));
    var H = new Float64Array(nx2 * ny2), ok = new Uint8Array(nx2 * ny2), steep = new Uint8Array(nx2 * ny2);
    for (var j2 = 0; j2 < ny2; j2++) for (var i2 = 0; i2 < nx2; i2++) {
      var k = j2 * nx2 + i2, hit = topAt(x0 + (i2 + 0.5) * c, y0 + (j2 + 0.5) * c);
      H[k] = hit ? hit.z : -Infinity;
      if (hit && hit.tan <= maxTan + 1e-9) { ok[k] = 1; if (hit.tan > minTan) steep[k] = 1; }
    }
    /* the stretches */
    var comp = new Int32Array(nx2 * ny2).fill(-1), rects = [], zones = [], zMinAll = Infinity, zMaxAll = -Infinity, maxH = o.nonplanarMaxHeightMm > 0 ? o.nonplanarMaxHeightMm : 5;
    for (var k0 = 0; k0 < ok.length; k0++) {
      if (!ok[k0] || comp[k0] >= 0) continue;
      var stackK = [k0], cells = [], lo = Infinity, hi = -Infinity, sloped = false;
      comp[k0] = k0;
      while (stackK.length) {
        var kk = stackK.pop(); cells.push(kk);
        if (H[kk] < lo) lo = H[kk]; if (H[kk] > hi) hi = H[kk]; if (steep[kk]) sloped = true;
        var ci = kk % nx2, cj = (kk - ci) / nx2;
        [[ci - 1, cj], [ci + 1, cj], [ci, cj - 1], [ci, cj + 1]].forEach(function (q) {
          if (q[0] < 0 || q[1] < 0 || q[0] >= nx2 || q[1] >= ny2) return;
          var kq = q[1] * nx2 + q[0];
          if (ok[kq] && comp[kq] < 0) { comp[kq] = k0; stackK.push(kq); }
        });
      }
      if (!sloped || hi - lo > maxH + 1e-9 || cells.length * c * c < 4) continue;
      zones.push({ mm2: +(cells.length * c * c).toFixed(1), fromZ: +(lo + shiftZ).toFixed(3), toZ: +(hi + shiftZ).toFixed(3) });
      if (lo < zMinAll) zMinAll = lo; if (hi > zMaxAll) zMaxAll = hi;
      /* the cells as rows of rectangles */
      var mark = {}; cells.forEach(function (q) { mark[q] = 1; });
      cells.forEach(function (q) {
        if (mark[q - 1] && q % nx2 !== 0) return;                       /* not a row's start */
        var e = q; while ((e + 1) % nx2 !== 0 && mark[e + 1]) e++;
        var qi = q % nx2, qj = (q - qi) / nx2, ei = e % nx2;
        var X0 = x0 + qi * c, X1 = x0 + (ei + 1) * c, Y0 = y0 + qj * c, Y1 = Y0 + c;
        rects.push([[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1]]);
      });
    }
    if (!rects.length) return;
    var hh = o.layerMm, Kh = K * hh, S = P.S;
    /* the curved region: the stretches, within the part's outline where they are */
    var near = [];
    planes.forEach(function (pl, i) { var zs = pl.printZ - shiftZ; if (zs >= zMinAll - Kh - pl.h && zs <= zMaxAll + pl.h && !g.isEmpty(S[i])) near.push(S[i]); });
    if (!near.length) return;
    /* the cells' squares grown by a cell, so at the part's edge the part's own outline is the edge (the squares stop up to a cell inside it, and
       the walls followed their stairs - the owner's first P1S dome); the stairs left inside (against a steeper face) smoothed to a cell */
    var zone = g.simplify(g.offset(g.of(rects, 'NonZero'), c), c), F = g.inter(zone, g.unionAll(near));
    if (g.isEmpty(F) || g.area(F) < 4) return;
    /* the flat layers under it: cut back to the section K layers higher */
    var cutIdx = [], cutZ = [];
    planes.forEach(function (pl, i) { if (pl.printZ - shiftZ > zMinAll - Kh - 2 * pl.h && !g.isEmpty(S[i])) { cutIdx.push(i); cutZ.push(pl.sliceZ + Kh); } });
    var cuts = cutZ.length ? P.exactAt(cutZ) : [];
    var Snp = S.slice();
    cutIdx.forEach(function (i, q) { Snp[i] = g.diff(S[i], g.diff(F, cuts[q] || g.empty())); });
    P.Snp = Snp;
    P.np = {
      K: K, F: F, zones: zones, zFrom: zMinAll + shiftZ,
      heightAt: function (x, y) {
        var hit = topAt(x, y);
        if (hit) return hit.z + shiftZ;
        /* just off every face (an edge): the map's nearest cell */
        var ci = Math.max(0, Math.min(nx2 - 1, Math.floor((x - x0) / c))), cj = Math.max(0, Math.min(ny2 - 1, Math.floor((y - y0) / c)));
        for (var r = 0; r < 8; r++) for (var dj = -r; dj <= r; dj++) for (var di = -r; di <= r; di++) {
          var ii = ci + di, jj = cj + dj;
          if (ii >= 0 && jj >= 0 && ii < nx2 && jj < ny2 && H[jj * nx2 + ii] > -Infinity) return H[jj * nx2 + ii] + shiftZ;
        }
        return zMaxAll + shiftZ;
      }
    };
  }

  function waveZoneOf(g, region, below, w, sInf, noBridges) {
    var air = g.diff(region, below);
    if (g.isEmpty(air)) return null;
    var belowPolys = g.polys(below), belowIn = insideIndex(belowPolys);
    var held = function (p, ux, uy) {
      for (var q = 0; q < BRIDGE_REACH_MM.length; q++) if (belowIn(p[0] + ux * BRIDGE_REACH_MM[q], p[1] + uy * BRIDGE_REACH_MM[q])) return true;
      return false;
    };
    var bridgeHold = function (pc) {
      var pp = g.polys(pc), best = 0;
      for (var deg = 0; deg < 180; deg += 15) {
        var both = 0, all = 0;
        scanFill(pp, deg * Math.PI / 180, sInf, 0).forEach(function (sg) {
          var dx = sg.b[0] - sg.a[0], dy = sg.b[1] - sg.a[1], len = Math.hypot(dx, dy);
          if (!(len > 1e-6)) return;
          all += len;
          if (held(sg.a, -dx / len, -dy / len) && held(sg.b, dx / len, dy / len)) both += len;
        });
        if (all > 0 && both / all > best) best = both / all;
      }
      return best;
    };
    var keep = g.parts(air).filter(function (pc) {
      /* (a sliver of nothing - two slices of a straight post a hair apart, 2e-9 mm^2 - is not air: the owner, 2026-12-07, band_round's
         post laid as a wave cap half way up, the inset below not catching it) */
      if (g.area(pc) < WAVE_MIN_LINES * w * w) return false;
      if (g.isEmpty(g.offset(pc, -WAVE_MIN_LINES * w / 2))) return false;
      if (g.isEmpty(g.inter(g.offset(pc, w), below))) return false;      /* nothing to grow from: the supports' */
      return noBridges || bridgeHold(pc) < WAVE_BRIDGE_HOLD;   /* (instead of bridges: every piece, a roof held at both ends too) */
    });
    return keep.length ? g.unionAll(keep) : null;
  }

  /* BUILD ABOVE AS IT GOES (o.waveBuildUp, NSO's wave_overhang_build_up; the owner, 2026-12-20: "print this entire built up wave in a stepped
     ... as-it-goes way from wave to top surface, infill and all" - the band held straight tied, and "still pulling up immediately when anything
     goes on top"). The layers over a wave layer are sliced as ever - walls, solid infill, sparse infill, top - and then laid WITH the wave:
     every o.waveBuildStepMm the wave grows, the nozzle climbs through the layers above and lays a strip of each, each layer's strip
     o.waveBuildBackMm further back than the one below it, and comes down for the next fronts. The lip grows out at its full thickness
     behind a slope; nothing is ever laid on a finished thin sheet. Every bead is flat, at its own layer's height (path.waveLift, as a tie
     above): only the order is new.
       d      a point's place along the growth: its distance out from what holds the waves; behind the ledge, minus its distance to the waves
       band   layer k's piece at d is laid at step ceil((d + k * back) / step) - so it lies on layer k - 1's, laid no later, and stands back
              from it. Steps past the tip finish the slope, the lowest layer first.
       near   only what is within WAVE_BUILD_NEAR_MM of the waves is built with them, its back edge sloped the other way (layer k from
              -NEAR + k * back): the rest of each layer prints in its own turn, beside that slope.
     o.waveBuildLayers: how many layers up (0: every layer over the waves, to the top or the next wave layer). A layer of another height,
     a curved one, ironing: left as they are. */
  var WAVE_BUILD_NEAR_MM = 10, WAVE_BUILD_ALL_MM = 20, WAVE_BUILD_WALL_NEAR_MM = 3.5, WAVE_BUILD_TOP_ROW_MM = 0.2, WAVE_COAST_AREA_MM2 = 0.002, WAVE_BUILD_SAMPLE_MM = 0.2, WAVE_BUILD_CRUMB_MM = 1;
  function polysDist(polys, x, y) {
    var best = Infinity;
    for (var p = 0; p < polys.length; p++) for (var q = 0, pl = polys[p]; q < pl.length; q++) {
      var A = pl[q], B = pl[(q + 1) % pl.length], ux = B[0] - A[0], uy = B[1] - A[1], uu = ux * ux + uy * uy;
      var t = uu > 0 ? Math.max(0, Math.min(1, ((x - A[0]) * ux + (y - A[1]) * uy) / uu)) : 0, dd = Math.hypot(x - A[0] - t * ux, y - A[1] - t * uy);
      if (dd < best) best = dd;
    }
    return best;
  }
  /** Where a wave grows from and which way: its longest edge along what holds it. { i, want, back, a, ledgeY } - a: the edge's angle, turned so
   *  the waves grow along the frame's +Y; ledgeY: the edge's place on that axis. a null when no straight edge is found (the strips then cut
   *  the pattern where they fall). pitch and stepEff are filled in by the first Hilbert layer built on it. */
  /**
   * How far each layer over the wave stands behind the wave in the cascade, its head start aside -> function (k, steep), mm, k = 1 the first.
   * Each layer Step back (as much more as its pattern is steep) behind the one below; a FLOOR may be told more (o.waveFloorLeads, NSO's
   * wave_overhang_floor_leads: "20, 0, 5" - Floor 2, Floor 3, Floor 4 behind the floor below each, 0 for Step back; the owner, 2026-12-25: "add
   * a head start option for any of the floors, so that we can space any of them as far back as they need to go"). Never less than Step back:
   * that is the nozzle's room. A floor tied to the wave goes down with it, and has none.
   * THE PHASES OVERLAP (o.waveBuildPhase; the owner, 2026-12-25: "allows the deeper/stronger build at the band, while keeping the growing tip
   * thinner"; "Multiple phases/stages of the cascade build, creating the strength"): each phase's slope stands behind the last one's, and starts at
   * the post while that one still grows. How far behind is the toolhead's: what stands more than its climb (o.waveMaxClimb layers) over the nozzle
   * is kept o.waveClearMm away from it, the printer profile's own radius (and the strips' curve more: leaf.sweep). leaf: F.leaf, or none.
   * F, the wave's frame: a straight wave growing to the plate's right has all it stands clear of on the toolhead's left - there o.waveClearLeftMm,
   * where that side has been measured.
   */
  function waveBehind(o, F) {
    var back = o.waveBuildBackMm > 0 ? o.waveBuildBackMm : 0.6, ph = o.waveBuildPhase > 0 ? Math.max(1, Math.round(o.waveBuildPhase)) : 0;
    var leads = String(o.waveFloorLeads || '').split(',').map(function (t) { return Math.max(0, parseFloat(t) || 0); }), tied = o.waveTie ? (o._tieCount != null ? o._tieCount : o.waveFloorLayers) : 0;
    var climb = o.waveMaxClimb > 0 ? Math.round(o.waveMaxClimb) : WAVE_BUILD_MAX_CLIMB, starts = {};
    var clearOf = function () {
      var left = o.waveClearLeftMm > 0 && F && F.a != null && !F.round && F.straight && -Math.sin(F.a) > 0.999;
      return left ? o.waveClearLeftMm : o.waveClearMm > 0 ? o.waveClearMm : 75;
    };
    var own = function (k, st) {                                  /* within its phase */
      var first = ph ? Math.floor((k - 1) / ph) * ph + 1 : 1, more = 0;
      for (var j = first + 1; j <= k; j++) if (j > tied && j <= o.waveFloorLayers) more += Math.max(0, (leads[j - 2] || 0) - back * st);
      return (k - first + 1) * back * st + more;
    };
    var startOf = function (p, st, sweep) {                       /* how far phase p's slope starts behind the wave */
      var clear = clearOf(), key = clear + '/' + st + '/' + sweep, S = starts[key] = starts[key] || [0];
      for (var q = S.length; q <= p; q++) {
        var need = S[q - 1] + own(q * ph, st);
        for (var k = q * ph + 1; k <= (q + 1) * ph; k++) for (var j = 0; j < k - climb; j++)
          need = Math.max(need, clear + sweep + (j ? S[Math.floor((j - 1) / ph)] + own(j, st) : 0) - own(k, st));
        S[q] = need;
      }
      return S[p];
    };
    return function (k, leaf) {
      if (!(k > 0)) return 0;
      var st = leaf && leaf.steep || 1;
      return (ph ? startOf(Math.floor((k - 1) / ph), st, leaf && leaf.sweep || 0) : 0) + own(k, st);
    };
  }
  function waveBuildFrame(zone, below, i, o) {
    var F = { i: i, want: o.waveBuildStepMm > 0 ? o.waveBuildStepMm : 2, behind: null, a: null, ledgeY: 0, pitch: 0, stepEff: 0, straight: false };
    F.behind = waveBehind(o, F);
    var best = 0, inZone = insideIndex(zone), held = [], heldL = 0;
    zone.forEach(function (pl) {
      for (var q = 0; q < pl.length; q++) {
        var A = pl[q], B = pl[(q + 1) % pl.length], len = Math.hypot(B[0] - A[0], B[1] - A[1]), mx = (A[0] + B[0]) / 2, my = (A[1] + B[1]) / 2;
        if (polysDist(below, mx, my) > 0.15 || polysDist(below, A[0], A[1]) > 0.15 || polysDist(below, B[0], B[1]) > 0.15) continue;
        held.push([mx, my, len]); heldL += len;
        if (len <= best) continue;
        var a = Math.atan2(B[1] - A[1], B[0] - A[0]);
        if (!inZone(mx - Math.sin(a) * 0.3, my + Math.cos(a) * 0.3)) a += Math.PI;      /* +Y out over the air */
        best = len; F.a = a; F.ledgeY = -mx * Math.sin(a) + my * Math.cos(a);
      }
    });
    F.straight = heldL > 0 && best > 0.9 * heldL;          /* (one edge holds it) */
    /* A ROUND WAVE: what holds it is a curve, no one edge of it much of the whole (a square post's corner is two halves). Its middle and size */
    if (F.a != null && best < 0.3 * heldL) {
      var hx = 0, hy = 0, hr = 0;
      held.forEach(function (q) { hx += q[0] * q[2] / heldL; hy += q[1] * q[2] / heldL; });
      held.forEach(function (q) { hr += Math.hypot(q[0] - hx, q[1] - hy) * q[2] / heldL; });
      F.round = { x: hx, y: hy, r: hr }; F.below = below;
    }
    /* the middle of the waves across the way they grow (the fishbone's spine) */
    if (F.a != null) {
      var lo = Infinity, hi = -Infinity, ca = Math.cos(F.a), sa = Math.sin(F.a);
      zone.forEach(function (pl) { pl.forEach(function (q) { var u = q[0] * ca + q[1] * sa; if (u < lo) lo = u; if (u > hi) hi = u; }); });
      F.mid = (lo + hi) / 2;
    }
    return F;
  }
  /* strokes in laying order: the nearest end to the nozzle next, each from that end */
  function nearestStrokes(strokes) {
    var out = [], left = strokes.slice(), at = left.length ? left[0].pts[0] : null;
    while (left.length) {
      var bi = 0, bd = Infinity, flip = false;
      left.forEach(function (s, k) { var a = s.pts[0], b = s.pts[s.pts.length - 1], da = Math.hypot(a[0] - at[0], a[1] - at[1]), db = Math.hypot(b[0] - at[0], b[1] - at[1]); if (da < bd) { bd = da; bi = k; flip = false; } if (db < bd) { bd = db; bi = k; flip = true; } });
      var s = left.splice(bi, 1)[0]; if (flip) s.pts.reverse();
      out.push(s); at = s.pts[s.pts.length - 1];
    }
    return out;
  }
  /**
   * The cascade's sparse infill over a round wave: rings a spacing apart, each everywhere as far from what holds the wave - as its strips are
   * (waveBuildUp's bands) - so a ring lies whole in one strip. Over the post, rings inward the same way. A ring that would lie on two strips'
   * border is moved off it by a hair; each ring begins a turn on from the last, so the starts make no line across the part.
   */
  function waveRingFill(g, polys, F, sp, k, o) {
    var below = g.of(F.below), step = F.stepEff > 0 ? F.stepEff : F.want, behind = F.behind(k), far = 0, out = [];
    polys.forEach(function (pl) { pl.forEach(function (q) { far = Math.max(far, Math.hypot(q[0] - F.round.x, q[1] - F.round.y)); }); });
    for (var j = -Math.ceil(F.round.r / sp); j * sp <= far; j++) {
      var d = (j + 0.5) * sp, u = (d + behind) / step, off = (u - Math.round(u)) * step;
      if (Math.abs(off) < 0.08) d += off < 0 ? -0.08 - off : 0.08 - off;
      var ring = g.offset(below, d, 'Round');
      if (g.isEmpty(ring)) continue;
      g.polys(ring).forEach(function (pl) {
        if (pl.length < 3) return;
        var s0 = Math.floor(pl.length * (((j * 0.382) % 1) + 1)) % pl.length, loop = pl.slice(s0).concat(pl.slice(0, s0 + 1));
        clipLine(loop, polys).forEach(function (pc) { if (pathLength(pc.pts, false) > 1) out.push({ pts: pc.pts }); });
      });
    }
    return out;
  }
  /**
   * SPOKES (o.waveInfillSpokes; the owner's sketch, 2026-12-24: "Spokes that branch and curve"): sparse infill out from what holds the wave.
   * Round: each spoke leaves the post on a gentle spiral (SPOKE_LEAN from straight out - a curve gives as it shrinks where a straight line
   * pulls the rim in), and forks in two each time the way round has doubled, so the gaps stay between two thirds and four thirds of the
   * spacing out to the rim; inward over the post the forks run the other way. The count is the one that lays the density asked for.
   * Straight out from an edge there is nothing to spread: the same lines side by side, in a slow S.
   * teeth (o.waveInfillTeeth; the owner, the same day: "a sawtooth line might be useful, since it would also shrink differently in our favor ...
   * for both round and straight waves"): straight out, each line folded into teeth SPOKE_TOOTH mm a leg at 45 degrees - it can fold at the
   * corners as it shrinks. Every line's teeth turn at the same distance out, so lines side by side nest and never meet, and every layer's lie
   * on the last's.
   */
  var SPOKE_TOOTH = 3;                /* a tooth's leg, measured along the way out (and as far across) */
  function toothAt(d) { var t = d / SPOKE_TOOTH, k = Math.floor(t), f = t - k; return SPOKE_TOOTH * (((k % 2) + 2) % 2 ? 0.5 - f : f - 0.5); }
  var SPOKE_LEAN = 25 * Math.PI / 180, SPOKE_S = { amp: 2, wave: 24 };
  /**
   * LILY PAD (o.waveInfillLeaf; the owner, 2026-12-24, a Victoria leaf's underside and two sketches: "trees work for support, why wouldn't leaf
   * structure work for waves ... how it can still grow as it builds on the straight wave so it doesn't climb out to the tip too fast and yank
   * anything up"). A stem out from what holds the wave - one up the middle of a straight lip, LEAF.stems round a round one, thickest for the first LEAF.core of the way - and veins off both
   * its sides that leave it LEAF.peel from the stem's square and flatten toward the lip's side (or halfway to the next stem).
   * THE CASCADE GROWS IN THE VEINS' SHAPE: D(x, y) is how far out the wave must be before a point is built - its own distance at the sides, more
   * toward the stem, by the curve - and a vein is a line of one D. waveBuildUp's strips are cut by it, every layer's, so a vein lies whole in
   * its strip and no layer is laid under one that stands. (Veins held back alone, the layers over them cut straight, drove the nozzle down
   * 1.6 mm beside what stood at the stem.) The curve grows from nothing at the ledge to its full sweep `grow` mm out.
   * F.leaf: { D, vein(d) -> the stem's and the side's points at t, steep: the most D changes a mm, pitch }.
   */
  var LEAF = { peel: 50 * Math.PI / 180, flat: 0.12, stems: 8, lag: 15 };
  function leafOf(F, zone, o, h) {
    if (F.a == null || !(o.sparseDensity > 0)) return null;
    var w = o.infillWidthMm, sp = spacingOf(w, h) / Math.min(1, o.sparseDensity), ca = Math.cos(F.a), sa = Math.sin(F.a), R = F.round, x0 = Infinity, x1 = -Infinity, far = 0;
    zone.forEach(function (pl) { pl.forEach(function (p) { var X = p[0] * ca + p[1] * sa; x0 = Math.min(x0, X); x1 = Math.max(x1, X); far = Math.max(far, R ? Math.hypot(p[0] - R.x, p[1] - R.y) - R.r : -p[0] * sa + p[1] * ca - F.ledgeY); }); });
    var W = (x1 - x0) / 2, half = Math.PI / LEAF.stems, tan = Math.tan(LEAF.peel), grow, p = sp;
    if (!(W > 0)) return null;
    /* half the way to the next stem (or the side), mm, y out */
    var side = function (y) { return R ? Math.max(0.5, (R.r + y) * half) : W; };
    var shape = function (t) { var u = 1 - Math.min(1, t); return tan * u * u * u / 3 + LEAF.flat * u; };
    var ramp = function (y) { return y <= 0 ? 0 : Math.min(1, y / grow); };
    var Dyt = function (y, t) { return y + side(y) * shape(t) * ramp(y); };
    /* the pitch for the density asked for, and a curve no steeper than leaves a bead and a quarter between two veins at the stem */
    var mean = 1, steep = 1;
    for (var it = 0; it < 8; it++) {
      if (side(R ? far : 0) * shape(0) > LEAF.lag) tan *= LEAF.lag / (side(R ? far : 0) * shape(0));
      grow = Math.max(8, 2 * side(R ? 10 : 0) * shape(0));
      var sum = 0, n = 0; steep = 1;
      for (var y = 0.5; y < Math.max(1, far); y += Math.max(0.5, far / 24)) for (var t = 0.02; t < 1; t += 0.07) {
        var e = 0.01, gy = (Dyt(y + e, t) - Dyt(y, t)) / e, gx = (Dyt(y, t + e) - Dyt(y, t)) / e / side(y), gr = Math.hypot(gx, gy);
        sum += gr * side(y); n += side(y); if (gr > steep) steep = gr;
      }
      mean = sum / n; p = sp * mean;
      if (p / steep >= 1.25 * w || tan < 0.05) break;
      tan *= 0.8;
    }
    var at = function (y, t, sd, k) {            /* y out, t of the way to the side sd, of stem k -> [x, y] on the plate */
      if (R) { var A = F.a + Math.PI / 2 + (2 * k + sd * t) * half; return [R.x + (R.r + y) * Math.cos(A), R.y + (R.r + y) * Math.sin(A)]; }
      var X = (x0 + x1) / 2 + sd * W * t, Y = F.ledgeY + y; return [X * ca - Y * sa, X * sa + Y * ca];
    };
    var yOf = function (d, t) { if (d <= 0) return d; var lo = 0, hi = d; for (var b = 0; b < 40; b++) { var m = (lo + hi) / 2; if (Dyt(m, t) < d) lo = m; else hi = m; } return (lo + hi) / 2; };
    return { far: far, pitch: p, steep: steep, sweep: Math.max(side(0), side(far)) * shape(0), w: w, stems: R ? LEAF.stems : 1, at: at, yOf: yOf, side: side, back: R ? -R.r : null,
      D: function (x, y) {
        if (R) { var r = Math.hypot(x - R.x, y - R.y), q = (Math.atan2(y - R.y, x - R.x) - F.a - Math.PI / 2) / half; q = Math.abs(((q + 1) % 2 + 2) % 2 - 1); return Dyt(r - R.r, q); }
        return Dyt(-x * sa + y * ca - F.ledgeY, Math.abs(x * ca + y * sa - (x0 + x1) / 2) / W);
      } };
  }
  /**
   * SAWTOOTH IN THE CASCADE (the owner, 2026-12-25: "make this sawtooth a sparse infill that can lay down in place of those bars like the lily pad
   * does"). Teeth folded along the way OUT cross every strip and would be cut into a stub at each; so in the cascade they run ACROSS it - each
   * zigzag from side to side (round: right round the post), whole in its strip - and as the lily pad's, the strips take that shape: D(x, y) is
   * how far out the wave must be before a point is built, up to a tooth more at the teeth's roots, none at the lip's sides or its tip. Legs of about
   * SPOKE_TOOTH mm at 45 degrees, a whole number of teeth across; round, as many all the way out, so they widen with the way round.
   * -> as leafOf's: { D, steep: the most D changes a mm, pitch, line(d) -> its points }
   */
  function sawOf(F, zone, o, h) {
    if (F.a == null || !(o.sparseDensity > 0)) return null;
    var w = o.infillWidthMm, sp = spacingOf(w, h) / Math.min(1, o.sparseDensity), ca = Math.cos(F.a), sa = Math.sin(F.a), R = F.round, x0 = Infinity, x1 = -Infinity, far = 0;
    zone.forEach(function (pl) { pl.forEach(function (p) { var X = p[0] * ca + p[1] * sa; x0 = Math.min(x0, X); x1 = Math.max(x1, X); far = Math.max(far, R ? Math.hypot(p[0] - R.x, p[1] - R.y) - R.r : -p[0] * sa + p[1] * ca - F.ledgeY); }); });
    if (!(x1 - x0 > 0) || !(far > 0)) return null;
    var legs = R ? 2 * Math.max(3, Math.round(Math.PI * Math.sqrt(R.r * (R.r + far)) / SPOKE_TOOTH)) : 2 * Math.max(1, Math.round((x1 - x0) / SPOKE_TOOTH / 2));
    var wide = function (y) { return R ? Math.max(0.2, (R.r + y) * 2 * Math.PI / legs) : (x1 - x0) / legs; };   /* a leg's width, y out: as deep, so 45 degrees */
    /* the teeth grow from nothing at the ledge, and flatten again before the tip (the rim): its walls are at one D and go down in one strip -
       cut by the teeth, a crumb of the end wall at the lip's corner was laid beside the layer over it */
    var GROW = 8, fade = Math.max(GROW, 2 * wide(far)), tall = function (y) { return wide(y) * Math.max(0, Math.min(1, y / GROW, (far - 1 - y) / fade)); };
    var tooth = function (u) { var f = ((u % 2) + 2) % 2; return f < 1 ? f : 2 - f; };                             /* 0 at a side, 1 a leg on, 0 again */
    var steep = 1, sum = 0, n = 0;
    for (var y = 0.25; y < Math.max(1, far); y += Math.max(0.25, far / 60)) for (var t = 0.05; t < 1; t += 0.15) {
      var gy = 1 + (tall(y + 0.01) - tall(y)) / 0.01 * t, gr = Math.hypot(gy, tall(y) / wide(y));
      sum += gr * wide(y); n += wide(y); if (gr > steep) steep = gr;
    }
    var yOf = function (d, t) { if (d <= 0) return d; var lo = 0, hi = d; for (var b = 0; b < 40; b++) { var m = (lo + hi) / 2; if (m + tall(m) * t < d) lo = m; else hi = m; } return (lo + hi) / 2; };
    return { saw: true, far: far, pitch: Math.max(sp * sum / n, 1.25 * w * steep), steep: steep, sweep: wide(far), w: w, back: R ? -R.r : null,
      line: function (d, turn) {
        var pts = [], c, q, u, yq, A, N = R ? Math.max(4, Math.ceil(wide(Math.max(0, d)))) : 4;
        for (c = 0; c < legs; c++) for (q = c ? 1 : 0; q <= N; q++) {
          u = c + q / N; yq = yOf(d, tooth(u));
          if (R) { A = F.a + (u + (turn || 0)) * 2 * Math.PI / legs; pts.push([R.x + (R.r + yq) * Math.cos(A), R.y + (R.r + yq) * Math.sin(A)]); }
          else { var X = x0 + u * wide(0), Y = F.ledgeY + yq; pts.push([X * ca - Y * sa, X * sa + Y * ca]); }
        }
        return pts;
      },
      D: function (x, y) {
        var u, yy;
        if (R) { yy = Math.hypot(x - R.x, y - R.y) - R.r; u = (Math.atan2(y - R.y, x - R.x) - F.a) * legs / (2 * Math.PI); }
        else { yy = -x * sa + y * ca - F.ledgeY; u = (Math.max(x0, Math.min(x1, x * ca + y * sa)) - x0) / wide(0); }
        return yy + tall(yy) * tooth(u);
      } };
  }
  /** The zigzags of F.leaf (sawOf's) within polys, k layers over the wave -> [{ pts }], clear of the strips' borders. */
  function waveSawFill(polys, F, k) {
    var V = F.leaf, out = [], behind = F.behind(k, V), back = 0, reach = 0, step = F.stepEff > 0 ? F.stepEff : F.want;
    polys.forEach(function (pl) { pl.forEach(function (q) { var d = V.D(q[0], q[1]); if (d < back) back = d; if (d > reach) reach = d; }); });
    reach += 2 * SPOKE_TOOTH;
    if (V.back != null) back = V.back;
    for (var j = Math.floor(back / V.pitch); j * V.pitch <= reach; j++) {
      var d = (j + 0.5) * V.pitch, u = (d + behind) / step, off = (u - Math.round(u)) * step;
      if (Math.abs(off) < 0.08) d += off < 0 ? -0.08 - off : 0.08 - off;            /* (off a strip's border, as the rings) */
      if (V.back != null && d < V.back + 1) continue;
      clipLine(V.line(d, V.back != null ? 2 * Math.round(j * 5) : 0), polys).forEach(function (pc) { if (pathLength(pc.pts, false) > 1) out.push({ pts: pc.pts }); });
    }
    return out;
  }
  /** The veins and stems of F.leaf within polys, k layers over the wave in a cascade (0: laid whole) -> [{ pts }]. */
  /* THE RIBS OF A CASCADE GO INTO THE WALL (the owner, 2026-12-26: "the wall tie in's on the perimeter of the lilly pad fill, is somewhat happy
     and loose"): an end cut at the fill's border goes on, straight, till it is LEAF_INTO_MM past it - no further than three times that along a
     rib that meets the wall at a slant. */
  var LEAF_INTO_MM = 0.2;
  /* THE STRANDS' STARTS TIED AS IT GROWS (the owner, 2026-12-28, "focus fixing just this one edge": under a wave wall the ties stopped 1.1 mm
     short of the wall, and the fronts dragged each other into V-shaped pinches along one edge until the wall came after the whole sweep. With ties
     on, the fronts are all laid the same way, a tie bringing the nozzle back between them, and the pinched edge is where they START: turned
     180 degrees on the plate, "Pinch followed to the back"). On that side (both, where they are laid to and fro - two tied floors), if it is a straight edge: the first tied floor's ties run out to it, a
     wave wall and that floor's inner walls stop at its corners, and only its outer wall runs along it. A second tied floor is as before: it
     stands a layer higher, clear of the first one's wall */
  var OPEN_SIDE_MM = 0.03;
  /** A closed loop with its runs along the edges furthest towards each of `sides` cut out -> the open polylines left, corner to corner; null: no
   *  straight edge on any of them. */
  function openAtSides(ring, minRun, sides) {
    var p = ring.slice(), n = p.length;
    if (n > 1 && Math.hypot(p[0][0] - p[n - 1][0], p[0][1] - p[n - 1][1]) < 1e-6) { p.pop(); n--; }
    if (n < 3) return null;
    var on = p.map(function () { return false; }), any = false;
    sides.forEach(function (side) {
      var at = function (q) { return q[0] * side[0] + q[1] * side[1]; };
      var top = Math.max.apply(null, p.map(at)), mine = [], run = 0;
      p.forEach(function (a, i) {
        var b = p[(i + 1) % n];
        if (at(a) > top - OPEN_SIDE_MM && at(b) > top - OPEN_SIDE_MM) { mine.push(i); run += Math.hypot(b[0] - a[0], b[1] - a[1]); }
      });
      if (run >= minRun) { any = true; mine.forEach(function (i) { on[i] = true; }); }
    });
    if (!any) return null;
    var out = [], cur = null, first = on.indexOf(true);
    for (var k = 1; k <= n; k++) {
      var i = (first + k) % n;
      if (on[i]) { cur = null; continue; }
      if (!cur) out.push(cur = [p[i]]);
      cur.push(p[(i + 1) % n]);
    }
    return out;
  }

  function leafIntoWall(pts, polys, depth) {
    var into = depth > 0 ? depth : LEAF_INTO_MM;
    var end = function (p, q) {
      var L = Math.hypot(p[0] - q[0], p[1] - q[1]), ux = (p[0] - q[0]) / L, uy = (p[1] - q[1]) / L, s = 0;
      if (!(L > 1e-6) || polysDist(polys, p[0], p[1]) > 0.01) return null;
      while (s < 3 * into - 1e-9) { s += 0.02; if (polysDist(polys, p[0] + ux * s, p[1] + uy * s) >= into - 1e-6) break; }
      return [p[0] + ux * s, p[1] + uy * s];
    };
    var n = pts.length, a = end(pts[0], pts[1]), b = end(pts[n - 1], pts[n - 2]), r = pts.slice();
    if (a) r[0] = a;
    if (b) r[n - 1] = b;
    return r;
  }
  function waveLeafFill(polys, F, k, o) {
    var V = F.leaf, w = V.w, out = [], back = 0, reach = 0, step = F.stepEff > 0 ? F.stepEff : F.want, behind = F.behind(k, V), IN = 0.25;
    polys.forEach(function (pl) { pl.forEach(function (q) { var d = V.D(q[0], q[1]); if (d < back) back = d; if (d > reach) reach = d; }); });
    reach += LEAF.lag;
    if (V.back != null) back = V.back;
    /* A RIB AND ITS PIECE OF THE STEM ARE ONE STROKE (the owner, 2026-12-25: "every jump leaves a string pulled up along every rib and the main
       vein" - the ribs of the two sides and the stem were strokes of their own, the stem's 2 mm long: 2300 jumps in one 20 mm round's cascade).
       In along the rib on one side, back beside the stem to the start of its strip, out along the stem's middle to the strip's end, back beside
       it to the rib on the other side, and out along that. On a round wave the rib goes on into the next stem's: right round, one stroke. The
       strips are a rib apart (F.stepEff, where F.leaf is made), so each has its rib, and the stem's pieces meet end to end. */
    var stroke = function (d, lo, hi) {
      var y0 = V.yOf(d, 0), n = Math.max(12, Math.ceil(1.5 * V.side(y0))), t0 = y0 > 0 ? w / V.side(y0) : 0, pts = [], st, q;
      if (t0 >= 1) return pts;
      lo = Math.max(0, lo + IN); hi -= IN;
      var on = function (D, t, sd, k2) { pts.push(V.at(V.yOf(D, t), t, sd, k2)); };
      var along = function (a, b, t, sd, k2) { for (var m = 1, c = Math.max(1, Math.ceil(Math.abs(b - a))); m <= c; m++) on(a + (b - a) * m / c, t, sd, k2); };
      for (st = 0; st < V.stems; st++) {
        for (q = n; q >= 0; q--) if (q < n || !pts.length) on(d, t0 + (1 - t0) * q / n, -1, st);
        if (y0 > 0) {
          var a = d - lo > 0.1 ? lo : d, b = hi - d > 0.1 ? hi : d;
          if (a < d) along(d, a, t0, -1, st);
          on(a, 0, 1, st);
          if (b > a) along(a, b, 0, 1, st);
          on(b, t0, 1, st);
          if (b > d) along(b, d, t0, 1, st);
        }
        for (q = 1; q <= n; q++) on(d, t0 + (1 - t0) * q / n, 1, st);
      }
      return pts;
    };
    for (var j = Math.floor(back / V.pitch); j * V.pitch <= reach; j++) {
      var d = (j + 0.5) * V.pitch, lo = d - V.pitch / 2, hi = d + V.pitch / 2;
      if (k > 0) {
        var u = (d + behind) / step, off = (u - Math.round(u)) * step, s0, s1;
        if (Math.abs(off) < 0.08) d += off < 0 ? -0.08 - off : 0.08 - off;            /* (off a strip's border, as the rings) */
        s0 = (Math.ceil((d + behind) / step) - 1) * step - behind; s1 = s0 + step;
        if (lo < s0 || d - V.pitch < s0) lo = s0;
        if (hi > s1 || d + V.pitch > s1) hi = s1;
      }
      if (V.back != null && d < V.back + 1) continue;
      var line = stroke(d, lo, hi);
      if (line.length > 1) clipLine(line, polys).forEach(function (pc) { if (pathLength(pc.pts, false) > 1) out.push({ pts: k > 0 ? leafIntoWall(pc.pts, polys) : pc.pts }); });
    }
    return k > 0 ? out : nearestStrokes(out);
  }
  function waveSpokeFill(polys, F, sp, w, teeth) {
    var strokes = [], add = function (pts) { clipLine(pts, polys).forEach(function (pc) { if (pathLength(pc.pts, false) > 1) strokes.push({ pts: pc.pts }); }); };
    if (F.round) {
      var cx = F.round.x, cy = F.round.y, r0 = Math.max(1, F.round.r), far = 0, lean = teeth ? 0 : Math.tan(SPOKE_LEAN), longer = Math.cos(teeth ? Math.PI / 4 : SPOKE_LEAN);
      polys.forEach(function (pl) { pl.forEach(function (q) { far = Math.max(far, Math.hypot(q[0] - cx, q[1] - cy)); }); });
      var lvIn = 0, n0 = 4 * Math.max(1, Math.round(3 * Math.PI * r0 * longer / sp / 4));
      while (n0 / Math.pow(2, lvIn + 1) >= 4 && n0 / Math.pow(2, lvIn + 1) % 1 === 0 && r0 / Math.pow(2, lvIn + 1) > w) lvIn++;
      var n = n0 / Math.pow(2, lvIn), r = r0 / Math.pow(2, lvIn);
      /* a spoke from where it forks off to the rim: at each later fork it goes on as one of the two, to one side and the other by turns */
      var spoke = function (th, m, rs, from) {
        var pts = [], ang = th, rr = rs, mm = m, side = 1;
        /* leaving its parent `from` (an angle) over the first quarter of the fork's reach; begun a bead clear of it */
        var bend = from, r1 = rs, nHere = n * Math.pow(2, mm);
        while (rr <= far + 0.4) {
          var top = r * Math.pow(2, mm + 1);
          if (rr >= top - 1e-9) { mm++; bend = ang; r1 = top; ang += side * Math.PI / (nHere * 2); side = -side; nHere *= 2; continue; }
          var t = bend == null ? 1 : Math.min(1, (rr - r1) / (0.35 * r1)), e = t * t * (3 - 2 * t), a = bend == null ? ang : bend + (ang - bend) * e;
          if (!(from != null && mm === m && Math.abs(a - from) * rr * 2 < 1.1 * w)) { var A = a + lean * Math.log(rr / r0) + (teeth ? toothAt(rr - r0) * Math.min(1, rr / (2 * SPOKE_TOOTH)) / rr : 0); pts.push([cx + rr * Math.cos(A), cy + rr * Math.sin(A)]); }
          var nx2 = Math.min(rr + 0.5, top);
          if (teeth) { var cor = r0 + SPOKE_TOOTH * (Math.floor((rr - r0) / SPOKE_TOOTH + 1e-6) + 1); if (cor < nx2) nx2 = cor; }   /* (a point on every tooth's corner) */
          rr = nx2 > rr + 1e-6 ? nx2 : rr + 1e-3;
        }
        if (pts.length > 1) add(pts);
      };
      /* the angles of every spoke at a level, followed as `spoke` follows them, for its forks' other halves */
      var tips = [];
      for (var q = 0; q < n; q++) { var th0 = 2 * Math.PI * q / n; spoke(th0, 0, r, null); tips.push({ a: th0, side: 1 }); }
      for (var m = 1; r * Math.pow(2, m) < far; m++) {
        var next = [], half = Math.PI / (n * Math.pow(2, m - 1) * 2);
        tips.forEach(function (tp) {
          var other = tp.a - tp.side * half;
          spoke(other, m, r * Math.pow(2, m), tp.a);
          next.push({ a: tp.a + tp.side * half, side: -tp.side }, { a: other, side: 1 });
        });
        tips = next;
      }
    } else {
      var ca = Math.cos(F.a), sa = Math.sin(F.a), x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, S = SPOKE_S;
      polys.forEach(function (pl) { pl.forEach(function (p) { var X = p[0] * ca + p[1] * sa, Y = -p[0] * sa + p[1] * ca; x0 = Math.min(x0, X); x1 = Math.max(x1, X); y0 = Math.min(y0, Y); y1 = Math.max(y1, Y); }); });
      var k0 = 2 * Math.PI / S.wave, sx = sp * (1 + Math.pow(S.amp * k0, 2) / 4), nx = Math.ceil((x1 - x0 + 2 * S.amp) / 2 / sx), mid = F.mid != null ? F.mid : (x0 + x1) / 2;
      if (teeth) { sx = sp * Math.SQRT2; nx = Math.ceil((x1 - x0 + SPOKE_TOOTH) / 2 / sx) + 1; }
      for (var c = -nx; c <= nx; c++) {
        var ln = [];
        if (teeth) {
          for (var kt = Math.floor((y0 - F.ledgeY) / SPOKE_TOOTH); (kt - 1) * SPOKE_TOOTH + F.ledgeY <= y1; kt++) { var yt = F.ledgeY + kt * SPOKE_TOOTH, xt = mid + c * sx + (((kt % 2) + 2) % 2 ? 0.5 : -0.5) * SPOKE_TOOTH; ln.push([xt * ca - yt * sa, xt * sa + yt * ca]); }
          add(ln); continue;
        }
        for (var yy = y0; yy <= y1 + 0.5; yy += 0.5) { var xx = mid + c * sx + S.amp * Math.sin(k0 * (yy - F.ledgeY)); ln.push([xx * ca - yy * sa, xx * sa + yy * ca]); }
        add(ln);
      }
    }
    return nearestStrokes(strokes);
  }
  /**
   * A TIED FLOOR'S WALL BEFORE THE NEXT FLOOR'S RING BESIDE IT (the owner, 2026-12-24, a round with two floors tied, the replay's touches and
   * his print: "brush at rim and pillar confirmed ... fix the wall order"). A floor laid with the wave leaves its own outer wall - round the rim
   * and round the post - to be laid when its layer comes; by then the floor over it had its ring a bead away and a layer up, and the
   * nozzle's flat tip ran along it. Each such loop goes down whole just before the first higher ring within TIED_WALL_NEAR_MM of it.
   * Only where all that it lies on, and its own floor beside it, is down by then: along a straight lip, where every floor's lines
   * end at the side walls while the wave is still growing, the wall would have to be cut at every line - it stays as it was.
   */
  var TIED_WALL_NEAR_MM = 0.85;      /* half the nozzle's flat tip (about 1 mm across) and half a bead, and a little */
  function tiedWallsFirst(layers) {
    var sample = function (pa, f) {
      var pts = pa.closed ? pa.pts.concat([pa.pts[0]]) : pa.pts;
      for (var q = 1; q < pts.length; q++) for (var n = Math.max(1, Math.ceil(Math.hypot(pts[q][0] - pts[q - 1][0], pts[q][1] - pts[q - 1][1]) / 0.3)), m = 0; m <= n; m++) if (f(pts[q - 1][0] + (pts[q][0] - pts[q - 1][0]) * m / n, pts[q - 1][1] + (pts[q][1] - pts[q - 1][1]) * m / n)) return true;
      return false;
    };
    var nearTo = function (pa, all, r) {          /* -> is a path within TIED_WALL_NEAR_MM of this one (all: is the whole of it, within r) */
      var R = r || TIED_WALL_NEAR_MM, cells = {};
      sample(pa, function (x, y) { var k = Math.floor(x / R) + ',' + Math.floor(y / R); (cells[k] = cells[k] || []).push([x, y]); });
      return function (pb) {
        var hit = function (x, y) {
          var cx = Math.floor(x / R), cy = Math.floor(y / R);
          for (var i = -1; i <= 1; i++) for (var j = -1; j <= 1; j++) { var c = cells[(cx + i) + ',' + (cy + j)]; if (c) for (var e = 0; e < c.length; e++) if (Math.hypot(c[e][0] - x, c[e][1] - y) < R) return true; }
          return false;
        };
        return all ? !sample(pb, function (x, y) { return !hit(x, y); }) : sample(pb, hit);
      };
    };
    var within = function (loop, pa) { var inn = insideIndex([loop.pts]); return pa.pts.every(function (q) { return inn(q[0], q[1]); }); };
    layers.forEach(function (L, i) {
      if (!L.wave || !L.paths.some(function (pa) { return pa.wave && pa.waveLift > 0; })) return;
      if (L.paths.some(function (pa) { return pa.waveWall; })) return;      /* (the wave's own walls are still to go round its edge, a layer down) */
      var top = 0, stay = [];                      /* (stay: the last floor's walls that were not moved) */
      L.paths.forEach(function (pa) { if (pa.wave && pa.waveLift > top) top = pa.waveLift; });
      for (var k = 1; i + k < layers.length; k++) {
        var U = layers[i + k], lift = +(U.printZ - L.printZ).toFixed(5), stayed = [], posts = [];
        if (U.wave || lift > top + 1e-6) break;
        var moved = function (pa) { return Object.assign({}, pa, { waveLift: lift, waveBuild: true, noWipe: true, glide: false }); };
        /* the outer walls that are loops: one path, or pieces end to end (a wall that partly hangs is cut where its speed changes) */
        var loops = [], run = null;
        U.paths.forEach(function (pa) {
          var isWall = !pa.wave && !pa.zs && pa.pts && pa.pts.length > 1 && (pa.feature === 'Outer wall' || pa.feature === 'Overhang wall');
          if (!isWall) { run = null; return; }
          if (pa.closed) { run = null; if (pa.feature === 'Outer wall') loops.push({ parts: [pa], pts: pa.pts, closed: true }); return; }
          var a = pa.pts[0], b = pa.pts[pa.pts.length - 1], e = run && run.pts[run.pts.length - 1];
          if (run && Math.hypot(e[0] - a[0], e[1] - a[1]) < 0.02) { run.parts.push(pa); run.pts = run.pts.concat(pa.pts.slice(1)); }
          else run = { parts: [pa], pts: pa.pts.slice(), closed: true };
          if (Math.hypot(run.pts[0][0] - b[0], run.pts[0][1] - b[1]) < 0.02 && run.parts.some(function (q) { return q.feature === 'Outer wall'; })) { loops.push(run); run = null; }
        });
        /* THE SAME WALL ONCE (found on a 26 mm test disc, the same day; not on the owner's 30 and 60 mm rounds): what the ties leave at the rim is
           a ring one wall wide, and by a hair of rounding its outer edge and its inner edge each gave a wall, both down its middle */
        loops = loops.filter(function (lp, li) {
          for (var lo = 0; lo < loops.length; lo++) {
            var lq = loops[lo];
            if (lo === li || lq.gone || lq.parts.length > lp.parts.length || (lq.parts.length === lp.parts.length && lo > li) || !nearTo(lq, true, 0.35)(lp) || !nearTo(lp, true, 0.35)(lq)) continue;
            lp.gone = true;
            U.paths = U.paths.filter(function (pb) { return lp.parts.indexOf(pb) < 0; });
            return false;
          }
          return true;
        });
        if (lift > top - 1e-6) break;              /* (the highest tied floor has no ring over it) */
        loops.forEach(function (lp) {
          var near = nearTo(lp), at = -1;
          for (var q = 0; q < L.paths.length; q++) {
            var pb = L.paths[q];
            if (!pb.pts || !pb.pts.length) continue;
            var lb = pb.waveLift || 0;
            if (at < 0 ? pb.wave && lb > lift + 1e-6 && near(pb) : lb < lift + 1e-6 && near(pb)) { if (at < 0) at = q; else { at = -1; break; } }
          }
          if (at < 0 || stay.some(near)) { stayed.push(lp); return; }
          L.paths.splice.apply(L.paths, [at, 0].concat(lp.parts.map(moved)));
          U.paths = U.paths.filter(function (pb) { return lp.parts.indexOf(pb) < 0; });
          if (lift < top - U.h - 1e-6 && !L.paths.some(function (pb) { return pb.wave && Math.abs((pb.waveLift || 0) - lift) < 1e-6 && within(lp, pb); })) posts.push(lp);
        });
        /* (round the post, with another floor's loop to come over it: what this floor has inside its loop first, then the loop) */
        posts.forEach(function (lp) {
          var inside = U.paths.filter(function (pb) { return pb.pts && !pb.zs && within(lp, pb); });
          if (!inside.length) return;
          var at2 = L.paths.findIndex(function (pb) { return pb.pts === lp.parts[0].pts; });
          U.paths = U.paths.filter(function (pb) { return inside.indexOf(pb) < 0; });
          L.paths.splice.apply(L.paths, [at2, 0].concat(inside.map(moved)));
        });
        stay = stayed;
      }
    });
  }
  var WAVE_PHASE_STRIP_MM = 10;   /* a later phase's strips, about (waveBuildUp; 20 until 2026-12-26: the shelf between two phases long and thin) */
  var WAVE_BUILD_STEP_OVER_MM = 4;   /* two pieces of sparse infill in one strip no further apart: a step at the layer's height, nothing retracted */
  function waveBuildUp(layers, o) {
    var backMm = o.waveBuildBackMm > 0 ? o.waveBuildBackMm : 0.6, back = backMm;
    var maxK = o.waveBuildLayers > 0 ? Math.round(o.waveBuildLayers) : Infinity;
    var lead = o.waveBuildLeadMm > 0 ? o.waveBuildLeadMm : 0;
    /* THE BUILD IN PHASES (o.waveBuildPhase, NSO's wave_overhang_build_phase; the owner, 2026-12-25, with a sketch): the layers over the waves
       are built that many at a time, and the phases overlap - the next starts at the post while the last still grows out, as far behind it as
       the toolhead needs (waveBehind) - so the lip is deep at the post and thin at its tip. The first phase goes down with the wave, every
       Build step. Nothing waits on the later ones: their strips are about WAVE_PHASE_STRIP_MM long. Each layer's walls go down with its
       fill, strip by strip: laid after it, round a whole phase, the nozzle ran beside a stack as tall as the phase.
       0: no phases. */
    var phaseN = o.waveBuildPhase > 0 ? Math.max(1, Math.round(o.waveBuildPhase)) : 0;
    var distTo = polysDist;
    for (var i = 0; i < layers.length; i++) {
      var L = layers[i], B = L._waveBuild;
      if (!B) continue;
      delete L._waveBuild;
      var behindOf = waveBehind(o, B.ref);
      if (!B.zone.length || !B.below.length) continue;
      /* (a Hilbert layer built on it: the strips as wide as whole blocks of the curve, the nearest to the step asked for) */
      var step = B.ref && B.ref.stepEff > 0 ? B.ref.stepEff : o.waveBuildStepMm > 0 ? Math.max(0.2, o.waveBuildStepMm) : 2;
      var inZone = insideIndex(B.zone);
      var dOf = function (x, y) { return inZone(x, y) ? distTo(B.below, x, y) : -distTo(B.zone, x, y); };
      /* (a lily pad, or a sawtooth: the strips in its veins' shape - leafOf, sawOf - and each layer as much further behind as that shape is steep) */
      var leaf = B.ref && B.ref.leaf ? B.ref.leaf : null;
      if (leaf) dOf = leaf.D;
      back = backMm * (leaf ? leaf.steep : 1);
      var groups = {}, first = {}, later = {}, K = 0, pieces = 0;   /* (the first phase's strips, and all the later ones') */
      var big = Math.max(1, Math.round(WAVE_PHASE_STRIP_MM / step));
      /* WHAT STANDS BEHIND THE WAVES, IF IT IS LITTLE, IS BUILT WHOLE: a post a few mm deep - nothing of it left behind as a sloped ledge a
         millimetre wide, to be laid later a layer at a time (the owner, 2026-12-20: "I don't understand the logic of building half the ramp
         while the toolhead is already there"). The slope is for a part that goes on far behind the waves: there only what is within
         WAVE_BUILD_NEAR_MM is built with them. Little: nothing of the layers above further than WAVE_BUILD_ALL_MM from the waves. */
      var farBack = 0;
      for (var kf = 1; i + kf < layers.length && kf <= maxK; kf++) {
        var Uf = layers[i + kf];
        if (Uf.wave || Uf._waveBuild || Math.abs(Uf.h - L.h) > 1e-6) break;
        Uf.paths.forEach(function (pa) { if (pa.pts) pa.pts.forEach(function (q) { var d = dOf(q[0], q[1]); if (d < farBack) farBack = d; }); });
      }
      var allBack = -farBack <= WAVE_BUILD_ALL_MM, top = maxK;
      /* (phases: no higher than the gantry's rod clears; and over a part that goes on far behind the waves, one climb - the rest of the part is
         laid afterwards, beside what stands) */
      if (phaseN) {
        if (o.waveClearRodMm > 0) top = Math.min(top, Math.max(phaseN, Math.floor((o.waveClearRodMm - 3) / L.h)));
        if (!allBack) top = Math.min(top, o.waveMaxClimb > 0 ? Math.round(o.waveMaxClimb) : WAVE_BUILD_MAX_CLIMB);
      }
      for (var k = 1; i + k < layers.length && k <= top; k++) {
        var U = layers[i + k];
        if (U.wave || U._waveBuild || Math.abs(U.h - L.h) > 1e-6) break;
        var lift = +(U.printZ - L.printZ).toFixed(5), backEdge = allBack ? -Infinity : -WAVE_BUILD_NEAR_MM + k * back, kept = [], movedAny = false;
        var ph = phaseN ? Math.floor((k - 1) / phaseN) : 0, behind = behindOf(k, leaf), wide = ph ? big : 1;
        groups = ph ? later : first;
        var bandOf = function (d) { return d < backEdge ? -1 : Math.max(0, Math.ceil((d + behind) / (step * wide) - 1e-9)) * wide; };
        U.paths.forEach(function (pa, qi) {
          if (pa.zs || pa.iron || pa.wave || !pa.pts || pa.pts.length < 2) { kept.push(pa); return; }
          var pts = pa.closed ? pa.pts.concat([pa.pts[0]]) : pa.pts, runs = [], cur = null, cutUp = !ph && !leaf && !o.waveInfillAll && pa.feature === 'Sparse infill';
          for (var q = 1; q < pts.length; q++) {
            var A = pts[q - 1], Bp = pts[q], len = Math.hypot(Bp[0] - A[0], Bp[1] - A[1]);
            if (!(len > 1e-9)) continue;
            var n = Math.max(1, Math.ceil(len / WAVE_BUILD_SAMPLE_MM));
            for (var m = 0; m < n; m++) {
              var t0 = m / n, t1 = (m + 1) / n, tm = (t0 + t1) / 2;
              var b = bandOf(dOf(A[0] + (Bp[0] - A[0]) * tm, A[1] + (Bp[1] - A[1]) * tm));
              var P1 = m === n - 1 ? Bp : [A[0] + (Bp[0] - A[0]) * t1, A[1] + (Bp[1] - A[1]) * t1];
              if (cur && cur.band === b) { if (m > 0) cur.pts[cur.pts.length - 1] = P1; else cur.pts.push(P1); }   /* (a straight stretch stays two points) */
              else { cur = { band: b, pts: [m === 0 ? A : [A[0] + (Bp[0] - A[0]) * t0, A[1] + (Bp[1] - A[1]) * t0], P1] }; runs.push(cur); }
            }
          }
          if (!runs.length) { kept.push(pa); return; }
          /* NO CRUMBS (the owner's first print, 2026-12-20: "jumping around laying globs" - 1397 pieces of Hilbert under a millimetre, each its
             own travel): a run shorter than WAVE_BUILD_CRUMB_MM joins its neighbour along the line - the later strip's, so it is laid on
             what is there */
          var lenOf = function (r) { for (var q2 = 1, ln = 0; q2 < r.pts.length; q2++) ln += Math.hypot(r.pts[q2][0] - r.pts[q2 - 1][0], r.pts[q2][1] - r.pts[q2 - 1][1]); return ln; };
          /* (a later phase's loop: its cut-open ends are one piece first - a scrap beside its start belongs with what is across it) */
          if (ph && pa.closed && runs.length > 1 && runs[0].band === runs[runs.length - 1].band) { var tail0 = runs.pop(); runs[0].pts = tail0.pts.concat(runs[0].pts.slice(1)); }
          for (var merged = true; merged && runs.length > 1;) {
            merged = false;
            for (var ri = 0; ri < runs.length; ri++) {
              if (lenOf(runs[ri]) >= WAVE_BUILD_CRUMB_MM) continue;
              var pv = ri > 0 ? runs[ri - 1] : null, nx = ri + 1 < runs.length ? runs[ri + 1] : null;
              /* (a pattern cut at the strips: its scraps go with the earlier strip, on the layer below, which reaches further out - or stay in their
                 own. With the later one they were laid back beside what stands two layers higher: the nozzle 0.4 mm into it) */
              var into = pv && nx ? ((nx.band >= pv.band) === !(ph || cutUp) ? nx : pv) : (pv || nx);   /* (a later phase's strips are long: by the later one the layer above is down already - there the earlier) */
              if (cutUp && into && into.band > runs[ri].band) continue;
              if (!into || (into.band < 0) !== (runs[ri].band < 0)) continue;       /* (never across the built / not built line) */
              if (into === pv) pv.pts = pv.pts.concat(runs[ri].pts.slice(1)); else nx.pts = runs[ri].pts.concat(nx.pts.slice(1));
              runs.splice(ri, 1); merged = true; break;
            }
          }
          for (var rj = runs.length - 1; rj > 0; rj--) if (runs[rj].band === runs[rj - 1].band) { runs[rj - 1].pts = runs[rj - 1].pts.concat(runs[rj].pts.slice(1)); runs.splice(rj, 1); }
          if (runs.length === 1) {                                            /* whole, in one strip: as it is (a loop stays a loop) */
            if (runs[0].band < 0) { kept.push(pa); return; }
            (groups[runs[0].band] = groups[runs[0].band] || []).push({ k: k, q: qi, pa: Object.assign({}, pa, { waveLift: lift, waveBuild: true, waveLater: ph > 0, noWipe: true, glide: false }) });   /* (the strips lay it in another order: no gliding to it) */
            movedAny = true; pieces++;
            return;
          }
          if (pa.closed && runs[0].band === runs[runs.length - 1].band) {     /* a loop's cut-open ends are one piece */
            var tail = runs.pop();
            runs[0].pts = tail.pts.concat(runs[0].pts.slice(1));
          }
          runs.forEach(function (r) {
            for (var q2 = 1, ln = 0; q2 < r.pts.length; q2++) ln += Math.hypot(r.pts[q2][0] - r.pts[q2 - 1][0], r.pts[q2][1] - r.pts[q2 - 1][1]);
            if (!(ln > 0.05)) return;
            var piece = Object.assign({}, pa, { closed: false, pts: r.pts });
            delete piece.glide;
            if (r.band < 0) { kept.push(piece); return; }
            piece.waveLift = lift; piece.waveBuild = true; piece.waveLater = ph > 0; piece.noWipe = true;
            (groups[r.band] = groups[r.band] || []).push({ k: k, q: qi, pa: piece });
            movedAny = true; pieces++;
          });
        });
        U.paths = kept;
        if (movedAny) { K = k; U.waveBuilt = true; }
      }
      if (!K) continue;
      var stops = function (gs) { return { groups: gs, bands: Object.keys(gs).map(Number).sort(function (a, b2) { return a - b2; }), next: 0 }; };
      var Q1 = stops(first), Q2 = stops(later), bands = Q1.bands, next = 0;
      groups = first;
      /* (the later phases' strips that are due: after the first phase's at the same stop, which they lie on) */
      var emitLater = function (upTo) {
        if (!Q2.bands.length) return;
        groups = Q2.groups; bands = Q2.bands; Q1.next = next; next = Q2.next;
        emit0(Math.min(upTo, bands[bands.length - 1]));
        Q2.next = next; groups = Q1.groups; bands = Q1.bands; next = Q1.next;
      };
      var out = [], grown = -Infinity, here = null;
      /* (how far out a top surface line lies, if it runs along the strip - both ends as far out; Infinity for anything else) */
      var topD = new Map();
      var topAlong = function (pa) {
        if (topD.has(pa)) return topD.get(pa);
        var d = Infinity;
        if (!pa.closed && pa.feature === 'Top surface' && pa.pts.length >= 2) {
          var e0 = dOf(pa.pts[0][0], pa.pts[0][1]), e1 = dOf(pa.pts[pa.pts.length - 1][0], pa.pts[pa.pts.length - 1][1]);
          if (Math.abs(e0 - e1) < WAVE_BUILD_TOP_ROW_MM) d = (e0 + e1) / 2;
        }
        topD.set(pa, d);
        return d;
      };
      /* BACK TO THE WAVE WITH A CLEAN TIP (the owner watching, 2026-12-21: "the majority is coming down ... from top line to wave, then some of
         it rides the nozzle all the way up to the front edge along the new wave until it makes the turn. The turn squeezes it off"): the
         last line laid before the nozzle goes back down to the wave is wiped back along itself as it retracts - the strips' pieces are
         otherwise left with no wipe, the nozzle lifted straight off the hot top with its thread */
      var backTo = null;
      var emit = function (upTo, waveDone) {
        var before = out.length;
        backTo = upTo !== Infinity && !waveDone && here ? here : null;
        emit0(upTo);
        if (upTo !== Infinity) emitLater(upTo);
        var lastPk = out.length > before ? out[out.length - 1] : null;
        if (lastPk && upTo !== Infinity && !waveDone && !lastPk.closed && lastPk.pts.length >= 2) lastPk.wipeBack = true;
      };
      var emit0 = function (upTo) {
        while (next < bands.length && bands[next] <= upTo) {
          /* a climb: layer by layer up, each layer's pieces from the nearest end to the nozzle on to the nearest next - a strip laid along
             its length, not in the order the layer was sliced in ("lots of jumping when it steps up") */
          var grp = groups[bands[next++]], byK = {};
          /* WHAT IS LEFT WHEN THE WAVES ARE DONE, A LAYER AT A TIME: the last strips' pieces together, each layer across all of them before the
             next - not strip by strip, every layer of a strip 1.6 mm wide laid straight onto the last, ten deep in seconds (the owner's P1S
             30 mm lip, 2026-12-21: a line of pits across the top two thirds out and the top matte from there to the tip - where the strips
             laid after the last front begin, "all the heat gets trapped under"). Each layer's remainder lies on the one below's: laid first */
          if (upTo === Infinity) while (next < bands.length) grp = grp.concat(groups[bands[next++]]);
          grp.forEach(function (it) { (byK[it.k] = byK[it.k] || []).push(it.pa); });
          Object.keys(byK).map(Number).sort(function (a, b2) { return a - b2; }).forEach(function (kk) {
            var left = byK[kk], lastSparse = false;
            while (left.length) {
              /* THE WALL PIECES BESIDE THE NOZZLE FIRST, then the fill - which carries it across the lip to the wall pieces at the other
                 side edge: not the fill first and both edges' walls after it, a travel across the lip between them at every layer (the
                 owner's 30 mm lip, 2026-12-21: loose along the side edges - each little wall stroke between two retractions) */
              var wallNear = false;
              if (here) for (var mw = 0; mw < left.length && !wallNear; mw++) {
                if (left[mw].closed || !/wall/i.test(left[mw].feature || '')) continue;
                var pw = left[mw].pts;
                wallNear = Math.min(Math.hypot(pw[0][0] - here[0], pw[0][1] - here[1]), Math.hypot(pw[pw.length - 1][0] - here[0], pw[pw.length - 1][1] - here[1])) < WAVE_BUILD_WALL_NEAR_MM;
              }
              /* THE TOP'S LINES FROM THE BACK OUTWARD, each beside the last (the owner's 60 and 100 mm lips, 2026-12-21: a ridge along the
                 top at every strip, rows of pits on the P1S - each strip's four lines were laid from its outer edge back, nearest the nozzle
                 first, so the first lay with nothing beside it and the last was squeezed into a slot between its own strip and the one
                 before): of the top surface's lines that run along the strip, only the one nearest the ledge is next */
              var topMin = Infinity;
              if (!wallNear) for (var mt = 0; mt < left.length; mt++) { var dt = topAlong(left[mt]); if (dt < topMin) topMin = dt; }
              var bi = 0, rev = false, bd = Infinity;
              for (var m = 0; m < left.length; m++) {
                if (wallNear && (left[m].closed || !/wall/i.test(left[m].feature || ''))) continue;
                if (topMin < Infinity && !(topAlong(left[m]) < topMin + WAVE_BUILD_TOP_ROW_MM)) continue;
                var pp = left[m].pts, a0 = pp[0], a1 = pp[pp.length - 1];
                var d0 = here ? Math.hypot(a0[0] - here[0], a0[1] - here[1]) : 0, d1 = here && !left[m].closed ? Math.hypot(a1[0] - here[0], a1[1] - here[1]) : Infinity;
                /* (a WALL running out along the lip is laid OUTWARD, from the end of the last strip's piece - never begun at its far end, over
                   nothing: the owner's print, 2026-12-20, a bead at every start along the lip's side edges. A later phase's lies on whole layers:
                   out along one wall, back along the next) */
                if (!left[m].closed && !left[m].waveLater && /wall/i.test(left[m].feature || '')) {
                  var e0 = dOf(a0[0], a0[1]), e1 = dOf(a1[0], a1[1]);
                  if (e1 > e0 + 0.3) d1 = Infinity; else if (e0 > e1 + 0.3) d0 = Infinity;
                }
                if (d0 < bd) { bd = d0; bi = m; rev = false; }
                if (d1 < bd) { bd = d1; bi = m; rev = true; }
              }
              /* ...AND THE LAST OF THEM ENDS ON THE SIDE THE WAVE GOES ON FROM: each line the other way to the one before, counted back from the
                 last - so the way back down to the wave is the few mm to the tip, not a travel across the whole lip with the filament
                 drawn back (the owner's 30 mm wide lip, 2026-12-21: 17 returns of 18 from the far side, 29 mm) */
              if (backTo && topMin < Infinity) {
                var nTop = 0; for (var mn = 0; mn < left.length; mn++) if (topAlong(left[mn]) < Infinity) nTop++;
                var pe = left[bi].pts, endA = pe[pe.length - 1], endB = pe[0];
                var nearA = Math.hypot(endA[0] - backTo[0], endA[1] - backTo[1]) <= Math.hypot(endB[0] - backTo[0], endB[1] - backTo[1]);
                rev = (nTop % 2 === 1) !== nearA;     /* (an odd number left, this one included: this line ends at the wave's side) */
              }
              var pk = left.splice(bi, 1)[0];
              if (rev) pk.pts.reverse();
              /* (a sparse pattern cut at the strip: from one piece to the next beside it a bare step) */
              if (!o.waveInfillAll && !leaf && lastSparse && pk.feature === 'Sparse infill' && !pk.closed && here && Math.hypot(pk.pts[0][0] - here[0], pk.pts[0][1] - here[1]) <= WAVE_BUILD_STEP_OVER_MM) pk.glide = true;
              lastSparse = pk.feature === 'Sparse infill' && !pk.closed;
              here = pk.closed ? pk.pts[0] : pk.pts[pk.pts.length - 1];
              out.push(pk);
            }
          });
        }
      };
      /* HOW FAR THE WAVE HAS GROWN IS ITS NEAREST POINT, AND NO FRONT STILL TO COME NEARER (a corner or a round band, 2026-12-21: a front
         round an outside corner is 1.4 times as far out at the corner as along the sides - by its furthest point every strip was "grown
         past" with the sides 6 mm short, the strips laid on air and the last fronts driven through them): each front's least distance out,
         and after each the least of all that follow */
      /* NOTHING OF THE WAVE'S OWN LAYER IS LEFT FOR AFTER THE CASCADE (the owner's round band, 2026-12-24, lightning infill: the pin's two
         infill lines at the wave's height came last in the layer's list - lightning is worked out after everything else - so they were
         laid once the cascade stood 1.4 mm over them, the nozzle driven down into it): what is not wave and comes after the first front
         is laid before it, with the rest of the layer */
      var firstFront = -1;
      for (var pf = 0; pf < L.paths.length && firstFront < 0; pf++) if (L.paths[pf].wave && !(L.paths[pf].waveLift > 0) && L.paths[pf].pts) firstFront = pf;
      if (firstFront >= 0) {
        var lateOwn = [], restOwn = [];
        L.paths.slice(firstFront).forEach(function (pa) { (pa.wave || pa.waveLift > 0 || pa.waveBuild ? restOwn : lateOwn).push(pa); });
        if (lateOwn.length) L.paths = L.paths.slice(0, firstFront).concat(lateOwn, restOwn);
      }
      var frontMin = [], sufMin = [], fi = 0;
      L.paths.forEach(function (pa) {
        if (!(pa.wave && !(pa.waveLift > 0)) || pa.waveWall || !pa.pts) return;     /* (the wave's own walls are no front: laid when it is whole) */
        var pts = pa.closed ? pa.pts.concat([pa.pts[0]]) : pa.pts, dm = Infinity;
        for (var q = 0; q < pts.length; q++) {
          var n = q ? Math.max(1, Math.ceil(Math.hypot(pts[q][0] - pts[q - 1][0], pts[q][1] - pts[q - 1][1]))) : 1;
          for (var m = 1; m <= n; m++) { var t = q ? m / n : 1, A = q ? pts[q - 1] : pts[0]; var d = dOf(A[0] + (pts[q][0] - A[0]) * t, A[1] + (pts[q][1] - A[1]) * t); if (d < dm) dm = d; }
        }
        frontMin.push(dm);
      });
      for (var fs = frontMin.length - 1, run = Infinity; fs >= 0; fs--) { run = Math.min(run, frontMin[fs]); sufMin[fs] = run; }
      var frontEndAt = null;
      L.paths.forEach(function (pa) {
        var front = pa.wave && !(pa.waveLift > 0) && !pa.waveWall && !!pa.pts;
        /* NEVER PART WAY ALONG A LINE (the owner's print, 2026-12-29: a row of blobs 2 mm in from the edge): a front slowed at its turns is
           several pieces end to end, and a climb between them left the line half laid, the nozzle back at that spot with a blob of primed
           filament */
        var goesOn = front && !!frontEndAt && Math.hypot(pa.pts[0][0] - frontEndAt[0], pa.pts[0][1] - frontEndAt[1]) < 0.01;
        if (front) frontEndAt = pa.pts[pa.pts.length - 1];
        /* before the next front: the strips the wave has grown past - by waveBuildLeadMm more, its head start (the owner, 2026-12-20: "the wave
           doesn't need immediate trailing to fly straight and flat") */
        if (front && !goesOn && grown > -Infinity) emit(Math.floor((Math.min(grown, sufMin[fi]) - lead + 1e-6) / step));
        out.push(pa);
        if (pa.pts && pa.pts.length) here = pa.closed ? pa.pts[0] : pa.pts[pa.pts.length - 1];
        if (front) { if (frontMin[fi] > grown) grown = frontMin[fi]; fi++; }
      });
      /* A FULL HEAD START - THE WHOLE WAVE FIRST, THEN THE SAME STEPPED BUILD (the owner, 2026-12-22: "giving the wave a full head start, but
         also using the stepped technique after to build out to the tip ... it starts laying hilbert right in the middle of the wave, first
         thing ... operate the same way it builds with build as it goes, but with a delayed start"): a head start so long that no strip was
         laid while the wave grew - the strips the wave has grown past are then laid as they would have been, one at a time from the post
         out, each climbed through its layers; only what lies past them is left to be laid a layer at a time. (A shorter head start, some
         strips laid with the wave: its last strips stay a layer at a time - the P1S's pits, above) */
      var delayed = lead > 0 && next === 0 && grown > -Infinity;
      if (delayed) for (var sd = 0, sdN = Math.floor((grown + 1e-6) / step); sd <= sdN; sd++) emit(sd, true);
      /* (a lily pad's last strips - the V past the last front, deep at the stem - one at a time from the post out, not a layer at a time) */
      if (leaf && bands.length) while (next < bands.length) emit(bands[next], true);
      emit(Infinity);
      emitLater(Infinity);          /* (then the later phases run on out to the tip, strip by strip) */
      L.paths = out;
      L.wave.built = { layers: K, pieces: pieces, steps: bands.length, stepMm: step, backMm: back, leadMm: lead, delayed: delayed, phase: phaseN, laterStrips: Q2.bands.length };
    }
  }

  /** The wave paths of a zone: the fronts, nearest first and each from where the last ended, then the zone's outline. */
  function wavePaths(g, zone, regionFull, below, w, h, o, cap) {
    /* ONE SIDE, ZONE BY ZONE (the owner, 2026-12-07: "verify that every wave option ... grows from one side"): a layer's air in pieces apart
       - two shelves off two columns, an overhang and a bridge - each grows from the biggest island holding it, and only into its own room;
       pieces held by the same island grow together (one cap over it, laid once) */
    if (o.waveOneSide && !o._waveGroup) {
      var zps = g.parts(zone);
      if (zps.length > 1) {
        var isl = g.polys(below).filter(function (pl) { return signedArea(pl) > 0; });
        var touchOf = function (zc) {
          var best = -1, ba = 0;
          isl.forEach(function (pl, k) { var a = signedArea(pl); if (a > ba && !g.isEmpty(g.inter(g.offset(g.of([pl], 'Positive'), w), zc))) { ba = a; best = k; } });
          return best;
        };
        var groups = {}, order = [];
        zps.forEach(function (zc) { var k = touchOf(zc); if (!groups[k]) { groups[k] = []; order.push(k); } groups[k].push(zc); });
        if (order.length > 1) {
          var capLeft = cap ? g.parts(cap) : [], o1 = Object.assign({}, o, { _waveGroup: true }), res = { paths: [], fronts: 0, angle: null, tied: null };
          order.forEach(function (k) {
            var zg = g.unionAll(groups[k]), mine = [];
            capLeft = capLeft.filter(function (pc) { if (!g.isEmpty(g.inter(g.offset(pc, w), zg))) { mine.push(pc); return false; } return true; });
            var r = wavePaths(g, zg, regionFull, below, w, h, o1, mine.length ? g.unionAll(mine) : null);
            res.paths = res.paths.concat(r.paths); res.fronts += r.fronts || 0;
            if (res.angle == null && r.angle != null) res.angle = r.angle;
            if (r.tied) res.tied = res.tied ? res.tied.map(function (t, j) { return r.tied[j] ? g.union(t, r.tied[j]) : t; }).concat(r.tied.slice(res.tied.length)) : r.tied;
          });
          return res;
        }
      }
    }
    var sp = o.waveSpacingMm > 0 ? o.waveSpacingMm : spacingOf(w, h), /* WALLS ROUND THE WAVE ITSELF, laid last (o.waveWallLoops, NSO's wave_overhang_wall_loops; 0: none; at their own speed, o.waveWallSpeedMm,
           wave_overhang_wall_speed; 0: the wave's; the owner, 2026-12-27: "printing a wave, with a super slow wall at the end", then "a number
           of walls option"). A wave spacing apart, the innermost first, OVER THE STRANDS' ENDS, and each next one beside the last, the outer
           wall at the edge. The ends run on under the innermost, WAVE_WALL_OVER past its middle: stopped a quarter wall under its edge, as a
           floor's are, they missed it (the owner's two prints, 2026-12-27: "Both walls are completely missing the wave" - 0.3 mm of clear gap
           in the photos; a strand hung in the air ends some 0.17 mm short of its path). With one wall they stop at its middle, their round ends at
           its face. ONE END LINE, on the post and over the air alike (the owner, 2026-12-28: "the wave itself jumps out beyond where the pillar
           edge is"): on the post they stopped 0.33 mm further in, and stepped out at the ledge. The last front lies close beside the wall at the tip. With something
           standing on the wave (a cascade begun before the wave is whole) there is no way back down to its edge: none (o._waveWallOff) */
        wallN = o._waveWallOff ? 0 : Math.max(0, Math.round(o.waveWallLoops || 0)), wallSp = sp,
        roomIn = function (n) { return g.inter(cap ? g.union(zone, cap) : zone, g.offset(regionFull, n ? -(w / 2 + (n - 1) * wallSp + WAVE_WALL_GAP) : -w / 2)); },
        room = roomIn(wallN);
    while (wallN && g.isEmpty(room)) room = roomIn(--wallN);     /* (no more of them than the shelf has room for) */
    var endRun = WAVE_WALL_GAP + (wallN > 1 ? WAVE_WALL_OVER : 0);     /* how far past the room's border every strand's end runs, under the wall */
    if (g.isEmpty(room)) return { paths: [], fronts: 0 };
    var roomPolys = g.polys(room), out = [], here = null, fronts = 0;
    var ringsOf = function (cs) { return g.polys(cs).map(function (pl) { return pl.concat([pl[0]]); }); };
    var lay = function (pieces, area, speed, lift) {
      pieces = pieces.filter(function (pc) { return pc.pts.length > 1; });
      while (pieces.length) {
        var bi = 0, rev = false, bd = Infinity;
        pieces.forEach(function (pc, k) {
          var a = pc.pts[0], b = pc.pts[pc.pts.length - 1];
          var da = here ? Math.hypot(a[0] - here[0], a[1] - here[1]) : 0, db = here ? Math.hypot(b[0] - here[0], b[1] - here[1]) : 1;
          if (da < bd) { bd = da; bi = k; rev = false; }
          if (db < bd) { bd = db; bi = k; rev = true; }
        });
        var pick = pieces.splice(bi, 1)[0], pts = pick.pts.slice(), aPc = pick.area !== undefined ? pick.area : area;   /* (a piece's own fill: a front's held stretch) */
        if (rev) pts.reverse();
        /* the strand's own flow, speed and fan ride on the path for the planner (path.wave) */
        var v = speed > 0 ? speed : o.waveSpeedMm > 0 ? o.waveSpeedMm : null;
        var strand = function (p2, v2) {
          var pa = { feature: 'Overhang wall', width: w, closed: false, pts: p2, wave: true, waveArea: aPc > 0 ? aPc : o.waveFlowMm3 > 0 ? o.waveFlowMm3 : null,
                     waveSpeed: v2, waveFan: o.waveFanPct >= 0 ? o.waveFanPct : null };
          if (lift > 0) pa.waveLift = lift;
          if (pick.plain) pa.waveWall = true;
          if (o.waveAccel > 0) pa.waveAccel = o.waveAccel;          /* the part's own wave acceleration, for the planner's M204 */
          if (coasting) { pa.waveArea = WAVE_COAST_AREA_MM2; pa.waveCoast = true; }
          out.push(pa);
        };
        /* COAST AT THE TURNS (o.waveCoastMm; NSO's wave_overhang_coast): a front's last few tenths laid with next to nothing fed - the pressure
           in the nozzle runs out into the line's end. At full flow to the edge, a dead stop and the turn back, it pushed a pile out at the
           corner that the next front squeezed up (the owner watching, 2026-12-21: "squished up as the wave came to make the turn. Not from
           above") */
        var coasting = false, Lc = o.waveCoastMm > 0 && !(lift > 0) && !pick.plain ? o.waveCoastMm : 0;
        if (Lc && pathLenW(pts) > 4 * Lc + w) {
          var cc = cutAlong(pts, pathLenW(pts) - Lc), tailPts = cc.after;
          pts = cc.before;
          var endC = tailPts[tailPts.length - 1];
        } else Lc = 0;
        /* SLOW AT THE TURNS (o.waveTurnMm at o.waveTurnSpeedMm; NSO's wave_overhang_turn_length / _turn_speed): a strand's first and last
           few mm laid slow, its middle at its own speed. The owner's speed test (2026-12-07): the band bonds fine at 6-8 mm/s, but its corners
           drooped and it bounced as it sped up - each strand's end, where the head turns back for the next, still soft when the next is
           pressed to it. "Let these things fly" between the turns */
        var Lt = o.waveTurnMm > 0 && o.waveTurnSpeedMm > 0 && v > o.waveTurnSpeedMm && !pick.plain ? o.waveTurnMm : 0, Ls = Lt ? pathLenW(pts) : 0;
        if (Lt && Ls > 2 * Lt + w) {
          var a1 = cutAlong(pts, Lt), a2 = cutAlong(a1.after, Ls - 2 * Lt);
          strand(a1.before, o.waveTurnSpeedMm); strand(a2.before, v); strand(a2.after, o.waveTurnSpeedMm);
        } else strand(pts, Lt ? o.waveTurnSpeedMm : v);
        if (Lc) { coasting = true; strand(tailPts, Lt ? o.waveTurnSpeedMm : v); coasting = false; pts = pts.concat([endC]); }
        here = pts[pts.length - 1];
      }
    };
    /* the fronts, gathered first: the cap is laid before them and takes their direction */
    /* WAVE FROM ONE SIDE (o.waveOneSide, NSO's wave_overhang_one_side): the fronts grow from the biggest held island alone - a band started
       on one column and carried across the gap onto another, rather than grown from both and welded mid-air (the owner, 2026-12-05: test the
       weld cautiously, and the one-sided span too). The other islands' caps are laid after the fronts reach them, carried on across them.
       Always, since 2026-12-07 (the owner: "Waves from one side is the only valid option" - band_join_16 grown from both posts tore into
       strings where they met; band_span_16 from one side crossed flat): off only for a file that says wave_overhang_one_side = 0 */
    var src = below, srcPoly = null, srcBehind = null;
    if (o.waveOneSide) {
      /* (the biggest island that touches this air: an island across the plate holds none of it) */
      var touchZ = function (pl) { return !g.isEmpty(g.inter(g.offset(g.of([pl], 'Positive'), w), zone)); };
      g.polys(below).forEach(function (pl) { var a = signedArea(pl); if (a > 0 && (!srcPoly || a > signedArea(srcPoly)) && touchZ(pl)) srcPoly = pl; });
      if (!srcPoly) g.polys(below).forEach(function (pl) { var a = signedArea(pl); if (a > 0 && (!srcPoly || a > signedArea(srcPoly))) srcPoly = pl; });
      if (srcPoly) src = g.of([srcPoly], 'Positive');
      /* ...and from ONE SIDE OF IT: air held by the same island on facing sides - a box's lid, a slot held on three sides - grown from all of
         them meets itself mid-air (the 16 mm join's tear). Its longest held edge is the side it starts from: the island cut to what lies
         behind that edge's line, the fronts sweep across from there and land on the far side (the owner, 2026-12-07: "cover the gaps") */
      if (srcPoly) {
        var held = [], belowPl = g.polys(below);      /* (every edge below: a lid's hole is its island's inner ring) */
        g.polys(zone).forEach(function (pl) {
          if (signedArea(pl) <= 0) return;
          for (var e = 0; e < pl.length; e++) {
            var ea = pl[e], eb = pl[(e + 1) % pl.length], el = Math.hypot(eb[0] - ea[0], eb[1] - ea[1]);
            if (el < 2 * w) continue;
            var mid = [(ea[0] + eb[0]) / 2, (ea[1] + eb[1]) / 2], dmin = Infinity;
            belowPl.forEach(function (bp) { for (var f = 0; f < bp.length; f++) dmin = Math.min(dmin, ptSeg(mid, bp[f], bp[(f + 1) % bp.length])); });
            if (dmin < w) held.push({ a: ea, b: eb, len: el, n: [-(eb[1] - ea[1]) / el, (eb[0] - ea[0]) / el] });
          }
        });
        if (held.length > 1) {
          var st = held.reduce(function (m, e) { return e.len > m.len ? e : m; });
          if (held.some(function (e) { return e.n[0] * st.n[0] + e.n[1] * st.n[1] < -0.7; })) {
            var B = 1e4, tx = (st.b[0] - st.a[0]) / st.len, ty = (st.b[1] - st.a[1]) / st.len, nx = st.n[0], ny = st.n[1], ax = st.a[0] + nx * 0.01, ay = st.a[1] + ny * 0.01;
            var behind = g.of([[[ax - tx * B, ay - ty * B], [ax - tx * B - nx * B, ay - ty * B - ny * B], [ax + tx * B - nx * B, ay + ty * B - ny * B], [ax + tx * B, ay + ty * B]]], 'NonZero');
            var cut = g.inter(src, behind);
            if (!g.isEmpty(cut)) { src = cut; srcBehind = behind; }
          }
        }
      }
    }
    /* (walls round it: the fronts a hair closer, so that the last lies on the room's far edge, not up to half a spacing short of the wall) */
    if (wallN) {
      var d0 = WAVE_FIRST * w, dLo = d0, dHi = d0 + sp, covers = function (d) { return g.isEmpty(g.offset(g.diff(room, g.offset(src, d)), -0.02)); };   /* (a sliver under 0.04 mm is none: a round edge's facets) */
      while (!covers(dHi) && dHi < WAVE_MAX_FRONTS * sp) { dLo = dHi; dHi = d0 + 2 * (dHi - d0); }
      for (var bs = 0; bs < 24 && dHi - dLo > 1e-3; bs++) { var dM = (dLo + dHi) / 2; if (covers(dM)) dHi = dM; else dLo = dM; }
      var dEnd = dLo - 0.03, nSp = Math.ceil((dEnd - d0) / sp - 1e-6);
      if (nSp >= 1) sp = (dEnd - d0) / nSp;
    }
    var frontPieces = [], frontD = [];
    for (var k = 0; k < WAVE_MAX_FRONTS; k++) {
      var d = WAVE_FIRST * w + k * sp, grown = g.offset(src, d);
      var pieces = [];
      ringsOf(grown).forEach(function (r) { pieces = pieces.concat(clipLine(r, roomPolys)); });
      /* WHERE TWO BANDS MEET mid-air (fronts grown from two posts): their last fronts can land on the same line - one strand laid twice, the
         band_join_8 weld 0.006 mm apart. A piece within half a spacing of another of the same front is the same strand: laid once */
      var mids = pieces.map(function (pc) { return midAlong(pc.pts); });     /* (halfway along it: a two-point piece's middle, not its end) */
      pieces = pieces.filter(function (pc, i) {
        for (var j = 0; j < i; j++) {
          var o2 = pieces[j];
          if (!o2) continue;
          for (var e = 1; e < o2.pts.length; e++) if (ptSeg(mids[i], o2.pts[e - 1], o2.pts[e]) < sp / 2) { pieces[i] = null; return false; }
        }
        return true;
      });
      /* (under the walls round the wave: every end at the room's border run on; a closed ring has none) */
      if (wallN) pieces.forEach(function (pc) { var pa0 = pc.pts[0], paN = pc.pts[pc.pts.length - 1]; if (Math.hypot(pa0[0] - paN[0], pa0[1] - paN[1]) > 1e-6) pc.pts = leafIntoWall(pc.pts, roomPolys, endRun); });
      if (pieces.length) { frontPieces.push(pieces); frontD.push(d); }
      if (g.isEmpty(g.diff(room, g.offset(src, d + sp / 2)))) break;
    }
    /* THE CAP (WAVE CAP), laid first. Where the first front is one straight line (a post with a straight edge), the cap is the same strands
       carried back over the post: straight lines parallel to it, one spacing apart, from the post's back edge up to it - one band laid
       strand beside strand across the post and straight on out over the air, the joint no different from any other two strands (the owner,
       2026-12-04: "if it can fly over nothing, it can perform the very same over something to begin with"). A curved first front (a round
       post): rings in the held part, innermost first, out to its edge. */
    /* ON THE POST the cap's strands are laid into a layer's gap - one spacing wide, a layer high - and filled to just that: a wave's own flow
       (0.15 mm^3 a mm, the round strand that hangs) is twice what fits there, and the owner's thin-model cap (2026-12-04) came out lumpy, the
       excess squeezed up beside every strand and plowed by the next. Speed and fan stay the wave's, one rhythm from the back edge to the tip */
    var capArea = sp * h;
    var deferred = null, capIsland = null;
    /* (the tie's levels: see EVERY FLOOR TIED AS IT GROWS below) */
    var tieLevels = o.waveTie ? (o._tieAbove && o._tieAbove.length ? o._tieAbove : [null]) : [];
    /* THE FLOORS' PERIMETER (o.waveOutline with the tie; the owner, 2026-12-19: "Doesn't the perimeter go on last once the floor is
       complete?"): each tied floor stops a wall short of its layer's edge, and that layer lays its own outer wall round it when it prints,
       after the sweep - the strand ends boxed in, laid on a sheet already tied together. (Not the wave layer's outline: traced after the
       sweep it would run the nozzle into the ends of the floors over it) */
    var tieRim = o.waveOutline !== false && tieLevels.length && tieLevels[0] ? w : 0;
    /* WALLS ROUND THE WAVE UNDER A TIED FLOOR (the owner, 2026-12-28: "a tie as it grows option to work with wave/floor walls last ... a single
       wave band with a wall, or two wave bands with walls"): when the sweep is done the nozzle comes back down and goes round the wave's edge,
       beside the floors a layer up. So they stop clear of it - TIED_WALL_NEAR_MM from the innermost wave wall to their lines' ends - and each
       floor's own layer fills the strip left with as many walls as it holds, the outer one last. A second tied floor stops as far in from the
       first one's innermost wall, for the same reason, and so on up: 3 walls, 5, 7 with one round the wave */
    var rimWalls = [], tieRims = tieLevels.map(function () { return tieRim; });
    if (wallN && tieLevels.length && tieLevels[0]) {
      var rimSp = spacingOf(w, h), rimAt = w / 2 + (wallN - 1) * wallSp;      /* (the innermost wall of the layer below, in from the edge) */
      tieRims = tieLevels.map(function () {
        var rimK = Math.max(1, Math.ceil((rimAt + TIED_WALL_NEAR_MM - (1.5 - TIE_RIM_OVERLAP) * w) / rimSp - 1e-6));
        rimWalls.push(rimK + 1); rimAt = w / 2 + rimK * rimSp;
        return w + rimK * rimSp;
      });
      tieRim = tieRims[0];
    }
    /* ...the floor's lines reach a quarter wall under it (the owner, 2026-12-19: "The perimeter also seemed to fall off in a few areas"): laid
       last, the wall overlaps their ends and is bonded to the floor, not set beside it (a wall's width less its overlap) */
    var tieIn = function (j) { return tieRims[j] ? w / 2 + tieRims[j] - TIE_RIM_OVERLAP * w : w / 2; };
    var tieRoom = tieLevels.map(function (reg, j) { return reg ? g.polys(g.inter(room, g.offset(reg, -tieIn(j)))) : roomPolys; });
    /* ONE SWEEP FROM THE BACK EDGE (the owner, 2026-12-18: "It's starting off with a gap at the back edge of the pillar. And now it's leaving
       another one ... Then dropping back to draw some infill, like it's no problem"): where the post's cap and the fronts are all straight and
       parallel - one band off one straight edge - the wave layer is one run of strands from the post's back edge to the tip, and the floors are
       tied over ALL of it, the post's top too: each strand laid on the wave layer (cap or front) is a row, and after each row the nozzle climbs,
       a floor a level, WAVE_TIE_LAG rows further back each. Every floor is one sheet from the back edge to the tip, laid in the same sweep - no
       joint where the post's own floor would meet the band's, nothing drawn on the post afterwards (the layers above leave the whole of it) */
    var tieA = null;
    if (tieLevels.length && frontPieces.length) {
      var tOk = true;
      frontPieces.forEach(function (pcs) { pcs.forEach(function (pc) {
        var P0 = pc.pts[0], P1 = pc.pts[pc.pts.length - 1], Lf = Math.hypot(P1[0] - P0[0], P1[1] - P0[1]);
        if (Lf < 1e-6) return;
        if (pc.pts.some(function (q) { return Math.abs((q[0] - P0[0]) * (P1[1] - P0[1]) - (q[1] - P0[1]) * (P1[0] - P0[0])) / Lf > 0.05; })) { tOk = false; return; }
        var a = Math.atan2(P1[1] - P0[1], P1[0] - P0[0]);
        if (tieA == null) tieA = a; else if (Math.abs(Math.sin(a - tieA)) > 0.02) tOk = false;
      }); });
      if (!tOk) tieA = null;
    }
    var tcs = Math.cos(tieA || 0), tsn = Math.sin(tieA || 0), tieYs = [];
    var yRot = function (q) { return -q[0] * tsn + q[1] * tcs; };
    var tieV = function (j, v) { var s = o._tieSpeeds && o._tieSpeeds[j - 1]; return s > 0 ? s : v; };   /* (a tied floor's own speed, from the list) */
    var tieLine = function (yT, j, v, area) {
      if (!tieRoom[j - 1] || !tieRoom[j - 1].length) return;
      v = tieV(j, v);
      var a = [-1e4 * tcs - yT * tsn, -1e4 * tsn + yT * tcs], b = [1e4 * tcs - yT * tsn, 1e4 * tsn + yT * tcs];
      var tp = clipLine([a, b], tieRoom[j - 1]).filter(function (pc) { return pathLenW(pc.pts) > w; });
      if (tp.length) lay(tp, area || capArea, v, h * j);
    };
    /* (odd levels over the joints of the rows under them, even ones over the rows: bricks; the first row's odd bead fills half a gap only) */
    var tieRow = function (r, j, v) {
      if (j % 2 && r === 0) tieLine(tieYs[0], j, v, capArea / 2);
      else tieLine(j % 2 ? (tieYs[r - 1] + tieYs[r]) / 2 : tieYs[r], j, v);
    };
    var rowDone = function (y, v) {
      tieYs.push(y);
      for (var j = 1; j <= tieLevels.length; j++) { var rr = tieYs.length - 1 - tieLag(j); if (rr >= 0) tieRow(rr, j, v); }
    };
    if (cap) {
      /* EACH POST ITS OWN CAP (2026-12-05: two posts, a band across - the first front two pieces, one off each post's edge): every island of
         the cap is matched to the first-front piece nearest it, and capped from that piece - straight strands phased to it if it is one straight
         line, rings if not. One island and one straight piece is the single straight-edged post, as before */
      var f0 = frontPieces.length ? frontPieces[0] : [];
      var straightOf = function (pc) {
        if (!pc || pc.pts.length < 2) return null;
        var P0 = pc.pts[0], P1 = pc.pts[pc.pts.length - 1], Lf = Math.hypot(P1[0] - P0[0], P1[1] - P0[1]);
        if (Lf < 1e-6 || pc.pts.some(function (q) { return Math.abs((q[0] - P0[0]) * (P1[1] - P0[1]) - (q[1] - P0[1]) * (P1[0] - P0[0])) / Lf > 0.05; })) return null;
        return Math.atan2(P1[1] - P0[1], P1[0] - P0[0]);
      };
      var islands = g.polys(g.inter(cap, room)).filter(function (pl) { return signedArea(pl) > 0; });
      var holesOf = g.polys(g.inter(cap, room)).filter(function (pl) { return signedArea(pl) <= 0; });
      var srcIn = srcPoly ? insideIndex([srcPoly]) : null;
      deferred = [];
      capIsland = function (isl, fr, nearFirst) {
        var iIn = insideIndex([isl]), near = [];
        fr.forEach(function (pc) {
          var dmin = Infinity;
          pc.pts.forEach(function (q) {
            var d = Infinity;
            for (var e = 0; e < isl.length; e++) { var A = isl[e], Bq = isl[(e + 1) % isl.length]; d = Math.min(d, ptSeg(q, A, Bq)); }
            if (iIn(q[0], q[1])) d = 0;
            dmin = Math.min(dmin, d);
          });
          if (dmin < 2 * sp + w) near.push(pc);
        });
        /* the first-front pieces along this island: all straight and parallel - one (a post with one free edge: from its back edge) or more
           (free on two sides, a tee: from the middle out to both) - else rings */
        var angs = near.map(straightOf), straight = angs.length && angs.every(function (a) { return a != null && Math.abs(Math.sin(a - angs[0])) < 0.02; }) ? angs[0] : null;
        var bestPc = near[0], islPolys = [isl].concat(holesOf.filter(function (hl) { return iIn(hl[0][0], hl[0][1]); }));
        if (straight != null) {
          var cs = Math.cos(straight), sn = Math.sin(straight), yOf = function (q) { return -q[0] * sn + q[1] * cs; };
          var yF = yOf(bestPc.pts[0]), ph = ((yF % sp) + sp) % sp, yFs = near.map(function (pc) { return yOf(pc.pts[0]); });
          var lines = scanFill(islPolys, straight, sp, ph).map(function (sg) { return { pts: [sg.a, sg.b], y: yOf(sg.a) }; })
            .filter(function (ln) { return yFs.every(function (yy) { return Math.abs(ln.y - yy) > sp / 2; }); });
          if (near.length > 1) {
            var yMid = (Math.min.apply(null, yFs) + Math.max.apply(null, yFs)) / 2;
            lines.sort(function (p1, p2) { return Math.abs(p1.y - yMid) - Math.abs(p2.y - yMid); });
          } else {
            /* from the far side of the post towards its first front */
            lines.sort(function (p1, p2) { return nearFirst ? Math.abs(p1.y - yF) - Math.abs(p2.y - yF) : Math.abs(p2.y - yF) - Math.abs(p1.y - yF); });
          }
          var byY = [];
          lines.forEach(function (ln) { var last = byY[byY.length - 1]; if (last && Math.abs(last.y - ln.y) < 1e-6) last.pieces.push(ln); else byY.push({ y: ln.y, pieces: [ln] }); });
          /* THE BACK EDGE (the owner, 2026-12-18: "starting off with a gap at the back edge of the pillar"): the strands are phased to the first
             front, so the last one at the far side can land up to a spacing in from the edge - with the outline off, nothing filled that. A strand
             along the edge itself, filled to the gap it closes */
          if (near.length === 1 && !nearFirst && byY.length) {
            var ysI = isl.map(yOf), sgn = byY[0].y > yF ? 1 : -1, yX = sgn > 0 ? Math.max.apply(null, ysI) : Math.min.apply(null, ysI), gapE = Math.abs(yX - byY[0].y);
            if (gapE > 0.05 * sp && gapE < 1.5 * sp) {
              var yE = yX - sgn * 0.01, pE = function (xr) { return [xr * cs - yE * sn, xr * sn + yE * cs]; };
              var eP = clipLine([pE(-1e4), pE(1e4)], islPolys).filter(function (pc) { return pathLenW(pc.pts) > w; });
              if (eP.length) byY.unshift({ y: yE, pieces: eP, area: h * (w / 2 + gapE / 2) });
            }
          }
          /* CAP SPEED (o.waveCapSpeedMm, NSO's wave_overhang_cap_speed): the strands on the post laid faster - the cap's back row at that
             speed, each row nearer the ledge slower, down to the wave's own at it - the ties over them likewise. 0: the wave's all the way */
          var vW = o.waveSpeedMm > 0 ? o.waveSpeedMm : 0, vC = o.waveCapSpeedMm > 0 && vW > 0 ? o.waveCapSpeedMm : 0;
          var dMax = byY.reduce(function (m, row) { return Math.max(m, Math.abs(row.y - yF)); }, 0);
          var rowV = function (row) { return vC && dMax > 0 && near.length === 1 ? +(vW + (vC - vW) * Math.min(1, Math.abs(row.y - yF) / dMax)).toFixed(2) : null; };
          byY.forEach(function (row) {
            var vr = rowV(row);
            lay(row.pieces.map(function (ln) { return { pts: wallN ? leafIntoWall(ln.pts, roomPolys, endRun) : ln.pts, area: row.area }; }), capArea, vr);
            if (tieA != null) rowDone(yRot(row.pieces[0].pts[0]), vr);
          });
        } else {
          var islCs = g.of(islPolys, 'EvenOdd'), rings = [];
          for (var dd = w / 2; rings.length < WAVE_MAX_FRONTS; dd += sp) {
            var inr = g.offset(islCs, -dd);
            if (g.isEmpty(inr)) break;
            rings.push(inr);
          }
          if (!nearFirst) rings.reverse();
          rings.forEach(function (inr) { var pcs = []; ringsOf(inr).forEach(function (r) { pcs = pcs.concat(clipLine(r, roomPolys)); }); if (pcs.length) lay(pcs, capArea); });
        }
      };
      islands.forEach(function (isl) {
        /* (one side: a far column's top is not capped first - the fronts carry on across it) */
        if (srcIn && !isl.some(function (q) { return srcIn(q[0], q[1]); }) && !srcPoly.some(function (q) { return insideIndex([isl])(q[0], q[1]); })) return;
        /* (from one side of its island: its cap only what lies behind the start - the fronts carry on over the rest of it, a lid's far walls) */
        if (srcBehind) { g.polys(g.inter(g.of([isl], 'Positive'), srcBehind)).forEach(function (pl) { if (signedArea(pl) > w * w) capIsland(pl, f0, false); }); return; }
        capIsland(isl, f0, false);
      });
    }
    var nCap = out.length;
    /* (one side: the fronts carry straight on across the far columns - where a front lies over held ground it is filled to the layer's gap,
       like the cap, not hung) */
    var heldOut = srcPoly ? g.polys(g.diff(g.of([[[-1e4, -1e4], [1e4, -1e4], [1e4, 1e4], [-1e4, 1e4]]], 'NonZero'), below)) : null, belowPolys = srcPoly ? g.polys(below) : null;
    /* WAVE SPEED TEST (o.waveSpeedStepMm, every o.waveSpeedEveryMm; NSO's wave_overhang_speed_step / _every): the fronts' speed climbs
       outward - Wave speed for the first band out from the post, then step more every so many mm - to find the fastest a band still lays
       flat (the owner, 2026-12-05: "push wave speeds to their max"). Each front's distance out is its band */
    var speedAt = function (k) {
      if (!(o.waveSpeedStepMm > 0) || !(o.waveSpeedMm > 0)) return null;
      var every = o.waveSpeedEveryMm > 0 ? o.waveSpeedEveryMm : 5;
      return o.waveSpeedMm + o.waveSpeedStepMm * Math.floor((frontD[k] - frontD[0]) / every + 1e-9);
    };
    /* TIE EACH WAVE ABOVE (o.waveTie, NSO's wave_overhang_tie): after each front, the nozzle steps up a layer and lays a bead over the joint
       between it and the front before - a brick laid on two, not a strand hung beside one - then comes down for the next front. The sheet is
       two layers thick from a strand behind the front all the way out, built as it grows (the owner, 2026-12-07: "build the wave ledge and
       tie it in above instead of with the next wave ... the double-layer wave that could be more easily built on"). The bead fills its gap
       (a spacing wide, a layer high), like the cap's; the next layer leaves what the ties laid (wave.tied) */
    /* ...a few fronts back (WAVE_TIE_LAG): the nozzle laying the next front is wider than its bore - its flat tip, then its cone - and a tie
       over the newest joint, 1.5 spacings behind it, would be in its way a layer up. Two fronts back the tie's edge is past the tip */
    /* EVERY FLOOR TIED AS IT GROWS (the owner, 2026-12-18: "we need multi level tie, only. A flat wave will lay, but absolutely nothing can be
       built on it ... a wave and 2-3 floors tied in while building outward"): not one tie layer but a staircase of them, one per floor layer
       (o._tieAbove, the layers over this one the caller gives: the floor layers, as far as the part goes up). After each front the nozzle
       climbs - the first floor over the joint WAVE_TIE_LAG fronts back, the second over the first's joints WAVE_TIE_LAG further back, and so
       on - then comes down for the next front. Each floor is laid on the one under it while the band is still growing, never over a finished
       band; the layers over it leave what the ties laid (wave.tied, one region a level). Each level's beads stay inside its own layer */
    var tieAfter = function (k, j) {
      if (!o.waveTie || k < 0 || k >= frontD.length || !tieRoom[j - 1] || !tieRoom[j - 1].length) return;
      var dT = frontD[k] - (j % 2 ? sp / 2 : 0);          /* (odd levels over the joints below them, even ones over the fronts: bricks) */
      if (!(dT > 0)) return;
      var tp = [];
      ringsOf(g.offset(src, dT)).forEach(function (r) { tp = tp.concat(clipLine(r, tieRoom[j - 1])); });
      tp = tp.filter(function (pc) { return pathLenW(pc.pts) > w; });
      if (tp.length) lay(tp, capArea, tieV(j, speedAt(k)), h * j);
    };
    var climb = function (k) { for (var j = 1; j <= tieLevels.length; j++) tieAfter(k - tieLag(j), j); };
    /* WATCH BAND LINES (o.waveLinks, NSO's wave_overhang_links; the owner's sketch, 2026-12-29: "Something like a watch band ... a straight wave
       line followed by another one that runs a short wall, then a wave line, and closes itself into the wall line, and repeat"): the fronts in
       pairs. The first of a pair is a plain line, stopped a spacing short of the wave's edge at both ends; the second is one stroke round it -
       a short wall out along the edge from the pair before, the line across, a short wall back down the far edge - so every plain line's ends
       are boxed in, and the short walls, pair on pair, are one wall down each side of the band. Where every front is one straight line, all
       parallel and over the air from end to end (a band off a straight edge); the last front, with none to box it in, is a plain line to the edge */
    var linked = null;
    if (o.waveLinks && frontPieces.length > 2) {
      var lkA = null, lkOk = frontPieces.every(function (pcs) {
        if (pcs.length !== 1) return false;
        /* (and wholly over the air: a front that crosses held ground - a lid's far wall - is laid in stretches, each its own fill) */
        if (belowPolys && clipLine(pcs[0].pts, belowPolys).some(function (pc) { return pathLenW(pc.pts) > w; })) return false;
        var P0 = pcs[0].pts[0], P1 = pcs[0].pts[pcs[0].pts.length - 1], Lf = Math.hypot(P1[0] - P0[0], P1[1] - P0[1]);
        if (Lf < 6 * sp || pcs[0].pts.some(function (q) { return Math.abs((q[0] - P0[0]) * (P1[1] - P0[1]) - (q[1] - P0[1]) * (P1[0] - P0[0])) / Lf > 0.05; })) return false;
        var a = Math.atan2(P1[1] - P0[1], P1[0] - P0[0]);
        if (lkA == null) lkA = a;
        return Math.abs(Math.sin(a - lkA)) < 0.02;
      });
      if (lkOk) {
        var lu = [Math.cos(lkA), Math.sin(lkA)], ends = frontPieces.map(function (pcs) {      /* each front's two ends, the same way round */
          var A = pcs[0].pts[0], B = pcs[0].pts[pcs[0].pts.length - 1];
          return (B[0] - A[0]) * lu[0] + (B[1] - A[1]) * lu[1] >= 0 ? [A, B] : [B, A];
        });
        var toward = function (p, q, d) { var l = Math.hypot(q[0] - p[0], q[1] - p[1]); return l > d ? [p[0] + (q[0] - p[0]) * d / l, p[1] + (q[1] - p[1]) * d / l] : q; };
        linked = frontPieces.map(function (pcs, k) {
          var A = ends[k][0], B = ends[k][1];
          if (k % 2 === 0) return k === frontPieces.length - 1 ? pcs : [{ pts: [toward(A, B, sp), toward(B, A, sp)] }];
          /* (its walls start on the corners of the pair before - half a spacing out from them, at their beads' faces; the first pair's beside
             its own plain line's ends) */
          var a0 = k >= 2 ? toward(ends[k - 2][0], A, sp / 2) : ends[k - 1][0], b0 = k >= 2 ? toward(ends[k - 2][1], B, sp / 2) : ends[k - 1][1];
          return [{ pts: [a0, A, B, b0] }];
        });
      }
    }
    frontPieces.forEach(function (pcs, k) {
      if (!heldOut || linked) { lay(linked ? linked[k] : pcs, null, speedAt(k)); if (tieA != null) rowDone(yRot(pcs[0].pts[0]), speedAt(k)); else climb(k); fronts++; return; }
      var air = [], held = [];
      pcs.forEach(function (pc) { air = air.concat(clipLine(pc.pts, heldOut)); held = held.concat(clipLine(pc.pts, belowPolys)); });
      air = air.filter(function (pc) { return pathLenW(pc.pts) > w; }); held = held.filter(function (pc) { return pathLenW(pc.pts) > w; });
      /* (one front, its stretches in the air and over held ground laid in one run - end to end from wherever the last front ended, a lid's
         wall, its gap, its far wall - not the air first and then a trip back for the held ends) */
      held.forEach(function (pc) { pc.area = capArea; });
      if (air.length || held.length) lay(air.concat(held), null, speedAt(k));
      if (tieA != null) rowDone(yRot(pcs[0].pts[0]), speedAt(k)); else climb(k);
      fronts++;
    });
    /* THE TIP (the owner, 2026-12-19, the floor's perimeter at the tip of the lip: "I'm concerned about this difference"): the fronts go out a
       spacing at a time, so the last lands up to a spacing short of the tip - the floor's wall, laid on the tip's line, hung its outer side past
       it (0.16 mm at 20 mm out, 0.26 at 30). One strand on the tip's own line, a wall's half in from the edge, filled to the gap it closes, as
       the back edge's - a row of the sweep, so the floors are tied over it too */
    if (tieA != null && tieRim && !wallN && frontPieces.length > 1) {      /* (with walls round the wave, the innermost lies there) */
      var yF0 = yRot(frontPieces[0][0].pts[0]), yFL = yRot(frontPieces[frontPieces.length - 1][0].pts[0]), sgT = yFL > yF0 ? 1 : -1, yEdge = null;
      g.polys(zone).forEach(function (pl) { pl.forEach(function (q) { var yy = yRot(q); if (yEdge == null || sgT * yy > sgT * yEdge) yEdge = yy; }); });
      var yTip = yEdge != null ? yEdge - sgT * w / 2 : null, gapT = yTip != null ? sgT * (yTip - yFL) : 0;
      if (gapT > 0.05 * sp && gapT < 1.5 * sp) {
        var yTc = yTip - sgT * 0.01, pT = function (xr) { return [xr * tcs - yTc * tsn, xr * tsn + yTc * tcs]; };
        var tP = clipLine([pT(-1e4), pT(1e4)], roomPolys).filter(function (pc) { return pathLenW(pc.pts) > w; });
        if (tP.length) {
          var aT = o.waveFlowMm3 > 0 ? o.waveFlowMm3 * Math.max(0.5, Math.min(1, (gapT + w / 2) / (sp + w / 2))) : null;
          lay(tP.map(function (pc) { return { pts: pc.pts, area: aT != null ? aT : undefined }; }), null, speedAt(frontPieces.length - 1));
          rowDone(yTip, speedAt(frontPieces.length - 1));
          fronts++;
        }
      }
    }
    /* the last fronts' ties: each level out to the tip, the lowest first - each laid on a finished one under it */
    var nF = frontPieces.length;
    if (tieA != null) {
      /* (one sweep: each level out to the tip, the lowest first; an odd level's last bead over the last row, half a gap) */
      var nR = tieYs.length;
      for (var jt = 1; jt <= tieLevels.length; jt++) {
        for (var rt = Math.max(0, nR - tieLag(jt)); rt < nR; rt++) tieRow(rt, jt, null);
        if (jt % 2 && nR > 1) tieLine(tieYs[nR - 1], jt, null, capArea / 2);
      }
    } else for (var jt2 = 1; jt2 <= tieLevels.length; jt2++) for (var kt = Math.max(0, nF - tieLag(jt2)); kt < nF; kt++) tieAfter(kt, jt2);
    /* what the ties laid, a layer up: from half a spacing behind the first front's tie out to the zone's edge (the last front's tie and the hair
       past it) - the next layer leaves it */
    var tied = o.waveTie && frontD.length ? g.inter(zone, g.diff(g.offset(src, frontD[frontD.length - 1] + sp + w), g.offset(src, Math.max(0, frontD[0] - sp)))) : null;
    if (tied && g.isEmpty(tied)) tied = null;
    if (tied) tied = tieLevels.map(function (reg, j) { return tieRims[j] && reg ? g.inter(tied, g.offset(reg, -tieRims[j])) : tied; });
    /* (one sweep: the levels cover the post's top too - each its whole layer over the cap and the band) */
    if (tieA != null && tieYs.length) tied = tieLevels.map(function (reg, j) { var t = g.union(zone, cap || g.empty()); return reg ? g.inter(t, g.offset(reg, -tieRims[j])) : t; });

    /* (the strands' starts tied: see openAtSide. Which side they start on is read off what was laid, from the first tie on; strands laid to and
       fro - two tied floors, the nozzle left at the other end - start on both. The first floor's ties there run out to where a floor's own wall laps them) */
    var openSides = null;
    if (wallN && o.waveTieFront !== false && tieA != null && tieLevels[0]) {
      var alongA = function (q) { return q[0] * tcs + q[1] * tsn; }, votes = 0, strands = 0, tying = false;
      out.forEach(function (pa) {
        if (pa.waveLift > 0) { tying = true; return; }
        var d = alongA(pa.pts[pa.pts.length - 1]) - alongA(pa.pts[0]);
        if (tying && Math.abs(d) > 2) { strands++; votes += d > 0 ? 1 : -1; }
      });
      if (strands) {
        var sides = (Math.abs(votes) > 0.6 * strands ? [votes > 0 ? -1 : 1] : [-1, 1]).map(function (sg) { return [tcs * sg, tsn * sg]; })
          .filter(function (side) { return ringsOf(regionFull).some(function (r) { return openAtSides(r, 5, [side]); }); });
        if (sides.length) openSides = sides;
      }
    }
    if (openSides) {
      var lapIn = w / 2 + w - TIE_RIM_OVERLAP * w, by = tieIn(0) - lapIn;
      var ties = out.filter(function (pa) { return pa.waveLift > 0 && Math.abs(pa.waveLift - h) < 1e-6; });
      var inLap = insideIndex(g.polys(g.offset(tieLevels[0], -lapIn + 0.01)));
      openSides.forEach(function (side) {
        var sAt = function (q) { return q[0] * side[0] + q[1] * side[1]; }, reach = -Infinity;
        ties.forEach(function (pa) { pa.pts.forEach(function (q) { reach = Math.max(reach, sAt(q)); }); });
        ties.forEach(function (pa) {
          pa.pts = pa.pts.map(function (q, k) {
            if ((k && k < pa.pts.length - 1) || sAt(q) < reach - 0.05) return q;
            var m = [q[0] + side[0] * by, q[1] + side[1] * by];
            return inLap(m[0], m[1]) ? m : q;
          });
        });
      });
    }

    /* the outline round the fronts' ends: the part's own edge over the air. Optional (o.waveOutline false): one strand along a free edge, across
       every front's end, shrinks along its whole length as it cools - the owner's 30 mm PETG lip (2026-12-04) began to bow up as this trace ran
       from the tip back to the post, before anything was laid on the waves */
    /* the fronts' own direction (their longest straight run): the floor's lines may follow it (FLOOR FILL ALONG THE WAVES) */
    var angle = null, longest = 0;
    out.slice(nCap).forEach(function (pa) { for (var q = 1; q < pa.pts.length; q++) { var dx = pa.pts[q][0] - pa.pts[q - 1][0], dy = pa.pts[q][1] - pa.pts[q - 1][1], ln = Math.hypot(dx, dy); if (ln > longest) { longest = ln; angle = Math.atan2(dy, dx); } } });
    if (wallN) {
      /* (each from the post, round the free edges, back to the post, in one stroke: a ring is begun at its point furthest back on the post. On the
         post it fills a layer's gap, as the cap does; over the air it is a wave strand) */
      var zPolys = g.polys(zone), inZ = insideIndex(zPolys), wallRoom = g.polys(g.offset(cap ? g.union(zone, cap) : zone, 1e-3));
      var onPost = cap ? g.polys(g.diff(g.offset(g.union(zone, cap), 1e-3), zone)) : [];
      for (var wn = wallN - 1; wn >= 0; wn--) ringsOf(g.offset(regionFull, -(w / 2 + wn * wallSp))).forEach(function (r) {
        var at = 0, best = 0;
        r.forEach(function (q, j) { var dz = inZ(q[0], q[1]) ? 0 : polysDist(zPolys, q[0], q[1]); if (dz > best + 1e-6) { best = dz; at = j; } });
        if (at) r = r.slice(at, -1).concat(r.slice(0, at + 1));
        ((openSides && openAtSides(r, 5, openSides)) || [r]).reduce(function (all, piece) { return all.concat(clipLine(piece, wallRoom)); }, [])
          .filter(function (pc) { return pathLenW(pc.pts) > w; }).forEach(function (pc) {
          var pts = pc.pts, zEnd = pts[pts.length - 1];
          if (here && Math.hypot(zEnd[0] - here[0], zEnd[1] - here[1]) < Math.hypot(pts[0][0] - here[0], pts[0][1] - here[1])) pts = pts.slice().reverse();
          var along = function (q) {      /* how far along it a point lies */
            var bd = Infinity, bs = 0, run = 0;
            for (var e = 1; e < pts.length; e++) { var dq = ptSeg(q, pts[e - 1], pts[e]); if (dq < bd - 1e-6) { bd = dq; bs = run + Math.hypot(q[0] - pts[e - 1][0], q[1] - pts[e - 1][1]); } run += Math.hypot(pts[e][0] - pts[e - 1][0], pts[e][1] - pts[e - 1][1]); }
            return bs;
          };
          var parts = clipLine(pts, zPolys).map(function (p2) { return { pts: p2.pts, area: undefined, plain: true }; })
            .concat(onPost.length ? clipLine(pts, onPost).map(function (p2) { return { pts: p2.pts, area: wallSp * h, plain: true }; }) : [])
            .filter(function (p2) { return pathLenW(p2.pts) > 0.05; });
          parts.forEach(function (p2) { p2.at = along(midAlong(p2.pts)); });
          parts.sort(function (p, q) { return p.at - q.at; });
          parts.forEach(function (p2) { here = p2.pts[0]; lay([p2], null, o.waveWallSpeedMm); });
        });
      });
      return { paths: out, fronts: fronts, angle: angle, tied: tied, wall: wallN, rimWalls: rimWalls, openSides: openSides };
    }
    if (o.waveOutline === false || tieRim) return { paths: out, fronts: fronts, angle: angle, tied: tied };
    var rim = [];
    ringsOf(g.offset(regionFull, -w / 2)).forEach(function (r) { rim = rim.concat(clipLine(r, g.polys(g.offset(zone, 1e-3)))); });
    lay(rim);
    return { paths: out, fronts: fronts, angle: angle, tied: tied };
  }

  /* WAVE FLOOR LAYERS (o.waveFloorLayers, the Unlayered Slicer's wave_overhang_floor_layers, 2). The owner's PETG ladder, 2026-12-03: the
     layer over the waves laid its border, then its solid infill from the plate's TIP back to the post - and the tip, laid first and set
     first, lifted as the rest went down against it; every plate curled up, the 10 mm one too. Over waves, then, a fill path starts at the
     end nearest the held edge and the fill works outward, the way the waves did - the free tip laid last - and the floor's paths may be
     slowed and their fan changed (wave_overhang_floor_print_speed, _perimeter_speed, _fan_speed; 0 / -1: the profile's, as Unlayered). */
  /* THE STEP SWEEP (see THE STEP SWEEP ON SOLID GROUND): rows of solid line across the layer (along X, front to back), each a full bead;
     after each, level j (a layer up each) WAVE_TIE_LAG * j rows back - odd levels over the joints of the rows under them, even ones over the
     rows, bricks, as the tie's; every level a wall short of its layer's edge, a quarter wall under that layer's outer wall. Returns the paths
     (wave strands to the planner: their lifts climbed and retracted as a tie's, at the layer's own fan), the regions each layer above has had
     laid (P._waveTied) and the rows */
  function stepSweepPaths(g, region, ups, w, h, o) {
    var sp = spacingOf(w, h), tieIn = w / 2 + w - TIE_RIM_OVERLAP * w, area = sp * h, v = o.stepSweepSpeedMm > 0 ? o.stepSweepSpeedMm : null;
    var rooms = [region].concat(ups).map(function (reg) { return g.polys(g.offset(reg, -tieIn)); });
    var ys = [];
    scanFill(rooms[0], 0, sp, sp / 2).forEach(function (sg) { var y = sg.a[1]; if (!ys.some(function (q) { return Math.abs(q - y) < 1e-6; })) ys.push(y); });
    ys.sort(function (a, b) { return a - b; });
    var out = [], here = null;
    var line = function (y, j, ar) {
      if (!rooms[j] || !rooms[j].length) return;
      clipLine([[-1e4, y], [1e4, y]], rooms[j]).filter(function (pc) { return pathLenW(pc.pts) > w; }).forEach(function (pc) {
        var pts = pc.pts.slice();
        if (here && Math.hypot(pts[pts.length - 1][0] - here[0], pts[pts.length - 1][1] - here[1]) < Math.hypot(pts[0][0] - here[0], pts[0][1] - here[1])) pts.reverse();
        var pa = { feature: 'Internal solid infill', width: w, closed: false, pts: pts, wave: true, waveArea: ar, waveSpeed: v, waveFan: null, stepSweep: true };
        if (j > 0) pa.waveLift = h * j;
        out.push(pa);
        here = pts[pts.length - 1];
      });
    };
    var R = ys.length, N = ups.length;
    var level = function (rr, j) {
      if (rr < 0 || rr >= R) return;
      if (j % 2 && rr === 0) line(ys[0], j, area / 2);
      else line(j % 2 ? (ys[rr - 1] + ys[rr]) / 2 : ys[rr], j, area);
    };
    for (var r = 0; r < R + N * WAVE_TIE_LAG; r++) {
      if (r < R) line(ys[r], 0, area);
      for (var j = 1; j <= N; j++) level(r - j * WAVE_TIE_LAG, j);
    }
    return { paths: out, tied: ups.map(function (reg) { return g.offset(reg, -w); }), rows: R };
  }
  /* THE STAIR AND DIP (o.stepSweepProbe, NSO's nso_step_sweep_probe: Calibrate's Step-back limit, the quick reading; the owner, 2026-12-20:
     "finding results in a quicker method of test ... a hard number verified through a print"). The sweep lays every level on every row, and
     a slab reads one count: an hour and a half for four. What it asks is only whether anything on the toolhead touches what stands behind the
     nozzle when it is down on the newest row - and that is the same whenever the stair was laid. So the stair is built here a level at a
     time, each whole, and after each the nozzle comes down to the foot and runs the row the sweep would be laying (a DIP: no plastic), with
     the stair where the sweep leaves it: level m's nearest line 2m + 1 rows behind (odd levels half a row more, over the joints), then the
     ground the sweep has covered, m levels high - here rails, one line every STEP_PROBE.railPitch mm, back to the piece's end.
       The part says how far each strip climbs: the layers over this one (ups) are strips side by side along the row, each as many levels
     tall as it has layers. A strip's top stays as it was when its last level went down, and every dip after runs the whole toolhead over
     it (the dip overruns the piece by STEP_PROBE.over mm at each end). So a strip is marked if and only if that many levels touch.
       Which way a stair stands is read off the part: the foot is on the side where the layer over this one stands furthest in from this
     one's edge. Worked in the stair's own frame - u along the rows, v from the stair out to the foot - and turned back at the end */
  var STEP_PROBE = { bodyRows: 4, railPitch: 4, railEnd: 1, over: 15, buildSpeedMm: 150, buildAccel: 6000, dipArea: 1e-4 };   /* (built at an ordinary solid line's pace, the filament's flow limit over it; the dip at the test's Speed, the strand's gentle acceleration) */
  function stepProbePos(m, sp) { return (WAVE_TIE_LAG * m + 1 + (m % 2 ? 0.5 : 0)) * sp; }   /* level m's nearest line, behind the row being laid */
  function stepProbePaths(g, region, ups, w, h, o) {
    var sp = spacingOf(w, h), area = sp * h, vDip = o.stepSweepSpeedMm > 0 ? o.stepSweepSpeedMm : 20;
    var box = function (polys) { var b = [Infinity, Infinity, -Infinity, -Infinity]; polys.forEach(function (P) { P.forEach(function (q) { if (q[0] < b[0]) b[0] = q[0]; if (q[1] < b[1]) b[1] = q[1]; if (q[0] > b[2]) b[2] = q[0]; if (q[1] > b[3]) b[3] = q[1]; }); }); return b[0] <= b[2] ? b : null; };
    var upP = ups.map(function (reg) { return g.polys(reg); });
    /* A STAIR FOR EACH ISLAND of the layer (the test's four, one toward each side of the nozzle), and all of them built together: level m on
       every stair, then every stair's dip, then level m + 1. Nothing on the plate is ever taller than the level being read, so the first
       touch anywhere is one layer deep, and no travel crosses anything taller than the nozzle's own height */
    var stairs = g.polys(region).map(function (isle) {
      var B = box([isle]);
      var mine = upP.map(function (ps) { return ps.filter(function (P) { var q = box([P]); return q && q[0] > B[0] - 1e-3 && q[1] > B[1] - 1e-3 && q[2] < B[2] + 1e-3 && q[3] < B[3] + 1e-3; }); });
      var N = 0; while (N < mine.length && mine[N].length) N++;
      if (!N) return null;
      var U = box(mine[0]), gaps = [B[3] - U[3], U[0] - B[0], U[1] - B[1], B[2] - U[2]], side = 0;
      gaps.forEach(function (q, k) { if (q > gaps[side] + 1e-6) side = k; });
      var n = [[0, 1], [-1, 0], [0, -1], [1, 0]][side], t = [n[1], -n[0]];
      var toC = function (q) { return [q[0] * t[0] + q[1] * t[1], q[0] * n[0] + q[1] * n[1]]; }, toW = function (q) { return [q[0] * t[0] + q[1] * n[0], q[0] * t[1] + q[1] * n[1]]; };
      var inC = function (ps) { return ps.map(function (P) { return P.map(toC); }); };
      var Bc = box(inC([isle])), Uc = box(inC(mine[0]));
      var lane = Uc[3] - w / 2 + stepProbePos(1, sp), back = lane - stepProbePos(N, sp) - STEP_PROBE.bodyRows * sp;
      var path = function (pts, lift, ar, v, dip) {
        var pa = { feature: 'Internal solid infill', width: w, closed: false, pts: pts.map(toW), wave: true, waveArea: ar, waveSpeed: v, waveFan: null, stepSweep: true, stepProbe: true };
        if (lift > 0) { pa.waveLift = lift; pa.waveAccel = STEP_PROBE.buildAccel; }
        if (dip) pa.stepDip = dip;
        return pa;
      };
      var levels = [];
      for (var m = 1; m <= N; m++) {
        /* where this level runs along the rows: the spans its pieces cover (a group of strips each - the stair's body and its rails alike) */
        var runs = [];
        inC(mine[m - 1]).map(function (P) { var q = box([P]); return [q[0], q[2]]; }).sort(function (a, b) { return a[0] - b[0]; })
          .forEach(function (q) { var l = runs[runs.length - 1]; if (l && q[0] < l[1] + 1e-3) l[1] = Math.max(l[1], q[1]); else runs.push(q.slice()); });
        runs = runs.map(function (q) { return [q[0] + w / 2, q[1] - w / 2]; }).filter(function (q) { return q[1] - q[0] > w; });
        if (!runs.length) break;
        var front = lane - stepProbePos(m, sp), rows = [], rails = [], lines = [];
        for (var y = front; y > back - 1e-6; y -= sp) rows.unshift(y);
        for (var yr = back - STEP_PROBE.railPitch; yr > Bc[1] + STEP_PROBE.railEnd - 1e-6; yr -= STEP_PROBE.railPitch) rails.push(yr);
        runs.forEach(function (q) {
          /* the stair: one line back and forth, from the back row out to the front one - the newest row last, as the sweep's */
          var pts = [];
          rows.forEach(function (yy, k) { if (k % 2) pts.push([q[1], yy], [q[0], yy]); else pts.push([q[0], yy], [q[1], yy]); });
          lines.push(path(pts, h * m, area, STEP_PROBE.buildSpeedMm));
          /* the ground behind it: rails */
          rails.forEach(function (yy, k) { lines.push(path(k % 2 ? [[q[1], yy], [q[0], yy]] : [[q[0], yy], [q[1], yy]], h * m, area, STEP_PROBE.buildSpeedMm)); });
        });
        /* the dip: down at one end, clear of the piece, along the foot and out past the other end */
        var a0 = Bc[0] - STEP_PROBE.over, a1 = Bc[2] + STEP_PROBE.over;
        levels.push({ lines: lines, dip: path(m % 2 ? [[a0, lane], [a1, lane]] : [[a1, lane], [a0, lane]], 0, area * STEP_PROBE.dipArea, vDip, m) });
      }
      return { levels: levels, lane: toW([(Bc[0] + Bc[2]) / 2, lane]), toward: [-n[0], -n[1]] };
    }).filter(Boolean);
    var out = [], dips = 0, top = stairs.reduce(function (q, st) { return Math.max(q, st.levels.length); }, 0);
    for (var lv = 0; lv < top; lv++) {
      stairs.forEach(function (st) { if (st.levels[lv]) st.levels[lv].lines.forEach(function (pa) { out.push(pa); }); });
      stairs.forEach(function (st) { if (st.levels[lv]) { out.push(st.levels[lv].dip); dips++; } });
    }
    return { paths: out, tied: ups.map(function (reg) { return g.offset(reg, w); }), dips: dips, stairs: stairs.map(function (st) { return { levels: st.levels.length, lane: st.lane, toward: st.toward }; }) };
  }
  function seedDist(F) {                                         /* distance from the held layer's outline */
    return function (p) {
      var best = Infinity;
      F.seed.forEach(function (pl) {
        for (var k = 0, n = pl.length; k < n; k++) {
          var a = pl[k], b = pl[(k + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
          var t = L2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2)) : 0;
          var d = Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
          if (d < best) best = d;
        }
      });
      return best;
    };
  }
  /* EVERYTHING FROM THE FIRST FLOOR UP (the owner, 2026-12-25: "make eased speed cover everything from the first floor up"): the lines over the
     post too. They ran at the profile's speed, 270 mm/s, and were the last thing laid on each climb: the nozzle came off them straight to the
     wave's 5 mm/s with its pressure up and dropped a glob on the seam, which the floor's lines then dragged about. */
  function waveEaseAll(paths, v) {
    if (v > 0) paths.forEach(function (pa) {
      if (pa.wave || pa.floorSpeed > 0) return;
      pa.floorSpeed = v;
      pa.waveEase = true;
    });
  }
  /* the eased layers' fill over the band (see THE EASED LAYERS): each line that crosses it started at its end nearer the post, the lines in
     order out from the post in the places the fill had, none faster than o.waveEaseSpeedMm */
  function waveEasePaths(paths, F, o) {
    var dSeed = seedDist(F), over = function (pa) { return pa.pts.some(function (q) { return F.zoneIn(q[0], q[1]); }); };
    /* a connected fill (rectilinear's zigzag, a grid's runs) sweeps corner to corner: neither end at the post (the owner's band, 2026-12-20:
       its chain began 24 mm out and ended at the tip). Broken back into its straight lines - the short joins along the outline dropped -
       each line laid from its end nearer the post, the lines out from the post: those that touch it first, side by side, then on out */
    /* BUILT ABOVE AS IT GOES (o.waveBuildUp): the strips are laid out from the post already, whatever the pattern - an eased layer is its
       lines over the band, walls and fill alike, at the eased speed at most (the owner, 2026-12-20: "speed is our enemy until we get up a few
       layers"), each left whole */
    if (o.waveBuildUp) {
      if (o.waveEaseSpeedMm > 0) paths.forEach(function (pa) {
        if (pa.wave || !pa.pts || pa.pts.length < 2 || !over(pa)) return;
        pa.floorSpeed = pa.floorSpeed > 0 ? Math.min(pa.floorSpeed, o.waveEaseSpeedMm) : o.waveEaseSpeedMm;
        pa.waveEase = true;
      });
      return;
    }
    var lines = [], slot = -1, tmpl = null;
    for (var k = paths.length - 1; k >= 0; k--) {
      var pa = paths[k];
      if (!FILL_FEATURES[pa.feature] || pa.closed || pa.pts.length < 2 || !over(pa)) continue;
      var pts = pa.pts, long = [];
      for (var q = 1; q < pts.length; q++) {
        var a = pts[q - 1], b = pts[q];
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) >= 4 * (pa.width || 0.45)) long.push([a, b]);
      }
      if (!long.length || pa.motif) {                        /* no straight line in it (a Hilbert curve), or a motif's stroke: left whole, at the eased speed */
        if (o.waveEaseSpeedMm > 0) { pa.floorSpeed = pa.floorSpeed > 0 ? Math.min(pa.floorSpeed, o.waveEaseSpeedMm) : o.waveEaseSpeedMm; pa.waveEase = true; }
        /* (whole, but in its place in the order all the same, from its end nearer the post: a Hilbert layer began at the tip. A motif's are in order already) */
        if (!pa.motif) { if (dSeed(pts[pts.length - 1]) < dSeed(pts[0])) pa.pts = pts = pts.slice().reverse(); lines.push({ src: pa, whole: true, ln: [pts[0], pts[pts.length - 1]] }); paths.splice(k, 1); slot = k; tmpl = tmpl || pa; }
        continue;
      }
      long.forEach(function (ln) { lines.push({ src: pa, ln: dSeed(ln[1]) < dSeed(ln[0]) ? [ln[1], ln[0]] : ln }); });
      paths.splice(k, 1);
      slot = k; tmpl = tmpl || pa;
    }
    if (!lines.length) return;
    var step = Math.max(0.2, tmpl.width || 0.45), cur = null, out = [];
    while (lines.length) {
      var best = -1, bb = Infinity, bd = Infinity;
      for (var m = 0; m < lines.length; m++) {
        var st = lines[m].ln[0], bucket = Math.floor(dSeed(st) / (4 * step)), d = cur ? Math.hypot(st[0] - cur[0], st[1] - cur[1]) : 0;
        if (bucket < bb || (bucket === bb && d < bd)) { best = m; bb = bucket; bd = d; }
      }
      var L1 = lines.splice(best, 1)[0];
      if (L1.whole) out.push(L1.src);
      else out.push(Object.assign({}, L1.src, { pts: [L1.ln[0], L1.ln[1]], closed: false, waveEase: true, floorSpeed: o.waveEaseSpeedMm > 0 ? o.waveEaseSpeedMm : L1.src.floorSpeed }));
      cur = L1.ln[1];
    }
    paths.splice.apply(paths, [slot, 0].concat(out));
  }
  function waveFloorPaths(paths, F, o, g) {
    var dSeed = seedDist(F);
    var over = function (pa) { return pa.pts.some(function (q) { return F.zoneIn(q[0], q[1]); }); };
    /* THE FLOOR AS A GRID (o.waveFloorGridMm, NSO's wave_overhang_floor_grid_spacing; 0: solid). The owner's thin 30 mm plate, 2026-12-05:
       flat and clean from the cap - then the first solid floor, its 45 deg lines swept diagonally from the post's corner to the tip's
       far corner, left the last of the band a triangle held only along a slant, and it folded down along it under the nozzle, "heavy from
       the tip". A grid floor is laid like a support interface, spaced lines crossing layer by layer, and in an order that never leans on
       loose band: the first floor RIBS - lines straight out from the post to the tip, each starting back over the post so it is anchored
       before it reaches the air, from the middle outwards side by side; the next floor TIES - lines along the post's edge, laid from the post
       out, across the ribs; and so on alternately. Spaced, they carry far less heat and shrink than a solid sheet. The rest of the layer's
       fill stays as it was, cut back to outside the grid's room. */
    var grid = [];
    if (o.waveFloorGridMm > 0 && F.gridRoom && !g.isEmpty(F.gridRoom) && F.angle != null) {
      var roomPolys = g.polys(F.gridRoom), sp = o.waveFloorGridMm, ribs = (F.layerNo || 1) % 2 === 1;
      var ang = ribs ? F.angle + Math.PI / 2 : F.angle, ca = Math.cos(ang), sa = Math.sin(ang);
      var Bx = 1e4, outside = g.polys(g.diff(g.of([[[-Bx, -Bx], [Bx, -Bx], [Bx, Bx], [-Bx, Bx]]], 'NonZero'), F.gridRoom));
      for (var k0 = paths.length - 1; k0 >= 0; k0--) {
        var pa0 = paths[k0];
        if (!FILL_FEATURES[pa0.feature] || pa0.closed || pa0.pts.length < 2) continue;
        /* (what is left outside is kept - the post's own fill - but not a line's end hook left in the wall band: a crumb, and a glide between) */
        var keep = clipLine(pa0.pts, outside).filter(function (pc) { return pathLen(pc.pts) >= 3 * F.w; })
          .map(function (pc) { return Object.assign({}, pa0, { pts: pc.pts, waveGridRest: true }); });
        paths.splice.apply(paths, [k0, 1].concat(keep));
      }
      var lines = scanFill(roomPolys, ang, sp, sp / 2).map(function (sg) { return [sg.a, sg.b]; });
      lines.forEach(function (ln) { if (dSeed(ln[1]) < dSeed(ln[0])) ln.reverse(); });
      var seedIn = insideIndex(F.seed), sdP = function (p) { return seedIn(p[0], p[1]) ? -dSeed(p) : dSeed(p); };   /* signed: over the post < 0 */
      var sd = function (ln) { return sdP([(ln[0][0] + ln[1][0]) / 2, (ln[0][1] + ln[1][1]) / 2]); };
      var tiesFrom = function (from) {                       /* ties (along the post's edge) from `from` mm out, from the post outward, back and forth */
        var ts0 = scanFill(roomPolys, F.angle, sp, sp / 2).map(function (sg) { return [sg.a, sg.b]; }).filter(function (ln) { return sd(ln) >= from; });
        ts0.sort(function (a, b) { return sd(a) - sd(b); });
        for (var q2 = 1; q2 < ts0.length; q2 += 2) ts0[q2].reverse();
        return ts0;
      };
      if (ribs) {
        var tOf = function (ln) { return -ln[0][0] * sa + ln[0][1] * ca; }, ts = lines.map(tOf), tMid = (Math.min.apply(null, ts) + Math.max.apply(null, ts)) / 2;
        lines.sort(function (a, b) { return Math.abs(tOf(a) - tMid) - Math.abs(tOf(b) - tMid); });
        /* RIB REACH (o.waveFloorRibPct, NSO's wave_overhang_floor_rib_reach; 100: to the tip). The owner's thin plate, 2026-12-05: the full-length
           ribs held it - no fold - but drew the tip up, a lengthwise strand shrinking on a band one layer thick. Short of 100 the ribs stop that
           share of the way out from the post, and the rest of the floor is slanted lines out to the tip - less of their shrink along the reach -
           and the short ribs show whether they pull on their own */
        var pct = o.waveFloorRibPct > 0 && o.waveFloorRibPct < 100 ? o.waveFloorRibPct : 100;
        if (pct < 100 && lines.length) {
          var reach = Math.max.apply(null, lines.map(function (ln) { return sdP(ln[1]); })), cut = reach * pct / 100;
          lines = lines.map(function (ln) {
            if (sdP(ln[1]) <= cut) return ln;
            var lo = 0, hi = 1, at = function (t) { return [ln[0][0] + (ln[1][0] - ln[0][0]) * t, ln[0][1] + (ln[1][1] - ln[0][1]) * t]; };
            for (var it = 0; it < 40; it++) { var mid = (lo + hi) / 2; if (sdP(at(mid)) < cut) lo = mid; else hi = mid; }
            return [ln[0], at(lo)];
          });
          /* ...past them, lines at an angle to the post's edge (o.waveFloorOuterDeg, NSO's wave_overhang_floor_outer_angle; 45): the owner,
             2026-12-05 - lines straight across would not reach out to the tip; slanted, they carry out to it while less of their shrink runs
             along the reach. Each from its end nearest the post, laid from the ribs' ends outward */
          var od = o.waveFloorOuterDeg >= 0 && o.waveFloorOuterDeg <= 90 ? o.waveFloorOuterDeg : 45, oa = F.angle + od * Math.PI / 180;
          var outer = scanFill(roomPolys, oa, sp, sp / 2).map(function (sg) { return [sg.a, sg.b]; });
          var cutOut = [];
          outer.forEach(function (ln) {
            if (sdP(ln[1]) < sdP(ln[0])) ln = [ln[1], ln[0]];
            if (sdP(ln[1]) <= cut) return;
            if (sdP(ln[0]) < cut) {                                   /* trimmed to start just over the ribs' ends */
              var lo2 = 0, hi2 = 1, at2 = function (t) { return [ln[0][0] + (ln[1][0] - ln[0][0]) * t, ln[0][1] + (ln[1][1] - ln[0][1]) * t]; };
              for (var it2 = 0; it2 < 40; it2++) { var m2 = (lo2 + hi2) / 2; if (sdP(at2(m2)) < cut - sp / 2) lo2 = m2; else hi2 = m2; }
              ln = [at2(hi2), ln[1]];
            }
            if (Math.hypot(ln[1][0] - ln[0][0], ln[1][1] - ln[0][1]) >= 3 * F.w) cutOut.push(ln);
          });
          cutOut.sort(function (a, b) { return sdP(a[0]) - sdP(b[0]) || sd(a) - sd(b); });
          lines = lines.concat(cutOut);
        }
      } else {
        lines = tiesFrom(-Infinity);     /* (over the post first, then out: a tie's distance signed) */
      }
      lines.forEach(function (ln) { var pa1 = { feature: 'Internal solid infill', width: F.w, closed: false, pts: ln, waveGrid: true, noWipe: true }; grid.push(pa1); paths.push(pa1); });
    }
    var fills = [];
    paths.forEach(function (pa, k) {
      if (!over(pa) && !pa.waveGridRest && !pa.waveGrid) return;
      var fill = !!FILL_FEATURES[pa.feature];
      if (fill && !pa.waveGrid && !pa.closed && pa.pts.length > 1 && dSeed(pa.pts[pa.pts.length - 1]) < dSeed(pa.pts[0])) pa.pts.reverse();
      if (fill) fills.push(k);
      var v = fill ? o.waveFloorSpeedMm : o.waveFloorWallSpeedMm;
      /* (built above as it goes, and no floor speed of its own: a floor is no faster than the eased layers over it - the owner, 2026-12-20:
         "everything but the waves are moving rather fast") */
      if (!(v > 0) && o.waveBuildUp && o.waveEaseSpeedMm > 0) v = o.waveEaseSpeedMm;
      if (v > 0) pa.floorSpeed = v;
      if (o.waveFloorFanPct >= 0) pa.floorFan = o.waveFloorFanPct;
      pa.waveFloor = true;
    });
    /* the fill pieces over the waves in order out from the held edge, in the places the fills had */
    var sorted = fills.map(function (k) { return paths[k]; }).filter(function (pa) { return !pa.waveGrid; }).sort(function (a, b) { return dSeed(a.pts[0]) - dSeed(b.pts[0]); }).concat(grid);
    fills.forEach(function (k, j) { paths[k] = sorted[j]; });
    /* BROKEN WALLS (o.waveFloorWallDashMm / waveFloorWallGapMm): the floor's walls over the waves laid as dashes - a short strand pulls far
       less than a long one, its pull building up only over a few mm from each end (the owner's 30 mm PETG lip, 2026-12-04: every unbroken
       loop round the free shelf drew it up), and the dashes of one floor layer sit over the gaps of the last, like brickwork, so the edge
       is closed over the floor layers. A dash steps to the next as a bare move (path.glide): no retraction in each gap. */
    if (o.waveFloorWallDashMm > 0 && o.waveFloorWallGapMm > 0) {
      var D = o.waveFloorWallDashMm, Gp = o.waveFloorWallGapMm, per = D + Gp, phase = ((F.layerNo || 0) % 2) * per / 2, out = [];
      paths.forEach(function (pa) {
        if (!pa.waveFloor || !/wall/i.test(pa.feature) || pa.pts.length < 2) { out.push(pa); return; }
        var pts = pa.closed ? pa.pts.concat([pa.pts[0]]) : pa.pts, s0 = 0, cur = null, first = true;
        var flush = function () { if (cur && cur.length > 1) { var piece = Object.assign({}, pa, { closed: false, pts: cur }); if (!first) piece.glide = true; first = false; out.push(piece); } cur = null; };
        for (var q = 1; q < pts.length; q++) {
          var A = pts[q - 1], B = pts[q], L = Math.hypot(B[0] - A[0], B[1] - A[1]);
          if (!(L > 1e-9)) continue;
          var t = 0;
          while (t < L - 1e-9) {
            var s = s0 + t, m = ((s + phase) % per + per) % per, onDash = m < D;
            var mid = [A[0] + (B[0] - A[0]) * Math.min(1, (t + 1e-3) / L), A[1] + (B[1] - A[1]) * Math.min(1, (t + 1e-3) / L)];
            var held = !F.zoneIn(mid[0], mid[1]);                          /* over the post: the wall unbroken */
            var step = Math.min(L - t, onDash ? D - m : per - m);
            var P0 = [A[0] + (B[0] - A[0]) * t / L, A[1] + (B[1] - A[1]) * t / L], P1 = [A[0] + (B[0] - A[0]) * (t + step) / L, A[1] + (B[1] - A[1]) * (t + step) / L];
            if (onDash || held) { if (!cur) cur = [P0]; cur.push(P1); } else flush();
            t += step;
          }
          s0 += L;
        }
        flush();
      });
      paths.length = 0;
      out.forEach(function (pa) { paths.push(pa); });
    }
    /* FILL FIRST (o.waveFloorFillFirst): the fill over the waves laid before the layer's walls - the walls round the free sheet, laid first
       on a sheet one strand thick, shrank along its edges and drew it up (the owner's 30 mm PETG lip, 2026-12-04: flat after the waves at fan
       30, up as soon as the floor's borders went on); laid after, they lie on a sheet the fill has already made two layers thick */
    if (o.waveFloorFillFirst && sorted.length) {
      var inSorted = new Set(sorted), rest = paths.filter(function (pa) { return !inSorted.has(pa); });
      paths.length = 0;
      /* (the walls the very last, after the post's own bits of fill too: out from the post, then round the edge, as the Wave walls are) */
      var isW = function (pa) { return /wall/i.test(pa.feature || ''); };
      rest.filter(function (pa) { return !isW(pa); }).concat(sorted, rest.filter(isW)).forEach(function (pa) { paths.push(pa); });
    }
  }

  function spanPieces(piece, belowIn, width, minMm) {
    if (!belowIn || !(minMm > 0) || !(width > 0)) return [piece];
    var pts = piece.pts, n = pts.length, m = piece.closed ? n : n - 1;
    if (m < 1) return [piece];
    var far = [], len = [], anyFar = false, allFar = true, i;
    for (i = 0; i < m; i++) {
      var p = pts[i], q = pts[(i + 1) % n], ex = q[0] - p[0], ey = q[1] - p[1], el = Math.hypot(ex, ey), f = false;
      if (el > 0) {
        var nx = ey / el * width, ny = -ex / el * width, mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
        f = !belowIn(mx + nx, my + ny) && !belowIn(mx - nx, my - ny);
      }
      far.push(f); len.push(el);
      if (f) anyFar = true; else allFar = false;
    }
    if (!anyFar) return [piece];
    /* runs of edges with one flag, from a change of flag on (a closed piece is opened there) */
    var start = 0;
    if (piece.closed && !allFar) { for (i = 0; i < m; i++) if (far[i] !== far[(i + m - 1) % m]) { start = i; break; } }
    var runs = [], cur = null;
    for (var k = 0; k < m; k++) {
      var e = (start + k) % m;
      if (!cur || cur.far !== far[e]) { cur = { far: far[e], len: 0, pts: [pts[e]] }; runs.push(cur); }
      cur.len += len[e]; cur.pts.push(pts[(e + 1) % n]);
    }
    /* a short far run is no span; then neighbours with one flag are one run */
    runs.forEach(function (r) { if (r.far && r.len < minMm) r.far = false; });
    var merged = [];
    runs.forEach(function (r) {
      var last = merged[merged.length - 1];
      if (last && last.far === r.far) { last.len += r.len; last.pts = last.pts.concat(r.pts.slice(1)); } else merged.push(r);
    });
    if (!merged.some(function (r) { return r.far; })) return [piece];
    var straight = function (ps) {
      var out = [ps[0]];
      for (var j = 1; j + 1 < ps.length; j++) {
        var a = out[out.length - 1], b = ps[j], c = ps[j + 1];
        var cr = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]), dt = (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]);
        if (Math.abs(cr) > 1e-7 * (1 + Math.hypot(c[0] - a[0], c[1] - a[1])) || dt < 0) out.push(b);
      }
      out.push(ps[ps.length - 1]);
      return out;
    };
    if (merged.length === 1 && piece.closed) return [{ over: true, closed: true, pts: pts, span: true }];        /* a ring wholly out in the air */
    return merged.map(function (r) { return { over: true, closed: false, pts: r.far ? straight(r.pts) : r.pts, span: r.far }; });
  }

  function splitOverhang(path, belowPolys, layerIndex, width, frac, subMm, belowIn) {
    var pts = path.pts;
    if (layerIndex === 0 || !belowPolys) return [{ over: false, closed: true, pts: pts }];
    var n = pts.length;
    var sub = subMm > 0 ? subMm : 0;
    /* One flag per stretch of the loop. An edge is judged at its midpoint (the rule as it was) - and, with `sub` (mm), along its length at that step,
       so a few tenths of a millimetre of overhang at an edge's end, a corner's ledge, are found where the midpoint alone sits over the layer below. */
    var P = [pts[0]], flags = [];
    /* the point judged is the line's centre moved (frac - 0.5) widths toward the material - frac 1: its inner edge - along the normal to the right of the
       travel (material is on the left of a loop's travel). A line whose inner edge is over air hangs whole. */
    var reach = (frac != null && width > 0) ? (0.5 - frac) * width : 0, rnx = 0, rny = 0;
    function over(x, y) { return !(belowIn ? belowIn(x + rnx * reach, y + rny * reach) : inside(belowPolys, x + rnx * reach, y + rny * reach)); }
    for (var i = 0; i < n; i++) {
      var p = pts[i], q = pts[(i + 1) % n];
      var ex = q[0] - p[0], ey = q[1] - p[1], el = Math.hypot(ex, ey);
      var k = sub > 0 ? Math.max(1, Math.ceil(el / sub - 1e-9)) : 1;
      if (el > 0) { rnx = ey / el; rny = -ex / el; }
      if (k === 1) {
        flags.push(over((p[0] + q[0]) / 2, (p[1] + q[1]) / 2));
        P.push(q);
        continue;
      }
      var sf = [];
      for (var u = 0; u < k; u++) { var t = (u + 0.5) / k; sf.push(over(p[0] + ex * t, p[1] + ey * t)); }
      /* the legacy midpoint rule decides an edge that is uniform; a mixed edge is cut where the flag changes */
      var uni = true;
      for (u = 1; u < k; u++) if (sf[u] !== sf[0]) { uni = false; break; }
      if (uni) { flags.push(sf[0]); P.push(q); continue; }
      for (u = 0; u < k; u++) {
        flags.push(sf[u]);
        P.push(u === k - 1 ? q : [p[0] + ex * (u + 1) / k, p[1] + ey * (u + 1) / k]);
      }
    }
    P.pop();                                   /* the closing point repeats the first */
    pts = P; n = pts.length;
    var any = false, all = true;
    for (var m = 0; m < n; m++) { if (flags[m]) any = true; else all = false; }
    if (!any) return [{ over: false, closed: true, pts: pts }];
    if (all) return [{ over: true, closed: true, pts: pts }];
    // rotate so we start at a change of state, then cut into runs
    var s = 0;
    while (flags[s] === flags[(s + n - 1) % n]) s++;
    var runs = [];
    var cur = null;
    for (var k = 0; k < n; k++) {
      var e = (s + k) % n;
      if (!cur || cur.over !== flags[e]) {
        cur = { over: flags[e], closed: false, pts: [pts[e]] };
        runs.push(cur);
      }
      cur.pts.push(pts[(e + 1) % n]);
    }
    return runs;
  }

  // ===========================================================================
  // Supports - a support object prints as support, and holds its host up
  // ===========================================================================

  var DOME_HOLE_MM2 = 8.0;   /* the largest hole of a dome's cup filled for its transition disc */
  var SUPPORT_HOLE_FILL_MM2 = 2.0;   /* a hole in a support's section smaller than this is filled (the dome apex's ring) */

  /**
   * A support's own layers (Bambu's independent support layer height): from the first layer up through each top of its sheets (P.sheet.sheets[].zHi,
   * found on the shared grid) and its last layer, each stretch in the fewest equal steps of at most maxH. Planes in the slicer's own shape.
   */
  /* A slab is its own stack: its top layers the interface, what is under them Support - no column rule, which would ask again which of its
     layers may print (its gaps are built in) and, a gap being less than a part layer, laid one more on the empty plane under it. */
  /* A SLAB STANDS ON FEET (the owner's first printed stack, 2027-01-03: PETG, 0.33 mm gap, the separator welded to every face). Its lowest
     layer was a solid sheet, 3 m of line over a 46 mm disc, laid in the air over the disc's top: with nothing under them the lines sagged the
     0.33 mm and stuck, all of them - a gap under a layer that nothing holds up is not a gap. So that layer is a few lines SLAB_FOOT_PITCH_MM
     apart, across the lines of the layer over them, which spans from foot to foot and never comes down. A foot is a free strand, as thick as the
     nozzle lets out (a thick bridge's), slow: it reaches the piece under it and holds the next layer at its height. No loop round them: the edge
     stays open to a blade. */
  var SLAB_FOOT_PITCH_MM = 2.5, SLAB_FOOT_SPEED = 30, SLAB_SPAN_SPEED = 50;
  function slabFeet(g, P, w, SP) {
    var L = P.layers[1], over = P.layers[2], R = P.S[1];
    if (!L || g.isEmpty(R)) return;
    var ang = 0, best = 0;
    ((over && over.paths) || []).forEach(function (p) {
      p.floorSpeed = SLAB_SPAN_SPEED;                          /* hung from foot to foot: a bridge's speed */
      for (var q = 1; q < p.pts.length; q++) { var dx = p.pts[q][0] - p.pts[q - 1][0], dy = p.pts[q][1] - p.pts[q - 1][1], l = Math.hypot(dx, dy); if (l > best) { best = l; ang = Math.atan2(dy, dx); } }
    });
    var d = P.nozzleMm || 0.4, area = Math.PI * d * d / 4, out = [];
    /* each island its own feet, its lines set from its middle: a small one is never missed by the spacing */
    g.parts(R).forEach(function (pc) {
      var inn = g.offset(pc, -w / 2);
      if (g.isEmpty(inn)) inn = pc;
      var ps = g.polys(inn), a = ang + Math.PI / 2, c = Math.cos(a), s = Math.sin(a), lo = Infinity, hi = -Infinity;
      ps.forEach(function (pl) { pl.forEach(function (q) { var y = -q[0] * s + q[1] * c; if (y < lo) lo = y; if (y > hi) hi = y; }); });
      /* the outermost feet half a line in from the edge, the rest evenly between, so no edge of the sheet hangs over more than one span */
      var span = Math.max(0, hi - lo - 0.2), n = Math.max(1, Math.ceil(span / SLAB_FOOT_PITCH_MM)), pitch = span / n, segs = span > 0.5 ? scanFill(ps, a, pitch, (lo + 0.1) % pitch) : [];
      if (!segs.length) segs = scanFill(ps, a, 1e6, (lo + hi) / 2);
      connect(segs, 1.5 * Math.max(pitch, w), g.polys(g.offset(pc, 1e-3))).forEach(function (p) {
        out.push({ feature: 'Support', width: w, closed: false, pts: p.pts, sheetFill: true, colPlate: true, strandArea: area, floorSpeed: SLAB_FOOT_SPEED, overhangMm: 0, overhangRuns: [] });
      });
    });
    L.paths = out;
  }
  function slabType(g, P, o) {
    var n = P.S.length, NI = Math.min(n - 2, o.supportInterfaceLayers != null ? o.supportInterfaceLayers : CONSTANTS.supportSheet.interfaceLayers);
    var none = P.S.map(function () { return null; }), I = P.S.map(function (s, j) { return j >= n - NI && !g.isEmpty(s) ? s : null; });
    var R0 = none.slice(); if (NI > 0) R0[n - 1] = I[n - 1];
    P.col = { I: I, T: none, D: null, R0: R0, NI: NI, NT: 0, footprint: P.S[n - 1], blocked: none, blockedHard: none, rank: null, exactTop: null };
  }
  function slabGrid(g, P, perObject, planes, shiftZ) {
    var lo = Infinity, hi = -Infinity, s = P.soup, n = P.slab;
    for (var i = 2; i < s.length; i += 3) { if (s[i] < lo) lo = s[i]; if (s[i] > hi) hi = s[i]; }
    /* ITS GAPS ARE FROM WHAT PRINTS: a piece whose top falls on the middle of a layer may print that layer or not (a float's last digit), and the
       slab was built for one of the two. So its bottom is the gap over the last layer printed under it, its top the gap under the first over it. */
    var F = g.unionAll(P.S), below = null, above = null, mid = (lo + hi) / 2;
    if (!g.isEmpty(F)) planes.forEach(function (pl, k) {
      var under = pl.sliceZ < mid;
      if (under ? pl.sliceZ < lo - 3 * pl.h : above != null || pl.sliceZ > hi + 3 * pl.h) return;
      if (!perObject.some(function (Q) { return Q.role === 'part' && Q.S[k] && !g.isEmpty(Q.S[k]) && g.area(g.inter(Q.S[k], F)) > 1; })) return;
      if (under) below = pl.printZ - shiftZ; else above = pl.printZ - pl.h - shiftZ;
    });
    if (below != null && P.botGapMm > 0) lo = below + P.botGapMm;
    if (above != null && P.gapMm > 0) hi = above - P.gapMm;
    var h = (hi - lo) / n;
    if (!(h > 0.02)) return null;
    var cut = mid;                       /* a slab is the same all the way up: every layer is its middle's section */
    /* an empty layer under it: index 0 is a print's first layer everywhere else (its density, its speed), and a slab has none */
    var out = [{ index: 0, printZ: lo + shiftZ, sliceZ: mid - 1000, h: h }];
    for (var k = 1; k <= n; k++) out.push({ index: k, printZ: Math.round((lo + k * h + shiftZ) * 1e5) / 1e5, sliceZ: cut, h: h });
    return out;
  }
  function supportGrid(P, planes, maxH, shiftZ) {
    var z0 = planes[0].printZ, zEnd = z0, anchors = [];
    P.layers.forEach(function (L) { if (L.areaMm2 > 0 && L.printZ > zEnd) zEnd = L.printZ; });
    ((P.sheet && P.sheet.sheets) || []).forEach(function (sh) { anchors.push(sh.zHi); if (sh.zHi > zEnd && sh.zHi < zEnd + 0.4) zEnd = sh.zHi; });   /* an exact gap's anchor a hair over the last layer */
    (P.footZ || []).forEach(function (zf) { anchors.push(zf); });     /* an exact gap's foot: a layer starts the bottom distance over the face it stands on */
    anchors.push(zEnd);
    anchors = anchors.filter(function (a) { return a > z0 + 1e-6 && a <= zEnd + 1e-6; }).sort(function (a, b) { return a - b; });
    var zs = [z0], prev = z0;
    anchors.forEach(function (a) {
      var d = a - prev;
      if (d < 1e-6) return;
      /* a stretch after the first stands off the sheet top below it by one part layer, and the sheet above it by one more (Bambu's, measured on the Negative Sphere and the Sphere:
         10.4, then 10.6, then 12 equal steps to 13.8, then 14.0 and 14.2 - not 14 steps from 10.4 to 14.0). The last stretch ends on the support's own last layer: no sheet above it. */
      /* (under the column rule the anchors are the contacts themselves - a dome's lowest, then each one over it - and Bambu's stretch runs in equal steps right up to one: 10.6 to 13.8 in 12, no layer stood off under it) */
      var colGrid = P.sheet && P.sheet.rule === 'column';
      var hp = planes[0].h, offS = prev > z0 + 1e-6 && d > 4 * hp - 1e-6 ? hp : 0, offE = offS && !colGrid && a < zEnd - 1e-6 ? hp : 0;
      if (offS) { zs.push(prev + offS); prev += offS; d = a - prev; }
      var n = Math.max(1, Math.ceil((d - offE) / maxH - 1e-9));
      for (var q = 1; q <= n; q++) zs.push(prev + (d - offE) * q / n);
      if (offE) zs.push(a);
      prev = a;
    });
    if (zs.length < 2) return null;
    return zs.map(function (z, i) {
      var h = i === 0 ? planes[0].h : z - zs[i - 1];
      return { index: i, printZ: z, sliceZ: z - shiftZ - h / 2, h: h };
    });
  }

  /** Layers k of the host's planes whose underside is within gap + one layer over the top of layer i of the support's planes `sp`. */
  function layersOverX(sp, i, hostPl, gap) {
    var out = [];
    for (var k = 0; k < hostPl.length; k++) {
      var d = hostPl[k].printZ - hostPl[k].h - sp[i].printZ;
      if (d > gap + sp[i].h + 1e-6) break;
      if (d >= -1e-6) out.push(k);
    }
    return out;
  }

  /** Layers i of the support's planes `sp` whose top is within gap + one layer under the underside of layer k of the host's planes. */
  function layersUnderX(hostPl, k, sp, gap) {
    var out = [], under = hostPl[k].printZ - hostPl[k].h;
    for (var i = sp.length - 1; i >= 0; i--) {
      var d = under - sp[i].printZ;
      if (d < -1e-6) continue;
      if (d > gap + sp[i].h + 1e-6) break;
      out.push(i);
    }
    return out;
  }

  /** Layers k whose underside (printZ - h) is within gap + one layer over layer i's top. */
  function layersOver(planes, i, gap) {
    var out = [];
    for (var k = i + 1; k < planes.length; k++) {
      var d = planes[k].printZ - planes[k].h - planes[i].printZ;
      if (d > gap + planes[i].h + 1e-6) break;
      if (d >= -1e-6) out.push(k);
    }
    return out;
  }

  /** Layers i whose top is within gap + one layer under layer k's underside. */
  function layersUnder(planes, k, gap) {
    var out = [];
    for (var i = k - 1; i >= 0; i--) {
      var d = planes[k].printZ - planes[k].h - planes[i].printZ;
      if (d > gap + planes[i].h + 1e-6) break;
      if (d >= -1e-6) out.push(i);
    }
    return out;
  }

  /** Share of a path's length whose edge midpoints fall inside `polys`. */
  function shareInside(path, polys) {
    if (!polys.length) return 0;
    var pts = path.pts, n = pts.length, m = path.closed ? n : n - 1;
    var all = 0, inn = 0;
    for (var i = 0; i < m; i++) {
      var p = pts[i], q = pts[(i + 1) % n];
      var l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      all += l;
      if (inside(polys, (p[0] + q[0]) / 2, (p[1] + q[1]) / 2)) inn += l;
    }
    return all > 0 ? inn / all : 0;
  }

  /**
   * Type every line of every support object, and say what each one is.
   *
   * THE SHEET IS FOUND, NOT TAGGED. A support's TOP is the part of a layer
   * under one of its hosts' sections within gap + one layer above (the host's
   * underside), with nothing of the support itself over it: the islands of
   * the layer that reach under the host, closed by closeMm so a layer of
   * lines reads as the footprint it covers, less what is within closeMm of
   * the support's own next layer - but outside that layer's filled outline
   * only what is within half a line of it - opened by half a line (a strip
   * narrower than a line is an edge, not a top). A stair
   * (nso_support_interface.js, THE STAIR) is a top at every layer: each
   * strip's exposed edge lies under the part, outside the next strip, a
   * little up the slope - within closeMm of it, the next strip hid it. From each top down the sheet is
   * followed island by island - a layer's islands that overlap the sheet's on
   * the layer above, as each layer's lines cross the ones above (the bottom
   * transition layer runs tip to tip, past the top's footprint): the top 2
   * layers are Support interface, the 2 under them Support transition.
   * Every other line of the object is Support. A path takes the zone (the
   * islands, grown by half a line) holding most of its length.
   *
   * The host is the part the support names (hostKey = that part's key); a
   * support that names none in this slice is read against every part.
   * Writes P.host, P.footAt(i) (the closed layer, for the host's credit) and
   * P.sheet (the readout's numbers).
   */
  var OVER_STEP_MM = 0.1;

  /* ===========================================================================
     THE COLUMN RULE (o.supportInterfaceRule 'column'; docs/SUPPORT-GATE.md). One owner for the interface, and no constant
     per head: the stack under the part is read off the part's own layers, column by column, as Bambu lays it.

       blocked(i)   the part at support layer i's own height, grown by the xy distance (supportXyMm), and the part whose
                    underside lies less than the gap (supportGapMm) over the layer's top: no support there, ever
       contact(i)   where the next layer up would be blocked: the part's underside within gap + that layer over layer i
       footprint    where the support stands under the part within reach (the generator's sheet, its caps and the tops of its
                    tips): the stack is laid there whole, on every layer it is not blocked
       rank         a column's layers counted down from its contact through the layers it is not blocked on: rank 0 - NI-1
                    interface, NI - NI+NT-1 transition, deeper the tree (the support's own section, Support)

     columnRule() cuts every layer of the support to it (the section less blocked, plus the stack) before its paths are built;
     columnType() then lays the stack: each region one loop and a zig-zag, the tree outside it Support.
     =========================================================================== */
  var COLUMN_REACH_MM = 0.4;     /* the footprint: the support within gap + (NI + NT) layers + this under the part */
  var COLUMN_FILL_IN_MM = 0.3;   /* a region's zig-zag ends this far in from its loop's line (the regional plate's IFILL_IN_MM) */
  var COLUMN_MIN_MM2 = 0.05;
  var COLUMN_SPILL_MM2 = 0.005;  /* a thin ring's bead may reach this much under or into the part (none to speak of: several rings at 0.05 touched 0.6 mm2) */
  var COLUMN_EDGE_OUT_MM = 0.38;  /* the overhang grown this much is the footprint: Bambu's loop centre 0.17 past the face's edge, and half a line */
  var COLUMN_CUP_REACH_MM = 0;     /* THE CUP, OFF (the owner, the 2x Oblique on the A1 mini: "Remove that bar and all of the patches" - on a slope the cup was a rail of Support under the stair's edge, and patches on the branches under the stack; Bambu has neither). 0.25 built it: */
  var COLUMN_CUP_REACH_MM_WAS = 0.25;  /* THE CUP: a stack's lowest layer further than this past what is under it is cantilevered (its edge loop's bead
                                      would stand on less than half its width) */
  var COLUMN_TWIG_MM2 = 0.6;       /* a piece of the support's section smaller than this is a twig (a 0.85 mm thin column is 0.57) */
  var COLUMN_RISER_XY_MM = 0.2;   /* a support layer keeps this off the part's layers in the gap over it (a stair's riser): Bambu's 2x Oblique, none closer than 0.18 */
  var COLUMN_TWIG_XY_MM = 0.2;     /* ...and keeps this off the part sideways, not the tree's xy distance */
  var COLUMN_CUP_BRIDGE_MM = 2;     /* a stack bridges a gap up to twice this between tips: no cup under the bridge */
  var COLUMN_CUP_HOLD_MM = 0.3;    /* a cup's ring stands within this of the ring or tree under it (a line's width less a margin) */
  var COLUMN_CUP_FIRST_MM = 0.1;   /* the cup's first ring: this far in from the stack's edge, under its edge loop */
  var COLUMN_CUP_MIN_MM2 = 2;      /* ...over at least this much of it (a sliver of half a mm2 walled a whole dome's stack: Circular's collar) */
  var COLUMN_CUP_RING_MM = 0.9;    /* the cup's wall: two lines */
  var COLUMN_CUP_DEG = 45;
  var COLUMN_CUP_HOLE_MM2 = 3;      /* ...not under a plate with a hole bigger than this (a rim round a cavity) */         /* ...stepping in this steeply going down */
  var COLUMN_LAND_MM = 0;        /* under the stack a column may run on down as Support (the base) until it stands on the support's own material, at most this far.
                                    0: no base - the transition spans between the tree's tips, as Bambu's does (a base of 3 mm printed as a block under every plate) */
  var COLUMN_TUBE_FILL_BELOW_MM = 1;     /* the tree's rings are crossed with base lines from this far under the part's lowest stack up (Bambu's) */
  var COLUMN_TUBE_MID_SNAP_MM = 0.4, COLUMN_TUBE_MID_MIN_MM = 0.5;   /* ...and a ring no line of the grid crosses takes one across its middle */
  var COLUMN_TUBE_FILL_MAX_MM = 2.6;     /* ...a line across a RING (a branch near its top), no longer: branches joined into one body are hollow, and a line across that lies over air */
  var COLUMN_TUBE_RING_MAX_MM2 = 6;      /* ...and only a piece this small is a ring (a 2 mm tip is 3.1 mm2, 2.6 across 5.3) */
  var COLUMN_Z_OVER_XY_MM = 0.2;         /* Z overrides X/Y: the least a support keeps from a wall beside it under an overhang */
  var COLUMN_TUBE_FILL_PITCH_MM = 2.5;   /* ...that far apart: Bambu's support_base_pattern_spacing */
  var COLUMN_BASE_PITCH_MM = 2;  /* the base's lines (Support), as far apart as this: the transition over it spans no more */
  /* the loops a stack's piece is laid with: one half a line in from its edge; a piece narrower than a line (a dome's or a cone's ring of contact,
     a few tenths wide) one loop down its middle (its outer edge in by half its mean width, 2 x area / perimeter), as Bambu lays such a ring - and
     that only where its bead stays out of the part and from under it (a line's width spilled under the part welds; into the xy clearance it does not). No loop: the piece is not laid. */
  /* a region as hole-free outlines (for a prism each): a piece with a hole is cut into strips STACK_STRIP_MM wide, then narrower, until none has one */
  var STACK_STRIP_MM = 1;
  function holeFree(g, cs) {
    var out = [];
    var hasHole = function (pc) { return g.polys(pc).some(function (Q) { var a2 = 0; for (var q = 0; q < Q.length; q++) { var u = Q[q], v = Q[(q + 1) % Q.length]; a2 += u[0] * v[1] - v[0] * u[1]; } return a2 < 0; }); };
    var take = function (pc, w, depth) {
      if (!hasHole(pc) || depth > 3) { g.polys(pc).forEach(function (Q) { var a2 = 0; for (var q = 0; q < Q.length; q++) { var u = Q[q], v = Q[(q + 1) % Q.length]; a2 += u[0] * v[1] - v[0] * u[1]; } if (a2 > 0) out.push(Q.map(function (pt) { return [pt[0], pt[1]]; })); }); return; }
      var x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      g.polys(pc).forEach(function (Q) { Q.forEach(function (pt) { x0 = Math.min(x0, pt[0]); x1 = Math.max(x1, pt[0]); y0 = Math.min(y0, pt[1]); y1 = Math.max(y1, pt[1]); }); });
      for (var x = x0; x < x1; x += w) {
        var band = g.inter(pc, g.of([[[x, y0 - 1], [x + w, y0 - 1], [x + w, y1 + 1], [x, y1 + 1]]], 'Positive'));
        if (!g.isEmpty(band)) g.parts(band).forEach(function (bp) { take(bp, w / 4, depth + 1); });
      }
    };
    g.parts(cs).forEach(function (pc) { take(pc, STACK_STRIP_MM, 0); });
    return out;
  }
  function columnLoops(g, pc, wI, Bj) {
    var loops = g.polys(g.offset(pc, -wI / 2));
    if (loops.length) return loops;
    var per = 0; g.polys(pc).forEach(function (Q) { for (var q = 0; q < Q.length; q++) { var u = Q[q], v = Q[(q + 1) % Q.length]; per += Math.hypot(v[0] - u[0], v[1] - u[1]); } });
    var tw = per > 0 ? 2 * g.area(pc) / per : 0;
    if (!(tw > 0.02)) return [];
    return g.polys(g.offset(pc, -0.45 * tw)).filter(function (Q) {
      var a2 = 0; for (var q = 0; q < Q.length; q++) { var u = Q[q], v = Q[(q + 1) % Q.length]; a2 += u[0] * v[1] - v[0] * u[1]; }
      if (!(a2 > 0)) return false;
      if (!Bj || g.isEmpty(Bj)) return true;
      var rp = g.of([Q], 'Positive'), bead = g.diff(g.offset(rp, wI / 2), g.offset(rp, -wI / 2));
      return g.area(g.inter(bead, Bj)) <= COLUMN_SPILL_MM2;
    });
  }
  function columnRule(g, P, perObject, planes, o) {
    if (P.gapMm != null) o = Object.assign({}, o, { supportGapMm: P.gapMm });          /* the support's own top gap */
    if (P.botGapMm != null) o = Object.assign({}, o, { supportBottomGapMm: P.botGapMm });   /* ...its own bottom distance */
    if (P.xyMm != null) o = Object.assign({}, o, { supportXyMm: P.xyMm });                  /* ...and xy distance */
    var C = CONSTANTS.supportSheet;
    var NI = o.supportInterfaceLayers != null ? o.supportInterfaceLayers : C.interfaceLayers, NT = C.transitionLayers;
    var gap = o.supportGapMm, xy = o.supportXyMm != null ? o.supportXyMm : 0.35, SP = P.planes || planes, n = SP.length;
    var botGap = o.supportBottomGapMm > 0 ? o.supportBottomGapMm : 0, zOver = !!o.supportZOverridesXy, edgeOut = Math.max(0, COLUMN_EDGE_OUT_MM + (+o.supportExpansionMm || 0));
    var hMax = 0; SP.forEach(function (p) { if (p.h > hMax) hMax = p.h; });
    var reach = gap + (NI + NT) * hMax + COLUMN_REACH_MM;
    var parts = perObject.filter(function (Q) { return Q.role === 'part'; });
    var host = P.hostKey != null ? parts.find(function (Q) { return Q.key != null && Q.key === P.hostKey; }) || null : null;
    var hosts = host ? [host] : parts;
    var U = function (list) { return list.length ? g.unionAll(list) : null; };
    /* the part's overhang at each of its layers, at the threshold angle (supportThresholdDeg): the layer's section past the one under it by more than
       a layer / tan(angle) */
    /* a piece of the part's section smaller than a bead (a line squared: a dome's pole a hair under the slice plane) is not printed: it makes no
       contact and no overhang (it made a contact of its own a layer under the dome's, and the support's grid was anchored there, off Bambu's) */
    var specMm2 = o.outerWallWidthMm * o.outerWallWidthMm;
    var th = (o.supportThresholdDeg || 30) * Math.PI / 180, ovByK = [], zLo = SP[0].printZ, zHi = SP[n - 1].printZ + reach;
    for (var k3 = 1; k3 < planes.length; k3++) {
      if (planes[k3].printZ < zLo || planes[k3].printZ - planes[k3].h > zHi) continue;
      var ovk = [];
      hosts.forEach(function (Q) {
        if (g.isEmpty(Q.S[k3])) return;
        var ov = g.isEmpty(Q.S[k3 - 1]) ? Q.S[k3] : g.diff(Q.S[k3], g.offset(Q.S[k3 - 1], planes[k3].h / Math.tan(th)));
        if (!g.isEmpty(ov)) ov = g.dropSmall(ov, specMm2);
        if (!g.isEmpty(ov)) ovk.push(ov);
      });
      if (ovk.length) ovByK[k3] = U(ovk);
    }
    /* Z overrides X/Y: what of the part stands anywhere over each plane (its shadow), worked down from the top once */
    var shadow = null;
    if (zOver) {
      shadow = []; var acc = null;
      for (var ks = planes.length - 1; ks >= 0; ks--) {
        hosts.forEach(function (Q) { if (!g.isEmpty(Q.S[ks])) acc = acc ? g.union(acc, Q.S[ks]) : Q.S[ks]; });
        shadow[ks] = acc;
      }
    }
    var blocked = [], blockedHard = [], blockedTree = [], blockedTwig = [], contact = [], near = [], exactTop = [];
    for (var i = 0; i < n; i++) {
      var zt = SP[i].printZ, zb = zt - SP[i].h, hn = i + 1 < n ? SP[i + 1].h : planes[0].h;
      var lat = [], ver = [], up = [], nr = [], upOv = [], bot = [];
      for (var k = 0; k < planes.length; k++) {
        var pz = planes[k].printZ, b = pz - planes[k].h;
        if (b > zt + reach) break;
        /* the part's top face a bottom distance or less under this layer (supportBottomGapMm): the layer does not stand on it */
        if (botGap > 0 && pz <= zb + 1e-6 && zb - pz < botGap - 1e-6) hosts.forEach(function (Q) { if (!g.isEmpty(Q.S[k])) bot.push(Q.S[k]); });
        if (pz <= zb + 1e-6) continue;
        var cs = [], csUp = [];
        hosts.forEach(function (Q) { if (!g.isEmpty(Q.S[k])) { cs.push(Q.S[k]); var big = g.dropSmall(Q.S[k], specMm2); if (!g.isEmpty(big)) csUp.push(big); } });
        if (!cs.length) continue;
        var d = b - zt;
        if (d < -1e-6) Array.prototype.push.apply(lat, cs);
        else if (d < gap - 1e-6) Array.prototype.push.apply(ver, cs);
        else if (d < gap + hn - 1e-6) {
          Array.prototype.push.apply(up, csUp); if (ovByK[k]) upOv.push(ovByK[k]);
          /* EXACT GAP (o.supportGapExact): where this contact's top would stand to leave the gap to the dot - the underside less the gap */
          if (exactTop[i] == null || b - gap < exactTop[i]) exactTop[i] = b - gap;
        }
        if (d >= -1e-6) Array.prototype.push.apply(nr, cs);
      }
      var bl = [], L0 = U(lat), V0 = U(ver), hard = [], B0 = U(bot);
      var NR = null;
      if (zOver) { for (var kz = 0; kz < planes.length; kz++) if (planes[kz].printZ - planes[kz].h >= zt - 1e-6) { NR = shadow[kz]; break; } }
      /* the part beside a layer, grown by the xy distance - or, with Z overrides X/Y, by COLUMN_Z_OVER_XY_MM where the part stands over the layer */
      var sideOf = function (X) { return NR && xy > COLUMN_Z_OVER_XY_MM ? g.union(g.diff(g.offset(X, xy), g.diff(NR, X)), g.offset(X, COLUMN_Z_OVER_XY_MM)) : g.offset(X, xy); };
      if (L0) {
        /* Z OVERRIDES X/Y: under the part (where it stands within reach over this layer) the support keeps the top distance and comes in to
           COLUMN_Z_OVER_XY_MM of the wall beside it; elsewhere the xy distance, as ever */
        bl.push(sideOf(L0));
        hard.push(L0);
      }
      if (B0) { bl.push(B0); hard.push(B0); }
      /* ...and the part a gap or less over it (a slope's next layer, its riser) kept the gap's own distance sideways (COLUMN_RISER_XY_MM): a stair's
         tread stood to the riser's edge, a bead's corner under every overhang wall up the slope (the owner's 2x Oblique welded: 8 % of its
         support beads within 0.1 mm of the part, Bambu's 02.09 none under 0.15) - the treads now end short of it, a slope parallel to the part's */
      if (V0) { bl.push(g.offset(V0, COLUMN_RISER_XY_MM)); hard.push(V0); }
      /* a contact reaches past the edge of an overhang as the footprint does (not past a wall: the part's section beside it is no underside) */
      var UP = U(up), UO = U(upOv);
      blocked.push(U(bl)); blockedHard.push(U(hard)); contact.push(UP && UO ? g.union(UP, g.offset(UO, edgeOut)) : UP); near.push(U(nr));
      /* the tree (the support's own section, not the stack) keeps the xy distance from the part just over it too: a branch climbing past an
         overhang's edge (into a cavity, by the rim's hole) stood a bead's width under the rim's first layer */
      blockedTree.push(V0 ? U([U(bl), sideOf(V0)]) : U(bl));
      /* a twig (a horn's tip, a thin column: a piece of the support's section under COLUMN_TWIG_MM2) keeps COLUMN_TWIG_XY_MM: Bambu's horn
         stands its ring a hair off the wall under the shoulder it catches */
      var blT = []; if (L0) blT.push(g.offset(L0, COLUMN_TWIG_XY_MM)); if (V0) blT.push(g.offset(V0, COLUMN_TWIG_XY_MM));
      if (B0) blT.push(B0);       /* (a twig keeps the bottom distance as the tree does: a scrap under 0.6 mm2 stood inside it, 2026-12-31) */
      blockedTwig.push(U(blT));
    }
    /* EXACT GAP AT THE FOOT (o.supportGapExact, on the shared grid's pass): where the support stands on the part - a top face of the part
       with the support's section over it within three layers - its own layers start the bottom distance over that face to the dot
       (supportGrid's anchors). Without it the first layer over the face began wherever the support's grid fell: asked 0.2, it stood
       0.13 over the face; asked 0.15, 0.41 (measured 2026-12-31) */
    if (o.supportGapExact && !P.planes) {
      var footZ = [], bgF = o.supportBottomGapMm >= 0 ? +o.supportBottomGapMm : 0.2;
      for (var kf = 0; kf + 1 < planes.length; kf++) {
        var faces = [];
        hosts.forEach(function (Q) {
          if (g.isEmpty(Q.S[kf])) return;
          var tf = g.isEmpty(Q.S[kf + 1]) ? Q.S[kf] : g.diff(Q.S[kf], Q.S[kf + 1]);
          if (!g.isEmpty(tf)) tf = g.dropSmall(tf, specMm2);
          if (!g.isEmpty(tf)) faces.push(tf);
        });
        if (!faces.length) continue;
        var TF = U(faces);
        for (var jf = kf + 1; jf <= kf + 3 && jf < n; jf++) {
          if (P.S[jf] && !g.isEmpty(P.S[jf]) && !g.isEmpty(g.inter(P.S[jf], TF))) { footZ.push(planes[kf].printZ + bgF); break; }
        }
      }
      P.footZ = footZ;
    }
    /* the footprint, in plan: the support's sections where the part stands within reach over them, closed by half a line */
    var fp = [];
    for (var i2 = 0; i2 < n; i2++) if (near[i2] && !g.isEmpty(P.S[i2])) { var x = g.inter(P.S[i2], near[i2]); if (!g.isEmpty(x)) fp.push(x); }
    var F = U(fp);
    if (!F || g.isEmpty(F)) { P.col = null; return; }
    var r0 = o.outerWallWidthMm / 2;
    F = g.offset(g.offset(F, r0), -r0);
    /* THE FOOTPRINT IS THE OVERHANG: the part's underside where it is an overhang at the threshold angle (supportThresholdDeg) - a layer's
       section past the one under it by more than a layer / tan(angle) - grown COLUMN_EDGE_OUT_MM (Bambu's interface loop runs 0.17 mm past the
       face's edge: the region's edge is that and half a line). Each overhang region is taken whole where the generator's support serves it
       (meets its footprint above); a dome's steep flank is not an overhang, and is the tree's to hold (Bambu's tips). */
    var ovs = ovByK.filter(function (x) { return x && !g.isEmpty(x); });
    var FT = U(ovs);
    if (FT && !g.isEmpty(FT)) {
      var served = g.parts(g.offset(FT, edgeOut)).filter(function (pc) { return g.area(g.inter(pc, F)) > COLUMN_MIN_MM2; });
      if (served.length) F = g.unionAll(served);
    }
    if (typeof process !== 'undefined' && process.env && process.env.NSO_COLUMN_DEBUG) console.log('column footprint: overhang ' + (FT ? g.area(FT).toFixed(1) : '-') + ' mm2 in ' + ovs.length + ' pieces, footprint now ' + g.area(F).toFixed(1));
    var avail = [], I = [], T = [], R0 = [], rank = [];
    for (var i3 = 0; i3 < n; i3++) avail.push(blocked[i3] ? g.diff(F, blocked[i3]) : F);
    /* ranks, top down: rank r at layer i is the column available here whose rank r - 1 is on the layer above */
    for (var i4 = n - 1; i4 >= 0; i4--) {
      var rk = [];
      /* past an overhang's edge the band is a contact on neighbouring layers: both start a stack, and the column holds 4 interface layers -
         as Bambu's own do on a slope or a dome (13 - 24 % of their columns); following the topmost contact alone cut the plates' match */
      rk.push(contact[i4] ? g.inter(avail[i4], contact[i4]) : null);
      for (var r = 1; r < NI + NT; r++) {
        var above = i4 + 1 < n ? rank[i4 + 1][r - 1] : null;
        rk.push(above && !g.isEmpty(above) ? g.inter(avail[i4], above) : null);
      }
      rank[i4] = rk.map(function (cs) { return cs && !g.isEmpty(cs) ? g.dropSmall(cs, COLUMN_MIN_MM2) : null; });
    }
    /* THE BASE: under the stack's last rank a column runs on down through the layers it is not blocked on, as Support, until the support's own
       section is there to stand on (it stops on it), at most COLUMN_LAND_MM - a column that lands nowhere goes, with what stood on it (below) */
    var hMin = Infinity; SP.forEach(function (p) { if (p.h < hMin) hMin = p.h; });
    var K = COLUMN_LAND_MM > 0 ? Math.max(1, Math.ceil(COLUMN_LAND_MM / hMin)) : 0, deepK = [], deep = [];
    for (var i7 = n - 1; i7 >= 0; i7--) {
      var dk = [];
      for (var k2 = 0; k2 < K; k2++) {
        var src = k2 === 0 ? (i7 + 1 < n ? rank[i7 + 1][NI + NT - 1] : null) : (i7 + 1 < n ? deepK[i7 + 1][k2 - 1] : null);
        if (!src || g.isEmpty(src)) { dk.push(null); continue; }
        var dd = g.inter(avail[i7], src);
        if (!g.isEmpty(P.S[i7])) dd = g.diff(dd, P.S[i7]);
        dk.push(g.isEmpty(dd) ? null : g.dropSmall(dd, COLUMN_MIN_MM2));
      }
      deepK[i7] = dk;
      var dl = dk.filter(function (cs) { return cs && !g.isEmpty(cs); });
      deep[i7] = dl.length ? g.unionAll(dl) : null;
    }
    var D = [];
    for (var i5 = 0; i5 < n; i5++) {
      var iL = rank[i5].slice(0, NI).filter(function (cs) { return cs && !g.isEmpty(cs); });
      var tL = rank[i5].slice(NI).filter(function (cs) { return cs && !g.isEmpty(cs); });
      var Ii = U(iL), Ti = U(tL);
      if (Ii && Ti) Ti = g.diff(Ti, Ii);
      Ii = Ii && !g.isEmpty(Ii) ? Ii : null; Ti = Ti && !g.isEmpty(Ti) ? Ti : null;
      /* the support's section on this layer: never where it is blocked, and the stack laid whole - each piece of the stack only where it
         stands on something (the layer below as it is now built): a piece the grown footprint laid over air goes, and what stood on it */
      var S = P.S[i5], base = null;
      if (!g.isEmpty(S)) {
        var twigs = [], boughs = [];
        g.parts(S).forEach(function (pc) { (g.area(pc) < COLUMN_TWIG_MM2 ? twigs : boughs).push(pc); });
        var cut = function (list, B) { if (!list.length) return null; var u = g.unionAll(list); return B ? g.diff(u, B) : u; };
        var bb = [cut(boughs, blockedTree[i5]), cut(twigs, blockedTwig[i5])].filter(function (cs) { return cs && !g.isEmpty(cs); });
        base = bb.length ? (bb.length > 1 ? g.union(bb[0], bb[1]) : bb[0]) : g.diff(S, S);   /* all of it cut: an empty section, not the uncut one */
      }
      var wI0 = o.supportWidthMm > 0 ? o.supportWidthMm : o.infillWidthMm;
      var layable = function (cs) {
        if (!cs) return null;
        var keep = g.parts(cs).filter(function (pc) { return columnLoops(g, pc, wI0, blockedHard[i5]).length > 0; });
        return keep.length ? g.unionAll(keep) : null;
      };
      Ii = layable(Ii); Ti = layable(Ti);
      var Di = deep[i5] ? (Ii || Ti ? g.diff(deep[i5], Ii && Ti ? g.union(Ii, Ti) : Ii || Ti) : deep[i5]) : null;
      if (Di && g.isEmpty(Di)) Di = null;
      /* ONE STACK, ONE OWNER (the owner's mouse: 16 supports under one part each laid the whole interface and transition under it - 8.8 x Bambu's
         lines on the same plates, 55 g of interface against 6; the 2x Oblique's two supports laid two stacks, one's transition over the other's
         interface). A support lays only what no support before it in this slice has laid at a height its layer meets (perObject._colClaim), and its
         own section stops under what another's stack holds: the stack is printed once, by the first support that lays it */
      var claimZt = SP[i5].printZ, claimZb = claimZt - SP[i5].h, Cl = null;
      if (perObject._colClaim && perObject._colClaim.length) {
        var cl = perObject._colClaim.filter(function (c) { return Math.min(c.zt, claimZt) - Math.max(c.zb, claimZb) > 1e-6; }).map(function (c) { return c.region; });
        Cl = cl.length ? (cl.length > 1 ? g.unionAll(cl) : cl[0]) : null;
      }
      if (Cl) {
        var less = function (cs) { if (!cs) return null; var r = g.diff(cs, Cl); r = g.isEmpty(r) ? null : g.dropSmall(r, COLUMN_MIN_MM2); return r && !g.isEmpty(r) ? r : null; };
        Ii = less(Ii); Ti = less(Ti); Di = less(Di);
        if (base && !g.isEmpty(base)) base = g.diff(base, Cl);
      }
      if (i5 > 0 && Di) {
        var keepD = g.parts(Di).filter(function (pc) { return !g.isEmpty(P.S[i5 - 1]) && g.area(g.inter(pc, P.S[i5 - 1])) > COLUMN_MIN_MM2; });
        Di = keepD.length ? g.unionAll(keepD) : null;
      }
      D.push(Di);
      if (i5 > 0 && (Ii || Ti)) {
        var under = P.S[i5 - 1];
        var held = function (cs) {
          if (!cs) return null;
          var keep = g.parts(cs).filter(function (pc) { return g.area(g.inter(pc, under)) > COLUMN_MIN_MM2 || (base && g.area(g.inter(pc, base)) > COLUMN_MIN_MM2); });
          return keep.length ? g.unionAll(keep) : null;
        };
        if (g.isEmpty(under)) { Ii = null; Ti = null; } else { Ii = held(Ii); Ti = held(Ti); }
        if (R0[i5 - 1] === undefined) { /* nothing */ }
      }
      I.push(Ii); T.push(Ti); R0.push(Ii && rank[i5][0] ? g.inter(rank[i5][0], Ii) : null);
      var parts2 = [];
      if (base) parts2.push(base);
      if (Ii) parts2.push(Ii);
      if (Ti) parts2.push(Ti);
      if (Di) parts2.push(Di);
      P.S[i5] = parts2.length ? g.unionAll(parts2) : (base || S);
      if (perObject._colClaim) {
        var mine = [Ii, Ti, Di].filter(function (cs) { return cs && !g.isEmpty(cs); });
        if (mine.length) perObject._colClaim.push({ zb: claimZb, zt: claimZt, region: mine.length > 1 ? g.unionAll(mine) : mine[0] });
      }
    }
    /* THE CUP (the owner's: "the interfaces supported from below, within bridge tolerances"; Bambu's dome supports flare up to the plate's edge).
       Where a stack's lowest layer reaches further than COLUMN_CUP_REACH_MM past the tree under it, a ring wall (COLUMN_CUP_RING_MM wide) stands
       under its edge and steps in a layer's height each layer down (45 deg: every step printable) until it lands on the tree or closes - one
       wall, the branches inside it keep their own. */
    if (COLUMN_CUP_REACH_MM > 0 && !(typeof process !== 'undefined' && process.env && process.env.NSO_NO_CUP)) {
      var cupStep = Math.tan(COLUMN_CUP_DEG * Math.PI / 180);
      for (var ic = n - 1; ic >= 1; ic--) {   /* top down: a cup built under a wider layer holds the narrower layers under it too */
        var stk = I[ic] && T[ic] ? g.union(I[ic], T[ic]) : I[ic] || T[ic];
        if (!stk) continue;
        var stkB = I[ic - 1] && T[ic - 1] ? g.union(I[ic - 1], T[ic - 1]) : I[ic - 1] || T[ic - 1];
        var bottom = stkB ? g.diff(stk, stkB) : stk;
        if (g.isEmpty(bottom)) continue;
        bottom = g.dropSmall(bottom, COLUMN_MIN_MM2);
        g.parts(bottom).forEach(function (pc) {
          /* a plate with a hole (a rim round a cavity) has nothing for a cup to close onto: its rings narrow into the air. Its branches hold it,
             as Bambu's rims are held */
          /* a stack widening up a dome: its lowest layer here is a ring round the stack below - the cup stands under the whole of it */
          var C0 = pc;
          if (stkB) { var cu = g.parts(g.union(pc, stkB)).filter(function (q) { return !g.isEmpty(g.inter(q, pc)); }); if (cu.length) C0 = g.unionAll(cu); }
          var holeArea = 0;
          g.polys(C0).forEach(function (Q) { var a2 = 0; for (var q = 0; q < Q.length; q++) { var u = Q[q], v = Q[(q + 1) % Q.length]; a2 += u[0] * v[1] - v[0] * u[1]; } if (a2 < 0) holeArea += -a2 / 2; });
          if (holeArea > COLUMN_CUP_HOLE_MM2) return;
          var tree = P.S[ic - 1];
          /* the piece's cantilever: its part further than the reach from what stands under it. Between tips a plate BRIDGES (the tree closed over
             gaps of COLUMN_CUP_BRIDGE_MM each side is what holds it); a dome's stack stepping out over the layer under it more than
             COLUMN_CUP_REACH_MM past that is cantilevered (its ring is over nothing: its own lower layer is the edge it steps from) */
          var stepOut = stkB && !g.isEmpty(g.inter(g.offset(pc, 0.05), stkB));
          /* a plate's lowest layer (no stack under it) stands on its tips (the planner's spots fill every plate, nso_support_gridpack.js fillSpots): no
             wall round its edge - that was a block round the branches (the owner's: "the branches turning into a block") */
          if (!stepOut) return;
          var held = g.isEmpty(tree) ? tree : g.offset(g.offset(tree, COLUMN_CUP_BRIDGE_MM), -COLUMN_CUP_BRIDGE_MM);
          var far = g.isEmpty(tree) ? pc : g.diff(pc, g.offset(held, COLUMN_CUP_REACH_MM));
          if (g.isEmpty(far) || g.area(far) < COLUMN_CUP_MIN_MM2) return;
          var C = C0, rings = [], landed = false;
          for (var jc = ic - 1; jc >= 0; jc--) {
            /* the cup narrows a layer's height a layer (its first ring right under the stack's edge loop), but not off the tree: where it is over a
               branch already it stops there (it closes onto the tree, not past it) */
            var underJ = P.S[jc], Cn = g.offset(C, jc === ic - 1 ? -COLUMN_CUP_FIRST_MM : -SP[jc + 1].h * cupStep);
            C = !g.isEmpty(underJ) ? g.union(Cn, g.inter(C, g.offset(underJ, -COLUMN_CUP_RING_MM / 2))) : Cn;
            if (g.isEmpty(C)) break;
            var ring = g.diff(C, g.offset(C, -COLUMN_CUP_RING_MM)), ring0 = g.area(ring);
            /* a ring the part cuts (it would stand round the cut, its rings above in the air there) ends the cup, unlanded */
            if (blockedTree[jc]) { ring = g.diff(ring, blockedTree[jc]); if (ring0 - g.area(ring) > COLUMN_MIN_MM2) break; }
            ring = g.dropSmall(ring, COLUMN_MIN_MM2);
            if (g.isEmpty(ring)) break;
            rings.push({ j: jc, ring: ring });
            /* landed: no part of the ring further than a line from the tree under it */
            var under = jc > 0 ? P.S[jc - 1] : null;                   /* what the ring stands on: the layer under it */
            if (jc === 0 || (!g.isEmpty(under) && g.area(g.diff(ring, g.offset(under, o.outerWallWidthMm))) < COLUMN_MIN_MM2)) { landed = true; break; }
          }
          /* a cup that closes before it reaches the tree would hang its last ring in the air: none is built (a rim's ring narrows from both
             sides and closed over air) */
          if (typeof process !== 'undefined' && process.env && process.env.NSO_CUP_DEBUG) { var bb = g.bbox ? g.bbox(C0) : null; console.log('cup ' + P.name + ' z ' + SP[ic].printZ.toFixed(3) + ' piece ' + g.area(pc).toFixed(2) + ' C0 ' + g.area(C0).toFixed(2) + ' far ' + g.area(far).toFixed(2) + ' rings ' + rings.length + (rings.length ? ' down to z ' + SP[rings[rings.length - 1].j].printZ.toFixed(3) : '') + (landed ? ' LANDED' : ' dropped') + ' ' + JSON.stringify(g.polys(C0).map(function (Q) { var x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; Q.forEach(function (v) { x0 = Math.min(x0, v[0]); x1 = Math.max(x1, v[0]); y0 = Math.min(y0, v[1]); y1 = Math.max(y1, v[1]); }); return [+x0.toFixed(1), +x1.toFixed(1), +y0.toFixed(1), +y1.toFixed(1)]; }))); }
          /* every ring stands on what is under it: from the landing up, a ring keeps only what is within COLUMN_CUP_HOLD_MM of the ring or the
             tree under it - a band narrowing from both sides (a horseshoe of rim) closes over the air, and that much of it is not built */
          if (landed) {
            var kept = [];
            for (var rr = rings.length - 1; rr >= 0; rr--) {
              var rg = rings[rr], belowJ = rg.j > 0 ? P.S[rg.j - 1] : null;
              if (rr < rings.length - 1) {
                var prev = kept.length ? kept[kept.length - 1] : null;
                var rest = prev && prev.j === rg.j - 1 ? (g.isEmpty(belowJ) ? prev.ring : g.union(belowJ, prev.ring)) : belowJ;
                rg = { j: rg.j, ring: g.isEmpty(rest) ? null : g.dropSmall(g.inter(rg.ring, g.offset(rest, COLUMN_CUP_HOLD_MM)), COLUMN_MIN_MM2) };
                if (!rg.ring || g.isEmpty(rg.ring)) break;
              }
              kept.push(rg);
            }
            /* ...and a cup whose rings stop short of the stack holds nothing: its kept rings were a slab a layer under the stack, the air between them
               (the Negative Sphere2's horseshoe ends) - all or nothing */
            if (kept.length === rings.length) kept.forEach(function (r) { P.S[r.j] = g.isEmpty(P.S[r.j]) ? r.ring : g.union(P.S[r.j], r.ring); });
          }
        });
      }
    }
    if (typeof process !== 'undefined' && process.env && process.env.NSO_COLUMN_DEBUG) {
      var A = function (cs) { return cs && !g.isEmpty(cs) ? g.area(cs).toFixed(2) : '-'; };
      console.log('column rule ' + P.name + ' (' + (host ? host.name : 'all parts') + '): footprint ' + A(F) + ' mm2');
      for (var i6 = 0; i6 < n; i6++) if (SP[i6].printZ > +process.env.NSO_COLUMN_DEBUG) console.log('  z ' + SP[i6].printZ.toFixed(3) + ' S ' + A(P.S[i6]) + ' blocked∩F ' + A(blocked[i6] ? g.inter(F, blocked[i6]) : null) + ' contact∩F ' + A(contact[i6] ? g.inter(F, contact[i6]) : null) + ' I ' + A(I[i6]) + ' T ' + A(T[i6]));
    }
    P.col = { I: I, T: T, D: D, R0: R0, NI: NI, NT: NT, footprint: F, blocked: blocked, blockedHard: blockedHard, rank: rank, exactTop: exactTop };
  }

  /* the stack laid: each of a layer's regions one loop round its edge (half a line in) and a zig-zag inside it at Bambu's interface
     pitch (a line and 0.04), the first layer of a stack at 110 degrees; every path outside the stack is Support.
     SQUARE TO THE BRIDGE (Bambu Studio 02.09, the owner's mouse1 slice: transition 90, then 93.6 / 3.6 / 93.6 under a bridge at 3.6; the
     owner: "every interface is square from the bridge above - parallel lines weld easier"): above its first layer a stack takes the angle
     of the part's layer that bridges its top - the top layer square to it, and so on down, one turn a layer. */
  var STUDIO36_DEG = 3.6;   /* Studio 02.09's bridge over the owner's mouse1 supports, and the stack's turn under it (layers 210 - 219) */
  function columnType(g, P, SP, o, host, planes, hostStacks) {
    if (P.gapMm != null) o = Object.assign({}, o, { supportGapMm: P.gapMm });          /* the support's own top gap */
    if (P.optOver) o = Object.assign({}, o, P.optOver);                                  /* ...and its own interface */
    var wI = o.supportWidthMm > 0 ? o.supportWidthMm : o.infillWidthMm, pitch = wI + 0.04, aD = (o.infillDirectionDeg || 45) * Math.PI / 180;
    var counts = { 'Support': 0, 'Support transition': 0, 'Support interface': 0 }, stackIdx = [], regs = [], sheets = [], up = [];
    var NI = P.col.NI, NT = P.col.NT;
    P.layers.forEach(function (L, j) {
      var I = P.col.I[j], T = P.col.T[j];
      var R = I && T ? g.union(I, T) : I || T;
      regs[j] = R;
      stackIdx[j] = R && j > 0 && regs[j - 1] && g.area(g.inter(R, regs[j - 1])) > 0.05 ? stackIdx[j - 1] + 1 : 0;
    });
    /* how many of the stack's layers lie over each one, and the angle of the part's layer on its top (the solid fill's: infillDirectionDeg, turned a
       quarter on every other layer - its Bridge over the stack is laid at it) */
    /* the lowest stack under the part - any of its supports' (a stack has one owner: the 2x Oblique's second tree owned none, and every one of its
       rings stood hollow - the owner's "the tips are still not complete on the other tree") */
    var tubeFillFrom = null, hostFillFrom = null;
    (hostStacks || []).forEach(function (st) { var zf = st.zb - COLUMN_TUBE_FILL_BELOW_MM; if (tubeFillFrom == null || zf < tubeFillFrom) tubeFillFrom = zf; if (hostFillFrom == null || zf < hostFillFrom) hostFillFrom = zf; });
    for (var jf = 0; jf < P.layers.length; jf++) if (regs[jf] && !g.isEmpty(regs[jf])) { var zf2 = SP[jf].printZ - SP[jf].h - COLUMN_TUBE_FILL_BELOW_MM; if (tubeFillFrom == null || zf2 < tubeFillFrom) tubeFillFrom = zf2; break; }
    for (var ju = P.layers.length - 1; ju >= 0; ju--) up[ju] = regs[ju] && ju + 1 < P.layers.length && regs[ju + 1] && stackIdx[ju + 1] === stackIdx[ju] + 1 ? up[ju + 1] + 1 : 0;
    var PLh = (host && host.planes) || planes, dirB = (o.infillDirectionDeg || 0) * Math.PI / 180;
    /* the bridge over a stack's top: the lowest of the part's layers over it (within 1.5 mm) whose Bridge / Bottom surface lines cross the top's
       region - their own direction (the longest run's), so a slope's or a dome's stack takes the layer that really rests on it, gap or none;
       else the part's first layer a gap over the top, by the solid fill's turn */
    var bridgeMemo = {};
    function bridgeAngleOver(jt) {
      if (bridgeMemo[jt] !== undefined) return bridgeMemo[jt];
      var res = null, zt = SP[jt].printZ, Rt = regs[jt];
      var HL = host && host.layers;
      if (HL && Rt && PLh) {
        var Rtp = g.polys(g.offset(Rt, 0.2));
        for (var ih = 0; ih < PLh.length && res == null; ih++) {
          if (!(PLh[ih].printZ > zt + 1e-6) || PLh[ih].printZ > zt + 1.5) continue;
          var Lh = HL[ih], bestL = 0;
          if (!Lh || !Lh.paths) continue;
          Lh.paths.forEach(function (pth) {
            if (pth.feature !== 'Bridge' && pth.feature !== 'Bottom surface') return;
            for (var q = 1; q < pth.pts.length; q++) {
              var a = pth.pts[q - 1], b = pth.pts[q], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
              if (l > bestL && inside(Rtp, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2)) { bestL = l; res = Math.atan2(b[1] - a[1], b[0] - a[0]); }
            }
          });
          if (res != null && bestL < 0.6) res = null;                       /* a stub is no direction */
        }
      }
      if (res == null && PLh && PLh.length) {
        var zg = zt + (o.supportGapMm || 0);                                  /* the part's first layer over the stack is a gap over its top */
        for (var ig = 0; ig < PLh.length; ig++) if (PLh[ig].printZ - PLh[ig].h >= zg - 1e-6) { res = ig % 2 === 0 ? dirB : dirB + Math.PI / 2; break; }
      }
      bridgeMemo[jt] = res;
      return res;
    }
    P.layers.forEach(function (L, j) {
      var I = P.col.I[j], T = P.col.T[j], R = regs[j];
      /* EXACT GAP (o.supportGapExact): on the shared grid a contact's top is anchored where it leaves the gap to the dot (the underside less the
         gap), so the support's own grid (supportGrid) ends its stretch there - not on the part layer under it, which rounds every gap up to whole
         part layers (0.21 - 0.40 all printed 0.4 at 0.2 mm layers; the owner's CR-TPU ladder, 2026-11-25) */
      var zTop = SP[j].printZ;
      if (o.supportGapExact && !P.planes && P.col.exactTop && P.col.exactTop[j] != null && P.col.exactTop[j] > zTop) zTop = P.col.exactTop[j];
      if (P.col.R0[j]) sheets.push({ topLayer: j, zLo: SP[Math.max(0, j - NI - NT + 1)].printZ - SP[Math.max(0, j - NI - NT + 1)].h, zHi: zTop, areaMm2: g.area(P.col.R0[j]), tips: 0 });
      var out = [];
      var Rp = R ? g.polys(g.offset(R, 1e-3)) : [];
      L.paths.forEach(function (p) {
        if (p.colPlate) { out.push(p); return; }
        if (!Rp.length) { p.feature = 'Support'; out.push(p); return; }
        /* the tree's paths outside the stack: a path is cut where it runs into a region (the region's own loop replaces the wall there) */
        var pts = p.pts, np = pts.length, m = p.closed ? np : np - 1, dense = [];
        for (var e = 0; e < m; e++) {
          var a = pts[e], b = pts[(e + 1) % np], l = Math.hypot(b[0] - a[0], b[1] - a[1]), ns = Math.max(1, Math.ceil(l / 0.2));
          for (var q = 0; q < ns; q++) dense.push([a[0] + (b[0] - a[0]) * q / ns, a[1] + (b[1] - a[1]) * q / ns]);
        }
        if (!p.closed && np) dense.push(pts[np - 1]);
        var inn = dense.map(function (pt) { return inside(Rp, pt[0], pt[1]); });
        if (!inn.some(Boolean)) { p.feature = 'Support'; out.push(p); return; }
        var run = [];
        /* ...and a run shorter than a millimetre is no line (a dab where a ring's cut ends meet the stack: the owner's "patches") */
        var flush = function () { var lr = 0; for (var qq = 1; qq < run.length; qq++) lr += Math.hypot(run[qq][0] - run[qq - 1][0], run[qq][1] - run[qq - 1][1]); if (run.length >= 2 && lr >= 1) { var np2 = {}; Object.keys(p).forEach(function (kk) { np2[kk] = p[kk]; }); np2.pts = run; np2.closed = false; np2.feature = 'Support'; out.push(np2); } run = []; };
        for (var q2 = 0; q2 < dense.length; q2++) { if (inn[q2]) flush(); else run.push(dense[q2]); }
        if (p.closed && run.length && !inn[0]) { run.push(dense[0]); }
        flush();
      });
      if (R) {
        var mode = o.supportInterfaceAngle || 'bridge', ang;
        if (mode === 'studio36') ang = stackIdx[j] === 0 ? Math.PI / 2 : (STUDIO36_DEG * Math.PI / 180) + Math.PI / 2 + (up[j] % 2) * Math.PI / 2;
        else if (mode === 'straight') ang = Math.PI / 2 + (stackIdx[j] === 0 ? 0 : (up[j] % 2) * Math.PI / 2);      /* (the top square to the bridge at 0, a quarter turn a layer down) */
        else if (mode === 'profile') ang = stackIdx[j] === 0 ? ((o.supportAngleDeg || 0) + 90) * Math.PI / 180 : ((o.bridgeAngleDeg || STUDIO36_DEG) + 90 + (up[j] % 2) * 90) * Math.PI / 180;
        else if (mode === 'crosshatch') ang = stackIdx[j] === 0 ? 110 * Math.PI / 180 : (stackIdx[j] % 2 === 1 ? aD : aD + Math.PI / 2);
        else {
          var bA = stackIdx[j] > 0 ? bridgeAngleOver(j + up[j]) : null;
          ang = stackIdx[j] === 0 ? 110 * Math.PI / 180 : bA != null ? bA + Math.PI / 2 + (up[j] % 2) * Math.PI / 2 : (stackIdx[j] % 2 === 1 ? aD : aD + Math.PI / 2);
        }
        [[I, 'Support interface'], [T, 'Support transition']].forEach(function (rg) {
          if (!rg[0]) return;
          g.parts(rg[0]).forEach(function (pc) {
            var loops = columnLoops(g, pc, wI, P.col.blockedHard[j]);
            loops.forEach(function (ring) { if (ring.length > 2) out.push({ feature: rg[1], width: wI, closed: true, pts: ring, typed: true, colPlate: true }); });
          });
          var inner = g.offset(rg[0], -(wI / 2 + COLUMN_FILL_IN_MM));
          if (g.isEmpty(inner)) return;
          /* 'profile' (Bambu's rule): each point turns by its own depth under the contact over it (columnRule's ranks), not the region's -
             a slope's stack is a top contact all the way up (Bambu's 2x Oblique: 135 on every 0.2 layer), the flat sheet under it one turn a
             layer; a stack's lowest layer (its last rank) at support_angle + 90 */
          var fills = [[inner, ang]];
          if (mode === 'profile' && P.col.rank && P.col.rank[j]) {
            fills = [];
            var rem = inner, RK = P.col.rank[j];
            for (var r = 0; r < RK.length && !g.isEmpty(rem); r++) {
              if (!RK[r]) continue;
              var pcR = g.inter(rem, RK[r]);
              if (g.isEmpty(pcR)) continue;
              rem = g.diff(rem, RK[r]);
              g.parts(pcR).forEach(function (q) {
                var first = r === RK.length - 1;
                fills.push([q, first ? ((o.supportAngleDeg || 0) + 90) * Math.PI / 180 : ((o.bridgeAngleDeg || STUDIO36_DEG) + 90 + (r % 2) * 90) * Math.PI / 180]);
              });
            }
            if (!g.isEmpty(rem)) fills.push([rem, ang]);
          }
          /* the profile's interface spacing (support_interface_spacing: the gap between lines) over a bead's spacing - 0.5 lays them 0.86 apart,
             Bambu's own on the owner's P1S print that released clean; 0.1 the 0.46 of the dense sheet. Without one, the dense sheet's line + 0.04 */
          var pj = o.supportInterfaceSpacingMm != null ? spacingOf(wI, SP[j].h || 0.2) + o.supportInterfaceSpacingMm : pitch;
          var hullR = g.polys(g.offset(rg[0], 1e-3));
          /* THE INTERFACE PATTERN (Bambu's Interface pattern; 'default' is the angle rule above): Rectilinear lays every layer of a stack one way
             (the stack's first layer's), Rectilinear interlaced turns a quarter a layer, Grid lays both ways on every layer at twice the spacing,
             Concentric rings in from the region's edge */
          var ipat = o.supportInterfacePattern || 'default';
          if (ipat !== 'default') {
            var a0 = mode === 'profile' ? ((o.supportAngleDeg || 0) + 90) * Math.PI / 180 : mode === 'studio36' || mode === 'straight' ? Math.PI / 2 : 110 * Math.PI / 180;
            if (ipat === 'concentric') {
              concentricFill(g, inner, wI, SP[j].h || 0.2, pj, false, null).forEach(function (pth) {
                if (pth.pts.length > 1) out.push({ feature: rg[1], width: wI, closed: !!pth.closed, pts: pth.pts, sheetFill: true, colPlate: true });
              });
              return;
            }
            fills = ipat === 'grid' ? [[inner, a0, 2 * pj], [inner, a0 + Math.PI / 2, 2 * pj]]
              : ipat === 'rectilinear_interlaced' ? [[inner, a0 + (stackIdx[j] % 2) * Math.PI / 2]] : [[inner, a0]];
          }
          fills.forEach(function (fl) {
            if (fl[2]) { var sg2 = scanFill(g.polys(fl[0]), fl[1], fl[2], 0); if (sg2.length) connect(sg2, 3 * fl[2], hullR).forEach(function (pth) { out.push({ feature: rg[1], width: wI, closed: false, pts: pth.pts, sheetFill: true, colPlate: true }); }); return; }
            var segs = scanFill(g.polys(fl[0]), fl[1], pj, 0);
            if (segs.length) connect(segs, 3 * pj, hullR).forEach(function (pth) {
              out.push({ feature: rg[1], width: wI, closed: false, pts: pth.pts, sheetFill: true, colPlate: true });
            });
          });
        });
      }
      /* LINES INSIDE THE TUBE NEAR THE TOP (the owner's 2x Oblique against Bambu's: "both should have been within the tube"). Bambu's branch rings
         carry its base pattern inside - rectilinear, a line or two across a ring - in half its rings from the stack's foot up and seldom lower; ours
         were hollow, and the cup drew the lines outside the tube instead. From COLUMN_TUBE_FILL_BELOW_MM under the lowest stack of the part's
         supports, each tree piece is crossed at COLUMN_TUBE_FILL_PITCH_MM at one angle (each layer's lines on the last's) */
      /* THE BASE PATTERN (Bambu's Base pattern and its spacing): 'hollow' the walls alone; 'rectilinear' lines through every piece of the tree on
         every layer, one way (Pattern angle), each layer's on the last's; 'rectilinear-grid' both ways; 'default' the ring lines below */
      var bpat = o.supportBasePattern || 'default', bPitch = o.supportBaseSpacingMm > 0 ? o.supportBaseSpacingMm : COLUMN_TUBE_FILL_PITCH_MM;
      if ((bpat === 'rectilinear' || bpat === 'rectilinear-grid') && !g.isEmpty(P.S[j])) {
        var treeB = R ? g.diff(P.S[j], R) : P.S[j], inB = g.isEmpty(treeB) ? treeB : g.offset(treeB, -wI * 0.75), aB = (o.supportAngleDeg || 0) * Math.PI / 180;
        if (!g.isEmpty(inB)) (bpat === 'rectilinear-grid' ? [aB, aB + Math.PI / 2] : [aB]).forEach(function (ab) {
          scanFill(g.polys(inB), ab, bPitch, 0).forEach(function (sg) {
            if (Math.hypot(sg.b[0] - sg.a[0], sg.b[1] - sg.a[1]) >= 1) out.push({ feature: 'Support', width: wI, closed: false, pts: [sg.a, sg.b], sheetFill: true, colPlate: true });
          });
        });
      }
      if (bpat === 'default' && tubeFillFrom != null && SP[j].printZ >= tubeFillFrom && !g.isEmpty(P.S[j])) {
        var treeJ = R ? g.diff(P.S[j], R) : P.S[j];
        if (!g.isEmpty(treeJ)) g.parts(treeJ).forEach(function (pc) {
          var inC = g.offset(pc, -wI * 0.5);
          if (g.isEmpty(inC)) return;
          if (pc.area() > COLUMN_TUBE_RING_MAX_MM2) return;                     /* no ring: branches joined into one body, hollow */
          /* ...and only a ring UNDER A STACK: one of this support's own stacks within COLUMN_TUBE_FILL_BELOW_MM over it (a support that holds a low
             rim and a high plate started every ring's lines at the low rim's height - deep under the high plate, over hollow), or - a tree that owns
             no stack - from the lowest of the part's other supports', as before */
          var under = hostFillFrom != null && SP[j].printZ >= hostFillFrom;
          for (var jj = j + 1; !under && jj < P.layers.length && SP[jj].printZ - SP[jj].h - SP[j].printZ <= COLUMN_TUBE_FILL_BELOW_MM + 1e-6; jj++)
            if (regs[jj] && !g.isEmpty(regs[jj]) && g.area(g.inter(regs[jj], g.offset(pc, 0.5))) > 0.05) under = true;
          if (!under) return;
          var cs2 = scanFill(g.polys(inC), aD, bPitch, 0), got = 0;
          cs2.forEach(function (sg) {
            var a0 = sg.a, b0 = sg.b;
            var lnF = Math.hypot(b0[0] - a0[0], b0[1] - a0[1]);
            if (lnF > COLUMN_TUBE_FILL_MAX_MM) { got++; return; }      /* no ring: a body of branches joined, hollow - a line across it would lie over air */
            if (lnF >= 1) { out.push({ feature: 'Support', width: wI, closed: false, pts: [a0, b0], sheetFill: true, colPlate: true }); got++; }
          });
          /* A RING THE GRID MISSES (the owner: "the tips are still not complete" - a tip's ring is 1.5 - 2 mm across, the grid's lines 2.5 apart, and
             most tips' rings stood hollow up to the stack): one line across its middle, on a COLUMN_TUBE_MID_SNAP_MM grid so a straight tip's lines
             lie on one another, as Bambu lays a line in every lobe */
          if (!got) {
            var cA = Math.cos(aD), sA = Math.sin(aD), yLo = Infinity, yHi = -Infinity;
            g.polys(inC).forEach(function (pl) { pl.forEach(function (q) { var yr = -q[0] * sA + q[1] * cA; if (yr < yLo) yLo = yr; if (yr > yHi) yHi = yr; }); });
            var yMid = Math.round((yLo + yHi) / 2 / COLUMN_TUBE_MID_SNAP_MM) * COLUMN_TUBE_MID_SNAP_MM;
            if (!(yMid > yLo && yMid < yHi)) yMid = (yLo + yHi) / 2;
            scanFill(g.polys(inC), aD, 1e6, yMid).forEach(function (sg) {
              var lnM = Math.hypot(sg.b[0] - sg.a[0], sg.b[1] - sg.a[1]);
              if (lnM >= COLUMN_TUBE_MID_MIN_MM && lnM <= COLUMN_TUBE_FILL_MAX_MM) out.push({ feature: 'Support', width: wI, closed: false, pts: [sg.a, sg.b], sheetFill: true, colPlate: true });
            });
          }
        });
      }
      var Dj = P.col.D && P.col.D[j];
      if (Dj) {
        var dIn = g.offset(Dj, -wI);
        if (!g.isEmpty(dIn)) {
          var dsegs = scanFill(g.polys(dIn), stackIdx[j] % 2 ? aD : aD + Math.PI / 2, COLUMN_BASE_PITCH_MM, 0);
          if (dsegs.length) connect(dsegs, 1.5 * COLUMN_BASE_PITCH_MM, g.polys(g.offset(Dj, 1e-3))).forEach(function (pth) {
            out.push({ feature: 'Support', width: wI, closed: false, pts: pth.pts, sheetFill: true, colPlate: true });
          });
        }
      }
      out.forEach(function (p) { p.overhangMm = p.overhangMm || 0; p.overhangRuns = p.overhangRuns || []; counts[p.feature] = (counts[p.feature] || 0) + 1; });
      L.paths = out;
    });
    if (P.slab) slabFeet(g, P, wI, SP);
    if (typeof process !== 'undefined' && process.env && process.env.NSO_COLUMN_DEBUG) console.log('column sheets ' + P.name + ' (' + (P.planes ? 'own grid' : 'shared grid') + '): tops at ' + sheets.map(function (sh) { return sh.zHi.toFixed(3) + ' (' + sh.areaMm2.toFixed(2) + ' mm2)'; }).join(', '));
    P.sheet = {
      hostName: host ? host.name : null, hostFound: !!host, sheets: sheets, tips: 0,
      zLo: sheets.length ? Math.min.apply(null, sheets.map(function (s) { return s.zLo; })) : null,
      zHi: sheets.length ? Math.max.apply(null, sheets.map(function (s) { return s.zHi; })) : null,
      pathCounts: counts, overhangPaths: { 'Support': 0, 'Support transition': 0, 'Support interface': 0 }, overhangMm: { 'Support': 0, 'Support transition': 0, 'Support interface': 0 },
      rule: 'column'
    };
  }
  function typeSupports(g, perObject, planes, o, minOver) {
    var C = CONSTANTS.supportSheet;
    var NI = o.supportInterfaceLayers != null ? o.supportInterfaceLayers : C.interfaceLayers, NT = C.transitionLayers, R = C.closeMm;   /* o.supportInterfaceLayers: a sheet built with more (sheet() opts.interfaceLayers) */
    var gap = o.supportGapMm, w = o.outerWallWidthMm;
    /* a top may lie a layer further under the host than a sheet does: a
       stair's band stands its back edge up to 0.55 mm under the part (its
       width in whole beads), so the one a layer lands on can lie a layer
       further below it (C.stairLayers) */
    var stairHOf = function (SP) { return (C.stairLayers || 0) * (SP.length ? SP[SP.length - 1].h : 0.2); };
    var parts = perObject.filter(function (Q) { return Q.role === 'part'; });
    /* the column rule's stacks of every support, by the part they hold (columnType's tube fill reads the part's lowest) */
    var stacksBy = {};
    perObject.forEach(function (Q) {
      if (Q.role !== 'support' || !Q.col) return;
      var SPq = Q.planes || planes, arr = stacksBy[Q.hostKey != null ? Q.hostKey : '*'] || (stacksBy[Q.hostKey != null ? Q.hostKey : '*'] = []);
      for (var jq = 0; jq < Q.layers.length; jq++) if ((Q.col.I[jq] && !g.isEmpty(Q.col.I[jq])) || (Q.col.T[jq] && !g.isEmpty(Q.col.T[jq]))) { arr.push({ z: SPq[jq].printZ, zb: SPq[jq].printZ - SPq[jq].h }); break; }
    });
    perObject.forEach(function (P) {
      if (P.role !== 'support') return;
      var SP = P.planes || planes;                                             // this support's own layers, and `planes` the part's
      var n = SP.length, stairH = stairHOf(SP);
      var gap = P.gapMm != null ? P.gapMm : o.supportGapMm;                    /* the support's own top gap */
      var host = P.hostKey != null ? parts.find(function (Q) { return Q.key != null && Q.key === P.hostKey; }) || null : null;
      var hosts = host ? [host] : parts;
      P.host = host;
      var feet = [];
      P.footAt = function (i) {
        if (i < 0 || i >= n || g.isEmpty(P.S[i])) return g.empty();
        if (!feet[i]) feet[i] = g.offset(g.offset(P.S[i], R), -R);
        return feet[i];
      };
      if (P.col) { columnType(g, P, SP, o, host, planes, stacksBy[P.hostKey != null ? P.hostKey : '*']); return; }
      var tops = [], held = {};
      /* a footprint with its holes filled: what lies OUTSIDE a layer, not in
         a channel of it */
      function filled(cs) {
        return g.isEmpty(cs) ? cs : g.of(g.polys(cs).filter(function (Pl) {
          var a2 = 0;
          for (var q = 0; q < Pl.length; q++) { var u = Pl[q], v = Pl[(q + 1) % Pl.length]; a2 += u[0] * v[1] - v[0] * u[1]; }
          return a2 > 0;
        }), 'Positive');
      }
      /* the part of layer i under the host's sections `over` - closed, less
         `cover` grown by half a line, opened by half a line */
      /* the test before the islands, kept by layer and host union (both of a layer's exposedParts ask it) */
      var reachMemo = new WeakMap();
      function reaches(i, H) {
        var m = reachMemo.get(H);
        if (!m) { m = {}; reachMemo.set(H, m); }
        if (!(i in m)) m[i] = g.area(g.inter(P.S[i], H)) > 1e-6;
        return m[i];
      }
      /* `cover` may be a function: it is made only when the layer reaches under the host (most do not) */
      function topUnder(i, over, cover, grow, open) {
        if (open == null) open = w / 2;
        var H = g.unionAll(over.map(function (x) { return x.cs; }));
        // most layers reach under no host at all: one test, before the islands
        if (!reaches(i, H)) return null;
        var isl = g.parts(P.S[i]).filter(function (p) { return g.area(g.inter(p, H)) > 1e-6; });
        if (!isl.length) return null;
        var t = g.offset(g.offset(g.unionAll(isl), R), -R);
        if (typeof cover === 'function') cover = cover();
        t = g.diff(t, g.offset(cover, grow));
        t = g.dropSmall(g.offset(g.offset(t, -open), open), minOver);
        return g.isEmpty(t) ? null : t;
      }
      /* the part of a layer under the host that its next layer does not
         cover: within closeMm of that layer is covered (a flat sheet's I1,
         lines across, reaches past I2's closed footprint by more than half a
         line - the coupon's leg at z 6.00 read as a top, T T I I became
         T I I I); OUTSIDE the next layer's filled outline only a quarter line
         of it is, where that part lies under a slope (sloped(): a stair's next band stands
         a little up the slope, and closeMm of it hid the band's exposed
         edge) */
      function exposedParts(i, over) {
        return { a: topUnder(i, over, function () { return P.footAt(i + 1); }, R), b: sloped(topUnder(i, over, function () { return filled(P.footAt(i + 1)); }, w / 4, w / 4), i) };
      }
      /* of a stair's tops (the two allowances: against a quarter line of the
         next layer and opened by a quarter line, as a band one line wide
         shows an edge narrower than a line - the arc at z 38.20: 0.33 mm),
         the islands under a SLOPED underside: the first layer of the part
         over one covers only some of it (a band's edge lies under the
         part's overhang, which steps up the slope a layer at a time), and it
         runs C.stairRunMm or more. Under a flat ceiling the first layer over
         it covers it whole - the coupon's leg at z 6.20, where the tops of
         two tips cut at the gap beside its sheet (2.3 x 0.8 mm) read as a
         top and made T T I I read T I I I. */
      function sloped(cs, i) {
        if (!cs) return null;
        var ks = layersOverX(SP, i, planes, gap + stairH);
        var keep = g.parts(cs).filter(function (pc) {
          var bb = [Infinity, Infinity, -Infinity, -Infinity], A = g.area(pc);
          g.polys(pc).forEach(function (Q) { Q.forEach(function (q) { bb[0] = Math.min(bb[0], q[0]); bb[1] = Math.min(bb[1], q[1]); bb[2] = Math.max(bb[2], q[0]); bb[3] = Math.max(bb[3], q[1]); }); });
          if (!(Math.max(bb[2] - bb[0], bb[3] - bb[1]) >= C.stairRunMm) || !(A > 0)) return false;
          for (var n = 0; n < ks.length; n++) {
            var cov = 0;
            hosts.forEach(function (Q) { if (!g.isEmpty(Q.S[ks[n]])) cov += g.area(g.inter(pc, Q.S[ks[n]])); });
            /* a ceiling that covers it whole is a flat ceiling's when it stands the gap over it (the host's first layer over a flat sheet); it is air's, and the
               island a top, when it stands well further over (the Negative Sphere apex's ring, ceiling 0.4 mm over it) */
            if (cov > 1e-6) return cov / A < C.stairCoverShare || planes[ks[n]].printZ - planes[ks[n]].h - SP[i].printZ > gap + stairH / 2 + 1e-6;
          }
          return false;
        });
        return keep.length ? g.unionAll(keep) : null;
      }
      function overAt(i, d) {
        var over = [];
        layersOverX(SP, i, planes, d).forEach(function (k) {
          hosts.forEach(function (Q) { if (!g.isEmpty(Q.S[k])) over.push({ Q: Q, cs: Q.S[k] }); });
        });
        return over;
      }
      var topsF = [], topsS = [];
      for (var i = 0; i < n; i++) {
        tops.push(null); topsF.push(null); topsS.push(null);
        if (g.isEmpty(P.S[i])) continue;
        var over = overAt(i, gap);
        var ep = over.length ? exposedParts(i, over) : { a: null, b: null };
        var t = ep.a && ep.b ? g.union(ep.a, ep.b) : ep.a || ep.b, tS = ep.b;
        /* A STAIR'S STRIP (C.stairLayers): a band whole beads wide, so the
           one a layer of the part lands on can lie a layer further
           under it than a sheet does - a top there too, where it is OUTSIDE
           the support's next layer (a flat sheet's I1 seen through a channel
           of I2 is not) */
        if (stairH > 0) {
          var deep = overAt(i, gap + stairH);
          if (deep.length > over.length) {
            var t2 = sloped(topUnder(i, deep, function () { return filled(P.footAt(i + 1)); }, w / 4, w / 4), i);
            if (t2) { t = t ? g.union(t, t2) : t2; tS = tS ? g.union(tS, t2) : t2; over = deep; }
          }
        }
        if (!t) continue;
        tops[i] = t; topsS[i] = tS;
        topsF[i] = ep.a;
        over.forEach(function (x) { if (!g.isEmpty(g.inter(x.cs, t))) held[x.Q.id] = x.Q; });
      }
      // Each top down through its stack: a layer's islands that overlap the
      // sheet's islands on the layer above are the sheet's (each layer's lines
      // cross the ones above), for NI + NT layers; the islands under the last
      // that overlap it are its tips.
      var reachMm = gap + (NI + NT + 2) * (SP.length ? SP[SP.length - 1].h : 0.2);
      function underPart(j, U) {
        var over = overAt(j, reachMm);
        if (!over.length) return false;
        var H = g.unionAll(over.map(function (x) { return x.cs; })), a = g.area(U);
        return a > 0 && g.area(g.inter(U, H)) >= 0.5 * a;
      }
      var zones = P.layers.map(function () { return { i: [], t: [], is: [], ts: [] }; });
      var sheets = [];
      tops.forEach(function (tAll, i0) {
        if (!tAll) return;
        var lowest = i0, tipsN = 0, mLast = 0;
        /* a flat sheet's top and a stair's strip are walked down apart: the stair's zones are held to the part's nearness below (STAIR ZONES) */
        [{ cs: topsF[i0], stair: false }, { cs: topsS[i0], stair: true }].forEach(function (comp) {
        var t = comp.cs;
        if (!t || g.isEmpty(t)) return;
        var lvl = g.parts(P.S[i0]).filter(function (p) { return !g.isEmpty(g.inter(p, t)); });
        var lo = i0, m = 0, prevFoot = null;
        /* past NI + NT the transition runs on while a layer repeats the
           footprint of the one over it: a stair's strips stand several
           layers alike where the slope is steep (the run under a top is the
           same sheet, as T1 and T2 are) */
        for (; lvl.length; m++) {
          var j = i0 - m, U = g.unionAll(lvl), foot = g.offset(g.offset(U, R), -R);
          if (m >= NI + NT && !(prevFoot && g.area(g.diff(foot, prevFoot)) + g.area(g.diff(prevFoot, foot)) <= w * w)) break;
          /* ...and only while it lies under the part: a column or a crown's body stands the same layer after layer, and is the tree under
             the sheet, not the sheet - Support, as Bambu's tree is, where the stair's strips stand alike on a steep wall only within reach */
          if (m >= NI + NT && !underPart(j, U)) break;
          (comp.stair ? (m < NI ? zones[j].is : zones[j].ts) : (m < NI ? zones[j].i : zones[j].t)).push(U);
          zones[j].topI = Math.max(zones[j].topI == null ? 0 : zones[j].topI, i0);
          lo = j; prevFoot = foot;
          if (j - 1 < 0) { lvl = []; break; }
          lvl = g.parts(P.S[j - 1]).filter(function (p) { return g.area(g.inter(p, U)) > 1e-6; });
        }
        lowest = Math.min(lowest, lo); mLast = Math.max(mLast, m); tipsN = Math.max(tipsN, m >= NI + NT ? lvl.length : 0);
        });
        sheets.push({ topLayer: i0, zLo: SP[lowest].printZ - SP[lowest].h, zHi: SP[i0].printZ,
                      areaMm2: g.area(tAll), tips: tipsN });
      });
      /* A DOME'S FLANK: AN INTERFACE DEEPER THAN ITS REACH STEPS DOWN (Bambu's rule: the NI layers under the part's underside are interface, the NT under those transition, and a cell
         with the part further over it than that is the tree's; the walk's transition stays as it is). The walk down from a top finds a stack's ring only where it is wider than a line; a flank steps a few tenths
         of a mm a layer, so the walk typed its whole disc one way (Circular z 8.52: 69 mm of interface to Bambu's 39). The plate's fringe, where no part is over it at all,
         keeps the type the walk gave it. */
      var ZONE_REACH_TRIM_MM = 0.1, ZONE_FAR_MM = 3, ZONE_DOME_TRIM_MM = 0.2, DOME_PLATEAU_RATIO = 1.11;
      for (var jz = 0; jz < SP.length; jz++) {
        if (g.isEmpty(P.S[jz]) || !zones[jz] || !(zones[jz].i.length || zones[jz].t.length)) continue;
        var hj = SP[jz].h, hostUat = function (jj, X) {
          var parts = [];
          layersOverX(SP, jj, planes, X).forEach(function (k) { hosts.forEach(function (Q) { if (!g.isEmpty(Q.S[k])) parts.push(Q.S[k]); }); });
          return parts.length ? g.unionAll(parts) : g.empty();
        }, hostU = function (X) { return hostUat(jz, X); };
        /* UNDER A DOME THE INTERFACE'S REACH IS SHORTER: the part over a stack's top grows from the interface's reach to the transition's (a dome: 1.15 x in area on the Sphere; a flat floor 1.0), and
           Bambu's interface there is the inner part only (the Sphere's plate at 9.32: transition outside R 2.4, interface in it; ours was all interface) */
        var tjz = zones[jz].topI != null ? zones[jz].topI : jz, hjt = SP[tjz].h, trimI = ZONE_REACH_TRIM_MM;
        if (ZONE_DOME_TRIM_MM > 0) {
          var aI1 = hostUat(tjz, gap + (NI - 1) * hjt - ZONE_REACH_TRIM_MM), aT1 = hostUat(tjz, gap + (NI + NT - 1) * hjt - ZONE_REACH_TRIM_MM);
          if (!g.isEmpty(aI1) && !g.isEmpty(aT1) && g.area(aT1) > DOME_PLATEAU_RATIO * g.area(aI1)) trimI = ZONE_DOME_TRIM_MM;
        }
        var UI = hostU(gap + (NI - 1) * hj - trimI), UT = hostU(gap + (NI + NT - 1) * hj - ZONE_REACH_TRIM_MM), UF = hostU(ZONE_FAR_MM);
        var oI = zones[jz].i.length ? g.unionAll(zones[jz].i) : g.empty(), oT = zones[jz].t.length ? g.unionAll(zones[jz].t) : g.empty();
        var keep = g.diff(g.union(oI, oT), g.diff(UF, UT)), fr = g.diff(keep, UT);
        var nI = g.union(g.inter(g.inter(keep, UI), oI), g.inter(fr, oI));                   /* a walk's transition stays transition: only an interface that lies deeper than the reach steps down */
        var nT = g.diff(keep, nI);
        nI = g.dropSmall(nI, 0.05); nT = g.dropSmall(nT, 0.05);
        zones[jz].i = g.isEmpty(nI) ? [] : [nI]; zones[jz].t = g.isEmpty(nT) ? [] : [nT];
      }
      var counts = { 'Support': 0, 'Support transition': 0, 'Support interface': 0 };
      /* STAIR ZONES. A stair's strips stand beside the posts that hold them, and a post is one island with the strip it touches (a row of posts is
         one blade): the zone of a stair's strip, walked down by islands, took the whole blade with it. A stair's zone holds only where the part is
         over the line within the stack's own depth - the interface layers and the transition under them, and a layer for the strip's back edge, as
         Bambu types what lies under its overhang - so a column further down is the tree under the sheet: Support. A flat sheet keeps its islands
         (a dome's flat sheet lies up to its reach under the part at the rim, and is all sheet). A path that is part sheet and part tree is split
         where its type changes (a loop of a strip with a post's wall on it is an interface run and a support run). */
      var hIm = P.layers.length ? SP[SP.length - 1].h : 0.2;
      var dIn = gap + (NI - 1) * hIm + 0.25, dTr = gap + (NI + NT - 1) * hIm + 0.35;
      function hostPolys(j, d) {
        var over = overAt(j, d);
        return over.length ? g.polys(g.unionAll(over.map(function (x) { return x.cs; }))) : [];
      }
      function inPolys(polys, x, y) { return polys.length ? inside(polys, x, y) : false; }
      /* the part's sections whose underside lies 0 - d over the top of support layer j: EXACTLY that reach (overAt adds a layer to it). Bambu's top support layer lies a layer
         and the gap under the part (0.4: 14.8 under a part that starts at 15.2); each one under it a support layer further, so a layer is interface while the part is within
         that + (NI - 1) of its layers over it, transition within NT more, whatever the part's slope does (a slope's cells are typed one by one) */
      var exactOn = o.supportLayerMaxMm > 0;
      function hostExCs(j, d) {
        var cs = [], sz = SP[j].printZ;
        if (exactOn) prepExact();
        for (var k = 0; k < planes.length; k++) {
          var dk = planes[k].printZ - planes[k].h - sz;
          if (dk > d + 1e-6) break;
          if (dk < -1e-6) continue;
          /* a layer whose middle lies over the reach is not the part at that height: the exact cut there stands for it (a slope's edge then moves
             smoothly from one support layer to the next, not by the part's layers) */
          if (exactOn && Q0exact && planes[k].printZ - planes[k].h / 2 - sz > d + 1e-6) break;
          hosts.forEach(function (Q) { if (!g.isEmpty(Q.S[k])) cs.push(Q.S[k]); });
        }
        if (exactOn && Q0exact) {
          var key = Math.round((sz + d - exShift) * 1e5);
          hosts.forEach(function (Q) { var e = Q.exactGet && Q.exactGet(key); if (e && !g.isEmpty(e)) cs.push(e); });
        }
        return cs.length ? g.unionAll(cs) : null;
      }
      /* the host cut at each support layer's two reaches (the interface's and the transition's), in one pass per host */
      var Q0exact = false, exShift = 0, exDone = false;
      function prepExact() {
        if (exDone) return;
        exDone = true;
        exShift = planes.length ? planes[0].printZ - planes[0].h / 2 - planes[0].sliceZ : 0;
        var zs = {};
        P.layers.forEach(function (L, j) {
          if (!L.paths.length) return;
          [dInEx(j), dTrEx(j), dCl(j, dInEx(j)) + REACH_EXTRA_MM, dCl(j, dTrEx(j)) + REACH_EXTRA_MM, PLATE_UP_MM, PLATE_UP_LOW_MM].forEach(function (dd) { var z = SP[j].printZ + dd - exShift; zs[Math.round(z * 1e5)] = z; });
        });
        /* each height is cut when it is first read (most never are: a layer's six reaches, and only some are asked); exactAt keeps it by its height */
        hosts.forEach(function (Q) {
          if (!Q.exactAt || !Q.soupOk) return;
          Q.exactGet = function (key) { return Object.prototype.hasOwnProperty.call(zs, key) ? Q.exactAt([zs[key]])[0] : undefined; };
          Q0exact = true;
        });
      }
      function hostEx(j, d) { var u = hostExCs(j, d); return u ? g.polys(u) : []; }
      /* the part's exact section at a printed height (a cavity's hole, to the corner): cut once, by height */
      var cavEx = {};
      function cavSection(zPrint) {
        if (!exactOn) return null;
        prepExact();
        if (!Q0exact) return null;
        var key = Math.round(zPrint * 1e5);
        if (!(key in cavEx)) {
          var us = [];
          hosts.forEach(function (Q) { if (!Q.exactAt || !Q.soupOk) return; var c = Q.exactAt([zPrint - exShift])[0]; if (c && !g.isEmpty(c)) us.push(c); });
          cavEx[key] = us.length ? g.unionAll(us) : null;
        }
        return cavEx[key];
      }
      var DOEX = gap + hIm + 0.03;
      function dInEx(j) { return DOEX + (NI - 1) * SP[j].h; }
      function dTrEx(j) { return DOEX + (NI + NT - 1) * SP[j].h; }
      /* a stack's layers all lie under the one face its top layer stands under: no reach runs past that face's own height (Bambu's lower layers repeat the top's outline on a dome and a flat floor; a plane's slide along it until it) */
      function dCl(j, d) { var ti = zones[j] && zones[j].topI; return ti == null ? d : Math.min(d, Math.max(DOEX, SP[ti].printZ - SP[j].printZ + DOEX)); }
      var SPLIT_MIN_MM = 0.6;
      var PINCH_INSET_MM = 0.1;      /* the loop's inset where the region is too narrow for a line's half-width on each side */
      var TRANS_FILL_OPEN_MM = 0.4;
      var RIBBON_T_RATIO = 3;
      var RIBBON_SERPENTINE = true;
      var IFILL_RIBBON_MM = 0.38;   /* the ridge's ribbon: Bambu's zig-zag stands this far in from each loop's line (strokes 1.1 mm across a 0.46 band, not the whole ribbon)  */
      var IFILL_IN_MM = 0.3;   /* the interface's hatch runs from loop to loop, as the transition's does (it was the slab inset a whole wall: only the wide parts of a ring were filled, and Bambu's interface ring is filled round); it stops this far short of the loops' line. 0.2 laid a line 0.2 mm from the loop beside it, on top of it (the diamond's side strips had 3 lines to Bambu's 2: line length x1.13); 0.3 puts the line where Bambu's is (0.98 mm from the outer loop) and the length at x1.05. The transition's hatch reaches its loops in Bambu's (0.3 there left it 15 % short) */
      var REGION_FILL_GAP_MM = 0.04;
      var PLANAR_2ND_DIFF = 0.12;   /* a zone whose area's second difference over three layers is under this share of it is a plane's */
      var EXACT_OUTLINE = true;       /* A RIBBON PLATE (the ridge) is Bambu's: each layer the part's EXACT section at the layer's reach (one section, not the union of the layers up to it; the reach never past the stack top's own face: dCl), the loops' centre PLATE_OUT_MM + 0.12 past it (measured on all six pieces: the outer edge stands 0.33 - 0.38 past the outline). Domes keep the union cut: a single section at that reach is far wider than theirs. */
      var REACH_EXTRA_MM = 0;   /* the section is read this much higher: a plane's edge moves 2.75 mm for 1 mm of height, and Bambu's plate stood 0.19 mm past ours on the downhill side */
      var PLATE_OUT_MM = -0.11;
      var LOOP_SMOOTH_MM = 0.4, HOLE_SNAP_MM = 0.3, CONE_REACH_MM = 0.18, DISC_REACH_MM = 0.24, DISC_CLOSING = 0.88, DISC_CLIP_MM = -0.07, PLATE_UP_LOW_MM = 0.1, PLATE_UP_LOW_N = 4, RIBBON_SLAB_RATIO = 2;      /* the ridge's first plates (its rounded end, the slab still wide): the uphill edge stands 0.1 over the layer, and the slab is a ribbon from a ratio of 2 (Bambu cycles its hatch there too) */
      var PLATE_UP_MM = 0.21;      /* the uphill edge: the plate stops where the part's section 0.21 mm over the layer begins (the face there stands 0.21 over it; Bambu's ribbon is 0.9 mm of the face's height, ours was 1.05) */
      var PLATE_BAND_MM = 0.7;      /* how far past the support mesh's footprint the outline may run */
      var CURVED_SHRINK_MM = 0.1;   /* on a curved face (the zone changes layer on layer) the host cut is this much narrower: a dome's plate was out past Bambu's */
      var HOST_GROW_MM = 0.2;   /* on a flat floor the part's host cut (the typing's reach) is this much wider: the plate's loops stand past the face's edge, and cells there were typed transition where Bambu's are interface */
      var THIN_SLAB_MIN_MM2 = 3;   /* a ribbon (one ring, no hole) at least this big keeps its loop though it is narrower than the wall's inset: the Oblique's top layers (a dome's thin ring is not: Bambu stops a layer lower there) */
      var LOOP_IN_FLAT_MM = -0.15; /* on a layer whose zones keep their size from a neighbour (a flat floor) the loops lie this far in (negative: out past the slab's edge): Bambu's loop centrelines stand 0.2 - 0.25 mm past the face's edge on both sides of a flat ring */
      var LOOP_IN_MM = 0.12;   /* the region loops lie this far in from the slab's edge (not half a line: Bambu's plate stands 0.4 mm past ours on the flat-floored pieces) */
      var REGIONAL_PLATE = true;     /* a support's own grid lays its plate by regions (below) */
      /* A plate's lines turn with its own layers, not the support's: Bambu lays the first layer of a stack at 110 degrees, then 45, 135, 45, 135... up it. A stack's layer
         is the next of the one under it where the two stand over each other. */
      var FIRST_LAYER_DEG = 110;
      var RIBBON_CYCLE = true;
      var RIBBON_RATIO = 2.5, RIBBON_PARALLEL_DEG = 30;
      /* a ring's long axis (the direction of the most spread of its outline) and how much longer it is than wide */
      function ringAxis(ring) {
        var pts = [], n = ring.length;
        for (var e = 0; e < n; e++) {
          var a = ring[e], b = ring[(e + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.max(1, Math.ceil(l / 0.4));
          for (var u = 0; u < k; u++) pts.push([a[0] + (b[0] - a[0]) * u / k, a[1] + (b[1] - a[1]) * u / k]);
        }
        if (pts.length < 3) return null;
        var mx = 0, my = 0; pts.forEach(function (q) { mx += q[0]; my += q[1]; }); mx /= pts.length; my /= pts.length;
        var sxx = 0, syy = 0, sxy = 0; pts.forEach(function (q) { var dx = q[0] - mx, dy = q[1] - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; });
        var tr = sxx + syy, det = sxx * syy - sxy * sxy, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det)), l1 = tr / 2 + disc, l2 = tr / 2 - disc;
        return { ang: 0.5 * Math.atan2(2 * sxy, sxx - syy), ratio: l2 > 1e-9 ? Math.sqrt(l1 / l2) : 99 };
      }
      var stackIdx = [], sheetOf = [];
      P.layers.forEach(function (L, jj) {
        var zz = zones[jj], all = zz.i.concat(zz.t, zz.is, zz.ts);
        sheetOf[jj] = all.length ? g.unionAll(all) : null;
        var below = jj > 0 ? sheetOf[jj - 1] : null;
        stackIdx[jj] = sheetOf[jj] && below && g.area(g.inter(sheetOf[jj], below)) > 0.05 ? (stackIdx[jj - 1] || 0) + 1 : 0;
      });
      P.layers.forEach(function (L, j) {
        if (!L.paths.length) return;
        var zi = zones[j].i.length ? g.polys(g.offset(g.unionAll(zones[j].i), w / 2)) : [];
        var zt = zones[j].t.length ? g.polys(g.offset(g.unionAll(zones[j].t), w / 2)) : [];
        /* a zone that touches a stair's strip - a strip's front seen as a flat top, a post one island with it - is held to the part's nearness with the stair's
           (a flat sheet's islands elsewhere on the layer are not: a dome's flat sheet lies up to its reach under the part) */
        var stairU = (zones[j].is.length || zones[j].ts.length) ? g.unionAll(zones[j].is.concat(zones[j].ts)) : null;
        var flatI = [], flatT = [], stI = zones[j].is.slice(), stT = zones[j].ts.slice();
        function touchesStair(cs) { return !!stairU && g.area(g.inter(cs, stairU)) > 1e-6; }
        /* on a support's own layer grid (Bambu's independent support layer height) every zone is typed by the part's nearness, as a stair's is: a sloped plate
           is interface where the part is within the interface layers over it and transition within the transition layers over that, cell by cell - not whole
           islands, which made the one island all interface */
        var byDepth = o.supportLayerMaxMm > 0;
        zones[j].i.forEach(function (cs) { (byDepth || touchesStair(cs) ? stI : flatI).push(cs); });
        zones[j].t.forEach(function (cs) { (byDepth || touchesStair(cs) ? stT : flatT).push(cs); });
        var stairAt = stI.length > 0 || stT.length > 0;
        var zis = stI.length ? g.polys(g.offset(g.unionAll(stI), w / 2)) : [];
        var zts = stT.length ? g.polys(g.offset(g.unionAll(stT), w / 2)) : [];
        zi = flatI.length ? g.polys(g.offset(g.unionAll(flatI), w / 2)) : [];
        zt = flatT.length ? g.polys(g.offset(g.unionAll(flatT), w / 2)) : [];
        var hI = null, hT = null;
        /* THE SHEET IS LINES, NOT A WALL (the support is hollow, above): where a layer is the sheet's - interface or transition, the zone a flat sheet's islands or a
           stair's strips make, the stair's held to the part's nearness - its region is filled solid, as Bambu lays its interface, inside the one wall the support
           has. The tree under the sheet stays hollow. */
        if (zi.length || zt.length || zis.length || zts.length) {
          var zc = flatI.concat(flatT);
          var zcs = stI.concat(stT);
          var sheetCs = zc.length ? g.unionAll(zc) : g.empty();
          if (zcs.length) {
            var stairCs = g.unionAll(zcs);
            if (byDepth) { var hD = hostExCs(j, dTrEx(j)); if (hD) stairCs = g.inter(stairCs, hD); }
            else {
              var hostD = overAt(j, dTr);
              if (hostD.length) stairCs = g.inter(stairCs, g.unionAll(hostD.map(function (x) { return x.cs; })));
            }
            sheetCs = g.isEmpty(sheetCs) ? stairCs : g.union(sheetCs, stairCs);
          }
          /* THE DOME'S CUP: a support head under a dome is a hollow cup - a ring of section round a hole of a few mm2 - and Bambu's transition layer under the dome is a
             disc across it. A hole of under DOME_HOLE_MM2 that lies wholly under the part within the transition's reach and not within the interface's (a hole under the
             interface's reach is a tree head's, which stays open: Circular's, Sphere's) is filled for the plate. */
          var Sj = P.S[j];
          if (!g.isEmpty(Sj) && byDepth) {
            var dropH = [], hTx = null, hIx = null, holeKeep = g.polys(Sj).filter(function (Q) {
              var a2 = 0;
              for (var q = 0; q < Q.length; q++) { var u = Q[q], v = Q[(q + 1) % Q.length]; a2 += u[0] * v[1] - v[0] * u[1]; }
              var ar = -a2 / 2;
              if (!(a2 < 0 && ar >= SUPPORT_HOLE_FILL_MM2 && ar < DOME_HOLE_MM2)) return true;
              if (!hTx) { hTx = hostExCs(j, dTrEx(j)) || g.empty(); hIx = hostExCs(j, dInEx(j)) || g.empty(); }
              var hole = g.of([Q.slice().reverse()], 'Positive');
              if (g.area(g.inter(hole, hTx)) >= 0.8 * ar && g.area(g.inter(hole, hIx)) <= 0.2 * ar) { dropH.push(Q); return false; }
              return true;
            });
            if (dropH.length) {
              Sj = g.of(holeKeep, 'Positive');
              sheetCs = g.union(sheetCs, g.of(dropH.map(function (Q) { return Q.slice().reverse(); }), 'Positive'));          /* the zone is the ring's too: its hole is the sheet's */
            }
          }
          var inSheet = g.isEmpty(sheetCs) ? g.empty() : g.offset(g.inter(Sj, sheetCs), -(o.outerWallWidthMm * 1.0));
          if (!g.isEmpty(inSheet) || (byDepth && REGIONAL_PLATE && !g.isEmpty(sheetCs) && g.parts(g.inter(Sj, sheetCs)).some(function (pp) { return pp.area() >= THIN_SLAB_MIN_MM2 && g.polys(pp).length === 1; }))) {      /* a slab narrower than the wall's inset has no inside, but its loop is still Bambu's */
            var wI = o.supportWidthMm > 0 ? o.supportWidthMm : o.infillWidthMm, sI = spacingOf(wI, P.layers[j].h || 0.2), aD = (o.infillDirectionDeg || 45) * Math.PI / 180, aJ = byDepth && REGIONAL_PLATE ? (stackIdx[j] === 0 ? FIRST_LAYER_DEG * Math.PI / 180 : (stackIdx[j] % 2 === 1 ? aD : aD + Math.PI / 2)) : (j % 2 === 0) ? aD : aD + Math.PI / 2;
            var hullS = g.polys(g.offset(inSheet, wI / 2 + 1e-4));
            /* the sheet is the layer's only fill there: a fill the support's own shells laid inside it (the bottom shell of a sheet's first layer, which stands on a
               hollow tree) is the same ground twice - a transition layer with double the lines. The walls stay. */
            L.paths = L.paths.filter(function (q) {
              if (q.sheetFill || /wall$/i.test(q.feature) || !q.pts.length) return true;
              for (var qi = 0; qi < q.pts.length; qi++) if (!inside(hullS, q.pts[qi][0], q.pts[qi][1])) return true;
              return false;
            });
            /* ON A SUPPORT'S OWN GRID the plate is laid by its regions, as Bambu lays it: the interface region and the transition region each have their loop, and the
               interface its zig-zag; a narrow transition strip is its loop alone. (Typing one fill by position left a strip a line or none by the phase of the lines.) */
            var regional = byDepth && REGIONAL_PLATE;
            if (regional) sI = wI + REGION_FILL_GAP_MM;           /* Bambu's interface lines stand 0.46 mm apart (a line and 0.04), on every layer height */
            var fillCs = inSheet;
            if (regional) {
              /* the hatch runs from loop to loop (Bambu's zig-zag meets the loops): its ground is the slab inset to the loops' own line, not the wall's width in */
              var zArea = function (jj) { var q = zones[jj]; return q && (q.i.length || q.t.length) ? g.area(g.unionAll(q.i.concat(q.t))) : 0; };
              var a0 = zArea(j), steady = false;
              [j - 1, j + 1].forEach(function (jj) { var a1 = zArea(jj); if (a1 > 0 && a0 > 0 && Math.abs(a1 - a0) <= 0.03 * a0) steady = true; });
              /* a plane (the oblique ridge) grows its zone by the same amount every layer: the second difference of the zone's area is nil; a curved face (a dome, a diamond's cup) does not */
              var zAreaAll = function (jj) { var q = zones[jj]; var all = q ? q.i.concat(q.t, q.is, q.ts) : []; return all.length ? g.area(g.unionAll(all)) : 0; };
              var b0 = zAreaAll(j), bMinus = zAreaAll(j - 1), bPlus = zAreaAll(j + 1), planar = b0 > 0 && bMinus > 0 && bPlus > 0 && Math.abs(bPlus - 2 * b0 + bMinus) <= PLANAR_2ND_DIFF * b0;
              /* a ribbon (one long thin slab: the ridge's plate) lies along a plane; a ring or a disc (a dome's) does not */
              var ribbonAngled = false;
              var ribbonSlab = (function () {
                var pp = g.parts(g.inter(Sj, sheetCs)), big = null;
                pp.forEach(function (q) { if (!big || q.area() > big.area()) big = q; });
                if (!big) return false;
                var ax = ringAxis(g.polys(big)[0]);
                return !!ax && ax.ratio >= RIBBON_SLAB_RATIO;
              })();
              if (RIBBON_CYCLE && ribbonSlab) {
                /* Bambu's ridge plate: the transition layers at 110, the interface's first and then every third at 20, the rest at 110 (measured: 20, 110, 20, then 110, 110, 20 on, over the
                   0.2 mm layers) - the two directions cross the ribbon at 65 and 25 degrees, so a line is ~0.5 or ~1 mm and the lines 0.5 or 1.1 mm along it */
                var sx = stackIdx[j];
                aJ = ((sx === 2 || (sx >= 4 && (sx - 4) % 3 === 0)) ? 20 : 110) * Math.PI / 180;
                ribbonAngled = true;
              }
              /* A CAVITY CEILING'S PLATES (a negative sphere's): the ceiling closes in above the plate, and Bambu draws each layer with the cavity's own outline - the part's EXACT
                 section there, its hole - at one height: the layer + CONE_REACH_MM, and not lower than the flat run's (the disc's) top layer + DISC_REACH_MM. Measured on the Negative
                 Sphere and the Negative Sphere2, whose discs differ by 0.7 mm in radius, on all five of their cone layers: 0.48 and 0.55 within 0.03. The hole's own corners are the
                 plate's (the apex is a ten-sided ring: Bambu's top layers are ten-sided). A ceiling that does not close in (a flat one) keeps the support's own section. */
              var cavGround = null;
              if (!ribbonSlab && DISC_REACH_MM > 0 && !g.isEmpty(Sj) && !g.isEmpty(sheetCs)) {
                var dTop = j, tIdx = zones[j] && zones[j].topI;
                if (steady) for (var jj2 = j + 1; jj2 < SP.length && (tIdx == null || jj2 <= tIdx); jj2++) { var a2z = zArea(jj2), a1z = zArea(jj2 - 1); if (a2z > 0 && a1z > 0 && Math.abs(a2z - a1z) <= 0.03 * a1z) dTop = jj2; else break; }
                var plate0 = g.polys(g.inter(Sj, sheetCs))[0], px = 0, py = 0;
                if (plate0 && plate0.length) {
                  plate0.forEach(function (v) { px += v[0]; py += v[1]; }); px /= plate0.length; py /= plate0.length;
                  var holeAtZ = function (zT) {                                              /* the hole of the part's exact section at zT that holds the plate's middle: a region, or null */
                    var hsx = cavSection(zT), found = null;
                    if (hsx) g.polys(hsx).forEach(function (R0) {
                      var s2 = 0; for (var q = 0; q < R0.length; q++) { var u = R0[q], v = R0[(q + 1) % R0.length]; s2 += u[0] * v[1] - v[0] * u[1]; }
                      if (s2 < 0 && inside([R0.slice().reverse()], px, py)) found = g.of([R0.slice().reverse()], 'Positive');
                    });
                    return found;
                  };
                  var zStar = Math.max(SP[j].printZ + CONE_REACH_MM, steady ? SP[dTop].printZ + DISC_REACH_MM : 0), hStar = holeAtZ(zStar), hLow = holeAtZ(SP[j].printZ - 0.3);
                  if (hStar && hLow && g.area(hStar) < DISC_CLOSING * g.area(hLow)) {
                    var win = g.offset(hLow, 1.0), clipH = g.offset(hStar, (steady ? LOOP_IN_FLAT_MM : LOOP_IN_MM) - w / 2 + DISC_CLIP_MM);      /* the drawn edge is the hole's: the loop stands loopIn in from the slab's edge and half a line out */
                    var plateN = g.inter(clipH, g.offset(g.inter(g.inter(Sj, sheetCs), win), PLATE_BAND_MM));
                    if (!g.isEmpty(plateN)) { Sj = g.union(g.diff(Sj, win), plateN); sheetCs = g.union(g.diff(sheetCs, win), plateN); cavGround = plateN; }
                  } else if (hStar && HOLE_SNAP_MM > 0) {
                    /* A HOLE THAT STAYS OPEN: the ring's inner loop is the part's own hole - a true circle in Bambu's (R 3.82, 0.002 mm off a fit) - and the slab's, rastered, is a staircase
                       of 0.04 - 0.16 mm. The hole keeps its size (the slab's) and takes the part's shape: the exact hole, offset by the difference of their equivalent radii. */
                    var holeOf = function (cs) {
                      var found = null;
                      g.polys(cs).forEach(function (R0) {
                        var s2 = 0; for (var q = 0; q < R0.length; q++) { var u = R0[q], v = R0[(q + 1) % R0.length]; s2 += u[0] * v[1] - v[0] * u[1]; }
                        if (s2 < 0 && inside([R0.slice().reverse()], px, py)) found = g.of([R0.slice().reverse()], 'Positive');
                      });
                      return found;
                    };
                    var hSj = holeOf(Sj), hSh = holeOf(sheetCs);
                    if (hSj) {
                      var dR = Math.sqrt(g.area(hSj) / Math.PI) - Math.sqrt(g.area(hStar) / Math.PI);
                      if (Math.abs(dR) <= HOLE_SNAP_MM) {
                        var newHole = g.offset(hStar, dR);
                        Sj = g.diff(g.union(Sj, hSj), newHole);
                        if (hSh) sheetCs = g.diff(g.union(sheetCs, hSh), newHole);
                      }
                    }
                  }
                }
              }
              /* A STEADY ZONE UNDER A DOME IS NOT A FLAT FLOOR: a dome's plateau layers keep their size too (Bambu's Sphere: 2.58 - 2.61 on every layer from the fourth), but the part over
                 them is not flat - its section grows from the interface's reach to the transition's (1.15 - 1.16 x in area at the stack's top layer on the Sphere, 1.0 on a flat ring, 1.04 - 1.08 on the Negative Spheres' filleted floor) - and its loops lie in from the slab's edge
                 (0.12) as on any dome, not out past it (0.15: ours stood 0.25 too far out, 2.83 and 2.90 to 2.60) */
              var flatFloor = steady;
              if (steady && DOME_PLATEAU_RATIO > 0) {
                var tj0 = zones[j].topI != null ? zones[j].topI : j;                  /* a stack stands under one face: its top layer's reaches say what the face is */
                var hI0 = hostExCs(tj0, dInEx(tj0)), hT0 = hostExCs(tj0, dTrEx(tj0));
                if (hI0 && hT0 && !g.isEmpty(hI0) && !g.isEmpty(hT0) && g.area(hT0) > DOME_PLATEAU_RATIO * g.area(hI0)) flatFloor = false;
              }
              var loopIn = flatFloor ? LOOP_IN_FLAT_MM : LOOP_IN_MM;
              var inLoop = g.offset(g.inter(Sj, sheetCs), -loopIn);
              hullS = g.polys(g.offset(inLoop, wI / 2 + 1e-4));
              var ZI = stI.length ? g.offset(g.unionAll(stI), w / 2) : g.empty(), ZT = stT.length ? g.offset(g.unionAll(stT), w / 2) : g.empty();
              if (cavGround) { if (!g.isEmpty(ZI)) ZI = g.union(ZI, cavGround); if (!g.isEmpty(ZT)) ZT = g.union(ZT, cavGround); }
              var hIc = hostExCs(j, dInEx(j)), hTc = hostExCs(j, dTrEx(j));
              if (hIc && steady && HOST_GROW_MM > 0) hIc = g.offset(hIc, HOST_GROW_MM);
              if (hTc && steady && HOST_GROW_MM > 0) hTc = g.offset(hTc, HOST_GROW_MM);
              if (EXACT_OUTLINE && !steady && ribbonSlab && Q0exact) {
                var exAt = function (d) { var key = Math.round((SP[j].printZ + d - exShift) * 1e5), u = null; hosts.forEach(function (Q) { var e = Q.exactGet && Q.exactGet(key); if (e && !g.isEmpty(e)) u = u ? g.union(u, e) : e; }); return u; };
                var eI = exAt(dCl(j, dInEx(j)) + REACH_EXTRA_MM), eT = exAt(dCl(j, dTrEx(j)) + REACH_EXTRA_MM);
                if (eI && eT) {
                  var XO = PLATE_OUT_MM + loopIn;
                  hIc = g.offset(eI, XO); hTc = g.offset(eT, XO);
                  /* the ground: past the mesh's footprint as far as the outline goes, and never into the part at this height (its own section, the gap and a line's half) */
                  var own = [];
                  planes.forEach(function (pl, k) { if (pl.printZ > SP[j].printZ - SP[j].h + 1e-6 && pl.printZ - pl.h < SP[j].printZ - 1e-6) hosts.forEach(function (Q) { if (!g.isEmpty(Q.S[k])) own.push(Q.S[k]); }); });
                  var ownCs = own.length ? g.offset(g.unionAll(own), gap + w / 2 + 0.03) : g.empty();
                  var topJ = zones[j] && zones[j].topI != null ? zones[j].topI : j, eU = PLATE_UP_MM > 0 && topJ > j ? exAt(stackIdx[j] <= PLATE_UP_LOW_N ? PLATE_UP_LOW_MM : PLATE_UP_MM) : null;     /* the stack's top layer keeps its crest */
                  if (eU) { Sj = g.diff(Sj, eU); sheetCs = g.diff(sheetCs, eU); }
                  var ground = g.inter(g.offset(g.inter(Sj, sheetCs), PLATE_BAND_MM), hTc);
                  if (eU) ground = g.diff(ground, eU);
                  if (!g.isEmpty(ownCs)) ground = g.diff(ground, ownCs);
                  Sj = g.union(Sj, ground); sheetCs = g.union(sheetCs, ground);
                  if (!g.isEmpty(ZI)) ZI = g.union(ZI, ground);
                  if (!g.isEmpty(ZT)) ZT = g.union(ZT, ground);
                  inLoop = g.offset(g.inter(Sj, sheetCs), -loopIn);
                  hullS = g.polys(g.offset(inLoop, wI / 2 + 1e-4));
                }
              } else
              if (!planar && !steady && CURVED_SHRINK_MM > 0) { if (hIc) hIc = g.offset(hIc, -CURVED_SHRINK_MM); if (hTc) hTc = g.offset(hTc, -CURVED_SHRINK_MM); }
              var Ireg = hIc && !g.isEmpty(ZI) ? g.inter(g.inter(g.offset(inLoop, -(ribbonSlab ? IFILL_RIBBON_MM : IFILL_IN_MM)), ZI), hIc) : g.empty();
              var Zall = g.isEmpty(ZI) ? ZT : g.isEmpty(ZT) ? ZI : g.union(ZI, ZT);
              var Treg = hTc && !g.isEmpty(Zall) ? g.diff(g.inter(g.inter(inLoop, Zall), hTc), Ireg) : g.empty();
              var slabI = hIc && !g.isEmpty(ZI) ? g.inter(g.inter(Sj, ZI), hIc) : g.empty();
              var slabT = hTc && !g.isEmpty(Zall) ? g.diff(g.inter(g.inter(Sj, Zall), hTc), slabI) : g.empty();
              /* a transition strip is filled where the slab it lies in is wider than 2 x TRANS_FILL_OPEN_MM (the Negative Spheres' ring, 1.8 - 2.3 mm: Bambu zig-zags it; the
                 Oblique's ribbon, under 1 mm: its loop alone) */
              /* ...a ribbon of transition (the Oblique's, one long thin strip) beside an interface is its loop alone however wide; a ring's narrow strips (the Negative Spheres') are zig-zagged,
                 and so is a ribbon that is all transition (the ridge's first two plates, with no interface on the layer: Bambu's zig-zag at 110 across the whole band) */
              var slabTR = g.isEmpty(slabT) ? slabT : g.unionAll(g.parts(slabT).filter(function (q) { var ax = ringAxis(g.polys(q)[0]); return !ax || ax.ratio < RIBBON_T_RATIO || g.isEmpty(slabI); }));
              var openT = g.isEmpty(slabTR) ? slabTR : g.offset(g.offset(slabTR, -TRANS_FILL_OPEN_MM), TRANS_FILL_OPEN_MM);
              var wideT = g.isEmpty(Treg) || g.isEmpty(openT) ? g.empty() : g.inter(Treg, openT);
              /* the ridge's ribbon: the zig-zag stands IFILL_RIBBON_MM in from the interface's own loop line on both sides - not from the sheet's union (its far edge is the transition's border, outside the loop) */
              if (ribbonSlab && !g.isEmpty(slabI)) Ireg = g.offset(g.offset(slabI, -loopIn), -IFILL_RIBBON_MM);
              fillCs = g.isEmpty(Ireg) ? wideT : g.isEmpty(wideT) ? Ireg : g.union(Ireg, wideT);
              /* the loops sit where the support's own wall sits (the slab's edge, half a line in): regions taken on the whole layer, not inside its wall */
              [[slabI, 'Support interface'], [slabT, 'Support transition']].forEach(function (rg) {
                if (g.isEmpty(rg[0])) return;
                var inner = g.offset(rg[0], -loopIn);
                /* a strip of the region narrower than a line has no loop inside it (the inset removes it: the Negative Spheres' ring pinches to 0.35 mm and fell
                   into crescents); there the loop runs nearer the edge - one line down the strip, as Bambu's - and the ring stays whole */
                {
                  var near = g.offset(rg[0], -PINCH_INSET_MM);
                  var bridge = g.isEmpty(near) ? near : g.isEmpty(inner) ? near : g.diff(near, g.offset(inner, PINCH_INSET_MM + 0.02));
                  bridge = g.isEmpty(bridge) ? bridge : g.dropSmall(bridge, 0.02);
                  if (!g.isEmpty(bridge)) inner = g.isEmpty(inner) ? g.inter(near, g.offset(bridge, wI)) : g.union(inner, g.inter(near, g.offset(bridge, wI / 2 + 0.05)));
                }
                g.polys(inner).forEach(function (ring) {
                  if (ring.length > 2) L.paths.push({ feature: rg[1], width: wI, closed: true, pts: (!flatFloor && !ribbonSlab && !cavGround && LOOP_SMOOTH_MM > 0) ? smoothRing(ring, LOOP_SMOOTH_MM) : ring, typed: true });
                });
              });
            }
            /* a ribbon is crossed, never run along: a strip whose long axis the layer's lines would lie within RIBBON_PARALLEL_DEG of takes the stack's other direction (a line
               down a strip is one bead where Bambu's zig-zag crosses it) */
            var fillSegs = [], serpPaths = [];
            if (!g.isEmpty(fillCs)) {
              if (!(byDepth && REGIONAL_PLATE)) fillSegs = scanFill(g.polys(fillCs), aJ, sI, 0);
              else g.parts(fillCs).forEach(function (pp) {
                var rings = g.polys(pp), ang = aJ, ax = ringAxis(rings[0]);
                if (ax && ax.ratio >= RIBBON_RATIO) {
                  var dd = Math.abs(((ax.ang - aJ) % Math.PI + Math.PI) % Math.PI); dd = Math.min(dd, Math.PI - dd);
                  if (dd < RIBBON_PARALLEL_DEG * Math.PI / 180 && !ribbonAngled) ang = aJ + Math.PI / 2;
                }
                var ss = scanFill(rings, ang, sI, 0);
                if (ribbonAngled && ax && RIBBON_SERPENTINE && ss.length > 1) serpPaths = serpPaths.concat(serpentine(ss, ax.ang, 3 * sI));
                else fillSegs = fillSegs.concat(ss);
              });
            }
            serpPaths.forEach(function (pth) { L.paths.push({ feature: 'Support', width: wI, closed: false, pts: pth.pts, sheetFill: true }); });
            if (fillSegs.length) connect(fillSegs, 3 * sI, hullS).forEach(function (pth) {
              L.paths.push({ feature: 'Support', width: wI, closed: false, pts: pth.pts, sheetFill: true });
            });
          }
        }
        function labelAt(x, y) {
          if (zi.length && inside(zi, x, y)) return 'Support interface';
          if (zt.length && inside(zt, x, y)) return 'Support transition';
          if (zis.length || zts.length) {
            if (!hT) { hI = byDepth ? hostEx(j, dInEx(j)) : hostPolys(j, dIn); hT = byDepth ? hostEx(j, dTrEx(j)) : hostPolys(j, dTr); }
            if (zis.length && inside(zis, x, y) && inPolys(hI, x, y)) return 'Support interface';
            if ((zis.length && inside(zis, x, y) || zts.length && inside(zts, x, y)) && inPolys(hT, x, y)) return 'Support transition';
          }
          return 'Support';
        }
        var out = [];
        L.paths.forEach(function (p) {
          var pts = p.pts, np = pts.length, m = p.closed ? np : np - 1;
          if (p.typed) { out.push(p); counts[p.feature]++; return; }                      /* a region's own loop: its type is its region's */
          if (m < 1) { p.feature = 'Support'; out.push(p); counts[p.feature]++; return; }
          /* the path's segments, each typed at its middle (a long one at three places, the majority) */
          var lab = [], len = [];
          for (var e = 0; e < m; e++) {
            var a = pts[e], b = pts[(e + 1) % np], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
            len.push(l);
            if (!(zi.length || zt.length || zis.length || zts.length)) { lab.push('Support'); continue; }
            var votes = {}, ks = l > 0.5 ? [1 / 6, 0.5, 5 / 6] : [0.5];
            ks.forEach(function (k) { var q = labelAt(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k); votes[q] = (votes[q] || 0) + 1; });
            lab.push(Object.keys(votes).sort(function (u, v) { return votes[v] - votes[u]; })[0]);
          }
          /* a run shorter than SPLIT_MIN_MM is its neighbour's (a flicker where a wall crosses the zone's edge) */
          var runs = [];
          lab.forEach(function (q, e) { var r = runs[runs.length - 1]; if (r && r.f === q) { r.to = e; r.l += len[e]; } else runs.push({ f: q, from: e, to: e, l: len[e] }); });
          if (p.closed && runs.length > 1 && runs[0].f === runs[runs.length - 1].f) { var lastR = runs.pop(); runs[0].from = lastR.from - m; runs[0].l += lastR.l; }
          for (var guard = 0; guard < 8 && runs.length > 1; guard++) {
            var ri = -1, mn = SPLIT_MIN_MM;
            runs.forEach(function (r, q) { if (r.l < mn) { mn = r.l; ri = q; } });
            if (ri < 0) break;
            var prevR = runs[(ri + runs.length - 1) % runs.length], nextR = runs[(ri + 1) % runs.length], take = prevR.l >= nextR.l ? prevR : nextR;
            runs[ri].f = take.f;
            var merged = [];
            runs.forEach(function (r) { var q = merged[merged.length - 1]; if (q && q.f === r.f) { q.to = r.to; q.l += r.l; } else merged.push({ f: r.f, from: r.from, to: r.to, l: r.l }); });
            if (p.closed && merged.length > 1 && merged[0].f === merged[merged.length - 1].f) { var lm = merged.pop(); merged[0].from = lm.from - m; merged[0].l += lm.l; }
            runs = merged;
          }
          /* a wall run that lies in the interface or the transition is the region's loop (laid above), not a second line beside it */
          var dropWall = byDepth && REGIONAL_PLATE && /wall$/i.test(p.feature || '');
          if (runs.length <= 1) {
            var f1 = runs.length ? runs[0].f : 'Support';
            if (dropWall && f1 !== 'Support') return;
            p.feature = f1; out.push(p); counts[p.feature]++; return;
          }
          runs.forEach(function (r) {
            if (dropWall && r.f !== 'Support') return;
            var piece = [], from = r.from, to = r.to;
            for (var e2 = from; e2 <= to; e2++) { var idx = ((e2 % np) + np) % np; piece.push(pts[idx]); }
            piece.push(pts[(((to + 1) % np) + np) % np]);
            var np2 = {};
            Object.keys(p).forEach(function (kk) { np2[kk] = p[kk]; });
            np2.pts = piece; np2.closed = false; np2.feature = r.f;
            out.push(np2); counts[r.f]++;
          });
        });
        L.paths = out;
      });
      /* OVERHANG, as a slicer types a wall: a line of the support whose
         centre leaves the layer under it - that layer read as the footprint it
         holds (closed by closeMm, as above), grown by half a line - is over
         air there. Each path's length over air (p.overhangMm, sampled every
         OVER_STEP_MM along it) and its spans over air, run by run
         (p.overhangRuns); a path with any is an overhang. Typing only: the
         G-code is the same. */
      var airN = { 'Support': 0, 'Support transition': 0, 'Support interface': 0 }, airMm = { 'Support': 0, 'Support transition': 0, 'Support interface': 0 };
      P.layers.forEach(function (L, j) {
        if (!L.paths.length || j === 0) return;
        var under = g.polys(g.offset(P.footAt(j - 1), w / 2)).map(function (Pl) {
          var b = [Infinity, Infinity, -Infinity, -Infinity];
          Pl.forEach(function (q) { b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]); });
          return { pl: Pl, b: b };
        });
        function onUnder(x, y) {
          var inn = false;
          for (var k = 0; k < under.length; k++) {
            var u = under[k];
            if (x < u.b[0] || x > u.b[2] || y < u.b[1] || y > u.b[3]) continue;
            if (inside([u.pl], x, y)) inn = !inn;
          }
          return inn;
        }
        L.paths.forEach(function (p) {
          var pts = p.pts, m = p.closed ? pts.length : pts.length - 1, air = 0, runs = [], run = 0, first = null;
          for (var e = 0; e < m; e++) {
            var a = pts[e], b2 = pts[(e + 1) % pts.length], len = Math.hypot(b2[0] - a[0], b2[1] - a[1]);
            var ns = Math.max(1, Math.ceil(len / OVER_STEP_MM));
            for (var q = 0; q < ns; q++) {
              var t = (q + 0.5) / ns;
              if (!onUnder(a[0] + (b2[0] - a[0]) * t, a[1] + (b2[1] - a[1]) * t)) { air += len / ns; run += len / ns; }
              else if (run > 0) { if (first == null) first = runs.length; runs.push(run); run = 0; }
              else if (first == null) first = -1;
            }
          }
          /* a closed path's last run goes on into its first, where both lie over air */
          if (run > 0) { if (p.closed && first === 0 && runs.length) runs[0] += run; else runs.push(run); }
          p.overhangMm = air;
          /* the spans over air, each a run of the path between the things under it */
          p.overhangRuns = runs;
          if (air > 0) { airN[p.feature]++; airMm[p.feature] += air; }
        });
      });
      var heldBy = Object.keys(held).map(function (k) { return held[k]; });
      P.sheet = {
        hostName: host ? host.name : (heldBy.length ? heldBy.map(function (Q) { return Q.name; }).join(', ') : null),
        hostFound: !!host,
        sheets: sheets,
        tips: sheets.reduce(function (a, s) { return a + s.tips; }, 0),
        zLo: sheets.length ? Math.min.apply(null, sheets.map(function (s) { return s.zLo; })) : null,
        zHi: sheets.length ? Math.max.apply(null, sheets.map(function (s) { return s.zHi; })) : null,
        pathCounts: counts,
        overhangPaths: airN,
        overhangMm: airMm
      };
    });
  }

  /**
   * What holds part Q up: for its layer k, each support that holds Q (names
   * it, or names no part in this slice) with the closed layers whose tops
   * lie within gap + one layer under k's underside.
   */
  function coverFor(g, Q, perObject, planes, o, minOver) {
    var sups = perObject.filter(function (P) { return P.role === 'support' && (P.host === Q || !P.host); });
    if (!sups.length) return null;
    return {
      openMm: o.outerWallWidthMm / 2,
      minMm2: minOver,
      at: function (k) {
        var out = [];
        sups.forEach(function (P) {
          var gP = P.gapMm != null ? P.gapMm : o.supportGapMm;
          var under = P.planes ? layersUnderX(planes, k, P.planes, gP) : layersUnder(planes, k, gP);
          var cs = g.unionAll(under.map(function (i) { return P.footAt(i); }));
          if (!g.isEmpty(cs)) out.push({ sup: P, cs: cs });
        });
        return out;
      }
    };
  }

  /**
   * Link each layer's overhang islands into 3D regions: an island belongs to
   * the region of any island on the layer below it touches. For each region,
   * also say what a support under it would stand on: its footprint against
   * everything of the object printed below its first layer ('plate' where
   * nothing is, 'model' where the piece itself is).
   *
   * `cover` (coverFor(), only when the slice holds supports): each island is
   * also cut by what the supports under it hold, layer by layer, and the
   * region says how much of its footprint is covered, by which support, and
   * what is left: the uncovered part opened by half a line and its islands
   * under the overhang floor dropped - a strip narrower than a line beside a
   * sheet is bridged by the first layer, as any overhang under that floor is.
   */
  function overhangRegions(g, P, planesShared, linkMm, cover) {
    var planes = P.planes || planesShared;
    var regions = [];
    var prev = [];      // [{ cs, region }]
    var coverCache = new Map();
    for (var i = 0; i < P.layers.length; i++) {
      var L = P.layers[i];
      var cur = [];
      if (L.overhangCs && !g.isEmpty(L.overhangCs)) {
        g.parts(L.overhangCs).forEach(function (isl) {
          var owner = null;
          for (var k = 0; k < prev.length; k++) {
            // A growing overhang (a sphere's underside) puts each layer's
            // island one printable step OUTSIDE the last one's, so islands
            // link across that step plus a line, not only where they touch.
            var touch = g.inter(g.offset(prev[k].cs, linkMm), isl);
            if (!g.isEmpty(touch)) { owner = prev[k].region; break; }
          }
          if (!owner) {
            owner = { id: regions.length, firstLayer: i, lastLayer: i, layers: 0, areaMm2: 0,
                      firstZ: planes[i].printZ - planes[i].h, footprint: null,
                      min: [Infinity, Infinity], max: [-Infinity, -Infinity], open: null, by: {} };
            regions.push(owner);
          }
          owner.lastLayer = i;
          owner.layers++;
          var a = isl.area();
          owner.areaMm2 += a;
          owner.footprint = owner.footprint ? g.union(owner.footprint, isl) : isl;
          var b = isl.bounds();
          owner.min[0] = Math.min(owner.min[0], b.min[0]); owner.min[1] = Math.min(owner.min[1], b.min[1]);
          owner.max[0] = Math.max(owner.max[0], b.max[0]); owner.max[1] = Math.max(owner.max[1], b.max[1]);
          if (cover) {
            var held = coverAt(i);
            var rest = held.length ? g.diff(isl, g.unionAll(held.map(function (c) { return c.cs; }))) : isl;
            owner.open = owner.open ? g.union(owner.open, rest) : rest;
            held.forEach(function (c) {
              var piece = g.inter(isl, c.cs);
              if (g.isEmpty(piece)) return;
              var e = owner.by[c.sup.id] || (owner.by[c.sup.id] = { sup: c.sup, cs: null });
              e.cs = e.cs ? g.union(e.cs, piece) : piece;
            });
          }
          cur.push({ cs: isl, region: owner });
        });
      }
      prev = cur;
    }
    function coverAt(i) {
      if (!coverCache.has(i)) coverCache.set(i, cover.at(i));
      return coverCache.get(i);
    }
    /* what lies below a region's first layer is the union of layers 0..firstLayer-1; regions come out in rising first-layer order, so one running union
       serves them all (re-unioning every layer below for each region took ring8's 192 regions 270 s of a 290 s slice) */
    var belowAcc = g.empty(), belowTo = 0;
    return regions.map(function (r) {
      for (; belowTo < r.firstLayer; belowTo++) belowAcc = g.union(belowAcc, P.S[belowTo]);
      var belowAll = belowAcc;
      var fp = r.footprint;
      var fpA = g.area(fp);
      var onModel = g.area(g.inter(fp, belowAll));
      var out = {
        id: r.id, firstLayer: r.firstLayer, lastLayer: r.lastLayer, layers: r.layers,
        firstZ: r.firstZ, areaMm2: r.areaMm2, footprintMm2: fpA,
        footprintPolys: g.polys(fp),
        overPlateMm2: fpA - onModel, overModelMm2: onModel,
        standsOn: onModel <= 1e-6 ? 'plate' : (fpA - onModel <= 1e-6 ? 'model' : 'both'),
        min: r.min, max: r.max
      };
      if (cover) {
        // Nothing under it: all of it is uncovered, slivers and all.
        var any = Object.keys(r.by).length > 0;
        var open = any ? g.dropSmall(g.offset(g.offset(r.open, -cover.openMm), cover.openMm), cover.minMm2) : fp;
        var openA = any ? g.area(open) : fpA;
        out.uncoveredMm2 = openA;
        out.uncoveredPolys = g.polys(open);
        out.coveredMm2 = Math.max(0, fpA - openA);
        out.coveredBy = Object.keys(r.by).map(function (k) {
          return { id: r.by[k].sup.id, name: r.by[k].sup.name, mm2: g.area(r.by[k].cs) };
        }).sort(function (a, b) { return b.mm2 - a.mm2; });
      }
      return out;
    });
  }

  function describe(res) {
    var lines = [];
    lines.push(res.planes.length + ' layers at ' + res.options.layerMm + ' mm (first ' + res.options.firstLayerMm +
      ' mm), walls ' + res.options.outerWallWidthMm + ' / ' + res.options.innerWallWidthMm + ' mm, ' +
      Math.round(res.options.sparseDensity * 100) + ' % ' + patternLabel(res.options.sparsePattern) + ', support below ' +
      res.options.supportThresholdDeg + ' deg');
    res.objects.forEach(function (ob) {
      if (ob.role === 'raft') { lines.push(ob.name + ': ' + res.raft.layers + ' layer(s) - ' + res.raft.base + ' base, ' + res.raft.interface + ' interface - top at ' + res.raft.topMm.toFixed(2) + ' mm, the plate on it at ' + res.raft.liftMm.toFixed(2)); return; }
      var st = ob.sectionStats;
      var hist = Object.keys(ob.wallCountHistogram).sort().map(function (k) {
        return k + ' wall' + (k === '1' ? '' : 's') + ' x' + ob.wallCountHistogram[k];
      }).join(', ');
      var need = ob.role === 'support' || ob.role === 'brim' ? null
        : ob.overhang.filter(function (r) { return r.uncoveredMm2 == null || r.uncoveredMm2 > 0; }).length;
      var sp = ob.support;
      lines.push(ob.name + ': ' + hist + '; ' +
        (need == null ? (ob.role === 'brim' ? 'a brim, ' + (ob.layers[0].brimLoops || 0) + ' loop(s)' : 'support for ' + (sp.hostName || 'no piece in this slice') + ', ' + sp.tips + ' tip(s), ' +
          sp.sheets.length + ' sheet(s)') : need + ' support-need region(s)') +
        (st.openChains ? '; ' + st.openChains + ' open section chain(s) - ' + st.closedByGap + ' closed across a gap, ' +
          st.droppedChains + ' dropped' : '') + (ob.flipped ? '; mesh was wound inside out - read reversed' : ''));
    });
    if (res.conflicts && res.conflicts.length) {
      var byLayer = {};
      res.conflicts.forEach(function (c) { byLayer[c.layer] = (byLayer[c.layer] || 0) + c.areaMm2; });
      lines.push('CONFLICT - objects overlap on ' + Object.keys(byLayer).length + ' layer(s): ' +
        Object.keys(byLayer).map(function (k) { return 'layer ' + k + ' (' + byLayer[k].toFixed(2) + ' mm^2)'; }).join(', '));
    }
    return lines.join('\n');
  }

  // ===========================================================================
  // Task 8 - the toolpath as Bambu-style G-code text
  // ===========================================================================

  function fmt(v, d) { return (Math.abs(v) < 0.5 * Math.pow(10, -d) ? 0 : v).toFixed(d); }

  /**
   * The slice as G-code text in the shape a real Bambu slice has - the tags
   * nso-gcode-lines.js reads, M83 relative E, E written from the stadium flow
   * model so parseGcode() recovers each move's width.
   */
  function toGcode(res, opts) {
    var o = res.options;
    var filD = o.filamentDiameterMm;
    var filA = Math.PI * filD * filD / 4;
    var L = [];
    L.push('; HEADER_BLOCK_START');
    L.push('; generated by NSO in-house slicer (nso_slicer.js)');
    L.push('; total layer number: ' + res.planes.length);
    L.push('; HEADER_BLOCK_END');
    L.push('M83');
    L.push('G90');
    var x = null, y = null;
    /* the layers in the order they print: the part's planes and every support's own, by height (a support on its own grid prints between the part's) */
    var zOrder = [], seenZ = {};
    var addZ = function (z) { var k = Math.round(z * 10000); if (!seenZ[k]) { seenZ[k] = true; zOrder.push(z); } };
    res.planes.forEach(function (pl) { addZ(pl.printZ); });
    res.objects.forEach(function (ob) { if (ob.planes) ob.planes.forEach(function (pl) { addZ(pl.printZ); }); });
    zOrder.sort(function (a, b) { return a - b; });
    var layerAt = function (ob, z) {
      var pls = ob.planes || res.planes;
      // layers are in order: a binary search for the one at z
      var lo = 0, hi = pls.length - 1;
      while (lo <= hi) { var mid = (lo + hi) >> 1, dz = pls[mid].printZ - z; if (Math.abs(dz) < 5e-5) return ob.layers[mid]; if (dz < 0) lo = mid + 1; else hi = mid - 1; }
      return null;
    };
    for (var zi = 0; zi < zOrder.length; zi++) {
      var zNow = zOrder[zi], hFirst = null;
      var present = res.objects.map(function (ob) { var lay = layerAt(ob, zNow); return lay && lay.paths.length ? { ob: ob, lay: lay } : null; }).filter(Boolean);
      var shared = res.planes.filter(function (pl) { return Math.abs(pl.printZ - zNow) < 5e-5; })[0];
      if (!present.length && !shared) continue;
      var plH = shared ? shared.h : present[0].lay.h;
      L.push('; CHANGE_LAYER');
      L.push('; Z_HEIGHT: ' + fmt(zNow, 4));
      L.push('; LAYER_HEIGHT: ' + fmt(plH, 4));
      L.push('G1 Z' + fmt(zNow, 4) + ' F1200');
      present.forEach(function (it) {
        var ob = it.ob, lay = it.lay, pl = { h: lay.h };
        if (Math.abs(lay.h - plH) > 1e-6) L.push('; LAYER_HEIGHT: ' + fmt(lay.h, 4));
        L.push('; OBJECT_ID: ' + ob.id);
        var feat = null;
        lay.paths.forEach(function (p) {
          var pts = p.closed ? p.pts.concat([p.pts[0]]) : p.pts;
          if (pts.length < 2) return;
          if (p.feature !== feat) { feat = p.feature; L.push('; FEATURE: ' + feat); }
          var area = beadArea(p.width, pl.h);
          var sx = fmt(pts[0][0], 4), sy = fmt(pts[0][1], 4);
          L.push('G0 X' + sx + ' Y' + sy);
          x = +sx; y = +sy;
          for (var k = 1; k < pts.length; k++) {
            var tx = fmt(pts[k][0], 4), ty = fmt(pts[k][1], 4);
            var nx = +tx, ny = +ty;
            var d = Math.hypot(nx - x, ny - y);
            if (!(d > 5e-4)) continue;
            L.push('G1 X' + tx + ' Y' + ty + ' E' + fmt(area * d / filA, 7));
            x = nx; y = ny;
          }
        });
      });
    }
    L.push('; CONFIG_BLOCK_START');
    L.push('; filament_diameter = ' + filD);
    L.push('; nozzle_diameter = ' + o.nozzleMm);
    L.push('; layer_height = ' + o.layerMm);
    L.push('; initial_layer_print_height = ' + o.firstLayerMm);
    L.push('; outer_wall_line_width = ' + o.outerWallWidthMm);
    L.push('; inner_wall_line_width = ' + o.innerWallWidthMm);
    L.push('; sparse_infill_line_width = ' + o.infillWidthMm);
    L.push('; wall_loops = ' + o.wallLoops);
    if (o.wallGenerator === 'arachne') L.push('; wall_generator = arachne');     /* only then: a classic slice's text is as it was */
    L.push('; top_shell_layers = ' + o.topShellLayers);
    L.push('; bottom_shell_layers = ' + o.bottomShellLayers);
    L.push('; sparse_infill_density = ' + Math.round(o.sparseDensity * 100) + '%');
    L.push('; sparse_infill_pattern = ' + o.sparsePattern);
    L.push('; support_threshold_angle = ' + o.supportThresholdDeg);
    L.push('; CONFIG_BLOCK_END');
    return L.join('\n') + '\n';
  }

  // ===========================================================================
  // Loading the kernel
  // ===========================================================================

  /**
   * The manifold-3d kernel, from wherever this runtime keeps it: opts.wasm,
   * the app's NSO_CSG loader (browser), or the vendored copy (Node).
   */
  function loadKernel(opts) {
    if (opts && opts.wasm) return Promise.resolve(opts.wasm);
    if (root && root.NSO_CSG && typeof root.NSO_CSG.load === 'function') return root.NSO_CSG.load();
    if (typeof require === 'function' && typeof process !== 'undefined') {
      var path = require('path');
      var url = 'file://' + path.join(__dirname, 'vendor', 'manifold', 'manifold.js');
      return import(url).then(function (mod) { return (mod.default || mod)(); })
        .then(function (w) { w.setup(); return w; });
    }
    return Promise.reject(new Error('no manifold-3d kernel available to slice with'));
  }

  function run(objects, opts) {
    return loadKernel(opts).then(function (wasm) { return sliceObjects(objects, opts || {}, wasm); });
  }

  return {
    CONSTANTS: CONSTANTS,
    BAMBU_PROFILE_06: BAMBU_PROFILE_06,
    wallWidthFor: wallWidthFor,
    spacingOf: spacingOf,
    beadArea: beadArea,
    defaultsFor: defaultsFor,
    slicePlanes: slicePlanes,
    sliceMesh: sliceMesh,
    signedArea: signedArea,
    geometry: geometry,
    scanFill: scanFill,
    connect: connect,
    inside: inside,
    sliceObjects: sliceObjects,
    brimFor: brimFor,
    brimWanted: brimWanted,
    thinWalls: thinWalls,
    arachneWalls: arachneWalls,
    medialPaths: medialPaths,
    concentricFill: concentricFill,
    motifFill: motifFill,
    spiralFill: spiralFill,
    hilbertFill: hilbertFill,
    honeycomb3dFill: honeycomb3dFill,
    honeycomb3dAt: honeycomb3dAt,
    gyroidFill: gyroidFill,
    linesFill: linesFill,
    cubicAt: cubicAt,
    adaptiveCubicLattice: adaptiveCubicLattice,
    honeycombFill: honeycombFill,
    lightningFill: lightningFill,
    GYROID_SCALE: GYROID_SCALE,
    hilbertPoint: hilbertPoint,
    clipLine: clipLine,
    patternLabel: patternLabel,
    toGcode: toGcode,
    describe: describe,
    loadKernel: loadKernel,
    run: run
  };
});
